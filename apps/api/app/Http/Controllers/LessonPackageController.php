<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\SessionStatus;
use App\Http\Controllers\Accounting\SettlementController;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\AttendanceService;
use App\Services\BillPayments;
use App\Services\Ledger;
use App\Services\LessonPackages;
use App\Services\PackageBillTwins;
use App\Services\PackageLessonCounting;
use App\Services\PackageLessonLog;
use App\Services\PackageLessonMove;
use App\Services\PackagePrepayments;
use App\Services\SessionDurationCorrection;
use App\Services\Whatsapp\PackageReminderMessage;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\CurrentSubscription;
use App\Support\PackagePurpose;
use App\Support\StudentTeachers;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * The Packages screen: live balances for every student on package billing, the history behind
 * each one, and the small set of actions that move a package's life along.
 *
 * Reads never compute money — the numbers here are the ones the engine already snapshotted
 * ({@see LessonPackages}) — and the attention counters that drive the sidebar badge are derived
 * from package state, not from unread notification rows, so the badge means "there is work to
 * do" rather than "you haven't looked at this yet".
 *
 * Every row is RLS-scoped to the caller's academy; capability gates are package.read (see) and
 * package.manage (change).
 */
final class LessonPackageController extends Controller
{
    use InteractsWithScheduling;

    /** An invoice in one of these states, with money still on it, is a debt someone has to chase. */
    private const UNPAID_INVOICE_STATUSES = ['OPEN', 'CLOSED', 'PARTIALLY_PAID'];

    /**
     * A removed student's package left open — students deleted before the delete closed their
     * package still had one sitting in Open packages, the Due page and the counters. Hidden from
     * every academy-wide list (the money on it stays in the book, untouched); a restored student
     * brings it back. Removing a student today closes the package, so this only ever matches those.
     */
    private const NOT_OPEN_OF_REMOVED = "not (p.status = 'ACTIVE' and exists (select 1 from students rm_st where rm_st.id = p.student_id and rm_st.deleted_at is not null))";

    /**
     * GET /api/packages — every package, newest first, with its live balance.
     * Filters: scope (open = ACTIVE | finished = everything else | due = money still owed on it,
     * whatever its status), status (ACTIVE|COMPLETED|CANCELLED), student_id, q (student name).
     */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('package.read');

        $validated = $request->validate([
            'scope' => ['sometimes', 'nullable', Rule::in(['open', 'finished', 'due'])],
            'status' => ['sometimes', 'nullable', Rule::in(['ACTIVE', 'COMPLETED', 'CANCELLED'])],
            'student_id' => ['sometimes', 'nullable', 'string'],
            'q' => ['sometimes', 'nullable', 'string', 'max:120'],
        ]);

        $query = $this->baseQuery();
        if (($validated['student_id'] ?? null) === null) {
            $query->whereRaw(self::NOT_OPEN_OF_REMOVED);
        }

        // The three pages of the screen: Due (a payment to collect, open or finished), Open
        // packages and Finished packages.
        match ($validated['scope'] ?? null) {
            'open' => $query->where('p.status', 'ACTIVE'),
            'finished' => $query->where('p.status', '!=', 'ACTIVE'),
            'due' => $this->whereDue($query),
            default => null,
        };

        if (($validated['status'] ?? null) !== null) {
            $query->where('p.status', $validated['status']);
        }

        if (($validated['student_id'] ?? null) !== null) {
            $query->where('p.student_id', $validated['student_id']);
        }

        if (($validated['q'] ?? null) !== null && trim((string) $validated['q']) !== '') {
            $like = '%'.trim((string) $validated['q']).'%';
            $query->where(fn ($q) => $q->where('s.full_name', 'ilike', $like)->orWhere('g.full_name', 'ilike', $like));
        }

        $rows = $query
            // Open packages first — they are the ones with a live balance to watch — then the
            // most recent history beneath them.
            ->orderByRaw("case when p.status = 'ACTIVE' then 0 else 1 end")
            ->orderByDesc('p.created_at')
            ->limit(500)
            ->get();

        $gaps = $this->gapsFor($rows->pluck('id')->all());
        $previous = $this->previousUnpaidFor(
            $rows->where('status', 'ACTIVE')->pluck('student_id')->map(fn ($id) => (string) $id)->all(),
        );
        $receipts = $this->receiptsFor($rows->where('invoice_paid_minor', '>', 0)->pluck('invoice_id')->filter()->all());

