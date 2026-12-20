<?php

declare(strict_types=1);

namespace App\Http\Controllers\Trials;

use App\Enums\SessionStatus;
use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\AttendanceService;
use App\Services\Enrolment\EnrolmentHandoff;
use App\Support\Audit;
use App\Support\CountryClocks;
use App\Support\DataTable;
use App\Support\DoneBy;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use App\Support\TrialBooking;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Free Trials (Free-Trials module) — the taster lesson's own desk: the day's trials, the ones whose
 * slot ended with no decision (attended / no-show), every trial the academy has run, and the
 * numbers that say whether trials are working.
 *
 * A CRM lead books its trial from the CRM (POST /crm/leads/{id}/trial), next to the person it is
 * for. POST /api/trials is this page's "add a trial" — a walk-in prospect or an existing student —
 * and writes through the same {@see TrialBooking}, so both produce identical rows.
 *
 * Two capabilities gate it: `trial.read` (list, stats) and `trial.manage` (book, record outcome,
 * cancel, convert). Both are OWNER-only; RLS scopes every query to the current academy.
 *
 * Every write here flows back to the CRM when the trial came from a lead: an outcome, a
 * cancellation and a conversion all land on that lead's timeline, and converting moves the lead
 * to SUBSCRIBED — so the two screens can never disagree about what happened to a person.
 */
final class TrialController extends Controller
{
    use InteractsWithScheduling;

    /** Outcomes an owner may set directly; CONVERTED is reached only through convert(). */
    private const EDITABLE_STATUSES = ['SCHEDULED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'];

    /** Durations the booking form offers — the same set the CRM's trial form uses. */
    private const DURATIONS = [15, 30, 45, 60, 90, 120];

    /** Cap on the "needs a decision" list the agenda carries; the true count travels beside it. */
    private const NEEDS_DECISION_LIMIT = 200;

    /** GET /api/trials — server-driven pipeline of trials joined to teacher, student and lead. */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('trial.read');

        $result = DataTable::paginate($this->baseQuery(), $request, [
            'idColumn' => 'tr.id',
            'searchable' => ['tr.lead_name', 's.full_name', 'cl.full_name', 'tr.lead_whatsapp', 'tr.lead_email'],
            'sortable' => [
                'scheduled' => 'tr.scheduled_at_utc',
                'created_at' => 'tr.created_at',
                'status' => 'tr.status',
            ],
            'filters' => [
                'status' => fn ($q, $value) => $q->where('tr.status', strtoupper((string) $value)),
                'teacher_id' => fn ($q, $value) => $q->where('tr.teacher_id', (string) $value),
                // Where the trial came from: the CRM pipeline, or booked directly here.
                'origin' => fn ($q, $value) => strtolower((string) $value) === 'crm'
                    ? $q->whereNotNull('tr.lead_id')
                    : $q->whereNull('tr.lead_id'),
                'upcoming' => fn ($q, $value) => (string) $value === '1'
                    ? $q->where('tr.status', 'SCHEDULED')->where('tr.scheduled_at_utc', '>=', now()->format('Y-m-d H:i:sP'))
                    : null,
                'decision' => fn ($q, $value) => (string) $value === 'needed' ? $this->needsDecision($q) : null,
                // A window of the ACADEMY's days, inclusive (the dashboard's "this week's trials").
                'from' => fn ($q, $value) => self::isDay($value)
                    ? $q->where('tr.scheduled_at_utc', '>=', $this->academyDayStart((string) $value)->format('Y-m-d H:i:sP'))
                    : null,
                'to' => fn ($q, $value) => self::isDay($value)
                    ? $q->where('tr.scheduled_at_utc', '<', $this->academyDayStart((string) $value)->addDay()->format('Y-m-d H:i:sP'))
                    : null,
                'added_by' => DoneBy::addedByFilter(),
            ],
            'defaultSort' => '-scheduled',
        ]);

        $result['rows'] = $result['rows']->map(fn (object $r): object => $this->present($r));

