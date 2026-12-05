<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Audit;
use App\Support\StudentStatus;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Everything still running for a student who is leaving the academy, wound down in one place —
 * shared by deactivate, the recoverable delete (and through it deleting a whole family), and the
 * `students:finish-removal` repair for students removed before a piece of this existed.
 *
 * Without it a removed student kept a live package, kept generating lessons, and their unmarked
 * lessons sat in الحصص المعلقة, fired "not marked" group alerts and docked the teacher forever; a
 * trial booked for them stayed on the trials board and the calendar.
 *
 * Every step is idempotent: run again on a student already wound down, it finds nothing to do.
 * Money is not let go here — the delete does that itself ({@see ChargeCancellation::letGoAllOf()}),
 * because deactivate keeps what is owed.
 */
final class StudentWindDown
{
    public const REASON = 'Student removed from the academy';

    public function __construct(
        private readonly SessionGenerator $generator,
        private readonly LessonPackages $packages,
        private readonly CentreSubscriptions $centreSubscriptions,
        private readonly ClassGroups $groups,
    ) {}

    /**
     * @return array{subscription: bool, assignment: bool, package: ?string, groups_left: int, trials_cancelled: int, schedules: int, sessions_removed: int, sessions_cancelled: int, sessions_hidden: int}
     */
    public function run(string $studentId, Carbon $now, ?string $actorUserId, ?string $actorRole, bool $closeBlocks = true): array
    {
        $package = null;
        // `closeBlocks` false: the repair of an old removal leaves open packages / centre blocks to a
        // separate, deliberate pass — closing one bills the hours it used, months after the fact.
        if ($closeBlocks) {
            // The package first, while the subscription that describes it is still ACTIVE.
            $package = $this->closeOpenPackages($studentId, $actorUserId, $actorRole);
            // A centre's blocks in lessons stop with them (docs/centre-profile/01-*).
            $this->centreSubscriptions->windDown($studentId, 'STUDENT_REMOVED', $actorUserId, $actorRole);
        }

        // What is about to be ended, remembered on the student so coming back restores exactly this.
        $snapshot = [
            'subscriptions' => DB::table('subscriptions')
                ->where('student_id', $studentId)->where('status', 'ACTIVE')->whereNull('deleted_at')
                ->pluck('id')->map(fn ($v) => (string) $v)->all(),
            'assignments' => DB::table('student_teacher_assignments')
                ->where('student_id', $studentId)->whereNull('ended_at')
                ->pluck('id')->map(fn ($v) => (string) $v)->all(),
            'schedules' => DB::table('schedules')
                ->where('student_id', $studentId)->whereNull('deleted_at')
                ->where(fn ($q) => $q->where('is_active', true)->orWhere('paused_by_suspension', true))
                ->pluck('id')->map(fn ($v) => (string) $v)->all(),
            'stopped_on' => $now->toDateString(),
        ];
        // A second run on a student already wound down (the repair) finds nothing — keep the first.
        if ($snapshot['subscriptions'] !== [] || $snapshot['assignments'] !== [] || $snapshot['schedules'] !== []) {
            DB::table('students')->where('id', $studentId)->update(['stop_snapshot' => json_encode($snapshot)]);
        }

        $endedSubscription = DB::table('subscriptions')
            ->whereIn('id', $snapshot['subscriptions'])
            ->update(['status' => 'ENDED', 'updated_at' => $now]);

        $closedAssignment = DB::table('student_teacher_assignments')
            ->whereIn('id', $snapshot['assignments'])
            ->update(['ended_at' => $now, 'updated_at' => $now]);

        return [
            'subscription' => $endedSubscription > 0,
            'assignment' => $closedAssignment > 0,
            'package' => $package,
            // Group classes: they stop being expected on any sheet from today (docs/groups).
            'groups_left' => $this->groups->leaveAllFor($studentId, self::REASON),
            'trials_cancelled' => $this->cancelBookedTrials($studentId, $now),
        ] + $this->windDownLessons($studentId, $now, $actorUserId);
    }

