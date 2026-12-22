<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Support\LmsMedia;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * The money half of the trainer's first screen (docs/lms/v1 V1-08): what sold in the last 7 or 30
 * days, the receipts still waiting on a decision, and which items made the money. Read-only.
 *
 * The rules this endpoint owns, so no screen has to work them out again:
 *
 *  - **A sale is a PAID order**, counted on the day it was confirmed. A refunded order has left
 *    PAID, so it is not a sale; an order still awaiting payment or review is not one yet.
 *  - **Days are the academy's days.** The window is the last N calendar days ending today on the
 *    academy's own clock, and each sale lands on the day its confirmation fell on that clock.
 *  - **One currency per number.** The total, the chart and the leaderboard are in the academy's
 *    selling currency only. A paid order in any other currency is reported beside them, per
 *    currency, never added in.
 *  - **Review = orders under review**: a receipt was sent and nobody has decided. Counted by order,
 *    not by receipt: a buyer may send two for one order, and a cancelled order keeps its receipt
 *    undecided for good. The sidebar badge (`under_review`) and TrainerSetup count the same thing.
 *
 * Every query names the academy. Row-level security is the backstop, not the filter: for a Super
 * Admin who entered an academy the `academies` policy admits every client's row, so an unfiltered
 * read there answers with whichever client comes first, and its clock and currency with it.
 */
final class OverviewController extends Controller
{
    use InteractsWithLms;

    private const PERIODS = [7, 30];

    private const REVIEW_LIMIT = 5;

    private const TOP_LIMIT = 5;

    /** Over `courses as c` / `digital_products as p`: is the item sold still there to open? */
    private const IN_CATALOGUE = '(coalesce(c.id, p.id) is not null and coalesce(c.deleted_at, p.deleted_at) is null)';

    /** GET /api/courses/overview?days=7|30 */
    public function show(Request $request): JsonResponse
    {
        Gate::authorize('course_order.read');
        $academyId = $this->currentAcademyId();

        $data = $request->validate(['days' => ['sometimes', 'integer', 'in:7,30']]);
        $days = (int) ($data['days'] ?? self::PERIODS[0]);

        $academy = DB::table('academies')->where('id', $academyId)->first(['timezone', 'default_currency']);
        $timezone = (string) (($academy->timezone ?? null) ?: 'UTC');
        $currency = (string) (($academy->default_currency ?? null) ?: 'USD');

        // The window: N whole days on the academy's clock, the last of them today.
        $today = CarbonImmutable::now($timezone)->startOfDay();
        $from = $today->subDays($days - 1);
        $fromUtc = $from->utc()->toDateTimeString();
        $untilUtc = $today->addDay()->utc()->toDateTimeString();

        return response()->json([
            'days' => $days,
            'timezone' => $timezone,
            'currency' => $currency,
            'from' => $from->toDateString(),
            'to' => $today->toDateString(),
            'sales' => $this->sales($academyId, $currency, $timezone, $from, $days, $fromUtc, $untilUtc),
            'review' => $this->review($academyId),
            'courses' => $this->topItems($academyId, $currency, $fromUtc, $untilUtc),
        ]);
    }

    /**
     * The period's total and its day-by-day series, every day present (a day with no sale is a
     * zero, not a gap), oldest first.
     *
     * @return array{total_minor:int, orders:int, series:list<array{date:string,total_minor:int,orders:int}>, other_currencies:list<array{currency:string,total_minor:int,orders:int}>}
     */
    private function sales(
        string $academyId,
        string $currency,
        string $timezone,
        CarbonImmutable $from,
        int $days,
        string $fromUtc,
        string $untilUtc,
    ): array {
        $rows = DB::table('course_orders')
            ->where('academy_id', $academyId)
            ->where('status', 'PAID')
            ->where('confirmed_at', '>=', $fromUtc.'+00')
            ->where('confirmed_at', '<', $untilUtc.'+00')
            ->selectRaw('currency')
            ->selectRaw('(confirmed_at at time zone ?)::date as day', [$timezone])
            ->selectRaw('coalesce(sum(price_minor), 0) as total_minor')
            ->selectRaw('count(*) as orders')
            ->groupBy('currency', 'day')
            ->get();

        $byDay = [];
        $others = [];
        foreach ($rows as $row) {
            $rowCurrency = strtoupper(trim((string) $row->currency));
            if ($rowCurrency === strtoupper($currency)) {
                $byDay[(string) $row->day] = [(int) $row->total_minor, (int) $row->orders];

                continue;
            }
            $others[$rowCurrency] ??= ['currency' => $rowCurrency, 'total_minor' => 0, 'orders' => 0];
            $others[$rowCurrency]['total_minor'] += (int) $row->total_minor;
            $others[$rowCurrency]['orders'] += (int) $row->orders;
        }
        ksort($others);

        $series = [];
        $total = 0;
        $orders = 0;
        for ($i = 0; $i < $days; $i++) {
            $date = $from->addDays($i)->toDateString();
            [$dayTotal, $dayOrders] = $byDay[$date] ?? [0, 0];
            $series[] = ['date' => $date, 'total_minor' => $dayTotal, 'orders' => $dayOrders];
            $total += $dayTotal;
            $orders += $dayOrders;
        }

        return [
            'total_minor' => $total,
            'orders' => $orders,
            'series' => $series,
            'other_currencies' => array_values($others),
        ];
    }

