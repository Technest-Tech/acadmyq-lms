<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\BillPayments;
use App\Services\Invoicing;
use App\Services\Ledger;
use App\Services\Whatsapp\HandMadeBillMessage;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\BrandShareImage;
use App\Support\CentreBooks;
use App\Support\DataTable;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/**
 * Sprint 7 invoice surface. Covers listing, detail, period-close, mark-paid, send-link, and
 * the no-auth public token endpoint. All internal endpoints run through auth:sanctum +
 * tenant.context; RLS is the backstop for every DB::table() call. The public endpoint
 * (publicShow) deliberately sits outside those middleware groups in the router.
 */
final class InvoiceController extends Controller
{
    /** A hand-made bill still unpaid this long after it was raised is flagged for follow-up. */
    public const FOLLOW_UP_HOURS = 24;

    /**
     * The bill needs chasing: a hand-made one (quick, itemized or advance — `hand_made`) still owing
     * money the day after its pay-by date (`due_on`) — or, without one, {@see FOLLOW_UP_HOURS} after
     * it was raised. A package's own bill is MANUAL too, but the due-packages page and its badge
     * already chase those, so they are left out here rather than counted twice (a hand-made bill a
     * first package was opened on included). Its two bindings are {@see followUpBindings()}: the
     * academy's today, then the raised-before cutoff.
     */
    // A monthly bill raised in advance (App\Services\PrepaidMonthly) is the one automatic bill with a
    // pay-by date, so it is the only automatic bill that joins the follow-up list.
    private const FOLLOW_UP_SQL = <<<'SQL'
        (((inv.kind = 'MANUAL' and inv.hand_made) or (inv.kind = 'AUTO' and inv.due_on is not null))
         and inv.status in ('OPEN', 'CLOSED', 'PARTIALLY_PAID')
         and inv.total_minor > inv.amount_paid_minor
         and (case when inv.due_on is not null then inv.due_on < cast(? as date)
                   else inv.created_at < cast(? as timestamptz) end)
         and not exists (select 1 from lesson_packages lp where lp.invoice_id = inv.id)
         and not exists (select 1 from lesson_packages lp where lp.overdraft_invoice_id = inv.id)
         and not exists (select 1 from centre_subscriptions cs where cs.invoice_id = inv.id))
        SQL;

    /**
     * The late bills of either list: a hand-made one past its date ({@see FOLLOW_UP_SQL}), or a
     * lesson bill still owed after its month ended. The automatic list used to open on the current
     * month, so last month's unpaid bills were not on the screen at all. Its bindings are
     * {@see lateBindings()}.
     */
    private const LATE_SQL = '(inv.status <> \'VOID\' and inv.total_minor > inv.amount_paid_minor and ('.self::FOLLOW_UP_SQL
        .' or (not inv.hand_made and inv.period_year * 12 + inv.period_month < ?)))';

    /**
     * Which list a bill belongs on (`source`, list + summary). `hand` = Custom bills: only what the
     * desk typed ({@see Invoicing::createManualInvoice()}, advance), never a package's, a centre
     * subscription's or a re-issued lesson bill, though all of those are MANUAL as well (Ahmed,
     * 2026-11-22). `lessons` = the automatic bills plus the lesson bills that changed kind on the
     * way (re-issued without package lessons, moved with a child) — package and subscription bills
     * have their own due pages, so they are on neither list.
     */
    private const SOURCE_SQL = [
        'hand' => '(inv.hand_made)',
        'lessons' => <<<'SQL'
            (inv.kind = 'AUTO'
             or (inv.kind = 'MANUAL' and not inv.hand_made
                 and not exists (select 1 from lesson_packages lp where lp.invoice_id = inv.id or lp.overdraft_invoice_id = inv.id)
                 and not exists (select 1 from centre_subscriptions cs where cs.invoice_id = inv.id)))
            SQL,
    ];

    /**
     * An automatic bill with nothing on it: its lessons moved to a package, or were taken back. It is
     * kept, because the next lesson of that month lands on it, but it is nobody's bill until then, so
     * the list and its totals leave it out (Ahmed, 2026-12-17). A bill with a free lesson on it reads
     * zero too and stays: it has a line.
     */
    private const EMPTY_AUTO_SQL = <<<'SQL'
        (inv.kind = 'AUTO' and inv.status <> 'VOID' and inv.total_minor = 0 and inv.amount_paid_minor = 0
         and not exists (select 1 from invoice_line_items el where el.invoice_id = inv.id))
        SQL;

    /**
     * A bill tied to nobody on file: a hand-made one under a typed name, with no student, family,
     * package or subscription on it. Often a payment link sent to someone who has not enrolled yet,
     * sometimes a real family the desk typed as its children's names, and the name cannot tell
     * them apart. So the summary counts it apart: "owed by students" is the bills of
     * students on file, and these are printed beside it with their own amount, never dropped (Ahmed,
     * 2026-12-24).
     */
    private const UNREGISTERED_SQL = <<<'SQL'
        (inv.student_id is null and inv.guardian_id is null
         and not exists (select 1 from invoice_line_items ul where ul.invoice_id = inv.id and ul.student_id is not null)
         and not exists (select 1 from lesson_packages lp where lp.invoice_id = inv.id or lp.overdraft_invoice_id = inv.id)
         and not exists (select 1 from centre_subscriptions cs where cs.invoice_id = inv.id))
        SQL;

    /**
     * The bill can be deleted outright: one an operator typed by hand (a custom bill — free-form
     * lines only, no lesson, group month or package / centre block behind it, those are taken back
     * from where they were raised) on which no money has landed — nothing paid, no receipt or credit
     * applied, no charge let go. Past that point a bill is history: the receipt is voided first.
     */
    private const DELETABLE_SQL = <<<'SQL'
        (inv.kind = 'MANUAL'
         and inv.amount_paid_minor = 0
         and inv.paid_at is null
         and not exists (select 1 from receipt_allocations ra where ra.invoice_id = inv.id)
         and not exists (select 1 from invoice_line_items dl where dl.invoice_id = inv.id
               and (dl.session_id is not null or dl.class_group_id is not null or dl.class_group_lesson_id is not null
                    or dl.group_cycle is not null or dl.cancelled_at is not null))
         and not exists (select 1 from lesson_packages lp where lp.invoice_id = inv.id or lp.overdraft_invoice_id = inv.id)
         and not exists (select 1 from centre_subscriptions cs where cs.invoice_id = inv.id))
        SQL;

    /**
     * The children a bill is for, as a JSON array of names: the students on its lines; failing
     * that (a family bill with no per-child line), the guardian's active children; failing that,
     * the student the bill is addressed to.
     */
    private const CHILDREN_SQL = <<<'SQL'
        coalesce(
          (select json_agg(distinct cs.full_name order by cs.full_name)
             from invoice_line_items li join students cs on cs.id = li.student_id
            where li.invoice_id = inv.id),
          (select json_agg(cs.full_name order by cs.full_name)
             from students cs where cs.guardian_id = inv.guardian_id and cs.deleted_at is null),
          case when s.id is not null then json_build_array(s.full_name) end,
          '[]'::json
        )
        SQL;

    /** A bill raised before this instant is past its grace — on the app clock, with its offset. */
    private static function followUpCutoff(): string
    {
        return now()->subHours(self::FOLLOW_UP_HOURS)->toIso8601String();
    }

    /**
     * {@see FOLLOW_UP_SQL}'s bindings: today on the academy's clock (a pay-by date is an academy
     * day — never the database's own zone), then the cutoff for bills without one.
     *
     * @return array{0:string,1:string}
     */
    private static function followUpBindings(?string $timezone = null): array
    {
        return [now($timezone ?? self::timezone())->toDateString(), self::followUpCutoff()];
    }

    /**
     * {@see LATE_SQL}'s bindings: the follow-up ones, then the academy's current month as one number.
     *
     * @return array{0:string,1:string,2:int}
     */
    private static function lateBindings(?string $timezone = null): array
    {
        $today = now($timezone ?? self::timezone());

        return [...self::followUpBindings($timezone), (int) $today->year * 12 + (int) $today->month];
    }

