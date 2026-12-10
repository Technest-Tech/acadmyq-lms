<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Jobs\FlagOverdueReportsJob;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\MoneyPolicy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * The in-app notification feed that backs the Notifications "Reports" tab plus the sidebar
 * unread badge. Rows are written by FlagOverdueReportsJob (REPORT_OVERDUE → the owner(s)) and
 * cleared when the report is finally filed. The Notifications page is owner-only (notification.read
 * is an ACADEMY_OWNER capability), so the feed always shows the academy-wide owner alerts.
 */
final class NotificationController extends Controller
{
    use InteractsWithScheduling;

    /**
     * Categories written to `notifications` but rendered somewhere else entirely. The row is still
     * worth writing — it is the durable record of "the client was told" — it just does not belong
     * in this page's tabs.
     */
    private const HIDDEN_CATEGORIES = ['LMS_SALES'];

    /**
     * The "Attended classes" activity log: one row per lesson marked attended. It has its own
     * feed (`?category=ATTENDED`) and its own unread count, and is kept out of the default feed,
     * the bell `total`, and an unscoped "mark all read". At fifty lessons a day it would
     * otherwise push the alerts that need action out of the 200-row window.
     */
    private const ATTENDED = 'ATTENDED';

    /**
     * The "Classes" log's half that is not a request: a group lesson cancelled from the board
     * (ClassGroups::cancel). No approval flow — the row only says it happened. Fetched with
     * `?category=CLASSES`, and like ATTENDED kept out of the default feed and the bell.
     */
    private const CLASSES = 'CLASSES';

    /** The activity logs: each has its own feed and never crowds the alerts out. */
    private const LOGS = [self::ATTENDED, self::CLASSES];

    /** A log category named by the request, or null for the alerts. */
    private static function logCategory(?string $raw): ?string
    {
        return in_array($raw, self::LOGS, true) ? $raw : null;
    }

    /**
     * A centre's subscription alerts (SUBSCRIPTION_FINISHED, SUBSCRIPTION_UNPAID,
     * LESSON_OUTSIDE_SUBSCRIPTION): their own tab (`?category=SUBSCRIPTIONS`) and count, billing
     * like the package ones (docs/centre-profile/01-PRIVATE-SUBSCRIPTION-SPLIT.md).
     */
    private const SUBSCRIPTIONS = 'SUBSCRIPTIONS';

    /** The newest read alerts (or log rows) one page carries. */
    private const PAGE = 200;

    /** Every unread alert is on the page; this only bounds a runaway inbox. */
    private const UNREAD_CAP = 1000;

    /**
     * The alerts that say "an earlier block is still unpaid": the key in `data` that lists those
     * blocks, and the table they live in.
     */
    private const DEBT_ALERTS = [
        'PACKAGE_UNPAID' => ['unpaid_packages', 'lesson_packages'],
        'SUBSCRIPTION_UNPAID' => ['unpaid_subscriptions', 'centre_subscriptions'],
    ];

    /**
     * "An earlier package is unpaid" is true only while it is: the alert is written once, when the
     * new block opens, and nothing came back for it when the bill was paid or cancelled — it sat
     * under "needs your decision" for good. Read against the bills as they stand, it leaves the page
     * and the bell the moment no named block owes anything, whichever way the money came in (desk
     * mark, card webhook, receipt, void), and comes back if that payment is undone.
     */
    private const STILL_OWED_SQL = <<<'SQL'
        (n.type not in ('PACKAGE_UNPAID', 'SUBSCRIPTION_UNPAID')
         or exists (
            select 1
              from jsonb_array_elements(case when jsonb_typeof(n.data->'unpaid_packages') = 'array' then n.data->'unpaid_packages' else '[]'::jsonb end) as up
              join lesson_packages as owed_lp on owed_lp.id::text = up->>'id'
              join invoices as owed_li on owed_li.id = owed_lp.invoice_id
             where owed_li.status <> 'VOID' and owed_li.total_minor > owed_li.amount_paid_minor)
         or exists (
            select 1
              from jsonb_array_elements(case when jsonb_typeof(n.data->'unpaid_subscriptions') = 'array' then n.data->'unpaid_subscriptions' else '[]'::jsonb end) as us
              join centre_subscriptions as owed_cs on owed_cs.id::text = us->>'id'
              join invoices as owed_ci on owed_ci.id = owed_cs.invoice_id
             where owed_ci.status <> 'VOID' and owed_ci.total_minor > owed_ci.amount_paid_minor))
        SQL;

    /**
     * GET /api/notifications — the report alerts visible to the caller, newest first.
     * notification.read.
     */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('notification.read');

        $log = self::logCategory($request->query('category'));
        $subscriptions = $request->query('category') === self::SUBSCRIPTIONS;

