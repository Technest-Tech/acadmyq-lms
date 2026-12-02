<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Demo\TrialAcademies;
use App\Http\Controllers\Controller;
use App\Jobs\BuildTrialAcademyJob;
use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\DataTable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Super Admin → Sales: the platform's own pipeline (see the `sales_leads` migration).
 *
 * A lead is someone who wrote to us about buying Acadmyq. This is where each one is given a stage,
 * a follow-up date and a timeline, and where a trial account is opened for them: a demo academy
 * under their own name ({@see TrialAcademies}), built on the queue.
 *
 * PLATFORM-scoped, `platform.manage` only, exactly like the demo-requests inbox: a lead is a
 * stranger's phone number held by us, and the table's policies admit a Super Admin and no one else.
 * Nothing here sends a message to anyone.
 */
final class SalesLeadController extends Controller
{
    private const STAGES = ['NEW', 'QUALIFIED', 'TRIAL', 'QUOTED', 'WON', 'LOST'];

    private const KINDS = ['QURAN', 'COURSES', 'NURSERY', 'CUSTOM', 'UNKNOWN'];

    private const SOURCES = ['FACEBOOK_AD', 'INSTAGRAM_AD', 'WEBSITE', 'REFERRAL', 'OTHER'];

    /** A lead in one of these needs no follow-up, whatever its date says. */
    private const CLOSED = ['WON', 'LOST'];

    /** The desk's clock: "due today" means today in Cairo, where the leads are worked. */
    private const DESK_TZ = 'Africa/Cairo';

    /** A build still "running" after this long was lost with its worker. */
    private const BUILD_STALE_MINUTES = 20;

    /** GET /api/admin/sales/leads */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $today = $this->today();

        $result = DataTable::paginate(DB::table('sales_leads'), $request, [
            'searchable' => ['name', 'academy_name', 'phone', 'handle', 'note', 'offer'],
            'sortable' => [
                'created_at' => 'created_at',
                'id' => 'id',
                'name' => 'name',
                'stage' => 'stage',
                'follow_up_on' => 'follow_up_on',
                'last_contact_at' => 'last_contact_at',
                'students_count' => 'students_count',
            ],
            'filters' => [
                'stage' => fn ($q, $value) => $q->where('stage', strtoupper((string) $value)),
                'kind' => fn ($q, $value) => $q->where('kind', strtoupper((string) $value)),
                'source' => fn ($q, $value) => $q->where('source', strtoupper((string) $value)),
                'due' => function ($q, $value) use ($today): void {
                    if (filter_var($value, FILTER_VALIDATE_BOOL)) {
                        $q->whereNotNull('follow_up_on')->where('follow_up_on', '<=', $today)->whereNotIn('stage', self::CLOSED);
                    }
                },
            ],
            'defaultSort' => '-created_at,-id',
        ]);

        $result['rows'] = $result['rows']->map(fn (object $row): array => $this->present($row, $today));
        $result['counts'] = $this->counts($today);

