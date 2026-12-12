<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Audit;
use App\Support\Entitlement;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * The break between two terms (Lingo, 2026-12-12; `term_break`, opt-in and theirs alone for now).
 * The office types two dates: the term's last day of work, and the day work resumes.
 *
 * THE RULE
 *   - Lessons: the days between the two dates are closed exactly as a holiday's are — the break IS
 *     a row of `academy_holidays` (kind TERM_BREAK, from the day after the term ends to the day
 *     before work resumes), so {@see Holidays} keeps the generators off those days and
 *     {@see HolidayClosures} cancels what already stood on them and brings it back if the break is
 *     removed. A private subscription's lessons stop with the rest and its balance waits, untouched.
 *   - Money ({@see GroupBilling}): a month the term's end cuts short is charged for the lessons
 *     before it only — 6 of the month's 8 lessons left before the last day ⇒ 6/8 of the price, and
 *     the charge buys those 6. A month with no lesson left before the break is not raised at all
 *     until the day work resumes, and then it is a whole month, dated that day. Nothing already
 *     charged is rewritten: a family that paid a whole month before the dates were typed keeps the
 *     lessons it did not take, and takes them when work resumes.
 *   - What is owed from before the break is collected as on any other day.
 *
 * One break at a time is "current": the one whose resume day has not come. Typing new dates moves
 * it (lessons the new dates free come back, lessons they now cover are cancelled); removing it
 * resumes work at once. A break whose resume day has passed is history and is left alone.
 *
 * Runs inside the caller's tenant context; callers wrap a write in one DB::transaction.
 */
final class TermBreak
{
    public const CAPABILITY = 'term_break';

    public const KIND = 'TERM_BREAK';

    public const DEFAULT_NAME = 'أجازة نهاية الترم';

    public function __construct(private readonly HolidayClosures $closures) {}

    public static function enabledFor(string $academyId): bool
    {
        return Entitlement::hasCapability($academyId, self::CAPABILITY);
    }

    /**
     * Every break of the academy, oldest first, as the two dates the office typed — what the money
     * rule reads. Empty without the switch, so no charge anywhere else is ever cut.
     *
     * @return list<array{term_ends_on:string, resumes_on:string}>
     */
    public static function rangesFor(string $academyId): array
    {
        if (! self::enabledFor($academyId)) {
            return [];
        }

        return DB::table('academy_holidays')
            ->where('academy_id', $academyId)
            ->where('kind', self::KIND)
            ->orderBy('starts_on')
            ->get(['starts_on', 'ends_on'])
            ->map(fn ($r) => [
                'term_ends_on' => Carbon::parse(substr((string) $r->starts_on, 0, 10))->subDay()->format('Y-m-d'),
                'resumes_on' => Carbon::parse(substr((string) $r->ends_on, 0, 10))->addDay()->format('Y-m-d'),
            ])
            ->all();
    }

    /**
     * The break whose resume day has not come — the one the notice shows and the card edits.
     *
     * @return array{id:string, name:string, term_ends_on:string, resumes_on:string, state:string, cancelled:array{group_lessons:int, sessions:int}, groups_ending:int}|null
     */
    public function current(string $academyId): ?array
    {
        $today = $this->today($academyId);
        $row = $this->currentRow($academyId, $today);
        if ($row === null) {
            return null;
        }

        $listed = collect($this->closures->listFor($academyId))->firstWhere('id', (string) $row->id);
        $termEndsOn = Carbon::parse(substr((string) $row->starts_on, 0, 10))->subDay()->format('Y-m-d');
        $resumesOn = Carbon::parse(substr((string) $row->ends_on, 0, 10))->addDay()->format('Y-m-d');

        return [
            'id' => (string) $row->id,
            'name' => (string) $row->name,
            'term_ends_on' => $termEndsOn,
            'resumes_on' => $resumesOn,
            // Work goes on through the term's last day; it is stopped from the day after.
            'state' => $today <= $termEndsOn ? 'UPCOMING' : 'STOPPED',
            'cancelled' => $listed['cancelled'] ?? ['group_lessons' => 0, 'sessions' => 0],
            'groups_ending' => $this->groupsEndingBefore($academyId, $resumesOn),
        ];
    }

    /**
     * What these two dates would cancel, and how many running groups carry an end date of their own
     * before the resume day — those stop there and do not come back by themselves.
     *
     * @return array{group_lessons:int, sessions:int, groups_ending:int}
     */
    public function preview(string $academyId, string $termEndsOn, string $resumesOn): array
    {
        [$from, $to] = self::closedDays($termEndsOn, $resumesOn);

        return $this->closures->preview($academyId, $from, $to) + ['groups_ending' => $this->groupsEndingBefore($academyId, $resumesOn)];
    }

