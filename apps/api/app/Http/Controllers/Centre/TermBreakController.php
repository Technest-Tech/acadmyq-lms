<?php

declare(strict_types=1);

namespace App\Http\Controllers\Centre;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\TermBreak;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;

/**
 * The break between two terms — `/api/term-break`, behind `entitled:term_break` (Lingo, 2026-12-12).
 * Two dates: the term's last day of work and the day work resumes. Anyone signed in may read it
 * (the notice across the panel); setting, moving or removing it is the academy's own settings
 * (`settings.manage`). The rule, lessons and money, is in full in {@see TermBreak}.
 *
 * Each write runs as one DB::transaction: a refusal anywhere in it leaves no half-moved break (the
 * request's own transaction commits past a 422).
 */
final class TermBreakController extends Controller
{
    use InteractsWithScheduling;

    public function __construct(private readonly TermBreak $termBreak) {}

    /** GET /api/term-break — the break whose resume day has not come, or null. */
    public function show(): JsonResponse
    {
        return response()->json(['term_break' => $this->termBreak->current($this->currentAcademyId())]);
    }

    /** GET /api/term-break/preview?term_ends_on=&resumes_on= — what these dates would cancel. */
    public function preview(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');

        $data = $this->dates($request);

        return response()->json($this->termBreak->preview($this->currentAcademyId(), $data['term_ends_on'], $data['resumes_on']));
    }

    /** PUT /api/term-break — set the break, or move the current one to these dates. */
    public function update(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');

        $data = $this->dates($request);
        $academyId = $this->currentAcademyId();

        $result = DB::transaction(fn () => $this->termBreak->set(
            $academyId,
            $data['term_ends_on'],
            $data['resumes_on'],
            $this->ctx()->userId,
            $this->ctx()->role,
        ));

        return response()->json(['term_break' => $this->termBreak->current($academyId)] + $result);
    }

    /** DELETE /api/term-break — remove the current break: work resumes now. */
    public function destroy(): JsonResponse
    {
        Gate::authorize('settings.manage');

        $academyId = $this->currentAcademyId();
        $restored = DB::transaction(fn () => $this->termBreak->lift($academyId, $this->ctx()->userId, $this->ctx()->role));
        if ($restored === null) {
            abort(404, 'No term break is set.');
        }

        return response()->json(['ok' => true, 'restored' => $restored]);
    }

    /**
     * The two dates, checked: at least one closed day between them, the resume day still to come
     * (a break already over changes nothing), and no longer than a year.
     *
     * @return array{term_ends_on:string, resumes_on:string}
     */
    private function dates(Request $request): array
    {
        $data = $request->validate([
            'term_ends_on' => ['required', 'date_format:Y-m-d'],
            'resumes_on' => ['required', 'date_format:Y-m-d'],
        ]);

        $ends = Carbon::parse($data['term_ends_on']);
        $resumes = Carbon::parse($data['resumes_on']);
        $timezone = (string) (DB::table('academies')->where('id', $this->currentAcademyId())->value('timezone') ?: 'UTC');

        if ($resumes->lessThanOrEqualTo($ends->copy()->addDay())) {
            throw ValidationException::withMessages(['resumes_on' => ['Work resumes at least two days after the term ends. / يوم الرجوع يكون بعد نهاية الترم بيومين على الأقل.']]);
        }
        if ($data['resumes_on'] <= Carbon::now($timezone)->format('Y-m-d')) {
            throw ValidationException::withMessages(['resumes_on' => ['The day work resumes must be after today. / يوم الرجوع لازم يكون بعد النهارده.']]);
        }
        if ($ends->diffInDays($resumes) > 366) {
            throw ValidationException::withMessages(['resumes_on' => ['A term break is at most a year long. / أقصى مدة لإجازة الترم سنة واحدة.']]);
        }

        return $data;
    }
}
