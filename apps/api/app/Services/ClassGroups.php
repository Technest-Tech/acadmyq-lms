<?php

declare(strict_types=1);

namespace App\Services;

use App\Services\Whatsapp\GroupAbsenceAlert;
use App\Support\Audit;
use App\Support\Entitlement;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Group classes (docs/groups) — the rules that are not HTTP: who a lesson expects, how the sheet is
 * saved and taken back, how members come and go, and how the weekly slots are reconciled.
 *
 * MEMBERSHIP IS A HALF-OPEN DATE RANGE: a member is expected on a lesson whose local date d
 * satisfies `joined_on <= d < left_on` (left_on null = still in). Joining in week 3 never makes a
 * student absent for weeks 1–2; leaving today means today's lessons stop expecting them. Whatever a
 * sheet already recorded stays on that sheet — the roster is "members covering the date" UNION
 * "anyone with a row on it", so history never rewrites itself when membership changes.
 *
 * Runs inside the caller's tenant context; RLS is the backstop.
 *
 * ATOMIC ON ITS OWN: the request's tenant transaction does NOT roll back on a refusal — the router
 * renders a ValidationException into a 422 before it gets back to that transaction, which then
 * commits whatever was already written. So each multi-step write here (a sheet and its money,
 * members and their bills) runs in its own nested, savepoint transaction: a refusal anywhere in it
 * undoes all of it.
 */
final class ClassGroups
{
    public function __construct(
        private readonly GroupBilling $billing,
        private readonly GroupPayroll $payroll,
        private readonly GroupAbsenceAlert $absenceAlert,
    ) {}

    public const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'];

    /** Counted as "came" in every attendance rate. */
    public const ATTENDED_STATUSES = ['PRESENT', 'LATE'];

    /** Today's date in the group's own calendar. */
    /**
     * A group already running can take a join date before its start date (lingo, 2026-11-03; every
     * academy since جيل واعي, 2026-12-18): a group is entered with the day it went on the system, while
     * its students began earlier and its earlier lessons get added by hand. A group yet to start keeps
     * the floor: joining ahead of it must not bill months it does not run in.
     */
    private static function joinsBeforeStart(object $group): bool
    {
        return Carbon::parse($group->start_date)->format('Y-m-d') <= self::localToday((string) $group->timezone);
    }

    public static function localToday(string $timezone): string
    {
        return Carbon::now($timezone)->format('Y-m-d');
    }

    /**
     * UPCOMING / RUNNING / FINISHED / ARCHIVED — derived, never stored (only ARCHIVED is).
     */
    public static function state(object $group): string
    {
        if ($group->status === 'ARCHIVED') {
            return 'ARCHIVED';
        }

        $today = self::localToday((string) $group->timezone);
        $start = Carbon::parse($group->start_date)->format('Y-m-d');
        if ($start > $today) {
            return 'UPCOMING';
        }
        if ($group->end_date !== null && Carbon::parse($group->end_date)->format('Y-m-d') < $today) {
            return 'FINISHED';
        }

        return 'RUNNING';
    }

    // ── Slots ────────────────────────────────────────────────────────────────