    /**
     * Reactivate one stopped student — the single door for the desk's button and the timed return:
     * active again as a REGULAR student, then {@see restore()}, audited.
     *
     * @param  object  $student  the `students` row, still carrying its `deleted_at`
     * @return array{subscriptions: int, assignments: int, schedules: int, groups_rejoined: int, sessions_shown: int}
     */
    public function bringBack(object $student, string $academyId, ?string $actorUserId, ?string $actorRole, string $trigger = 'manual'): array
    {
        $now = Carbon::now();
        DB::table('students')->where('id', $student->id)->update([
            'status' => StudentStatus::REGULAR,
            'deleted_at' => null,
            'resume_on' => null,
            'updated_at' => $now,
        ]);
        $restored = $this->restore((string) $student->id, $now, $actorUserId);

        Audit::log('student.reactivate', 'student', (string) $student->id, $academyId, $actorUserId, $actorRole,
            after: ['status' => StudentStatus::REGULAR, 'deleted_at' => null, 'trigger' => $trigger] + $restored,
            before: ['status' => $student->status]);

        return $restored;
    }

    /**
     * The student comes back (reactivate, or the day a timed stop ends): what {@see run()} ended and
     * remembered in `students.stop_snapshot` is put back as it was — the subscription, the teachers,
     * the timetables (lessons from now on, never the gap) and the group seats — and their lessons
     * return to the calendar and the log. Call it AFTER `students.deleted_at` is cleared: the
     * generator skips a removed student.
     *
     * Not put back: a lesson package the stop closed (closing billed the hours it used — a new one
     * is opened by hand), a trial it cancelled, and the unmarked lessons it closed. A timetable or
     * assignment whose teacher has left since stays off. A student stopped before the snapshot
     * existed gets their lessons back and nothing else. Idempotent: the snapshot is spent once.
     *
     * @return array{subscriptions: int, assignments: int, schedules: int, groups_rejoined: int, sessions_shown: int}
     */
    public function restore(string $studentId, Carbon $now, ?string $actorUserId): array
    {
        $raw = DB::table('students')->where('id', $studentId)->value('stop_snapshot');
        $snapshot = is_string($raw) ? (json_decode($raw, true) ?: []) : [];
        DB::table('students')->where('id', $studentId)->update(['stop_snapshot' => null]);

        $hasActive = DB::table('subscriptions')
            ->where('student_id', $studentId)->where('status', 'ACTIVE')->whereNull('deleted_at')->exists();
        $subscriptions = $hasActive ? 0 : DB::table('subscriptions')
            ->whereIn('id', $snapshot['subscriptions'] ?? [])
            ->where('student_id', $studentId)->where('status', 'ENDED')->whereNull('deleted_at')
            ->update(['status' => 'ACTIVE', 'updated_at' => $now]);

        $assignments = DB::table('student_teacher_assignments as a')
            ->whereIn('a.id', $snapshot['assignments'] ?? [])
            ->where('a.student_id', $studentId)->whereNotNull('a.ended_at')
            ->whereExists(fn ($q) => $q->select(DB::raw(1))->from('teachers as te')
                ->whereColumn('te.id', 'a.teacher_id')->whereNull('te.deleted_at'))
            ->update(['ended_at' => null, 'updated_at' => $now]);

        $scheduleIds = DB::table('schedules as sc')
            ->whereIn('sc.id', $snapshot['schedules'] ?? [])
            ->where('sc.student_id', $studentId)->whereNotNull('sc.deleted_at')
            ->whereExists(fn ($q) => $q->select(DB::raw(1))->from('teachers as te')
                ->whereColumn('te.id', 'sc.teacher_id')->whereNull('te.deleted_at'))
            ->pluck('sc.id');
        if ($scheduleIds->isNotEmpty()) {
            DB::table('schedules')->whereIn('id', $scheduleIds)->update(['deleted_at' => null, 'updated_at' => $now]);
            // A timetable the family's suspension had switched off stays off until the family resumes.
            DB::table('schedules')->whereIn('id', $scheduleIds)->where('paused_by_suspension', false)->update(['is_active' => true]);

            [$windowStart, $windowEnd] = SessionGenerator::defaultWindow();
            foreach ($scheduleIds as $scheduleId) {
                $this->generator->generateForSchedule((string) $scheduleId, $windowStart, $windowEnd);
            }
        }

        $shown = DB::table('sessions')
            ->where('student_id', $studentId)->whereNotNull('hidden_at')
            ->update(['hidden_at' => null]);

        return [
            'subscriptions' => $subscriptions,
            'assignments' => $assignments,
            'schedules' => $scheduleIds->count(),
            'groups_rejoined' => isset($snapshot['stopped_on'])
                ? $this->groups->rejoinAfterRemoval($studentId, (string) $snapshot['stopped_on'], $actorUserId)
                : 0,
            'sessions_shown' => $shown,
        ];
    }

