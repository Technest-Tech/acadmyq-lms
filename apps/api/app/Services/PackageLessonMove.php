<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Audit;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * A lesson moved to the package after its own, or back to the one before (Alrayan, 2026-11-30: "an
 * option to move a lesson to the new package or the old one — an old package has 9 lessons and it
 * should be 8, and I can't fix it so the new one comes out right").
 *
 * Blocks take lessons in date order, so a lesson can only cross the line between two blocks: the LAST
 * lesson of a finished block goes on to the block after it, the FIRST lesson of a block goes back to
 * the finished block before it. That finished block's size follows — it was sold one lesson too many
 * or too few — and its price does not: a size typed wrong is the usual story (ولاء عمر, 2026-11-24),
 * and money agreed or paid never moves here. The teacher's pay follows the lesson, so it stays.
 *
 * Forward: the old block is one lesson smaller. The lesson becomes the next block's first; a finished
 * next block passes its own last lesson on the same way, down to the running one — which finishes, and
 * renews, if that fills it.
 * Back: the old block is one lesson bigger. The block it came from is one short: a running one simply
 * has one more left; a finished one takes the next block's first lesson back, down the chain, exactly
 * as when a lesson is taken off it ({@see LessonPackages::finishedBlockPlan()}).
 *
 * Only blocks counted in lessons, and only where nothing ran over: an overdraft anywhere on the way is
 * money worked out in minutes, and stops it.
 */
final class PackageLessonMove
{
    public const NEXT = 'next';

    public const PREVIOUS = 'previous';

    public function __construct(private readonly LessonPackages $packages) {}

    /**
     * Which of this block's lessons can cross a line, for the log's buttons: its last one on to the
     * block after it (when it finished), its first one back to a finished block before it — and only
     * a move that would go through. A button that only ever answers "not possible" (Alrayan, مسك
     * 2026-11-30: «رجوع لـ#2» offered towards a block still counted in hours) is worse than none.
     *
     * @return array{next: ?array{session_id:string, to:int}, previous: ?array{session_id:string, to:int}}
     */
    public function options(object $package): array
    {
        $none = ['next' => null, 'previous' => null];
        if ((string) $package->status === 'CANCELLED' || ! LessonPackages::countsLessons($package)) {
            return $none;
        }
        $credits = $this->credits((string) $package->id);
        if ($credits->isEmpty()) {
            return $none;
        }

        $after = $this->neighbours($package, '>')->first();
        $before = $this->neighbours($package, '<')->first();
        $offer = function (string $sessionId, string $direction, int $to): ?array {
            $session = DB::table('sessions')->where('id', $sessionId)->whereNull('hidden_at')->first();

            return $session !== null && $this->calculate($session, $direction)['blocker'] === null
                ? ['session_id' => $sessionId, 'to' => $to]
                : null;
        };

        return [
            'next' => $after !== null && self::finished($package)
                ? $offer((string) $credits->last()->session_id, self::NEXT, (int) $after->sequence_no)
                : null,
            'previous' => $before !== null && self::finished($before)
                ? $offer((string) $credits->first()->session_id, self::PREVIOUS, (int) $before->sequence_no)
                : null,
        ];
    }

    /**
     * What moving it would do, block by block, without doing it.
     *
     * @return array<string,mixed>
     */
    public function preview(object $session, string $direction): array
    {
        $calc = $this->calculate($session, $direction);
        unset($calc['plan']);

        return $calc;
    }

    /**
     * Move it: every block it touches, or none.
     *
     * @return array<string,mixed> what was done, in the preview's shape
     */
    public function apply(string $sessionId, string $direction, ?string $actorUserId, ?string $actorRole): array
    {
        return DB::transaction(function () use ($sessionId, $direction, $actorUserId, $actorRole): array {
            $session = DB::table('sessions')->where('id', $sessionId)->whereNull('hidden_at')->lockForUpdate()->first();
            if ($session === null) {
                abort(404, 'Lesson not found.');
            }

            $calc = $this->calculate($session, $direction);
            if ($calc['blocker'] !== null) {
                throw ValidationException::withMessages(['session' => [self::blockedMessage((string) $calc['blocker'])]]);
            }

            $plan = $calc['plan'];
            $direction === self::NEXT
                ? $this->applyForward($plan, $actorUserId, $actorRole)
                : $this->applyBack($plan, $actorUserId, $actorRole);

            Audit::log('lesson_package.lesson_moved', 'lesson_package', (string) $plan['from']->id, (string) $session->academy_id, $actorUserId, $actorRole,
                after: ['session_id' => (string) $session->id, 'to_package_id' => (string) $plan['to']->id, 'direction' => $direction, 'lessons' => $calc['lessons']],
                before: ['package_id' => (string) $plan['from']->id]);

            unset($calc['plan']);

            return $calc;
        });
    }

    /** @return array<string,mixed> */
    private function calculate(object $session, string $direction): array
    {
        $count = LessonPackages::lessonCountOf($session);
        $result = ['blocker' => null, 'direction' => $direction, 'lessons' => $count, 'from' => null, 'to' => null, 'blocks' => [], 'next_same_size' => null, 'plan' => null];

        $credit = DB::table('lesson_package_credits')->where('session_id', $session->id)->first();
        if ($credit === null) {
            return ['blocker' => 'NOT_COUNTED'] + $result;
        }
        $block = DB::table('lesson_packages')->where('id', $credit->package_id)->first();
        if (! LessonPackages::countsLessons($block)) {
            return ['blocker' => 'NOT_IN_LESSONS'] + $result;
        }

        return $direction === self::NEXT
            ? $this->forward($block, (string) $credit->id, $count, $result)
            : $this->back($block, $credit, $count, $result);
    }

    /**
     * The last lesson of a finished block, on to the block after it.
     *
     * @param  array<string,mixed>  $result
     * @return array<string,mixed>
     */
    private function forward(object $block, string $creditId, int $count, array $result): array
    {
        $own = $this->credits((string) $block->id);
        $sold = self::lessonsSold($block);
        $blocker = match (true) {
            ! self::finished($block) => 'NOT_FINISHED',
            self::overdrawn($block) => 'OVERDRAFT',
            (string) $own->last()->id !== $creditId => 'NOT_LAST',
            self::used($own) !== $sold => 'NOT_FULL',
            $sold - $count < 1 => 'TOO_SMALL',
            default => null,
        };
        if ($blocker !== null) {
            return ['blocker' => $blocker] + $result;
        }

        $later = $this->neighbours($block, '>');
        if ($later->isEmpty()) {
            return ['blocker' => 'NO_NEXT_BLOCK'] + $result;
        }

        // Each block after it takes what the one before passed on, at its start; a finished one is
        // full already, so its own last lessons pass on in turn, until a running one keeps them.
        $carry = [$own->last()];
        $steps = [];
        foreach ($later as $next) {
            if (! LessonPackages::countsLessons($next)) {
                return ['blocker' => 'NOT_IN_LESSONS'] + $result;
            }
            if (self::overdrawn($next)) {
                return ['blocker' => 'OVERDRAFT'] + $result;
            }
            $members = $this->credits((string) $next->id);
            $used = self::used($members);
            $capacity = self::lessonsSold($next);
            $coming = self::used(collect($carry));

            if ((string) $next->status === 'ACTIVE') {
                if ($used + $coming > $capacity) {
                    return ['blocker' => 'NEXT_BLOCK_FULL'] + $result;
                }
                $steps[] = ['block' => $next, 'in' => $carry, 'used_before' => $used, 'used_after' => $used + $coming, 'completes' => $used + $coming === $capacity];
                $carry = [];
                break;
            }
            if (! self::finished($next)) {
                return ['blocker' => 'PACKAGE_CLOSED'] + $result;
            }
            if ($used !== $capacity) {
                return ['blocker' => 'NOT_FULL'] + $result;
            }

            $passed = [];
            $list = $members->all();
            while ($coming > 0 && $list !== []) {
                $last = array_pop($list);
                array_unshift($passed, $last);
                $coming -= (int) $last->lessons;
            }
            if ($coming !== 0) {
                return ['blocker' => 'NOT_WHOLE'] + $result;
            }
            $steps[] = ['block' => $next, 'in' => $carry, 'used_before' => $used, 'used_after' => $used, 'completes' => false];
            $carry = $passed;
        }
        if ($carry !== []) {
            return ['blocker' => 'NO_NEXT_BLOCK'] + $result;
        }

        $first = $steps[0]['block'];
        $rows = [['label_after' => LessonPackages::relabelLessons((string) $block->label, self::statedLessons($block), self::statedLessons($block) - $count)]
            + self::row($block, $sold, $sold - $count, $sold, $sold - $count, null, 0, null, $count, (int) $first->sequence_no)];
        foreach ($steps as $i => $step) {
            $b = $step['block'];
            $passedOn = isset($steps[$i + 1]) ? self::used(collect($steps[$i + 1]['in'])) : 0;
            $from = $i === 0 ? $block : $steps[$i - 1]['block'];
            $rows[] = self::row(
                $b,
                self::lessonsSold($b),
                self::lessonsSold($b),
                $step['used_before'],
                $step['used_after'],
                $step['completes'] ? 'COMPLETED' : null,
                self::used(collect($step['in'])),
                (int) $from->sequence_no,
                $passedOn,
                $passedOn > 0 ? (int) $steps[$i + 1]['block']->sequence_no : null,
            );
        }

        // The block it renewed into was very likely copied at the same wrong size.
        $running = end($steps)['block'];
        $sameSize = (string) $running->status === 'ACTIVE' && self::lessonsSold($running) === $sold
            ? ['sequence_no' => (int) $running->sequence_no, 'lessons' => $sold]
            : null;

        return [
            'from' => self::summary($block),
            'to' => self::summary($first),
            'blocks' => $rows,
            'next_same_size' => $sameSize,
            'plan' => ['from' => $block, 'to' => $first, 'count' => $count, 'steps' => $steps],
        ] + $result;
    }

    /**
     * The first lesson of a block, back to the finished block before it.
     *
     * @param  array<string,mixed>  $result
     * @return array<string,mixed>
     */
    private function back(object $block, object $credit, int $count, array $result): array
    {
        $own = $this->credits((string) $block->id);
        $prev = $this->neighbours($block, '<')->first();
        if ($prev === null) {
            return ['blocker' => 'NO_PREVIOUS_BLOCK'] + $result;
        }
        $prevCredits = $this->credits((string) $prev->id);
        $prevSold = self::lessonsSold($prev);
        $blocker = match (true) {
            (string) $own->first()->id !== (string) $credit->id => 'NOT_FIRST',
            ! LessonPackages::countsLessons($prev) => 'NOT_IN_LESSONS',
            ! self::finished($prev) => 'PREVIOUS_NOT_FINISHED',
            self::overdrawn($prev) || self::overdrawn($block) => 'OVERDRAFT',
            self::used($prevCredits) !== $prevSold => 'NOT_FULL',
            default => null,
        };
        if ($blocker !== null) {
            return ['blocker' => $blocker] + $result;
        }

        $rows = [['label_after' => LessonPackages::relabelLessons((string) $prev->label, self::statedLessons($prev), self::statedLessons($prev) + $count)]
            + self::row($prev, $prevSold, $prevSold + $count, $prevSold, $prevSold + $count, null, $count, (int) $block->sequence_no, 0, null)];

        $consumedAfter = max(0, (int) $block->minutes_consumed - (int) $credit->minutes);
        $finishedPlan = null;
        $lm = max(1, (int) $block->lesson_minutes);
        if ((string) $block->status === 'ACTIVE') {
            $used = self::used($own);
            $rows[] = self::row($block, self::lessonsSold($block), self::lessonsSold($block), $used, $used - $count, null, 0, null, $count, (int) $prev->sequence_no);
        } else {
            // One short now: the blocks after it give lessons back, as when a lesson comes off it.
            $capacity = (int) $block->minutes_total + (int) $block->carried_over_minutes;
            $finishedPlan = $this->packages->finishedBlockPlan($block, $consumedAfter, max(0, $consumedAfter - $capacity), wholeLessons: true);
            if ($finishedPlan['blocker'] !== null) {
                return ['blocker' => (string) $finishedPlan['blocker']] + $result;
            }
            foreach ($this->packages->planBlocks($block, (int) $block->minutes_consumed, $finishedPlan) as $i => $planned) {
                $blm = max(1, (int) ($planned['lesson_minutes'] ?? $lm));
                $sold = intdiv((int) $planned['capacity'], $blm);
                $rows[] = ['bill_voided' => $planned['bill_voided'], 'stays_closed' => $planned['stays_closed']] + self::row(
                    (object) ['id' => $planned['id'], 'sequence_no' => $planned['sequence_no'], 'label' => $planned['label'], 'status' => $planned['status_before']],
                    $sold,
                    $sold,
                    intdiv((int) $planned['used_before'], $blm),
                    intdiv((int) $planned['used_after'], $blm),
                    $planned['status_after'] !== $planned['status_before'] ? (string) $planned['status_after'] : null,
                    (int) $planned['took_back'],
                    null,
                    $i === 0 ? $count : (int) $planned['gave_back'],
                    $i === 0 ? (int) $prev->sequence_no : null,
                );
            }
            // Who gave each block its lessons back: the row after it.
            foreach ($rows as $i => $row) {
                if ($i >= 1 && $row['took'] > 0 && isset($rows[$i + 1])) {
                    $rows[$i]['took_from'] = $rows[$i + 1]['sequence_no'];
                }
                if ($i >= 2 && $row['sent'] > 0) {
                    $rows[$i]['sent_to'] = $rows[$i - 1]['sequence_no'];
                }
            }
        }

        return [
            'from' => self::summary($block),
            'to' => self::summary($prev),
            'blocks' => $rows,
            'plan' => ['from' => $block, 'to' => $prev, 'count' => $count, 'credit' => $credit, 'consumed_after' => $consumedAfter, 'finished' => $finishedPlan],
        ] + $result;
    }

    /** @param  array<string,mixed>  $plan */
    private function applyForward(array $plan, ?string $actorUserId, ?string $actorRole): void
    {
        $this->packages->resizeInLessons($plan['from'], -$plan['count'], $actorUserId, $actorRole);
        foreach ($plan['steps'] as $step) {
            DB::table('lesson_package_credits')
                ->whereIn('id', array_map(fn (object $c): string => (string) $c->id, $step['in']))
                ->update(['package_id' => $step['block']->id]);
        }

        $this->packages->restackLessons((string) $plan['from']->id);
        foreach ($plan['steps'] as $step) {
            $this->packages->restackLessons((string) $step['block']->id);
        }

        // The running block it reached is full now: it finishes — and renews — as its last lesson would.
        $last = end($plan['steps']);
        if ($last['completes']) {
            $this->packages->complete((string) $last['block']->id, 'EXHAUSTED', $actorUserId, $actorRole);
        }
    }

    /** @param  array<string,mixed>  $plan */
    private function applyBack(array $plan, ?string $actorUserId, ?string $actorRole): void
    {
        $from = $plan['from'];
        $this->packages->resizeInLessons($plan['to'], $plan['count'], $actorUserId, $actorRole);
        DB::table('lesson_package_credits')->where('id', $plan['credit']->id)->update(['package_id' => $plan['to']->id]);
        $this->packages->restackLessons((string) $plan['to']->id);

        if ($plan['finished'] === null) {
            $this->packages->restackLessons((string) $from->id);

            return;
        }

        // Read before anything moved: the plan compares against the block as it stood.
        DB::table('lesson_packages')->where('id', $from->id)->update([
            'minutes_consumed' => (int) $plan['finished']['consumed_after'],
            'minutes_overdrawn' => (int) $plan['finished']['overdrawn_after'],
            'updated_at' => now(),
        ]);
        $this->packages->applyFinishedBlockPlan($from, $plan['finished'], $actorUserId, $actorRole);
    }

    /** A block's lessons, oldest first, with what each counts (a double lesson two). */
    private function credits(string $packageId): Collection
    {
        return DB::table('lesson_package_credits as c')
            ->join('sessions as s', 's.id', '=', 'c.session_id')
            ->where('c.package_id', $packageId)
            ->orderBy('s.scheduled_at_utc')->orderBy('c.consumed_at')->orderBy('c.id')
            ->get(['c.id', 'c.session_id', 'c.minutes', DB::raw('greatest(1, coalesce(s.package_lessons, 1)) as lessons')]);
    }

    /** The student's other blocks in the same subject, nearest first: after it (`>`) or before it (`<`). */
    private function neighbours(object $block, string $side): Collection
    {
        return LessonPackages::inSubject(DB::table('lesson_packages'), $block->teacher_id !== null ? (string) $block->teacher_id : null, $block->course)
            ->where('student_id', $block->student_id)
            ->where('status', '!=', 'CANCELLED')
            ->where('sequence_no', $side, $block->sequence_no)
            ->orderBy('sequence_no', $side === '>' ? 'asc' : 'desc')
            ->get();
    }

    private static function finished(object $block): bool
    {
        return (string) $block->status === 'COMPLETED' && $block->closed_reason === 'EXHAUSTED';
    }

    /** Ran over, or carries what one before it ran over: worked out in minutes, and settled so. */
    private static function overdrawn(object $block): bool
    {
        return (int) $block->minutes_overdrawn > 0
            || (int) $block->absorbed_overdraft_minutes > 0
            || $block->overdraft_absorbed_by !== null
            || $block->overdraft_invoice_id !== null;
    }

    private static function lessonsSold(object $block): int
    {
        return intdiv((int) $block->minutes_total + (int) $block->carried_over_minutes, max(1, (int) $block->lesson_minutes));
    }

    /** The lesson count its label states (what {@see LessonPackages::resizeInLessons()} rewrites). */
    private static function statedLessons(object $block): int
    {
        return LessonPackages::labelTerms($block)['lessons']
            ?? LessonPackages::labelLessonCount($block)
            ?? intdiv((int) $block->minutes_total, max(1, (int) $block->lesson_minutes));
    }

    private static function used(Collection $credits): int
    {
        return (int) $credits->sum(fn (object $c): int => (int) $c->lessons);
    }

    /**
     * One block as the owner reads it before confirming, in lessons: its size and use before and
     * after, its state, what it takes in and from where, what it passes on and to where.
     *
     * @return array<string,mixed>
     */
    private static function row(object $block, int $soldBefore, int $soldAfter, int $usedBefore, int $usedAfter, ?string $statusAfter, int $took, ?int $tookFrom, int $sent, ?int $sentTo): array
    {
        return [
            'id' => (string) $block->id,
            'sequence_no' => (int) $block->sequence_no,
            'label' => (string) $block->label,
            'label_after' => (string) $block->label,
            'lessons_before' => $soldBefore,
            'lessons_after' => $soldAfter,
            'used_before' => $usedBefore,
            'used_after' => $usedAfter,
            'status_before' => (string) $block->status,
            'status_after' => $statusAfter ?? (string) $block->status,
            'took' => $took,
            'took_from' => $tookFrom,
            'sent' => $sent,
            'sent_to' => $sentTo,
            'bill_voided' => null,
            'stays_closed' => null,
        ];
    }

    /** @return array{id:string, sequence_no:int, label:string, status:string} */
    private static function summary(object $block): array
    {
        return ['id' => (string) $block->id, 'sequence_no' => (int) $block->sequence_no, 'label' => (string) $block->label, 'status' => (string) $block->status];
    }

    public static function blockedMessage(string $blocker): string
    {
        return match ($blocker) {
            'NOT_COUNTED' => 'This lesson is not on any package. / هذه الحصة ليست محسوبة على أي باقة.',
            'NOT_IN_LESSONS' => 'Only packages counted in lessons can pass a lesson between them. / النقل متاح فقط للباقات المحسوبة بالحصص.',
            'NOT_FINISHED' => 'Only a finished package passes its last lesson on to the next one. / تنتقل آخر حصة إلى الباقة التالية من باقة منتهية فقط.',
            'NOT_LAST' => 'Only the last lesson of a package can move to the next one. / آخر حصة في الباقة فقط يمكن نقلها إلى الباقة التالية.',
            'NOT_FIRST' => 'Only the first lesson of a package can move back to the one before. / أول حصة في الباقة فقط يمكن إرجاعها إلى الباقة السابقة.',
            'NOT_FULL' => 'A finished package on the way still has lessons free, so this cannot be worked out by itself. / إحدى الباقات المنتهية فيها حصص لم تُستخدم، فلا يمكن حساب النقل تلقائيًا.',
            'TOO_SMALL' => 'A package keeps at least one lesson. / الباقة لا تقل عن حصة واحدة.',
            'NO_NEXT_BLOCK' => 'There is no running package after it to take the lesson. Open the next package first. / لا توجد باقة جارية بعدها تستقبل الحصة. افتح الباقة التالية أولًا.',
            'NO_PREVIOUS_BLOCK' => 'There is no package before this one. / لا توجد باقة قبل هذه.',
            'PREVIOUS_NOT_FINISHED' => 'The package before this one did not finish by its lessons. / الباقة السابقة لم تنتهِ باستهلاك حصصها.',
            'NEXT_BLOCK_FULL' => 'The running package has no lesson left to take this one. / الباقة الجارية لا يتبقى بها مكان لهذه الحصة.',
            'NOT_WHOLE' => 'A double lesson would be split between two packages. / الحصة المزدوجة ستنقسم بين باقتين.',
            'OVERDRAFT' => 'A package on the way ran over its lessons, and that was settled. / إحدى الباقات تجاوزت حصصها وتمت تسوية ذلك، فلا يمكن النقل.',
            'PACKAGE_CLOSED' => 'A package on the way was closed by hand, so it cannot change. / إحدى الباقات أُغلقت يدويًا، فلا يمكن تعديلها.',
            'PACKAGE_OVERDRAFT_SETTLED' => 'The extra minutes of a package on the way were already billed. / الدقائق الزائدة في إحدى الباقات تمت فوترتها بالفعل.',
            default => 'This lesson cannot be moved. / لا يمكن نقل هذه الحصة.',
        };
    }
}