    /**
     * Orders whose transfer waits for a decision, the newest receipt first: who paid, how, how much
     * is owed and which order to open. `count` is every such order, not only the few listed.
     *
     * @return array{count:int, receipts:list<array<string,mixed>>}
     */
    private function review(string $academyId): array
    {
        $count = (int) DB::table('course_orders')
            ->where('academy_id', $academyId)
            ->where('status', 'UNDER_REVIEW')
            ->count();

        $receipts = $count === 0 ? [] : DB::table('course_orders as o')
            // The latest undecided receipt of each order.
            ->leftJoin('course_order_receipts as r', function ($join) use ($academyId): void {
                $join->on('r.order_id', '=', 'o.id')->where('r.academy_id', '=', $academyId)
                    ->whereRaw("r.id = (select r2.id from course_order_receipts r2
                        where r2.order_id = o.id and r2.academy_id = ? and r2.review_status = 'PENDING'
                        order by r2.created_at desc, r2.id desc limit 1)", [$academyId]);
            })
            ->leftJoin('learners as l', function ($join) use ($academyId): void {
                $join->on('l.id', '=', 'o.learner_id')->where('l.academy_id', '=', $academyId);
            })
            ->leftJoin('courses as c', function ($join) use ($academyId): void {
                $join->on('c.id', '=', 'o.course_id')->where('c.academy_id', '=', $academyId);
            })
            ->leftJoin('digital_products as p', function ($join) use ($academyId): void {
                $join->on('p.id', '=', 'o.product_id')->where('p.academy_id', '=', $academyId);
            })
            ->where('o.academy_id', $academyId)
            ->where('o.status', 'UNDER_REVIEW')
            ->orderByRaw('coalesce(r.created_at, o.submitted_at, o.created_at) desc')
            ->orderByDesc('o.id')
            ->limit(self::REVIEW_LIMIT)
            ->get([
                'o.id as order_id', 'o.order_number', 'o.price_minor', 'o.currency', 'o.item_type',
                DB::raw('coalesce(r.method_type, o.payment_method_type) as method_type'),
                DB::raw('coalesce(r.created_at, o.submitted_at, o.created_at) as received_at'),
                DB::raw("coalesce(nullif(trim(o.buyer_name), ''), l.full_name) as buyer_name"),
                DB::raw('coalesce(c.title, p.title) as item_title'),
            ])
            ->map(fn (object $r): array => [
                'order_id' => (string) $r->order_id,
                'order_number' => (string) $r->order_number,
                'buyer_name' => $r->buyer_name === null ? null : (string) $r->buyer_name,
                'method_type' => $r->method_type === null ? null : (string) $r->method_type,
                'price_minor' => (int) $r->price_minor,
                'currency' => strtoupper(trim((string) $r->currency)),
                'item_type' => (string) $r->item_type,
                'item_title' => $r->item_title === null ? null : (string) $r->item_title,
                'received_at' => $this->iso($r->received_at),
            ])
            ->all();

        return ['count' => $count, 'receipts' => $receipts];
    }

    /**
     * What made the money in the window, in the academy's currency: courses and books in one list
     * (the sales desk is one queue over both), best first. `in_catalogue` is false for one deleted
     * since: its money still counts, but there is no page left to open.
     *
     * @return list<array<string,mixed>>
     */
    private function topItems(string $academyId, string $currency, string $fromUtc, string $untilUtc): array
    {
        return DB::table('course_orders as o')
            ->leftJoin('courses as c', function ($join) use ($academyId): void {
                $join->on('c.id', '=', 'o.course_id')->where('c.academy_id', '=', $academyId);
            })
            ->leftJoin('digital_products as p', function ($join) use ($academyId): void {
                $join->on('p.id', '=', 'o.product_id')->where('p.academy_id', '=', $academyId);
            })
            ->where('o.academy_id', $academyId)
            ->where('o.status', 'PAID')
            ->whereRaw('upper(o.currency) = ?', [strtoupper($currency)])
            ->where('o.confirmed_at', '>=', $fromUtc.'+00')
            ->where('o.confirmed_at', '<', $untilUtc.'+00')
            ->groupBy(
                'o.item_type',
                DB::raw('coalesce(o.course_id, o.product_id)'),
                DB::raw('coalesce(c.title, p.title)'),
                DB::raw('coalesce(c.cover_image_path, p.cover_image_path)'),
                DB::raw(self::IN_CATALOGUE),
            )
            ->orderByDesc(DB::raw('sum(o.price_minor)'))
            ->orderByDesc(DB::raw('count(*)'))
            ->orderBy(DB::raw('coalesce(c.title, p.title)'))
            ->limit(self::TOP_LIMIT)
            ->get([
                'o.item_type',
                DB::raw('coalesce(o.course_id, o.product_id) as item_id'),
                DB::raw('coalesce(c.title, p.title) as title'),
                DB::raw('coalesce(c.cover_image_path, p.cover_image_path) as cover'),
                DB::raw(self::IN_CATALOGUE.' as in_catalogue'),
                DB::raw('count(*) as orders'),
                DB::raw('sum(o.price_minor) as revenue_minor'),
            ])
            ->map(fn (object $r): array => [
                'item_type' => (string) $r->item_type,
                'id' => (string) $r->item_id,
                'title' => (string) ($r->title ?? ''),
                'cover_url' => LmsMedia::coverUrl($r->cover === null ? null : (string) $r->cover),
                'in_catalogue' => (bool) $r->in_catalogue,
                'orders' => (int) $r->orders,
                'revenue_minor' => (int) $r->revenue_minor,
            ])
            ->all();
    }
}
