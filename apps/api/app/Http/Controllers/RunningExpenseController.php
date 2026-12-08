<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Support\Audit;
use App\Support\AuthContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * المصاريف on the financial statistics page — what the academy spends besides its teachers and its
 * team (an ad campaign, a tool's subscription, rent), typed by hand so the month's profit is the
 * real one (Ahmed, 2026-12-08).
 *
 *   GET    /running-expenses?year=&month=   the month's lines, and every month of that year summed
 *                                            per currency (the year chart)
 *   POST   /running-expenses                add one
 *   PATCH  /running-expenses/{id}           correct it
 *   DELETE /running-expenses/{id}           remove it (kept, never counted again)
 *
 * Reading is `finance.overview` — whoever reads the page reads what came off the profit. Writing is
 * `finance.expenses`. A line counts in the month of the day it was spent. Not the treasury's
 * `expenses` (cash accounts, numbers, closed days): see the migration.
 */
final class RunningExpenseController extends Controller
{
    public const CATEGORIES = ['ADS', 'TOOLS', 'RENT', 'UTILITIES', 'SUPPLIES', 'OTHER'];

    public function index(Request $request): JsonResponse
    {
        Gate::authorize('finance.overview');

        $data = $request->validate([
            'year' => ['required', 'integer', 'min:2000', 'max:2100'],
            'month' => ['required', 'integer', 'min:1', 'max:12'],
        ]);
        $year = (int) $data['year'];
        $month = (int) $data['month'];
        $from = sprintf('%04d-%02d-01', $year, $month);
        $to = Carbon::parse($from)->endOfMonth()->format('Y-m-d');

        $rows = DB::table('running_expenses as e')
            ->leftJoin('users as u', 'u.id', '=', 'e.created_by')
            ->whereNull('e.deleted_at')
            ->whereBetween('e.spent_on', [$from, $to])
            ->orderByDesc('e.spent_on')
            ->orderByDesc('e.created_at')
            ->get(['e.id', 'e.spent_on', 'e.category', 'e.title', 'e.amount_minor', 'e.currency', 'e.note', 'u.full_name as by']);

        $byMonth = DB::table('running_expenses')
            ->whereNull('deleted_at')
            ->whereBetween('spent_on', [sprintf('%04d-01-01', $year), sprintf('%04d-12-31', $year)])
            ->groupByRaw('extract(month from spent_on), currency')
            ->orderByRaw('extract(month from spent_on)')
            ->selectRaw('extract(month from spent_on)::int as month, currency, sum(amount_minor) as total_minor')
            ->get();

        return response()->json([
            'year' => $year,
            'month' => $month,
            'default_currency' => $this->defaultCurrency(),
            'categories' => self::CATEGORIES,
            'rows' => $rows->map(fn (object $e): array => $this->row($e))->all(),
            'by_month' => $byMonth->map(static fn (object $m): array => [
                'month' => (int) $m->month,
                'currency' => (string) $m->currency,
                'total_minor' => (int) $m->total_minor,
            ])->all(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        Gate::authorize('finance.expenses');

        $data = $request->validate($this->rules(required: true));
        $title = $this->title($data['title']);
        $ctx = app(AuthContext::class);
        $id = (string) Str::uuid();

        $row = [
            'id' => $id,
            'academy_id' => (string) $ctx->academyId,
            'spent_on' => $data['spent_on'],
            'category' => $data['category'] ?? 'OTHER',
            'title' => $title,
            'amount_minor' => (int) $data['amount_minor'],
            'currency' => strtoupper((string) ($data['currency'] ?? $this->defaultCurrency())),
            'note' => $this->clean($data['note'] ?? null),
            'created_by' => $ctx->userId,
        ];
        DB::table('running_expenses')->insert($row);

        $this->audit('running_expense.added', $id, after: [
            'title' => $title, 'amount_minor' => $row['amount_minor'], 'currency' => $row['currency'], 'spent_on' => $row['spent_on'], 'category' => $row['category'],
        ]);

        return response()->json(['id' => $id], 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('finance.expenses');

        $data = $request->validate($this->rules(required: false));
        $current = $this->find($id);

        $changes = [];
        if (array_key_exists('title', $data)) {
            $changes['title'] = $this->title($data['title']);
        }
        if (array_key_exists('note', $data)) {
            $changes['note'] = $this->clean($data['note']);
        }
        if (isset($data['currency'])) {
            $changes['currency'] = strtoupper((string) $data['currency']);
        }
        foreach (['spent_on', 'category'] as $field) {
            if (isset($data[$field])) {
                $changes[$field] = $data[$field];
            }
        }
        if (isset($data['amount_minor'])) {
            $changes['amount_minor'] = (int) $data['amount_minor'];
        }
        if ($changes === []) {
            return response()->json(['id' => $id]);
        }

        DB::table('running_expenses')->where('id', $id)->update([...$changes, 'updated_at' => DB::raw('now()')]);

        $this->audit('running_expense.corrected', $id, after: $changes, before: [
            'title' => (string) $current->title,
            'amount_minor' => (int) $current->amount_minor,
            'currency' => (string) $current->currency,
            'spent_on' => Carbon::parse($current->spent_on)->format('Y-m-d'),
            'category' => (string) $current->category,
        ]);

        return response()->json(['id' => $id]);
    }

    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('finance.expenses');

        $current = $this->find($id);
        DB::table('running_expenses')->where('id', $id)->update([
            'deleted_at' => DB::raw('now()'),
            'deleted_by' => app(AuthContext::class)->userId,
        ]);

        $this->audit('running_expense.removed', $id, before: [
            'title' => (string) $current->title,
            'amount_minor' => (int) $current->amount_minor,
            'currency' => (string) $current->currency,
            'spent_on' => Carbon::parse($current->spent_on)->format('Y-m-d'),
        ]);

        return response()->json(['id' => $id]);
    }

    /** @return array<string, list<mixed>> */
    private function rules(bool $required): array
    {
        $need = $required ? 'required' : 'sometimes';

        return [
            'title' => [$need, 'string', 'max:120'],
            'amount_minor' => [$need, 'integer', 'min:1', 'max:100000000000'],
            // A typo'd year would park the line in a month nobody opens.
            'spent_on' => [$need, 'date_format:Y-m-d', 'after_or_equal:2020-01-01', 'before_or_equal:'.Carbon::now()->addYear()->format('Y-m-d')],
            'category' => ['sometimes', Rule::in(self::CATEGORIES)],
            'currency' => ['sometimes', 'string', 'size:3', 'alpha'],
            'note' => ['sometimes', 'nullable', 'string', 'max:500'],
        ];
    }

    private function title(mixed $value): string
    {
        $title = $this->clean($value);
        if ($title === null) {
            throw ValidationException::withMessages(['title' => ['Say what it was spent on. / اكتب فيمَ صُرف المبلغ.']]);
        }

        return $title;
    }

    private function find(string $id): object
    {
        $row = DB::table('running_expenses')->where('id', $id)->whereNull('deleted_at')->first();
        if ($row === null) {
            abort(404, 'Not found.');
        }

        return $row;
    }

    /** @return array<string, mixed> */
    private function row(object $e): array
    {
        return [
            'id' => (string) $e->id,
            'spent_on' => Carbon::parse($e->spent_on)->format('Y-m-d'),
            'category' => (string) $e->category,
            'title' => (string) $e->title,
            'amount_minor' => (int) $e->amount_minor,
            'currency' => (string) $e->currency,
            'note' => $e->note,
            'by' => $e->by,
        ];
    }

    private function defaultCurrency(): string
    {
        $currency = DB::table('academies')->where('id', (string) app(AuthContext::class)->academyId)->value('default_currency');

        return is_string($currency) && strlen(trim($currency)) === 3 ? strtoupper(trim($currency)) : 'EGP';
    }

    private function clean(mixed $value): ?string
    {
        $v = is_string($value) ? trim($value) : null;

        return $v === null || $v === '' ? null : $v;
    }

    /**
     * @param  array<string, mixed>|null  $after
     * @param  array<string, mixed>|null  $before
     */
    private function audit(string $action, string $id, ?array $after = null, ?array $before = null): void
    {
        $ctx = app(AuthContext::class);
        Audit::log($action, 'running_expense', $id, (string) $ctx->academyId, $ctx->userId, $ctx->role, after: $after, before: $before);
    }
}
