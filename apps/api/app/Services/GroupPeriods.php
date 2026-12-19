<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Entitlement;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * One student's subscriptions in one group, each with its own lessons (Lingo, 2026-12-19: "the first
 * subscription and its lessons, the second and its lessons, without opening every group") — what
 * the private half of the student's card has always shown for a block.
 *
 * Reads only, and never decides anything: an hours group's lessons are laid onto the months bought
 * exactly as {@see GroupBilling::billHourMonths} counts them, so the card and the bill agree. A
 * calendar or per-lesson group reads by month, a course as one.
 */
final class GroupPeriods
{
    /** Opt-in (FeatureCatalog): the one client that asked for it. */
    public const CAPABILITY = 'group_subscription_lessons';

    public function __construct(private readonly GroupBilling $billing) {}

    public static function enabledFor(string $academyId): bool
    {
        return Entitlement::hasCapability($academyId, self::CAPABILITY);
    }

    /**
     * Oldest first. `unit` says what `used` and `sold` count: lessons, or minutes for a group whose
     * month is sold as hours. `sold` is null where nothing was sold by number. `bill` is null when
     * `$withMoney` is off or nothing was charged.
     *
     * @return array{unit:string, next_lesson_at:?string, periods:list<array<string, mixed>>}
     */
    public function forStudent(string $groupId, string $studentId, bool $withMoney): array
    {
        $group = DB::table('class_groups')->where('id', $groupId)->first();
        $lines = DB::table('invoice_line_items as li')
            ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->where('li.class_group_id', $groupId)->where('li.student_id', $studentId)
            ->orderBy('li.group_period')->orderBy('li.group_cycle')
            ->selectRaw('(select coalesce(sum(ra.amount_minor), 0) from receipt_allocations ra where ra.invoice_line_id = li.id) as allocated')
            ->addSelect(['li.*', 'i.status as invoice_status'])
            ->get();
        $sheet = DB::table('class_group_lessons as l')
            ->leftJoin('class_group_attendance as a', fn ($j) => $j->on('a.lesson_id', '=', 'l.id')->where('a.student_id', '=', $studentId))
            ->where('l.group_id', $groupId)->where('l.status', 'HELD')
            ->orderBy('l.occurrence_local_date')->orderBy('l.scheduled_at_utc')
            ->get(['l.id', 'l.occurrence_local_date', 'l.scheduled_at_utc', 'l.duration_minutes', 'a.status as mark'])
            ->keyBy(fn ($l) => (string) $l->id);

        $unit = GroupBilling::byHours($group) && GroupBilling::lessonUnit($group) === null ? 'MINUTES' : 'LESSONS';
        $periods = GroupBilling::byHours($group)
            ? $this->byCycle($group, $studentId, $lines, $sheet, $withMoney)
            : $this->byMonth($group, $lines, $sheet->whereNotNull('mark'), $withMoney);

        return ['unit' => $unit, 'next_lesson_at' => $this->nextLesson($groupId, $studentId), 'periods' => $periods];
    }