        $rows = $this->visibleQuery()
            ->when(
                $log !== null,
                fn ($q) => $q->where('n.category', $log),
                fn ($q) => $q->when(
                    $subscriptions,
                    fn ($qq) => $qq->where('n.category', self::SUBSCRIPTIONS),
                    fn ($qq) => $qq->whereNotIn('n.category', [self::SUBSCRIPTIONS, ...self::LOGS]),
                ),
            )
            ->orderByDesc('n.created_at');
        $columns = ['n.id', 'n.type', 'n.category', 'n.session_id', 'n.subject_id', 'n.data', 'n.read_at', 'n.created_at'];

        // The alerts feed carries EVERY unread alert, then the newest read ones. It used to be the
        // newest 200 rows of both: past that, an unread alert was on the bell's count and on no page.
        // A log (attended lessons, cancelled group lessons) is a record to scroll, not a to-do list:
        // it keeps the plain newest-first page.
        $rows = $log !== null
            ? $rows->limit(self::PAGE)->get($columns)
            : (clone $rows)->whereNull('n.read_at')->limit(self::UNREAD_CAP)->get($columns)
                ->concat((clone $rows)->whereNotNull('n.read_at')->limit(self::PAGE)->get($columns));

        $rows = $rows->map(function ($n) {
            $n->data = $n->data !== null ? (json_decode($n->data, true) ?: []) : [];
            $n->read_at = $n->read_at !== null ? Carbon::parse($n->read_at)->utc()->toIso8601String() : null;
            $n->created_at = Carbon::parse($n->created_at)->utc()->toIso8601String();

            return $n;
        })->sortByDesc('created_at')->values();

