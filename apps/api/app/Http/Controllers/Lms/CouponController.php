<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\Coupons;
use App\Support\Audit;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * The trainer's coupons (docs/lms/v1 V1-10). `course_coupon.manage` gates the whole page; RLS scopes
 * it to the academy. What a coupon does to a price is {@see Coupons}' business.
 *
 * A coupon can be changed at any time: every order keeps the discount it was made with.
 */
final class CouponController extends Controller
{
    use InteractsWithLms;

    /** Same ceiling as a course price: beyond it is a typing mistake, not a discount. */
    private const MAX_AMOUNT_MINOR = 100_000_000;

    /** GET /api/courses/coupons */
    public function index(): JsonResponse
    {
        Gate::authorize('course_coupon.manage');

        $rows = DB::table('course_coupons as k')
            ->leftJoin('courses as c', 'c.id', '=', 'k.course_id')
            ->where('k.academy_id', $this->currentAcademyId())
            ->orderByDesc('k.created_at')
            ->orderByDesc('k.id')
            ->get(['k.*', 'c.title as course_title', DB::raw(Coupons::usesSql('k').' as uses')]);

        return response()->json([
            'coupons' => $rows->map(fn (object $k): array => $this->present($k)),
            'currency' => $this->academyCurrency(),
        ]);
    }

    /** POST /api/courses/coupons */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('course_coupon.manage');

        $academyId = $this->currentAcademyId();
        $request->merge(['code' => Coupons::normalise(is_string($request->input('code')) ? $request->input('code') : null)]);
        $data = $request->validate([
            // Letters of any alphabet: a code said in an Arabic video is often an Arabic word.
            'code' => ['required', 'string', 'min:3', 'max:40', 'regex:/^[\p{L}\p{N}_-]+$/u'],
            'kind' => ['required', Rule::in(Coupons::KINDS)],
        ] + $this->rules($request->input('kind')));

        $id = (string) Str::uuid();
        $row = $this->columns($academyId, $data);
        try {
            DB::transaction(fn () => DB::table('course_coupons')->insert($row + [
                'id' => $id,
                'academy_id' => $academyId,
                'code' => $data['code'],
                'created_by' => $this->ctx()->userId,
            ]));
        } catch (UniqueConstraintViolationException) {
            abort(response()->json([
                'code' => 'coupon_code_taken',
                'message' => 'You already have a coupon with this code.',
                'errors' => ['code' => ['You already have a coupon with this code.']],
            ], 422));
        }

        Audit::log('course_coupon.create', 'course_coupon', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['code' => $data['code']] + $row);

        return response()->json(['coupon' => $this->present($this->find($id))], 201);
    }

    /** PATCH /api/courses/coupons/{id} — anything but the code itself. */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course_coupon.manage');

        $academyId = $this->currentAcademyId();
        $coupon = $this->find($id);
        $data = $request->validate([
            'kind' => ['sometimes', Rule::in(Coupons::KINDS)],
        ] + $this->rules($request->input('kind', $coupon->kind), partial: ! $request->has('kind')));

        $changes = $this->columns($academyId, $data, partial: true);
        if ($changes !== []) {
            DB::table('course_coupons')->where('academy_id', $academyId)->where('id', $id)
                ->update($changes + ['updated_at' => now()]);
            Audit::log('course_coupon.update', 'course_coupon', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['code' => $coupon->code] + $changes);
        }

        return response()->json(['coupon' => $this->present($this->find($id))]);
    }

    /** DELETE /api/courses/coupons/{id} — the orders that used it keep their discount and its code. */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('course_coupon.manage');

        $academyId = $this->currentAcademyId();
        $coupon = $this->find($id);
        DB::table('course_coupons')->where('academy_id', $academyId)->where('id', $id)->delete();

        Audit::log('course_coupon.delete', 'course_coupon', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: ['code' => $coupon->code, 'uses' => (int) $coupon->uses]);

        return response()->json(['ok' => true]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    private function find(string $id): object
    {
        $coupon = DB::table('course_coupons as k')
            ->leftJoin('courses as c', 'c.id', '=', 'k.course_id')
            ->where('k.academy_id', $this->currentAcademyId())
            ->where('k.id', $id)
            ->first(['k.*', 'c.title as course_title', DB::raw(Coupons::usesSql('k').' as uses')]);

        return $coupon ?? abort(404, 'Coupon not found.');
    }

    /** @return array<string, list<mixed>> */
    private function rules(mixed $kind, bool $partial = false): array
    {
        return [
            // The kind decides what the number means, so the two always travel together.
            'value' => [$partial ? 'sometimes' : 'required', 'integer', 'min:1',
                'max:'.($kind === 'PERCENT' ? 100 : self::MAX_AMOUNT_MINOR)],
            'course_id' => ['sometimes', 'nullable', 'uuid'],
            'ends_at' => ['sometimes', 'nullable', 'date'],
            'max_uses' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:100000'],
            'is_active' => ['sometimes', 'boolean'],
        ];
    }

    /**
     * @param  array<string,mixed>  $data
     * @return array<string,mixed>
     */
    private function columns(string $academyId, array $data, bool $partial = false): array
    {
        if (($data['course_id'] ?? null) !== null && DB::table('courses')
            ->where('academy_id', $academyId)->where('id', $data['course_id'])->whereNull('deleted_at')->doesntExist()) {
            throw ValidationException::withMessages(['course_id' => ['That course was not found.']]);
        }

        $row = array_intersect_key($data, array_flip(['kind', 'value', 'course_id', 'ends_at', 'max_uses', 'is_active']));
        if (array_key_exists('ends_at', $row)) {
            $row['ends_at'] = $this->lastMoment($academyId, $row['ends_at']);
        }

        return $partial ? $row : $row + ['course_id' => null, 'ends_at' => null, 'max_uses' => null, 'is_active' => true];
    }

    /** @return array<string,mixed> */
    private function present(object $k): array
    {
        $uses = (int) $k->uses;

        return [
            'id' => (string) $k->id,
            'code' => (string) $k->code,
            'kind' => (string) $k->kind,
            'value' => (int) $k->value,
            'course_id' => $k->course_id === null ? null : (string) $k->course_id,
            'course_title' => $k->course_title,
            'ends_at' => $this->iso($k->ends_at),
            'max_uses' => $k->max_uses === null ? null : (int) $k->max_uses,
            'uses' => $uses,
            'is_active' => (bool) $k->is_active,
            // In the order the checkout refuses them, so "active" is one a new learner can use.
            'state' => match (true) {
                ! $k->is_active => 'inactive',
                $k->ends_at !== null && Carbon::parse($k->ends_at)->isPast() => 'expired',
                $k->max_uses !== null && $uses >= (int) $k->max_uses => 'used',
                default => 'active',
            },
            'created_at' => $this->iso($k->created_at),
        ];
    }
}
