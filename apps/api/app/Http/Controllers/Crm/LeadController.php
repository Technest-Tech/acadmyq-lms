<?php

declare(strict_types=1);

namespace App\Http\Controllers\Crm;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\Crm\AgentChange;
use App\Services\Crm\Inbox;
use App\Services\Crm\LeadCommissions;
use App\Support\Audit;
use App\Support\DataTable;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use App\Support\Phone;
use App\Support\TrialBooking;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * CRM / Leads (CRM module, entitled:crm). A prospective student is captured as a lead and
 * walked through one pipeline from first contact to first invoice:
 *
 *     NEW → CONTACTED → INTERESTED → TRIAL → SUBSCRIBED        (+ LOST from anywhere)
 *
 * Every touch lands on the lead's activity timeline (who, what, when) so a beginner on the
 * sales desk can always pick up where a colleague left off.
 *
 * The last two stages are not labels a card can simply be dragged onto — each one is backed by
 * a real record, and the server is what guarantees it:
 *
 *   • TRIAL      — booked through POST /leads/{id}/trial (teacher + instant + duration). That
 *                  writes a `trials` row linked to the lead, which is what puts the trial on the
 *                  academy calendar and into the trials statistics. A bare PATCH to TRIAL with
 *                  no trial behind it is refused.
 *   • SUBSCRIBED — reached only through POST /leads/{id}/convert, which links the real student
 *                  the lead became. That is what makes them appear on the Students page, so a
 *                  bare PATCH to SUBSCRIBED is refused too: the student details come first.
 *
 * Two capabilities gate the surface: `crm.read` (board, list, stats, timeline) and
 * `crm.manage` (add, move, note, book a trial, convert, delete). Both are OWNER-only by default
 * and meant to be delegated to sales/support staff through a custom role. RLS scopes every query
 * to the current academy.
 */
final class LeadController extends Controller
{
    use InteractsWithScheduling;

    private const STATUSES = ['NEW', 'CONTACTED', 'INTERESTED', 'TRIAL', 'SUBSCRIBED', 'LOST'];

    /** Durations the trial form offers; the DB accepts 1–600, this is the sane set. */
    private const TRIAL_DURATIONS = [15, 30, 45, 60, 90, 120];