    /**
     * An hours group: the lessons fill what was bought in order — minutes brought from another group
     * first, then each month. Minutes taken along to another group shorten the month they came from.
     * Lessons past everything bought wait in a period of their own, with no bill yet.
     *
     * @param  Collection<int, object>  $lines
     * @param  Collection<string, object>  $sheet
     * @return list<array<string, mixed>>
     */
    private function byCycle(object $group, string $studentId, Collection $lines, Collection $sheet, bool $withMoney): array
    {
        $unit = GroupBilling::lessonUnit($group) ?? 1;
        $memberships = DB::table('class_group_members')
            ->where('group_id', $group->id)->where('student_id', $studentId)->where('is_trial', false)
            ->where('carried_minutes', '<>', 0)
            ->get(['carried_minutes', 'left_on']);

        $slots = [];
        $carriedIn = (int) $memberships->where('carried_minutes', '>', 0)->sum('carried_minutes');
        if ($carriedIn > 0) {
            $slots[] = ['line' => null, 'sold' => $carriedIn, 'out' => 0, 'used' => 0, 'lessons' => []];
        }
        foreach ($lines->whereNotNull('group_cycle')->sortBy('group_cycle') as $line) {
            $slots[] = ['line' => $line, 'sold' => (int) $line->group_minutes, 'out' => 0, 'used' => 0, 'lessons' => []];
        }
        foreach ($memberships->where('carried_minutes', '<', 0) as $m) {
            $left = -(int) $m->carried_minutes;
            for ($i = count($slots) - 1; $i >= 0 && $left > 0; $i--) {
                if ($m->left_on !== null && $slots[$i]['line'] !== null && $slots[$i]['line']->group_period > $m->left_on) {
                    continue; // bought after they came back
                }
                $take = min($left, $slots[$i]['sold'] - $slots[$i]['out']);
                $slots[$i]['out'] += $take;
                $left -= $take;
            }
        }

        $beyond = ['used' => 0, 'lessons' => []];
        $at = 0;
        foreach ($this->billing->usedLessons($group, $studentId) as $lesson) {
            while (isset($slots[$at]) && $slots[$at]['used'] >= $slots[$at]['sold'] - $slots[$at]['out']) {
                $at++;
            }
            $minutes = $lesson->minutes;
            if (! isset($slots[$at])) {
                $beyond['lessons'][] = $lesson->id;
                $beyond['used'] += $minutes;

                continue;
            }
            // Listed in the month it began in; what it took past that month's end is the next one's.
            $slots[$at]['lessons'][] = $lesson->id;
            for ($i = $at; $minutes > 0 && isset($slots[$i]); $i++) {
                $take = min($minutes, max(0, $slots[$i]['sold'] - $slots[$i]['out'] - $slots[$i]['used']));
                $slots[$i]['used'] += $take;
                $minutes -= $take;
            }
            $beyond['used'] += $minutes;
        }

        // Charged by the calendar before the group went over to hours, or a trial lesson's own charge.
        $older = $lines->whereNull('group_cycle');
        $counted = collect($slots)->flatMap(fn ($s) => $s['lessons'])->merge($beyond['lessons'])->flip();
        $months = $older->map(fn ($l) => Carbon::parse($l->group_period)->format('Y-m'))->unique();
        $out = $this->byMonth($group, $older, $sheet->whereNotNull('mark')
            ->filter(fn ($l, $id) => ! $counted->has($id) && $months->contains(substr((string) $l->occurrence_local_date, 0, 7))), $withMoney);

        foreach ($slots as $s) {
            $line = $s['line'];
            $out[] = [
                'key' => $line !== null ? 'cycle-'.(int) $line->group_cycle : 'carried',
                'kind' => $line !== null ? 'CYCLE' : 'CARRIED',
                'number' => $line !== null ? (int) $line->group_cycle : null,
                'starts_on' => $line !== null ? Carbon::parse($line->group_period)->format('Y-m-d') : null,
                'used' => intdiv($s['used'], $unit),
                'sold' => intdiv($s['sold'], $unit),
                'moved_out' => intdiv($s['out'], $unit),
                'bill' => $line !== null ? $this->bill(collect([$line]), $withMoney) : null,
                'lessons' => $this->lessons($s['lessons'], $sheet),
            ];
        }
        if ($beyond['lessons'] !== []) {
            $out[] = [
                'key' => 'unbilled', 'kind' => 'UNBILLED', 'number' => null, 'starts_on' => null,
                'used' => intdiv($beyond['used'], $unit), 'sold' => null, 'moved_out' => 0, 'bill' => null,
                'lessons' => $this->lessons($beyond['lessons'], $sheet),
            ];
        }

        return $out;
    }

