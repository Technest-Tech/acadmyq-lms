<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\Payroll;
use App\Services\PayrollLessonCorrection;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\CentreBooks;
use App\Support\DataTable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * Sprint 8 payout surface. Covers the owner's all-teachers list + detail, the teacher's own
 * self-view, period finalize, and the per-currency profit summary. All endpoints run through
 * auth:sanctum + tenant.context; RLS is the backstop for every DB::table() call. Teacher reads
 * are additionally row-filtered to their own `teacher_id` (Sprint 2 §3.6, AC-8.8).
 */
final class PayoutController extends Controller
{
    /** What the treasury has paid out on a statement, for a query aliasing `payouts` as `p`. */
    private const PAID_OUT_SQL = '(select coalesce(sum(e.amount_minor), 0)::bigint from expenses e where e.payout_id = p.id and e.voided_at is null)';

    // -------------------------------------------------------------------------
    // GET /api/payouts  — owner: all teachers' payouts
    // -------------------------------------------------------------------------

    public function index(Request $request): JsonResponse
    {
        Gate::authorize('payout.read');

        $query = DB::table('payouts as p')
            ->leftJoin('teachers as t', 't.id', '=', 'p.teacher_id')
            ->leftJoin('users as tu', 'tu.id', '=', 'p.transferred_by')
            ->select([
                'p.id',
                'p.teacher_id',
                'p.period_year',
                'p.period_month',
                'p.total_minor',
                'p.currency',
                'p.finalized_at',
                'p.created_at',
                'p.transferred_at',
                'p.transferred_minor',
                DB::raw('tu.full_name as transferred_by_name'),
                DB::raw(self::PAID_OUT_SQL.' as paid_out_minor'),
                DB::raw('t.full_name as teacher_name'),
                DB::raw("case when p.finalized_at is null then 'OPEN' else 'FINALIZED' end as status"),
            ]);

        $result = DataTable::paginate($query, $request, [
            // Find a teacher's statements by name (Lingo 2026-11-15: no search on salaries).
            'searchable' => ['t.full_name'],
            'filters' => [
                'teacher_id' => fn ($q, $v) => $q->where('p.teacher_id', $v),
                'period_year' => fn ($q, $v) => $q->where('p.period_year', (int) $v),
                'period_month' => fn ($q, $v) => $q->where('p.period_month', (int) $v),
                // The statements a date window TOUCHES. A window is measured in days but a payout
                // is a month, so overlap is the only honest relation between them: `2026-06` and
                // `2026-07` are both "in" a window running from 25 June to 5 July. Compared as
                // year*100+month so a single integer orders and bounds the period.
                'period_from' => fn ($q, $v) => $q->whereRaw('p.period_year * 100 + p.period_month >= ?', [self::periodKey($v)]),
                'period_to' => fn ($q, $v) => $q->whereRaw('p.period_year * 100 + p.period_month <= ?', [self::periodKey($v)]),
                'status' => function ($q, $v): void {
                    if ($v === 'OPEN') {
                        $q->whereNull('p.finalized_at');
                    } elseif ($v === 'FINALIZED') {
                        $q->whereNotNull('p.finalized_at');
                    }
                },
                // Who got their money and who is still waiting. A statement paid in full from the
                // treasury has gone out too; one that owes nothing is waiting for nothing.
                'transfer' => function ($q, $v): void {
                    $sent = '(p.transferred_at is not null or ('.self::PAID_OUT_SQL.' > 0 and '.self::PAID_OUT_SQL.' >= p.total_minor))';
                    if ($v === 'DONE') {
                        $q->whereRaw($sent);
                    } elseif ($v === 'PENDING') {
                        $q->whereRaw("not {$sent} and p.total_minor > 0");
                    }
                },
            ],
            'sortable' => [
                'period' => DB::raw('p.period_year * 100 + p.period_month'),
                'period_year' => 'p.period_year',
                'period_month' => 'p.period_month',
                'total_minor' => 'p.total_minor',
                'teacher_name' => 't.full_name',
                'created_at' => 'p.created_at',
            ],
            'defaultSort' => '-period',
            'idColumn' => 'p.id',
        ]);

        return response()->json([
            'rows' => $result['rows'],
            'total' => $result['total'],
            'page' => $result['page'],
            'pageSize' => $result['pageSize'],
        ]);
    }

    // -------------------------------------------------------------------------
    // GET /api/me/payouts  — teacher: own payout statements
    // -------------------------------------------------------------------------

