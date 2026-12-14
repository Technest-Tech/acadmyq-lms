<?php

declare(strict_types=1);

namespace App\Http\Controllers\Scheduling;

use App\Domain\LessonPolicy;
use App\Domain\OutcomeLock;
use App\Domain\SessionClassifier;
use App\Domain\StudentCancelCharge;
use App\Enums\SessionStatus;
use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\AttendanceService;
use App\Services\CentreSubscriptions;
use App\Services\Invoicing;
use App\Services\LessonPackages;
use App\Services\SessionDurationCorrection;
use App\Support\Audit;
use App\Support\DoneBy;
use App\Support\Entitlement;
use App\Support\OfficeNote;
use App\Support\ReportFields;
use App\Support\StudentTeachers;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

/**
 * Per-session operations that act on EXACTLY ONE occurrence without disturbing the series
 * (R-SCH-2, §5.2/5.3): ad-hoc create, reschedule (cancel-origin + linked successor, §3.6),
 * and cancel (non-billable status only — billable ABSENT_* outcomes are Sprint 6, AC-5.12).
 *
 * Conflict & availability checks are soft guidance returned as `warnings`; they never block
 * (§3.7). A TEACHER may only reschedule/cancel sessions they teach (§3.6); ad-hoc creation is
 * `schedule.manage`, which Teachers do not hold.
 */
final class SessionController extends Controller
{
    use InteractsWithScheduling;

    private const NON_BILLABLE_CANCELS = [
        'teacher' => 'CANCELLED_BY_TEACHER',
        'student' => 'CANCELLED_BY_STUDENT',
    ];

    /** Most rows {@see day()} will return for one window. Sized for a busy academy's month. */
    private const DAY_WINDOW_LIMIT = 3000;

    /**
     * How long after a lesson ENDS the teacher still has to record its outcome before the lesson
     * counts as overdue ({@see overdue()}). Four hours is the grace the academy asked for: long
     * enough that a teacher marking their day in one sitting is never chased, short enough that a
     * forgotten lesson surfaces the same day.
     */
    private const OVERDUE_GRACE_HOURS = 4;

    /** Row cap for {@see overdue()}. The exact count is returned separately, so a cap never lies. */
    private const OVERDUE_LIMIT = 500;

    /**
     * The waiting-to-be-marked queues never hold a removed student's lesson. The removal already
     * cancels and hides them; this is the second lock, because lessons that slipped past it once
     * (a timetable that kept generating for a student deleted before the wind-down) sat there for weeks.
     */
    private const STUDENT_NOT_REMOVED = 'not exists (select 1 from students rm_st where rm_st.id = se.student_id and rm_st.deleted_at is not null)';

    /**
     * Join each lesson's FIRST "Following" click (who, when) so a row can show that a supervisor
     * is already on it. `distinct on` keeps it to one row per lesson, so the join never fans out.
     */
    private function joinFirstFollowUp(Builder $query): Builder
    {
        $first = DB::table('session_follow_ups')
            ->select(['session_id', 'user_id', 'followed_at'])
            ->distinct('session_id')
            ->orderBy('session_id')
            ->orderBy('followed_at');

        return $query
            ->leftJoinSub($first, 'fu', 'fu.session_id', '=', 'se.id')
            ->leftJoin('users as fuu', 'fuu.id', '=', 'fu.user_id')
            ->addSelect(['fu.followed_at', 'fu.user_id as followed_by_user_id', 'fuu.full_name as followed_by_name']);
    }

    /**
     * Join the lesson teacher's meeting link and their FIRST press of Enter on it, so the teacher's
     * row can open the room and everyone's row can show when the teacher went in. Grouped by
     * (session, teacher) and joined on both, so a lesson handed to another teacher shows the new
     * teacher's press, never the old one's.
     */
    private function joinTeacherEntry(Builder $query): Builder
    {
        $first = DB::table('session_joins')
            ->selectRaw('session_id, teacher_id, min(joined_at) as joined_at')
            ->groupBy('session_id', 'teacher_id');

        return $query
            ->leftJoinSub($first, 'sj', function ($join) {
                $join->on('sj.session_id', '=', 'se.id')->on('sj.teacher_id', '=', 'se.teacher_id');
            })
            ->addSelect(['te.meeting_url', 'te.meeting_url_2', 'sj.joined_at as teacher_joined_at']);
    }

    /**
     * Join who a substitute replaced on the lesson and why (backup / leave cover), so the row can
     * say "بديل عن …". All null on a lesson its own teacher takes.
     */
    private function joinSubstitute(Builder $query): Builder
    {
        return $query
            ->leftJoin('teachers as sub_ot', 'sub_ot.id', '=', 'se.original_teacher_id')
            ->addSelect(['se.original_teacher_id', 'sub_ot.full_name as original_teacher_name', 'se.substitute_kind']);
    }

    /**
     * Join who recorded the lesson's outcome (attended, absent, cancelled, free) — the attendance
     * page's "Done by" column. `done_by_teacher` says the lesson's own teacher marked it, so the
     * page can tell a teacher's self-marking from a supervisor's. Null on a lesson still pending.
     */
    private function joinDoneBy(Builder $query): Builder
    {
        return $query
            ->leftJoin('users as dbu', 'dbu.id', '=', 'se.outcome_set_by')
            ->addSelect(['se.outcome_set_by as done_by_user_id', 'dbu.full_name as done_by_name'])
            ->selectRaw('coalesce(se.outcome_set_by = te.user_id, false) as done_by_teacher');
    }

    /**
     * `?mine=1` — the attendance page's "My lessons" tab: only the lessons of students the CALLER
     * added. An academy running several supervisors splits its students between them, and each
     * one works their own list; "All lessons" (no flag) is the whole academy as before. Who added
     * a student is read from its `student.create` audit entry, the same answer as the students
     * list's "Done by" column. Applies to the overdue list too, so the panel above the worklist
     * follows the same tab.
     */
    private function scopeToCallersStudents(Request $request, Builder $query): void
    {
        if (filter_var($request->query('mine', false), FILTER_VALIDATE_BOOLEAN)) {
            DoneBy::createdBy($query, (string) $this->ctx()->userId, 'student', 'student.create', 'se.student_id', 'se.academy_id');
        }
    }