    private const SOURCES = ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'REFERRAL', 'WALK_IN', 'PHONE', 'WEBSITE', 'OTHER'];

    /** Leads a board column holds at most — beyond this the list view is the right tool. */
    private const BOARD_COLUMN_CAP = 200;

    /** GET /api/crm/leads — the server-driven list view. */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('crm.read');

        $clock = Carbon::now($this->academyTimezone($this->currentAcademyId()));
        $today = $clock->toDateString();

        $query = DB::table('crm_leads as l')
            ->leftJoin('students as s', 's.id', '=', 'l.converted_student_id')
            ->whereNull('l.deleted_at')
            ->select([
                'l.id', 'l.full_name', 'l.whatsapp_phone', 'l.source', 'l.interested_in',
                'l.status', 'l.lost_reason', 'l.follow_up_at', 'l.converted_student_id',
                'l.created_at', 'l.prospect_name', 'l.prospect_age', 'l.follow_up_time', 'l.next_action', 'l.assignee_id',
                'l.payment_state', 'l.quote_minor', 'l.quote_currency', 'l.work_version', 'l.department', 'l.intake',
                's.full_name as student_name', DB::raw(LeadWork::stage().' as stage'),
            ]);

        $request->validate([
            'filter' => ['sometimes', 'array'],
            'filter.assignee' => ['sometimes', 'string', 'max:64'],
            'filter.status' => ['sometimes', 'string'],
            'filter.source' => ['sometimes', 'string'],
            'filter.due' => ['sometimes', 'string'],
            'filter.payment' => ['sometimes', 'string'],
            'filter.trial' => ['sometimes', 'string'],
            'filter.department' => ['sometimes', 'string', 'max:40'],
            'filter.waiting' => ['sometimes', 'string', Rule::in(LeadWork::CASES)],
            'filter.stage' => ['sometimes', 'string', Rule::in(LeadWork::STAGES)],
            'filter.campaign' => ['sometimes', 'string', 'max:255'],
            'filter.from' => ['sometimes', 'date_format:Y-m-d'],
            'filter.to' => ['sometimes', 'date_format:Y-m-d'],
        ]);
        $filters = $request->query('filter', []);
        LeadWork::scope($query, $this->sections());
        $section = $filters['department'] ?? '';
        if ($section === 'none') {
            $query->whereNull('l.department');
        } elseif ($section !== '') {
            $query->where('l.department', $section);
        }
        foreach (['status' => 'status', 'source' => 'source', 'payment' => 'payment_state'] as $key => $column) {
            $value = $filters[$key] ?? '';
            if ($value !== '') {
                $query->where('l.'.$column, strtoupper($value));
            }
        }
        // "Paid" lists the leads handed over and still waiting to be enrolled.
        if (strtoupper($filters['payment'] ?? '') === 'CONFIRMED') {
            $query->whereNull('l.converted_student_id');
        }
        $who = $filters['assignee'] ?? '';
        if ($who === 'none') {
            $query->whereNull('l.assignee_id');
        } elseif ($who !== '') {
            abort_unless(Str::isUuid($who), 422);
            $query->where('l.assignee_id', $who);
        }
        if (! empty($filters['trial'])) {
            $query->whereRaw("(select tr.status from trials tr where tr.lead_id=l.id and tr.deleted_at is null order by (tr.status='CANCELLED') asc, tr.scheduled_at_utc desc limit 1) = ?", [$filters['trial']]);
        }
        // The days a lead arrived on, on the academy's clock.
        if (! empty($filters['from'])) {
            $query->where('l.created_at', '>=', Carbon::parse($filters['from'], $clock->timezone)->startOfDay()->utc()->format('Y-m-d H:i:sP'));
        }
        if (! empty($filters['to'])) {
            $query->where('l.created_at', '<', Carbon::parse($filters['to'], $clock->timezone)->addDay()->startOfDay()->utc()->format('Y-m-d H:i:sP'));
        }
        $campaigns = (clone $query)->select([])->selectRaw("l.intake->>'campaign' as name, count(*) as leads")
            ->whereRaw("coalesce(l.intake->>'campaign', '') <> ''")->groupByRaw("l.intake->>'campaign'")
            ->orderByDesc('leads')->limit(40)->get();
        if (! empty($filters['campaign'])) {
            $query->whereRaw("l.intake->>'campaign' = ?", [$filters['campaign']]);
        }
        DataTable::search($query, (string) $request->query('search', ''), ['l.full_name', 'l.whatsapp_phone', 'l.interested_in', 'l.prospect_name', 's.full_name', "l.intake->>'city'", "l.intake->>'campaign'"]);
        // The tabs' numbers: everything the other filters leave, whichever tab is open.
        $stages = DB::query()->fromSub((clone $query)->select([])->selectRaw(LeadWork::stage().' as stage'), 'x')
            ->selectRaw('stage, count(*) as leads')->groupBy('stage')->pluck('leads', 'stage');
        $dueNow = LeadWork::due(clone $query, 'planned', $clock)->count();
        if (! empty($filters['stage'])) {
            $query->whereRaw(LeadWork::stage().' = ?', [$filters['stage']]);
        }
        $counts = [];
        $cases = [];
        if (! empty($filters['due'])) {
            // What each kind of waiting holds, whichever one is open.
            foreach (LeadWork::CASES as $case) {
                $cases[$case] = LeadWork::waiting(clone $query, $case, $clock)->count();
            }
        }
        if (! empty($filters['waiting'])) {
            LeadWork::waiting($query, $filters['waiting'], $clock);
        }
        if (! empty($filters['due'])) {
            foreach (['overdue', 'today', 'unscheduled', 'upcoming'] as $bucket) {
                $counts[$bucket] = LeadWork::due(clone $query, $bucket, $clock)->count();
            }
            LeadWork::due($query, $filters['due'], $clock);
            if ($filters['due'] === 'open' && str_starts_with((string) $request->query('sort'), 'follow_up')) {
                // Keep the overdue queue first, then recover undated leads before future work.
                $query->orderByRaw('case when l.follow_up_at < ? or (l.follow_up_at = ? and l.follow_up_time < ?) then 0 when l.follow_up_at is null then 1 else 2 end', [$today, $today, $clock->format('H:i')]);
            }
        }
        $result = DataTable::paginate($query, $request, [
            'idColumn' => 'l.id',
            'sortable' => [
                'created_at' => 'l.created_at',
                'time' => 'l.follow_up_time',
                'follow_up' => 'l.follow_up_at',
                'status' => 'l.status',
                'name' => 'l.full_name',
            ],
            'defaultSort' => '-created_at',
            'maxPageSize' => 500,
        ]);

        $result['rows'] = $result['rows']->map(fn (object $r): object => $this->presentLead($r));
        $this->attachTrials($result['rows']->all());
        $this->attachHistory($result['rows']->all());
        $result['today'] = $today;
        $result['stages'] = array_map('intval', $stages->all() + array_fill_keys(LeadWork::STAGES, 0));
        $result['due'] = $dueNow;
        $result['campaigns'] = $campaigns;
        $result['buckets'] = $counts;
        $result['cases'] = $cases;

        return response()->json($result);
    }

    /** GET /api/crm/leads/board — every open pipeline column in one payload. */
    public function board(): JsonResponse
    {
        Gate::authorize('crm.read');

        $today = $this->academyToday();

        $rows = DB::table('crm_leads as l')
            ->leftJoin('students as s', 's.id', '=', 'l.converted_student_id')
            ->whereNull('l.deleted_at')
            ->where(fn ($q) => LeadWork::scope($q, $this->sections()))
            ->orderByRaw('(l.follow_up_at is null) asc, l.follow_up_at asc, l.follow_up_time asc, l.created_at desc')
            ->get([
                'l.id', 'l.full_name', 'l.whatsapp_phone', 'l.source', 'l.interested_in',
                'l.status', 'l.lost_reason', 'l.follow_up_at', 'l.converted_student_id',
                'l.created_at', 'l.prospect_name', 'l.prospect_age', 'l.follow_up_time', 'l.next_action', 'l.assignee_id',
                'l.payment_state', 'l.quote_minor', 'l.quote_currency', 'l.work_version', 'l.department', 'l.intake',
                's.full_name as student_name', DB::raw(LeadWork::stage().' as stage'),
            ]);

        $this->attachTrials($rows->all());

        $columns = array_fill_keys(self::STATUSES, []);
        $counts = array_fill_keys(self::STATUSES, 0);
        foreach ($rows as $row) {
            $status = (string) $row->status;
            $counts[$status]++;
            if (count($columns[$status]) < self::BOARD_COLUMN_CAP) {
                $columns[$status][] = $this->presentLead($row);
            }
        }

        return response()->json([
            'columns' => $columns,
            'counts' => $counts,
            'today' => $today,
        ]);
    }

    /** GET /api/crm/leads/summary — headline stats for the page. */
    public function summary(): JsonResponse
    {
        Gate::authorize('crm.read');

        $today = $this->academyToday();
        $sections = $this->sections();
        $base = fn () => LeadWork::scope(DB::table('crm_leads')->whereNull('deleted_at'), $sections, 'department');

        $byStatus = $base()
            ->select('status', DB::raw('count(*) as c'))
            ->groupBy('status')
            ->pluck('c', 'status');

        $counts = [];
        foreach (self::STATUSES as $status) {
            $counts[strtolower($status)] = (int) ($byStatus[$status] ?? 0);
        }

        $clock = Carbon::now($this->academyTimezone($this->currentAcademyId()));
        $queue = LeadWork::scope(DB::table('crm_leads as l')->whereNull('l.deleted_at'), $sections);
        $dueToday = LeadWork::due(clone $queue, 'today', $clock)->count();
        $overdue = LeadWork::due(clone $queue, 'overdue', $clock)->count();

        // Conversion rate over leads that reached an outcome: subscribed ÷ (subscribed + lost).
        $resolved = $counts['subscribed'] + $counts['lost'];
        $conversionRate = $resolved > 0 ? round(($counts['subscribed'] / $resolved) * 100) : 0;

        return response()->json($counts + [
            'total' => array_sum($counts),
            // "Open" is every lead still being worked — a booked trial very much included.
            'open' => LeadWork::open(clone $queue)->count(),
            'due_today' => $dueToday,
            'overdue' => $overdue,
            'conversion_rate' => $conversionRate,
            'today' => $today,
        ]);
    }

    /** POST /api/crm/leads — capture a new lead. */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('crm.manage');

        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'prospect_age' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:120'],
            'prospect_name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'full_name' => ['required', 'string', 'max:255'],
            'whatsapp_phone' => ['sometimes', 'nullable', 'string', 'max:32'],
            'source' => ['required', Rule::in(self::SOURCES)],
            'interested_in' => ['sometimes', 'nullable', 'string', 'max:255'],
            'follow_up_time' => ['sometimes', 'nullable', 'date_format:H:i'],
            'follow_up_at' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'note' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'department' => ['sometimes', 'nullable', 'string', 'max:40'],
        ]);
        $department = $this->sectionFor($academyId, $data['department'] ?? null, array_key_exists('department', $data));

        $phone = Phone::normalize($data['whatsapp_phone'] ?? null, 'whatsapp_phone');
        LeadWork::checkPhone($academyId, $phone);
        $clock = Carbon::now($this->academyTimezone($academyId));
        $initial = LeadWork::schedule('REPLY', $clock);
        if (isset($data['follow_up_at'])) {
            $initial['follow_up_at'] = $data['follow_up_at'];
            $initial['follow_up_time'] = $data['follow_up_time'] ?? null;
        }
        $leadId = (string) Str::uuid();
        DB::table('crm_leads')->insert([
            'id' => $leadId,
            'academy_id' => $academyId,
            'full_name' => trim($data['full_name']),
            'whatsapp_phone' => $phone,
            'prospect_age' => $data['prospect_age'] ?? null,
            'prospect_name' => $data['prospect_name'] ?? null,
            'department' => $department,
            'source' => $data['source'],
            'interested_in' => $data['interested_in'] ?? null,
            ...$initial,
            'created_by' => $this->ctx()->userId,
        ]);

        $this->logActivity($academyId, $leadId, LeadTimeline::CREATED, meta: $initial);
        if (! empty($data['note'])) {
            $this->logActivity($academyId, $leadId, LeadTimeline::NOTE, body: $data['note']);
        }

        Audit::log('crm_lead.create', 'crm_lead', $leadId, $academyId, $this->ctx()->userId, $this->ctx()->role, after: [
            'full_name' => $data['full_name'],
            'source' => $data['source'],
            ...$initial,
        ]);

        return response()->json(['leadId' => $leadId], 201);
    }

    /** GET /api/crm/leads/{id} — one lead plus its full activity timeline. */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('crm.read');

        $lead = DB::table('crm_leads as l')
            ->leftJoin('students as s', 's.id', '=', 'l.converted_student_id')
            ->where('l.id', $id)
            ->whereNull('l.deleted_at')
            ->first([
                'l.id', 'l.full_name', 'l.whatsapp_phone', 'l.source', 'l.interested_in',
                'l.status', 'l.lost_reason', 'l.follow_up_at', 'l.converted_student_id',
                'l.created_at', 'l.prospect_name', 'l.prospect_age', 'l.follow_up_time', 'l.next_action', 'l.assignee_id',
                'l.payment_state', 'l.quote_minor', 'l.quote_currency', 'l.work_version', 'l.department', 'l.intake',
                's.full_name as student_name', DB::raw(LeadWork::stage().' as stage'),
            ]);
        if ($lead === null || ! LeadWork::sees($this->sections(), $lead->department)) {
            abort(404, 'Lead not found.');
        }

        $activities = DB::table('crm_lead_activities as a')
            ->leftJoin('users as u', 'u.id', '=', 'a.created_by')
            ->where('a.lead_id', $id)
            ->orderByDesc('a.created_at')->orderByDesc('a.id')
            ->get(['a.id', 'a.type', 'a.body', 'a.meta', 'a.created_at', 'u.full_name as author_name'])
            ->map(fn (object $a): object => $this->presentActivity($a));

        $presented = $this->presentLead($lead);
        $this->attachTrials([$presented]);
        $this->attachHistory([$presented]);

        return response()->json([
            'lead' => $presented,
            'activities' => $activities,
            'today' => $this->academyToday(),
        ]);
    }

    /** PATCH /api/crm/leads/{id} — edit details, move status, or (re)set the follow-up. */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');

        $academyId = $this->currentAcademyId();
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null || ! LeadWork::sees($this->sections(), $lead->department)) {
            abort(404, 'Lead not found.');
        }
        $this->checkEditor($lead);
        if ($lead->converted_student_id !== null) {
            throw ValidationException::withMessages(['status' => ['A converted lead can no longer be changed.']]);
        }

        $data = $request->validate([
            'version' => ['sometimes', 'integer', 'min:0'],
            'prospect_age' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:120'],
            'prospect_name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'full_name' => ['sometimes', 'string', 'max:255'],
            'whatsapp_phone' => ['sometimes', 'nullable', 'string', 'max:32'],
            'source' => ['sometimes', Rule::in(self::SOURCES)],
            'interested_in' => ['sometimes', 'nullable', 'string', 'max:255'],
            'status' => ['sometimes', Rule::in(self::STATUSES)],
            'lost_reason' => ['sometimes', 'nullable', 'string', 'max:500'],
            'follow_up_time' => ['sometimes', 'nullable', 'date_format:H:i'],
            'follow_up_at' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'department' => ['sometimes', 'nullable', 'string', 'max:40'],
        ]);
        if (array_key_exists('department', $data)) {
            // Passing a lead to the other section is allowed: "this one speaks English".
            $data['department'] = $this->sectionFor($academyId, $data['department'], true, anySection: true);
        }

        if (isset($data['version'])) {
            abort_if((int) $data['version'] !== $lead->work_version, 409, 'CRM_STALE');
        }
        // A rep moves a lead by what she did (a logged result, a booked trial, an enrolment), so the
        // stage always has its reason. Setting the stage by hand is the manager's correction.
        if (isset($data['status']) && $data['status'] !== $lead->status && ! in_array($this->ctx()->role, LeadWork::MANAGERS, true)) {
            abort(403, 'CRM_MANAGER_ONLY');
        }
        if (array_key_exists('whatsapp_phone', $data)) {
            $data['whatsapp_phone'] = Phone::normalize($data['whatsapp_phone'], 'whatsapp_phone');
            if ($data['whatsapp_phone'] !== $lead->whatsapp_phone) {
                LeadWork::checkPhone($academyId, $data['whatsapp_phone'], $id);
            }
        }

        // The two backed stages are not reachable by a bare status write — each needs its record
        // first. Dragging a card is allowed to ASK for the details (the UI opens the right form);
        // it is never allowed to skip them.
        $target = $data['status'] ?? null;
        if ($target === 'SUBSCRIBED') {
            throw ValidationException::withMessages([
                'status' => ['Add the student details first — subscribing a lead creates their student record.'],
            ]);
        }
        if ($target === 'TRIAL' && ! $this->hasLiveTrial($id)) {
            throw ValidationException::withMessages([
                'status' => ['Book the trial first — a lead only reaches this stage with a trial on the calendar.'],
            ]);
        }

        if (array_key_exists('follow_up_at', $data) && ! $data['follow_up_at']) {
            unset($data['follow_up_at'], $data['follow_up_time']);
        }
        if (! empty($data['follow_up_time']) && empty($data['follow_up_at']) && ! $lead->follow_up_at) {
            throw ValidationException::withMessages(['follow_up_at' => ['CRM_FUTURE_REQUIRED']]);
        }
        $after = [];
        $before = [];
        foreach (['full_name', 'whatsapp_phone', 'source', 'interested_in', 'status', 'lost_reason', 'follow_up_at', 'follow_up_time', 'prospect_name', 'prospect_age', 'department'] as $field) {
            if (! array_key_exists($field, $data)) {
                continue;
            }
            $new = is_string($data[$field]) ? trim($data[$field]) : $data[$field];
            if ($field === 'follow_up_time' && $new === substr((string) $lead->follow_up_time, 0, 5)) {
                continue;
            }
            if ((string) $new !== (string) $lead->{$field}) {
                $before[$field] = $lead->{$field};
                $after[$field] = $new === '' && $field !== 'full_name' ? null : $new;
            }
        }

        // A lost reason only makes sense on a LOST lead; leaving LOST clears it.
        $newStatus = $after['status'] ?? (string) $lead->status;
        if ($newStatus !== 'LOST' && ($lead->lost_reason !== null || isset($after['lost_reason']))) {
            $before['lost_reason'] = $lead->lost_reason;
            $after['lost_reason'] = null;
        }

        if (array_key_exists('department', $after) && $lead->assignee_id !== null && $after['department'] !== null
            && ! isset(LeadWork::team($academyId, $after['department'])[$lead->assignee_id])) {
            // The new section takes it from here: nobody outside it keeps the lead.
            $after['assignee_id'] = null;
        }
        if (isset($after['status']) && $newStatus === 'LOST') {
            $after['follow_up_at'] = $after['follow_up_time'] = $after['next_action'] = null;
            if ($lead->payment_state === 'PENDING') {
                $after['payment_state'] = null;
            }
        } elseif (isset($after['status']) && ! $lead->follow_up_at && ! isset($after['follow_up_at'])) {
            $after += LeadWork::schedule('CONTACT', Carbon::now($this->academyTimezone($academyId)));
        }
        if (isset($after['status']) && $newStatus !== 'LOST' && ! $lead->payment_state) {
            $after['next_action'] = match ($newStatus) {
                'NEW' => 'REPLY', 'INTERESTED' => 'DECISION', 'TRIAL' => null, default => 'CONTACT',
            };
        }
        if ($after === []) {
            return response()->json(['ok' => true, 'changed' => []]);
        }

        DB::table('crm_leads')->where('id', $id)->update($after + (isset($after['status']) ? ['no_reply' => false] : [])
            + ['updated_at' => now(), 'work_version' => $lead->work_version + 1]);

        if (($after['status'] ?? null) === 'TRIAL') {
            $trialId = DB::table('trials')->where('lead_id', $id)->whereNull('deleted_at')->where('status', '!=', 'CANCELLED')->orderByDesc('scheduled_at_utc')->value('id');
            if ($trialId) {
                LeadWork::trial($academyId, $id, $trialId, $this->ctx()->userId);
            }
        }
        if (isset($after['status'])) {
            $this->logActivity($academyId, $id, LeadTimeline::STATUS_CHANGE, meta: [
                'from' => (string) $lead->status,
                'to' => (string) $after['status'],
                'lost_reason' => $after['status'] === 'LOST' ? ($after['lost_reason'] ?? $lead->lost_reason) : null,
            ]);
        }
        if (array_key_exists('follow_up_at', $after) || isset($after['follow_up_time'])) {
            $this->logActivity($academyId, $id, LeadTimeline::FOLLOW_UP_SET, meta: [
                'follow_up_at' => array_key_exists('follow_up_at', $after) ? $after['follow_up_at'] : $lead->follow_up_at,
                'follow_up_time' => $after['follow_up_time'] ?? $lead->follow_up_time,
            ]);
        }

        Audit::log('crm_lead.update', 'crm_lead', $id, $academyId, $this->ctx()->userId, $this->ctx()->role, after: $after, before: $before);

        return response()->json(['ok' => true, 'changed' => array_keys($after)]);
    }

    /**
     * POST /api/crm/leads/{id}/agent/{action}/undo — take back a change the WhatsApp assistant made
     * to this lead, from the lead's own history.
     */
    public function undoAgent(string $id, string $action): JsonResponse
    {
        Gate::authorize('crm.manage');

        $academyId = $this->currentAcademyId();
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null || ! LeadWork::sees($this->sections(), $lead->department)) {
            abort(404, 'Lead not found.');
        }
        $this->checkEditor($lead);
        $row = DB::table('crm_agent_actions')->where('id', $action)->where('academy_id', $academyId)
            ->whereRaw('lead_ids @> ?::jsonb', [json_encode([$id])])->lockForUpdate()->first();
        abort_if($row === null || ! AgentChange::undoable($row), 404, 'CRM_NOTHING_TO_UNDO');
        abort_unless(DB::transaction(fn (): bool => AgentChange::undo($academyId, $row, $this->ctx()->userId, $this->ctx()->role)), 409, 'CRM_CHANGED_SINCE');

        return response()->json(['ok' => true]);
    }

    /** POST /api/crm/leads/{id}/notes — append a note to the timeline (allowed even after convert). */
    public function addNote(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');

        $academyId = $this->currentAcademyId();
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->first(['id', 'department']);
        if ($lead === null || ! LeadWork::sees($this->sections(), $lead->department)) {
            abort(404, 'Lead not found.');
        }

        $data = $request->validate([
            'body' => ['required', 'string', 'max:2000'],
        ]);

        $activityId = $this->logActivity($academyId, $id, LeadTimeline::NOTE, body: trim($data['body']));

        $activity = DB::table('crm_lead_activities as a')
            ->leftJoin('users as u', 'u.id', '=', 'a.created_by')
            ->where('a.id', $activityId)
            ->first(['a.id', 'a.type', 'a.body', 'a.meta', 'a.created_at', 'u.full_name as author_name']);

        return response()->json(['activity' => $this->presentActivity($activity)], 201);
    }

    /**
     * POST /api/crm/leads/{id}/convert — link the lead to the real student it became, i.e. the
     * SUBSCRIBED stage. The student is created first via the normal student flow (POST /students)
     * so every required detail is collected by the one form that owns them; this endpoint records
     * the linkage. Any trial the lead sat in is adopted by that student too, so the person's
     * history survives the moment they stop being a prospect. Already-converted leads are
     * rejected.
     */
    public function convert(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');

        $academyId = $this->currentAcademyId();
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null || ! LeadWork::sees($this->sections(), $lead->department)) {
            abort(404, 'Lead not found.');
        }
        $this->checkEditor($lead);
        if ($lead->converted_student_id !== null) {
            throw ValidationException::withMessages(['lead' => ['This lead has already been converted.']]);
        }

        $data = $request->validate([
            'student_id' => ['required', 'uuid'],
        ]);
        if (DB::table('students')->where('id', $data['student_id'])->whereNull('deleted_at')->doesntExist()) {
            throw ValidationException::withMessages(['student_id' => ['Unknown or inactive student.']]);
        }

        DB::table('crm_leads')->where('id', $id)->update([
            'converted_student_id' => $data['student_id'],
            'status' => 'SUBSCRIBED',
            'work_version' => $lead->work_version + 1,
            ...($lead->payment_state === 'PENDING' ? [] : ['next_action' => null, 'follow_up_at' => null, 'follow_up_time' => null]),
            'lost_reason' => null,
            'updated_at' => now(),
        ]);

        // The trials this lead sat in belong to the student now — the trials page and the
        // student's own history should both name a person, not a ghost prospect.
        DB::table('trials')
            ->where('lead_id', $id)
            ->whereNull('student_id')
            ->whereNull('deleted_at')
            ->update(['student_id' => $data['student_id'], 'updated_at' => now()]);

        $this->logActivity($academyId, $id, LeadTimeline::CONVERTED, meta: ['student_id' => $data['student_id']]);

        Audit::log('crm_lead.convert', 'crm_lead', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['converted_student_id' => $data['student_id'], 'status' => 'SUBSCRIBED'],
            before: ['status' => $lead->status]);

        return response()->json(['ok' => true, 'studentId' => $data['student_id']]);
    }

    /**
     * POST /api/crm/leads/{id}/trial — move a lead into the TRIAL stage by actually booking one.
     *
     * This is the CRM's own write path into `trials` (gated by entitled:crm + crm.manage), not a
     * call into the Trials module — a sales desk that can work leads can book the taster that
     * sells them, without needing the trials capability of its own. The row it writes is the same
     * row the Trials module writes (one writer: {@see TrialBooking}), so the booking lands on the
     * calendar, in the trials pipeline and in the trials statistics the moment it is made.
     *
     * Conflicts and out-of-hours slots come back as WARNINGS, never a block (§3.7): the academy
     * knows things the roster does not.
     */
    public function bookTrial(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');

        $academyId = $this->currentAcademyId();
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null || ! LeadWork::sees($this->sections(), $lead->department)) {
            abort(404, 'Lead not found.');
        }
        $this->checkEditor($lead);
        if ($lead->converted_student_id !== null) {
            throw ValidationException::withMessages([
                'lead' => ['This lead is already a student — book their lessons from the calendar.'],
            ]);
        }
        $paid = $lead->payment_state === 'CONFIRMED';
        if ($paid && ! in_array($this->ctx()->role, LeadWork::MANAGERS, true)) {
            throw ValidationException::withMessages(['lead' => ['CRM_INVALID_RESULT']]);
        }

        $data = $request->validate([
            'teacher_id' => ['required', 'uuid'],
            'scheduled_at_utc' => ['sometimes', 'nullable', 'date'],
            'local_datetime' => ['sometimes', 'nullable', 'string'],
            'timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'student_timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'duration_minutes' => ['required', 'integer', 'min:1', 'max:600'],
            'notes' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'replace' => ['sometimes', 'boolean'],
        ]);

        $timezone = $this->academyTimezone($academyId); // the academy clock, whatever the device says
        $startUtc = $this->resolveInstant($data, $timezone);
        $duration = (int) $data['duration_minutes'];

        // A trial still to come is being moved, not joined by a second one.
        $moved = ($data['replace'] ?? false)
            ? DB::table('trials')->where('lead_id', $id)->whereNull('deleted_at')->where('status', 'SCHEDULED')
                ->where('scheduled_at_utc', '>', Carbon::now()->utc()->format('Y-m-d H:i:sP'))->pluck('id')->all()
            : [];

        $trialId = TrialBooking::book($academyId, [
            'teacher_id' => $data['teacher_id'],
            'lead_id' => $id,
            // The trial carries a snapshot of the contact details so the teacher taking it, and
            // the trials page, can read them without joining back to the CRM.
            'lead_name' => $lead->full_name,
            'lead_whatsapp' => $lead->whatsapp_phone,
            'timezone' => $timezone,
            'student_timezone' => $data['student_timezone'] ?? null,
            'duration_minutes' => $duration,
            'outcome_notes' => $data['notes'] ?? null,
        ], $startUtc, $this->ctx()->userId, $this->ctx()->role);

        // Only once the new one is in: a booking that was refused must leave the old one standing.
        DB::table('trials')->whereIn('id', $moved)->update(['status' => 'CANCELLED', 'updated_at' => now()]);
        foreach ($moved as $old) {
            Audit::log('trial.cancel', 'trial', (string) $old, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['status' => 'CANCELLED'], before: ['status' => 'SCHEDULED']);
        }

        $teacherName = (string) DB::table('teachers')->where('id', $data['teacher_id'])->value('full_name');

        // Booking a trial IS the move into the stage — including for a lead someone had written
        // off, which a booked trial revives.
        if ((string) $lead->status !== 'TRIAL') {
            DB::table('crm_leads')->where('id', $id)->update([
                'status' => 'TRIAL',
                'lost_reason' => null,
                'updated_at' => now(),
            ]);
            $this->logActivity($academyId, $id, LeadTimeline::STATUS_CHANGE, meta: [
                'from' => (string) $lead->status,
                'to' => 'TRIAL',
                'lost_reason' => null,
            ]);
        }

        // The booking is where the lead stands now, and whoever booked it follows it.
        $moves = ['no_reply' => false];
        if ($lead->payment_state !== null) {
            $moves['payment_state'] = null;
        }
        if ($paid) {
            LeadCommissions::voidFor($id, $academyId, (string) $this->ctx()->userId, (string) $this->ctx()->role);
        }
        if ($lead->assignee_id === null && ! in_array($this->ctx()->role, LeadWork::MANAGERS, true)) {
            $moves['assignee_id'] = $this->ctx()->userId;
        }
        DB::table('crm_leads')->where('id', $id)->update($moves);

        $this->logActivity($academyId, $id, LeadTimeline::TRIAL_BOOKED, body: $data['notes'] ?? null, meta: [
            'trial_id' => $trialId,
            'teacher_id' => (string) $data['teacher_id'],
            'teacher_name' => $teacherName,
            'scheduled_at_utc' => $startUtc->toIso8601String(),
            'duration_minutes' => $duration,
            'moved' => $moved !== [],
        ]);

        LeadWork::trial($academyId, $id, $trialId, $this->ctx()->userId);
        Audit::log('crm_lead.trial_booked', 'crm_lead', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['trial_id' => $trialId, 'status' => 'TRIAL', 'scheduled_at_utc' => $startUtc->toIso8601String()],
            before: ['status' => $lead->status]);

        return response()->json([
            'trialId' => $trialId,
            'warnings' => $this->schedulingWarnings((string) $data['teacher_id'], $startUtc, $duration, $timezone),
        ], 201);
    }

    /**
     * GET /api/crm/teachers — the roster the trial form picks from.
     *
     * The CRM carries its own (tiny) teacher read so a delegated sales role never needs
     * `teacher.read` — which would open the full teacher surface (rates, payouts, profiles) to
     * someone whose whole job is booking a taster lesson.
     */
    public function teachers(): JsonResponse
    {
        Gate::authorize('crm.read');

        $teachers = DB::table('teachers')
            ->whereNull('deleted_at')
            ->orderBy('full_name')
            ->get(['id', 'full_name', 'specialization']);

        return response()->json([
            'teachers' => $teachers,
            'durations' => self::TRIAL_DURATIONS,
            'timezone' => $this->academyTimezone($this->currentAcademyId()),
        ]);
    }

    /** DELETE /api/crm/leads/{id} — soft-delete (mistaken entries; history stays queryable). */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('crm.manage');

        $academyId = $this->currentAcademyId();
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null || ! LeadWork::sees($this->sections(), $lead->department)) {
            abort(404, 'Lead not found.');
        }

        $this->checkEditor($lead);
        DB::table('crm_leads')->where('id', $id)->update(['deleted_at' => now(), 'updated_at' => now()]);
        Audit::log('crm_lead.delete', 'crm_lead', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: ['full_name' => $lead->full_name, 'status' => $lead->status]);

        return response()->json(['ok' => true]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** The sections the caller works in; null = all of them ({@see LeadWork::visible}). */
    private function sections(): ?array
    {
        return LeadWork::visible($this->currentAcademyId(), $this->ctx()->userId, (string) $this->ctx()->role);
    }

    /**
     * The section a lead is filed under. A rep adding a lead files it in her own section unless she
     * names another of hers; `$anySection` (handing a lead over) lets her name any section.
     */
    private function sectionFor(string $academyId, ?string $asked, bool $given, bool $anySection = false): ?string
    {
        $codes = array_column(LeadWork::departments($academyId), 'code');
        $mine = $this->sections();
        $asked = $asked === '' ? null : $asked;
        if ($asked !== null && (! in_array($asked, $codes, true) || (! $anySection && $mine !== null && ! in_array($asked, $mine, true)))) {
            throw ValidationException::withMessages(['department' => ['CRM_INVALID_DEPARTMENT']]);
        }
        if ($asked === null && $mine !== null && $mine !== [] && ! ($given && $anySection)) {
            return $mine[0];
        }

        return $asked;
    }

    private function checkEditor(object $lead): void
    {
        if ($lead->assignee_id && $lead->assignee_id !== $this->ctx()->userId
            && ! in_array($this->ctx()->role, ['ACADEMY_OWNER', 'SUPER_ADMIN'], true)) {
            abort(409, 'CRM_ASSIGNED');
        }
    }

    /** Today in the academy's timezone — the reference point for due/overdue follow-ups. */
    private function academyToday(): string
    {
        return Carbon::now($this->academyTimezone($this->currentAcademyId()))->toDateString();
    }

    /** Append one timeline row as the acting user; returns its id. */
    private function logActivity(string $academyId, string $leadId, string $type, ?string $body = null, ?array $meta = null): string
    {
        return LeadTimeline::log($academyId, $leadId, $type, $body, $meta, $this->ctx()->userId);
    }

    /** True when the lead has a trial that still counts — i.e. one that was not cancelled. */
    private function hasLiveTrial(string $leadId): bool
    {
        return DB::table('trials')
            ->where('lead_id', $leadId)
            ->whereNull('deleted_at')
            ->where('status', '!=', 'CANCELLED')
            ->exists();
    }

    /**
     * Hang each lead's current trial off the row the client renders, so a board card can show
     * "Tue 17:00 · Ms Noor" without a request per card. "Current" = the newest trial that still
     * counts; a lead whose only trial was cancelled still shows it (that IS the state), it just
     * ranks last.
     *
     * @param  list<object>  $leads
     */
    private function attachTrials(array $leads): void
    {
        $ids = array_values(array_filter(array_map(fn (object $l) => $l->id ?? null, $leads)));
        if ($ids === []) {
            return;
        }

        $rows = DB::table('trials as tr')
            ->leftJoin('teachers as te', 'te.id', '=', 'tr.teacher_id')
            ->whereIn('tr.lead_id', $ids)
            ->whereNull('tr.deleted_at')
            ->orderByRaw("(tr.status = 'CANCELLED') asc")
            ->orderByDesc('tr.scheduled_at_utc')
            ->get([
                'tr.id', 'tr.lead_id', 'tr.teacher_id', 'tr.scheduled_at_utc',
                'tr.duration_minutes', 'tr.status', 'tr.outcome_notes',
                'te.full_name as teacher_name',
            ]);

        $byLead = [];
        foreach ($rows as $row) {
            // Ordered best-first, so the first row seen for a lead is the one to show.
            $byLead[(string) $row->lead_id] ??= $row;
        }

        foreach ($leads as $lead) {
            $trial = $byLead[(string) $lead->id] ?? null;
            $lead->trial_id = $trial?->id;
            $lead->trial_status = $trial?->status;
            $lead->trial_teacher_id = $trial?->teacher_id;
            $lead->trial_teacher_name = $trial?->teacher_name;
            $lead->trial_notes = $trial?->outcome_notes;
            $lead->trial_duration_minutes = $trial === null ? null : (int) $trial->duration_minutes;
            $lead->trial_scheduled_at_utc = $trial === null
                ? null
                : Carbon::parse($trial->scheduled_at_utc)->utc()->toIso8601String();
        }
    }

    /** Three bounded lookups per page. A note or a handoff is not a contact attempt. */
    private function attachHistory(array $rows): void
    {
        if (! $rows) {
            return;
        }
        $events = DB::table('crm_lead_activities as a')
            ->whereIn('a.lead_id', array_column($rows, 'id'))
            ->orderBy('a.lead_id')->orderByDesc('a.created_at')->orderByDesc('a.id');
        $contacts = (clone $events)->leftJoin('users as u', 'u.id', '=', 'a.created_by')
            ->whereRaw("a.meta->>'event' = 'CONTACT'")
            ->selectRaw("distinct on (a.lead_id) a.lead_id,a.created_at,u.full_name as author,a.meta->>'result' as result")
            ->get()->keyBy('lead_id');
        $notes = (clone $events)->whereNotNull('a.body')->where('a.body', '!=', '')
            ->where(fn ($q) => $q->where('a.type', 'NOTE')->orWhereRaw("a.meta->>'event' in ('CONTACT', 'PLAN')"))
            ->selectRaw('distinct on (a.lead_id) a.lead_id,a.body')->get()->keyBy('lead_id');
        // Who on the team touched it last, whatever they did. The system's own entries are nobody's.
        $touched = (clone $events)->join('users as u', 'u.id', '=', 'a.created_by')
            ->where('a.created_by', '!=', Inbox::SYSTEM_USER_ID)
            ->selectRaw('distinct on (a.lead_id) a.lead_id, a.created_at, u.full_name as author')
            ->get()->keyBy('lead_id');
        foreach ($rows as $lead) {
            $hand = $touched->get($lead->id);
            $lead->last_author = $hand?->author;
            $lead->last_action_at = $hand ? Carbon::parse($hand->created_at)->utc()->toIso8601String() : null;
            $last = $contacts->get($lead->id);
            $lead->last_contact_at = $last ? Carbon::parse($last->created_at)->utc()->toIso8601String() : null;
            $lead->last_contact_by = $last?->author;
            $lead->last_result = $last?->result;
            $lead->last_note = $notes->get($lead->id)?->body;
        }
    }

    /** Normalise a lead row for the client (ISO timestamps; date stays a plain Y-m-d string). */
    private function presentLead(object $lead): object
    {
        $lead->intake = is_string($lead->intake ?? null) ? json_decode($lead->intake) : null;
        $lead->follow_up_time = $lead->follow_up_time ? substr($lead->follow_up_time, 0, 5) : null;
        $lead->created_at = Carbon::parse($lead->created_at)->utc()->toIso8601String();

        return $lead;
    }

    /** Normalise an activity row: decode meta, ISO timestamp. */
    private function presentActivity(object $activity): object
    {
        $activity->meta = is_string($activity->meta) ? (json_decode($activity->meta, true) ?: null) : $activity->meta;
        $activity->created_at = Carbon::parse($activity->created_at)->utc()->toIso8601String();

        return $activity;
    }
}