    public function mePayouts(Request $request): JsonResponse
    {
        Gate::authorize('payout.read_own');

        $teacherId = $this->ownTeacherId();
        if ($teacherId === null) {
            // No teacher record linked to this login → an empty (but well-formed) list.
            return response()->json(['rows' => [], 'total' => 0, 'page' => 1, 'pageSize' => 25]);
        }

        $query = DB::table('payouts as p')
            ->where('p.teacher_id', $teacherId)
            ->select([
                'p.id',
                'p.teacher_id',
                'p.period_year',
                'p.period_month',
                'p.total_minor',
                'p.currency',
                'p.finalized_at',
                'p.created_at',
                DB::raw("case when p.finalized_at is null then 'OPEN' else 'FINALIZED' end as status"),
            ]);

        $result = DataTable::paginate($query, $request, [
            'searchable' => [],
            'filters' => [
                'period_year' => fn ($q, $v) => $q->where('p.period_year', (int) $v),
                'period_month' => fn ($q, $v) => $q->where('p.period_month', (int) $v),
                // The months the teacher's own date window touches, as in index().
                'period_from' => fn ($q, $v) => $q->whereRaw('p.period_year * 100 + p.period_month >= ?', [self::periodKey($v)]),
                'period_to' => fn ($q, $v) => $q->whereRaw('p.period_year * 100 + p.period_month <= ?', [self::periodKey($v)]),
            ],
            'sortable' => [
                'period' => DB::raw('p.period_year * 100 + p.period_month'),
                'total_minor' => 'p.total_minor',
                'created_at' => 'p.created_at',
            ],
            'defaultSort' => '-period',
            'idColumn' => 'p.id',
        ]);

        return response()->json([
            'rows' => $result['rows'],
            'total' => $result['total'],
            'page' => $result['page'],
            'pageSize' => $result['pageSize'],
        ]);
    }

    // -------------------------------------------------------------------------
    // GET /api/payouts/{id}  — owner (any) or teacher (own only)
    // -------------------------------------------------------------------------

    public function show(string $id): JsonResponse
    {
        $ctx = app(AuthContext::class);
        $canReadAll = $ctx->can('payout.read');
        $canReadOwn = $ctx->can('payout.read_own');

        if (! $canReadAll && ! $canReadOwn) {
            abort(403);
        }

        $payout = DB::table('payouts as p')
            ->leftJoin('teachers as t', 't.id', '=', 'p.teacher_id')
            ->where('p.id', $id)
            ->select([
                'p.id',
                'p.academy_id',
                'p.teacher_id',
                'p.period_year',
                'p.period_month',
                'p.total_minor',
                'p.base_minor',
                'p.rewards_minor',
                'p.deductions_minor',
                'p.currency',
                'p.finalized_at',
                'p.notes',
                'p.created_at',
                DB::raw('t.full_name as teacher_name'),
                DB::raw("case when p.finalized_at is null then 'OPEN' else 'FINALIZED' end as status"),
            ])
            ->first();

        if ($payout === null) {
            abort(404, 'Payout not found.');
        }

        // Sessions subtotal = net − fixed salary − rewards + deductions (the per-session gross
        // before adjustments).
        $payout->sessions_minor = (int) $payout->total_minor
            - (int) $payout->base_minor
            - (int) $payout->rewards_minor
            + (int) $payout->deductions_minor;

        // How the teacher is paid NOW — lets the statement say "fixed salary" / "per student" and
        // offer to re-price an open month after the rates changed.
        $payout->pay_type = DB::table('teachers')->where('id', $payout->teacher_id)->value('pay_type');
        // Money already out through the treasury is what stops a correction on this statement.
        $payout->paid_out_minor = app(Payroll::class)->paidOutMinor((string) $payout->id);

        // Teacher self-scope (§3.6): without payout.read, you may only open your own statement.
        if (! $canReadAll) {
            $ownTeacherId = $this->ownTeacherId();
            if ($ownTeacherId === null || (string) $payout->teacher_id !== $ownTeacherId) {
                abort(403);
            }
        }

        $lineItems = DB::table('payout_line_items as li')
            ->leftJoin('sessions as se', 'se.id', '=', 'li.session_id')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('session_reports as sr', 'sr.session_id', '=', 'li.session_id')
            // A group-class line (docs/groups) belongs to a group lesson or a month's revenue share,
            // not to a session: it carries the group's name instead of a student's.
            ->leftJoin('class_group_lessons as cgl', 'cgl.id', '=', 'li.class_group_lesson_id')
            ->leftJoin('class_groups as cg', 'cg.id', '=', DB::raw('coalesce(cgl.group_id, li.class_group_id)'))
            ->where('li.payout_id', $id)
            ->orderBy('li.session_date')
            ->orderBy('li.created_at')
            ->select([
                'li.id',
                'li.session_id',
                'li.amount_minor',
                'li.currency',
                'li.session_date',
                'se.student_id',
                DB::raw('coalesce(se.duration_minutes, cgl.duration_minutes) as duration_minutes'),
                DB::raw('st.full_name as student_name'),
                'li.class_group_lesson_id',
                DB::raw('coalesce(cgl.group_id, li.class_group_id) as group_id'),
                DB::raw('cg.name as group_name'),
                'li.description',
                // A group lesson's sheet is its report; a revenue-share line has none to miss.
                DB::raw("case when li.session_id is null then 'FILLED' when sr.whatsapp_sent_at is not null then 'SENT' when sr.filled_at is not null then 'FILLED' else 'MISSING' end as report_status"),
            ])
            ->get();

        // `source` tells the statement WHO moved this money: a human typing on this page (MANUAL),
        // a quality report (QUALITY), or the unmarked-lesson sweep (AUTO_UNREPORTED). The teacher
        // reads this statement, so "the system docked you" must never look like "your manager did".
        // It also drives the row's actions — a derived row can't be deleted from here.
        $adjustments = DB::table('payout_adjustments')
            ->where('payout_id', $id)
            ->orderBy('created_at')
            ->select([
                'id',
                'type',
                'source',
                'amount_minor',
                'currency',
                'reason',
                'details',
                'session_id',
                'quality_report_id',
                'created_at',
            ])
            ->get();

        return response()->json([
            'payout' => $payout,
            'lineItems' => $lineItems,
            'adjustments' => $adjustments,
        ]);
    }