        return response()->json(['notifications' => $this->withLiveDebt($rows)]);
    }

    /**
     * "An earlier package is unpaid" was written with the amount owed that day. The alert now says
     * what is owed today: the earlier blocks still unpaid, and their sum (a block paid since leaves
     * the list; the alert itself leaves the feed when none is left, see STILL_OWED_SQL).
     *
     * @param  Collection<int, object>  $rows
     * @return Collection<int, object>
     */
    private function withLiveDebt(Collection $rows): Collection
    {
        foreach (self::DEBT_ALERTS as $type => [$key, $table]) {
            $ids = $rows->where('type', $type)->flatMap(fn ($n) => array_column((array) ($n->data[$key] ?? []), 'id'))->unique()->values();
            if ($ids->isEmpty()) {
                continue;
            }
            $owed = DB::table("{$table} as b")->join('invoices as i', 'i.id', '=', 'b.invoice_id')
                ->whereIn('b.id', $ids->all())->where('i.status', '<>', 'VOID')
                ->whereColumn('i.total_minor', '>', 'i.amount_paid_minor')
                ->get(['b.id', DB::raw('i.total_minor - i.amount_paid_minor as owed_minor'), 'i.currency'])
                ->keyBy('id');
            foreach ($rows->where('type', $type) as $n) {
                $still = array_values(array_filter((array) ($n->data[$key] ?? []), fn ($b) => $owed->has($b['id'] ?? '')));
                if ($still === []) {
                    continue;
                }
                $n->data[$key] = $still;
                $n->data['outstanding_minor'] = (int) array_sum(array_map(fn ($b) => (int) $owed[$b['id']]->owed_minor, $still));
                $n->data['currency'] = (string) $owed[$still[0]['id']]->currency;
            }
        }

        return $rows;
    }

    /**
     * GET /api/notifications/summary — the unread counts that drive the sidebar badge, split by
     * the two tabs (classes = cancellation approvals, reports = overdue-report alerts).
     * notification.read.
     */
    public function summary(): JsonResponse
    {
        Gate::authorize('notification.read');

        $academyId = app(AuthContext::class)->academyId;

        // The "Reports" tab is about overdue session reports, so package alerts must not inflate
        // it just because they share the notifications table. Each category counts for its own tab.
        // An academy that asks for no lesson reports has no such tab (the same answer the page and the
        // job read), so an old unread alert would sit on the bell with nowhere to read it.
        $hasReportsTab = $academyId === null || FlagOverdueReportsJob::wantsLessonReports(Entitlement::resolve($academyId)['capabilities']);
        $reports = ! $hasReportsTab ? 0 : (int) $this->visibleQuery()
            ->whereNull('n.read_at')
            ->whereNotIn('n.category', ['PACKAGES', self::SUBSCRIPTIONS, ...self::LOGS])
            ->count();

        // A centre that moved onto its subscriptions has no packages tab: the same.
        $packages = $academyId !== null && MoneyPolicy::usesSubscriptions($academyId) ? 0 : (int) $this->visibleQuery()
            ->whereNull('n.read_at')
            ->where('n.category', 'PACKAGES')
            ->count();

        $subscriptions = (int) $this->visibleQuery()
            ->whereNull('n.read_at')
            ->where('n.category', self::SUBSCRIPTIONS)
            ->count();

        // Attended lessons: their own tab's count only, never the bell (see ATTENDED).
        $attended = (int) $this->visibleQuery()
            ->whereNull('n.read_at')
            ->where('n.category', self::ATTENDED)
            ->count();

        $classes = (int) DB::table('session_cancellation_requests')->where('status', 'PENDING')->count();

        // Pending student progress reports awaiting the owner's review (drives the "Student
        // Reports" tab badge only — deliberately NOT folded into `total`/the sidebar bell count).
        $studentReports = (int) DB::table('student_progress_reports as r')->where('r.status', 'PENDING')
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('students as rm_st')->whereColumn('rm_st.id', 'r.student_id')->whereNotNull('rm_st.deleted_at'))
            ->count();

        return response()->json([
            'classes' => $classes,
            'reports' => $reports,
            'packages' => $packages,
            'subscriptions' => $subscriptions,
            'studentReports' => $studentReports,
            'attended' => $attended,
            'total' => $classes + $reports + $packages + $subscriptions,
        ]);
    }

    /** POST /api/notifications/{id}/read — mark one alert read. notification.read. */
    public function markRead(string $id): JsonResponse
    {
        Gate::authorize('notification.read');

        $updated = $this->visibleQuery()->where('n.id', $id)->whereNull('n.read_at')
            ->update(['read_at' => now()]);

        if ($updated === 0 && $this->visibleQuery()->where('n.id', $id)->doesntExist()) {
            abort(404, 'Notification not found.');
        }

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/notifications/read-all — mark every visible alert read. notification.read.
     * `category=ATTENDED` clears the attended-classes log instead; without it the log is left
     * alone, so clearing the alerts never silently clears the log (or the reverse).
     */
    public function markAllRead(Request $request): JsonResponse
    {
        Gate::authorize('notification.read');

        // `ids`: just these alerts. The page is split by what an alert asks of the owner (a decision,
        // a follow-up, a log), so "mark all read" on one section must leave the others alone.
        $data = $request->validate([
            'ids' => ['sometimes', 'array', 'max:500'],
            'ids.*' => ['uuid'],
            'types' => ['sometimes', 'array', 'max:50'],
            'types.*' => ['string', 'max:64'],
        ]);
        // `types`: every unread alert of these types — a whole section, not just the rows the page
        // happened to load (the list stops at 200; an academy with hundreds of overdue reports would
        // otherwise keep most of them unread). The logs are never reached this way.
        if (array_key_exists('types', $data)) {
            $marked = $data['types'] === [] ? 0 : $this->visibleQuery()
                ->whereNull('n.read_at')
                ->whereIn('n.type', $data['types'])
                ->whereNotIn('n.category', self::LOGS)
                ->update(['read_at' => now()]);

            return response()->json(['ok' => true, 'marked' => $marked]);
        }
        if (array_key_exists('ids', $data)) {
            $marked = $data['ids'] === [] ? 0 : $this->visibleQuery()
                ->whereNull('n.read_at')
                ->whereIn('n.id', $data['ids'])
                ->update(['read_at' => now()]);

            return response()->json(['ok' => true, 'marked' => $marked]);
        }

        $log = self::logCategory($request->input('category'));

        $marked = $this->visibleQuery()
            ->whereNull('n.read_at')
            ->when(
                $log !== null,
                fn ($q) => $q->where('n.category', $log),
                fn ($q) => $q->whereNotIn('n.category', self::LOGS),
            )
            ->update(['read_at' => now()]);

        return response()->json(['ok' => true, 'marked' => $marked]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /**
     * The set of notifications the caller may see: the academy-wide owner alerts
     * (audience_role ACADEMY_OWNER). RLS already pins the academy, so this is purely the
     * in-academy audience filter. Only owners reach this (notification.read is owner-only).
     */
    private function visibleQuery()
    {
        $hidden = self::HIDDEN_CATEGORIES;
        // Package alerts are billing — hours running out, a payer to chase. A notifications reader
        // without the packages capability (a supervisor) does not get the money inbox with them.
        if (! Gate::allows('package.read')) {
            $hidden[] = 'PACKAGES';
            $hidden[] = self::SUBSCRIPTIONS;
        }

        return DB::table('notifications as n')
            ->where('n.audience_role', 'ACADEMY_OWNER')
            // Course-sale alerts (docs/lms/10 §5) share this table but not this page: they are
            // worked from the sales desk, which shows the receipt itself and the approve button.
            // Surfacing them here too would mean two inboxes for one decision.
            ->whereNotIn('n.category', $hidden)
            // A removed student leaves the inbox and the bell with everything else of theirs: an
            // alert on one of their lessons (hidden with them — or a lesson deleted on its own), or
            // one naming them, as the package / subscription alerts do.
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('sessions as rm_se')
                ->whereColumn('rm_se.id', 'n.session_id')->whereNotNull('rm_se.hidden_at'))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('students as rm_st')
                ->whereNotNull('rm_st.deleted_at')
                ->where(fn ($w) => $w->whereColumn('rm_st.id', 'n.subject_id')
                    ->orWhereRaw("rm_st.id::text = n.data->>'student_id'")))
            ->whereRaw(self::STILL_OWED_SQL);
    }
}