    /**
     * The late bills of both lists as one condition on `invoices as inv`, for a reader outside the
     * page (the payments desk's assistant): the same bills the page calls late, never a second rule.
     * A package's or a centre subscription's bill is not among them, as on the page.
     *
     * @return array{0: string, 1: list<int|string>}
     */
    public static function lateWhere(string $timezone): array
    {
        return ['('.self::LATE_SQL.' and ('.self::SOURCE_SQL['hand'].' or '.self::SOURCE_SQL['lessons'].'))', self::lateBindings($timezone)];
    }

    private static function timezone(): string
    {
        $academyId = app(AuthContext::class)->academyId;

        return $academyId !== null ? (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC') : 'UTC';
    }

    /** The moment a day (YYYY-MM-DD) begins on the academy's clock, `$plus` days on, with its offset. */
    private static function dayStart(string $day, int $plus = 0): string
    {
        [$y, $m, $d] = array_pad(array_map('intval', explode('-', $day)), 3, 0);
        abort_unless(preg_match('/^\d{4}-\d{2}-\d{2}$/', $day) === 1 && checkdate($m, $d, $y), 422, 'Give the day as YYYY-MM-DD.');

        return Carbon::parse($day, self::timezone())->addDays($plus)->startOfDay()->utc()->format('Y-m-d H:i:sP');
    }

    // -------------------------------------------------------------------------
    // GET /api/invoices
    // -------------------------------------------------------------------------

    /**
     * Paginated invoice list with optional filters (status, period, payer_type, follow_up).
     * Joins guardian/student full_name as payer_name so the frontend never has to
     * request two endpoints, plus the family it belongs to: `guardian_name` is the parent even
     * when the bill is addressed to one child (a package student, a per-student academy), and
     * `children` names the students it is for.
     */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('invoice.read');

        $query = DB::table('invoices as inv')
            ->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'inv.student_id')
            ->leftJoin('guardians as sg', 'sg.id', '=', 's.guardian_id')
            ->select([
                'inv.id',
                'inv.kind',
                'inv.hand_made',
                'inv.period_year',
                'inv.period_month',
                'inv.status',
                'inv.currency',
                'inv.subtotal_minor',
                'inv.total_minor',
                'inv.amount_paid_minor',
                DB::raw('coalesce(g.full_name, s.full_name, inv.payer_name) as payer_name'),
                DB::raw("case when inv.guardian_id is not null then 'GUARDIAN' else 'STUDENT' end as payer_type"),
                'inv.sent_at',
                'inv.closed_at',
                'inv.paid_at',
                'inv.public_token',
                'inv.created_at',
                'inv.due_on',
                DB::raw('coalesce(g.full_name, sg.full_name) as guardian_name'),
                DB::raw(self::CHILDREN_SQL.' as children'),
                DB::raw(self::DELETABLE_SQL.' as can_delete'),
                DB::raw($this->undoableSql().' as can_undo_payment'),
                // What a hand-made bill is for — its first line — and how many lines it has.
                DB::raw('(select li.description from invoice_line_items li where li.invoice_id = inv.id order by li.created_at, li.id limit 1) as description'),
                DB::raw('(select count(*) from invoice_line_items li where li.invoice_id = inv.id) as line_count'),
            ])
            ->selectRaw(self::FOLLOW_UP_SQL.' as needs_follow_up', self::followUpBindings());

        // A bill is most often looked up by a child's name ("Yusuf's bill"), which a column search
        // cannot reach when the bill is the family's — so this replaces DataTable's own search.
        $search = trim((string) $request->query('search', ''));
        if ($search !== '') {
            $like = '%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search).'%';
            $query->where(function ($q) use ($like): void {
                $q->where('g.full_name', 'ilike', $like)
                    ->orWhere('s.full_name', 'ilike', $like)
                    ->orWhere('sg.full_name', 'ilike', $like)
                    ->orWhere('inv.payer_name', 'ilike', $like)
                    ->orWhereExists(fn ($e) => $e->selectRaw('1')
                        ->from('invoice_line_items as sli')
                        ->join('students as ss', 'ss.id', '=', 'sli.student_id')
                        ->whereColumn('sli.invoice_id', 'inv.id')
                        ->where('ss.full_name', 'ilike', $like))
                    ->orWhereExists(fn ($e) => $e->selectRaw('1')
                        ->from('students as gs')
                        ->whereColumn('gs.guardian_id', 'inv.guardian_id')
                        ->whereNull('gs.deleted_at')
                        ->where('gs.full_name', 'ilike', $like));
            });
        }

        // A centre's list is money to collect or money collected. A voided bill, or one whose charges
        // were all let go, has neither: it is gone as far as the desk is concerned (lingo, 2026-11-03,
        // "deleted, but still in the bills"). The status filter can still bring the voided ones up.
        if (CentreBooks::enabledFor((string) app(AuthContext::class)->academyId)
            && data_get($request->query('filter'), 'status') !== 'VOID') {
            $query->where('inv.status', '<>', 'VOID')->whereRaw('(inv.total_minor > 0 or inv.amount_paid_minor > 0)');
        }

        $query->whereRaw('not '.self::EMPTY_AUTO_SQL);

        // The automatic list hides cancelled bills everywhere, not only for centres: they still print
        // their old amount and read as money owed (Ahmed, 2026-12-17). The status filter brings them up.
        if (data_get($request->query('filter'), 'source') === 'lessons'
            && data_get($request->query('filter'), 'status') !== 'VOID') {
            $query->where('inv.status', '<>', 'VOID');
        }

        $result = DataTable::paginate($query, $request, [
            'searchable' => [],
            'filters' => [
                'status' => fn ($q, $v) => $this->whereStatus($q, (string) $v),
                'kind' => fn ($q, $v) => $q->where('inv.kind', $v),
                'source' => function ($q, $v): void {
                    if (isset(self::SOURCE_SQL[(string) $v])) {
                        $q->whereRaw(self::SOURCE_SQL[(string) $v]);
                    }
                },
                'follow_up' => function ($q, $v): void {
                    if ((string) $v === '1') {
                        $q->whereRaw(self::FOLLOW_UP_SQL, self::followUpBindings());
                    }
                },
                'late' => function ($q, $v): void {
                    if ((string) $v === '1') {
                        $q->whereRaw(self::LATE_SQL, self::lateBindings());
                    }
                },
                // A hand-made bill by its pay-by date: still owing past it, owing with it ahead, or none set.
                'due' => function ($q, $v): void {
                    $today = self::followUpBindings()[0];
                    $owing = "inv.status in ('OPEN', 'CLOSED', 'PARTIALLY_PAID') and inv.total_minor > inv.amount_paid_minor";
                    match ((string) $v) {
                        'overdue' => $q->whereNotNull('inv.due_on')->where('inv.due_on', '<', $today)->whereRaw($owing),
                        'upcoming' => $q->whereNotNull('inv.due_on')->where('inv.due_on', '>=', $today)->whereRaw($owing),
                        'none' => $q->whereNull('inv.due_on'),
                        default => null,
                    };
                },
                'period_year' => fn ($q, $v) => $q->where('inv.period_year', (int) $v),
                'period_month' => fn ($q, $v) => $q->where('inv.period_month', (int) $v),
                // The days a bill was made on, or paid in full on: the academy's days, both ends included.
                'made_from' => fn ($q, $v) => $q->where('inv.created_at', '>=', self::dayStart((string) $v)),
                'made_to' => fn ($q, $v) => $q->where('inv.created_at', '<', self::dayStart((string) $v, 1)),
                'paid_from' => fn ($q, $v) => $q->where('inv.paid_at', '>=', self::dayStart((string) $v)),
                'paid_to' => fn ($q, $v) => $q->where('inv.paid_at', '<', self::dayStart((string) $v, 1)),
                'payer_type' => function ($q, $v): void {
                    if ($v === 'guardian') {
                        $q->whereNotNull('inv.guardian_id');
                    } elseif ($v === 'student') {
                        $q->whereNull('inv.guardian_id')->whereNotNull('inv.student_id');
                    }
                },
            ],
            'sortable' => [
                'payer_name' => DB::raw('coalesce(g.full_name, sg.full_name, s.full_name, inv.payer_name)'),
                'period' => DB::raw('inv.period_year * 100 + inv.period_month'),
                'period_year' => 'inv.period_year',
                'period_month' => 'inv.period_month',
                'total_minor' => 'inv.total_minor',
                'status' => 'inv.status',
                'created_at' => 'inv.created_at',
                'due_on' => DB::raw('inv.due_on'),
            ],
            'defaultSort' => '-period',
            'idColumn' => 'inv.id',
        ]);

