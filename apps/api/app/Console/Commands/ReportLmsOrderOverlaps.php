<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\Lms\CourseOrders;
use App\Support\AuthContext;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Lists the course and book orders that overlap for one learner and one item (docs/lms/v1, review of
 * 829cad4 §1). Until buying again led back to the rejected order, a learner could hold two orders
 * for the same purchase, and both could be approved and one refunded.
 *
 * READS ONLY. Nothing here needs a repair to keep working: the order service refuses the steps that
 * would collide and a refund no longer pulls access another paid order still gives. This is for a
 * person to look at before deciding, order by order, what to cancel, refund or restore:
 *
 *   - two or more orders that can still become a sale (awaiting payment, under review, rejected);
 *   - two or more PAID orders: the sale was counted twice;
 *   - a PAID order beside one that can still become a sale: the second must be closed, not paid;
 *   - a PAID order whose buyer cannot open the item. Before the fix a refund of one paid order
 *     locked out a learner who held another. It can also be deliberate (staff took access away).
 *
 *   php artisan lms:order-overlaps [--academy=<uuid>]
 */
final class ReportLmsOrderOverlaps extends Command
{
    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    protected $signature = 'lms:order-overlaps
        {--academy= : Limit to one academy id}';

    protected $description = 'List course and book orders that overlap for one learner and item. Reads only.';

    public function handle(): int
    {
        $found = 0;
        foreach ($this->academies() as $academyId => $name) {
            $ctx = new AuthContext(userId: self::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []);
            $lines = Tenancy::withContext($ctx, fn (): array => [...$this->overlaps($academyId), ...$this->lockedOut($academyId)]);
            if ($lines === []) {
                continue;
            }
            $this->info("{$name} ({$academyId})");
            foreach ($lines as $line) {
                $this->line('  '.$line);
            }
            $found += count($lines);
        }

        $this->info($found === 0
            ? 'No overlapping orders.'
            : "{$found} case(s) listed. Nothing was changed.");

        return self::SUCCESS;
    }

    /**
     * Learner + item pairs holding more than one order that still matters.
     *
     * @return list<string>
     */
    private function overlaps(string $academyId): array
    {
        $live = "status in ('".implode("','", CourseOrders::LIVE_STATUSES)."')";

        $pairs = DB::table('course_orders')
            ->where('academy_id', $academyId)
            ->groupBy('learner_id', 'item_type', DB::raw('coalesce(course_id, product_id)'))
            ->havingRaw("count(*) filter (where {$live}) > 1
                or count(*) filter (where status = 'PAID') > 1
                or (count(*) filter (where status = 'PAID') > 0 and count(*) filter (where {$live}) > 0)")
            ->get(['learner_id', 'item_type', DB::raw('coalesce(course_id, product_id) as item_id')]);

        $lines = [];
        foreach ($pairs as $pair) {
            $orders = DB::table('course_orders')
                ->where('academy_id', $academyId)
                ->where('learner_id', $pair->learner_id)
                ->where($pair->item_type === 'PRODUCT' ? 'product_id' : 'course_id', $pair->item_id)
                ->whereIn('status', [...CourseOrders::LIVE_STATUSES, 'PAID'])
                ->orderBy('created_at')
                ->get(['order_number', 'status', 'price_minor', 'currency']);

            $paid = $orders->where('status', 'PAID')->count();
            $kind = match (true) {
                $paid > 1 => 'paid more than once',
                $paid === 1 => 'paid, with another order still open',
                default => 'more than one order still open',
            };

            $lines[] = sprintf(
                '%s: %s · %s · %s',
                $kind,
                $this->buyer((string) $pair->learner_id),
                $this->title((string) $pair->item_type, (string) $pair->item_id),
                $orders->map(fn (object $o): string => sprintf(
                    '%s %s %s %s',
                    $o->order_number,
                    $o->status,
                    number_format(((int) $o->price_minor) / 100, 2, '.', ''),
                    trim((string) $o->currency),
                ))->implode(', '),
            );
        }

        return $lines;
    }

    /**
     * PAID orders whose buyer does not hold the item.
     *
     * @return list<string>
     */
    private function lockedOut(string $academyId): array
    {
        $orders = DB::table('course_orders as o')
            ->where('o.academy_id', $academyId)
            ->where('o.status', 'PAID')
            ->whereRaw("not exists (
                select 1 from enrollments e
                where o.item_type = 'COURSE' and e.learner_id = o.learner_id
                  and e.course_id = o.course_id and e.status = 'ACTIVE')")
            ->whereRaw("not exists (
                select 1 from product_entitlements pe
                where o.item_type = 'PRODUCT' and pe.learner_id = o.learner_id
                  and pe.product_id = o.product_id and pe.status = 'ACTIVE')")
            ->orderBy('o.created_at')
            ->get(['o.order_number', 'o.learner_id', 'o.item_type', 'o.course_id', 'o.product_id']);

        return $orders->map(fn (object $o): string => sprintf(
            'paid, but the buyer cannot open it: %s · %s · %s',
            $o->order_number,
            $this->buyer((string) $o->learner_id),
            $this->title((string) $o->item_type, (string) ($o->product_id ?? $o->course_id)),
        ))->all();
    }

    private function buyer(string $learnerId): string
    {
        $learner = DB::table('learners')->where('id', $learnerId)->first(['full_name', 'email']);

        return trim(($learner->full_name ?? '').' <'.($learner->email ?? $learnerId).'>');
    }

    private function title(string $itemType, string $itemId): string
    {
        $title = DB::table($itemType === 'PRODUCT' ? 'digital_products' : 'courses')->where('id', $itemId)->value('title');

        return ($itemType === 'PRODUCT' ? 'book' : 'course').' "'.($title ?? $itemId).'"';
    }

    /** @return array<string,string> academy id => name */
    private function academies(): array
    {
        TenantContext::apply(userId: self::SYSTEM_USER_ID, academyId: null, role: 'SUPER_ADMIN', local: false);
        try {
            return DB::table('academies')
                ->when($this->option('academy'), fn ($q, $id) => $q->where('id', $id))
                ->orderBy('name')
                ->pluck('name', 'id')
                ->mapWithKeys(fn ($n, $id) => [(string) $id => (string) $n])
                ->all();
        } finally {
            TenantContext::clear();
        }
    }
}