    // -------------------------------------------------------------------------
    // POST /api/payouts/{id}/adjustments  — add a reward or deduction
    // -------------------------------------------------------------------------

    public function addAdjustment(Request $request, string $id): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $validated = $request->validate([
            'type' => ['required', 'string', 'in:REWARD,DEDUCTION'],
            'amount_minor' => ['required', 'integer', 'min:1'],
            'reason' => ['required', 'string', 'max:200'],
            'details' => ['nullable', 'string', 'max:2000'],
        ]);

        $ctx = app(AuthContext::class);

        $payroll = app(Payroll::class);
        $adjustmentId = $payroll->correcting($id, fn () => $payroll->addAdjustment(
            $id,
            (string) $ctx->academyId,
            $validated['type'],
            (int) $validated['amount_minor'],
            $validated['reason'],
            $validated['details'] ?? null,
            (string) $ctx->userId,
            $ctx->role,
        ));

        return response()->json(['ok' => true, 'id' => $adjustmentId], 201);
    }

    // -------------------------------------------------------------------------
    // DELETE /api/payouts/{id}/adjustments/{adjustmentId}  — remove one
    // -------------------------------------------------------------------------

    public function removeAdjustment(string $id, string $adjustmentId): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $ctx = app(AuthContext::class);

        $payroll = app(Payroll::class);
        $payroll->correcting($id, fn () => $payroll->removeAdjustment(
            $adjustmentId,
            (string) $ctx->academyId,
            (string) $ctx->userId,
            $ctx->role,
        ));

        return response()->json(['ok' => true]);
    }

    // -------------------------------------------------------------------------
    // POST /api/payouts/{id}/reprice  — apply the teacher's current pay to an open month
    // -------------------------------------------------------------------------

    /**
     * Re-price an OPEN statement at the teacher's current rates / fixed salary. Lessons are
     * snapshotted when marked, so without this a rate set mid-month never reaches the lessons
     * already on the statement. Money, so `payout.adjust` — the same right as a manual bonus.
     */
    public function reprice(string $id): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $ctx = app(AuthContext::class);

        $payroll = app(Payroll::class);
        $delta = $payroll->correcting($id, fn () => $payroll->repricePayout(
            $id,
            (string) $ctx->academyId,
            (string) $ctx->userId,
            $ctx->role,
        ));

        return response()->json(['ok' => true, 'delta_minor' => $delta]);
    }

    /**
     * PATCH /api/payouts/{id}/transfer — tick or untick "transferred". Open or sealed: an academy pays
     * when it pays, and the tick moves no money. Ticking twice keeps the first date and amount.
     */
    public function markTransfer(Request $request, string $id): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $data = $request->validate(['transferred' => ['required', 'boolean']]);
        $ctx = app(AuthContext::class);
        $academyId = (string) $ctx->academyId;

        $statement = DB::table('payouts')->where('id', $id)->where('academy_id', $academyId);
        if ((clone $statement)->doesntExist()) {
            abort(404);
        }

        $changed = $data['transferred']
            ? (clone $statement)->whereNull('transferred_at')->update([
                'transferred_at' => Carbon::now()->format('Y-m-d H:i:sP'),
                'transferred_by' => $ctx->userId,
                'transferred_minor' => DB::raw('total_minor'),
            ])
            : (clone $statement)->whereNotNull('transferred_at')->update([
                'transferred_at' => null,
                'transferred_by' => null,
                'transferred_minor' => null,
            ]);

        $payout = $statement->first(['transferred_at', 'transferred_minor', 'total_minor']);

        if ($changed > 0) {
            Audit::log(
                $data['transferred'] ? 'payout.transferred' : 'payout.transfer_undone',
                'payout',
                $id,
                $academyId,
                (string) $ctx->userId,
                $ctx->role,
                after: ['total_minor' => (int) $payout->total_minor],
            );
        }

        return response()->json([
            'transferred_at' => $payout->transferred_at,
            'transferred_minor' => $payout->transferred_minor !== null ? (int) $payout->transferred_minor : null,
        ]);
    }

    /** DELETE /api/payouts/{id} — delete a statement, open or sealed. */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $ctx = app(AuthContext::class);
        app(Payroll::class)->deleteStatement($id, (string) $ctx->academyId, (string) $ctx->userId, $ctx->role);

        return response()->json(['ok' => true]);
    }

    /**
     * GET /api/payouts/recalc-preview?teacher_id= — what the teacher's current pay would change on
     * each statement it can still reach: every open one, and last month's even once it is sealed.
     */
    public function recalcPreview(Request $request): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $teacherId = $request->validate(['teacher_id' => ['required', 'uuid']])['teacher_id'];
        $teacher = DB::table('teachers')->where('id', $teacherId)->first();
        if ($teacher === null) {
            abort(404, 'Teacher not found.');
        }

        $timezone = (string) (DB::table('academies')->where('id', $teacher->academy_id)->value('timezone') ?: 'UTC');
        $last = Carbon::now($timezone)->startOfMonth()->subMonthNoOverflow();
        $payroll = app(Payroll::class);

        $statements = DB::table('payouts')
            ->where('teacher_id', $teacherId)
            ->where(fn ($q) => $q->whereNull('finalized_at')->orWhere(fn ($q) => $q
                ->where('period_year', $last->year)->where('period_month', $last->month)))
            ->orderByDesc('period_year')->orderByDesc('period_month')
            ->get()
            ->map(function (object $payout) use ($payroll, $teacher): array {
                // A statement in a currency the teacher has since left cannot be re-priced.
                $comparable = $payout->currency === $teacher->currency;
                $quote = $comparable ? $payroll->repriceQuote($payout, $teacher) : null;

                return [
                    'id' => (string) $payout->id,
                    'period_year' => (int) $payout->period_year,
                    'period_month' => (int) $payout->period_month,
                    'finalized' => $payout->finalized_at !== null,
                    // Paid from the treasury: its difference goes on an open statement instead.
                    'carries' => $payroll->carriesCorrections((string) $payout->id),
                    'currency' => (string) $payout->currency,
                    'total_minor' => (int) $payout->total_minor,
                    'delta_minor' => $quote['delta_minor'] ?? 0,
                    'lines_changed' => $quote['lines_changed'] ?? 0,
                    'carried_minor' => $quote['carried_minor'] ?? 0,
                    'currency_changed' => ! $comparable,
                ];
            });

        return response()->json(['statements' => $statements]);
    }

    /** POST /api/payouts/{id}/carry-reprice — carry a sealed statement's difference onto the open one. */
    public function carryReprice(string $id): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $ctx = app(AuthContext::class);

        $delta = app(Payroll::class)->carryReprice($id, (string) $ctx->academyId, (string) $ctx->userId, $ctx->role);

        return response()->json(['ok' => true, 'delta_minor' => $delta]);
    }

    // -------------------------------------------------------------------------
    // POST /api/payouts/finalize  — finalize a whole period
    // -------------------------------------------------------------------------

    public function finalize(Request $request): JsonResponse
    {
        Gate::authorize('payout.finalize');

        $validated = $request->validate([
            'year' => ['required', 'integer'],
            'month' => ['required', 'integer', 'min:1', 'max:12'],
        ]);

        $ctx = app(AuthContext::class);

        $finalized = app(Payroll::class)->finalizePeriodPayouts(
            (string) $ctx->academyId,
            (int) $validated['year'],
            (int) $validated['month'],
            (string) $ctx->userId,
            $ctx->role,
        );

        return response()->json(['finalized' => $finalized]);
    }

    // -------------------------------------------------------------------------
    // GET /api/reports/profit-summary  — owner: per-currency revenue − payouts
    // -------------------------------------------------------------------------

    /**
     * Per-period, per-currency profit = revenue − payouts (decision §6). Revenue is the sum of
     * amounts actually paid (amount_paid_minor) on Sprint-7 invoices that are
     * CLOSED/PAID/PARTIALLY_PAID for the period — money received, not money owed; payouts is the sum of
     * payout totals for the period. Grouped by currency, NEVER summed across currencies (R-INV-7
     * analogue, AC-8.9). RLS scopes both reads to the current academy.
     */
    public function profitSummary(Request $request): JsonResponse
    {
        Gate::authorize('payout.read');

        $validated = $request->validate([
            'year' => ['required', 'integer'],
            'month' => ['required', 'integer', 'min:1', 'max:12'],
        ]);

        $year = (int) $validated['year'];
        $month = (int) $validated['month'];

        $revenue = DB::table('invoices')
            ->where('period_year', $year)
            ->where('period_month', $month)
            // A centre's bills stay OPEN (Invoicing::closePeriodInvoices): what they hold is still received.
            ->whereIn('status', CentreBooks::enabledFor((string) app(AuthContext::class)->academyId)
                ? ['OPEN', 'CLOSED', 'PAID', 'PARTIALLY_PAID']
                : ['CLOSED', 'PAID', 'PARTIALLY_PAID'])
            ->groupBy('currency')
            ->select('currency', DB::raw('sum(amount_paid_minor) as revenue_minor'))
            ->get();

        $payouts = DB::table('payouts')
            ->where('period_year', $year)
            ->where('period_month', $month)
            ->groupBy('currency')
            ->select('currency', DB::raw('sum(total_minor) as payouts_minor'))
            ->get();

        $byCurrency = [];
        foreach ($revenue as $r) {
            $byCurrency[$r->currency] = [
                'currency' => $r->currency,
                'revenue_minor' => (int) $r->revenue_minor,
                'payouts_minor' => 0,
            ];
        }
        foreach ($payouts as $p) {
            if (! isset($byCurrency[$p->currency])) {
                $byCurrency[$p->currency] = [
                    'currency' => $p->currency,
                    'revenue_minor' => 0,
                    'payouts_minor' => 0,
                ];
            }
            $byCurrency[$p->currency]['payouts_minor'] = (int) $p->payouts_minor;
        }

        $rows = array_values(array_map(static function (array $row): array {
            $row['profit_minor'] = $row['revenue_minor'] - $row['payouts_minor'];

            return $row;
        }, $byCurrency));

        return response()->json([
            'year' => $year,
            'month' => $month,
            'rows' => $rows,
        ]);
    }

    // -------------------------------------------------------------------------
    // GET /api/payouts/range/lessons  — the lessons behind one teacher's range figure
    // -------------------------------------------------------------------------

    /**
     * Every paid lesson of ONE teacher inside the window — the list behind the "lessons" figure
     * {@see range()} shows for them, sliced on the same `session_date` so the two always agree.
     *
     * Owners asked "where do I see this month's lessons?" while looking at that very number: the
     * by-teacher summary was a dead end, and the lessons only lived inside each monthly statement
     * further down the page. Owner-only (`payout.read`), like the range itself.
     */
    public function rangeLessons(Request $request): JsonResponse
    {
        Gate::authorize('payout.read');

        $validated = $request->validate([
            'teacher_id' => ['required', 'uuid'],
            'from' => ['required', 'date'],
            'to' => ['required', 'date', 'after_or_equal:from'],
            'currency' => ['sometimes', 'nullable', 'string', 'size:3'],
        ]);

        $lessons = DB::table('payout_line_items as li')
            ->join('payouts as p', 'p.id', '=', 'li.payout_id')
            ->leftJoin('sessions as se', 'se.id', '=', 'li.session_id')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('class_group_lessons as cgl', 'cgl.id', '=', 'li.class_group_lesson_id')
            ->leftJoin('class_groups as cg', 'cg.id', '=', DB::raw('coalesce(cgl.group_id, li.class_group_id)'))
            ->where('p.teacher_id', $validated['teacher_id'])
            ->whereBetween('li.session_date', [(string) $validated['from'], (string) $validated['to']])
            ->when($validated['currency'] ?? null, fn ($q, $currency) => $q->where('li.currency', $currency))
            ->orderBy('li.session_date')
            ->orderBy('se.scheduled_at_utc')
            ->select([
                'li.id',
                'li.payout_id',
                'li.session_id',
                'li.amount_minor',
                'li.currency',
                'li.session_date',
                'se.student_id',
                DB::raw('coalesce(se.duration_minutes, cgl.duration_minutes) as duration_minutes'),
                DB::raw('coalesce(se.scheduled_at_utc, cgl.scheduled_at_utc) as scheduled_at_utc'),
                DB::raw('st.full_name as student_name'),
                DB::raw('cg.name as group_name'),
                // The block a lesson reads under where a salary is read group by group (`payroll_by_group`).
                DB::raw('cg.id as group_id'),
                'li.description',
                DB::raw('(p.finalized_at is not null) as finalized'),
                DB::raw('(p.finalized_at is not null and exists (select 1 from expenses e where e.payout_id = p.id and e.voided_at is null)) as carries'),
                'se.status',
                'se.bill_override',
                'se.teacher_override',
            ])
            ->get()
            ->map(static function (object $row): object {
                $row->amount_minor = (int) $row->amount_minor;
                $row->duration_minutes = $row->duration_minutes !== null ? (int) $row->duration_minutes : null;
                $row->finalized = (bool) $row->finalized;
                $row->carries = (bool) $row->carries;
                // Taken off a sealed statement: the paid line stays, its difference went on an open one.
                $row->removed = $row->session_id !== null && ! PayrollLessonCorrection::paysTeacher($row);
                unset($row->status, $row->bill_override, $row->teacher_override);

                return $row;
            });

        return response()->json([
            'lessons' => $lessons,
            'not_on_salary' => $this->lessonsNotOnSalary($validated['teacher_id'], $validated['from'], $validated['to'], $validated['currency'] ?? null),
        ]);
    }

    /**
     * The teacher's past lessons in the window that pay nothing (unmarked, cancelled, free). A
     * "missing" lesson is usually one of these rather than one that never existed. A lesson would be
     * paid in the teacher's current currency, so another currency's row lists none.
     *
     * @return list<object>
     */
    private function lessonsNotOnSalary(string $teacherId, string $from, string $to, ?string $currency): array
    {
        $teacher = DB::table('teachers as t')
            ->join('academies as a', 'a.id', '=', 't.academy_id')
            ->where('t.id', $teacherId)
            ->first(['t.currency', 'a.timezone']);

        if ($teacher === null || ($currency !== null && $currency !== $teacher->currency)) {
            return [];
        }

        $timezone = (string) ($teacher->timezone ?: 'UTC');

        return DB::table('sessions as se')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->where('se.teacher_id', $teacherId)
            ->where('se.paid_to_teacher', false)
            ->whereNull('se.hidden_at')
            ->whereNotIn('se.status', ['RESCHEDULED', 'ATTENDED'])
            ->where('se.scheduled_at_utc', '<', now()->toIso8601String())
            ->whereRaw('(se.scheduled_at_utc at time zone ?)::date between ?::date and ?::date', [$timezone, $from, $to])
            ->orderBy('se.scheduled_at_utc')
            ->limit(200)
            ->select(['se.id', 'se.status', 'se.duration_minutes', DB::raw('st.full_name as student_name')])
            ->selectRaw("to_char(se.scheduled_at_utc at time zone ?, 'YYYY-MM-DD') as session_date", [$timezone])
            ->selectRaw("to_char(se.scheduled_at_utc at time zone ?, 'HH24:MI') as local_time", [$timezone])
            ->get()
            ->map(static function (object $row): object {
                $row->duration_minutes = (int) $row->duration_minutes;

                return $row;
            })
            ->all();
    }

    // -------------------------------------------------------------------------
    // GET /api/payouts/range  — what each teacher earned between two dates
    // -------------------------------------------------------------------------

    /**
     * Salaries for an arbitrary window, rather than for a calendar month.
     *
     * Payouts are month-bucketed by construction (one statement per teacher per month), so this
     * does NOT read `payouts.total_minor` — that figure belongs to a month and cannot answer
     * "the 10th to the 24th". It re-adds the parts instead:
     *
     *   • Lessons are sliced EXACTLY, on `payout_line_items.session_date` — the academy-local date
     *     the payroll engine already snapshotted onto every line, so a window never disagrees with
     *     the statement a line came from.
     *
     *   • A fixed monthly salary (`payouts.base_minor`) belongs to a whole month, so it is anchored
     *     on that month's FIRST day: "this month" shows this month's salaries in full, and a window
     *     never shows a fraction of one. Pro-rating by days would invent a number nobody agreed to.
     *
     *   • Adjustments have no lesson to sit on, so they are anchored on the date they REFER to:
     *     the lesson's own date for the unmarked-lesson sweep (which is about one specific
     *     session), and otherwise the date the reward or deduction was recorded, held inside the
     *     month of the statement it sits on (a November bonus typed in December is November's). A window
     *     therefore reports "adjustments recorded in this window", which is a fact you can point
     *     at — as opposed to pro-rating a month's adjustments across days, which would invent
     *     money that was never agreed.
     *
     * Amounts are never summed across currencies (§3.6); every figure is grouped per currency, and
     * a teacher paid in two currencies appears once per currency.
     *
     * Owner-only (`payout.read`). A teacher's own view stays the monthly statement list, because
     * what they are owed is settled per statement, not per arbitrary window.
     */
    public function range(Request $request): JsonResponse
    {
        Gate::authorize('payout.read');

        $validated = $request->validate([
            'from' => ['required', 'date'],
            'to' => ['required', 'date', 'after_or_equal:from'],
        ]);

        $from = (string) $validated['from'];
        $to = (string) $validated['to'];

        // Lessons: one row per (teacher, currency). `duration_minutes` comes off the session so the
        // window can report hours taught, which is the figure an owner checks a salary against.
        $lessons = DB::table('payout_line_items as li')
            ->join('payouts as p', 'p.id', '=', 'li.payout_id')
            ->leftJoin('teachers as t', 't.id', '=', 'p.teacher_id')
            ->leftJoin('sessions as se', 'se.id', '=', 'li.session_id')
            ->leftJoin('class_group_lessons as cgl', 'cgl.id', '=', 'li.class_group_lesson_id')
            ->whereBetween('li.session_date', [$from, $to])
            ->groupBy('p.teacher_id', 't.full_name', 'li.currency')
            ->select([
                'p.teacher_id',
                'li.currency',
                DB::raw('t.full_name as teacher_name'),
                // Lessons taught: a session or a group lesson — a month's revenue-share line is neither.
                DB::raw('count(coalesce(li.session_id, li.class_group_lesson_id)) as sessions'),
                DB::raw('coalesce(sum(coalesce(se.duration_minutes, cgl.duration_minutes)), 0) as minutes'),
                DB::raw('coalesce(sum(li.amount_minor), 0) as lessons_minor'),
                DB::raw('bool_or(p.finalized_at is null) as has_open'),
            ])
            ->get();

        // Adjustments, anchored as described above. The academy timezone converts the sweep's
        // session instant to the same local date the line items were stamped with.
        $adjustments = DB::table('payout_adjustments as adj')
            ->join('payouts as p', 'p.id', '=', 'adj.payout_id')
            ->join('academies as a', 'a.id', '=', 'adj.academy_id')
            ->leftJoin('sessions as se', 'se.id', '=', 'adj.session_id')
            ->whereRaw(
                // A hand-typed reward or deduction belongs to the month of the statement it was
                // put on: November's bonuses typed on 3 December are November's (أنا مسلم, support
                // #12/#13). So its recorded date is held inside that month.
                'coalesce(
                    (se.scheduled_at_utc at time zone a.timezone)::date,
                    least(
                        greatest((adj.created_at at time zone a.timezone)::date, make_date(p.period_year, p.period_month, 1)),
                        (make_date(p.period_year, p.period_month, 1) + interval \'1 month - 1 day\')::date
                    )
                ) between ?::date and ?::date',
                [$from, $to],
            )
            ->groupBy('p.teacher_id', 'adj.currency', 'adj.type')
            ->select([
                'p.teacher_id',
                'adj.currency',
                'adj.type',
                DB::raw('coalesce(sum(adj.amount_minor), 0) as amount_minor'),
            ])
            ->get();

        // Fixed salaries, anchored on the first day of the month they are for.
        $salaries = DB::table('payouts as p')
            ->leftJoin('teachers as t', 't.id', '=', 'p.teacher_id')
            ->where('p.base_minor', '>', 0)
            ->whereRaw('make_date(p.period_year, p.period_month, 1) between ?::date and ?::date', [$from, $to])
            ->groupBy('p.teacher_id', 't.full_name', 'p.currency')
            ->select([
                'p.teacher_id',
                'p.currency',
                DB::raw('t.full_name as teacher_name'),
                DB::raw('sum(p.base_minor) as base_minor'),
                DB::raw('bool_or(p.finalized_at is null) as has_open'),
            ])
            ->get();

        /** @var array<string, array<string,mixed>> $rows keyed by "teacherId|CUR" */
        $rows = [];

        $key = static fn (?string $teacherId, string $currency): string => ($teacherId ?? '—').'|'.$currency;

        $blank = static fn (string $teacherId, ?string $name, string $currency): array => [
            'teacher_id' => $teacherId,
            'teacher_name' => $name,
            'currency' => $currency,
            'sessions' => 0,
            'minutes' => 0,
            'base_minor' => 0,
            'lessons_minor' => 0,
            'rewards_minor' => 0,
            'deductions_minor' => 0,
            'has_open' => false,
            'statements' => [],
        ];

        foreach ($lessons as $row) {
            $rows[$key($row->teacher_id, (string) $row->currency)] = [
                ...$blank((string) $row->teacher_id, $row->teacher_name !== null ? (string) $row->teacher_name : null, (string) $row->currency),
                'sessions' => (int) $row->sessions,
                'minutes' => (int) $row->minutes,
                'lessons_minor' => (int) $row->lessons_minor,
                'has_open' => (bool) $row->has_open,
            ];
        }

        foreach ($salaries as $row) {
            $k = $key($row->teacher_id, (string) $row->currency);
            // A salaried teacher is on the list whether or not they taught in the window.
            $rows[$k] ??= $blank((string) $row->teacher_id, $row->teacher_name !== null ? (string) $row->teacher_name : null, (string) $row->currency);
            $rows[$k]['base_minor'] += (int) $row->base_minor;
            $rows[$k]['has_open'] = $rows[$k]['has_open'] || (bool) $row->has_open;
        }

        foreach ($adjustments as $row) {
            $k = $key($row->teacher_id, (string) $row->currency);

            // A teacher can have an adjustment in the window with no lessons in it (a deduction
            // recorded after their last class, say) — they still belong on the list.
            $rows[$k] ??= $blank(
                (string) $row->teacher_id,
                (string) DB::table('teachers')->where('id', $row->teacher_id)->value('full_name'),
                (string) $row->currency,
            );

            $field = $row->type === 'REWARD' ? 'rewards_minor' : 'deductions_minor';
            $rows[$k][$field] += (int) $row->amount_minor;
        }

        $rows = array_map(static function (array $row): array {
            $row['net_minor'] = $row['base_minor'] + $row['lessons_minor'] + $row['rewards_minor'] - $row['deductions_minor'];

            return $row;
        }, $rows);

        $currencies = [];
        foreach ($rows as $row) {
            $cur = $row['currency'];
            $currencies[$cur] ??= [
                'currency' => $cur,
                'teachers' => 0,
                'sessions' => 0,
                'minutes' => 0,
                'base_minor' => 0,
                'lessons_minor' => 0,
                'rewards_minor' => 0,
                'deductions_minor' => 0,
                'net_minor' => 0,
            ];
            $currencies[$cur]['teachers']++;
            foreach (['sessions', 'minutes', 'base_minor', 'lessons_minor', 'rewards_minor', 'deductions_minor', 'net_minor'] as $field) {
                $currencies[$cur][$field] += $row[$field];
            }
        }

        // The monthly statements the window touches, on each teacher's own row. The page used to list
        // the teachers twice — once for the window's figures, once more for the statements to open and
        // tick as transferred — and owners could not tell the two lists apart (Ahmed 2026-11-22). A
        // statement is a month, so "touches" means overlap, the same rule as `period_from/to` on index.
        // Attached after the totals: a teacher whose only link to the window is a statement from a
        // month it cuts into still gets a row to reach it, but adds nothing to what the window costs.
        $statements = DB::table('payouts as p')
            ->leftJoin('teachers as t', 't.id', '=', 'p.teacher_id')
            ->leftJoin('users as tu', 'tu.id', '=', 'p.transferred_by')
            ->whereRaw('p.period_year * 100 + p.period_month between ? and ?', [self::periodKey($from), self::periodKey($to)])
            ->orderBy('p.period_year')
            ->orderBy('p.period_month')
            ->select([
                'p.id',
                'p.teacher_id',
                'p.period_year',
                'p.period_month',
                'p.total_minor',
                'p.currency',
                'p.finalized_at',
                'p.created_at',
                'p.transferred_at',
                'p.transferred_minor',
                DB::raw('tu.full_name as transferred_by_name'),
                DB::raw(self::PAID_OUT_SQL.' as paid_out_minor'),
                DB::raw('t.full_name as teacher_name'),
            ])
            ->get();

        foreach ($statements as $row) {
            $k = $key((string) $row->teacher_id, (string) $row->currency);
            if (! isset($rows[$k])) {
                // Nothing in the window, nothing owed and nothing left to do: not worth a line. An
                // OPEN statement at 0 still gets one — it can take a reward or a correction, and
                // this table is now the only door to it.
                if ((int) $row->total_minor === 0 && $row->finalized_at !== null) {
                    continue;
                }
                $rows[$k] = [
                    ...$blank((string) $row->teacher_id, $row->teacher_name !== null ? (string) $row->teacher_name : null, (string) $row->currency),
                    'net_minor' => 0,
                ];
            }

            $rows[$k]['statements'][] = [
                'id' => (string) $row->id,
                'teacher_id' => (string) $row->teacher_id,
                'teacher_name' => $row->teacher_name !== null ? (string) $row->teacher_name : null,
                'period_year' => (int) $row->period_year,
                'period_month' => (int) $row->period_month,
                'status' => $row->finalized_at === null ? 'OPEN' : 'FINALIZED',
                'total_minor' => (int) $row->total_minor,
                'currency' => (string) $row->currency,
                'finalized_at' => $row->finalized_at,
                'created_at' => $row->created_at,
                'transferred_at' => $row->transferred_at,
                'transferred_minor' => $row->transferred_minor !== null ? (int) $row->transferred_minor : null,
                'transferred_by_name' => $row->transferred_by_name,
                'paid_out_minor' => (int) $row->paid_out_minor,
            ];
            // `has_open` keeps its meaning — the statements behind the FIGURES — so a month the window
            // only touches does not flag fixed figures as movable. Each statement carries its own status.
        }

        $teachers = array_values($rows);

        // Where each one is paid, to copy beside the amount (Ahmed 2026-11-30: "رقم التحويل … تاخده نسخ").
        $destinations = DB::table('teachers')
            ->whereIn('id', array_values(array_unique(array_column($teachers, 'teacher_id'))))
            ->get(['id', 'payout_method', 'payout_handle'])
            ->keyBy(fn ($t) => (string) $t->id);
        foreach ($teachers as $i => $row) {
            $destination = $destinations[$row['teacher_id']] ?? null;
            $teachers[$i]['payout_method'] = $destination?->payout_method;
            $teachers[$i]['payout_handle'] = $destination?->payout_handle;
        }

        // Biggest salary first — the list is read to check the payroll bill, not alphabetically.
        usort($teachers, static fn (array $a, array $b): int => $b['net_minor'] <=> $a['net_minor']);

        return response()->json([
            'from' => $from,
            'to' => $to,
            'currencies' => array_values($currencies),
            'teachers' => $teachers,
        ]);
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    /**
     * A `YYYY-MM` or `YYYY-MM-DD` string as the sortable integer `year * 100 + month`, the same
     * key the period sort uses. Anything unparseable collapses to 0 / 999912 at the callers'
     * comparison, which is why the bounds are applied as separate filters rather than a range.
     */
    private static function periodKey(string $value): int
    {
        [$year, $month] = array_pad(array_map('intval', explode('-', $value)), 2, 0);

        return $year * 100 + max(1, min(12, $month));
    }

    /** The teacher row id linked to the current login, or null if none (§3.6). */
    private function ownTeacherId(): ?string
    {
        $ctx = app(AuthContext::class);

        $id = DB::table('teachers')
            ->where('user_id', $ctx->userId)
            ->whereNull('deleted_at')
            ->value('id');

        return $id !== null ? (string) $id : null;
    }
}