    /**
     * Reconcile the weekly slots to `$desired`, keyed by (weekday, start time). A kept slot keeps
     * its id, so its generated lessons stay matched. A removed slot first loses its FUTURE
     * UNTOUCHED lessons — after the row is gone they would carry slot_id = null and the generator
     * could no longer recognise them as its own — then the row; its past and touched lessons are
     * detached by the FK (on delete set null) and stay exactly as they were.
     *
     * @param  list<array{weekday:int, start_time_local:string, duration_minutes:int}>  $desired
     */
    public function reconcileSlots(string $academyId, string $groupId, array $desired): void
    {
        $key = fn ($weekday, $time): string => $weekday.'|'.substr((string) $time, 0, 5);

        $desiredByKey = [];
        foreach ($desired as $slot) {
            $desiredByKey[$key($slot['weekday'], $slot['start_time_local'])] = $slot;
        }

        $currentByKey = [];
        foreach (DB::table('class_group_slots')->where('group_id', $groupId)->get() as $slot) {
            $currentByKey[$key($slot->weekday, $slot->start_time_local)] = $slot;
        }

        foreach ($currentByKey as $k => $slot) {
            if (isset($desiredByKey[$k])) {
                continue;
            }

            DB::table('class_group_lessons')
                ->where('slot_id', $slot->id)
                ->where('status', 'SCHEDULED')
                ->whereNull('moved_at')
                ->where('scheduled_at_utc', '>=', now()->utc()->format('Y-m-d H:i:sP'))
                ->whereNotExists(function ($q): void {
                    $q->select(DB::raw(1))
                        ->from('class_group_attendance as a')
                        ->whereColumn('a.lesson_id', 'class_group_lessons.id');
                })
                ->delete();

            DB::table('class_group_slots')->where('id', $slot->id)->delete();
        }

        foreach ($desiredByKey as $k => $slot) {
            if (isset($currentByKey[$k])) {
                if ((int) $currentByKey[$k]->duration_minutes !== (int) $slot['duration_minutes']) {
                    DB::table('class_group_slots')->where('id', $currentByKey[$k]->id)->update([
                        'duration_minutes' => $slot['duration_minutes'],
                        'updated_at' => now(),
                    ]);
                }

                continue;
            }

            DB::table('class_group_slots')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'group_id' => $groupId,
                'weekday' => $slot['weekday'],
                'start_time_local' => substr_count($slot['start_time_local'], ':') === 1
                    ? $slot['start_time_local'].':00'
                    : $slot['start_time_local'],
                'duration_minutes' => $slot['duration_minutes'],
            ]);
        }
    }

    /** @return list<array{weekday:int, start_time_local:string, duration_minutes:int}> */
    public function slotsOf(string $groupId): array
    {
        return DB::table('class_group_slots')
            ->where('group_id', $groupId)
            ->orderBy('weekday')->orderBy('start_time_local')
            ->get(['weekday', 'start_time_local', 'duration_minutes'])
            ->map(fn ($s) => [
                'weekday' => (int) $s->weekday,
                'start_time_local' => substr((string) $s->start_time_local, 0, 5),
                'duration_minutes' => (int) $s->duration_minutes,
            ])->all();
    }

    // ── Members ──────────────────────────────────────────────────────────────

    public function activeMemberCount(string $groupId): int
    {
        return DB::table('class_group_members')->where('group_id', $groupId)->where('status', 'ACTIVE')->count();
    }

    /**
     * Add students to a group from `$joinedOn`. Refuses a student already in it, a removed student,
     * and — unless `$allowOverCapacity` — more students than seats left.
     *
     * @param  list<string>  $studentIds
     * @return list<string> the ids added
     */
    public function addMembers(object $group, array $studentIds, string $joinedOn, bool $allowOverCapacity, string $actorUserId, string $actorRole, ?string $movedFromGroup = null, ?int $monthsPerCharge = null): array
    {
        return DB::transaction(fn (): array => $this->insertMembers($group, $studentIds, $joinedOn, $allowOverCapacity, $actorUserId, $actorRole, $movedFromGroup, $monthsPerCharge));
    }

    /**
     * `$monthsPerCharge`: a monthly member pays one month or two at a time (GroupBilling::chargeTerms);
     * null = one, or what the member paid by in the group they were moved from.
     *
     * @return list<string>
     */
    private function insertMembers(object $group, array $studentIds, string $joinedOn, bool $allowOverCapacity, string $actorUserId, string $actorRole, ?string $movedFromGroup, ?int $monthsPerCharge = null): array
    {
        $studentIds = array_values(array_unique($studentIds));
        if ($studentIds === []) {
            return [];
        }

        $live = DB::table('students')->whereIn('id', $studentIds)->whereNull('deleted_at')->pluck('id')->map(fn ($id) => (string) $id)->all();
        $missing = array_values(array_diff($studentIds, $live));
        if ($missing !== []) {
            throw ValidationException::withMessages([
                'student_ids' => ['Unknown or removed student. / طالب غير موجود أو تم حذفه.'],
            ]);
        }

        $already = DB::table('class_group_members')
            ->where('group_id', $group->id)->where('status', 'ACTIVE')
            ->whereIn('student_id', $studentIds)
            ->pluck('student_id')->map(fn ($id) => (string) $id)->all();
        if ($already !== []) {
            throw ValidationException::withMessages([
                'student_ids' => ['This student is already in the group. / هذا الطالب موجود في المجموعة بالفعل.'],
            ]);
        }

        if ($group->capacity !== null && ! $allowOverCapacity) {
            $after = $this->activeMemberCount((string) $group->id) + count($studentIds);
            if ($after > (int) $group->capacity) {
                throw ValidationException::withMessages([
                    'student_ids' => ['The group is full ('.$group->capacity.' seats). / المجموعة مكتملة ('.$group->capacity.' مقاعد).'],
                ]);
            }
        }

        if (! self::joinsBeforeStart($group) && Carbon::parse($joinedOn)->format('Y-m-d') < Carbon::parse($group->start_date)->format('Y-m-d')) {
            $joinedOn = Carbon::parse($group->start_date)->format('Y-m-d');
        }

        foreach ($studentIds as $studentId) {
            $months = $monthsPerCharge ?? ($movedFromGroup !== null ? (int) (DB::table('class_group_members')
                ->where('group_id', $movedFromGroup)->where('student_id', $studentId)
                ->orderByDesc('joined_on')->orderByDesc('created_at')->value('months_per_charge') ?? 1) : 1);
            DB::table('class_group_members')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => (string) $group->academy_id,
                'group_id' => (string) $group->id,
                'student_id' => $studentId,
                'joined_on' => $joinedOn,
                'status' => 'ACTIVE',
                'months_per_charge' => $months === 2 ? 2 : 1,
                'added_by' => $this->userOrNull($actorUserId),
            ]);
        }

        Audit::log('class_group.members_added', 'class_group', (string) $group->id, (string) $group->academy_id, $actorUserId, $actorRole,
            after: ['student_ids' => $studentIds, 'joined_on' => $joinedOn] + ($monthsPerCharge === 2 ? ['months_per_charge' => 2] : []));

        // Joining is what a MONTHLY or COURSE group bills on (a moved member already paid this month
        // in the group they came from). Read fresh: the caller's copy may predate a price edit.
        $this->billing->onMembersAdded(DB::table('class_groups')->where('id', $group->id)->first(), $studentIds, $movedFromGroup);

        return $studentIds;
    }

    /**
     * Close a student's open membership on `$leftOn` (they are no longer expected from that date).
     * A leave dated before they joined is clamped to the join date — they were simply never in.
     */
    public function removeMember(object $group, string $studentId, string $leftOn, ?string $reason, string $actorUserId, string $actorRole): void
    {
        $member = DB::table('class_group_members')
            ->where('group_id', $group->id)->where('student_id', $studentId)->where('status', 'ACTIVE')
            ->first();
        if ($member === null) {
            abort(404, 'This student is not in the group.');
        }

        $joined = Carbon::parse($member->joined_on)->format('Y-m-d');
        $leftOn = max($joined, Carbon::parse($leftOn)->format('Y-m-d'));

        DB::table('class_group_members')->where('id', $member->id)->update([
            'status' => 'LEFT',
            'left_on' => $leftOn,
            'left_reason' => $reason,
            'updated_at' => now(),
        ]);

        Audit::log('class_group.member_left', 'class_group', (string) $group->id, (string) $group->academy_id, $actorUserId, $actorRole,
            after: ['student_id' => $studentId, 'left_on' => $leftOn, 'reason' => $reason]);
    }

    /**
     * Correct the day an open membership started.
     *
     * EARLIER (Lingo 2026-11-22: "he was in it from the first lesson"): allowed across held lessons.
     * Nothing about money rests on them for this student — per-lesson charges and the teacher's
     * per-student pay follow the attendance sheet, not the join date — so the only effect is that
     * those lessons now count against their hours (absent or not: the class happened), which can
     * raise their next month at once. The office marks them on those sheets if they were there.
     * Still refused when it would cover days the student already spent in this group under an
     * older membership, or in the group they were moved from: the same lessons would count twice.
     *
     * LATER: refused across a held lesson the student is on the sheet of — that sheet's charge and
     * pay rest on them; take them off that lesson first.
     *
     * An earlier date bills what the wider range now owes (joining's own rule, idempotent); a charge
     * already raised keeps its amount — money is never rewritten. A later date takes back an hours
     * month that only the lessons left behind had raised ({@see GroupBilling::takeBackUnreachedMonths}).
     */
    public function changeJoinDate(object $group, string $studentId, string $joinedOn, string $actorUserId, string $actorRole): void
    {
        $member = DB::table('class_group_members')
            ->where('group_id', $group->id)->where('student_id', $studentId)->where('status', 'ACTIVE')
            ->first();
        if ($member === null) {
            abort(404, 'This student is not in the group.');
        }

        $old = Carbon::parse($member->joined_on)->format('Y-m-d');
        $new = Carbon::parse($joinedOn)->format('Y-m-d');
        if (! self::joinsBeforeStart($group)) {
            $new = max($new, Carbon::parse($group->start_date)->format('Y-m-d'));
        }
        if ($new === $old) {
            return;
        }

        $heldBetween = DB::table('class_group_lessons')
            ->where('group_id', $group->id)->where('status', 'HELD')
            ->where('occurrence_local_date', '>=', min($old, $new))
            ->where('occurrence_local_date', '<', max($old, $new));

        if ($new < $old) {
            if ((clone $heldBetween)->exists()) {
                $before = DB::table('class_group_members')
                    ->where('group_id', $group->id)->where('student_id', $studentId)->where('id', '!=', $member->id)
                    ->whereNotNull('left_on')->where('left_on', '>', $new)
                    ->exists();
                $movedIn = DB::table('class_group_members')
                    ->where('student_id', $studentId)->where('group_id', '!=', $group->id)
                    ->where('status', 'LEFT')->where('left_on', $old)
                    ->where('left_reason', 'like', 'Moved to %')
                    ->exists();
                if ($before || $movedIn) {
                    throw ValidationException::withMessages([
                        'joined_on' => ["The student was already counted elsewhere before {$old} (an earlier membership or the group they moved from), so the join date cannot go back past it. / الطالب كان محسوبًا قبل {$old} في اشتراك سابق أو في المجموعة التي نُقل منها، لذلك لا يمكن إرجاع تاريخ الانضمام قبله."],
                    ]);
                }
            }
        } else {
            $marked = DB::table('class_group_attendance as a')
                ->join('class_group_lessons as l', 'l.id', '=', 'a.lesson_id')
                ->where('l.group_id', $group->id)->where('l.status', 'HELD')->where('a.student_id', $studentId)
                ->where('l.occurrence_local_date', '>=', $old)->where('l.occurrence_local_date', '<', $new)
                ->exists();
            if ($marked) {
                throw ValidationException::withMessages([
                    'joined_on' => ["The student is on the attendance of a lesson held between {$old} and {$new}; take them off that lesson first. / الطالب مسجّل في حضور حصة عُقدت بين {$old} و{$new}؛ احذفه من تلك الحصة أولًا."],
                ]);
            }
        }

        // A member moved here already paid the month in the group they left (the move dates both
        // halves the same day); the correction must not bill it a second time.
        $movedFrom = DB::table('class_group_members')
            ->where('student_id', $studentId)->where('group_id', '!=', $group->id)
            ->where('status', 'LEFT')->where('left_on', $old)
            ->where('left_reason', 'like', 'Moved to %')
            ->value('group_id');

        $hoursBefore = $this->billing->hourMonthBalances($group);
        DB::table('class_group_members')->where('id', $member->id)->update([
            'joined_on' => $new,
            'updated_at' => now(),
        ]);

        Audit::log('class_group.member_join_date_changed', 'class_group', (string) $group->id, (string) $group->academy_id, $actorUserId, $actorRole,
            after: ['student_id' => $studentId, 'joined_on' => $new],
            before: ['joined_on' => $old]);

        $this->billing->onJoinDateChanged(DB::table('class_groups')->where('id', $group->id)->first(), $studentId, $movedFrom !== null ? (string) $movedFrom : null);
        $this->billing->takeBackUnreachedMonths($group, $hoursBefore);
    }

    /**
     * Why an open membership cannot be undone as a mistake — null when it can. Undoing is for a
     * student added to the wrong group: nothing of it may have happened yet (no saved attendance,
     * no hours carried in from another group) and none of its charges may sit on a bill that has
     * left OPEN (a closed bill never changes). Money already put toward its charges is not lost: the
     * allocations go with the line, and the receipt's money is the family's credit again.
     * Anything else is ENDED, not deleted.
     */
    public function undoRefusal(object $member): ?string
    {
        if ((int) ($member->carried_minutes ?? 0) !== 0) {
            return 'moved';
        }
        $attended = DB::table('class_group_attendance as a')
            ->join('class_group_lessons as l', 'l.id', '=', 'a.lesson_id')
            ->where('l.group_id', $member->group_id)->where('a.student_id', $member->student_id)
            ->where('l.occurrence_local_date', '>=', $member->joined_on)
            ->exists();
        if ($attended) {
            return 'attended';
        }
        $settled = $this->membershipLines($member)
            ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->where('i.status', '<>', 'OPEN')
            ->exists();

        return $settled ? 'closed' : null;
    }

    /**
     * The charges a membership raised: those dated from the day it began — and the calendar month it
     * began in, whose charge is dated the 1st even for a student who joined on the 10th (unless an
     * earlier membership of theirs in the group holds that month too). Matching only "from the day it
     * began" left the joining month on the family's account after a delete.
     */
    private function membershipLines(object $member)
    {
        $joined = Carbon::parse($member->joined_on)->format('Y-m-d');
        $monthStart = Carbon::parse($joined)->startOfMonth()->format('Y-m-d');
        $monthShared = $joined > $monthStart && DB::table('class_group_members')
            ->where('group_id', $member->group_id)->where('student_id', $member->student_id)
            ->where('id', '<>', $member->id)
            ->where('joined_on', '<', $joined)
            ->where(fn ($q) => $q->whereNull('left_on')->orWhere('left_on', '>', $monthStart))
            ->exists();

        return DB::table('invoice_line_items as li')
            ->where('li.class_group_id', $member->group_id)->where('li.student_id', $member->student_id)
            ->where(fn ($q) => $q->where('li.group_period', '>=', $joined)
                ->when(! $monthShared, fn ($q) => $q->orWhere(fn ($m) => $m->where('li.group_charge', GroupBilling::MONTHLY)
                    ->whereNull('li.group_cycle')->where('li.group_period', $monthStart))));
    }

    /**
     * Undo an enrolment made by mistake: the membership goes, with the charges it raised (taken back
     * off their still-open bill). Only while `undoRefusal()` finds nothing that happened — otherwise
     * a 422 that says to end it instead. One transaction: a refused line leaves everything as it was.
     */
    public function undoMembership(object $group, string $studentId, string $actorUserId, string $actorRole): int
    {
        return DB::transaction(function () use ($group, $studentId, $actorUserId, $actorRole): int {
            $member = DB::table('class_group_members')
                ->where('group_id', $group->id)->where('student_id', $studentId)->where('status', 'ACTIVE')
                ->lockForUpdate()->first();
            if ($member === null) {
                abort(404, 'This student is not in the group.');
            }

            $refusal = $this->undoRefusal($member);
            if ($refusal !== null) {
                throw ValidationException::withMessages(['membership' => [match ($refusal) {
                    'attended' => 'Attendance is already saved for this student here — end the subscription instead. / تم تسجيل حضور لهذا الطالب هنا — أنهِ الاشتراك بدلًا من حذفه.',
                    'closed' => 'A charge of this subscription is on a closed bill — end it instead. / رسوم هذا الاشتراك على فاتورة مقفلة — أنهِه بدلًا من حذفه.',
                    default => 'This student was moved here with their hours — move them back instead. / نُقل الطالب إلى هنا بساعاته — انقله مرة أخرى بدلًا من الحذف.',
                }]]);
            }

            $lines = $this->membershipLines($member)->get(['li.*']);
            // What was already paid toward them goes back to the payer as credit (cascade).
            $credited = (int) DB::table('receipt_allocations')->whereIn('invoice_line_id', $lines->pluck('id')->all())->sum('amount_minor');
            $months = [];
            foreach ($lines as $line) {
                app(Invoicing::class)->removeGroupLine($line);
                $d = Carbon::parse($line->group_period);
                $months[$d->format('Y-m')] = [(int) $d->year, (int) $d->month];
            }
            DB::table('class_group_members')->where('id', $member->id)->delete();
            foreach ($months as [$y, $m]) {
                $this->payroll->syncRevenueShare($group, $y, $m);
            }

            Audit::log('class_group.member_undone', 'class_group', (string) $group->id, (string) $group->academy_id, $actorUserId, $actorRole,
                before: ['student_id' => $studentId, 'joined_on' => Carbon::parse($member->joined_on)->format('Y-m-d'), 'charges_removed' => $lines->count(),
                    'amount_minor' => (int) $lines->sum('amount_minor'), 'credited_minor' => $credited]);

            return $credited;
        });
    }

    /**
     * A student leaving the academy leaves every group they are in, from today (each group's own
     * calendar). Part of the student wind-down, so a removed student is never "expected" again.
     */
    public function leaveAllFor(string $studentId, string $reason): int
    {
        $rows = DB::table('class_group_members as m')
            ->join('class_groups as g', 'g.id', '=', 'm.group_id')
            ->where('m.student_id', $studentId)
            ->where('m.status', 'ACTIVE')
            ->get(['m.id', 'm.joined_on', 'g.timezone']);

        foreach ($rows as $row) {
            $today = self::localToday((string) $row->timezone);
            DB::table('class_group_members')->where('id', $row->id)->update([
                'status' => 'LEFT',
                'left_on' => max(Carbon::parse($row->joined_on)->format('Y-m-d'), $today),
                'left_reason' => $reason,
                'updated_at' => now(),
            ]);
        }

        return $rows->count();
    }

    // ── A suspended family ───────────────────────────────────────────────────

    /** The `left_reason` of a membership closed because the family was suspended. */
    public const LEFT_SUSPENDED = 'SUSPENDED';

    /**
     * A family suspended (GuardianController::suspend): each child's open memberships are closed
     * today with reason SUSPENDED and remembered (`paused_by_suspension`), so the roster, the sheet
     * and the billing all read the pause the same way a student who left is read — and resuming
     * knows exactly which memberships to bring back. Groups must be the academy's feature; without
     * it there is nothing to pause.
     *
     * @return int memberships paused
     */
    public function pauseForSuspension(string $guardianId): int
    {
        $rows = DB::table('class_group_members as m')
            ->join('students as st', 'st.id', '=', 'm.student_id')
            ->join('class_groups as g', 'g.id', '=', 'm.group_id')
            ->where('st.guardian_id', $guardianId)
            ->whereNull('st.deleted_at')
            ->where('m.status', 'ACTIVE')
            ->get(['m.id', 'm.joined_on', 'g.timezone']);

        foreach ($rows as $row) {
            $today = self::localToday((string) $row->timezone);
            DB::table('class_group_members')->where('id', $row->id)->update([
                'status' => 'LEFT',
                'left_on' => max(Carbon::parse($row->joined_on)->format('Y-m-d'), $today),
                'left_reason' => self::LEFT_SUSPENDED,
                'paused_by_suspension' => true,
                'updated_at' => now(),
            ]);
        }

        return $rows->count();
    }

    /**
     * The family resumed: every membership the suspension closed is re-opened as a NEW membership
     * from today (the gap stays a gap — the sheets in between never expected the child), in any
     * group still running; a group archived or ended meanwhile is left alone. The flag is cleared
     * either way, so a second suspension starts from a clean slate. Billing resumes without
     * charging the gap: a month already paid in this group is not raised again
     * (GroupBilling::onMemberResumed).
     *
     * @return int memberships re-opened
     */
    public function resumeAfterSuspension(string $guardianId, string $actorUserId, string $actorRole): int
    {
        $paused = DB::table('class_group_members as m')
            ->join('students as st', 'st.id', '=', 'm.student_id')
            ->where('st.guardian_id', $guardianId)
            ->whereNull('st.deleted_at')
            ->where('m.paused_by_suspension', true)
            ->orderBy('m.left_on')
            ->get(['m.id', 'm.group_id', 'm.student_id', 'm.price_minor']);

        $resumed = 0;
        foreach ($paused as $row) {
            DB::table('class_group_members')->where('id', $row->id)->update(['paused_by_suspension' => false, 'updated_at' => now()]);

            $group = DB::table('class_groups')->where('id', $row->group_id)->first();
            if ($group === null || $group->status !== 'ACTIVE' || self::state($group) === 'FINISHED') {
                continue;
            }
            $alreadyIn = DB::table('class_group_members')
                ->where('group_id', $group->id)->where('student_id', $row->student_id)->where('status', 'ACTIVE')
                ->exists();
            if ($alreadyIn) {
                continue;
            }

            $today = self::localToday((string) $group->timezone);
            DB::table('class_group_members')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => (string) $group->academy_id,
                'group_id' => (string) $group->id,
                'student_id' => (string) $row->student_id,
                'joined_on' => max($today, Carbon::parse($group->start_date)->format('Y-m-d')),
                'status' => 'ACTIVE',
                'price_minor' => $row->price_minor,
                'added_by' => $this->userOrNull($actorUserId),
            ]);
            $resumed++;

            $this->billing->onMemberResumed($group, (string) $row->student_id);
        }

        if ($resumed > 0) {
            $academyId = (string) DB::table('guardians')->where('id', $guardianId)->value('academy_id');
            Audit::log('class_group.members_resumed', 'guardian', $guardianId, $academyId, $actorUserId, $actorRole,
                after: ['resumed' => $resumed]);
        }

        return $resumed;
    }

    /**
     * A student brought back after being stopped ({@see StudentWindDown::restore()}): the seats the
     * stop closed (`left_reason` = the wind-down's, on or after the day they were stopped) re-open as
     * NEW memberships from today, in any group still running — the same rule as a family resumed.
     *
     * @return int memberships re-opened
     */
    public function rejoinAfterRemoval(string $studentId, string $stoppedOn, ?string $actorUserId): int
    {
        $closed = DB::table('class_group_members')
            ->where('student_id', $studentId)
            ->where('status', 'LEFT')
            ->where('left_reason', StudentWindDown::REASON)
            ->where('left_on', '>=', $stoppedOn)
            ->orderBy('left_on')
            ->get(['id', 'group_id', 'student_id', 'price_minor']);

        $rejoined = 0;
        foreach ($closed as $row) {
            $group = DB::table('class_groups')->where('id', $row->group_id)->first();
            if ($group === null || $group->status !== 'ACTIVE' || self::state($group) === 'FINISHED') {
                continue;
            }
            $alreadyIn = DB::table('class_group_members')
                ->where('group_id', $group->id)->where('student_id', $studentId)->where('status', 'ACTIVE')
                ->exists();
            if ($alreadyIn) {
                continue;
            }

            $today = self::localToday((string) $group->timezone);
            DB::table('class_group_members')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => (string) $group->academy_id,
                'group_id' => (string) $group->id,
                'student_id' => $studentId,
                'joined_on' => max($today, Carbon::parse($group->start_date)->format('Y-m-d')),
                'status' => 'ACTIVE',
                'price_minor' => $row->price_minor,
                'added_by' => $actorUserId === null ? null : $this->userOrNull($actorUserId),
            ]);
            $rejoined++;

            $this->billing->onMemberResumed($group, $studentId);
        }

        return $rejoined;
    }

    // ── The sheet ────────────────────────────────────────────────────────────

    /**
     * Who the lesson expects, with what the sheet says about each of them (status null = not
     * marked yet). Members covering the lesson's date, plus anyone already on its sheet — less
     * anyone taken off this one lesson (`removeFromLesson`).
     *
     * @return Collection<int, object{student_id:string, full_name:string, status:?string, note:?string, member:bool}>
     */
    public function roster(object $lesson): Collection
    {
        $date = Carbon::parse($lesson->occurrence_local_date)->format('Y-m-d');
        $removed = DB::table('class_group_lesson_removals')->where('lesson_id', $lesson->id)->pluck('student_id')->all();

        // A centre's suspended family takes its children off the sheet from the day it was suspended.
        $centre = Entitlement::hasCapability((string) $lesson->academy_id, 'centre');
        $timezone = $centre ? (string) (DB::table('academies')->where('id', $lesson->academy_id)->value('timezone') ?: 'UTC') : 'UTC';

        $members = DB::table('class_group_members as m')
            ->join('students as st', 'st.id', '=', 'm.student_id')
            ->where('m.group_id', $lesson->group_id)
            ->where('m.joined_on', '<=', $date)
            ->where(fn ($q) => $q->whereNull('m.left_on')->orWhere('m.left_on', '>', $date))
            ->whereNull('st.deleted_at')
            ->when($centre, fn ($q) => $q->leftJoin('guardians as gu', 'gu.id', '=', 'st.guardian_id')
                ->where(fn ($s) => $s->whereNull('gu.suspended_at')->orWhereRaw('(gu.suspended_at at time zone ?)::date > ?::date', [$timezone, $date])))
            ->whereNotIn('m.student_id', $removed)
            ->get(['m.student_id', 'st.full_name']);

        $marked = DB::table('class_group_attendance as a')
            ->join('students as st', 'st.id', '=', 'a.student_id')
            ->where('a.lesson_id', $lesson->id)
            ->get(['a.student_id', 'st.full_name', 'a.status', 'a.note'])
            ->keyBy(fn ($r) => (string) $r->student_id);

        $roster = [];
        foreach ($members as $m) {
            $row = $marked->get((string) $m->student_id);
            $roster[(string) $m->student_id] = (object) [
                'student_id' => (string) $m->student_id,
                'full_name' => (string) $m->full_name,
                'status' => $row?->status,
                'note' => $row?->note,
                'member' => true,
            ];
        }
        foreach ($marked as $id => $row) {
            if (! isset($roster[$id])) {
                $roster[$id] = (object) [
                    'student_id' => $id,
                    'full_name' => (string) $row->full_name,
                    'status' => (string) $row->status,
                    'note' => $row->note,
                    'member' => false,
                ];
            }
        }

        return collect(array_values($roster))->sortBy('full_name', SORT_NATURAL | SORT_FLAG_CASE)->values();
    }

    /**
     * Save the sheet and mark the lesson HELD. Everyone the lesson expects who is not in
     * `$entries` is PRESENT — the "all present, tap the exceptions" default the sheet is built on.
     * Re-saving edits the sheet in place (Phase 1 carries no money, so nothing is frozen yet).
     *
     * @param  list<array{student_id:string, status:string, note?:?string}>  $entries
     * @param  array{topic?:?string, homework?:?string, notes?:?string}  $extras
     */
    public function saveAttendance(object $lesson, array $entries, array $extras, string $actorUserId, string $actorRole): void
    {
        $marks = DB::transaction(fn (): array => $this->recordSheet($lesson, $entries, $extras, $actorUserId, $actorRole));

        // The sheet is written; whoever wants to hear about it (a centre's absence alert) is told
        // once, after the fact, and decides for itself whether it has anything to do.
        $this->absenceAlert->sheetSaved($lesson, $marks);
    }

    /**
     * @param  list<array{student_id:string, status:string, note?:?string}>  $entries
     * @param  array{topic?:?string, homework?:?string, notes?:?string}  $extras
     * @return array<string, string> every expected student's mark, by student id
     */
    private function recordSheet(object $lesson, array $entries, array $extras, string $actorUserId, string $actorRole): array
    {
        if ($lesson->status === 'CANCELLED') {
            throw ValidationException::withMessages([
                'status' => ['This lesson was cancelled; undo the cancellation first. / هذه الحصة ملغاة؛ تراجع عن الإلغاء أولاً.'],
            ]);
        }

        $roster = $this->roster($lesson)->keyBy('student_id');
        $byStudent = [];
        foreach ($entries as $entry) {
            $id = (string) $entry['student_id'];
            if (! $roster->has($id)) {
                throw ValidationException::withMessages([
                    'entries' => ['A student on the sheet is not in this group on that date. / أحد الطلاب ليس في المجموعة في هذا التاريخ.'],
                ]);
            }
            $byStudent[$id] = $entry;
        }

        $actor = $this->userOrNull($actorUserId);
        $now = now();
        $counts = array_fill_keys(self::ATTENDANCE_STATUSES, 0);
        $marks = [];

        foreach ($roster as $id => $row) {
            $status = (string) ($byStudent[$id]['status'] ?? 'PRESENT');
            $note = $byStudent[$id]['note'] ?? null;
            $counts[$status]++;
            $marks[(string) $id] = $status;

            DB::table('class_group_attendance')->upsert(
                [[
                    'id' => (string) Str::uuid(),
                    'academy_id' => (string) $lesson->academy_id,
                    'lesson_id' => (string) $lesson->id,
                    'group_id' => (string) $lesson->group_id,
                    'student_id' => $id,
                    'status' => $status,
                    'note' => $note,
                    'marked_by' => $actor,
                    'marked_at' => $now->toIso8601String(),
                    'updated_at' => $now,
                ]],
                ['lesson_id', 'student_id'],
                ['status', 'note', 'marked_by', 'marked_at', 'updated_at'],
            );
        }

        $wasHeld = $lesson->status === 'HELD';

        DB::table('class_group_lessons')->where('id', $lesson->id)->update([
            'status' => 'HELD',
            'cancel_reason' => null,
            'topic' => array_key_exists('topic', $extras) ? $extras['topic'] : $lesson->topic,
            'homework' => array_key_exists('homework', $extras) ? $extras['homework'] : $lesson->homework,
            'notes' => array_key_exists('notes', $extras) ? $extras['notes'] : $lesson->notes,
            // An explicit offset: bound naked this instant lands in the Postgres session's zone.
            'outcome_set_at' => $now->toIso8601String(),
            'outcome_set_by' => $actor,
            'updated_at' => $now,
        ]);

        // The money follows the sheet (docs/groups §Money): who is charged for this lesson, and the
        // teacher's one line for it. Either may refuse (a closed invoice, a finalized statement) —
        // the savepoint around this method undoes the sheet with it, so the two never disagree.
        $this->syncMoney($lesson->id);

        $this->logSheetSaved($lesson, $counts['PRESENT'] + $counts['LATE'], count($marks), $actorUserId, $actorRole);

        Audit::log($wasHeld ? 'class_group_lesson.attendance_updated' : 'class_group_lesson.attendance_saved',
            'class_group_lesson', (string) $lesson->id, (string) $lesson->academy_id, $actorUserId, $actorRole,
            after: ['counts' => $counts, 'group_id' => (string) $lesson->group_id],
            before: ['status' => $lesson->status]);

        return $marks;
    }

    /**
     * Take one student off one lesson — added to the group by mistake, moved away, never meant to
     * be in it. Remembered (the roster would bring a covering member straight back otherwise), their
     * mark goes, and the money follows the sheet as on any save: no charge, no pay, no hours used.
     * A charge on a closed bill refuses it and nothing changes.
     */
    public function removeFromLesson(object $lesson, string $studentId, string $actorUserId, string $actorRole): void
    {
        DB::transaction(function () use ($lesson, $studentId, $actorUserId, $actorRole): void {
            if ($this->roster($lesson)->firstWhere('student_id', $studentId) === null) {
                abort(404, 'This student is not on this lesson.');
            }

            $group = DB::table('class_groups')->where('id', $lesson->group_id)->first();
            $hoursBefore = $this->billing->hourMonthBalances($group);
            $mark = DB::table('class_group_attendance')->where('lesson_id', $lesson->id)->where('student_id', $studentId)->value('status');

            DB::table('class_group_lesson_removals')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => (string) $lesson->academy_id,
                'lesson_id' => (string) $lesson->id,
                'group_id' => (string) $lesson->group_id,
                'student_id' => $studentId,
                'removed_by' => $this->userOrNull($actorUserId),
                'created_at' => now(),
            ]);
            DB::table('class_group_attendance')->where('lesson_id', $lesson->id)->where('student_id', $studentId)->delete();

            $this->syncMoney((string) $lesson->id);
            $monthsBack = $this->billing->takeBackUnreachedMonths($group, $hoursBefore);

            Audit::log('class_group_lesson.student_removed', 'class_group_lesson', (string) $lesson->id, (string) $lesson->academy_id, $actorUserId, $actorRole,
                after: ['student_id' => $studentId, 'group_id' => (string) $lesson->group_id, 'months_taken_back' => $monthsBack],
                before: ['status' => $mark]);
        });
    }

    /** Put a held or cancelled lesson back to SCHEDULED and clear its sheet (and who was taken off it). */
    public function revert(object $lesson, string $actorUserId, string $actorRole): void
    {
        DB::transaction(fn () => $this->undoSheet($lesson, $actorUserId, $actorRole));
    }

    private function undoSheet(object $lesson, string $actorUserId, string $actorRole): void
    {
        if ($lesson->status === 'SCHEDULED') {
            throw ValidationException::withMessages([
                'status' => ['This lesson is already pending — there is nothing to undo. / هذه الحصة معلّقة بالفعل، لا يوجد ما يمكن التراجع عنه.'],
            ]);
        }

        $group = DB::table('class_groups')->where('id', $lesson->group_id)->first();
        $hoursBefore = $this->billing->hourMonthBalances($group);

        $cleared = DB::table('class_group_attendance')->where('lesson_id', $lesson->id)->delete();
        $restored = DB::table('class_group_lesson_removals')->where('lesson_id', $lesson->id)->delete();
        // "Sheet saved" / "cancelled" would now be false: the lesson's log rows go with its outcome.
        DB::table('notifications')->where('subject_id', $lesson->id)->whereIn('type', [self::LOG_SHEET_SAVED, self::LOG_CANCELLED])->delete();

        DB::table('class_group_lessons')->where('id', $lesson->id)->update([
            'status' => 'SCHEDULED',
            'cancel_reason' => null,
            'outcome_set_at' => null,
            'outcome_set_by' => null,
            'updated_at' => now(),
        ]);

        $this->syncMoney($lesson->id);
        // The month this lesson had raised for whoever it finished theirs: not reached any more.
        $monthsBack = $this->billing->takeBackUnreachedMonths($group, $hoursBefore);

        Audit::log('class_group_lesson.reverted', 'class_group_lesson', (string) $lesson->id, (string) $lesson->academy_id, $actorUserId, $actorRole,
            after: ['status' => 'SCHEDULED', 'cleared_rows' => $cleared, 'restored_students' => $restored, 'months_taken_back' => $monthsBack],
            before: ['status' => $lesson->status, 'cancel_reason' => $lesson->cancel_reason]);
    }

    /** Cancel one lesson for the whole class. Only a pending lesson; a held one is reverted first. */
    public function cancel(object $lesson, ?string $reason, string $actorUserId, string $actorRole): void
    {
        if ($lesson->status !== 'SCHEDULED') {
            throw ValidationException::withMessages([
                'status' => ['Only a pending lesson can be cancelled; undo its attendance first. / يمكن إلغاء الحصة المعلّقة فقط؛ تراجع عن الحضور أولاً.'],
            ]);
        }

        DB::table('class_group_lessons')->where('id', $lesson->id)->update([
            'status' => 'CANCELLED',
            'cancel_reason' => $reason,
            'outcome_set_at' => now()->toIso8601String(),
            'outcome_set_by' => $this->userOrNull($actorUserId),
            'updated_at' => now(),
        ]);

        $this->logCancelled($lesson, $reason, $actorUserId, $actorRole);

        Audit::log('class_group_lesson.cancelled', 'class_group_lesson', (string) $lesson->id, (string) $lesson->academy_id, $actorUserId, $actorRole,
            after: ['status' => 'CANCELLED', 'reason' => $reason]);
    }

    // ── The Notifications logs ───────────────────────────────────────────────

    /** The "Attended classes" log's row for a group sheet (category ATTENDED, like LESSON_ATTENDED). */
    public const LOG_SHEET_SAVED = 'GROUP_LESSON_ATTENDED';

    /** The "Classes" log's row for a group lesson cancelled from the board (category CLASSES). */
    public const LOG_CANCELLED = 'GROUP_LESSON_CANCELLED';

    /**
     * One row per lesson in the Notifications "Attended classes" log: "sheet saved: {group},
     * {present}/{expected}". Re-saving the sheet updates the row's numbers rather than adding a
     * second; reverting the sheet deletes it (undoSheet). Anchored on `subject_id` (the lesson),
     * which the (subject_id, type) index dedupes exactly as a private lesson is on session_id.
     */
    private function logSheetSaved(object $lesson, int $present, int $expected, string $actorUserId, string $actorRole): void
    {
        if (! Entitlement::hasCapability((string) $lesson->academy_id, 'centre')) {
            return; // A centre's log: every other academy's page reads as it did.
        }
        $data = json_encode($this->logPayload($lesson, $actorUserId, $actorRole) + [
            'present' => $present,
            'expected' => $expected,
        ], JSON_UNESCAPED_UNICODE);

        $updated = DB::table('notifications')
            ->where('subject_id', $lesson->id)->where('type', self::LOG_SHEET_SAVED)
            ->update(['data' => $data]);
        if ($updated === 0) {
            DB::table('notifications')->insertOrIgnore([
                'id' => (string) Str::uuid(),
                'academy_id' => (string) $lesson->academy_id,
                'type' => self::LOG_SHEET_SAVED,
                'category' => 'ATTENDED',
                'audience_role' => 'ACADEMY_OWNER',
                'recipient_user_id' => null,
                'session_id' => null,
                'subject_id' => (string) $lesson->id,
                'data' => $data,
            ]);
        }
    }

    /** One row per cancelled group lesson in the Notifications "Classes" log — a record, never a request. */
    private function logCancelled(object $lesson, ?string $reason, string $actorUserId, string $actorRole): void
    {
        if (! Entitlement::hasCapability((string) $lesson->academy_id, 'centre')) {
            return;
        }
        DB::table('notifications')->insertOrIgnore([
            'id' => (string) Str::uuid(),
            'academy_id' => (string) $lesson->academy_id,
            'type' => self::LOG_CANCELLED,
            'category' => 'CLASSES',
            'audience_role' => 'ACADEMY_OWNER',
            'recipient_user_id' => null,
            'session_id' => null,
            'subject_id' => (string) $lesson->id,
            'data' => json_encode($this->logPayload($lesson, $actorUserId, $actorRole) + [
                'reason' => $reason,
                'expected' => $this->roster($lesson)->count(),
            ], JSON_UNESCAPED_UNICODE),
        ]);
    }

    /** @return array<string, mixed> what both logs say about the lesson */
    private function logPayload(object $lesson, string $actorUserId, string $actorRole): array
    {
        $group = DB::table('class_groups')->where('id', $lesson->group_id)->first(['name', 'level']);

        return [
            'group_id' => (string) $lesson->group_id,
            'group_name' => $group?->name,
            'group_level' => $group?->level,
            'teacher_id' => (string) $lesson->teacher_id,
            'teacher_name' => DB::table('teachers')->where('id', $lesson->teacher_id)->value('full_name'),
            'scheduled_at_utc' => Carbon::parse($lesson->scheduled_at_utc)->utc()->toIso8601String(),
            'duration_minutes' => (int) $lesson->duration_minutes,
            'marked_by_name' => DB::table('users')->where('id', $actorUserId)->value('full_name'),
            'marked_by_role' => $actorRole,
        ];
    }

    /** Re-read the lesson and bring its charges and its payout line in line with it. */
    private function syncMoney(string $lessonId): void
    {
        $fresh = DB::table('class_group_lessons')->where('id', $lessonId)->first();
        if ($fresh === null) {
            return;
        }

        $this->billing->syncLessonCharges($fresh);
        $this->payroll->syncLessonPay($fresh);
    }

    // ── Numbers ──────────────────────────────────────────────────────────────

    /**
     * Per-group lesson counters, for every group id given, in one query.
     *
     * @param  list<string>  $groupIds
     * @return array<string, array{held:int, cancelled:int, upcoming:int, overdue:int, next_lesson_at:?string}>
     */
    public function lessonCounters(array $groupIds): array
    {
        if ($groupIds === []) {
            return [];
        }

        $now = now()->utc()->format('Y-m-d H:i:sP');
        $rows = DB::table('class_group_lessons')
            ->whereIn('group_id', $groupIds)
            ->groupBy('group_id')
            ->selectRaw("group_id,
                count(*) filter (where status = 'HELD') as held,
                count(*) filter (where status = 'CANCELLED') as cancelled,
                count(*) filter (where status = 'SCHEDULED' and scheduled_at_utc >= ?) as upcoming,
                count(*) filter (where status = 'SCHEDULED' and scheduled_at_utc < ?) as overdue,
                min(scheduled_at_utc) filter (where status = 'SCHEDULED' and scheduled_at_utc >= ?) as next_lesson_at", [$now, $now, $now])
            ->get();

        $out = [];
        foreach ($rows as $r) {
            $out[(string) $r->group_id] = [
                'held' => (int) $r->held,
                'cancelled' => (int) $r->cancelled,
                'upcoming' => (int) $r->upcoming,
                'overdue' => (int) $r->overdue,
                'next_lesson_at' => $r->next_lesson_at !== null ? Carbon::parse($r->next_lesson_at)->utc()->toIso8601String() : null,
            ];
        }

        return $out;
    }

    /**
     * Each student's attendance over the group's held lessons.
     *
     * @return array<string, array{present:int, late:int, absent:int, excused:int, marked:int, rate:?float}>
     */
    public function memberAttendance(string $groupId): array
    {
        $rows = DB::table('class_group_attendance as a')
            ->join('class_group_lessons as l', 'l.id', '=', 'a.lesson_id')
            ->where('a.group_id', $groupId)
            ->where('l.status', 'HELD')
            ->groupBy('a.student_id')
            ->selectRaw("a.student_id,
                count(*) filter (where a.status = 'PRESENT') as present,
                count(*) filter (where a.status = 'LATE') as late,
                count(*) filter (where a.status = 'ABSENT') as absent,
                count(*) filter (where a.status = 'EXCUSED') as excused,
                count(*) as marked")
            ->get();

        $out = [];
        foreach ($rows as $r) {
            $marked = (int) $r->marked;
            $came = (int) $r->present + (int) $r->late;
            $out[(string) $r->student_id] = [
                'present' => (int) $r->present,
                'late' => (int) $r->late,
                'absent' => (int) $r->absent,
                'excused' => (int) $r->excused,
                'marked' => $marked,
                'rate' => $marked > 0 ? round($came / $marked, 4) : null,
            ];
        }

        return $out;
    }

    /** The system actor is not a `users` row; writing it into an FK column would fail. */
    private function userOrNull(string $userId): ?string
    {
        return $userId === Audit::SYSTEM_ACTOR_ID ? null : $userId;
    }
}