        return response()->json($result);
    }

    /**
     * GET /api/trials/agenda?date=YYYY-MM-DD&from=YYYY-MM-DD&to=YYYY-MM-DD[&teacher_id=]
     *
     * Everything the agenda board draws, in one read:
     *   • `trials` — the picked day's trials (academy-local day), earliest first, every status;
     *   • `days` — per local day in [from, to], how many live trials sit on it and how many of
     *     those still need a decision (the week strip's numbers and red dots);
     *   • `needs_decision` — every trial, ANY day, whose slot has ended with no outcome recorded,
     *     oldest first. Deliberately outside the picked window: a trial nobody resolved last week
     *     is exactly what a day view loses the moment it moves on.
     *
     * Days are the ACADEMY's days: an owner reading this from another timezone still sees the
     * academy's Tuesday. Defaults: date = academy today, from/to = date.
     */
    public function agenda(Request $request): JsonResponse
    {
        Gate::authorize('trial.read');

        $data = $request->validate([
            'date' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'from' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'to' => ['sometimes', 'nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
            'teacher_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        $timezone = $this->academyTimezone($this->currentAcademyId());
        $today = Carbon::now($timezone)->toDateString();
        $date = $data['date'] ?? $today;
        $from = $data['from'] ?? $date;
        $to = $data['to'] ?? $date;
        if (Carbon::parse($from)->diffInDays(Carbon::parse($to)) > 62) {
            throw ValidationException::withMessages(['to' => ['Pick a range of at most two months.']]);
        }
        $teacherId = $data['teacher_id'] ?? null;
        $forTeacher = fn ($q) => $teacherId !== null ? $q->where('tr.teacher_id', $teacherId) : $q;

        $dayStart = Carbon::parse($date, $timezone)->startOfDay();
        $trials = $forTeacher($this->baseQuery())
            ->where('tr.scheduled_at_utc', '>=', $dayStart->copy()->utc()->format('Y-m-d H:i:sP'))
            ->where('tr.scheduled_at_utc', '<', $dayStart->copy()->addDay()->utc()->format('Y-m-d H:i:sP'))
            ->orderBy('tr.scheduled_at_utc')
            ->get()
            ->map(fn (object $r): object => $this->present($r))
            ->values();

        // One grouped read for the strip. `at time zone` turns the instant into the academy's wall
        // clock, so ::date is the academy's calendar day.
        $rangeStart = Carbon::parse($from, $timezone)->startOfDay();
        $rangeEnd = Carbon::parse($to, $timezone)->startOfDay()->addDay();
        $nowSql = now()->format('Y-m-d H:i:sP');
        $buckets = $forTeacher(DB::table('trials as tr'))
            ->whereNull('tr.deleted_at')
            ->where('tr.status', '<>', 'CANCELLED')
            ->where('tr.scheduled_at_utc', '>=', $rangeStart->copy()->utc()->format('Y-m-d H:i:sP'))
            ->where('tr.scheduled_at_utc', '<', $rangeEnd->copy()->utc()->format('Y-m-d H:i:sP'))
            ->selectRaw('(tr.scheduled_at_utc at time zone ?)::date as day', [$timezone])
            ->selectRaw('count(*) as total')
            ->selectRaw("count(*) filter (where tr.status = 'SCHEDULED' and tr.scheduled_at_utc + make_interval(mins => tr.duration_minutes) <= ?::timestamptz) as needs_decision", [$nowSql])
            ->groupBy('day')
            ->get()
            ->keyBy(fn (object $b): string => Carbon::parse($b->day)->toDateString());

        $days = [];
        for ($d = $rangeStart->copy(); $d->lt($rangeEnd); $d->addDay()) {
            $key = $d->toDateString();
            $days[] = [
                'date' => $key,
                'total' => (int) ($buckets[$key]->total ?? 0),
                'needs_decision' => (int) ($buckets[$key]->needs_decision ?? 0),
            ];
        }

        $overdue = $this->needsDecision($forTeacher($this->baseQuery()));
        $overdueCount = (clone $overdue)->count();
        $overdueRows = $overdue
            ->orderBy('tr.scheduled_at_utc')
            ->limit(self::NEEDS_DECISION_LIMIT)
            ->get()
            ->map(fn (object $r): object => $this->present($r))
            ->values();

        return response()->json([
            'timezone' => $timezone,
            'today' => $today,
            'date' => $date,
            'trials' => $trials,
            'days' => $days,
            'needs_decision' => $overdueRows,
            'needs_decision_count' => $overdueCount,
        ]);
    }

    /**
     * GET /api/trials/teachers — what the "add a trial" form needs: the roster, the duration set
     * and the academy's timezone (the frame a typed date and time are read in). The CRM has its own
     * copy behind `entitled:crm`; this one is behind the trials gate, so an academy without the CRM
     * can still book from the trials page.
     */
    public function teachers(): JsonResponse
    {
        Gate::authorize('trial.manage');

        return response()->json([
            'teachers' => DB::table('teachers')
                ->whereNull('deleted_at')
                ->orderBy('full_name')
                ->get(['id', 'full_name', 'specialization']),
            'durations' => self::DURATIONS,
            'timezone' => $this->academyTimezone($this->currentAcademyId()),
        ]);
    }

    /** GET /api/trials/summary — headline stats for the page (counts + conversion rate). */
    public function summary(): JsonResponse
    {
        Gate::authorize('trial.read');

        $base = fn () => DB::table('trials')->whereNull('deleted_at');

        $byStatus = $base()
            ->select('status', DB::raw('count(*) as c'))
            ->groupBy('status')
            ->pluck('c', 'status');

        $scheduled = (int) ($byStatus['SCHEDULED'] ?? 0);
        $completed = (int) ($byStatus['COMPLETED'] ?? 0);
        $noShow = (int) ($byStatus['NO_SHOW'] ?? 0);
        $cancelled = (int) ($byStatus['CANCELLED'] ?? 0);
        $converted = (int) ($byStatus['CONVERTED'] ?? 0);

        // Conversion rate over trials that reached an outcome (i.e. excludes still-scheduled and
        // cancelled): converted ÷ (converted + completed-but-not-converted + no-show).
        $resolved = $converted + $completed + $noShow;
        $conversionRate = $resolved > 0 ? round(($converted / $resolved) * 100) : 0;

        $upcoming = (int) $base()
            ->where('status', 'SCHEDULED')
            ->where('scheduled_at_utc', '>=', now()->format('Y-m-d H:i:sP'))
            ->count();

        // "Today" is the academy's day, not the server's — an academy in Cairo reading this at
        // 01:00 UTC is still looking at yesterday's trials otherwise.
        $timezone = $this->academyTimezone($this->currentAcademyId());
        $dayStart = Carbon::now($timezone)->startOfDay();
        $today = (int) $base()
            ->whereIn('status', ['SCHEDULED', 'COMPLETED', 'NO_SHOW'])
            ->whereBetween('scheduled_at_utc', [
                $dayStart->copy()->utc()->format('Y-m-d H:i:sP'),
                $dayStart->copy()->addDay()->utc()->format('Y-m-d H:i:sP'),
            ])
            ->count();

        // A trial that missed its slot and was never resolved — the queue of "what happened?"
        // work this page exists to surface.
        $awaitingOutcome = (int) $base()
            ->where('status', 'SCHEDULED')
            ->where('scheduled_at_utc', '<', now()->format('Y-m-d H:i:sP'))
            ->count();

        // The red queue: a trial whose slot has ENDED with no outcome. Narrower than
        // awaiting-outcome (which counts from the start) — a trial in progress is not late.
        $needsDecision = (int) $base()
            ->where('status', 'SCHEDULED')
            ->whereRaw('scheduled_at_utc + make_interval(mins => duration_minutes) <= ?::timestamptz', [now()->format('Y-m-d H:i:sP')])
            ->count();

        $fromCrm = (int) $base()->whereNotNull('lead_id')->count();

        return response()->json([
            'total' => $scheduled + $completed + $noShow + $cancelled + $converted,
            'scheduled' => $scheduled,
            'upcoming' => $upcoming,
            'today' => $today,
            'awaiting_outcome' => $awaitingOutcome,
            'needs_decision' => $needsDecision,
            'completed' => $completed,
            'no_show' => $noShow,
            'cancelled' => $cancelled,
            'converted' => $converted,
            'from_crm' => $fromCrm,
            'conversion_rate' => $conversionRate,
        ]);
    }

    /**
     * POST /api/trials — book a trial for an existing student OR a prospect captured inline.
     * The CRM's own booking path (POST /crm/leads/{id}/trial) writes through the same
     * {@see TrialBooking} so both produce identical rows; this one exists for a trial with no
     * lead behind it — an existing student trying a second teacher, say.
     */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('trial.manage');

        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'teacher_id' => ['required', 'uuid'],
            'student_id' => ['sometimes', 'nullable', 'uuid'],
            'lead_name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'lead_whatsapp' => ['sometimes', 'nullable', 'string', 'max:32'],
            'lead_email' => ['sometimes', 'nullable', 'email', 'max:255'],
            'scheduled_at_utc' => ['sometimes', 'nullable', 'date'],
            'local_datetime' => ['sometimes', 'nullable', 'string'],
            'timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'student_timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'duration_minutes' => ['required', 'integer', 'min:1', 'max:600'],
            'outcome_notes' => ['sometimes', 'nullable', 'string', 'max:2000'],
        ]);

        $timezone = $this->academyTimezone($academyId); // the academy clock, whatever the device says
        $startUtc = $this->resolveInstant($data, $timezone);
        $duration = (int) $data['duration_minutes'];

        $trialId = TrialBooking::book($academyId, [
            'teacher_id' => $data['teacher_id'],
            'student_id' => $data['student_id'] ?? null,
            'lead_name' => $data['lead_name'] ?? null,
            'lead_whatsapp' => $data['lead_whatsapp'] ?? null,
            'lead_email' => $data['lead_email'] ?? null,
            'timezone' => $timezone,
            'student_timezone' => $data['student_timezone'] ?? null,
            'duration_minutes' => $duration,
            'outcome_notes' => $data['outcome_notes'] ?? null,
        ], $startUtc, $this->ctx()->userId, $this->ctx()->role);

        return response()->json([
            'trialId' => $trialId,
            'warnings' => $this->schedulingWarnings((string) $data['teacher_id'], $startUtc, $duration, $timezone, excludeTrialId: $trialId),
        ], 201);
    }

    /** PATCH /api/trials/{id} — record an outcome, edit notes, or reschedule the slot. */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('trial.manage');

        $academyId = $this->currentAcademyId();
        $trial = DB::table('trials')->where('id', $id)->whereNull('deleted_at')->first();
        if ($trial === null) {
            abort(404, 'Trial not found.');
        }
        if ((string) $trial->status === 'CONVERTED') {
            throw ValidationException::withMessages(['status' => ['A converted trial can no longer be changed.']]);
        }

        $data = $request->validate([
            'status' => ['sometimes', 'nullable', Rule::in(self::EDITABLE_STATUSES)],
            'outcome_notes' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'scheduled_at_utc' => ['sometimes', 'nullable', 'date'],
            'local_datetime' => ['sometimes', 'nullable', 'string'],
            'timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'student_timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'duration_minutes' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:600'],
        ]);

        $after = [];
        $before = [];
        if (array_key_exists('status', $data) && $data['status'] !== null && (string) $data['status'] !== (string) $trial->status) {
            $before['status'] = $trial->status;
            $after['status'] = $data['status'];
        }
        if (array_key_exists('outcome_notes', $data) && (string) $data['outcome_notes'] !== (string) $trial->outcome_notes) {
            $before['outcome_notes'] = $trial->outcome_notes;
            $after['outcome_notes'] = $data['outcome_notes'];
        }

        // Reschedule: a new instant (explicit UTC or local wall-clock) and/or a new duration.
        if (! empty($data['scheduled_at_utc']) || ! empty($data['local_datetime'])) {
            $timezone = $this->academyTimezone($this->currentAcademyId()); // the academy clock, whatever the device says
            $newStart = $this->resolveInstant($data, $timezone);
            $before['scheduled_at_utc'] = Carbon::parse($trial->scheduled_at_utc)->utc()->toIso8601String();
            $after['scheduled_at_utc'] = $newStart->format('Y-m-d H:i:sP');
            $after['timezone'] = $timezone;
        }
        if (! empty($data['duration_minutes']) && (int) $data['duration_minutes'] !== (int) $trial->duration_minutes) {
            $before['duration_minutes'] = (int) $trial->duration_minutes;
            $after['duration_minutes'] = (int) $data['duration_minutes'];
        }
        // Where the student lives — sent empty to say "the academy's own clock".
        if (array_key_exists('student_timezone', $data)) {
            $zone = TrialBooking::studentClock($data['student_timezone'], $this->academyTimezone($academyId));
            if ($zone !== ($trial->student_timezone ?? null)) {
                $before['student_timezone'] = $trial->student_timezone ?? null;
                $after['student_timezone'] = $zone;
            }
        }

        if ($after === []) {
            return response()->json(['ok' => true, 'changed' => []]);
        }

        DB::table('trials')->where('id', $id)->update($after + ['updated_at' => now()]);
        Audit::log('trial.update', 'trial', $id, $academyId, $this->ctx()->userId, $this->ctx()->role, after: $after, before: $before);

        // The lead this trial came from must hear about it — the CRM board is where someone
        // decides what to do next, and "she came and loved it" is that decision's whole input.
        if (isset($after['status'])) {
            $this->noteOnLead($trial, LeadTimeline::TRIAL_OUTCOME, [
                'trial_id' => $id,
                'status' => (string) $after['status'],
            ], $after['outcome_notes'] ?? $trial->outcome_notes);
        } elseif (isset($after['scheduled_at_utc']) || isset($after['duration_minutes'])) {
            $this->noteOnLead($trial, LeadTimeline::TRIAL_BOOKED, [
                'trial_id' => $id,
                'rescheduled' => true,
                'scheduled_at_utc' => Carbon::parse($after['scheduled_at_utc'] ?? $trial->scheduled_at_utc)->utc()->toIso8601String(),
                'duration_minutes' => (int) ($after['duration_minutes'] ?? $trial->duration_minutes),
            ]);
        }

        // A moved slot is checked like a new booking: told about a clash, never stopped by it.
        $warnings = isset($after['scheduled_at_utc']) || isset($after['duration_minutes'])
            ? $this->schedulingWarnings(
                (string) $trial->teacher_id,
                Carbon::parse($after['scheduled_at_utc'] ?? $trial->scheduled_at_utc)->utc(),
                (int) ($after['duration_minutes'] ?? $trial->duration_minutes),
                (string) ($after['timezone'] ?? $trial->timezone),
                excludeTrialId: $id,
            )
            : [];

        return response()->json(['ok' => true, 'changed' => array_keys($after), 'warnings' => $warnings]);
    }

    /**
     * POST /api/trials/{id}/convert — link a completed lead trial to the real student it became.
     * The student is created first via the normal student-creation flow (POST /students), so this
     * endpoint only records the linkage: stamp `converted_student_id`, adopt `student_id`, and move
     * the trial to CONVERTED. Idempotency: a trial that is already CONVERTED is rejected.
     *
     * A trial that came from a lead carries that lead across with it: the lead is linked to the
     * same student and lands on SUBSCRIBED, because converting the trial and subscribing the lead
     * are the same event seen from two screens.
     */
    public function convert(Request $request, string $id): JsonResponse
    {
        Gate::authorize('trial.manage');

        $academyId = $this->currentAcademyId();
        $trial = DB::table('trials')->where('id', $id)->whereNull('deleted_at')->first();
        if ($trial === null) {
            abort(404, 'Trial not found.');
        }
        if ((string) $trial->status === 'CONVERTED') {
            throw ValidationException::withMessages(['trial' => ['This trial has already been converted.']]);
        }

        $data = $request->validate([
            'student_id' => ['required', 'uuid'],
            // What the trial lesson counts as now that the prospect is a student: on the student
            // (their package or bill), for the teacher's pay, both, or neither — the default, and
            // all a trial ever was before.
            'charge_student' => ['sometimes', 'boolean'],
            'pay_teacher' => ['sometimes', 'boolean'],
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);
        if (DB::table('students')->where('id', $data['student_id'])->whereNull('deleted_at')->doesntExist()) {
            throw ValidationException::withMessages(['student_id' => ['Unknown or inactive student.']]);
        }

        // The same money call as marking a lesson free, so the same capability makes it: without
        // it the trial converts as it always did, counted nowhere.
        $mayBill = Gate::allows('session.bill_override');
        $charge = $mayBill && (bool) ($data['charge_student'] ?? false);
        $pay = $mayBill && (bool) ($data['pay_teacher'] ?? false);
        if (($charge || $pay) && (string) $trial->status !== 'COMPLETED') {
            throw ValidationException::withMessages(['trial' => ['Only a trial the student attended can count on the student or for the teacher. / لا تُحسب على الطالب أو للمعلم إلا حصة تجريبية حضرها الطالب.']]);
        }

        // One unit: a payout or bill refusing the lesson must not leave the trial converted.
        $sessionId = DB::transaction(function () use ($trial, $id, $academyId, $data, $charge, $pay): ?string {
            DB::table('trials')->where('id', $id)->update([
                'student_id' => $trial->student_id ?? $data['student_id'],
                'converted_student_id' => $data['student_id'],
                'status' => 'CONVERTED',
                'updated_at' => now(),
            ]);

            $sessionId = $charge || $pay
                ? $this->recordTrialLesson($trial, (string) $data['student_id'], $charge, $pay, $data['reason'] ?? null)
                : null;

            Audit::log('trial.convert', 'trial', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['converted_student_id' => $data['student_id'], 'status' => 'CONVERTED']
                    + ($sessionId !== null ? ['session_id' => $sessionId, 'charge_student' => $charge, 'pay_teacher' => $pay] : []),
                before: ['status' => $trial->status]);

            return $sessionId;
        });

        // An enrolment request that booked this trial from the centre's inbox is ENROLLED now.
        app(EnrolmentHandoff::class)->trialConverted($id, (string) $data['student_id'], $this->ctx()->userId, $this->ctx()->role);

        if ($trial->lead_id !== null) {
            $subscribed = DB::table('crm_leads')
                ->where('id', $trial->lead_id)
                ->whereNull('deleted_at')
                ->whereNull('converted_student_id')
                ->update([
                    'converted_student_id' => $data['student_id'],
                    'status' => 'SUBSCRIBED',
                    'work_version' => DB::raw('work_version + 1'),
                    'follow_up_at' => DB::raw("case when payment_state='PENDING' then follow_up_at end"),
                    'follow_up_time' => DB::raw("case when payment_state='PENDING' then follow_up_time end"),
                    'next_action' => DB::raw("case when payment_state='PENDING' then next_action end"),
                    'lost_reason' => null,
                    'updated_at' => now(),
                ]);
            if ($subscribed > 0) {
                LeadTimeline::log($academyId, (string) $trial->lead_id, LeadTimeline::CONVERTED,
                    meta: ['student_id' => $data['student_id'], 'trial_id' => $id],
                    userId: $this->ctx()->userId);
            }
        }

        return response()->json(['ok' => true, 'studentId' => $data['student_id'], 'sessionId' => $sessionId]);
    }

    /**
     * The trial, written into the new student's lessons so it can count: a one-off lesson at the
     * trial's time, with its teacher and length, recorded FREE — the status a trial lesson has
     * always had — with the academy's call on it, exactly as the free-lesson popup records one.
     * Charged, it comes off the student's package or onto their bill like any lesson; paid, it
     * goes on the teacher's statement at their rate.
     */
    private function recordTrialLesson(object $trial, string $studentId, bool $charge, bool $pay, ?string $reason): string
    {
        $sessionId = (string) Str::uuid();
        $startUtc = Carbon::parse($trial->scheduled_at_utc)->utc();
        DB::table('sessions')->insert([
            'id' => $sessionId,
            'academy_id' => $trial->academy_id,
            'student_id' => $studentId,
            'teacher_id' => $trial->teacher_id,
            'schedule_id' => null, // one-off: never owned by a timetable, never touched by the generator
            'slot_id' => null,
            'occurrence_local_date' => null,
            'scheduled_at_utc' => $startUtc->format('Y-m-d H:i:sP'),
            'duration_minutes' => (int) $trial->duration_minutes,
            'status' => 'SCHEDULED',
        ]);
        Audit::log('session.created', 'session', $sessionId, (string) $trial->academy_id, $this->ctx()->userId, $this->ctx()->role, after: [
            'student_id' => $studentId,
            'teacher_id' => $trial->teacher_id,
            'scheduled_at_utc' => $startUtc->toIso8601String(),
            'duration_minutes' => (int) $trial->duration_minutes,
            'ad_hoc' => true,
            'trial_id' => $trial->id,
        ]);

        $session = DB::table('sessions')->where('id', $sessionId)->first();
        app(AttendanceService::class)->record($session, SessionStatus::Free, $reason !== null && trim($reason) !== '' ? trim($reason) : null, $this->ctx()->userId, $this->ctx()->role, $charge, $pay);

        return $sessionId;
    }

    private static function isDay(mixed $value): bool
    {
        return is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) === 1;
    }

    /** Midnight of an academy-local day (YYYY-MM-DD), as a UTC instant. */
    private function academyDayStart(string $day): Carbon
    {
        return Carbon::parse($day, $this->academyTimezone($this->currentAcademyId()))->startOfDay()->utc();
    }

    /** DELETE /api/trials/{id} — cancel a trial (kept in the pipeline as CANCELLED, not removed). */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('trial.manage');

        $academyId = $this->currentAcademyId();
        $trial = DB::table('trials')->where('id', $id)->whereNull('deleted_at')->first();
        if ($trial === null) {
            abort(404, 'Trial not found.');
        }
        if ((string) $trial->status === 'CONVERTED') {
            throw ValidationException::withMessages(['trial' => ['A converted trial cannot be cancelled.']]);
        }

        DB::table('trials')->where('id', $id)->update(['status' => 'CANCELLED', 'updated_at' => now()]);
        Audit::log('trial.cancel', 'trial', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['status' => 'CANCELLED'], before: ['status' => $trial->status]);

        $this->noteOnLead($trial, LeadTimeline::TRIAL_OUTCOME, [
            'trial_id' => $id,
            'status' => 'CANCELLED',
        ]);

        return response()->json(['ok' => true]);
    }

    /**
     * DELETE /api/trials/{id}/permanent — take a trial off the record entirely (any status,
     * converted included). Unlike cancel it leaves no row behind: the trial drops out of the list,
     * the stats, the calendar and the lead's card. The student a conversion created is untouched —
     * that person is real whether or not the trial that found them is kept.
     *
     * Soft-deleted (`deleted_at`) like every other tenant record, so every reader already skips it.
     */
    public function remove(string $id): JsonResponse
    {
        Gate::authorize('trial.manage');

        $academyId = $this->currentAcademyId();
        $trial = DB::table('trials')->where('id', $id)->whereNull('deleted_at')->first();
        if ($trial === null) {
            abort(404, 'Trial not found.');
        }

        DB::table('trials')->where('id', $id)->update(['deleted_at' => now(), 'updated_at' => now()]);
        Audit::log('trial.delete', 'trial', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: [
                'status' => $trial->status,
                'lead_id' => $trial->lead_id,
                'student_id' => $trial->student_id,
                'lead_name' => $trial->lead_name,
                'scheduled_at_utc' => Carbon::parse($trial->scheduled_at_utc)->utc()->toIso8601String(),
            ]);

        // The lead's timeline still says a trial was booked — say what became of it.
        $this->noteOnLead($trial, LeadTimeline::TRIAL_OUTCOME, [
            'trial_id' => $id,
            'status' => 'DELETED',
        ]);

        return response()->json(['ok' => true]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** Every live trial joined to its teacher, student and CRM lead — the one shape every read returns. */
    private function baseQuery(): Builder
    {
        // Who booked each trial rides along on every read (list, agenda, red queue), as "Done by".
        return DoneBy::joinCreator(DB::table('trials as tr')
            ->leftJoin('teachers as t', 't.id', '=', 'tr.teacher_id')
            ->leftJoin('students as s', 's.id', '=', 'tr.student_id')
            ->leftJoin('crm_leads as cl', 'cl.id', '=', 'tr.lead_id')
            ->whereNull('tr.deleted_at')
            ->select([
                'tr.id', 'tr.teacher_id', 'tr.student_id', 'tr.lead_id', 'tr.lead_name',
                'tr.lead_whatsapp', 'tr.lead_email', 'tr.timezone', 'tr.student_timezone', 'tr.scheduled_at_utc',
                'tr.duration_minutes', 'tr.status', 'tr.outcome_notes',
                'tr.converted_student_id', 'tr.created_at',
                't.full_name as teacher_name',
                's.full_name as student_name',
                's.whatsapp_phone as student_whatsapp',
                's.country as student_home_country',
                'cl.full_name as crm_lead_name',
                'cl.whatsapp_phone as crm_lead_whatsapp',
                'cl.source as crm_source',
            ]), 'trial', 'trial.create', 'tr.id', 'tr.academy_id');
    }

    /**
     * Still SCHEDULED after its slot ENDED — nobody said whether the prospect came. The trials
     * page paints these red and the group alert TRIAL_NOT_MARKED chases them.
     */
    private function needsDecision(Builder $query): Builder
    {
        return $query
            ->where('tr.status', 'SCHEDULED')
            ->whereRaw('tr.scheduled_at_utc + make_interval(mins => tr.duration_minutes) <= ?::timestamptz', [now()->format('Y-m-d H:i:sP')]);
    }

    private function present(object $r): object
    {
        $start = Carbon::parse($r->scheduled_at_utc)->utc();
        $r->scheduled_at_utc = $start->toIso8601String();
        $r->ends_at_utc = $start->copy()->addMinutes((int) $r->duration_minutes)->toIso8601String();
        $r->created_at = Carbon::parse($r->created_at)->utc()->toIso8601String();
        $r->duration_minutes = (int) $r->duration_minutes;
        $r->display_name = $r->student_name ?? $r->crm_lead_name ?? $r->lead_name;
        // The number to call — whoever the trial is for.
        $r->contact_whatsapp = $r->student_whatsapp ?? $r->crm_lead_whatsapp ?? $r->lead_whatsapp;
        unset($r->student_whatsapp, $r->crm_lead_whatsapp);
        // The clock the student lives on: the one picked for this trial, else an existing student's
        // country's usual one. Null = the academy's own; the board only prints a different hour.
        $zone = $r->student_timezone ?? CountryClocks::usual($r->student_home_country ?? null);
        $r->student_timezone = $zone !== null && $zone !== (string) $r->timezone ? $zone : null;
        $r->student_country = $r->student_timezone !== null
            ? (CountryClocks::countryOf($r->student_timezone) ?? ($r->student_home_country ?? null))
            : ($r->student_home_country ?? null);
        unset($r->student_home_country);
        $r->is_lead = $r->student_id === null;
        $r->from_crm = $r->lead_id !== null;
        $r->needs_decision = $r->status === 'SCHEDULED' && $start->copy()->addMinutes($r->duration_minutes)->lte(now());

        return $r;
    }

    /**
     * Mirror something that happened to a trial onto the CRM lead it belongs to. A no-op for a
     * trial booked straight from this page (no lead) — the link is what makes it meaningful.
     *
     * @param  array<string,mixed>  $meta
     */
    private function noteOnLead(object $trial, string $type, array $meta, ?string $body = null): void
    {
        if ($trial->lead_id === null) {
            return;
        }

        LeadWork::trial((string) $trial->academy_id, (string) $trial->lead_id, (string) $trial->id, $this->ctx()->userId);
        LeadTimeline::log(
            (string) $trial->academy_id,
            (string) $trial->lead_id,
            $type,
            $body,
            $meta,
            $this->ctx()->userId,
        );
    }
}