        $messages = HandMadeBillMessage::forBills(
            (string) app(AuthContext::class)->academyId,
            $result['rows']->pluck('id')->map(fn ($id): string => (string) $id)->all(),
        );

        return response()->json([
            'rows' => $result['rows']->map(function ($r) use ($messages) {
                // What "Copy message" puts on the clipboard; null = the bill has only its link.
                $r->pay_message = $messages[(string) $r->id] ?? null;
                $r->children = json_decode((string) $r->children, true) ?: [];
                $r->needs_follow_up = (bool) $r->needs_follow_up;
                $r->can_delete = (bool) $r->can_delete;
                $r->can_undo_payment = (bool) $r->can_undo_payment;
                $r->line_count = (int) $r->line_count;

                return $r;
            }),
            'total' => $result['total'],
            'page' => $result['page'],
            'pageSize' => $result['pageSize'],
        ]);
    }

    // -------------------------------------------------------------------------
    // GET /api/invoices/follow-up
    // -------------------------------------------------------------------------

    /**
     * How many hand-made bills are still unpaid a day after they were raised — the sidebar's red
     * badge and the custom-bills tab's alert. Derived live, like the due-packages badge: it clears
     * when the money arrives, not when someone looks. The invoices page also asks for the late bills
     * of each of its lists (`late=1`): the number on a tab, the same as on its "late" card.
     */
    public function followUp(Request $request): JsonResponse
    {
        Gate::authorize('invoice.read');

        return response()->json([
            'count' => DB::table('invoices as inv')->whereRaw(self::FOLLOW_UP_SQL, self::followUpBindings())->count(),
            'grace_hours' => self::FOLLOW_UP_HOURS,
        ] + ($request->boolean('late') ? ['late' => array_map(
            static fn (string $source): int => DB::table('invoices as inv')->whereRaw($source)->whereRaw(self::LATE_SQL, self::lateBindings())->count(),
            self::SOURCE_SQL,
        )] : []));
    }

    // -------------------------------------------------------------------------
    // POST /api/invoices  — create a MANUAL itemized invoice (OPEN draft)
    // -------------------------------------------------------------------------

    /**
     * Create an operator-driven itemized invoice. Payer is a guardian OR a student; lines are
     * free-form (description + amount). Created as an OPEN MANUAL draft so it follows the same
     * close → send → mark-paid lifecycle as automatic invoices.
     */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('invoice.create');

        $validated = $request->validate([
            'payer_type' => ['required', 'string', 'in:guardian,student'],
            'payer_id' => ['required', 'string'],
            'period_year' => ['required', 'integer', 'min:2000', 'max:2100'],
            'period_month' => ['required', 'integer', 'min:1', 'max:12'],
            'currency' => ['nullable', 'string', 'size:3'],
            'line_items' => ['required', 'array', 'min:1'],
            'line_items.*.description' => ['required', 'string', 'max:500'],
            'line_items.*.amount_minor' => ['required', 'integer', 'min:0'],
            'line_items.*.student_id' => ['nullable', 'string'],
        ]);

        $ctx = app(AuthContext::class);
        $academyId = (string) $ctx->academyId;

        // Resolve payer + a sensible default currency. RLS already scopes these lookups to the
        // caller's academy, so a payer from another tenant simply isn't found.
        $guardianId = null;
        $studentId = null;
        $defaultCurrency = null;

        if ($validated['payer_type'] === 'guardian') {
            $guardian = DB::table('guardians')->where('id', $validated['payer_id'])->first();
            if ($guardian === null) {
                abort(422, 'Payer not found.');
            }
            $guardianId = (string) $guardian->id;
            $defaultCurrency = $guardian->currency ?? null;
        } else {
            $student = DB::table('students')->where('id', $validated['payer_id'])->first();
            if ($student === null) {
                abort(422, 'Payer not found.');
            }
            $studentId = (string) $student->id;
            $defaultCurrency = DB::table('subscriptions')
                ->where('student_id', $studentId)
                ->where('status', 'ACTIVE')
                ->whereNull('deleted_at')
                ->orderByDesc('start_date')
                ->value('currency');
        }

        if (empty($defaultCurrency)) {
            $defaultCurrency = DB::table('academies')->where('id', $academyId)->value('default_currency');
        }

        $currency = strtoupper((string) ($validated['currency'] ?? $defaultCurrency));

        $lines = array_map(fn (array $li): array => [
            'description' => (string) $li['description'],
            'amount_minor' => (int) $li['amount_minor'],
            'student_id' => $li['student_id'] ?? null,
        ], $validated['line_items']);

        $invoiceId = app(Invoicing::class)->createManualInvoice(
            $academyId,
            $guardianId,
            $studentId,
            (int) $validated['period_year'],
            (int) $validated['period_month'],
            $currency,
            $lines,
            (string) $ctx->userId,
            $ctx->role,
        );

        return response()->json(['id' => $invoiceId], 201);
    }

    // -------------------------------------------------------------------------
    // POST /api/invoices/quick  — one-line custom bill, straight to a pay link
    // -------------------------------------------------------------------------

    /**
     * The basic custom bill: a student picked from the list, a guardian (the bill is the family's —
     * every child under them) OR a name typed by hand, one amount, one currency, one description.
     * Billed to the current month (academy timezone) as an OPEN MANUAL invoice — already payable —
     * and answered with its public link on the academy's own address, so the operator can copy or
     * send it immediately.
     */
    public function storeQuick(Request $request): JsonResponse
    {
        Gate::authorize('invoice.create');

        $validated = $request->validate([
            'student_id' => ['nullable', 'uuid', 'required_without_all:guardian_id,payer_name'],
            'guardian_id' => ['nullable', 'uuid', 'required_without_all:student_id,payer_name'],
            'payer_name' => ['nullable', 'string', 'max:120', 'required_without_all:student_id,guardian_id'],
            'amount_minor' => ['required', 'integer', 'min:1'],
            'currency' => ['required', 'string', 'size:3'],
            'description' => ['required', 'string', 'max:500'],
            // The day the payer is asked to pay by (academy-local); chased the day after it.
            'due_on' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $ctx = app(AuthContext::class);
        $academyId = (string) $ctx->academyId;

        $studentId = null;
        $guardianId = null;
        $payerName = null;
        if (! empty($validated['student_id'])) {
            // RLS scopes the lookup, so another academy's student is simply not found.
            $found = DB::table('students')->where('id', $validated['student_id'])->value('id');
            if ($found === null) {
                abort(422, 'Student not found.');
            }
            $studentId = (string) $found;
        } elseif (! empty($validated['guardian_id'])) {
            $found = DB::table('guardians')->where('id', $validated['guardian_id'])->value('id');
            if ($found === null) {
                abort(422, 'Guardian not found.');
            }
            $guardianId = (string) $found;
        } else {
            $payerName = trim((string) $validated['payer_name']);
            if ($payerName === '') {
                abort(422, 'Enter the payer name.');
            }
        }

        $tz = (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC');
        $today = now($tz);

        $invoiceId = app(Invoicing::class)->createManualInvoice(
            $academyId,
            $guardianId,
            $studentId,
            (int) $today->year,
            (int) $today->month,
            strtoupper((string) $validated['currency']),
            [[
                'description' => trim((string) $validated['description']),
                'amount_minor' => (int) $validated['amount_minor'],
                'student_id' => $studentId,
            ]],
            (string) $ctx->userId,
            $ctx->role,
            $payerName,
            $validated['due_on'] ?? null,
        );

        $token = (string) DB::table('invoices')->where('id', $invoiceId)->value('public_token');

        return response()->json([
            'id' => $invoiceId,
            'url' => AcademyUrl::invoice($academyId, $token),
            'pay_message' => HandMadeBillMessage::forBills($academyId, [$invoiceId])[$invoiceId] ?? null,
        ], 201);
    }

    // -------------------------------------------------------------------------
    // PATCH /api/invoices/{id}/due-on  — set or clear a hand-made bill's pay-by date
    // -------------------------------------------------------------------------

    /**
     * Move (or clear) the day a hand-made bill is to be paid by. Only a MANUAL bill — an automatic
     * month is due when its month closes — and not a VOID one. It is not money, so it may change
     * on a closed or part-paid bill too; the follow-up alert re-reads it at once.
     */
    public function setDueOn(Request $request, string $id): JsonResponse
    {
        Gate::authorize('invoice.create');

        $validated = $request->validate([
            'due_on' => ['present', 'nullable', 'date_format:Y-m-d'],
        ]);

        $invoice = DB::table('invoices')->where('id', $id)->first(['id', 'academy_id', 'kind', 'status', 'due_on']);
        if ($invoice === null) {
            abort(404);
        }
        if ((string) $invoice->kind !== 'MANUAL' || (string) $invoice->status === 'VOID') {
            throw ValidationException::withMessages([
                'due_on' => ['Only a hand-made bill that is not void takes a pay-by date. / يمكن تحديد موعد الدفع للفواتير اليدوية غير الملغاة فقط.'],
            ]);
        }

        $dueOn = $validated['due_on'] ?? null;
        DB::table('invoices')->where('id', $id)->update(['due_on' => $dueOn, 'updated_at' => now()]);

        $ctx = app(AuthContext::class);
        Audit::log('invoice.due_on_changed', 'invoice', $id, (string) $invoice->academy_id, (string) $ctx->userId, $ctx->role,
            before: ['due_on' => $invoice->due_on], after: ['due_on' => $dueOn]);

        return response()->json(['ok' => true, 'due_on' => $dueOn]);
    }

    // -------------------------------------------------------------------------
    // GET /api/invoices/advance-quote  — preview an advance-payment bill
    // -------------------------------------------------------------------------

    /**
     * Read-only preview of an advance-payment invoice: the remaining still-billable sessions
     * for a student from the given start date through month end, priced by their subscription.
     */
    public function advanceQuote(Request $request): JsonResponse
    {
        Gate::authorize('invoice.create');

        $validated = $request->validate([
            'student_id' => ['required', 'string'],
            'start_date' => ['required', 'date'],
        ]);

        $student = DB::table('students')
            ->where('id', $validated['student_id'])
            ->first(['id', 'full_name']);

        if ($student === null) {
            abort(422, 'Student not found.');
        }

        $quote = app(Invoicing::class)->advanceQuote(
            (string) $student->id,
            (string) $validated['start_date'],
        );

        return response()->json([
            'student_name' => $student->full_name,
            ...$quote,
        ]);
    }

    // -------------------------------------------------------------------------
    // POST /api/invoices/advance  — create an advance-payment invoice
    // -------------------------------------------------------------------------

    /**
     * Create the advance-payment invoice from the authoritative server-side quote. Amounts are
     * recomputed here (never trusted from the client) and the covered sessions are pre-billed.
     */
    public function storeAdvance(Request $request): JsonResponse
    {
        Gate::authorize('invoice.create');

        $validated = $request->validate([
            'student_id' => ['required', 'string'],
            'start_date' => ['required', 'date'],
        ]);

        $student = DB::table('students')->where('id', $validated['student_id'])->first(['id']);
        if ($student === null) {
            abort(422, 'Student not found.');
        }

        $ctx = app(AuthContext::class);

        $result = app(Invoicing::class)->createAdvanceInvoice(
            (string) $student->id,
            (string) $validated['start_date'],
            (string) $ctx->userId,
            $ctx->role,
        );

        if ($result['invoice_id'] === null) {
            abort(422, 'No billable sessions remain in this period for the student.');
        }

        return response()->json(['id' => $result['invoice_id'], 'count' => $result['count']], 201);
    }

    /** A centre's bills all stay OPEN, so for them the status filter reads what is paid on the bill. */
    private function whereStatus($query, string $status): void
    {
        // Still owes money, whatever its status (the same bills `counts.owing` counts).
        if ($status === 'OWING') {
            $query->where('inv.status', '<>', 'VOID')->whereColumn('inv.total_minor', '>', 'inv.amount_paid_minor');

            return;
        }

        if (! CentreBooks::enabledFor((string) app(AuthContext::class)->academyId)) {
            $query->where('inv.status', $status);

            return;
        }

        if ($status === 'VOID') {
            $query->where('inv.status', 'VOID');

            return;
        }

        $query->where('inv.status', '<>', 'VOID');
        match ($status) {
            'PAID' => $query->whereRaw('inv.total_minor > 0 and inv.amount_paid_minor >= inv.total_minor'),
            'PARTIALLY_PAID' => $query->whereRaw('inv.amount_paid_minor > 0 and inv.amount_paid_minor < inv.total_minor'),
            'OPEN' => $query->where('inv.amount_paid_minor', 0),
            default => $query->whereRaw('false'),
        };
    }

    // -------------------------------------------------------------------------
    // GET /api/invoices/summary
    // -------------------------------------------------------------------------

    /**
     * Aggregate counters for the invoices dashboard cards. Counts are
     * currency-agnostic; monetary totals are grouped per currency so multi-currency
     * academies are never summed across incompatible units. Honours the same
     * period_year / period_month filters as the list. RLS scopes every row.
     */
    public function summary(Request $request): JsonResponse
    {
        Gate::authorize('invoice.read');

        $base = $this->summaryBills($request);
        $centre = CentreBooks::enabledFor((string) app(AuthContext::class)->academyId);
        $statusOf = $centre
            ? "case when total_minor > 0 and amount_paid_minor >= total_minor then 'PAID' when amount_paid_minor > 0 then 'PARTIALLY_PAID' else 'OPEN' end"
            : 'status';
        // The cards count the bills the automatic list shows, so not the cancelled ones (see index()).
        $statusRows = (clone $base)
            ->when($request->query('source') === 'lessons', fn ($q) => $q->where('status', '<>', 'VOID'))
            ->select(DB::raw("{$statusOf} as status"), DB::raw('count(*) as cnt'))
            ->groupBy(DB::raw($statusOf))
            ->get();

        $counts = ['all' => 0, 'OPEN' => 0, 'CLOSED' => 0, 'PAID' => 0, 'PARTIALLY_PAID' => 0];
        foreach ($statusRows as $row) {
            $counts[$row->status] = (int) $row->cnt;
            $counts['all'] += (int) $row->cnt;
        }
        // The bills that still owe money, whatever their status: the number that belongs beside
        // `due_minor`. `OPEN` alone is not it — a month's bill is CLOSED when its month is sealed and
        // still owed, and an accruing bill with nothing on it yet is OPEN and owes nothing.
        $counts['owing'] = (int) (clone $base)->where('status', '<>', 'VOID')
            ->whereColumn('total_minor', '>', 'amount_paid_minor')->count();
        // Of those, the ones under a typed name with nobody on file behind them.
        $counts['owing_unregistered'] = (int) (clone $base)->where('status', '<>', 'VOID')
            ->whereColumn('total_minor', '>', 'amount_paid_minor')->whereRaw(self::UNREGISTERED_SQL)->count();
        $counts['late'] = (int) (clone $base)->whereRaw(self::LATE_SQL, self::lateBindings())->count();

        $moneyRows = (clone $base)
            ->select([
                'currency',
                // A cancelled bill was never billed: it used to stay in the month's "billed" total.
                DB::raw("coalesce(sum(case when status <> 'VOID' then total_minor else 0 end), 0) as billed_minor"),
                DB::raw('coalesce(sum(amount_paid_minor), 0) as collected_minor'),
                DB::raw("coalesce(sum(case when status in ('CLOSED', 'PARTIALLY_PAID') then total_minor - amount_paid_minor else 0 end), 0) as outstanding_minor"),
                // Everything still owed: the unpaid balance of every non-VOID invoice, INCLUDING
                // OPEN ones (manual bills are created OPEN and paid directly, and accruing auto
                // invoices are real amounts owed). Wider than outstanding_minor, which is closed-only.
                DB::raw("coalesce(sum(case when status <> 'VOID' then total_minor - amount_paid_minor else 0 end), 0) as due_minor"),
                // The part of due_minor no student owes ({@see UNREGISTERED_SQL}).
                DB::raw("coalesce(sum(case when status <> 'VOID' and ".self::UNREGISTERED_SQL.' then total_minor - amount_paid_minor else 0 end), 0) as due_unregistered_minor'),
            ])
            ->selectRaw('coalesce(sum(case when '.self::LATE_SQL.' then total_minor - amount_paid_minor else 0 end), 0) as late_minor', self::lateBindings())
            ->groupBy('currency')
            ->orderByDesc('billed_minor')
            ->get()
            ->map(fn ($r) => [
                'currency' => $r->currency,
                'billed_minor' => (int) $r->billed_minor,
                'collected_minor' => (int) $r->collected_minor,
                'outstanding_minor' => (int) $r->outstanding_minor,
                'due_minor' => (int) $r->due_minor,
                'due_unregistered_minor' => (int) $r->due_unregistered_minor,
                'late_minor' => (int) $r->late_minor,
            ]);

        return response()->json([
            'counts' => $counts,
            'money' => $moneyRows->values(),
        ]);
    }

    /**
     * The bills a summary adds up, under the request's period / kind / source filters. The one base
     * for {@see summary()} and {@see currencyBreakdown()}, so a card's figure and the bills listed
     * behind it can never come from two different sets.
     */
    private function summaryBills(Request $request): Builder
    {
        $base = DB::table('invoices as inv')->whereRaw('not '.self::EMPTY_AUTO_SQL);

        if ($request->filled('kind')) {
            $base->where('kind', (string) $request->query('kind'));
        }
        if (isset(self::SOURCE_SQL[(string) $request->query('source', '')])) {
            $base->whereRaw(self::SOURCE_SQL[(string) $request->query('source')]);
        }
        if ($request->filled('period_year')) {
            $base->where('period_year', (int) $request->query('period_year'));
        }
        if ($request->filled('period_month')) {
            $base->where('period_month', (int) $request->query('period_month'));
        }

        // A centre's bills all stay OPEN: for them the counts read what is paid on the bill, over the
        // same bills the list shows (see index()).
        if (CentreBooks::enabledFor((string) app(AuthContext::class)->academyId)) {
            $base->where('status', '<>', 'VOID')->whereRaw('(total_minor > 0 or amount_paid_minor > 0)');
        }

        return $base;
    }

    // -------------------------------------------------------------------------
    // GET /api/invoices/currency-breakdown
    // -------------------------------------------------------------------------

    /**
     * The bills behind one currency's card on the financial statistics (Ahmed, 2026-12-26: "press
     * it and see where this currency's money is"): the ones with money on them, and the ones still
     * owing. `paid` adds up to the summary's `collected_minor` for the currency and `owing` to its
     * `due_minor` (a bill paid past its total owes nothing); a part-paid bill is on both lists, each
     * with its own part. Every bill is sent: a list cut short would no longer explain the figure.
     */
    public function currencyBreakdown(Request $request): JsonResponse
    {
        Gate::authorize('invoice.read');

        $validated = $request->validate([
            'currency' => ['required', 'string', 'size:3'],
            'period_year' => ['nullable', 'integer'],
            'period_month' => ['nullable', 'integer', 'between:1,12'],
        ]);
        $currency = strtoupper((string) $validated['currency']);

        $rows = DB::table('invoices as inv')
            ->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'inv.student_id')
            ->whereIn('inv.id', $this->summaryBills($request)->where('inv.currency', $currency)->select('inv.id'))
            ->select([
                'inv.id',
                'inv.status',
                'inv.total_minor',
                'inv.amount_paid_minor',
                'inv.paid_at',
                'inv.payment_method',
                DB::raw('(inv.payment_proof_path is not null) as has_proof'),
                DB::raw('coalesce(g.full_name, s.full_name, inv.payer_name) as payer_name'),
                DB::raw(self::CHILDREN_SQL.' as children'),
            ])
            ->orderByRaw('inv.paid_at desc nulls last')
            ->orderByDesc('inv.total_minor')
            ->orderBy('inv.id')
            ->get();

        $bill = fn (object $r, int $amount): array => [
            'id' => (string) $r->id,
            'payer_name' => $r->payer_name,
            'children' => json_decode((string) $r->children, true) ?: [],
            'amount_minor' => $amount,
            'total_minor' => (int) $r->total_minor,
        ];

        return response()->json([
            'currency' => $currency,
            'paid' => $rows->filter(fn (object $r): bool => (int) $r->amount_paid_minor !== 0)
                ->map(fn (object $r): array => $bill($r, (int) $r->amount_paid_minor) + [
                    'paid_at' => $r->paid_at !== null ? Carbon::parse($r->paid_at)->toIso8601String() : null,
                    'payment_method' => $r->payment_method,
                    'has_proof' => (bool) $r->has_proof,
                ])->values(),
            'owing' => $rows->filter(fn (object $r): bool => $r->status !== 'VOID' && (int) $r->total_minor > (int) $r->amount_paid_minor)
                ->map(fn (object $r): array => $bill($r, (int) $r->total_minor - (int) $r->amount_paid_minor))
                ->sortByDesc('amount_minor')->values(),
        ]);
    }

    // -------------------------------------------------------------------------
    // GET /api/invoices/{id}
    // -------------------------------------------------------------------------

    /**
     * Full invoice detail: payer info + ordered line items with student name.
     */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('invoice.read');

        $invoice = DB::table('invoices as inv')
            ->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'inv.student_id')
            ->leftJoin('guardians as sg', 'sg.id', '=', 's.guardian_id')
            ->where('inv.id', $id)
            ->select([
                'inv.id',
                'inv.academy_id',
                'inv.kind',
                'inv.guardian_id',
                'inv.student_id',
                'inv.period_year',
                'inv.period_month',
                'inv.status',
                'inv.currency',
                'inv.subtotal_minor',
                'inv.total_minor',
                'inv.amount_paid_minor',
                'inv.public_token',
                'inv.closed_at',
                'inv.paid_at',
                'inv.payment_method',
                'inv.payment_reason',
                'inv.sent_at',
                'inv.sent_channel',
                'inv.created_at',
                'inv.due_on',
                DB::raw('coalesce(g.full_name, s.full_name, inv.payer_name) as payer_name'),
                DB::raw("case when inv.guardian_id is not null then 'GUARDIAN' else 'STUDENT' end as payer_type"),
                DB::raw('coalesce(g.whatsapp_phone, s.whatsapp_phone) as payer_phone'),
                DB::raw('coalesce(g.full_name, sg.full_name) as guardian_name'),
                DB::raw(self::CHILDREN_SQL.' as children'),
                DB::raw(self::DELETABLE_SQL.' as can_delete'),
                DB::raw($this->undoableSql().' as can_undo_payment'),
            ])
            ->selectRaw(self::FOLLOW_UP_SQL.' as needs_follow_up', self::followUpBindings())
            ->first();

        if ($invoice === null) {
            abort(404, 'Invoice not found.');
        }

        $invoice->children = json_decode((string) $invoice->children, true) ?: [];
        $invoice->needs_follow_up = (bool) $invoice->needs_follow_up;
        $invoice->can_delete = (bool) $invoice->can_delete;
        $invoice->can_undo_payment = (bool) $invoice->can_undo_payment;
        $invoice->pay_message = HandMadeBillMessage::forBills((string) $invoice->academy_id, [$id])[$id] ?? null;

        $lineItems = DB::table('invoice_line_items as li')
            ->leftJoin('students as s', 's.id', '=', 'li.student_id')
            ->leftJoin('sessions as sess', 'sess.id', '=', 'li.session_id')
            ->leftJoin('teachers as tch', 'tch.id', '=', 'sess.teacher_id')
            ->where('li.invoice_id', $id)
            ->orderBy('li.session_date')
            ->orderBy('li.created_at')
            ->select([
                'li.id',
                'li.session_id',
                'li.student_id',
                's.full_name as student_name',
                'li.description',
                'li.amount_minor',
                'li.currency',
                'li.session_date',
                'sess.status as session_status',
                'sess.duration_minutes',
                'tch.full_name as teacher_name',
            ])
            ->get();

        // #19 — every non-billed lesson (cancelled by student/teacher, free, or any trial lesson) is
        // surfaced on the bill for the record, as zero-amount informational rows that never touch
        // subtotal/total. They carry no stored line item (non-billable), so they are derived live from
        // the sessions table at read time.
        $lineItems = $lineItems
            ->concat($this->nonBilledLessonLines($invoice))
            ->sortBy('session_date')
            ->values();

        // Receipt-kept academies: what each line has been paid, and the receipts that paid it.
        $receipts = null;
        if (Ledger::keeps((string) $invoice->academy_id)) {
            $paidByLine = DB::table('receipt_allocations')->where('invoice_id', $id)
                ->groupBy('invoice_line_id')
                ->selectRaw('invoice_line_id, sum(amount_minor) as paid')
                ->pluck('paid', 'invoice_line_id');
            $lineItems = $lineItems->map(function ($l) use ($paidByLine) {
                $l->paid_minor = (int) ($paidByLine[(string) $l->id] ?? 0);

                return $l;
            });
            $receipts = DB::table('receipt_allocations as ra')
                ->join('receipts as r', 'r.id', '=', 'ra.receipt_id')
                ->where('ra.invoice_id', $id)
                ->groupBy('r.id', 'r.number', 'r.received_on', 'r.method', 'r.reference', 'r.amount_minor', 'r.currency', 'r.created_at')
                ->orderBy('r.received_on')->orderBy('r.created_at')
                ->get([
                    'r.id', 'r.number', 'r.received_on', 'r.method', 'r.reference', 'r.amount_minor', 'r.currency',
                    DB::raw('sum(ra.amount_minor) as applied_minor'),
                ])
                ->map(fn ($r) => [
                    'id' => (string) $r->id,
                    'number' => (string) $r->number,
                    'received_on' => (string) $r->received_on,
                    'method' => (string) $r->method,
                    'reference' => $r->reference,
                    'amount_minor' => (int) $r->amount_minor,
                    'applied_minor' => (int) $r->applied_minor,
                    'currency' => (string) $r->currency,
                ])
                ->all();
        }

        return response()->json([
            'invoice' => $invoice,
            'lineItems' => $lineItems,
            'receipts' => $receipts,
        ]);
    }

    /**
     * Non-billed lessons that fall on this AUTO invoice's payer + period + currency, shaped exactly
     * like a real line item but at zero amount (#19). Informational only — never billed, so they are
     * read live from `sessions` rather than stored. MANUAL/advance invoices are hand-built and keep
     * exactly the lines the operator gave them, so they are skipped.
     *
     * The surfaced set is every outcome-bearing lesson the billing engine left without a line:
     *   • FREE lessons (on the house) and cancelled lessons (by student OR teacher), for any student;
     *   • EVERY lesson of a TRIAL / TRIAL_BOOKED learner — trials are skipped wholesale by
     *     Invoicing::onSessionBillable, so none of their sessions carry a line item.
     * SCHEDULED / RESCHEDULED sessions (no outcome yet / superseded) are excluded.
     *
     * Matching mirrors the billing engine's own payer/currency resolution (see
     * Invoicing::resolvePayerAndCurrency): the local month is derived in the academy timezone, and a
     * lesson only attaches to the invoice whose currency matches the student's active subscription
     * (academy default when the student has none) — so a currency-split guardian never sees the same
     * lesson twice.
     *
     * @return Collection<int, object>
     */
    private function nonBilledLessonLines(object $invoice): Collection
    {
        if (($invoice->kind ?? 'AUTO') !== 'AUTO') {
            return collect();
        }

        $academy = DB::table('academies')
            ->where('id', $invoice->academy_id)
            ->first(['timezone', 'default_currency']);

        $tz = ($academy->timezone ?? null) ?: 'UTC';
        $defaultCurrency = (string) ($academy->default_currency ?? $invoice->currency);

        $query = DB::table('sessions as sess')
            ->join('students as s', 's.id', '=', 'sess.student_id')
            ->leftJoin('teachers as tch', 'tch.id', '=', 'sess.teacher_id')
            ->where('sess.academy_id', $invoice->academy_id)
            ->whereNotIn('sess.status', ['SCHEDULED', 'RESCHEDULED'])
            ->where(function ($q): void {
                // Free / cancelled lessons for anyone, plus every outcome-bearing lesson of a trial learner.
                $q->whereIn('sess.status', ['FREE', 'CANCELLED_BY_TEACHER', 'CANCELLED_BY_STUDENT'])
                    // …and an absence recorded under the academy's lesson policy: it carries the
                    // policy's answer, which an absence from before the policy never does.
                    ->orWhere(fn ($a) => $a->whereIn('sess.status', ['ABSENT_EXCUSED', 'ABSENT_UNEXCUSED'])->whereNotNull('sess.bill_override'))
                    ->orWhereIn('s.status', ['TRIAL', 'TRIAL_BOOKED']);
            })
            ->whereRaw('extract(year from (sess.scheduled_at_utc at time zone ?)) = ?', [$tz, (int) $invoice->period_year])
            ->whereRaw('extract(month from (sess.scheduled_at_utc at time zone ?)) = ?', [$tz, (int) $invoice->period_month])
            ->whereRaw(
                'coalesce((select sub.currency from subscriptions sub '
                ."where sub.student_id = sess.student_id and sub.status = 'ACTIVE' and sub.deleted_at is null "
                .'order by sub.start_date desc limit 1), ?) = ?',
                [$defaultCurrency, (string) $invoice->currency],
            )
            ->whereNotExists(function ($q): void {
                $q->select(DB::raw('1'))
                    ->from('invoice_line_items as li')
                    ->whereColumn('li.session_id', 'sess.id');
            });

        if ($invoice->student_id !== null) {
            $query->where('sess.student_id', $invoice->student_id);
        } else {
            $query->where('s.guardian_id', $invoice->guardian_id);
        }

        $rows = $query
            ->select([
                'sess.id',
                'sess.student_id',
                's.full_name as student_name',
                's.status as student_status',
                'sess.status as session_status',
                'sess.duration_minutes',
                'tch.full_name as teacher_name',
            ])
            ->selectRaw("to_char(sess.scheduled_at_utc at time zone ?, 'YYYY-MM-DD') as session_date", [$tz])
            ->get();

        return $rows->map(fn ($r): object => (object) [
            'id' => (string) $r->id,
            'session_id' => (string) $r->id,
            'student_id' => $r->student_id,
            'student_name' => $r->student_name,
            'description' => $this->nonBilledLessonLabel($r),
            'amount_minor' => 0,
            'currency' => (string) $invoice->currency,
            'session_date' => $r->session_date,
            'session_status' => $r->session_status,
            'duration_minutes' => $r->duration_minutes,
            'teacher_name' => $r->teacher_name,
        ]);
    }

    /**
     * English fallback label for a derived (non-billed) lesson row. The clients localize off
     * `session_status`; this keeps the raw `description` sensible for any plain reader.
     */
    private function nonBilledLessonLabel(object $row): string
    {
        if (in_array($row->student_status, ['TRIAL', 'TRIAL_BOOKED'], true)) {
            return 'Trial lesson';
        }

        if (in_array($row->session_status, ['ABSENT_EXCUSED', 'ABSENT_UNEXCUSED'], true)) {
            return 'Missed lesson';
        }

        return $row->session_status === 'FREE' ? 'Free lesson' : 'Cancelled lesson';
    }

    // -------------------------------------------------------------------------
    // POST /api/invoices/close
    // -------------------------------------------------------------------------

    /**
     * Close all OPEN invoices for the caller's academy in the given period.
     * Audit is delegated to Invoicing::closePeriodInvoices().
     */
    public function close(Request $request): JsonResponse
    {
        Gate::authorize('invoice.close');

        $validated = $request->validate([
            'year' => ['required', 'integer'],
            'month' => ['required', 'integer', 'min:1', 'max:12'],
        ]);

        $ctx = app(AuthContext::class);
        $academyId = (string) $ctx->academyId;
        $userId = (string) $ctx->userId;
        $role = $ctx->role;

        $closed = app(Invoicing::class)->closePeriodInvoices(
            $academyId,
            (int) $validated['year'],
            (int) $validated['month'],
            $userId,
            $role,
        );

        return response()->json(['closed' => $closed]);
    }

    // -------------------------------------------------------------------------
    // DELETE /api/invoices/{id}
    // -------------------------------------------------------------------------

    /**
     * Delete a custom bill raised by mistake ({@see DELETABLE_SQL}). Whoever may raise one may take
     * an unpaid one back. The row goes (its lines and any unfinished card checkout with it), so it
     * leaves the list, the follow-up badge and the payer's account, and its link stops working; the
     * audit log keeps what it was.
     */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('invoice.create');

        return DB::transaction(function () use ($id): JsonResponse {
            $invoice = DB::table('invoices as inv')
                ->where('inv.id', $id)
                ->lockForUpdate()
                ->select(['inv.*'])
                ->selectRaw(self::DELETABLE_SQL.' as can_delete')
                ->first();

            if ($invoice === null) {
                abort(404, 'Invoice not found.');
            }

            if (! $invoice->can_delete) {
                $paid = (int) $invoice->amount_paid_minor > 0 || $invoice->paid_at !== null
                    || DB::table('receipt_allocations')->where('invoice_id', $id)->exists();
                throw ValidationException::withMessages(['invoice' => [$paid
                    ? 'Money was received on this bill. Void the receipt first, then delete it.'
                    : 'Only a custom bill can be deleted here. This one belongs to lessons, a group or a package.']]);
            }

            $lines = DB::table('invoice_line_items')->where('invoice_id', $id)
                ->get(['description', 'amount_minor', 'student_id'])
                ->map(fn ($l) => ['description' => (string) $l->description, 'amount_minor' => (int) $l->amount_minor, 'student_id' => $l->student_id])
                ->all();

            DB::table('invoices')->where('id', $id)->delete();

            $ctx = app(AuthContext::class);
            Audit::log('invoice.deleted', 'invoice', $id, (string) $invoice->academy_id, $ctx->userId, $ctx->role,
                before: [
                    'kind' => (string) $invoice->kind,
                    'status' => (string) $invoice->status,
                    'guardian_id' => $invoice->guardian_id,
                    'student_id' => $invoice->student_id,
                    'payer_name' => $invoice->payer_name,
                    'period' => sprintf('%04d-%02d', (int) $invoice->period_year, (int) $invoice->period_month),
                    'total_minor' => (int) $invoice->total_minor,
                    'currency' => (string) $invoice->currency,
                    'lines' => $lines,
                ]);

            return response()->json(['deleted' => true]);
        });
    }

    // -------------------------------------------------------------------------
    // POST /api/invoices/{id}/mark-paid
    // -------------------------------------------------------------------------

    /**
     * Record money received on a bill. `received_minor` is what came in now and ADDS to what the bill
     * already holds; left out, the bill is paid in full. `seen_paid_minor` is what the screen showed as
     * already paid: if someone recorded a payment meanwhile the request is refused rather than counted
     * twice. `amount_paid_minor` is the older form — the bill's paid total after this payment.
     */
    public function markPaid(Request $request, string $id, BillPayments $payments): JsonResponse
    {
        Gate::authorize('invoice.mark_paid');

        $validated = $request->validate([
            'payment_method' => ['required', 'string', Rule::in(BillPayments::METHODS)],
            'payment_reason' => ['nullable', 'string', 'max:1000'],
            'payment_reference' => ['nullable', 'string', 'max:255'],
            'payment_proof' => ['nullable', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:20480'],
            'received_minor' => ['nullable', 'integer', 'min:1'],
            'seen_paid_minor' => ['nullable', 'integer', 'min:0'],
            'amount_paid_minor' => ['nullable', 'integer', 'min:0'],
        ]);

        $invoice = DB::table('invoices')->where('id', $id)->first();

        if ($invoice === null) {
            abort(404, 'Invoice not found.');
        }

        if (! in_array($invoice->status, ['OPEN', 'CLOSED', 'PARTIALLY_PAID'], true)) {
            abort(422, 'Invoice must be OPEN, CLOSED, or PARTIALLY_PAID to mark as paid.');
        }

        $ctx = app(AuthContext::class);
        $academyId = (string) $invoice->academy_id;
        $received = isset($validated['received_minor']) ? (int) $validated['received_minor'] : null;
        $paidTotal = isset($validated['amount_paid_minor']) ? (int) $validated['amount_paid_minor'] : null;
        $clean = static fn (?string $value): ?string => $value !== null && trim($value) !== '' ? trim($value) : null;
        $reference = $clean($validated['payment_reference'] ?? null);
        $newProof = $request->hasFile('payment_proof')
            ? $payments->storeProof($request->file('payment_proof'), $academyId, $id)
            : null;

        // An academy kept by receipts (docs/groups/01-ACCOUNTING.md): "mark paid" records a receipt
        // for this invoice instead of overwriting its paid amount.
        if (Ledger::enabledFor($academyId)) {
            $already = (int) $invoice->amount_paid_minor;
            $receiptAmount = $received ?? ($paidTotal ?? (int) $invoice->total_minor) - $already;
            if ($receiptAmount <= 0) {
                throw ValidationException::withMessages(['amount_paid_minor' => [
                    'Nothing more to record on this invoice. / لا يوجد مبلغ إضافي لتسجيله على هذه الفاتورة.',
                ]]);
            }

            $receipt = app(Ledger::class)->record($academyId, [], $receiptAmount, (string) $invoice->currency, [
                'invoice_id' => $id,
                'method' => (string) $validated['payment_method'],
                'reference' => $reference,
                'proof_path' => $newProof ?? $invoice->payment_proof_path,
                'note' => $validated['payment_reason'] ?? null,
                'received_by' => $ctx->userId,
                'actor_role' => $ctx->role,
            ]);
            $after = DB::table('invoices')->where('id', $id)->first();

            return response()->json([
                'ok' => true,
                'status' => (string) $after->status,
                'amount_paid_minor' => (int) $after->amount_paid_minor,
                'payment_reference' => $reference,
                'payment_proof_url' => null,
                'receipt' => ['id' => (string) $receipt->id, 'number' => (string) $receipt->number],
            ]);
        }

        $payment = [
            'method' => (string) $validated['payment_method'],
            'reference' => $reference,
            'reason' => $clean($validated['payment_reason'] ?? null),
            'proof_path' => $newProof,
        ];

        try {
            // Its own savepoint, on the locked bill: two people recording at once are two payments, not one.
            $result = DB::transaction(function () use ($payments, $payment, $id, $received, $paidTotal, $validated, $ctx): array {
                $bill = DB::table('invoices')->where('id', $id)->lockForUpdate()->first();
                if (! in_array($bill->status, ['OPEN', 'CLOSED', 'PARTIALLY_PAID'], true)
                    || (isset($validated['seen_paid_minor']) && (int) $validated['seen_paid_minor'] !== (int) $bill->amount_paid_minor)) {
                    throw ValidationException::withMessages(['invoice' => [
                        'A payment was just recorded on this bill. Open it again to see what is left. / تم تسجيل دفعة على هذه الفاتورة للتو. افتحها مرة أخرى لترى المتبقي.',
                    ]]);
                }

                return $received !== null
                    ? $payments->receive($bill, $received, $payment, $ctx->userId, $ctx->role)
                    : $payments->write($bill, $paidTotal ?? (int) $bill->total_minor, $payment, $ctx->userId, $ctx->role);
            });
        } catch (Throwable $e) {
            $payments->dropProofs(array_filter([$newProof]));
            throw $e;
        }

        // A picture left on a bill nothing was paid on is replaced; an earlier part payment's stays on
        // disk, where the audit log still points to it.
        if ($newProof !== null && $invoice->payment_proof_path !== null && (int) $invoice->amount_paid_minor === 0) {
            $payments->dropProofs([(string) $invoice->payment_proof_path]);
        }

        $after = DB::table('invoices')->where('id', $id)->first(['payment_reference', 'payment_proof_path']);

        return response()->json([
            'ok' => true,
            'status' => $result['status'],
            'amount_paid_minor' => $result['amount_paid_minor'],
            'payment_reference' => $after->payment_reference,
            'payment_proof_url' => $after->payment_proof_path !== null ? "/api/invoices/{$id}/payment-proof" : null,
        ]);
    }

    // -------------------------------------------------------------------------
    // POST /api/invoices/{id}/undo-payment
    // -------------------------------------------------------------------------

    /**
     * Take back a payment recorded by mistake ({@see BillPayments::undo()}): the bill owes its whole
     * total again. Whoever may record a payment may take one back, and says why.
     */
    public function undoPayment(Request $request, string $id, BillPayments $payments): JsonResponse
    {
        Gate::authorize('invoice.mark_paid');

        $reason = trim((string) $request->validate(['reason' => ['required', 'string', 'min:2', 'max:500']])['reason']);
        $ctx = app(AuthContext::class);

        return response()->json(['ok' => true] + $payments->undo($id, $reason, $ctx->userId, $ctx->role));
    }

    /** {@see BillPayments::undoableSql()}, or never where money is kept by receipts. */
    private function undoableSql(): string
    {
        return Ledger::enabledFor((string) app(AuthContext::class)->academyId) ? 'false' : BillPayments::undoableSql('inv');
    }

    /** Stream privately stored offline-payment evidence to an authorized invoice reader. */
    public function paymentProof(string $id): StreamedResponse
    {
        Gate::authorize('invoice.read');

        $invoice = DB::table('invoices')->where('id', $id)->first(['id', 'payment_proof_path']);
        $path = $invoice?->payment_proof_path;

        if (! is_string($path) || $path === '' || ! Storage::disk('local')->exists($path)) {
            abort(404, 'Payment proof not found.');
        }

        $extension = pathinfo($path, PATHINFO_EXTENSION) ?: 'jpg';

        return Storage::disk('local')->download($path, "invoice-{$id}-payment-proof.{$extension}");
    }

    // -------------------------------------------------------------------------
    // POST /api/invoices/{id}/send-link
    // -------------------------------------------------------------------------

    /**
     * Build the WhatsApp payment-link message and record it as sent. Does NOT dispatch
     * automated delivery (Sprint 10 owns that); the caller copies the returned message
     * and sends it manually from their WhatsApp client.
     */
    public function sendLink(Request $request, string $id): JsonResponse
    {
        Gate::authorize('invoice.send_link');
        $locale = $request->validate(['locale' => ['sometimes', 'nullable', Rule::in(['ar', 'en'])]])['locale'] ?? 'ar';

        $invoice = DB::table('invoices as inv')
            ->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'inv.student_id')
            ->leftJoin('academies as a', 'a.id', '=', 'inv.academy_id')
            ->where('inv.id', $id)
            ->select([
                'inv.id',
                'inv.academy_id',
                'inv.guardian_id',
                'inv.student_id',
                'inv.period_year',
                'inv.period_month',
                'inv.public_token',
                'inv.status',
                'inv.currency',
                'inv.total_minor',
                'inv.amount_paid_minor',
                'a.name as academy_name',
                DB::raw('coalesce(g.full_name, s.full_name, inv.payer_name) as payer_name'),
                DB::raw('coalesce(g.whatsapp_phone, s.whatsapp_phone) as payer_phone'),
            ])
            ->first();

        if ($invoice === null) {
            abort(404, 'Invoice not found.');
        }

        $phone = (string) ($invoice->payer_phone ?? '');

        // The academy's own address (subdomain / custom domain), not the platform's — the payer
        // should land where the academy already sends them.
        $url = AcademyUrl::invoice((string) $invoice->academy_id, (string) $invoice->public_token);

        // A bill typed at the desk has its own message, in the language staff work in.
        $message = HandMadeBillMessage::forBills((string) $invoice->academy_id, [$id])[$id][$locale]
            ?? $this->buildInvoiceWhatsAppMessage($invoice, $url);

        // Route through the single WhatsApp seam: it sends via the academy's Wasender token when
        // configured, otherwise returns the wa.me deep link the operator opens manually (today's
        // behaviour — the response shape below is unchanged). Sprint "Automation" lights up the
        // Wasender path with zero change here.
        $send = app(WhatsAppSender::class)->sendOrLink((string) $invoice->academy_id, $phone, $message, [
            'automation_type' => 'MANUAL',
            'recipient_kind' => $invoice->guardian_id !== null ? 'GUARDIAN' : 'STUDENT',
            'recipient_id' => (string) ($invoice->guardian_id ?? $invoice->student_id),
            'ref_type' => 'invoice',
            'ref_id' => $id,
        ]);

        $now = now();

        DB::table('invoices')->where('id', $id)->update([
            'sent_at' => $now,
            'sent_channel' => 'WHATSAPP',
            'updated_at' => $now,
        ]);

        $ctx = app(AuthContext::class);
        $academyId = (string) $invoice->academy_id;
        $userId = $ctx->userId;
        $role = $ctx->role;

        Audit::log(
            'invoice.link_sent',
            'invoice',
            $id,
            $academyId,
            $userId,
            $role,
            after: [
                'sent_at' => $now->toIso8601String(),
                'sent_channel' => 'WHATSAPP',
                'payer_phone' => $phone,
            ],
        );

        return response()->json([
            'phone' => $phone,
            'message' => $message,
            'url' => $url,
            'transport' => $send['transport'],
            'sent' => $send['sent'],
        ]);
    }

    /**
     * Compose the modern, bilingual WhatsApp invoice message: an academy header, the payer + period,
     * the total and (for an unpaid bill) the outstanding balance, then a clear call-to-action with
     * the public pay/view link. The link is the {@see $url} to /i/{token} — the public invoice page
     * carries the payment methods, so "details + payment" both live behind one tap.
     */
    private function buildInvoiceWhatsAppMessage(object $invoice, string $url): string
    {
        $academy = trim((string) ($invoice->academy_name ?? '')) ?: 'Academy';
        $payer = trim((string) ($invoice->payer_name ?? ''));
        $currency = (string) ($invoice->currency ?? '');
        $period = sprintf('%04d-%02d', (int) $invoice->period_year, (int) $invoice->period_month);

        $totalMinor = (int) $invoice->total_minor;
        $balanceMinor = max(0, $totalMinor - (int) $invoice->amount_paid_minor);
        $isPaid = (string) $invoice->status === 'PAID' || $balanceMinor === 0;

        $total = $this->formatMoney($totalMinor, $currency);
        $balance = $this->formatMoney($balanceMinor, $currency);

        // Arabic block.
        $ar = ["🧾 *فاتورة {$academy}*"];
        if ($payer !== '') {
            $ar[] = "👤 {$payer}";
        }
        $ar[] = "📅 الفترة: {$period}";
        $ar[] = "💰 الإجمالي: {$total}";
        $ar[] = $isPaid ? '✅ مدفوعة بالكامل — شكراً لكم' : "⏳ المبلغ المستحق: {$balance}";
        $ar[] = '';
        $ar[] = $isPaid ? "📄 لمراجعة الفاتورة: {$url}" : "💳 لعرض التفاصيل والدفع عبر الرابط: {$url}";

        // English block.
        $en = ["🧾 *{$academy} Invoice*"];
        if ($payer !== '') {
            $en[] = "👤 {$payer}";
        }
        $en[] = "📅 Period: {$period}";
        $en[] = "💰 Total: {$total}";
        $en[] = $isPaid ? '✅ Paid in full — thank you' : "⏳ Balance due: {$balance}";
        $en[] = '';
        $en[] = $isPaid ? "📄 View your invoice: {$url}" : "💳 View details & pay here: {$url}";

        return implode("\n", $ar)."\n\n———\n\n".implode("\n", $en);
    }

    /** Minor units → "1,234.50 EGP" (2-decimal currencies). */
    private function formatMoney(int $minor, string $currency): string
    {
        $amount = number_format($minor / 100, 2);

        return trim($amount.' '.$currency);
    }

    // -------------------------------------------------------------------------
    // GET /api/i/{token}  — PUBLIC, no auth middleware
    // -------------------------------------------------------------------------

    /**
     * Public invoice view via token. Calls the Postgres function
     * app.public_invoice_by_token() which returns a JSON blob containing only the
     * fields safe to expose without authentication. Cache-Control: no-store prevents
     * proxies and browsers from caching the sensitive financial data.
     */
    public function publicShow(string $token): JsonResponse
    {
        $rows = DB::select('select app.public_invoice_by_token(?) as data', [$token]);
        $raw = $rows[0]->data ?? null;

        if ($raw === null) {
            abort(404, 'Invoice not found.');
        }

        $dto = is_string($raw) ? json_decode($raw, true) : (array) $raw;

        if (empty($dto)) {
            abort(404, 'Invoice not found.');
        }

        // The picture WhatsApp shows beside the link: the academy's own logo.
        $dto['academy_share_image_url'] = BrandShareImage::urlFor($dto['academy_logo_url'] ?? null);

        // no-store keeps the invoice out of shared/browser caches; noindex keeps the public
        // link out of search engines so a token can never be discovered via a crawler (§6.2,
        // AC-9.8). The page renders only this invoice's curated payload (the SECURITY DEFINER
        // function is the allow-list), never a tenant row or a list.
        return response()
            ->json($dto)
            ->header('Cache-Control', 'no-store')
            ->header('X-Robots-Tag', 'noindex, nofollow');
    }
}