    /**
     * Close the student's open lesson packages. An untouched one is voided; one with hours already
     * used is closed the way an owner closes one early, so ON_COMPLETION still bills what was
     * actually consumed. Returns what happened (CANCELLED / COMPLETED) or null when none was open.
     */
    private function closeOpenPackages(string $studentId, ?string $actorUserId, ?string $actorRole): ?string
    {
        $outcome = null;
        // Every open block — a centre's student may hold one per subject.
        while (($package = $this->packages->anyActiveFor($studentId)) !== null) {
            // Minutes absorbed from the previous block's last lesson are not this package's own use.
            if ((int) $package->minutes_consumed - (int) $package->absorbed_overdraft_minutes === 0) {
                $this->packages->cancel((string) $package->id, 'STUDENT_REMOVED', $actorUserId, $actorRole);
                $outcome ??= 'CANCELLED';

                continue;
            }

            $this->packages->complete((string) $package->id, 'STUDENT_REMOVED', $actorUserId, $actorRole);
            $outcome = 'COMPLETED';
        }

        return $outcome;
    }

    /**
     * A trial still booked for them (the trials board, the calendar, "needs a decision") is
     * cancelled: there is nobody left to hold it for. Held / converted trials are history and stay.
     */
    private function cancelBookedTrials(string $studentId, Carbon $now): int
    {
        return DB::table('trials')
            ->where('student_id', $studentId)
            ->where('status', 'SCHEDULED')
            ->whereNull('deleted_at')
            ->update(['status' => 'CANCELLED', 'updated_at' => $now]);
    }

    /**
     * Stop the timetable and clear every lesson still sitting in SCHEDULED. The schedule is ended
     * exactly as DELETE /students/{id}/schedule ends it (future untouched rows are removed by the
     * generator). Whatever is left — past lessons nobody marked, ad-hoc lessons, reschedule
     * successors — is closed as cancelled-by-student, which neither bills nor pays, and any
     * request still waiting on those lessons is rejected so it leaves the approvals queue.
     *
     * @return array{schedules: int, sessions_removed: int, sessions_cancelled: int, sessions_hidden: int}
     */
    private function windDownLessons(string $studentId, Carbon $now, ?string $actorUserId): array
    {
        $scheduleIds = DB::table('schedules')
            ->where('student_id', $studentId)
            ->where(fn ($q) => $q->where('is_active', true)->orWhereNull('deleted_at'))
            ->pluck('id');

        $removed = 0;
        if ($scheduleIds->isNotEmpty()) {
            DB::table('schedules')->whereIn('id', $scheduleIds)->update(['is_active' => false, 'updated_at' => $now]);
            DB::table('schedules')->whereIn('id', $scheduleIds)->whereNull('deleted_at')->update(['deleted_at' => $now]);

            [$windowStart, $windowEnd] = SessionGenerator::defaultWindow();
            foreach ($scheduleIds as $scheduleId) {
                $removed += $this->generator->generateForSchedule((string) $scheduleId, $windowStart, $windowEnd)['removed'];
            }
        }

        $leftover = DB::table('sessions')
            ->where('student_id', $studentId)
            ->where('status', 'SCHEDULED')
            ->pluck('id');

        if ($leftover->isNotEmpty()) {
            DB::table('session_cancellation_requests')
                ->whereIn('session_id', $leftover)
                ->where('status', 'PENDING')
                ->update([
                    'status' => 'REJECTED',
                    'decided_by_user_id' => $actorUserId,
                    'decided_at' => $now,
                    'decision_note' => self::REASON,
                    'updated_at' => $now,
                ]);

            DB::table('sessions')->whereIn('id', $leftover)->update([
                'status' => 'CANCELLED_BY_STUDENT',
                'status_reason' => self::REASON,
                'updated_at' => $now,
            ]);
        }

        // Every lesson they ever had — attended, cancelled, the ones just closed above — leaves the
        // calendar and the attendance page. Display only: billing and payroll still read the rows.
        // Reactivation brings them back ({@see restore()}).
        $hidden = DB::table('sessions')
            ->where('student_id', $studentId)
            ->whereNull('hidden_at')
            ->update(['hidden_at' => $now->toIso8601String()]);

        return [
            'schedules' => $scheduleIds->count(),
            'sessions_removed' => $removed,
            'sessions_cancelled' => $leftover->count(),
            'sessions_hidden' => $hidden,
        ];
    }
}