    /**
     * Set the break, or move the current one to new dates.
     *
     * @return array{cancelled:array{group_lessons:int, sessions:int}, restored:array{group_lessons:int, sessions:int}}
     */
    public function set(string $academyId, string $termEndsOn, string $resumesOn, string $actorUserId, string $actorRole): array
    {
        [$from, $to] = self::closedDays($termEndsOn, $resumesOn);
        $existing = $this->currentRow($academyId, $this->today($academyId));
        $restored = ['group_lessons' => 0, 'sessions' => 0];

        if ($existing === null) {
            $applied = $this->closures->apply($academyId, self::DEFAULT_NAME, $from, $to, $actorUserId, $actorRole, self::KIND);
            $cancelled = ['group_lessons' => $applied['group_lessons'], 'sessions' => $applied['sessions']];
        } else {
            // Moved, not removed and declared again: the row takes the new dates first, so a lesson
            // both ranges cover is never brought back only to be cancelled a second time.
            $oldFrom = substr((string) $existing->starts_on, 0, 10);
            $oldTo = substr((string) $existing->ends_on, 0, 10);
            DB::table('academy_holidays')->where('id', $existing->id)->update(['starts_on' => $from, 'ends_on' => $to, 'updated_at' => now()]);

            $restored = $this->closures->restoreInside($academyId, $oldFrom, $oldTo, $actorUserId, $actorRole);
            $cancelled = $this->closures->cancelInside($academyId, $from, $to, $actorUserId, $actorRole);

            Audit::log('academy_holiday.moved', 'academy_holiday', (string) $existing->id, $academyId, $actorUserId, $actorRole,
                before: ['kind' => self::KIND, 'starts_on' => $oldFrom, 'ends_on' => $oldTo],
                after: ['kind' => self::KIND, 'starts_on' => $from, 'ends_on' => $to, 'cancelled' => $cancelled, 'restored' => $restored]);
        }

        $this->afterChange($academyId);

        return ['cancelled' => $cancelled, 'restored' => $restored];
    }

    /**
     * Remove the current break: work resumes now. Its lessons still to come are back on the board,
     * and whoever was waiting for the resume day to be charged their next month is charged it.
     *
     * @return array{group_lessons:int, sessions:int}|null null when there is no current break
     */
    public function lift(string $academyId, string $actorUserId, string $actorRole): ?array
    {
        $existing = $this->currentRow($academyId, $this->today($academyId));
        if ($existing === null) {
            return null;
        }

        $restored = $this->closures->lift($existing, $actorUserId, $actorRole);
        $this->afterChange($academyId);

        return $restored;
    }

    /**
     * The closed days of a break: from the day after the term's last day to the day before work
     * resumes.
     *
     * @return array{0:string, 1:string}
     */
    public static function closedDays(string $termEndsOn, string $resumesOn): array
    {
        return [
            Carbon::parse($termEndsOn)->addDay()->format('Y-m-d'),
            Carbon::parse($resumesOn)->subDay()->format('Y-m-d'),
        ];
    }

    // ── internals ────────────────────────────────────────────────────────────

    /**
     * The days the old dates blocked are open again: fill them in now rather than on the next roll,
     * then raise what the new dates make due (a month that was waiting for a resume day now gone).
     * Fresh generators, so they read the holidays as they now stand.
     */
    private function afterChange(string $academyId): void
    {
        [$windowStart, $windowEnd] = SessionGenerator::defaultWindow();
        (new SessionGenerator)->generateForAcademy($academyId, $windowStart, $windowEnd);
        if (! GroupLessonGenerator::enabledFor($academyId)) {
            return;
        }
        (new GroupLessonGenerator)->generateForAcademy($academyId, $windowStart, $windowEnd);

        if (! GroupBilling::enabledFor($academyId)) {
            return;
        }
        $billing = app(GroupBilling::class);
        $groups = DB::table('class_groups')
            ->where('academy_id', $academyId)
            ->where('status', 'ACTIVE')
            ->where('billing_mode', GroupBilling::MONTHLY)
            ->whereNotNull('price_minor')
            ->get();
        foreach ($groups as $group) {
            if (GroupBilling::byHours($group)) {
                $billing->billHourMonths($group);

                continue;
            }
            $today = Carbon::now((string) $group->timezone);
            $billing->billMonth($group, (int) $today->year, (int) $today->month);
        }
    }

    private function currentRow(string $academyId, string $today): ?object
    {
        return DB::table('academy_holidays')
            ->where('academy_id', $academyId)
            ->where('kind', self::KIND)
            ->where('ends_on', '>=', $today)
            ->orderBy('starts_on')
            ->first();
    }

    /** Running groups whose own end date falls before the resume day: nothing is generated for them after it. */
    private function groupsEndingBefore(string $academyId, string $resumesOn): int
    {
        return DB::table('class_groups')
            ->where('academy_id', $academyId)
            ->where('status', 'ACTIVE')
            ->whereNotNull('end_date')
            ->where('end_date', '<', $resumesOn)
            ->count();
    }

    private function today(string $academyId): string
    {
        return Carbon::now((string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC'))->format('Y-m-d');
    }
}