    /** Present a row's timestamps as UTC ISO strings (the joins above add `followed_at`/`teacher_joined_at`). */
    private function presentRowTimes(object $r): object
    {
        $r->scheduled_at_utc = Carbon::parse($r->scheduled_at_utc)->utc()->toIso8601String();
        $r->followed_at = isset($r->followed_at) ? Carbon::parse($r->followed_at)->utc()->toIso8601String() : null;
        $r->followed_by_user_id = isset($r->followed_by_user_id) ? (string) $r->followed_by_user_id : null;
        if (property_exists($r, 'done_by_teacher')) {
            $r->done_by_teacher = (bool) $r->done_by_teacher;
        }
        if (property_exists($r, 'teacher_joined_at')) {
            $r->teacher_joined_at = $r->teacher_joined_at !== null ? Carbon::parse($r->teacher_joined_at)->utc()->toIso8601String() : null;
        }

        return $r;
    }

    /**
     * POST /api/sessions — a one-off session not tied to any schedule (AC-5.10).
     *
     * Gated on `session.create`, which a TEACHER now also holds so they can log a class the
     * timetable never produced (e.g. a make-up lesson). That capability is deliberately narrower
     * than `schedule.manage`: it mints one ad-hoc occurrence, it does NOT let a teacher rewrite a
     * weekly timetable. A TEACHER is confined to their own roster and is always recorded as the
     * teacher, so they can never mint a billable class for someone else's student.
     */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('session.create');

        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'student_id' => ['required', 'uuid'],
            'teacher_id' => ['sometimes', 'nullable', 'uuid'],
            'scheduled_at_utc' => ['sometimes', 'nullable', 'date'],
            'local_datetime' => ['sometimes', 'nullable', 'string'],
            'timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'duration_minutes' => ['required', 'integer', 'min:1', 'max:600'],
        ]);

        if (DB::table('students')->where('id', $data['student_id'])->whereNull('deleted_at')->doesntExist()) {
            throw ValidationException::withMessages(['student_id' => ['Unknown or inactive student.']]);
        }

        // A TEACHER may only ever create a class for themselves, and only for a student currently
        // assigned to them (one of the student's teachers). Any teacher_id they send is ignored
        // rather than rejected — the caller's own identity is the only one that can hold here.
        if ($this->ctx()->role === 'TEACHER') {
            $ownTeacherId = $this->callerTeacherId();
            if ($ownTeacherId === null) {
                abort(403, 'No teacher record for this user.');
            }
            if (! StudentTeachers::teaches($data['student_id'], $ownTeacherId)) {
                abort(403, 'Not your student.');
            }
            $teacherId = $ownTeacherId;
        } else {
            $teacherId = $data['teacher_id'] ?? StudentTeachers::defaultFor($data['student_id']);
        }

        if ($teacherId === null) {
            throw ValidationException::withMessages(['teacher_id' => ['No teacher given and the student has none assigned.']]);
        }
        $this->assertActiveTeacher($teacherId);

        $timezone = $this->academyTimezone($academyId); // the academy clock, whatever the device says
        $startUtc = $this->resolveInstant($data, $timezone);
        $duration = (int) $data['duration_minutes'];

        // A centre's desk records by hand a lot: the same student at the same minute is a slip (the
        // same lesson entered twice, or recorded instead of marking the timetable's), and each
        // copy would count on the block and pay the teacher.
        if (Entitlement::hasCapability($academyId, 'centre') && DB::table('sessions')
            ->where('student_id', $data['student_id'])
            ->where('scheduled_at_utc', $startUtc->format('Y-m-d H:i:sP'))
            ->whereNull('hidden_at')
            ->whereNotIn('status', [SessionStatus::CancelledByTeacher->value, SessionStatus::CancelledByStudent->value, SessionStatus::Rescheduled->value])
            ->exists()) {
            throw ValidationException::withMessages(['scheduled_at_utc' => ['This student already has a lesson at this time: mark that one. / لدى هذا الطالب حصة في هذا الموعد بالفعل: سجّلها هي.']]);
        }

        $sessionId = (string) Str::uuid();
        DB::table('sessions')->insert([
            'id' => $sessionId,
            'academy_id' => $academyId,
            'student_id' => $data['student_id'],
            'teacher_id' => $teacherId,
            'schedule_id' => null, // ad-hoc: never owned by a schedule, never touched by the generator
            'slot_id' => null,
            'occurrence_local_date' => null,
            'scheduled_at_utc' => $startUtc->format('Y-m-d H:i:sP'),
            'duration_minutes' => $duration,
            'status' => 'SCHEDULED',
        ]);

        Audit::log('session.created', 'session', $sessionId, $academyId, $this->ctx()->userId, $this->ctx()->role, after: [
            'student_id' => $data['student_id'],
            'teacher_id' => $teacherId,
            'scheduled_at_utc' => $startUtc->toIso8601String(),
            'duration_minutes' => $duration,
            'ad_hoc' => true,
        ]);

        return response()->json([
            'sessionId' => $sessionId,
            'warnings' => $this->schedulingWarnings($teacherId, $startUtc, $duration, $timezone, $sessionId),
        ], 201);
    }

    /**
     * POST /api/sessions/{id}/reschedule — move one occurrence: mark the original RESCHEDULED
     * (non-billable, audit-visible) and create a linked SCHEDULED successor pointing back via
     * original_session_id. Exactly two rows change; the series is untouched (AC-5.3, §3.6).
     */
    public function reschedule(Request $request, string $sessionId): JsonResponse
    {
        Gate::authorize('session.reschedule');

        $academyId = $this->currentAcademyId();
        $session = $this->findOwnedSession($sessionId);

        $data = $request->validate([
            'scheduled_at_utc' => ['sometimes', 'nullable', 'date'],
            'local_datetime' => ['sometimes', 'nullable', 'string'],
            'timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'duration_minutes' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:600'],
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);

        // A session may be rescheduled only ONCE, and only while it is still SCHEDULED. An origin
        // that is already RESCHEDULED has spawned its successor; one that is cancelled/attended has
        // reached a terminal outcome. Rescheduling it again would mint a second successor — a
        // phantom SCHEDULED row that shows up on the attendance/day view — and that successor would
        // then "overlap" the first, producing the misleading same-teacher conflict warning. Reject
        // up front so the operation is idempotent (the atomic status guard below closes the race
        // where two near-simultaneous submits both pass this check).
        if ($session->status !== 'SCHEDULED') {
            throw ValidationException::withMessages([
                'session' => ['This session can no longer be rescheduled. / لم يعد بالإمكان إعادة جدولة هذه الحصة.'],
            ]);
        }

        $timezone = $this->academyTimezone($academyId); // the academy clock, whatever the device says
        $newStart = $this->resolveInstant($data, $timezone);
        $duration = (int) ($data['duration_minutes'] ?? $session->duration_minutes);

        // 1) The origin row becomes RESCHEDULED — a non-billable, "touched" marker the generator
        //    will never resurrect or duplicate (§4.5, TC-5.9). The status='SCHEDULED' guard makes
        //    the transition atomic: only the first of two racing submits flips it and proceeds to
        //    create the successor; the loser sees 0 rows and bails without minting a duplicate.
        $claimed = DB::table('sessions')->where('id', $sessionId)->where('status', 'SCHEDULED')->update([
            'status' => 'RESCHEDULED',
            'status_reason' => $data['reason'] ?? null,
            'updated_at' => now(),
        ]);
        if ($claimed === 0) {
            throw ValidationException::withMessages([
                'session' => ['This session can no longer be rescheduled. / لم يعد بالإمكان إعادة جدولة هذه الحصة.'],
            ]);
        }

        // 2) The successor is a normal standalone SCHEDULED row linked back to the origin. It is
        //    NOT tied to the schedule/slot (schedule_id null), so regeneration leaves it alone.
        $successorId = (string) Str::uuid();
        DB::table('sessions')->insert([
            'id' => $successorId,
            'academy_id' => $academyId,
            'student_id' => $session->student_id,
            'teacher_id' => $session->teacher_id,
            'schedule_id' => null,
            'slot_id' => null,
            'occurrence_local_date' => null,
            'scheduled_at_utc' => $newStart->format('Y-m-d H:i:sP'),
            'duration_minutes' => $duration,
            'status' => 'SCHEDULED',
            'original_session_id' => $sessionId,
            'course' => $session->course ?? null,
            // A substitute on the lesson goes with it to its new time.
            'original_teacher_id' => $session->original_teacher_id ?? null,
            'substitute_kind' => $session->substitute_kind ?? null,
        ]);

        Audit::log('session.rescheduled', 'session', $sessionId, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: ['scheduled_at_utc' => Carbon::parse($session->scheduled_at_utc)->utc()->toIso8601String(), 'status' => $session->status],
            after: ['successor_session_id' => $successorId, 'scheduled_at_utc' => $newStart->toIso8601String(), 'status' => 'RESCHEDULED']);

        return response()->json([
            'sessionId' => $successorId,
            'originalSessionId' => $sessionId,
            'warnings' => $this->schedulingWarnings((string) $session->teacher_id, $newStart, $duration, $timezone, $successorId),
        ], 201);
    }

    /**
     * POST /api/sessions/{id}/cancel — cancel one occurrence (§5.3, §5.4). A cancellation defaults
     * to non-billable, but the academy may attach a per-session billing override: `charge_student`
     * (bill a late-cancel fee, at the full session price) and/or `pay_teacher`, with `reason` shown
     * to the parent on the resulting invoice line. Routed through {@see AttendanceService} so the
     * billing + payout hooks fire exactly as they do for any other outcome (single source of truth).
     */
    public function cancel(Request $request, AttendanceService $service, string $sessionId): JsonResponse
    {
        Gate::authorize('session.cancel');

        $session = $this->findOwnedSession($sessionId);

        $data = $request->validate([
            'cancelled_by' => ['required', Rule::in(array_keys(self::NON_BILLABLE_CANCELS))],
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
            'charge_student' => ['sometimes', 'boolean'],
            'pay_teacher' => ['sometimes', 'boolean'],
            // How much of the lesson the teacher is paid when pay_teacher is true: a quarter, a
            // half or the whole lesson (the default). Ignored when the teacher is not paid.
            'teacher_pay_percent' => ['sometimes', 'nullable', 'integer', Rule::in([25, 50, 100])],
        ]);

        $next = SessionStatus::from(self::NON_BILLABLE_CANCELS[$data['cancelled_by']]);
        // Charging the student / paying the teacher anyway is the money half of a cancellation
        // (session.bill_override). Without it the cancellation stands with the standard verdict.
        $mayBill = Gate::allows('session.bill_override');
        $billOverride = StudentCancelCharge::charge((string) $session->academy_id, $next, StudentCancelCharge::chosen($data, $mayBill));
        $teacherOverride = $mayBill && (bool) ($data['pay_teacher'] ?? false);
        $prevStatus = (string) $session->status;

        $shareBp = isset($data['teacher_pay_percent']) ? (int) $data['teacher_pay_percent'] * 100 : null;
        // The academy's lesson policy, where it wrote one, answers whatever the caller left open.
        $policy = LessonPolicy::decide((string) $session->academy_id, $next, $data, $mayBill);
        if ($policy !== null) {
            ['bill' => $billOverride, 'teacher' => $teacherOverride, 'shareBp' => $shareBp] = $policy;
        }
        $result = $service->record($session, $next, $data['reason'] ?? null, $this->ctx()->userId, $this->ctx()->role, $billOverride, $teacherOverride, $shareBp);

        Audit::log('session.cancelled', 'session', $sessionId, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role,
            before: ['status' => $prevStatus],
            after: ['status' => $result['status'], 'cancelled_by' => $data['cancelled_by'], 'reason' => $data['reason'] ?? null, 'charge_student' => $billOverride, 'pay_teacher' => $teacherOverride, 'teacher_pay_percent' => $teacherOverride ? ($shareBp !== null ? intdiv($shareBp, 100) : 100) : null]);

        return response()->json(['ok' => true, 'status' => $result['status'], 'billed' => $result['billed']]);
    }

    /**
     * DELETE /api/sessions/{id} — take a lesson off the books entirely: it was never meant to be.
     *
     * The row is kept as a tombstone rather than removed, for two reasons. A generated lesson that
     * disappeared would simply be generated again on the next nightly roll, because its timetable
     * still implies it; and a row other records point at (its report, the audit trail) must not
     * vanish from under them. So the lesson becomes a cancellation that charges nobody and pays
     * nobody — through {@see AttendanceService}, the same path every other outcome takes, so a
     * marked lesson's invoice line, package minutes and payout accrual are all reversed — and is
     * then hidden from every planning surface, the way a removed student's lessons are.
     *
     * The money guards are the service's: a lesson on a CLOSED invoice or a FINALIZED payout is
     * refused, exactly as undoing its attendance would be. A moved lesson (RESCHEDULED) carries
     * no money and its replacement is a separate row, so it is only hidden.
     *
     * `?keep_money=1` is the way out when those guards refuse (a package closed and billed, a
     * closed invoice, a finalized salary): the lesson only leaves the schedule. Nothing is
     * reversed — its package lessons, bill line and salary line stay exactly as they are, since
     * that money is already settled. The audit row records it was a schedule-only delete.
     */
    public function destroy(Request $request, AttendanceService $service, string $sessionId): JsonResponse
    {
        Gate::authorize('session.delete');

        $session = $this->findOwnedSession($sessionId);

        if ($request->boolean('keep_money')) {
            $service->hide($sessionId, $this->ctx()->userId);
            Audit::log('session.deleted', 'session', $sessionId, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role,
                before: ['status' => (string) $session->status, 'billed' => (bool) $session->billed, 'paid_to_teacher' => (bool) $session->paid_to_teacher],
                after: ['keep_money' => true]);

            return response()->json(['ok' => true, 'keep_money' => true]);
        }

        $this->deleteLesson($service, $session);

        return response()->json(['ok' => true]);
    }

    /** Most lesson ids one bulk delete takes — the web sends a long backlog in chunks of this. */
    public const BULK_DELETE_MAX = 200;

    /**
     * POST /api/sessions/bulk-delete — clear a backlog of held-up lessons (الحصص المعلقة) in one go,
     * each exactly as {@see destroy()} deletes one: cancelled, charging and paying nobody, hidden.
     *
     * Only lessons nobody marked: a recorded lesson carries money and history, and is deleted one at
     * a time, on purpose. A trial's lesson is left to the trials board. Each lesson is its own unit —
     * one the money guards refuse (a closed invoice, a finalized salary) is skipped and reported,
     * and the rest still go.
     */
    public function bulkDestroy(Request $request, AttendanceService $service): JsonResponse
    {
        Gate::authorize('session.delete');

        $data = $request->validate([
            'session_ids' => ['required', 'array', 'min:1', 'max:'.self::BULK_DELETE_MAX],
            'session_ids.*' => ['required', 'uuid', 'distinct'],
        ]);

        $deleted = 0;
        $skipped = [];
        foreach ($data['session_ids'] as $id) {
            $session = DB::table('sessions as se')
                ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
                ->where('se.id', $id)
                ->first(['se.*', 'st.status as student_status']);

            $reason = match (true) {
                $session === null || $session->hidden_at !== null => 'not_found',
                (string) $session->status !== SessionStatus::Scheduled->value => 'recorded',
                in_array((string) $session->student_status, ['TRIAL', 'TRIAL_BOOKED'], true) => 'trial',
                default => null,
            };
            if ($reason !== null) {
                $skipped[] = ['id' => $id, 'reason' => $reason];

                continue;
            }

            try {
                // Its own unit: a refusal half-way through one lesson leaves that lesson as it was.
                DB::transaction(fn () => $this->deleteLesson($service, $this->findOwnedSession($id)));
                $deleted++;
            } catch (\Throwable $e) {
                // A refusal is an answer (a closed invoice, a finalized salary); anything else is a bug.
                if (! $e instanceof HttpExceptionInterface && ! $e instanceof ValidationException) {
                    report($e);
                }
                $skipped[] = ['id' => $id, 'reason' => 'blocked', 'message' => $e->getMessage()];
            }
        }

        return response()->json(['deleted' => $deleted, 'skipped' => $skipped]);
    }

    /** The block this lesson counts on (or would, once recorded) counts lessons, not minutes. */
    private function countsInLessons(object $session): bool
    {
        if (! LessonPackages::lessonsOn((string) $session->academy_id)) {
            return false;
        }
        $package = DB::table('lesson_package_credits as c')
            ->join('lesson_packages as p', 'p.id', '=', 'c.package_id')
            ->where('c.session_id', $session->id)
            ->first(['p.academy_id', 'p.lesson_minutes'])
            ?? app(LessonPackages::class)->forLesson($session);

        return $package !== null && LessonPackages::countsLessons($package);
    }

    /** One lesson off the books — the body of {@see destroy()}, shared with the bulk delete. */
    private function deleteLesson(AttendanceService $service, object $session): void
    {
        $sessionId = (string) $session->id;
        $prevStatus = (string) $session->status;

        if ($prevStatus !== SessionStatus::Rescheduled->value) {
            $service->record($session, SessionStatus::CancelledByTeacher, 'Deleted / حُذفت', $this->ctx()->userId, $this->ctx()->role, false, false);
        }

        $service->hide($sessionId, $this->ctx()->userId);

        Audit::log('session.deleted', 'session', $sessionId, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role,
            before: ['status' => $prevStatus, 'billed' => (bool) $session->billed, 'paid_to_teacher' => (bool) $session->paid_to_teacher]);
    }

    /**
     * GET /api/sessions/{id} — one session with its report (if any) and the academy's active
     * report-field definitions (the form for new entry). Deactivated fields that still carry a
     * value in this report are returned separately so the UI can render them read-only (AC-6.6).
     * session.read; a Teacher sees only their own sessions (§3.6).
     */
    public function show(string $sessionId): JsonResponse
    {
        Gate::authorize('session.read');

        $session = $this->findOwnedSession($sessionId);

        $student = DB::table('students')->where('id', $session->student_id)->first(['id', 'full_name', 'guardian_id']);
        $teacherName = DB::table('teachers')->where('id', $session->teacher_id)->value('full_name');
        $academy = DB::table('academies')->where('id', $session->academy_id)->first(['name', 'timezone']);
        $academyName = $academy?->name;
        $report = DB::table('session_reports')->where('session_id', $sessionId)->first();
        $values = $report !== null ? (json_decode($report->values, true) ?: []) : [];

        // A teacher's cancel OR free request goes through approval, not a direct status change — the
        // session stays SCHEDULED while the request is PENDING. Surface it so the UI can show an
        // "awaiting approval" indicator instead of looking like nothing happened (§9). There is at
        // most one PENDING request per session; split it by type for the two UI affordances.
        $pending = DB::table('session_cancellation_requests')
            ->where('session_id', $sessionId)
            ->where('status', 'PENDING')
            ->orderByDesc('created_at')
            ->first(['id', 'request_type', 'cancel_type', 'reason', 'created_at']);
        $pendingIsFree = $pending !== null && ($pending->request_type ?? 'CANCEL') === 'FREE';
        $pendingCancellation = ($pending !== null && ! $pendingIsFree) ? $pending : null;
        $pendingFree = $pendingIsFree ? $pending : null;

        // The first supervisor who pressed "Following" on this lesson, if any.
        $firstFollow = DB::table('session_follow_ups as f')
            ->leftJoin('users as u', 'u.id', '=', 'f.user_id')
            ->where('f.session_id', $sessionId)
            ->orderBy('f.followed_at')
            ->first(['f.user_id', 'f.followed_at', 'u.full_name']);

        // "Lesson #N" for the guardian-facing report card, counted WITHIN THE BLOCK THE FAMILY
        // PAID FOR rather than across the student's whole history — a parent reads "lesson 3"
        // against the package or the month they are being billed for, and a lifetime "lesson 47"
        // told them nothing. Cancellations take no number (nothing was delivered), so the
        // sequence never skips; null while the session is still SCHEDULED or was cancelled.
        [$sessionNumber, $sessionNumberScope] = $this->lessonNumber($session, $academy?->timezone);

        // A centre's block in lessons (docs/centre-profile/01-*): the lesson's number on it, 1..sold.
        $subscription = app(CentreSubscriptions::class)->lessonNumber($session);
        // Which block it counts on and which else could take it — the desk's pick (null off the centre engine).
        $subscriptionChoices = app(CentreSubscriptions::class)->lessonChoices($session);

        return response()->json([
            'subscription' => $subscription,
            'subscription_choices' => $subscriptionChoices,
            'session' => [
                'id' => (string) $session->id,
                'student_id' => (string) $session->student_id,
                'teacher_id' => (string) $session->teacher_id,
                'student_name' => $student?->full_name,
                'teacher_name' => $teacherName,
                'academy_name' => $academyName,
                'scheduled_at_utc' => Carbon::parse($session->scheduled_at_utc)->utc()->toIso8601String(),
                'duration_minutes' => (int) $session->duration_minutes,
                'session_number' => $sessionNumber,
                'session_number_scope' => $sessionNumberScope,
                'status' => (string) $session->status,
                'status_reason' => $session->status_reason,
                'billed' => (bool) $session->billed,
                'outcome_set_at' => $session->outcome_set_at !== null ? Carbon::parse($session->outcome_set_at)->utc()->toIso8601String() : null,
                // The office recorded this outcome: the calling teacher may read it but not change or undo it.
                'outcome_locked' => OutcomeLock::locks($this->ctx()->role, $this->ctx()->userId, (string) $session->status === 'SCHEDULED',
                    $session->outcome_set_by !== null ? (string) $session->outcome_set_by : null),
                // On a block counted in lessons: how many this lesson counts (1, or 2 for a double),
                // and whether its block counts lessons at all — the popup only then offers "counts two".
                'package_lessons' => LessonPackages::lessonCountOf($session),
                'counts_in_lessons' => $this->countsInLessons($session),
                'followed_at' => $firstFollow !== null ? Carbon::parse($firstFollow->followed_at)->utc()->toIso8601String() : null,
                'followed_by_user_id' => $firstFollow !== null ? (string) $firstFollow->user_id : null,
                'followed_by_name' => $firstFollow?->full_name,
                'classification' => SessionClassifier::classifyValue(
                    (string) $session->status,
                    $session->bill_override !== null ? (bool) $session->bill_override : null,
                    $session->teacher_override !== null ? (bool) $session->teacher_override : null,
                ),
                'pending_cancellation' => $pendingCancellation !== null ? [
                    'id' => (string) $pendingCancellation->id,
                    'cancel_type' => (string) $pendingCancellation->cancel_type,
                    'reason' => $pendingCancellation->reason,
                    'requested_at' => Carbon::parse($pendingCancellation->created_at)->utc()->toIso8601String(),
                ] : null,
                'pending_free' => $pendingFree !== null ? [
                    'id' => (string) $pendingFree->id,
                    'reason' => $pendingFree->reason,
                    'requested_at' => Carbon::parse($pendingFree->created_at)->utc()->toIso8601String(),
                ] : null,
            ],
            'report' => $report !== null ? [
                'values' => $values,
                'filled_by_user_id' => $report->filled_by_user_id,
                'filled_at' => $report->filled_at !== null ? Carbon::parse($report->filled_at)->utc()->toIso8601String() : null,
                'whatsapp_sent_at' => $report->whatsapp_sent_at !== null ? Carbon::parse($report->whatsapp_sent_at)->utc()->toIso8601String() : null,
                'whatsapp_channel' => $report->whatsapp_channel,
            ] : null,
            'reportFields' => ReportFields::active((string) $session->academy_id),
            'inactiveReportFields' => ReportFields::inactiveWithValues((string) $session->academy_id, $values),
        ]);
    }

    /** GET /api/sessions/{id}/duration-preview — exact financial effect, without writing. */
    public function durationPreview(Request $request, SessionDurationCorrection $correction, string $sessionId): JsonResponse
    {
        Gate::authorize('student.set_price');

        $session = $this->findOwnedSession($sessionId);
        $data = $request->validate([
            'duration_minutes' => ['required', 'integer', 'min:1', 'max:600'],
        ]);

        return response()->json($correction->preview($session, (int) $data['duration_minutes']));
    }

    /** PATCH /api/sessions/{id}/duration — apply the already-previewed correction atomically. */
    public function updateDuration(Request $request, SessionDurationCorrection $correction, string $sessionId): JsonResponse
    {
        Gate::authorize('student.set_price');

        // Resolve through the normal tenant/row guard before the service locks the row again.
        $this->findOwnedSession($sessionId);
        $data = $request->validate([
            'duration_minutes' => ['required', 'integer', 'min:1', 'max:600'],
        ]);

        $result = $correction->update(
            $sessionId,
            (int) $data['duration_minutes'],
            $this->ctx()->userId,
            $this->ctx()->role,
        );

        return response()->json(['ok' => true, 'impact' => $result]);
    }

    /**
     * The lesson's number as the GUARDIAN counts it, plus the block it is counted against.
     *
     * A family does not track lesson 47 of forever; they track lesson 3 of the twenty hours they
     * bought, or lesson 3 of this month's bill. So the count restarts at the boundary of whichever
     * clock is billing this student ({@see LessonPackages} — the two modes are
     * mutually exclusive by construction, which is exactly why one number can serve both):
     *
     *  - PACKAGE — the lesson sits inside a lesson package. The count is taken over DELIVERED
     *    SESSIONS since the package opened rather than over the consumption ledger: a FREE lesson
     *    writes no credit but still happened, and counting credits alone would make the sequence
     *    a parent reads jump.
     *  - MONTH — everyone else: the Nth delivered lesson of the calendar month in the ACADEMY's
     *    timezone, the same boundary {@see Invoicing} bills on. A card for a
     *    1 August lesson in Cairo must not be numbered into July because UTC still says 31 July.
     *
     * Cancellations take no number — nothing was delivered — so the sequence never skips.
     *
     * @return array{0: int|null, 1: string|null} [number, scope]; [null, null] when unnumbered.
     */
    private function lessonNumber(object $session, ?string $timezone): array
    {
        if (! in_array((string) $session->status, ['ATTENDED', 'FREE'], true)) {
            return [null, null];
        }

        $tz = $timezone ?: 'UTC';
        $at = Carbon::parse($session->scheduled_at_utc)->utc();
        $package = $this->packageCovering($session, $at, $tz);

        $since = $package !== null
            ? Carbon::parse((string) $package->starts_on, $tz)->startOfDay()->utc()
            : $at->copy()->setTimezone($tz)->startOfMonth()->utc();

        $number = DB::table('sessions')
            ->where('student_id', $session->student_id)
            ->whereIn('status', ['ATTENDED', 'FREE'])
            ->where('scheduled_at_utc', '>=', $since)
            ->where('scheduled_at_utc', '<=', $session->scheduled_at_utc)
            ->count();

        return [$number, $package !== null ? 'PACKAGE' : 'MONTH'];
    }

    /**
     * The lesson package this session belongs to, or null when the student is billed by month.
     *
     * The consumption credit is authoritative wherever it exists (the database allows exactly one
     * per session), because it names the block that actually absorbed the lesson — including the
     * overdrawing lesson that closed a package. The date window is the fallback for the lessons
     * that never wrote a credit: a FREE one, or one delivered while the block was open but not
     * billable. A CANCELLED package governs nothing; a closed or expired one governs only the
     * lessons that fell inside it.
     */
    private function packageCovering(object $session, Carbon $at, string $tz): ?object
    {
        $credited = DB::table('lesson_package_credits as c')
            ->join('lesson_packages as p', 'p.id', '=', 'c.package_id')
            ->where('c.session_id', $session->id)
            ->first(['p.id', 'p.starts_on', 'p.sequence_no']);

        if ($credited !== null) {
            return $credited;
        }

        $localDate = $at->copy()->setTimezone($tz)->format('Y-m-d');
        // A block tied to a subject governs only that subject's lessons.
        $teacherId = app(LessonPackages::class)->lessonTeacher($session);

        return DB::table('lesson_packages')
            ->where('student_id', $session->student_id)
            ->where(fn ($q) => $q->whereNull('teacher_id')->when($teacherId !== null, fn ($w) => $w->orWhere(fn ($own) => $own
                ->where('teacher_id', $teacherId)
                ->when(($session->course ?? null) !== null, fn ($c) => $c->whereRaw("lower(trim(coalesce(course, ''))) = ?", [LessonPackages::courseKey($session->course)])))))
            ->whereIn('status', ['ACTIVE', 'COMPLETED'])
            ->where('starts_on', '<=', $localDate)
            ->where(fn ($q) => $q->whereNull('expires_on')->orWhere('expires_on', '>=', $localDate))
            ->where(fn ($q) => $q->whereNull('closed_at')->orWhere('closed_at', '>=', $at))
            ->orderByDesc('sequence_no')
            ->first(['id', 'starts_on', 'sequence_no']);
    }

    /**
     * GET /api/sessions/pending-attendance — sessions whose time has passed but still sit in
     * SCHEDULED, i.e. they need an outcome (§8). A Teacher sees only their own (§3.6); RLS keeps
     * every caller inside their academy. session.read.
     */
    public function pendingAttendance(): JsonResponse
    {
        Gate::authorize('session.read');

        $query = DB::table('sessions as se')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->where('se.status', 'SCHEDULED')
            ->where('se.scheduled_at_utc', '<=', now()->format('Y-m-d H:i:sP'))
            ->whereNull('se.hidden_at')
            ->whereRaw(self::STUDENT_NOT_REMOVED)
            ->select([
                'se.id', 'se.student_id', 'se.teacher_id', 'se.scheduled_at_utc',
                'se.duration_minutes', 'se.status',
                'st.full_name as student_name', 'te.full_name as teacher_name',
            ])
            ->orderBy('se.scheduled_at_utc')->orderBy('se.id');
        $this->joinFirstFollowUp($query);
        $this->joinTeacherEntry($query);
        $this->joinSubstitute($query);

        if ($this->ctx()->role === 'TEACHER') {
            $ownTeacherId = $this->callerTeacherId();
            if ($ownTeacherId === null) {
                abort(403, 'No teacher record for this user.');
            }
            $query->where('se.teacher_id', $ownTeacherId);
        }

        $rows = $query->limit(200)->get()->map(fn ($r) => $this->presentRowTimes($r));

        return response()->json(['sessions' => $rows]);
    }

    /**
     * GET /api/sessions/overdue — the "held-up" lessons (الحصص المعلقة): occurrences that ENDED at
     * least {@see OVERDUE_GRACE_HOURS} hours ago and are still SCHEDULED, i.e. nobody ever recorded
     * an outcome for them.
     *
     * This is deliberately sharper than {@see pendingAttendance()}, which returns everything whose
     * start time has passed — a lesson that finished ten minutes ago is not late, it is simply not
     * marked yet. Only a lesson past its grace window is a lesson somebody has to be chased about,
     * and unlike the day view this is NOT scoped to a calendar window: a lesson forgotten three
     * weeks ago is exactly the one the page must not lose.
     *
     * A pending cancellation/free request is NOT filtered out. Those lessons are just as stuck —
     * they are only stuck on the OWNER's approval rather than on the teacher's marking — so the row
     * carries `pending_cancel_type`/`pending_free` and the page says who is actually holding it up.
     *
     * Oldest first: the longest-forgotten lesson is the one to deal with first. A Teacher sees only
     * their own (§3.6); RLS keeps every caller inside their academy. `?mine=1` narrows it to the
     * caller's own students ({@see scopeToCallersStudents()}). session.read.
     */
    public function overdue(Request $request): JsonResponse
    {
        Gate::authorize('session.read');

        // The instant a lesson must have ENDED at or before to count as overdue.
        $cutoff = now()->subHours(self::OVERDUE_GRACE_HOURS)->format('Y-m-d H:i:sP');

        $base = DB::table('sessions as se')
            ->where('se.status', 'SCHEDULED')
            ->whereNull('se.hidden_at')
            ->whereRaw(self::STUDENT_NOT_REMOVED)
            ->whereRaw('se.scheduled_at_utc + make_interval(mins => se.duration_minutes) <= ?', [$cutoff]);

        if ($this->ctx()->role === 'TEACHER') {
            $ownTeacherId = $this->callerTeacherId();
            if ($ownTeacherId === null) {
                abort(403, 'No teacher record for this user.');
            }
            $base->where('se.teacher_id', $ownTeacherId);
        }
        $this->scopeToCallersStudents($request, $base);

        // Count before the cap so a truncated list still reports the true size of the backlog.
        $count = (int) (clone $base)->count();

        $listing = (clone $base)
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            // At most one PENDING request can exist per session (unique index), so this never fans
            // rows out. cancel_type is null on a FREE request, hence the separate marker column.
            ->leftJoin('session_cancellation_requests as cr', function ($join) {
                $join->on('cr.session_id', '=', 'se.id')->where('cr.status', '=', 'PENDING');
            })
            ->select([
                'se.id', 'se.student_id', 'se.teacher_id', 'se.scheduled_at_utc',
                'se.duration_minutes', 'se.status',
                'st.full_name as student_name', 'st.status as student_status',
                'te.full_name as teacher_name',
                'cr.cancel_type as pending_cancel_type',
                'cr.id as pending_request_id',
            ])
            ->orderBy('se.scheduled_at_utc')->orderBy('se.id')
            ->limit(self::OVERDUE_LIMIT);
        $this->joinFirstFollowUp($listing);
        // Nobody marked a held-up lesson, so "who marked it" is always empty here. The person who
        // answers for it is the supervisor who added the student — the same answer the "My
        // lessons" tab narrows by — and the page shows and filters by them.
        DoneBy::joinCreator($listing, 'student', 'student.create', 'se.student_id', 'se.academy_id');

        $rows = $listing
            ->get()
            ->map(function ($r) {
                $this->presentRowTimes($r);
                // A pending request with no cancel_type is a "mark this FREE" request; the page
                // shows both as "waiting on the owner", but they read differently.
                $r->pending_approval = $r->pending_request_id !== null;
                unset($r->pending_request_id);

                return $r;
            })
            ->values();

        return response()->json([
            'sessions' => $rows,
            'count' => $count,
            'truncated' => $count > $rows->count(),
            'grace_hours' => self::OVERDUE_GRACE_HOURS,
        ]);
    }

    /**
     * GET /api/sessions/day — every session within a window [from, to), for the attendance page.
     * The window is whatever the page asks for: a single local day, or the week/month the user
     * picked, which is why the row cap below is sized for a busy month rather than a day. Unlike
     * pendingAttendance this is NOT restricted to past SCHEDULED rows, so a trial booked for later
     * today shows up immediately. Supports teacher, status, trial-only and "my students"
     * ({@see scopeToCallersStudents()}) filters; a TEACHER is still row-scoped to their own
     * sessions (§3.6).
     */
    public function day(Request $request): JsonResponse
    {
        Gate::authorize('session.read');

        $data = $request->validate([
            'from' => ['required', 'date'],
            'to' => ['required', 'date'],
            'teacher_id' => ['sometimes', 'nullable', 'uuid'],
            'status' => ['sometimes', 'nullable', Rule::in([
                'SCHEDULED', 'ATTENDED', 'FREE', 'ABSENT_UNEXCUSED', 'ABSENT_EXCUSED',
                'CANCELLED_BY_TEACHER', 'CANCELLED_BY_STUDENT', 'RESCHEDULED',
            ])],
            'trial_only' => ['sometimes'],
            'mine' => ['sometimes'],
        ]);

        $from = Carbon::parse($data['from'])->utc()->format('Y-m-d H:i:sP');
        $to = Carbon::parse($data['to'])->utc()->format('Y-m-d H:i:sP');

        $query = DB::table('sessions as se')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            // A teacher's cancel stays as a PENDING request while the session sits SCHEDULED — pull
            // its cancel_type so the row can show "awaiting approval". Only one PENDING request can
            // exist per session (unique index), so this join never fans rows out.
            ->leftJoin('session_cancellation_requests as cr', function ($join) {
                $join->on('cr.session_id', '=', 'se.id')->where('cr.status', '=', 'PENDING');
            })
            ->where('se.scheduled_at_utc', '>=', $from)
            ->where('se.scheduled_at_utc', '<', $to)
            // A deactivated student's lessons, past and pending, are off this page for good.
            ->whereNull('se.hidden_at')
            ->select([
                'se.id', 'se.student_id', 'se.teacher_id', 'se.scheduled_at_utc',
                'se.duration_minutes', 'se.status',
                // The attendance page's "Reason" column: what the office or teacher typed when
                // recording the outcome (a cancellation, an excused absence), and while a teacher's
                // cancel still waits for approval, the reason the teacher gave on the request.
                'se.status_reason', 'cr.reason as pending_cancel_reason',
                // Whether a cancelled/free lesson still pays the teacher, and what share of it.
                'se.teacher_override', 'se.teacher_pay_share_bp',
                'st.full_name as student_name', 'st.status as student_status',
                'te.full_name as teacher_name',
                'cr.cancel_type as pending_cancel_type',
            ])
            ->orderBy('se.scheduled_at_utc')->orderBy('se.id');
        $this->joinFirstFollowUp($query);
        $this->joinTeacherEntry($query);
        $this->joinSubstitute($query);
        $this->joinDoneBy($query);

        if (! empty($data['teacher_id'])) {
            $query->where('se.teacher_id', $data['teacher_id']);
        }
        if (! empty($data['status'])) {
            $query->where('se.status', $data['status']);
        } else {
            // A RESCHEDULED row is the old occurrence at its original time, kept only as a
            // non-billable audit marker (its SCHEDULED successor sits at the new time). Hide it by
            // default so a reschedule isn't shown as a duplicate; an explicit ?status=RESCHEDULED
            // still surfaces it for a history view.
            $query->where('se.status', '!=', 'RESCHEDULED');
        }
        if (filter_var($data['trial_only'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
            $query->whereIn('st.status', ['TRIAL', 'TRIAL_BOOKED']);
        }
        $this->scopeToCallersStudents($request, $query);

        if ($this->ctx()->role === 'TEACHER') {
            $ownTeacherId = $this->callerTeacherId();
            if ($ownTeacherId === null) {
                abort(403, 'No teacher record for this user.');
            }
            $query->where('se.teacher_id', $ownTeacherId);
        }

        // One window is returned whole (the page filters and counts client-side), so the cap is
        // the only guard against a pathological month. Ask for one row beyond it: if it comes
        // back, the caller is told the window was cut rather than being shown a silently short
        // list it would read as "these are all the lessons".
        // The office's own note on the lesson: only for the office.
        if (OfficeNote::visible($this->ctx()->role)) {
            $query->addSelect('se.admin_note');
        }

        $rows = $query->limit(self::DAY_WINDOW_LIMIT + 1)->get();
        $truncated = $rows->count() > self::DAY_WINDOW_LIMIT;
        $rows = $rows->take(self::DAY_WINDOW_LIMIT)->values()->map(fn ($r) => $this->presentRowTimes($r));

        return response()->json(['sessions' => $rows, 'truncated' => $truncated]);
    }

    /**
     * GET /api/sessions/day/count — the number of SCHEDULED sessions (those still needing an
     * outcome) inside a local-day window [from, to), for the sidebar's Attendance badge. Unlike
     * pendingAttendance this counts the whole day, so a trial booked for later today is included
     * immediately. A TEACHER is row-scoped to their own sessions (§3.6); RLS keeps every caller
     * inside their academy. session.read.
     */
    public function dayCount(Request $request): JsonResponse
    {
        Gate::authorize('session.read');

        $data = $request->validate([
            'from' => ['required', 'date'],
            'to' => ['required', 'date'],
        ]);

        $from = Carbon::parse($data['from'])->utc()->format('Y-m-d H:i:sP');
        $to = Carbon::parse($data['to'])->utc()->format('Y-m-d H:i:sP');

        $query = DB::table('sessions as se')
            ->where('se.status', 'SCHEDULED')
            ->whereNull('se.hidden_at')
            ->where('se.scheduled_at_utc', '>=', $from)
            ->where('se.scheduled_at_utc', '<', $to);

        if ($this->ctx()->role === 'TEACHER') {
            $ownTeacherId = $this->callerTeacherId();
            if ($ownTeacherId === null) {
                abort(403, 'No teacher record for this user.');
            }
            $query->where('se.teacher_id', $ownTeacherId);
        }

        return response()->json(['count' => (int) $query->count()]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    private function assertActiveTeacher(string $teacherId): void
    {
        if (DB::table('teachers')->where('id', $teacherId)->whereNull('deleted_at')->doesntExist()) {
            throw ValidationException::withMessages(['teacher_id' => ['Unknown or inactive teacher.']]);
        }
    }
}