        return response()->json($result);
    }

    /** POST /api/admin/sales/leads */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $this->validated($request, creating: true);

        $id = DB::transaction(function () use ($data, $request): string {
            $id = (string) DB::table('sales_leads')->insertGetId($data + ['created_at' => now(), 'updated_at' => now()]);
            $this->event($request, $id, 'STAGE', 'Lead added ('.($data['stage'] ?? 'NEW').')');

            return $id;
        });

        $this->audit('sales_lead.created', $id, ['stage' => $data['stage'] ?? 'NEW']);

        return response()->json(['lead' => $this->find($id)], 201);
    }

    /** GET /api/admin/sales/leads/{id} */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('platform.manage');

        return response()->json(['lead' => $this->find($id), 'events' => $this->events($id)]);
    }

    /** PATCH /api/admin/sales/leads/{id} */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $before = $this->row($id);
        $data = $this->validated($request, creating: false);

        if ($data !== []) {
            DB::transaction(function () use ($data, $before, $request, $id): void {
                DB::table('sales_leads')->where('id', $id)->update($data + ['updated_at' => now()]);
                if (isset($data['stage']) && $data['stage'] !== $before->stage) {
                    $this->event($request, $id, 'STAGE', $before->stage.' → '.$data['stage']);
                }
            });

            if (isset($data['stage']) && $data['stage'] !== $before->stage) {
                $this->audit('sales_lead.stage_changed', $id, ['stage' => $data['stage']], ['stage' => $before->stage]);
            }
        }

        return response()->json(['lead' => $this->find($id), 'counts' => $this->counts($this->today())]);
    }

    /** DELETE /api/admin/sales/leads/{id} */
    public function destroy(string $id): Response
    {
        Gate::authorize('platform.manage');
        $row = $this->row($id);
        if ($row->trial_academy_id !== null) {
            throw ValidationException::withMessages(['trial' => 'Delete this lead\'s trial account first.']);
        }

        DB::table('sales_leads')->where('id', $id)->delete();
        $this->audit('sales_lead.deleted', $id, null, ['name' => $row->name]);

        return response()->noContent();
    }

    /** POST /api/admin/sales/leads/{id}/events — a note, or a note that we spoke to them. */
    public function addEvent(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->row($id);
        $data = $request->validate([
            'kind' => ['required', Rule::in(['NOTE', 'CONTACT'])],
            'body' => ['required', 'string', 'max:4000'],
        ]);

        $eventId = DB::transaction(function () use ($request, $id, $data): string {
            $eventId = $this->event($request, $id, $data['kind'], trim($data['body']));
            $patch = ['updated_at' => now()];
            if ($data['kind'] === 'CONTACT') {
                $patch['last_contact_at'] = now();
            }
            DB::table('sales_leads')->where('id', $id)->update($patch);

            return $eventId;
        });

        $event = collect($this->events($id))->firstWhere('id', $eventId);

        return response()->json(['event' => $event, 'lead' => $this->find($id)], 201);
    }

    /** POST /api/admin/sales/leads/{id}/trial — reserve the account and queue its build. */
    public function openTrial(Request $request, string $id, TrialAcademies $trials): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->row($id);
        $data = $request->validate([
            'kind' => ['required', Rule::in(array_keys(TrialAcademies::KINDS))],
            'academy_name' => ['required', 'string', 'min:2', 'max:120'],
        ]);

        $trials->reserve($id, $data['kind'], $data['academy_name']);
        $this->audit('sales_lead.trial_opened', $id, ['kind' => $data['kind'], 'name' => trim($data['academy_name'])]);
        BuildTrialAcademyJob::dispatch($id);

        return response()->json(['lead' => $this->find($id)], 202);
    }

    /** DELETE /api/admin/sales/leads/{id}/trial — wipe the trial academy, keep the lead. */
    public function deleteTrial(string $id, TrialAcademies $trials): JsonResponse
    {
        Gate::authorize('platform.manage');
        $row = $this->row($id);

        $trials->purge($id, app(AuthContext::class));
        $this->audit('sales_lead.trial_deleted', $id, null, ['name' => $row->trial_name, 'academy_id' => $row->trial_academy_id]);

        return response()->json(['lead' => $this->find($id)]);
    }

    // ── Reading ──────────────────────────────────────────────────────────────

    private function row(string $id): object
    {
        $row = DB::table('sales_leads')->where('id', $id)->first();
        if ($row === null) {
            abort(404, 'Lead not found.');
        }

        return $row;
    }

    /** @return array<string, mixed> */
    private function find(string $id): array
    {
        return $this->present($this->row($id), $this->today());
    }

    /** @return list<array<string, mixed>> newest first */
    private function events(string $id): array
    {
        return DB::table('sales_lead_events')
            ->where('lead_id', $id)
            ->orderByDesc('created_at')->orderByDesc('id')
            ->get(['id', 'kind', 'body', 'actor_name', 'created_at'])
            ->map(fn (object $e): array => [
                'id' => (string) $e->id,
                'kind' => (string) $e->kind,
                'body' => (string) $e->body,
                'actor_name' => $e->actor_name,
                'created_at' => $this->iso($e->created_at),
            ])
            ->all();
    }

    /** @return array<string, mixed> */
    private function present(object $row, string $today): array
    {
        $followUp = $row->follow_up_on === null ? null : substr((string) $row->follow_up_on, 0, 10);

        return [
            'id' => (string) $row->id,
            'name' => (string) $row->name,
            'academy_name' => $row->academy_name,
            'phone' => $row->phone,
            'handle' => $row->handle,
            'source' => (string) $row->source,
            'kind' => (string) $row->kind,
            'students_count' => $row->students_count === null ? null : (int) $row->students_count,
            'stage' => (string) $row->stage,
            'offer' => $row->offer,
            'follow_up_on' => $followUp,
            'follow_up_due' => $followUp !== null && $followUp <= $today && ! in_array($row->stage, self::CLOSED, true),
            'last_contact_at' => $this->iso($row->last_contact_at),
            'lost_reason' => $row->lost_reason,
            'note' => $row->note,
            'trial' => $this->presentTrial($row),
            'created_at' => $this->iso($row->created_at),
            'updated_at' => $this->iso($row->updated_at),
        ];
    }

    /** @return array<string, mixed>|null */
    private function presentTrial(object $row): ?array
    {
        if ($row->trial_academy_id === null || $row->trial_status === null) {
            return null;
        }

        $status = (string) $row->trial_status;
        $error = $row->trial_error;
        if ($status === 'BUILDING' && Carbon::parse((string) $row->updated_at)->lt(now()->subMinutes(self::BUILD_STALE_MINUTES))) {
            $status = 'FAILED';
            $error = 'The build did not finish. Try again.';
        }

        $ready = $status === 'READY';
        $lastLogin = null;
        if ($ready && $row->trial_email !== null) {
            // `users` is tenant-scoped; the login lookup is the one reader that sees every academy.
            $lastLogin = DB::selectOne('select last_login_at from app.auth_find_by_email(?)', [$row->trial_email])?->last_login_at;
        }

        return [
            'status' => $status,
            'kind' => (string) $row->trial_kind,
            'academy_id' => $ready ? (string) $row->trial_academy_id : null,
            'academy_name' => (string) $row->trial_name,
            'url' => $ready ? AcademyUrl::origin((string) $row->trial_academy_id).'/login' : null,
            'email' => $ready ? $row->trial_email : null,
            'password' => $ready ? $row->trial_password : null,
            'expires_at' => $this->iso($row->trial_expires_at),
            'last_login_at' => $this->iso($lastLogin),
            'error' => $status === 'FAILED' ? $error : null,
        ];
    }

    /** @return array<string, int> stage → count over the whole table, plus `total` and `due`. */
    private function counts(string $today): array
    {
        $counts = array_fill_keys(self::STAGES, 0);
        $total = 0;
        foreach (DB::table('sales_leads')->selectRaw('stage, count(*) as n')->groupBy('stage')->get() as $row) {
            $counts[(string) $row->stage] = (int) $row->n;
            $total += (int) $row->n;
        }
        $counts['total'] = $total;
        $counts['due'] = DB::table('sales_leads')
            ->whereNotNull('follow_up_on')->where('follow_up_on', '<=', $today)
            ->whereNotIn('stage', self::CLOSED)->count();

        return $counts;
    }

    // ── Writing ──────────────────────────────────────────────────────────────

    /** @return array<string, mixed> only the fields the request carried, cleaned */
    private function validated(Request $request, bool $creating): array
    {
        $need = $creating ? 'required' : 'sometimes';
        $data = $request->validate([
            'name' => [$need, 'string', 'min:1', 'max:120'],
            'academy_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:30'],
            'handle' => ['sometimes', 'nullable', 'string', 'max:80'],
            'source' => ['sometimes', Rule::in(self::SOURCES)],
            'kind' => ['sometimes', Rule::in(self::KINDS)],
            'students_count' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:1000000'],
            'stage' => ['sometimes', Rule::in(self::STAGES)],
            'offer' => ['sometimes', 'nullable', 'string', 'max:500'],
            'follow_up_on' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'lost_reason' => ['sometimes', 'nullable', 'string', 'max:500'],
            'note' => ['sometimes', 'nullable', 'string', 'max:4000'],
        ]);

        foreach (['name', 'academy_name', 'handle', 'offer', 'lost_reason', 'note'] as $text) {
            if (array_key_exists($text, $data)) {
                $value = trim((string) ($data[$text] ?? ''));
                $data[$text] = $value === '' ? null : $value;
            }
        }
        if (array_key_exists('name', $data) && $data['name'] === null) {
            throw ValidationException::withMessages(['name' => 'A lead needs a name.']);
        }
        if (array_key_exists('phone', $data)) {
            $data['phone'] = $this->phone($data['phone']);
        }

        return $data;
    }

    /** Digits with an optional leading +, or null. Anything else is a typing mistake worth a 422. */
    private function phone(?string $raw): ?string
    {
        $clean = preg_replace('/[\s\-().]/', '', (string) $raw) ?? '';
        if ($clean === '') {
            return null;
        }
        if (preg_match('/^\+?[0-9]{6,15}$/', $clean) !== 1) {
            throw ValidationException::withMessages(['phone' => 'Write the number with its country code, digits only.']);
        }

        return $clean;
    }

    private function event(Request $request, string $leadId, string $kind, string $body): string
    {
        return (string) DB::table('sales_lead_events')->insertGetId([
            'lead_id' => $leadId,
            'kind' => $kind,
            'body' => $body,
            'actor_user_id' => app(AuthContext::class)->userId,
            'actor_name' => $request->user()?->full_name,
        ]);
    }

    /**
     * @param  array<string, mixed>|null  $after
     * @param  array<string, mixed>|null  $before
     */
    private function audit(string $action, string $id, ?array $after, ?array $before = null): void
    {
        $ctx = app(AuthContext::class);
        Audit::log($action, 'sales_lead', $id, null, $ctx->userId, $ctx->role, $after, $before);
    }

    private function today(): string
    {
        return Carbon::now(self::DESK_TZ)->toDateString();
    }

    private function iso(mixed $value): ?string
    {
        return $value === null ? null : Carbon::parse((string) $value)->toIso8601String();
    }
}