        return response()->json([
            'packages' => $rows->map(fn ($row) => $this->present($row, $gaps, $previous, $receipts)),
        ]);
    }

    /**
     * GET /api/packages/summary — the attention counters behind the sidebar badge.
     *
     * These are things an owner has to DO, not things they haven't read: a closed package with no
     * bill, an overdraft still travelling, a finished package nobody paid for, a balance about
     * to run out, and a student still being taught with no package open at all (`outOfHours`,
     * {@see gapsFor()}). An ON_START package that has only just opened has an unpaid invoice by design,
     * so `unpaid` deliberately counts closed packages only — otherwise the badge would never be
     * clear and would stop meaning anything.
     */
    public function summary(): JsonResponse
    {
        Gate::authorize('package.read');

        $needsBilling = (int) DB::table('lesson_packages')
            ->where('status', 'COMPLETED')
            ->whereNull('invoice_id')
            ->where('minutes_consumed', '>', 0)
            ->count();

        // An overdraft the next block absorbed is settled — its minutes are paid for there.
        $pendingOverdraft = (int) DB::table('lesson_packages')
            ->where('status', 'COMPLETED')
            ->where('minutes_overdrawn', '>', 0)
            ->whereNull('overdraft_invoice_id')
            ->whereNull('overdraft_absorbed_by')
            ->count();

        $unpaid = (int) DB::table('lesson_packages as p')
            ->join('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->where('p.status', 'COMPLETED')
            ->whereIn('i.status', self::UNPAID_INVOICE_STATUSES)
            ->whereRaw('i.total_minor > i.amount_paid_minor')
            ->count();

        $lowBalance = (int) DB::table('lesson_packages as p')
            ->where('p.status', 'ACTIVE')
            ->whereRaw(self::NOT_OPEN_OF_REMOVED)
            ->whereRaw('(p.minutes_total + p.carried_over_minutes - p.minutes_consumed) <= 60')
            ->count();

        // Students still being taught after their block ran out, with nobody having decided what
        // comes next — the case every other counter missed once the old bill was paid.
        $gapIds = array_keys(array_filter(
            $this->gapsFor(null),
            fn (array $gap): bool => $gap['lessons'] > 0,
        ));
        $outOfHours = count($gapIds);

        // The red badge on "Finished packages": how many finished packages still need someone to
        // follow up — counted per PACKAGE, so one that is both unpaid and out of hours is one, not
        // two. The same rule as each row's `follow_up` flag ({@see present()}).
        $finishedAttention = count(array_unique([
            ...DB::table('lesson_packages as p')
                ->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id')
                ->where('p.status', '!=', 'ACTIVE')
                ->where(fn ($q) => $q
                    ->where(fn ($unpaid) => $unpaid
                        ->whereIn('i.status', self::UNPAID_INVOICE_STATUSES)
                        ->whereRaw('i.total_minor > i.amount_paid_minor'))
                    ->orWhere(fn ($unbilled) => $unbilled
                        ->where('p.status', 'COMPLETED')
                        ->whereNull('p.invoice_id')
                        ->where('p.minutes_consumed', '>', 0))
                    ->orWhere(fn ($overdraft) => $overdraft
                        ->where('p.status', 'COMPLETED')
                        ->where('p.minutes_overdrawn', '>', 0)
                        ->whereNull('p.overdraft_invoice_id')
                        ->whereNull('p.overdraft_absorbed_by')))
                ->pluck('p.id')
                ->map(fn ($id) => (string) $id)
                ->all(),
            ...$gapIds,
        ]));

        // The red badge on "Due": packages whose money has not arrived, open or finished — the
        // academy is paid up front, so a block that has just opened is already a payment to
        // collect. Per currency, never summed across them.
        $dueRows = $this->whereDue(
            DB::table('lesson_packages as p')->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id')->whereRaw(self::NOT_OPEN_OF_REMOVED),
        )
            // Set aside by the office: still owed, but not on the list it works from, so not on its badge.
            ->whereNull('p.due_set_aside_at')
            ->selectRaw('p.currency, count(*) as n')
            ->selectRaw('coalesce(sum(greatest(coalesce(i.total_minor, 0) - coalesce(i.amount_paid_minor, 0), 0)), 0) as due_minor')
            ->groupBy('p.currency')
            ->orderBy('p.currency')
            ->get();
        $due = (int) $dueRows->sum('n');
        $dueAmounts = $dueRows
            ->filter(fn ($row) => (int) $row->due_minor > 0)
            ->map(fn ($row) => ['currency' => trim((string) $row->currency), 'amount_minor' => (int) $row->due_minor])
            ->values();

        $active = (int) DB::table('lesson_packages as p')->where('p.status', 'ACTIVE')->whereRaw(self::NOT_OPEN_OF_REMOVED)->count();
        $completed = (int) DB::table('lesson_packages')->where('status', 'COMPLETED')->count();
        $cancelled = (int) DB::table('lesson_packages')->where('status', 'CANCELLED')->count();

        // Money is never combined across currencies. Each row is a complete package-finance
        // snapshot for one currency: contracted value, finished value, cash collected and debt.
        $financials = DB::table('lesson_packages as p')
            ->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->whereRaw(self::NOT_OPEN_OF_REMOVED)
            ->groupBy('p.currency')
            ->orderBy('p.currency')
            ->selectRaw('p.currency')
            ->selectRaw("coalesce(sum(case when p.status = 'ACTIVE' then p.price_minor else 0 end), 0) as active_value_minor")
            ->selectRaw("coalesce(sum(case when p.status = 'COMPLETED' then p.price_minor else 0 end), 0) as completed_value_minor")
            ->selectRaw('coalesce(sum(least(coalesce(i.amount_paid_minor, 0), coalesce(i.total_minor, 0))), 0) as collected_minor')
            ->selectRaw('coalesce(sum(greatest(coalesce(i.total_minor, 0) - coalesce(i.amount_paid_minor, 0), 0)), 0) as outstanding_minor')
            ->selectRaw("coalesce(sum(case when p.status = 'COMPLETED' then greatest(coalesce(i.total_minor, 0) - coalesce(i.amount_paid_minor, 0), 0) else 0 end), 0) as completed_outstanding_minor")
            ->get()
            ->map(fn ($row) => [
                'currency' => (string) $row->currency,
                'active_value_minor' => (int) $row->active_value_minor,
                'completed_value_minor' => (int) $row->completed_value_minor,
                'collected_minor' => (int) $row->collected_minor,
                'outstanding_minor' => (int) $row->outstanding_minor,
                'completed_outstanding_minor' => (int) $row->completed_outstanding_minor,
            ]);

        return response()->json([
            'active' => $active,
            'completed' => $completed,
            'cancelled' => $cancelled,
            'lowBalance' => $lowBalance,
            'needsBilling' => $needsBilling,
            'pendingOverdraft' => $pendingOverdraft,
            'unpaid' => $unpaid,
            'outOfHours' => $outOfHours,
            'finishedAttention' => $finishedAttention,
            'due' => $due,
            'dueAmounts' => $dueAmounts,
            'total' => $lowBalance + $needsBilling + $pendingOverdraft + $unpaid + $outOfHours,
            'financials' => $financials,
        ]);
    }

    /**
     * GET /api/packages/paid-bills?name=&parent_name=&guardian_id=&currency= — the hand-made bills
     * "first package already paid" on the new-student form finds by itself: typed under the
     * student's or the parent's name, or raised on the chosen parent ({@see
     * LessonPackages::firstPackageMatches}). The form preselects the first; the package opens on it
     * and marks it paid. None found: the package raises its own bill, marked paid.
     *
     * With `student_id` (a student on file) it answers the "open a package" form instead: that
     * student's, their family's and their typed-name hand-made bills of the last
     * {@see PackageBillTwins::OPEN_DAYS} days, so the desk is asked whether one of them is this
     * package's money before a second bill is raised for it.
     */
    public function paidBills(Request $request, LessonPackages $packages): JsonResponse
    {
        Gate::authorize('package.manage');

        $data = $request->validate([
            'guardian_id' => ['sometimes', 'nullable', 'uuid'],
            'name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'parent_name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'currency' => ['sometimes', 'nullable', 'string', 'size:3'],
            'student_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        $rows = ($data['student_id'] ?? null) !== null ? app(PackageBillTwins::class)->beforeOpening((string) $data['student_id']) : $packages->firstPackageMatches(
            (string) app(AuthContext::class)->academyId,
            $data['guardian_id'] ?? null,
            [(string) ($data['name'] ?? ''), (string) ($data['parent_name'] ?? '')],
            $data['currency'] ?? null,
        );

        return response()->json(['bills' => $rows->map(fn (object $r): array => [
            'id' => (string) $r->id,
            'payer_name' => (string) ($r->payer_name ?? ''),
            'from_family' => $r->guardian_id !== null,
            'description' => $r->description !== null ? (string) $r->description : null,
            'total_minor' => (int) $r->total_minor,
            'amount_paid_minor' => (int) $r->amount_paid_minor,
            'currency' => (string) $r->currency,
            'raised_on' => substr((string) $r->created_at, 0, 10),
        ])->values()->all()]);
    }

    /**
     * GET /api/packages/students — every active student, with their current billing mode, their
     * open package (if any) and the rate to pre-fill the next one. Drives the "open a package"
     * form's picker.
     *
     * It lists EVERYONE on purpose. It used to return only students already flipped to
     * PER_PACKAGE, which made the picker a list of people someone had already prepared somewhere
     * else — the prerequisite step was invisible from the one screen that needed it. Opening a
     * package now performs that switch ({@see LessonPackages::ensurePackageBilling}), so the
     * picker's job is to show the consequence rather than to hide the student.
     *
     * The subscription is LEFT-joined: a student with none at all is a legitimate pick, and the
     * package creates one for them.
     */
    public function students(): JsonResponse
    {
        Gate::authorize('package.read');

        $rows = DB::table('students as s');
        // One row per student, even one holding two ACTIVE subscriptions (CurrentSubscription).
        CurrentSubscription::join($rows);
        $rows = $rows
            // The untied open block only: with blocks per subject a student may hold several, and
            // they are listed under `open_subjects` instead of multiplying the row.
            ->leftJoin('lesson_packages as p', function ($join): void {
                $join->on('p.student_id', '=', 's.id')->where('p.status', '=', 'ACTIVE')->whereNull('p.teacher_id');
            })
            ->whereNull('s.deleted_at')
            ->orderBy('s.full_name')
            ->select([
                's.id', 's.full_name',
                'sub.currency', 'sub.price_minor as default_hourly_rate_minor',
                'sub.price_basis', 'sub.plan_label',
                'p.id as active_package_id', 'p.label as active_package_label',
            ])
            // The rate of the last block they bought, in their own currency — the same figure a
            // lesson after that block ran out is billed at ({@see LessonPackages::lastPackageRate}).
            ->selectSub(
                DB::table('lesson_packages as last')
                    ->select('last.hourly_rate_minor')
                    ->whereColumn('last.student_id', 's.id')
                    ->whereColumn('last.currency', 'sub.currency')
                    ->whereIn('last.status', ['ACTIVE', 'COMPLETED'])
                    ->orderByDesc('last.sequence_no')
                    ->limit(1),
                'last_package_rate_minor',
            )
            ->get();

        // Each student's subjects (the teachers they take one with) and the subjects already holding
        // an open block — what a centre's "subscription for a subject" picker offers.
        $ids = $rows->pluck('id')->all();
        $subjects = DB::table('student_teacher_assignments as a')
            ->join('teachers as t', 't.id', '=', 'a.teacher_id')
            ->whereIn('a.student_id', $ids ?: ['00000000-0000-0000-0000-000000000000'])
            ->whereNull('a.ended_at')
            ->orderBy('t.full_name')
            ->get(['a.student_id', 'a.teacher_id', 't.full_name as teacher_name', 'a.course'])
            ->groupBy(fn ($a) => (string) $a->student_id);
        $openScopes = DB::table('lesson_packages')
            ->whereIn('student_id', $ids ?: ['00000000-0000-0000-0000-000000000000'])
            ->where('status', 'ACTIVE')->whereNotNull('teacher_id')
            ->get(['student_id', 'teacher_id', 'course'])
            ->groupBy(fn ($p) => (string) $p->student_id);
        // A second subject with one of their teachers lives on its blocks: the link holds one name.
        $blockSubjects = DB::table('lesson_packages as p')
            ->join('teachers as t', 't.id', '=', 'p.teacher_id')
            ->whereIn('p.student_id', $ids ?: ['00000000-0000-0000-0000-000000000000'])
            ->whereIn('p.status', ['ACTIVE', 'COMPLETED'])
            ->whereNotNull('p.course')
            ->orderBy('p.sequence_no')
            ->get(['p.student_id', 'p.teacher_id', 't.full_name as teacher_name', 'p.course'])
            ->groupBy(fn ($p) => (string) $p->student_id);

        $lengths = $this->timetableLengths($ids);

        $rows = $rows
            ->map(fn ($row) => [
                'id' => (string) $row->id,
                'full_name' => (string) $row->full_name,
                // How long their lessons really are: where a new block's lesson length starts.
                'lesson_minutes' => $lengths[(string) $row->id]['all'] ?? null,
                'subjects' => $this->subjectsOf($subjects[(string) $row->id] ?? collect(), $blockSubjects[(string) $row->id] ?? collect())
                    ->map(fn ($a) => [
                        'teacher_id' => (string) $a->teacher_id,
                        'teacher_name' => $a->teacher_name,
                        'course' => $a->course,
                        'lesson_minutes' => $lengths[(string) $row->id][(string) $a->teacher_id] ?? null,
                    ])->values()->all(),
                'open_subjects' => ($openScopes[(string) $row->id] ?? collect())->pluck('teacher_id')->map(fn ($v) => (string) $v)->unique()->values()->all(),
                'open_blocks' => ($openScopes[(string) $row->id] ?? collect())->map(fn ($p) => ['teacher_id' => (string) $p->teacher_id, 'course' => $p->course])->values()->all(),
                'currency' => (string) ($row->currency ?? $this->academyCurrency()),
                // Only an hourly figure pre-fills a package sensibly. A PER_MONTH or PER_SESSION
                // price is a different unit, so it is reported as zero rather than multiplied by
                // the hours and presented as a quote nobody agreed to. A package student's next
                // block is quoted at their LAST block's rate, not the subscription figure, which
                // is never rewritten after their first one.
                'default_hourly_rate_minor' => match (true) {
                    $row->price_basis === LessonPackages::BASIS && $row->last_package_rate_minor !== null => (int) $row->last_package_rate_minor,
                    in_array($row->price_basis, ['PER_HOUR', LessonPackages::BASIS], true) => (int) $row->default_hourly_rate_minor,
                    default => 0,
                },
                'price_basis' => $row->price_basis !== null ? (string) $row->price_basis : null,
                'plan_label' => $row->plan_label !== null ? (string) $row->plan_label : null,
                'on_package_billing' => $row->price_basis === LessonPackages::BASIS,
                'active_package_id' => $row->active_package_id !== null ? (string) $row->active_package_id : null,
                'active_package_label' => $row->active_package_label !== null ? (string) $row->active_package_label : null,
            ]);

        return response()->json(['students' => $rows]);
    }

    /**
     * The student's links with their teachers, plus any other subject sold with one of those teachers.
     *
     * @param  Collection<int, object>  $links
     * @param  Collection<int, object>  $blocks
     * @return Collection<int, object>
     */
    private function subjectsOf($links, $blocks)
    {
        $linked = $links->pluck('teacher_id')->map(fn ($v) => (string) $v)->all();
        $key = fn ($s) => (string) $s->teacher_id.'|'.LessonPackages::courseKey($s->course);
        $seen = $links->map($key)->all();

        $extra = $blocks
            ->filter(fn ($b) => in_array((string) $b->teacher_id, $linked, true) && ! in_array($key($b), $seen, true))
            ->unique($key);

        return $links->concat($extra)->sortBy('teacher_name')->values();
    }

    /**
     * The usual lesson length on each student's live timetable, per teacher and overall (`all`). A
     * centre's form only: every other academy gets nothing and no extra query.
     *
     * @param  list<mixed>  $studentIds
     * @return array<string, array<string, int>>
     */
    private function timetableLengths(array $studentIds): array
    {
        // Where a block sold in lessons starts its length: a centre, or an academy counting lessons.
        if ($studentIds === [] || ! LessonPackages::lessonsOn((string) app(AuthContext::class)->academyId)) {
            return [];
        }

        $slots = DB::table('schedules as sc')
            ->join('schedule_slots as sl', 'sl.schedule_id', '=', 'sc.id')
            ->whereIn('sc.student_id', $studentIds)
            ->where('sc.is_active', true)
            ->whereNull('sc.deleted_at')
            ->get(['sc.student_id', 'sc.teacher_id', 'sl.duration_minutes']);

        $usual = fn ($group): int => (int) $group->countBy('duration_minutes')->sortDesc()->keys()->first();

        return $slots->groupBy(fn ($s) => (string) $s->student_id)
            ->map(fn ($own) => ['all' => $usual($own)] + $own->whereNotNull('teacher_id')
                ->groupBy(fn ($s) => (string) $s->teacher_id)->map($usual)->all())
            ->all();
    }

    /** The academy's default currency — the fallback for a student who has no subscription yet. */
    private function academyCurrency(): string
    {
        $academyId = app(AuthContext::class)->academyId;

        return (string) (DB::table('academies')->where('id', $academyId)->value('default_currency') ?? 'EGP');
    }

    /** GET /api/packages/{id} — one package plus the lessons that consumed it. */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('package.read');

        $row = $this->baseQuery()->where('p.id', $id)->first();

        if ($row === null) {
            abort(404, 'Package not found.');
        }

        return response()->json([
            'package' => $this->present(
                $row,
                $this->gapsFor([$id]),
                $row->status === 'ACTIVE' ? $this->previousUnpaidFor([(string) $row->student_id]) : [],
                $row->invoice_id !== null ? $this->receiptsFor([(string) $row->invoice_id]) : [],
            ),
            'credits' => $this->creditsFor($id),
        ]);
    }

    /**
     * GET /api/packages/{id}/lessons — the block's own lessons, exactly: what it counted, what is
     * unmarked since it started and the upcoming lessons it still pays for ({@see PackageLessonLog}).
     * The student profile's lesson log.
     */
    public function lessons(string $id): JsonResponse
    {
        Gate::authorize('package.read');

        $package = DB::table('lesson_packages')->where('id', $id)->first();
        if ($package === null) {
            abort(404, 'Package not found.');
        }

        $log = app(PackageLessonLog::class)->of($package);
        // The lessons that can cross to the package after or before (the log's move buttons).
        $move = Gate::allows('package.manage') ? app(PackageLessonMove::class)->options($package) : ['next' => null, 'previous' => null];

        return response()->json($log + ['lessons_total' => count($log['lessons']) + $log['unscheduled'], 'move' => $move]);
    }

    /**
     * POST /api/packages — open a package.
     *
     * The client sends HOURS because that is what the academy sells; the server converts to
     * minutes immediately and nothing downstream ever sees a fraction again. `hours` allows one
     * decimal place (1.5h is a real lesson length; 1.333h is a data-entry accident).
     */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('package.manage');

        $validated = $request->validate([
            'student_id' => ['required', 'string'],
            'label' => ['required', 'string', 'max:255'],
            'hours' => ['required', 'numeric', 'min:0.5', 'max:1000'],
            'price_minor' => ['required', 'integer', 'min:0'],
            'currency' => ['sometimes', 'nullable', 'string', 'size:3'],
            'bill_timing' => ['sometimes', 'nullable', Rule::in(['ON_START', 'ON_COMPLETION'])],
            'starts_on' => ['sometimes', 'nullable', 'date'],
            'expires_on' => ['sometimes', 'nullable', 'date', 'after_or_equal:starts_on'],
            'carry_over' => ['sometimes', 'boolean'],
            'auto_renew' => ['sometimes', 'boolean'],
            // A centre's subscription for one subject: the student's teacher for it (null = any lesson)
            // — or, with `new_subject`, a teacher and subject name the student is starting now.
            'teacher_id' => ['sometimes', 'nullable', 'uuid'],
            'new_subject' => ['sometimes', 'boolean'],
            'course' => ['sometimes', 'nullable', 'string', 'max:80'],
            // Sold in lessons of this length (a centre): display only, the block still runs on minutes.
            'lesson_minutes' => ['sometimes', 'nullable', 'integer', 'min:5', 'max:600'],
            // The hand-made bill the desk says is this package's money: the package opens on it.
            'link_invoice_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        $ctx = app(AuthContext::class);

        // One unit: a refusal half-way must not leave a new subject link (or anything) behind.
        $result = DB::transaction(fn () => app(LessonPackages::class)->open([
            'student_id' => (string) $validated['student_id'],
            'teacher_id' => $validated['teacher_id'] ?? null,
            'new_subject' => (bool) ($validated['new_subject'] ?? false),
            'course' => $validated['course'] ?? null,
            'label' => (string) $validated['label'],
            'minutes_total' => (int) round(((float) $validated['hours']) * 60),
            'lesson_minutes' => $validated['lesson_minutes'] ?? null,
            'price_minor' => (int) $validated['price_minor'],
            'currency' => $validated['currency'] ?? null,
            'bill_timing' => $validated['bill_timing'] ?? null,
            'starts_on' => $validated['starts_on'] ?? null,
            'expires_on' => $validated['expires_on'] ?? null,
            'carry_over' => (bool) ($validated['carry_over'] ?? false),
            'auto_renew' => (bool) ($validated['auto_renew'] ?? true),
            'link_invoice_id' => $validated['link_invoice_id'] ?? null,
        ], $ctx->userId, $ctx->role));

        return response()->json([
            'id' => $result['package_id'],
            'invoice_id' => $result['invoice_id'],
            'carried_over_minutes' => $result['carried_over_minutes'],
            'imported_lessons' => $result['imported_lessons'],
            'skipped_locked_lessons' => $result['skipped_locked_lessons'],
            'switched_to_package_billing' => $result['switched_to_package_billing'],
        ], 201);
    }

    /**
     * PATCH /api/packages/{id} — correct a package that was entered wrong.
     *
     * Deliberately narrow: the label, the hours, the price, the expiry and whether it renews
     * itself, and only while the package is open. It is a correction, not a second way to close or re-price history — see
     * {@see LessonPackages::edit()} for what that costs and why the bill is the hard edge.
     *
     * `hours` is sent for the same reason it is on store(): the academy sells hours, the server
     * keeps minutes, and nothing downstream ever sees a fraction.
     */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $validated = $request->validate([
            'label' => ['sometimes', 'string', 'max:255'],
            'hours' => ['sometimes', 'numeric', 'min:0.5', 'max:1000'],
            'price_minor' => ['sometimes', 'integer', 'min:0'],
            'expires_on' => ['sometimes', 'nullable', 'date'],
            'auto_renew' => ['sometimes', 'boolean'],
            'lesson_minutes' => ['sometimes', 'nullable', 'integer', 'min:5', 'max:600'],
            // The edit form's question: this block (and so the next ones), or the next renewal only.
            'applies_to' => ['sometimes', Rule::in(['CURRENT', 'NEXT'])],
        ]);

        $changes = [];
        if (array_key_exists('label', $validated)) {
            $changes['label'] = (string) $validated['label'];
        }
        if (array_key_exists('hours', $validated)) {
            $changes['minutes_total'] = (int) round(((float) $validated['hours']) * 60);
        }
        if (array_key_exists('price_minor', $validated)) {
            $changes['price_minor'] = (int) $validated['price_minor'];
        }
        if (array_key_exists('expires_on', $validated)) {
            $changes['expires_on'] = $validated['expires_on'];
        }
        if (array_key_exists('auto_renew', $validated)) {
            $changes['auto_renew'] = (bool) $validated['auto_renew'];
        }
        if (array_key_exists('lesson_minutes', $validated)) {
            $changes['lesson_minutes'] = $validated['lesson_minutes'] !== null ? (int) $validated['lesson_minutes'] : null;
        }

        $ctx = app(AuthContext::class);
        $result = app(LessonPackages::class)->edit($id, $changes, $ctx->userId, $ctx->role, ($validated['applies_to'] ?? 'CURRENT') === 'NEXT');

        return response()->json(['ok' => true] + $result);
    }

    /** POST /api/packages/{id}/top-up — a centre sells more lessons on a block still running. */
    public function topUp(Request $request, string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $validated = $request->validate([
            'lessons' => ['required', 'integer', 'min:1', 'max:200'],
            'lesson_price_minor' => ['required', 'integer', 'min:0'],
        ]);

        $ctx = app(AuthContext::class);
        $result = app(LessonPackages::class)->topUp($id, (int) $validated['lessons'], (int) $validated['lesson_price_minor'], $ctx->userId, $ctx->role);

        return response()->json(['ok' => true] + $result);
    }

    /** POST /api/packages/{id}/sync-lessons — repair/import lessons since the package start. */
    public function syncLessons(string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $ctx = app(AuthContext::class);
        $result = app(LessonPackages::class)->syncBackdatedLessons($id, $ctx->userId, $ctx->role);

        return response()->json($result);
    }

    /**
     * POST /api/packages/{id}/close — close a package early.
     *
     * A package that runs out closes itself; this is the owner ending one with hours still on it
     * (the student left, switched plan, or the terms changed). ON_COMPLETION packages bill
     * pro-rata for what was actually used, which is why this is a manage action and not a delete.
     *
     * `return_to_monthly` also puts the student back on the monthly clock — the exit that pairs
     * with {@see store()} putting them on the hour clock.
     */
    public function close(Request $request, string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $validated = $request->validate([
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
            'return_to_monthly' => ['sometimes', 'boolean'],
        ]);

        $ctx = app(AuthContext::class);
        $packages = app(LessonPackages::class);
        $studentId = (string) DB::table('lesson_packages')->where('id', $id)->value('student_id');

        // Closed and, when asked, settled as one: a refused refund leaves the block open.
        [$result, $settled] = DB::transaction(fn () => [
            $packages->complete($id, (string) ($validated['reason'] ?? 'CLOSED_EARLY'), $ctx->userId, $ctx->role),
            SettlementController::settleAfterClose($request, $id),
        ]);

        // The one way back to the monthly clock, offered at the moment an owner actually decides
        // a student is done buying blocks. Keeping it here rather than on the student's profile
        // is what makes the packages screen the whole story: every billing-mode decision, both
        // directions, happens where the packages are. It runs AFTER complete() on purpose —
        // returnToMonthly() refuses while a package is still open.
        $returned = false;
        if ($request->boolean('return_to_monthly') && $studentId !== '') {
            $returned = $packages->returnToMonthly($studentId, (string) $ctx->academyId, $ctx->userId, $ctx->role);
        }

        return response()->json([
            'ok' => true,
            'invoice_id' => $result['invoice_id'],
            'returned_to_monthly' => $returned,
            'settlement' => $settled,
        ]);
    }

    /** POST /api/packages/{id}/cancel — void a package opened by mistake (unused ones only). */
    public function cancel(Request $request, string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $validated = $request->validate([
            'note' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);

        $ctx = app(AuthContext::class);

        $settled = DB::transaction(function () use ($request, $id, $validated, $ctx) {
            app(LessonPackages::class)->cancel($id, $validated['note'] ?? null, $ctx->userId, $ctx->role);

            return SettlementController::settleAfterClose($request, $id);
        });

        return response()->json(['ok' => true, 'settlement' => $settled]);
    }

    /**
     * POST /api/packages/{id}/bill-overdraft — put a stranded overdraft on its own invoice.
     *
     * The overdraft of a block's last lesson is normally absorbed by the next block, which opens
     * itself when the last one runs out. This is the escape hatch for when nothing will absorb
     * it — the student left package billing, or the renewal was cancelled.
     */
    public function billOverdraft(string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $ctx = app(AuthContext::class);

        $invoiceId = app(LessonPackages::class)->billOverdraft($id, $ctx->userId, $ctx->role);

        if ($invoiceId === null) {
            abort(422, 'This package has no unbilled extra hours.');
        }

        return response()->json(['ok' => true, 'invoice_id' => $invoiceId], 201);
    }

    /**
     * POST /api/packages/{id}/set-aside {aside} — move an unpaid package off the Due list, or back.
     *
     * For a student who stopped without paying: the office chases them later and does not want the
     * row among the families it collects from daily. Nothing about the money changes — the bill and
     * the family's balance stay as they are, and the row sits on Due's "set aside" tab until paid.
     */
    public function setAside(Request $request, string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $aside = (bool) $request->validate(['aside' => ['required', 'boolean']])['aside'];
        $ctx = app(AuthContext::class);

        $package = DB::table('lesson_packages')->where('id', $id)->first(['id', 'academy_id', 'due_set_aside_at']);
        if ($package === null) {
            abort(404);
        }

        if (($package->due_set_aside_at !== null) !== $aside) {
            DB::table('lesson_packages')->where('id', $id)->update([
                'due_set_aside_at' => $aside ? now() : null,
                'updated_at' => now(),
            ]);

            Audit::log(
                $aside ? 'lesson_package.due_set_aside' : 'lesson_package.due_returned',
                'lesson_package',
                $id,
                (string) $package->academy_id,
                $ctx->userId,
                $ctx->role,
            );
        }

        return response()->json(['ok' => true, 'set_aside' => $aside]);
    }

    /**
     * POST /api/packages/{id}/bill-now — a block paid at the end whose family paid early: its bill
     * is raised now for the whole price and it becomes a block paid up front, so the desk can
     * record the payment on it ({@see LessonPackages::billNow()}).
     */
    public function billNow(string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $ctx = app(AuthContext::class);

        $invoiceId = DB::transaction(fn () => app(LessonPackages::class)->billNow($id, $ctx->userId, $ctx->role));

        return response()->json(['ok' => true, 'invoice_id' => $invoiceId], 201);
    }

    // =========================================================================
    // The ledger, by hand — add / correct / remove one lesson on this package
    // =========================================================================

    /**
     * GET /api/packages/{id}/available-lessons — attended lessons this package could still take.
     *
     * Everything the student has actually been taught which is not already sitting on some
     * package. Deliberately NOT filtered to the package's own date window: the commonest reason
     * to reach for this screen is that the window was wrong in the first place (a block sold
     * after the teaching started, a student moved onto package billing mid-month), so the owner
     * is shown the lessons and left to judge. A lesson on a bill that has been paid (even in
     * part) is still listed, but flagged `locked` — it cannot move.
     */
    public function availableLessons(string $id): JsonResponse
    {
        Gate::authorize('package.read');

        $package = DB::table('lesson_packages')->where('id', $id)->first();

        if ($package === null) {
            abort(404, 'Package not found.');
        }

        $rows = DB::table('sessions as sess')
            ->leftJoin('teachers as t', 't.id', '=', 'sess.teacher_id')
            ->leftJoin('lesson_package_credits as c', 'c.session_id', '=', 'sess.id')
            ->leftJoin('invoice_line_items as li', 'li.session_id', '=', 'sess.id')
            ->leftJoin('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->where('sess.student_id', $package->student_id)
            ->where('sess.status', 'ATTENDED')
            ->whereNull('c.id')
            ->orderByDesc('sess.scheduled_at_utc')
            ->limit(200)
            ->get([
                'sess.id', 'sess.scheduled_at_utc', 'sess.duration_minutes',
                't.full_name as teacher_name', 'li.invoice_id', 'i.status as invoice_status',
                'li.amount_minor', 'li.currency',
            ]);

        $packages = app(LessonPackages::class);
        $movable = $rows->pluck('invoice_id')->filter()->unique()
            ->mapWithKeys(fn ($invoiceId) => [(string) $invoiceId => $packages->canReleaseLessons((string) $invoiceId)]);

        $rows = $rows->map(fn ($s) => [
            'id' => (string) $s->id,
            'scheduled_at_utc' => Carbon::parse($s->scheduled_at_utc)->utc()->toIso8601String(),
            'duration_minutes' => (int) $s->duration_minutes,
            'teacher_name' => $s->teacher_name !== null ? (string) $s->teacher_name : null,
            'invoice_status' => $s->invoice_status !== null ? (string) $s->invoice_status : null,
            'amount_minor' => $s->amount_minor !== null ? (int) $s->amount_minor : null,
            'currency' => $s->currency !== null ? (string) $s->currency : null,
            // A bill with money on it is never rewritten, so its lesson cannot move onto a
            // package. Say so here rather than failing on submit. (Closed but unpaid moves.)
            'locked' => $s->invoice_id !== null && ! ($movable[(string) $s->invoice_id] ?? false),
        ]);

        return response()->json(['lessons' => $rows]);
    }

    /**
     * POST /api/packages/{id}/lessons — put a lesson on this package.
     *
     * Two shapes, one endpoint, because from the owner's side it is one intention ("this lesson
     * belongs on this block"):
     *   - `session_id`  → an existing attended lesson moves onto the package.
     *   - otherwise     → a lesson that was taught but never recorded is CREATED and marked
     *     attended first, then moves on. That is the "affect attendance too" half: the lesson
     *     becomes a real attended session with a teacher payout, not a decorative ledger row.
     *
     * The create path goes through {@see AttendanceService} rather than writing the row itself,
     * so the payout accrues and the billing hooks fire exactly as they would have on the day.
     */
    public function addLesson(Request $request, string $id): JsonResponse
    {
        Gate::authorize('package.manage');

        $package = DB::table('lesson_packages')->where('id', $id)->first();

        if ($package === null) {
            abort(404, 'Package not found.');
        }

        // Checked HERE and not only inside attachSession(): the create path below records real
        // attendance before anything is attached, so a package that cannot take the lesson has to
        // be refused before a session exists, or a failed add leaves a stray attended lesson.
        if ($package->status !== 'ACTIVE') {
            throw ValidationException::withMessages([
                'package_id' => ['Only an open package can take another lesson. / لا يمكن إضافة حصة إلا إلى باقة مفتوحة.'],
            ]);
        }

        $validated = $request->validate([
            'session_id' => ['sometimes', 'nullable', 'uuid'],
            'teacher_id' => ['sometimes', 'nullable', 'uuid'],
            'scheduled_at_utc' => ['sometimes', 'nullable', 'date'],
            'local_datetime' => ['sometimes', 'nullable', 'string'],
            'timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'duration_minutes' => ['sometimes', 'integer', 'min:1', 'max:600'],
        ]);

        $ctx = app(AuthContext::class);
        $packages = app(LessonPackages::class);
        $sessionId = $validated['session_id'] ?? null;
        $created = false;

        if ($sessionId === null) {
            $sessionId = $this->createAttendedLesson($package, $validated, $ctx);
            $created = true;
        }

        // Marking a just-created lesson attended may already have credited it — the student is on
        // package billing and this IS their open package. That is the happy path, not a clash, so
        // only attach when the automatic route did not already do it. This short-circuit is
        // deliberately limited to the lesson we just made: asking to attach an EXISTING lesson
        // that is already here is a mistake worth reporting, not a no-op worth hiding.
        $existing = $created
            ? DB::table('lesson_package_credits')->where('session_id', $sessionId)->first()
            : null;

        if ($existing !== null && (string) $existing->package_id === $id) {
            return response()->json([
                'ok' => true,
                'session_id' => $sessionId,
                'created' => $created,
                'minutes' => (int) $existing->minutes,
                'minutes_overdrawn' => (int) $existing->minutes_overdrawn,
                'invoice_id' => null,
            ], $created ? 201 : 200);
        }

        $result = $packages->attachSession($id, (string) $sessionId, $ctx->userId, $ctx->role);

        return response()->json([
            'ok' => true,
            'session_id' => $sessionId,
            'created' => $created,
        ] + $result, $created ? 201 : 200);
    }

    /**
     * PATCH /api/packages/{id}/lessons/{creditId} — correct how long a lesson actually ran.
     *
     * Length is the only thing about a recorded lesson that changes what a package is worth, and
     * it is never only the package's business: the same minutes are on the parent's invoice and
     * in the teacher's payout. So this delegates to {@see SessionDurationCorrection}, which moves
     * all three together or refuses — rather than editing the credit row and letting the three
     * ledgers drift. When it refuses (an issued invoice, a finalized payout) the reason comes
     * back as a validation message the owner can act on.
     */
    public function updateLesson(Request $request, string $id, string $creditId): JsonResponse
    {
        Gate::authorize('package.manage');

        $credit = DB::table('lesson_package_credits')
            ->where('id', $creditId)
            ->where('package_id', $id)
            ->first();

        if ($credit === null) {
            abort(404, 'That lesson is not on this package.');
        }

        $validated = $request->validate([
            'duration_minutes' => ['required', 'integer', 'min:1', 'max:600'],
        ]);

        $ctx = app(AuthContext::class);

        $impact = app(SessionDurationCorrection::class)->update(
            (string) $credit->session_id,
            (int) $validated['duration_minutes'],
            $ctx->userId,
            $ctx->role,
        );

        return response()->json(['ok' => true, 'impact' => $impact]);
    }

    /**
     * DELETE /api/packages/{id}/lessons/{creditId} — take a lesson back off this package.
     *
     * `rebill` is the whole decision and the caller must make it, because both answers are a
     * money decision: TRUE puts the lesson back on the parent's open invoice (the lesson happened,
     * someone pays for it), FALSE drops it entirely (it was never this student's lesson — the
     * shared sibling record, the mis-clicked attendance). Defaulting to TRUE is the conservative
     * half: it never silently loses revenue, and it is the reversible one.
     *
     * `pay_teacher` (default TRUE) is the teacher's half of the same decision. FALSE takes the
     * lesson off the teacher's open statement too, and needs payout.adjust on top of
     * package.manage.
     */
    public function removeLesson(Request $request, string $id, string $creditId): JsonResponse
    {
        Gate::authorize('package.manage');

        $validated = $request->validate([
            'rebill' => ['sometimes', 'boolean'],
            'pay_teacher' => ['sometimes', 'boolean'],
        ]);

        // Stopping a teacher's pay is a payroll decision, not a package one.
        $payTeacher = (bool) ($validated['pay_teacher'] ?? true);
        if (! $payTeacher) {
            Gate::authorize('payout.adjust');
        }

        $ctx = app(AuthContext::class);

        $result = app(LessonPackages::class)->detachCredit(
            $id,
            $creditId,
            (bool) ($validated['rebill'] ?? true),
            $ctx->userId,
            $ctx->role,
            $payTeacher,
        );

        return response()->json(['ok' => true] + $result);
    }

    /**
     * POST /api/packages/{id}/remind — send the payer a short WhatsApp reminder about this package,
     * and count it.
     *
     * What it says follows the package: money still due on its bill → a payment reminder with the
     * invoice link; a finished block that is paid and has no next block → a renewal reminder.
     * Anything else has nothing to remind about and is refused.
     *
     * It never goes through the WhatsApp gateway: it is handed back as a wa.me link that opens the
     * staff member's own WhatsApp with the message written, and they press send. A reminder about
     * money is a personal message from the academy, not an automated one. Every press counts — the
     * counter and the last date tell the next person on the case that the family has already been
     * chased, and how often.
     */
    public function remind(Request $request, string $id): JsonResponse
    {
        Gate::authorize('package.read');
        Gate::authorize('invoice.send_link');

        $validated = $request->validate([
            'locale' => ['sometimes', 'nullable', Rule::in(['ar', 'en'])],
        ]);

        $row = $this->baseQuery()->where('p.id', $id)->first();
        if ($row === null) {
            abort(404, 'Package not found.');
        }

        $presented = $this->present($row, $this->gapsFor([$id]));
        $kind = match (true) {
            $presented['outstanding_minor'] > 0 => PackageReminderMessage::PAYMENT,
            $presented['awaiting_next_package'] => PackageReminderMessage::RENEWAL,
            default => null,
        };

        if ($kind === null) {
            throw ValidationException::withMessages([
                'package' => ['Nothing to remind about: this package is paid and not waiting on a renewal. / لا يوجد ما يُذكَّر به: الباقة مدفوعة ولا تنتظر تجديدًا.'],
            ]);
        }

        // Who gets it: the guardian the bill is addressed to, else the student's guardian, else the
        // student. A package bill is addressed to the child (it never folds into the guardian's
        // invoice), so stopping at the invoice would message a child instead of the parent who pays.
        $payer = DB::table('lesson_packages as p')
            ->join('students as s', 's.id', '=', 'p.student_id')
            ->join('academies as a', 'a.id', '=', 'p.academy_id')
            ->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->leftJoin('guardians as gi', 'gi.id', '=', 'i.guardian_id')
            ->leftJoin('guardians as gs', 'gs.id', '=', 's.guardian_id')
            ->where('p.id', $id)
            ->first([
                'p.academy_id', 'p.student_id', 'a.name as academy_name', 'a.timezone as academy_timezone',
                'gi.id as invoice_guardian_id', 'gi.whatsapp_phone as invoice_guardian_phone',
                'gs.id as student_guardian_id', 'gs.whatsapp_phone as student_guardian_phone',
                's.whatsapp_phone as student_phone',
            ]);

        [$phone, $recipientKind, $recipientId] = match (true) {
            trim((string) $payer->invoice_guardian_phone) !== '' => [$payer->invoice_guardian_phone, 'GUARDIAN', $payer->invoice_guardian_id],
            trim((string) $payer->student_guardian_phone) !== '' => [$payer->student_guardian_phone, 'GUARDIAN', $payer->student_guardian_id],
            default => [$payer->student_phone, 'STUDENT', $payer->student_id],
        };
        $phone = trim((string) $phone);
        if ($phone === '') {
            throw ValidationException::withMessages([
                'phone' => ['No WhatsApp number on file for this student or their guardian. / لا يوجد رقم واتساب مسجّل للطالب أو ولي الأمر.'],
            ]);
        }

        $academyId = (string) $payer->academy_id;
        $url = $kind === PackageReminderMessage::PAYMENT && $row->invoice_token !== null
            ? AcademyUrl::invoice($academyId, (string) $row->invoice_token)
            : null;

        $message = PackageReminderMessage::build($kind, (string) ($validated['locale'] ?? 'ar'), [
            'academy' => (string) $payer->academy_name,
            'student' => (string) $row->student_name,
            'label' => (string) $row->label,
            'sequence_no' => $presented['sequence_no'],
            'minutes_total' => $presented['minutes_sold'],
            'minutes_remaining' => $presented['minutes_remaining'],
            'lesson_minutes' => $presented['lesson_minutes'] ?? null,
            'finished' => $row->status !== 'ACTIVE',
            // The day it ran out, in the academy's own calendar — what the family remembers.
            'finished_on' => $row->closed_at !== null
                ? Carbon::parse($row->closed_at)->setTimezone((string) ($payer->academy_timezone ?: 'UTC'))->toDateString()
                : null,
            'total_minor' => $presented['invoice_total_minor'],
            'paid_minor' => $presented['invoice_paid_minor'],
            'balance_minor' => $presented['outstanding_minor'],
            'currency' => (string) $row->currency,
            'url' => $url,
        ]);

        $send = [
            'transport' => 'DEEPLINK',
            'sent' => false,
            'deeplink' => app(WhatsAppSender::class)->deeplink($phone, $message),
        ];

        // Bound WITH its offset: a bare Carbon lands in timestamptz as a naive local time, read in
        // the database's own zone (Africa/Cairo), and the date shown on the card comes out hours off.
        $now = now();
        DB::table('lesson_packages')->where('id', $id)->update([
            'reminders_sent' => DB::raw('reminders_sent + 1'),
            'last_reminded_at' => $now->toIso8601String(),
            'updated_at' => $now->toIso8601String(),
        ]);
        $count = (int) DB::table('lesson_packages')->where('id', $id)->value('reminders_sent');

        $ctx = app(AuthContext::class);
        Audit::log('lesson_package.reminder_sent', 'lesson_package', $id, $academyId, $ctx->userId, $ctx->role, after: [
            'kind' => $kind,
            'phone' => $phone,
            'transport' => $send['transport'],
            'sent' => $send['sent'],
            'recipient_kind' => $recipientKind,
            'recipient_id' => (string) $recipientId,
            'reminders_sent' => $count,
        ]);

        return response()->json([
            'kind' => $kind,
            'phone' => $phone,
            'message' => $message,
            'transport' => $send['transport'],
            'sent' => $send['sent'],
            'deeplink' => $send['deeplink'],
            'reminders_sent' => $count,
            'last_reminded_at' => $now->utc()->toIso8601String(),
        ]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /**
     * A block tied to a subject counts only that subject's lessons (its timetable's teacher, else
     * the lesson's own) — a student taking two subjects saw both blocks claim every lesson.
     */
    private static function lessonOfSubject(string $alias): string
    {
        return "(p.teacher_id is null or (coalesce((select sc.teacher_id from schedules sc where sc.id = {$alias}.schedule_id), {$alias}.teacher_id) = p.teacher_id"
            // A lesson naming its subject is that subject's block's only.
            ." and ({$alias}.course is null or lower(trim({$alias}.course)) = lower(trim(coalesce(p.course, ''))))))";
    }

    /**
     * A running block's lessons since its first day that nobody has marked yet, as one aggregate
     * (`count(*)`, or their minutes). Marked, they come off this block, so its balance pays for them
     * before any upcoming lesson ({@see PackageLessonLog}, the same rule).
     */
    /**
     * The app's clock as a SQL literal with its offset — the test clock in tests, and never a naive
     * timestamp the session's own zone would shift. Built from Carbon, so it is only ever digits.
     */
    private static function nowSql(): string
    {
        return "'".now()->utc()->format('Y-m-d H:i:sP')."'::timestamptz";
    }

    private static function unmarkedSql(string $aggregate): string
    {
        return "(select {$aggregate} from sessions um where um.student_id = p.student_id"
            ." and um.status = 'SCHEDULED' and um.hidden_at is null and um.scheduled_at_utc < ".self::nowSql()
            ." and um.scheduled_at_utc >= (p.starts_on::timestamp at time zone coalesce((select ua.timezone from academies ua where ua.id = p.academy_id), 'UTC'))"
            .' and not exists (select 1 from lesson_package_credits uc where uc.session_id = um.id)'
            .' and '.self::lessonOfSubject('um').')';
    }

    private function baseQuery()
    {
        return DB::table('lesson_packages as p')
            ->join('students as s', 's.id', '=', 'p.student_id')
            // The family it belongs to — the Due page gathers a parent's children under one card.
            ->leftJoin('guardians as g', 'g.id', '=', 's.guardian_id')
            ->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->leftJoin('teachers as st', 'st.id', '=', 'p.teacher_id')
            ->select([
                'p.id', 'p.academy_id', 'p.student_id', 'p.label', 'p.minutes_total', 'p.lesson_minutes', 'p.minutes_consumed',
                'p.carried_over_minutes', 'p.minutes_overdrawn', 'p.price_minor', 'p.currency',
                'p.hourly_rate_minor', 'p.bill_timing', 'p.status', 'p.sequence_no',
                'p.starts_on', 'p.expires_on', 'p.invoice_id', 'p.overdraft_invoice_id',
                'p.closed_at', 'p.closed_reason', 'p.created_at',
                'p.reminders_sent', 'p.last_reminded_at', 'p.due_set_aside_at',
                'p.auto_renew', 'p.opened_automatically', 'p.next_terms', 'p.renewal_held_at', 'p.absorbed_overdraft_minutes', 'p.overdraft_absorbed_by',
                'p.teacher_id as subject_teacher_id', 'p.course as subject_course', 'st.full_name as subject_teacher_name',
                's.full_name as student_name',
                'g.id as guardian_id', 'g.full_name as guardian_name', 'g.whatsapp_phone as guardian_phone',
                'i.status as invoice_status', 'i.total_minor as invoice_total_minor',
                'i.amount_paid_minor as invoice_paid_minor', 'i.public_token as invoice_token',
                'i.paid_at as invoice_paid_at',
                'i.payment_method', 'i.payment_reason', 'i.payment_reference', 'i.payment_proof_path',
                'p.prepayment_id',
                DB::raw(Ledger::enabledFor((string) app(AuthContext::class)->academyId) ? 'false as can_undo_payment' : BillPayments::undoableSql('i').' as can_undo_payment'),
                // Blocks the family paid ahead and not used yet (PackagePrepayments), and the newest
                // such prepayment — the one a "take back" acts on.
                DB::raw('(select coalesce(sum(pp.blocks_total - pp.blocks_used), 0) from package_prepayments pp
                            where pp.student_id = p.student_id and pp.cancelled_at is null) as prepaid_blocks_left'),
                DB::raw('(select pp.id from package_prepayments pp
                            where pp.student_id = p.student_id and pp.cancelled_at is null and pp.blocks_used < pp.blocks_total
                            order by pp.created_at desc limit 1) as open_prepayment_id'),
            ])
            ->selectSub(
                DB::table('lesson_package_credits as pc')
                    ->selectRaw('count(*)')
                    ->whereColumn('pc.package_id', 'p.id'),
                'lesson_count',
            )
            ->selectSub(
                DB::table('lesson_packages as absorber')
                    ->select('absorber.sequence_no')
                    ->whereColumn('absorber.id', 'p.overdraft_absorbed_by'),
                'overdraft_absorbed_into',
            )
            ->selectSub(
                DB::table('sessions as upcoming')
                    ->selectRaw('count(*)')
                    ->whereColumn('upcoming.student_id', 'p.student_id')
                    ->whereIn('upcoming.status', ['SCHEDULED', 'RESCHEDULED'])
                    ->whereNull('upcoming.hidden_at')
                    ->whereRaw('upcoming.scheduled_at_utc >= '.self::nowSql())
                    ->whereRaw(self::lessonOfSubject('upcoming')),
                'upcoming_lesson_count',
            )
            // How many of those lessons this block's balance still covers. The timetable runs on
            // past the block's end (EnglishSpirit read "15 upcoming" as 15 left on a 9-left block),
            // so the card splits them. A lesson never splits: each one that starts with any balance
            // left lands on this block, so count while the minutes BEFORE it are under the balance.
            // The lessons since the block started that are still unmarked are paid first.
            ->selectRaw(self::unmarkedSql('count(*)').' as unmarked_count')
            ->selectSub(
                DB::query()
                    ->fromSub(
                        DB::table('sessions as covered')
                            ->selectRaw('coalesce(sum(covered.duration_minutes) over (order by covered.scheduled_at_utc, covered.id rows between unbounded preceding and 1 preceding), 0) as minutes_before')
                            ->whereColumn('covered.student_id', 'p.student_id')
                            ->whereIn('covered.status', ['SCHEDULED', 'RESCHEDULED'])
                            ->whereNull('covered.hidden_at')
                            ->whereRaw('covered.scheduled_at_utc >= '.self::nowSql())
                            ->whereRaw(self::lessonOfSubject('covered')),
                        'cov',
                    )
                    ->selectRaw('count(*)')
                    ->whereRaw('cov.minutes_before < greatest(0, p.minutes_total + p.carried_over_minutes - p.minutes_consumed - '.self::unmarkedSql('coalesce(sum(um.duration_minutes), 0)').')'),
                'upcoming_in_package_count',
            )
            ->selectSub(
                DB::table('sessions as next_session')
                    ->select('next_session.scheduled_at_utc')
                    ->whereColumn('next_session.student_id', 'p.student_id')
                    ->whereIn('next_session.status', ['SCHEDULED', 'RESCHEDULED'])
                    ->whereRaw('next_session.scheduled_at_utc >= '.self::nowSql())
                    ->whereRaw(self::lessonOfSubject('next_session'))
                    ->orderBy('next_session.scheduled_at_utc')
                    ->limit(1),
                'next_lesson_at',
            )
            // Who closed it by hand (the owner, a supervisor) — null when it ran out by itself.
            ->selectSub(
                DB::table('audit_log as al')
                    ->leftJoin('users as cu', 'cu.id', '=', 'al.actor_user_id')
                    ->select('cu.full_name')
                    ->whereColumn('al.academy_id', 'p.academy_id')
                    ->where('al.entity_type', 'lesson_package')
                    ->whereColumn('al.entity_id', 'p.id')
                    ->whereIn('al.action', ['lesson_package.completed', 'lesson_package.cancelled'])
                    ->orderByDesc('al.created_at')
                    ->limit(1),
                'closed_by_name',
            );
    }

    /**
     * The packages whose student ran out and is still on package billing with nothing open — and
     * what has been taught since: lessons, minutes and what they were billed, per currency.
     *
     * A package is in here when it is finished, it is the student's LATEST (so no next block has
     * been opened), and the student's subscription still says PER_PACKAGE (nobody moved them back
     * to monthly). Every lesson they take from then on is billed by the hour outside any package
     * ({@see LessonPackages::consume()} declines it), and those lines live on an invoice the
     * packages screen never showed — so a finished card read "next lesson tomorrow" with no hint
     * that the lesson would be billed somewhere else.
     *
     * "Since" is the invoice line's own created_at against the package's closed_at, not the lesson
     * date: a lesson taught before the block ran out but marked after it was billed outside it all
     * the same. Free trials are left out exactly as the backdated sync leaves them out.
     *
     * @param  list<string>|null  $packageIds  null = every such package in the academy.
     * @return array<string, array{lessons:int, minutes:int, amounts:list<array{currency:string, amount_minor:int}>}>
     */
    private function gapsFor(?array $packageIds): array
    {
        if ($packageIds === []) {
            return [];
        }

        $candidates = DB::table('lesson_packages as p')
            ->when($packageIds !== null, fn ($q) => $q->whereIn('p.id', $packageIds))
            ->where('p.status', '!=', 'ACTIVE')
            ->whereNotNull('p.closed_at')
            // A removed student is not "still being taught with no package".
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('students as rm_st')
                ->whereColumn('rm_st.id', 'p.student_id')->whereNotNull('rm_st.deleted_at'))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))
                ->from('lesson_packages as later')
                ->whereColumn('later.student_id', 'p.student_id')
                ->whereColumn('later.sequence_no', '>', 'p.sequence_no')
                ->whereRaw('later.teacher_id is not distinct from p.teacher_id'))
            ->whereExists(fn ($q) => $q->select(DB::raw(1))
                ->from('subscriptions as sub')
                ->whereColumn('sub.student_id', 'p.student_id')
                ->where('sub.status', 'ACTIVE')
                ->whereNull('sub.deleted_at')
                ->where('sub.price_basis', LessonPackages::BASIS))
            ->pluck('p.id')
            ->map(fn ($id) => (string) $id)
            ->all();

        if ($candidates === []) {
            return [];
        }

        $gaps = [];
        foreach ($candidates as $id) {
            $gaps[$id] = ['lessons' => 0, 'minutes' => 0, 'amounts' => []];
        }

        $lines = DB::table('invoice_line_items as li')
            ->join('lesson_packages as p', 'p.student_id', '=', 'li.student_id')
            ->join('sessions as sess', 'sess.id', '=', 'li.session_id')
            ->leftJoin('schedules as gsch', 'gsch.id', '=', 'sess.schedule_id')
            ->leftJoin('lesson_package_credits as credit', 'credit.session_id', '=', 'li.session_id')
            ->leftJoin('session_reports as report', 'report.session_id', '=', 'li.session_id')
            ->whereIn('p.id', $candidates)
            ->whereRaw('(p.teacher_id is null or coalesce(gsch.teacher_id, sess.teacher_id) = p.teacher_id)')
            ->whereRaw("(p.teacher_id is null or sess.course is null or lower(trim(sess.course)) = lower(trim(coalesce(p.course, ''))))")
            ->whereNull('credit.id')
            ->whereColumn('li.created_at', '>=', 'p.closed_at')
            ->whereRaw("coalesce((report.values->>'is_free_trial')::boolean, false) = false")
            ->groupBy('p.id', 'li.currency')
            ->orderBy('li.currency')
            ->selectRaw('p.id as package_id, li.currency, count(*) as lessons')
            ->selectRaw('coalesce(sum(sess.duration_minutes), 0) as minutes, coalesce(sum(li.amount_minor), 0) as amount_minor')
            ->get();

        foreach ($lines as $line) {
            $id = (string) $line->package_id;
            $gaps[$id]['lessons'] += (int) $line->lessons;
            $gaps[$id]['minutes'] += (int) $line->minutes;
            // Never summed across currencies — one entry per currency, as everywhere else here.
            $gaps[$id]['amounts'][] = [
                'currency' => trim((string) $line->currency),
                'amount_minor' => (int) $line->amount_minor,
            ];
        }

        return $gaps;
    }

    /**
     * Narrow a lesson_packages query (aliased `p`, invoices left-joined as `i`) to the packages
     * with money still owed on them — the SQL twin of the `due` flag in {@see present()}.
     */
    private function whereDue($query)
    {
        return self::due($query);
    }

    /**
     * The packages of the "Due" page for a reader outside it (the payments desk's assistant): money
     * still owed, not an open one of a removed student, not set aside by the office. Same aliases.
     */
    public static function onDueList(Builder $query): Builder
    {
        return self::due($query)->whereRaw(self::NOT_OPEN_OF_REMOVED)->whereNull('p.due_set_aside_at');
    }

    private static function due($query)
    {
        return $query->where(fn ($q) => $q
            ->where(fn ($unpaid) => $unpaid
                ->whereIn('i.status', self::UNPAID_INVOICE_STATUSES)
                ->whereRaw('i.total_minor > i.amount_paid_minor'))
            ->orWhere(fn ($unbilled) => $unbilled
                ->where('p.status', 'COMPLETED')
                ->whereNull('p.invoice_id')
                ->where('p.minutes_consumed', '>', 0))
            ->orWhere(fn ($overdraft) => $overdraft
                ->where('p.status', 'COMPLETED')
                ->where('p.minutes_overdrawn', '>', 0)
                ->whereNull('p.overdraft_invoice_id')
                ->whereNull('p.overdraft_absorbed_by')));
    }

    /**
     * What each student still owes on their EARLIER packages — the case where a new block was
     * opened before the last one was paid. Keyed by student; money per currency, never summed.
     *
     * Only the packages' own bills count, the same debt each finished card shows as "amount due",
     * so the open card and the finished card it points at can never disagree.
     *
     * @param  list<string>  $studentIds
     * @return array<string, array{packages:int, sequence_nos:list<int>, amounts:list<array{currency:string, amount_minor:int}>}>
     */
    private function previousUnpaidFor(array $studentIds): array
    {
        if ($studentIds === []) {
            return [];
        }

        $rows = DB::table('lesson_packages as p')
            ->join('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->whereIn('p.student_id', array_values(array_unique($studentIds)))
            ->where('p.status', '!=', 'ACTIVE')
            ->whereIn('i.status', self::UNPAID_INVOICE_STATUSES)
            ->whereRaw('i.total_minor > i.amount_paid_minor')
            ->groupBy('p.student_id', 'i.currency')
            ->orderBy('i.currency')
            ->selectRaw('p.student_id, i.currency, sum(i.total_minor - i.amount_paid_minor) as due_minor')
            ->selectRaw('json_agg(p.sequence_no order by p.sequence_no) as sequence_nos')
            ->get();

        $out = [];
        foreach ($rows as $row) {
            $student = (string) $row->student_id;
            $out[$student] ??= ['packages' => 0, 'sequence_nos' => [], 'amounts' => []];
            $numbers = array_map('intval', (array) json_decode((string) $row->sequence_nos, true));
            $out[$student]['sequence_nos'] = array_values(array_unique([...$out[$student]['sequence_nos'], ...$numbers]));
            sort($out[$student]['sequence_nos']);
            $out[$student]['packages'] = count($out[$student]['sequence_nos']);
            $out[$student]['amounts'][] = [
                'currency' => trim((string) $row->currency),
                'amount_minor' => (int) $row->due_minor,
            ];
        }

        return $out;
    }

    /**
     * The receipts that paid each package bill, newest first — on an academy kept by receipts
     * (docs/groups/01-ACCOUNTING.md) "mark paid" writes a receipt and leaves the invoice's own
     * payment columns empty, so this is where the method, reference, proof and number live. A
     * voided receipt paid nothing and is left out. `amount_minor` is what the receipt put on THIS
     * bill, not the receipt's whole amount (one receipt can pay several children's bills).
     *
     * @param  list<string>  $invoiceIds
     * @return array<string, list<array<string,mixed>>>
     */
    private function receiptsFor(array $invoiceIds): array
    {
        $invoiceIds = array_values(array_unique(array_map('strval', $invoiceIds)));
        if ($invoiceIds === []) {
            return [];
        }

        $academyId = app(AuthContext::class)->academyId;
        $rows = DB::table('receipt_allocations as ra')
            ->join('receipts as r', 'r.id', '=', 'ra.receipt_id')
            ->leftJoin('users as u', 'u.id', '=', 'r.received_by')
            ->whereIn('ra.invoice_id', $invoiceIds)
            ->whereNull('r.voided_at')
            ->groupBy('ra.invoice_id', 'r.id', 'u.full_name')
            ->orderByDesc('r.received_on')->orderByDesc('r.created_at')
            ->selectRaw('ra.invoice_id, r.id, r.number, r.currency, r.method, r.reference, r.note, r.source,
                r.received_on, r.proof_path, r.public_token, u.full_name as received_by_name,
                sum(ra.amount_minor) as amount_minor')
            ->get();

        $out = [];
        foreach ($rows as $r) {
            $out[(string) $r->invoice_id][] = [
                'id' => (string) $r->id,
                'number' => (string) $r->number,
                'amount_minor' => (int) $r->amount_minor,
                'currency' => trim((string) $r->currency),
                'method' => (string) $r->method,
                'reference' => $r->reference !== null ? (string) $r->reference : null,
                'note' => $r->note !== null ? (string) $r->note : null,
                'source' => (string) $r->source,
                'received_on' => (string) $r->received_on,
                'received_by_name' => $r->received_by_name !== null ? (string) $r->received_by_name : null,
                'proof_url' => $r->proof_path !== null ? "/api/receipts/{$r->id}/proof" : null,
                'public_url' => AcademyUrl::receipt($academyId, (string) $r->public_token),
            ];
        }

        return $out;
    }

    /**
     * GET /api/packages/lessons/{sessionId}/counting?counts=1&teacher_percent=50 — what setting a
     * cancelled lesson to count (or not) would do: which block it comes off or goes back to, the
     * lessons that move between blocks, a block re-opening, the teacher's salary line. Read only.
     */
    public function countingPreview(Request $request, string $sessionId, PackageLessonCounting $counting): JsonResponse
    {
        Gate::authorize('package.manage');

        $data = $request->validate([
            'counts' => ['required', 'boolean'],
            'teacher_percent' => ['nullable', 'integer', Rule::in(PackageLessonCounting::TEACHER_PERCENTS)],
            'status' => ['nullable', 'string', Rule::in(PackageLessonCounting::OUTCOMES)],
        ]);
        $session = $this->visibleLesson($sessionId);

        return response()->json($counting->preview($session, (bool) $data['counts'], isset($data['teacher_percent']) ? (int) $data['teacher_percent'] : null, $data['status'] ?? null));
    }

    /**
     * GET /api/packages/lessons/{sessionId}/delete — what deleting a lesson from a package's log
     * would do: the blocks that move (every one after it, down to the running one), the teacher's
     * line. Nothing is written.
     */
    public function lessonDeletePreview(string $sessionId, PackageLessonCounting $counting): JsonResponse
    {
        Gate::authorize('package.manage');
        Gate::authorize('session.delete');

        return response()->json($counting->deletePreview($this->visibleLesson($sessionId)));
    }

    /**
     * DELETE /api/packages/lessons/{sessionId} — delete a lesson from a package's log (Ahmed
     * 2026-11-26), even on an old block: off the package as if it never counted, every block after it
     * moving with it, off the teacher's salary (a sealed month corrected in place), and hidden.
     */
    public function destroyLesson(string $sessionId, PackageLessonCounting $counting): JsonResponse
    {
        Gate::authorize('package.manage');
        Gate::authorize('session.delete');

        $preview = $counting->deletePreview($this->visibleLesson($sessionId));
        if ($preview['teacher']['percent_after'] !== $preview['teacher']['percent_before'] && ($preview['teacher']['statement']['sealed'] ?? false)) {
            Gate::authorize('payout.adjust');
        }

        $ctx = app(AuthContext::class);

        return response()->json(['ok' => true] + $counting->delete($sessionId, (string) $ctx->userId, (string) $ctx->role));
    }

    /**
     * GET /api/packages/lessons/{sessionId}/move?to=next|previous — what moving a lesson across the
     * line between two packages would do, block by block ({@see PackageLessonMove}).
     */
    public function lessonMovePreview(Request $request, string $sessionId, PackageLessonMove $move): JsonResponse
    {
        Gate::authorize('package.manage');
        $to = $request->validate(['to' => ['required', Rule::in([PackageLessonMove::NEXT, PackageLessonMove::PREVIOUS])]])['to'];

        return response()->json($move->preview($this->visibleLesson($sessionId), (string) $to));
    }

    /**
     * POST /api/packages/lessons/{sessionId}/move — the last lesson of a finished package on to the
     * next one, or the first lesson of a package back to the finished one before it (Alrayan
     * 2026-11-30). The finished package's size follows; its price and the teacher's pay stay.
     */
    public function moveLesson(Request $request, string $sessionId, PackageLessonMove $move): JsonResponse
    {
        Gate::authorize('package.manage');
        $to = $request->validate(['to' => ['required', Rule::in([PackageLessonMove::NEXT, PackageLessonMove::PREVIOUS])]])['to'];
        $this->visibleLesson($sessionId);
        $ctx = app(AuthContext::class);

        return response()->json(['ok' => true] + $move->apply($sessionId, (string) $to, (string) $ctx->userId, (string) $ctx->role));
    }

    /** A lesson of this academy that has not been deleted, or 404. */
    private function visibleLesson(string $sessionId): object
    {
        $session = DB::table('sessions')->where('id', $sessionId)->whereNull('hidden_at')->first();
        if ($session === null) {
            abort(404, 'Lesson not found.');
        }

        return $session;
    }

    /**
     * POST /api/packages/lessons/{sessionId}/counting — set a cancelled lesson to count on the
     * student's package (or not) and what the teacher is paid of it (none / ¼ / ½ / whole); the
     * blocks and the salary are worked out again ({@see PackageLessonCounting}). The money half of a
     * cancellation needs `session.bill_override`; a teacher change on a sealed month, `payout.adjust`.
     */
    public function setCounting(Request $request, string $sessionId, PackageLessonCounting $counting): JsonResponse
    {
        Gate::authorize('package.manage');
        Gate::authorize('session.bill_override');

        $data = $request->validate([
            'counts' => ['required', 'boolean'],
            'teacher_percent' => ['nullable', 'integer', Rule::in(PackageLessonCounting::TEACHER_PERCENTS)],
            // The outcome corrected from the package log (Ahmed 2026-11-26); absent = only the counting.
            'status' => ['nullable', 'string', Rule::in(PackageLessonCounting::OUTCOMES)],
        ]);
        $session = $this->visibleLesson($sessionId);
        $teacherPercent = isset($data['teacher_percent']) ? (int) $data['teacher_percent'] : null;
        $status = $data['status'] ?? null;
        if ($status !== null && $status !== (string) $session->status) {
            Gate::authorize('session.mark_attendance');
        }

        $preview = $counting->preview($session, (bool) $data['counts'], $teacherPercent, $status);
        if ($preview['teacher']['percent_after'] !== $preview['teacher']['percent_before'] && ($preview['teacher']['statement']['sealed'] ?? false)) {
            Gate::authorize('payout.adjust');
        }

        $ctx = app(AuthContext::class);

        return response()->json(['ok' => true] + $counting->apply($sessionId, (bool) $data['counts'], $teacherPercent, (string) $ctx->userId, (string) $ctx->role, $status));
    }

    /**
     * POST /api/packages/prepay — pay ahead for one student or a whole family (Ahmed 2026-11-17):
     * each listed student's next `blocks` packages, and — with `include_current` — what their
     * running one still owes. One payment (method, reference, proof, the day it came in) for all of
     * it; all students or none. The renewals then open already paid ({@see PackagePrepayments}).
     */
    public function prepay(Request $request, PackagePrepayments $prepayments): JsonResponse
    {
        Gate::authorize('package.manage');
        Gate::authorize('invoice.mark_paid');

        $data = $request->validate([
            'students' => ['required', 'array', 'min:1', 'max:20'],
            'students.*.student_id' => ['required', 'uuid', 'distinct'],
            'students.*.blocks' => ['required', 'integer', 'min:1', 'max:'.PackagePrepayments::MAX_BLOCKS],
            'students.*.include_current' => ['sometimes', 'boolean'],
            'payment_method' => ['required', 'string', 'in:CASH,BANK_TRANSFER,OTHER'],
            'payment_reference' => ['nullable', 'string', 'max:255'],
            'payment_proof' => ['nullable', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:20480'],
            'paid_on' => ['nullable', 'date_format:Y-m-d'],
            'note' => ['nullable', 'string', 'max:500'],
        ]);

        $academyId = (string) app(AuthContext::class)->academyId;
        $timezone = (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC');
        $today = Carbon::now($timezone)->toDateString();
        $paidOn = $data['paid_on'] ?? $today;
        if ($paidOn > $today) {
            throw ValidationException::withMessages(['paid_on' => ['The payment date cannot be in the future. / تاريخ الدفع لا يمكن أن يكون في المستقبل.']]);
        }

        $proofPath = null;
        if ($request->hasFile('payment_proof')) {
            $proof = $request->file('payment_proof');
            $proofPath = $proof?->storeAs("package-prepayment-proofs/{$academyId}", Str::uuid().'.'.strtolower((string) ($proof->extension() ?: 'jpg')), 'local');
        }

        $payment = [
            'method' => (string) $data['payment_method'],
            'reference' => isset($data['payment_reference']) && trim((string) $data['payment_reference']) !== '' ? trim((string) $data['payment_reference']) : null,
            'proof_path' => is_string($proofPath) && $proofPath !== '' ? $proofPath : null,
            'note' => $data['note'] ?? null,
            'paid_on' => $paidOn,
        ];

        $results = DB::transaction(fn (): array => array_map(
            fn (array $row): array => $prepayments->prepay(
                (string) $row['student_id'],
                (int) $row['blocks'],
                (bool) ($row['include_current'] ?? false),
                $payment,
                app(AuthContext::class)->userId,
                app(AuthContext::class)->role,
            ),
            $data['students'],
        ));

        // What came in, per currency (never summed across currencies).
        $totals = [];
        foreach ($results as $r) {
            $totals[$r['currency']] = ($totals[$r['currency']] ?? 0) + $r['amount_minor'];
            if ($r['current_paid_minor'] > 0 && $r['current_currency'] !== null) {
                $totals[$r['current_currency']] = ($totals[$r['current_currency']] ?? 0) + $r['current_paid_minor'];
            }
        }

        return response()->json([
            'prepayments' => $results,
            'totals' => array_map(fn (string $c, int $a): array => ['currency' => $c, 'amount_minor' => $a], array_keys($totals), array_values($totals)),
        ], 201);
    }

    /** DELETE /api/packages/prepayments/{id} — take back the prepaid blocks not used yet. */
    public function cancelPrepayment(string $id, PackagePrepayments $prepayments): JsonResponse
    {
        Gate::authorize('package.manage');

        $prepayments->cancel($id, app(AuthContext::class)->userId, app(AuthContext::class)->role);

        return response()->json(['ok' => true]);
    }

    /**
     * Shape one row for the client. `minutes_remaining` is clamped at zero and the overdraw is
     * reported separately — "how much is left" and "how far past the end we went" are two
     * different questions and collapsing them into one signed number reads wrong on a progress bar.
     *
     * @param  array<string, array{lessons:int, minutes:int, amounts:list<array{currency:string, amount_minor:int}>}>  $gaps  {@see gapsFor()}
     * @param  array<string, array{packages:int, sequence_nos:list<int>, amounts:list<array{currency:string, amount_minor:int}>}>  $previous  {@see previousUnpaidFor()}
     * @param  array<string, list<array<string,mixed>>>  $receipts  {@see receiptsFor()}
     * @return array<string,mixed>
     */
    private function present(object $row, array $gaps = [], array $previous = [], array $receipts = []): array
    {
        $gap = $gaps[(string) $row->id] ?? null;
        $isActive = (string) $row->status === 'ACTIVE';
        $sold = (int) $row->minutes_total + (int) $row->carried_over_minutes;
        $consumed = (int) $row->minutes_consumed;
        $remaining = max(0, $sold - $consumed);
        $outstanding = $row->invoice_status !== null
            ? max(0, (int) $row->invoice_total_minor - (int) $row->invoice_paid_minor)
            : 0;

        // Money still owed on THIS package, whatever its status: its bill is unpaid, it was used but
        // never billed, or its overdraft is stranded. The rows of the Due page ({@see whereDue()} is
        // the same rule in SQL). A package opened today and not yet paid is due — payment is up
        // front, so "it just opened" is exactly when the money is expected.
        $due = (in_array((string) $row->invoice_status, self::UNPAID_INVOICE_STATUSES, true) && $outstanding > 0)
            || ($row->status === 'COMPLETED' && $row->invoice_id === null && $consumed > 0)
            || ($row->status === 'COMPLETED' && (int) $row->minutes_overdrawn > 0 && $row->overdraft_invoice_id === null && $row->overdraft_absorbed_by === null);

        // A finished package someone still has to follow up on — the rows behind the red badge on
        // "Finished packages" ({@see summary()} counts the same four conditions).
        $followUp = ! $isActive && (
            (in_array((string) $row->invoice_status, self::UNPAID_INVOICE_STATUSES, true) && $outstanding > 0)
            || ($row->status === 'COMPLETED' && $row->invoice_id === null && $consumed > 0)
            || ($row->status === 'COMPLETED' && (int) $row->minutes_overdrawn > 0 && $row->overdraft_invoice_id === null && $row->overdraft_absorbed_by === null)
            || ($gap !== null && $gap['lessons'] > 0)
        );

        return [
            'id' => (string) $row->id,
            'student_id' => (string) $row->student_id,
            'student_name' => (string) $row->student_name,
            'guardian_id' => $row->guardian_id !== null ? (string) $row->guardian_id : null,
            'guardian_name' => $row->guardian_name,
            'guardian_phone' => $row->guardian_phone,
            // A centre's block for one subject (null = any of the student's lessons).
            'subject' => $row->subject_teacher_id !== null ? [
                'teacher_id' => (string) $row->subject_teacher_id,
                'teacher_name' => $row->subject_teacher_name,
                'course' => $row->subject_course,
            ] : null,
            'label' => (string) $row->label,
            // Why this block's money is owed — a new subscription, a renewal, the hours used… ({@see PackagePurpose}).
            'purpose' => PackagePurpose::of($row),
            'sequence_no' => (int) $row->sequence_no,
            'status' => (string) $row->status,
            'bill_timing' => (string) $row->bill_timing,
            // Moved off the Due list by the office (the student stopped; chased later). Still owed.
            'set_aside_at' => ($row->due_set_aside_at ?? null) !== null ? Carbon::parse($row->due_set_aside_at)->utc()->toIso8601String() : null,
            'minutes_total' => (int) $row->minutes_total,
            // Sold in lessons of this length (null = in hours): the cards count lessons with it.
            'lesson_minutes' => isset($row->lesson_minutes) && $row->lesson_minutes !== null ? (int) $row->lesson_minutes : null,
            'carried_over_minutes' => (int) $row->carried_over_minutes,
            'minutes_sold' => $sold,
            'minutes_consumed' => $consumed,
            'minutes_remaining' => $remaining,
            'minutes_overdrawn' => (int) $row->minutes_overdrawn,
            'lesson_count' => (int) $row->lesson_count,
            'upcoming_lesson_count' => (int) $row->upcoming_lesson_count,
            // Of those, the ones this block still pays for — the rest fall to the next block (or bill
            // by the hour when nothing renews). A block counted in lessons covers whole lessons.
            'upcoming_in_package_count' => ! $isActive ? 0 : min(
                (int) $row->upcoming_lesson_count,
                LessonPackages::countsLessons((object) ['academy_id' => $row->academy_id, 'lesson_minutes' => $row->lesson_minutes])
                    ? max(0, intdiv($remaining, max(1, (int) $row->lesson_minutes)) - (int) ($row->unmarked_count ?? 0))
                    : (int) ($row->upcoming_in_package_count ?? 0),
            ),
            'next_lesson_at' => $row->next_lesson_at !== null ? Carbon::parse($row->next_lesson_at)->utc()->toIso8601String() : null,
            'percent_used' => $sold > 0 ? min(100, (int) round($consumed / $sold * 100)) : 0,
            'price_minor' => (int) $row->price_minor,
            'hourly_rate_minor' => (int) $row->hourly_rate_minor,
            'currency' => (string) $row->currency,
            'starts_on' => (string) $row->starts_on,
            'expires_on' => $row->expires_on !== null ? (string) $row->expires_on : null,
            'closed_at' => $row->closed_at !== null ? Carbon::parse($row->closed_at)->utc()->toIso8601String() : null,
            'closed_reason' => $row->closed_reason !== null ? (string) $row->closed_reason : null,
            'closed_by_name' => $row->status !== 'ACTIVE' && isset($row->closed_by_name) ? (string) $row->closed_by_name : null,
            'invoice_id' => $row->invoice_id !== null ? (string) $row->invoice_id : null,
            'invoice_status' => $row->invoice_status !== null ? (string) $row->invoice_status : null,
            'invoice_token' => $row->invoice_token !== null ? (string) $row->invoice_token : null,
            'invoice_total_minor' => $row->invoice_total_minor !== null ? (int) $row->invoice_total_minor : 0,
            'invoice_paid_minor' => $row->invoice_paid_minor !== null ? (int) $row->invoice_paid_minor : 0,
            'outstanding_minor' => $outstanding,
            // When the bill was settled in full — the date the Paid tab of Finished packages filters on.
            'paid_at' => $row->invoice_paid_at !== null ? Carbon::parse($row->invoice_paid_at)->utc()->toIso8601String() : null,
            'payment_method' => $row->payment_method !== null ? (string) $row->payment_method : null,
            'payment_reason' => $row->payment_reason !== null ? (string) $row->payment_reason : null,
            'payment_reference' => $row->payment_reference !== null ? (string) $row->payment_reference : null,
            'payment_proof_url' => $row->payment_proof_path !== null
                ? "/api/invoices/{$row->invoice_id}/payment-proof"
                : null,
            // The desk recorded this payment by hand and may take it back ({@see BillPayments::undo()}).
            'can_undo_payment' => (bool) ($row->can_undo_payment ?? false),
            // Receipts that paid this bill — accounting academies only; empty elsewhere.
            'receipts' => $row->invoice_id !== null ? ($receipts[(string) $row->invoice_id] ?? []) : [],
            'overdraft_billed' => $row->overdraft_invoice_id !== null,
            // The package # whose first minutes paid for this block's overdraft, instead of a bill.
            'overdraft_absorbed_into' => $row->overdraft_absorbed_into !== null ? (int) $row->overdraft_absorbed_into : null,
            // How many of THIS block's used minutes were the previous block's last lesson running over.
            'absorbed_overdraft_minutes' => (int) $row->absorbed_overdraft_minutes,
            'auto_renew' => (bool) $row->auto_renew,
            // Paid ahead: this block was settled from a prepayment, and how many more are prepaid.
            'prepaid' => isset($row->prepayment_id) && $row->prepayment_id !== null,
            'prepaid_blocks_left' => (int) ($row->prepaid_blocks_left ?? 0),
            'open_prepayment_id' => isset($row->open_prepayment_id) && $row->open_prepayment_id !== null ? (string) $row->open_prepayment_id : null,
            // New label / hours / price parked for the next renewal; null = it renews as it is.
            'next_terms' => $row->next_terms !== null ? json_decode((string) $row->next_terms, true) : null,
            'opened_automatically' => (bool) $row->opened_automatically,
            // The student's latest block, finished, and they are still on package billing: the
            // owner owes a decision — open the next block or move them back to monthly.
            'awaiting_next_package' => $gap !== null,
            // Pay first: this block's renewal waits until the family's package bills are paid.
            'renewal_held' => $gap !== null && $row->renewal_held_at !== null,
            // What has been taught since it ran out, billed by the hour outside any package.
            'gap' => $gap !== null && $gap['lessons'] > 0 ? $gap : null,
            'follow_up' => $followUp,
            'due' => $due,
            // An open block whose student still owes on an earlier one: it was opened before the
            // last one was paid. Null when nothing earlier is owed.
            'previous_unpaid' => $isActive ? ($previous[(string) $row->student_id] ?? null) : null,
            'reminders_sent' => (int) ($row->reminders_sent ?? 0),
            'last_reminded_at' => $row->last_reminded_at !== null ? Carbon::parse($row->last_reminded_at)->utc()->toIso8601String() : null,
            'created_at' => Carbon::parse($row->created_at)->utc()->toIso8601String(),
        ];
    }

    private function assertActiveTeacher(string $teacherId): void
    {
        if (DB::table('teachers')->where('id', $teacherId)->whereNull('deleted_at')->doesntExist()) {
            throw ValidationException::withMessages([
                'teacher_id' => ['Unknown or inactive teacher. / معلّم غير معروف أو غير نشط.'],
            ]);
        }
    }

    /**
     * One lesson per row, in the order the minutes were actually burned.
     *
     * `locked` answers "can this row still be touched" in the list rather than on submit, so the
     * UI can grey a control instead of offering an action that will fail. It is the same pair of
     * facts {@see SessionDurationCorrection} blocks on — an invoice that has left OPEN, a payout
     * that has been finalized — asked cheaply as a pair of exists-subqueries so the ledger stays
     * one query however long it gets.
     *
     * @return Collection<int, array<string,mixed>>
     */
    private function creditsFor(string $packageId)
    {
        return DB::table('lesson_package_credits as c')
            ->leftJoin('sessions as sess', 'sess.id', '=', 'c.session_id')
            ->leftJoin('teachers as t', 't.id', '=', 'sess.teacher_id')
            ->where('c.package_id', $packageId)
            ->orderBy('c.consumed_at')
            ->select([
                'c.id', 'c.session_id', 'c.minutes', 'c.minutes_overdrawn', 'c.amount_minor',
                'c.currency', 'c.description', 'c.consumed_at',
                'sess.scheduled_at_utc', 'sess.status as session_status',
                'sess.duration_minutes', 't.full_name as teacher_name',
            ])
            ->selectSub(
                DB::table('invoice_line_items as li')
                    ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
                    ->whereColumn('li.session_id', 'c.session_id')
                    ->where('i.status', '!=', 'OPEN')
                    ->selectRaw('1')
                    ->limit(1),
                'invoice_locked',
            )
            ->selectSub(
                DB::table('payout_line_items as pli')
                    ->join('payouts as po', 'po.id', '=', 'pli.payout_id')
                    ->whereColumn('pli.session_id', 'c.session_id')
                    ->whereNotNull('po.finalized_at')
                    ->selectRaw('1')
                    ->limit(1),
                'payout_locked',
            )
            ->get()
            ->map(fn ($c) => [
                'id' => (string) $c->id,
                'session_id' => $c->session_id !== null ? (string) $c->session_id : null,
                'minutes' => (int) $c->minutes,
                'minutes_overdrawn' => (int) $c->minutes_overdrawn,
                'amount_minor' => (int) $c->amount_minor,
                'currency' => (string) $c->currency,
                'description' => (string) $c->description,
                'consumed_at' => Carbon::parse($c->consumed_at)->utc()->toIso8601String(),
                'scheduled_at_utc' => $c->scheduled_at_utc !== null
                    ? Carbon::parse($c->scheduled_at_utc)->utc()->toIso8601String()
                    : null,
                'session_status' => $c->session_status !== null ? (string) $c->session_status : null,
                'duration_minutes' => $c->duration_minutes !== null ? (int) $c->duration_minutes : null,
                'teacher_name' => $c->teacher_name !== null ? (string) $c->teacher_name : null,
                'locked' => $c->invoice_locked !== null || $c->payout_locked !== null,
                'lock_reason' => $c->invoice_locked !== null
                    ? 'INVOICE_ISSUED'
                    : ($c->payout_locked !== null ? 'PAYOUT_FINALIZED' : null),
            ]);
    }

    /**
     * Record a lesson that was taught but never entered, and mark it attended.
     *
     * Ad-hoc on purpose — `schedule_id`, `slot_id` and `occurrence_local_date` all stay null — so
     * the timetable generator never adopts it, retimes it, or deletes it as a stale occurrence.
     *
     * @param  array<string,mixed>  $data
     */
    private function createAttendedLesson(object $package, array $data, AuthContext $ctx): string
    {
        $academyId = (string) $package->academy_id;

        if (($data['duration_minutes'] ?? null) === null) {
            throw ValidationException::withMessages([
                'duration_minutes' => ['How long was the lesson? / كم استغرقت الحصة؟'],
            ]);
        }

        $teacherId = $data['teacher_id'] ?? StudentTeachers::defaultFor((string) $package->student_id);

        if ($teacherId === null) {
            throw ValidationException::withMessages([
                'teacher_id' => ['No teacher given and the student has none assigned. / لم يتم تحديد معلّم ولا يوجد معلّم مسند للطالب.'],
            ]);
        }

        $this->assertActiveTeacher((string) $teacherId);

        $timezone = $this->academyTimezone($academyId); // the academy clock, whatever the device says
        $startUtc = $this->resolveInstant($data, $timezone);
        $sessionId = (string) Str::uuid();

        DB::table('sessions')->insert([
            'id' => $sessionId,
            'academy_id' => $academyId,
            'student_id' => $package->student_id,
            'teacher_id' => $teacherId,
            'schedule_id' => null,
            'slot_id' => null,
            'occurrence_local_date' => null,
            'scheduled_at_utc' => $startUtc->format('Y-m-d H:i:sP'),
            'duration_minutes' => (int) $data['duration_minutes'],
            'status' => 'SCHEDULED',
        ]);

        Audit::log('session.created', 'session', $sessionId, $academyId, $ctx->userId, $ctx->role, after: [
            'student_id' => (string) $package->student_id,
            'teacher_id' => (string) $teacherId,
            'scheduled_at_utc' => $startUtc->toIso8601String(),
            'duration_minutes' => (int) $data['duration_minutes'],
            'ad_hoc' => true,
            'source' => 'package_ledger',
        ]);

        $session = DB::table('sessions')->where('id', $sessionId)->first();

        app(AttendanceService::class)->record(
            $session,
            SessionStatus::Attended,
            null,
            $ctx->userId,
            $ctx->role,
        );

        return $sessionId;
    }
}