    /**
     * Everything else reads by the calendar: a month's charges beside the lessons held in it. A
     * course is one period whatever its length.
     *
     * @param  Collection<int, object>  $lines
     * @param  Collection<string, object>  $lessons
     * @return list<array<string, mixed>>
     */
    private function byMonth(object $group, Collection $lines, Collection $lessons, bool $withMoney): array
    {
        $course = $group->billing_mode === GroupBilling::COURSE;
        $of = fn ($date): string => $course ? 'course' : Carbon::parse($date)->format('Y-m');
        $lineSets = $lines->groupBy(fn ($l) => $of($l->group_period));
        $lessonSets = $lessons->groupBy(fn ($l) => $of($l->occurrence_local_date), preserveKeys: true);

        return $lineSets->keys()->merge($lessonSets->keys())->unique()->sort()->values()
            ->map(fn (string $key): array => [
                'key' => $key,
                'kind' => $course ? 'COURSE' : 'MONTH',
                'number' => null,
                'starts_on' => $course ? null : $key.'-01',
                'used' => $lessonSets->get($key, collect())->count(),
                'sold' => null,
                'moved_out' => 0,
                'bill' => $this->bill($lineSets->get($key, collect()), $withMoney),
                'lessons' => $this->lessons($lessonSets->get($key, collect())->keys()->all(), $lessons),
            ])->all();
    }

    /**
     * @param  Collection<int, object>  $lines
     * @return array{amount_minor:int, outstanding_minor:int, currency:string, let_go:bool}|null
     */
    private function bill(Collection $lines, bool $withMoney): ?array
    {
        $lines = $lines->where('invoice_status', '<>', 'VOID');
        if (! $withMoney || $lines->isEmpty()) {
            return null;
        }

        return [
            'amount_minor' => (int) $lines->sum('amount_minor'),
            // As on the group's accounts: the line less what receipts paid on it.
            'outstanding_minor' => (int) $lines->sum(fn ($l) => $l->invoice_status === 'PAID' ? 0 : max(0, (int) $l->amount_minor - (int) $l->allocated)),
            'currency' => (string) $lines->first()->currency,
            'let_go' => $lines->contains(fn ($l) => $l->cancelled_at !== null),
        ];
    }

    /**
     * @param  list<string>  $ids
     * @param  Collection<string, object>  $sheet
     * @return list<array{lesson_id:string, number:int, date:string, mark:?string}>
     */
    private function lessons(array $ids, Collection $sheet): array
    {
        $out = [];
        foreach ($ids as $id) {
            $l = $sheet->get($id);
            if ($l === null) {
                continue;
            }
            $out[] = [
                'lesson_id' => (string) $id,
                'number' => count($out) + 1,
                'date' => Carbon::parse($l->occurrence_local_date)->format('Y-m-d'),
                // Null: the class was held and counts, but they are not on its sheet.
                'mark' => $l->mark,
            ];
        }

        return $out;
    }

    private function nextLesson(string $groupId, string $studentId): ?string
    {
        $at = DB::table('class_group_lessons as l')
            ->join('class_group_members as m', fn ($j) => $j->on('m.group_id', '=', 'l.group_id')->where('m.student_id', '=', $studentId))
            ->where('l.group_id', $groupId)->where('l.status', 'SCHEDULED')
            ->where('l.scheduled_at_utc', '>=', now()->utc()->format('Y-m-d H:i:sP'))
            ->whereColumn('m.joined_on', '<=', 'l.occurrence_local_date')
            ->where(fn ($q) => $q->whereNull('m.left_on')->orWhereColumn('m.left_on', '>', 'l.occurrence_local_date'))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('class_group_lesson_removals as x')
                ->whereColumn('x.lesson_id', 'l.id')->where('x.student_id', $studentId))
            ->min('l.scheduled_at_utc');

        return $at !== null ? Carbon::parse($at)->utc()->toIso8601String() : null;
    }
}
