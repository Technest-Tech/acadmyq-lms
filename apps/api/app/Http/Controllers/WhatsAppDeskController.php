<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\Ai\OwnerAutomation;
use App\Services\Crm\AgentChange;
use App\Services\Crm\AutoFollowUps;
use App\Services\Crm\ClosureReport;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Crm\LeadReminders;
use App\Services\Crm\SalesAgentTools;
use App\Services\Crm\SalesSections;
use App\Services\Crm\TeacherTime;
use App\Services\Crm\UrgentMatters;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\DeskWatch;
use App\Services\Whatsapp\GatewayAdminClient;
use App\Services\Whatsapp\GroupAlertCatalog;
use App\Services\Whatsapp\GroupAlerts;
use App\Services\Whatsapp\Handovers;
use App\Services\Whatsapp\LessonGroupReminders;
use App\Services\Whatsapp\PaymentClaims;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * أقسام الواتساب in the panel ({@see Desks}, opt-in `whatsapp.desks`): the one screen where the
 * academy's owner decides everything about WhatsApp for its three desks —
 *
 *   • the numbers: extra ones that SEND (a desk's reminders leave from them) and ones linked for
 *     READING only (a desk's own phone, watched for who is waiting for an answer);
 *   • each desk: which number it sends from, and where each of its reminders goes — a staff
 *     group, or a person privately;
 *   • the sales desk's trial-lesson reminders, and each coming trial's own WhatsApp group.
 *
 * Nothing here touches the academy's own number: that stays on the WhatsApp page, and it is every
 * desk's sender until the desk is given another. The owner and the Super Admin only.
 */
final class WhatsAppDeskController extends Controller
{
    private const MAX_SEND = 4;

    private const MAX_READ = 9;

    private const PHONE = '/^\+[1-9][0-9]{7,14}$/';

    public function __construct(
        private readonly GatewayAdminClient $gateway,
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
    ) {}

    /** GET /api/whatsapp-desks — the numbers, the desks and their destinations. No gateway call. */
    public function index(): JsonResponse
    {
        $academy = $this->academy();
        $capabilities = Entitlement::resolve($academy)['capabilities'];
        $centre = in_array('centre', $capabilities, true);

        $own = DB::table('academy_automation_settings')->where('academy_id', $academy)->first(['wa_session_id', 'wasender_session_status']);
        $sendLines = DB::table('whatsapp_send_lines')->where('academy_id', $academy)->whereNull('deleted_at')->orderBy('created_at')->get();
        $readLines = DB::table('crm_inbox_lines as l')->leftJoin('users as u', 'u.id', '=', 'l.user_id')
            ->where('l.academy_id', $academy)->whereNull('l.deleted_at')->orderBy('l.created_at')
            ->get(['l.id', 'l.name', 'l.desk', 'l.department', 'l.user_id', 'u.full_name as user_name', 'l.phone', 'l.status', 'l.connected_at', 'l.updated_at', 'l.last_message_at']);
        $desks = DB::table('whatsapp_desks')->where('academy_id', $academy)->get()->keyBy('desk');
        $targets = DB::table('whatsapp_groups')->where('academy_id', $academy)->whereNotNull('desk')->orderBy('created_at')->get();
        $waiting = InboxAlerts::waiting($academy)->limit(200)->get();
        $crm = in_array('crm', $capabilities, true) ? LeadReminders::settings($academy) : null;
        // Each desk's latest look, however many looks another desk has had since.
        $looks = collect(DB::select('select distinct on (desk) * from whatsapp_watch_runs where academy_id = ? order by desk, started_at desc', [$academy]))->keyBy('desk');

        $numbers = [];
        foreach ($sendLines as $l) {
            $numbers[] = [
                'id' => $l->id, 'kind' => 'SEND', 'name' => $l->name, 'phone' => $l->phone, 'status' => $l->status,
                'connected_at' => self::iso($l->connected_at), 'down_since' => self::downSince($l),
                'desks' => $desks->where('send_line_id', $l->id)->pluck('desk')->values()->all(),
            ];
        }
        foreach ($readLines as $l) {
            $numbers[] = [
                'id' => $l->id, 'kind' => 'READ', 'name' => $l->name, 'phone' => $l->phone, 'status' => $l->status,
                'connected_at' => self::iso($l->connected_at), 'down_since' => self::downSince($l), 'desk' => $l->desk,
                'user_id' => $l->user_id, 'user_name' => $l->user_name, 'department' => $l->department,
                'last_message_at' => self::iso($l->last_message_at),
                'waiting' => $waiting->where('line_id', $l->id)->count(),
            ];
        }

        $out = [];
        foreach (Desks::DESKS as $desk) {
            $row = $desks->get($desk);
            $options = is_string($row->options ?? null) ? (json_decode($row->options, true) ?: []) : [];
            $alerts = array_values(array_filter(Desks::ALERTS[$desk], fn (string $type): bool => $centre
                || ! in_array($type, [GroupAlertCatalog::GROUP_LESSON_NOT_MARKED, GroupAlertCatalog::SUBSCRIPTION_FINISHED, GroupAlertCatalog::SUBSCRIPTION_UNPAID], true)));
            $out[] = [
                'desk' => $desk,
                'send_line_id' => $row->send_line_id ?? null,
                'alerts' => $alerts,
                'notices' => array_values(array_filter(Desks::NOTICES[$desk], fn (string $n): bool => match ($n) {
                    Desks::FOLLOWUPS => $crm !== null,
                    // Said only where the sales desk has its assistant.
                    Desks::URGENT => UrgentMatters::on($academy),
                    default => true,
                })),
                'targets' => $targets->where('desk', $desk)->map(fn (object $g): array => $this->presentTarget($g))->values()->all(),
                'trial' => $desk === Desks::SALES ? Desks::trialOptions($options['trial'] ?? null) : null,
                // Payments read off WhatsApp: recorded when certain, or left to the desk.
                'payments' => $desk === Desks::PAYMENTS ? PaymentClaims::options($options['payments'] ?? null) : null,
                // The desk's assistant: Claude following it up with its team, from written instructions.
                'agent' => $this->agent($academy, $desk, $options['agent'] ?? null),
                // عين المدير: Claude reviewing the desk's conversations for the owner.
                'watch' => $this->watchOptions($desk, $options['watch'] ?? null, $looks->get($desk)),
                // The late follow-ups go out at the hours the sales page set; here only whether they do.
                'followups' => $desk === Desks::SALES && $crm !== null ? ['enabled' => $crm['enabled'], 'times' => $crm['times']] : null,
                'waiting' => $waiting->where('desk', $desk)->take(30)->map(fn (object $c): array => [
                    'id' => $c->id, 'name' => $c->lead_name ?? $c->contact_name, 'phone' => $c->contact_phone,
                    'known_as' => $c->known_as, 'line_name' => $c->line_name, 'waiting_since' => self::iso($c->waiting_since),
                ])->values()->all(),
            ];
        }

        return response()->json([
            'own' => [
                'linked' => $own !== null && $own->wa_session_id !== null,
                'state' => $own?->wasender_session_status !== null ? strtoupper((string) $own->wasender_session_status) : null,
            ],
            'numbers' => $numbers,
            'desks' => $out,
            'claims' => $this->claims($academy),
            'staff' => $this->staff($academy),
            'reading' => $this->reading($academy),
            'lead_choices' => LessonGroupReminders::LEAD_CHOICES,
            'limits' => ['send' => self::MAX_SEND, 'read' => self::MAX_READ],
            'timings' => GroupAlertCatalog::SETTING_BOUNDS,
        ]);
    }

    // =========================================================================
    // Numbers
    // =========================================================================

    /** POST /api/whatsapp-desks/numbers — a number to link: one that sends, or one that is read. */
    public function storeNumber(Request $request): JsonResponse
    {
        $academy = $this->academy();
        $kind = $request->validate(['kind' => ['required', Rule::in(['SEND', 'READ'])]])['kind'];
        $data = $this->numberInput($request, $academy, $kind);
        [$table, $max] = $kind === 'SEND' ? ['whatsapp_send_lines', self::MAX_SEND] : ['crm_inbox_lines', self::MAX_READ];
        abort_if(DB::table($table)->where('academy_id', $academy)->whereNull('deleted_at')->count() >= $max, 422, 'NUMBERS_FULL');

        $id = (string) Str::uuid7();
        DB::table($table)->insert(['id' => $id, 'academy_id' => $academy, 'created_by' => $this->realUser()] + $data);
        $this->audit('whatsapp_desks.number_added', $id, after: ['kind' => $kind] + $data);

        return response()->json(['id' => $id, 'kind' => $kind], 201);
    }

    /** PATCH /api/whatsapp-desks/numbers/{kind}/{id} */
    public function updateNumber(Request $request, string $kind, string $id): JsonResponse
    {
        $academy = $this->academy();
        $line = $this->number($kind, $id);
        $data = $this->numberInput($request, $academy, $kind);
        DB::table($this->table($kind))->where('id', $line->id)->update($data + ['updated_at' => now()]);
        $this->audit('whatsapp_desks.number_updated', $id, after: $data);

        return response()->json(['ok' => true]);
    }

    /**
     * DELETE /api/whatsapp-desks/numbers/{kind}/{id} — unlink the number. A desk that sent from it
     * goes back to the academy's own number; a read number's stored messages are forgotten.
     */
    public function destroyNumber(string $kind, string $id): JsonResponse
    {
        $academy = $this->academy();
        $line = $this->number($kind, $id);
        // Dropped here only once the gateway has really let go of it.
        if ($line->wa_session_id !== null && ! $this->gateway->deleteSession((string) $line->wa_session_id)) {
            return $this->gatewayDown();
        }
        if ($kind === 'SEND') {
            DB::table('whatsapp_desks')->where('academy_id', $academy)->where('send_line_id', $line->id)->update(['send_line_id' => null, 'updated_at' => now()]);
            DB::table('whatsapp_groups')->where('academy_id', $academy)->where('send_line_id', $line->id)->update(['send_line_id' => null, 'updated_at' => now()]);
            DB::table('whatsapp_send_lines')->where('id', $line->id)->update([
                'deleted_at' => now(), 'wa_session_id' => null, 'token' => null, 'status' => 'LOGGED_OUT', 'updated_at' => now(),
            ]);
        } else {
            DB::table('crm_chat_messages')->where('academy_id', $academy)
                ->whereIn('chat_id', fn ($q) => $q->select('id')->from('crm_chats')->where('line_id', $line->id))->delete();
            DB::table('crm_inbox_lines')->where('id', $line->id)->update([
                'deleted_at' => now(), 'wa_session_id' => null, 'status' => 'LOGGED_OUT', 'updated_at' => now(),
            ]);
        }
        $this->audit('whatsapp_desks.number_removed', $id, before: ['kind' => $kind, 'name' => $line->name, 'phone' => $line->phone]);

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/whatsapp-desks/numbers/{kind}/{id}/connect — start pairing: the QR to scan from the
     * phone (WhatsApp → Linked devices). A number that is linked, pairing or only reconnecting is
     * reported as it is and never paired again: pairing afresh would unlink it.
     */
    public function connect(string $kind, string $id): JsonResponse
    {
        $academy = $this->academy();
        $line = $this->number($kind, $id);

        if ($line->wa_session_id !== null) {
            $status = $this->gateway->getStatus((string) $line->wa_session_id);
            if (! $status['ok'] && ! ($status['missing'] ?? false)) {
                return $this->gatewayDown();
            }
            if ($status['ok'] && ($status['state'] ?? null) !== 'logged_out') {
                return response()->json($this->live($kind, $line, $status));
            }
        }
        $created = $this->gateway->createSession($academy, (string) $line->id, $kind === 'SEND');
        if (! $created['ok'] || $created['session_id'] === null || ($kind === 'SEND' && $created['token'] === null)) {
            return $this->gatewayDown();
        }
        DB::table($this->table($kind))->where('id', $line->id)->update([
            'wa_session_id' => $created['session_id'], 'status' => 'QR', 'updated_at' => now(),
            ...($kind === 'SEND' ? ['token' => Crypt::encryptString((string) $created['token'])] : []),
        ]);
        $this->audit('whatsapp_desks.number_connect', $id, after: ['kind' => $kind, 'name' => $line->name]);
        $qr = $this->gateway->getQr((string) $created['session_id']);

        return response()->json(['state' => $qr['state'] ?? 'qr', 'qr' => $qr['qr'] ?? null, 'phone' => null, 'load' => null]);
    }

    /** GET /api/whatsapp-desks/numbers/{kind}/{id}/status — where the pairing stands, from the gateway. */
    public function status(string $kind, string $id): JsonResponse
    {
        $this->academy();
        $line = $this->number($kind, $id);
        if ($line->wa_session_id === null) {
            return response()->json(['state' => 'disconnected', 'qr' => null, 'phone' => $line->phone, 'load' => null]);
        }
        $status = $this->gateway->getStatus((string) $line->wa_session_id);
        if (! $status['ok']) {
            return response()->json(['state' => ($status['missing'] ?? false) ? 'disconnected' : 'unknown', 'qr' => null, 'phone' => $line->phone, 'load' => null]);
        }

        return response()->json($this->live($kind, $line, $status));
    }

    /**
     * GET /api/whatsapp-desks/groups?sender={main|line id} — the WhatsApp groups a sending number
     * is in: the places it can post to.
     */
    public function groups(Request $request): JsonResponse
    {
        $academy = $this->academy();
        $listing = $this->listGroups($academy, (string) $request->query('sender', 'main'));

        return $listing instanceof JsonResponse ? $listing : response()->json(['groups' => $listing]);
    }

    // =========================================================================
    // Desks
    // =========================================================================

    /** PUT /api/whatsapp-desks/{desk} — the number the desk sends from, and (sales) its trial reminders. */
    public function updateDesk(Request $request, string $desk): JsonResponse
    {
        $academy = $this->academy();
        abort_unless(in_array($desk, Desks::DESKS, true), 404);
        $data = $request->validate([
            'send_line_id' => ['present', 'nullable', 'uuid'],
            'trial' => ['sometimes', 'array'],
            'trial.enabled' => ['required_with:trial', 'boolean'],
            'trial.lead_minutes' => ['required_with:trial', 'integer', Rule::in(LessonGroupReminders::LEAD_CHOICES)],
            'trial.at_start' => ['required_with:trial', 'boolean'],
            'trial.parent' => ['required_with:trial', 'boolean'],
            'trial.teacher' => ['required_with:trial', 'boolean'],
            'payments' => ['sometimes', 'array'],
            'payments.enabled' => ['required_with:payments', 'boolean'],
            'payments.mode' => ['required_with:payments', Rule::in(PaymentClaims::MODES)],
            'agent' => ['sometimes', 'array'],
            'agent.enabled' => ['required_with:agent', 'boolean'],
            'agent.mode' => ['required_with:agent', Rule::in(DeskAgent::MODES)],
            'agent.acts' => ['required_with:agent', 'boolean'],
            'agent.every_minutes' => ['required_with:agent', 'integer', Rule::in(DeskAgent::EVERY)],
            'agent.group_id' => ['sometimes', 'nullable', 'uuid'],
            'agent.per_day' => ['required_with:agent', 'integer', 'min:1', 'max:100'],
            'agent.per_person_daily' => ['required_with:agent', 'integer', 'min:1', 'max:30'],
            'agent.instructions' => ['sometimes', 'nullable', 'string', 'max:'.DeskAgent::INSTRUCTIONS_MAX],
            // The sales sections whose group was changed: null = they share the main group.
            'agent.sections' => ['sometimes', 'array', 'max:12'],
            'agent.sections.*.code' => ['required', 'string', 'max:40', 'distinct'],
            'agent.sections.*.group_id' => ['present', 'nullable', 'uuid'],
            'watch' => ['sometimes', 'array'],
            'watch.enabled' => ['required_with:watch', 'boolean'],
            'watch.every_minutes' => ['required_with:watch', 'integer', Rule::in(DeskWatch::EVERY)],
            'watch.instructions' => ['sometimes', 'nullable', 'string', 'max:'.DeskWatch::INSTRUCTIONS_MAX],
        ]);
        $lineId = $data['send_line_id'] ?? null;
        abort_if($lineId !== null && ! DB::table('whatsapp_send_lines')->where('id', $lineId)->where('academy_id', $academy)->whereNull('deleted_at')->exists(), 422, 'NUMBER_NOT_FOUND');

        $row = DB::table('whatsapp_desks')->where('academy_id', $academy)->where('desk', $desk)->first();
        $options = is_string($row->options ?? null) ? (json_decode($row->options, true) ?: []) : [];
        if ($desk === Desks::SALES && isset($data['trial'])) {
            $options['trial'] = Desks::trialOptions($data['trial']);
        }
        if ($desk === Desks::PAYMENTS && isset($data['payments'])) {
            $options['payments'] = PaymentClaims::options($data['payments']);
        }
        if (isset($data['agent'])) {
            $group = $data['agent']['group_id'] ?? null;
            abort_if($group !== null && ! DB::table('whatsapp_groups')->where('id', $group)->where('academy_id', $academy)
                ->where('desk', $desk)->where('kind', '!=', 'DIRECT')->exists(), 422, 'GROUP_NOT_FOUND');
            if ($desk === Desks::SALES) {
                $this->saveSectionGroups($academy, $data['agent']['sections'] ?? [], $group);
            }
            // The instructions travel only when they were edited: left out, the saved text stays.
            $options['agent'] = DeskAgent::options($data['agent'] + [
                'instructions' => $options['agent']['instructions'] ?? null,
                'run_requested_at' => $options['agent']['run_requested_at'] ?? null,
            ], $desk);
        }
        if (isset($data['watch'])) {
            // Like the assistant's: the text travels only when it was edited.
            $options['watch'] = DeskWatch::options($data['watch'] + [
                'instructions' => $options['watch']['instructions'] ?? null,
                'run_requested_at' => $options['watch']['run_requested_at'] ?? null,
            ], $desk);
        }
        DB::table('whatsapp_desks')->upsert(
            [['academy_id' => $academy, 'desk' => $desk, 'send_line_id' => $lineId, 'options' => json_encode($options), 'updated_at' => now()]],
            ['academy_id', 'desk'], ['send_line_id', 'options', 'updated_at'],
        );
        // The desk's destinations follow its number: that number is the one that posts to them now.
        DB::table('whatsapp_groups')->where('academy_id', $academy)->where('desk', $desk)->update(['send_line_id' => $lineId, 'updated_at' => now()]);
        if ($desk === Desks::SALES) {
            DB::table('whatsapp_groups')->where('academy_id', $academy)
                ->whereIn('id', fn ($q) => $q->select('whatsapp_group_id')->from('trials')->where('academy_id', $academy)->whereNotNull('whatsapp_group_id'))
                ->whereNull('desk')->update(['send_line_id' => $lineId, 'updated_at' => now()]);
        }
        // The desk's number listens in its assistant's group only while that is live there.
        app(DeskAgent::class)->listen($academy, $desk);
        $this->audit('whatsapp_desks.desk_updated', null, after: [
            'desk' => $desk, 'send_line_id' => $lineId, 'trial' => $options['trial'] ?? null, 'payments' => $options['payments'] ?? null,
            'agent' => isset($options['agent']) ? ['instructions' => isset($options['agent']['instructions']) ? '(edited)' : null] + $options['agent'] : null,
            'sections' => $data['agent']['sections'] ?? null,
            'watch' => isset($options['watch']) ? ['instructions' => isset($options['watch']['instructions']) ? '(edited)' : null] + $options['watch'] : null,
        ]);

        return response()->json(['ok' => true]);
    }

    /**
     * Give a sales section a group of its own to be followed up on, or put it back on the main one.
     * It is the section's one group everywhere: the automatic alerts about its numbers and its late
     * follow-ups go there too ({@see SalesSections}).
     *
     * @param  list<array{code: string, group_id: ?string}>  $sections
     */
    private function saveSectionGroups(string $academy, array $sections, ?string $main): void
    {
        if ($sections === []) {
            return;
        }
        $chosen = array_column($sections, 'group_id', 'code');
        $groups = DB::table('whatsapp_groups')->where('academy_id', $academy)->where('desk', Desks::SALES)->where('kind', '!=', 'DIRECT')
            ->whereIn('id', array_filter($chosen))->get(['id', 'jid', 'name', 'label'])->keyBy('id');
        abort_if($groups->count() !== count(array_unique(array_filter($chosen))), 422, 'GROUP_NOT_FOUND');
        DB::table('crm_settings')->where('academy_id', $academy)->lockForUpdate()->first();
        $departments = LeadWork::departments($academy);
        abort_if(array_diff(array_keys($chosen), array_column($departments, 'code')) !== [], 422, 'SECTION_NOT_FOUND');
        foreach ($departments as $i => $d) {
            if (! array_key_exists($d['code'], $chosen)) {
                continue;
            }
            $group = $chosen[$d['code']] !== null && $chosen[$d['code']] !== $main ? $groups[$chosen[$d['code']]] : null;
            $departments[$i]['group_jid'] = $group?->jid;
            $departments[$i]['group_name'] = $group !== null ? (string) ($group->label ?? $group->name) : null;
        }
        DB::table('crm_settings')->where('academy_id', $academy)->update(['departments' => json_encode($departments)]);
    }

    /**
     * POST /api/whatsapp-desks/{desk}/targets — a place the desk's reminders go: a WhatsApp group
     * its number is in, or a person written to privately.
     */
    public function storeTarget(Request $request, string $desk): JsonResponse
    {
        $academy = $this->academy();
        abort_unless(in_array($desk, Desks::DESKS, true), 404);
        $data = $request->validate([
            'type' => ['required', Rule::in(['group', 'person'])],
            'jid' => ['required_if:type,group', 'nullable', 'string', 'max:100', 'regex:/^[0-9-]+@g\.us$/'],
            'user_id' => ['nullable', 'uuid'],
            'phone' => ['nullable', 'string', 'regex:'.self::PHONE],
            'name' => ['nullable', 'string', 'max:80'],
            ...$this->targetRules(),
        ]);
        $now = CarbonImmutable::now();
        $lineId = DB::table('whatsapp_desks')->where('academy_id', $academy)->where('desk', $desk)->value('send_line_id');
        $events = Desks::alerts($desk, $data['events'] ?? []);
        $fields = [
            'desk' => $desk,
            'send_line_id' => $lineId,
            'label' => $this->clean($data['label'] ?? null),
            'desk_events' => json_encode(Desks::notices($desk, $data['notices'] ?? [])),
            'settings' => json_encode(GroupAlertCatalog::settings($data['settings'] ?? null)),
            'is_active' => true,
            'updated_at' => $now->toIso8601String(),
        ];

        if ($data['type'] === 'person') {
            $staff = isset($data['user_id']) ? collect($this->staff($academy))->firstWhere('id', $data['user_id']) : null;
            abort_if(isset($data['user_id']) && $staff === null, 422, 'STAFF_NOT_FOUND');
            $phone = $data['phone'] ?? ($staff['phone'] ?? null);
            abort_if($phone === null || preg_match(self::PHONE, (string) $phone) !== 1, 422, 'PHONE_REQUIRED');
            $jid = Desks::personJid((string) $phone);
            abort_if(DB::table('whatsapp_groups')->where('academy_id', $academy)->where('jid', $jid)->exists(), 422, 'ALREADY_LINKED');
            $name = $this->clean($data['name'] ?? null) ?? ($staff['name'] ?? (string) $phone);
            $id = (string) Str::uuid();
            DB::table('whatsapp_groups')->insert($fields + [
                'id' => $id, 'academy_id' => $academy, 'jid' => $jid, 'name' => $name, 'kind' => 'DIRECT', 'language' => 'ar',
                'user_id' => $staff['id'] ?? null,
                'events' => json_encode($events),
                'event_since' => json_encode((object) array_fill_keys($events, $now->toIso8601String())),
                'created_by' => $this->realUser(), 'created_at' => $now->toIso8601String(),
            ]);
        } else {
            $listing = $this->listGroups($academy, $lineId !== null ? (string) $lineId : 'main');
            if ($listing instanceof JsonResponse) {
                return $listing;
            }
            $match = collect($listing)->firstWhere('id', $data['jid']);
            if ($match === null) {
                return response()->json(['code' => 'NOT_A_MEMBER', 'message' => 'The desk\'s number is not a member of that group.'], 422);
            }
            if (! $match['can_send']) {
                return response()->json(['code' => 'ADMINS_ONLY', 'message' => 'Only admins can post in that group.'], 422);
            }
            $existing = DB::table('whatsapp_groups')->where('academy_id', $academy)->where('jid', $data['jid'])->first();
            abort_if($existing !== null && $existing->desk !== null, 422, 'ALREADY_LINKED');
            $name = $match['subject'] !== '' ? $match['subject'] : (string) $data['jid'];
            if ($existing !== null) {
                // The same WhatsApp group is the same row: one a Super Admin linked for staff alerts
                // keeps the alerts that are not this desk's, and one assigned to a student keeps that.
                $id = (string) $existing->id;
                $kept = array_values(array_diff(GroupAlertCatalog::decodeEvents($existing->events), Desks::ALERTS[$desk]));
                $all = GroupAlertCatalog::normaliseEvents([...$kept, ...$events]);
                DB::table('whatsapp_groups')->where('id', $id)->update($fields + [
                    'name' => $name, 'kind' => 'STAFF', 'events' => json_encode($all),
                    'event_since' => json_encode((object) Desks::eventSince($existing, $all, $now)),
                ]);
            } else {
                $id = (string) Str::uuid();
                DB::table('whatsapp_groups')->insert($fields + [
                    'id' => $id, 'academy_id' => $academy, 'jid' => $data['jid'], 'name' => $name, 'kind' => 'STAFF', 'language' => 'ar',
                    'events' => json_encode($events),
                    'event_since' => json_encode((object) array_fill_keys($events, $now->toIso8601String())),
                    'created_by' => $this->realUser(), 'created_at' => $now->toIso8601String(),
                ]);
            }
        }
        $this->audit('whatsapp_desks.target_added', $id, after: ['desk' => $desk, 'name' => $name, 'events' => $events, 'notices' => json_decode($fields['desk_events'], true)]);

        return response()->json(['target' => $this->presentTarget($this->target($id))], 201);
    }

    /** PATCH /api/whatsapp-desks/targets/{id} — what this destination hears, its timings, on or off. */
    public function updateTarget(Request $request, string $id): JsonResponse
    {
        $this->academy();
        $target = $this->target($id);
        $desk = (string) $target->desk;
        $data = $request->validate($this->targetRules() + ['is_active' => ['sometimes', 'boolean']]);
        $now = CarbonImmutable::now();

        $kept = array_values(array_diff(GroupAlertCatalog::decodeEvents($target->events), Desks::ALERTS[$desk]));
        $all = GroupAlertCatalog::normaliseEvents([...$kept, ...Desks::alerts($desk, $data['events'] ?? [])]);
        $changes = [
            'label' => $this->clean($data['label'] ?? null),
            'events' => json_encode($all),
            'event_since' => json_encode((object) Desks::eventSince($target, $all, $now)),
            'desk_events' => json_encode(Desks::notices($desk, $data['notices'] ?? [])),
            'settings' => json_encode(GroupAlertCatalog::settings(($data['settings'] ?? []) + GroupAlertCatalog::decodeSettings($target->settings))),
            'is_active' => $data['is_active'] ?? (bool) $target->is_active,
            'updated_at' => $now->toIso8601String(),
        ];
        DB::table('whatsapp_groups')->where('id', $target->id)->update($changes);
        $this->audit('whatsapp_desks.target_updated', $id, after: ['events' => $all, 'notices' => json_decode($changes['desk_events'], true), 'is_active' => $changes['is_active']]);

        return response()->json(['target' => $this->presentTarget($this->target($id))]);
    }

    /**
     * DELETE /api/whatsapp-desks/targets/{id} — the desk stops writing there. A person's row goes;
     * a group that students or teachers are assigned to stays theirs.
     */
    public function destroyTarget(string $id): JsonResponse
    {
        $academy = $this->academy();
        $target = $this->target($id);
        $assigned = $target->kind !== 'DIRECT' && (
            DB::table('students')->where('academy_id', $academy)->where('whatsapp_group_id', $target->id)->exists()
            || DB::table('teachers')->where('academy_id', $academy)->where('whatsapp_group_id', $target->id)->exists()
            || DB::table('class_groups')->where('academy_id', $academy)->where('whatsapp_group_id', $target->id)->exists()
            || DB::table('trials')->where('academy_id', $academy)->where('whatsapp_group_id', $target->id)->exists()
        );
        if ($assigned) {
            DB::table('whatsapp_groups')->where('id', $target->id)->update([
                'kind' => 'LESSON', 'desk' => null, 'label' => null, 'events' => '[]', 'event_since' => '{}', 'desk_events' => '[]', 'updated_at' => now(),
            ]);
        } else {
            DB::table('whatsapp_groups')->where('id', $target->id)->delete();
        }
        // A sales section that was followed up there goes back to the main group.
        if ($target->desk === Desks::SALES && in_array($target->jid, array_column($departments = LeadWork::departments($academy), 'group_jid'), true)) {
            DB::table('crm_settings')->where('academy_id', $academy)->update(['departments' => json_encode(array_map(
                fn (array $d): array => $d['group_jid'] === $target->jid ? ['group_jid' => null, 'group_name' => null] + $d : $d, $departments,
            ))]);
        }
        $this->audit('whatsapp_desks.target_removed', $id, before: ['desk' => $target->desk, 'name' => $target->name]);

        return response()->json(['ok' => true]);
    }

    /** POST /api/whatsapp-desks/targets/{id}/test — a test message there, now, from the desk's number. */
    public function testTarget(string $id, GroupAlerts $alerts): JsonResponse
    {
        $academy = $this->academy();
        $target = $this->target($id);
        $res = $alerts->sendTest($academy, (string) $target->id, $this->realUser(), CarbonImmutable::now());
        if (! $res['ok']) {
            return response()->json(['code' => strtoupper((string) ($res['error'] ?? 'send_failed')), 'message' => 'The test message could not be sent.'], $res['error'] === 'not_connected' ? 409 : 422);
        }

        return response()->json(['ok' => true]);
    }

    /**
     * PUT /api/whatsapp-desks/reading — how the read numbers are watched: how long somebody may
     * wait before the desk is told, the working hours, the day's report. One set for the three
     * desks, and the same one the sales page edits; what that page alone decides (opening leads,
     * Claude's reading, how long messages are kept) is left as it is.
     */
    public function updateReading(Request $request): JsonResponse
    {
        $academy = $this->academy();
        $data = $request->validate([
            'reply_minutes' => ['required', 'integer', 'min:1', 'max:720'],
            'escalate_minutes' => ['required', 'integer', 'min:2', 'max:1440', 'gt:reply_minutes'],
            'from' => ['required', 'date_format:H:i'],
            'to' => ['required', 'date_format:H:i'],
            'all_day' => ['sometimes', 'boolean'],
            'alerts' => ['required', 'boolean'],
            'report' => ['required', 'boolean'],
            'report_time' => ['required', 'date_format:H:i'],
        ]);
        if (isset($data['all_day'])) {
            $data['all_day'] = (bool) $data['all_day'];
        }
        $data['alerts'] = (bool) $data['alerts'];
        $data['report'] = (bool) $data['report'];
        Inbox::saveSettings($academy, $data + Inbox::settings($academy));
        $this->audit('whatsapp_desks.reading_updated', null, after: $data);

        return response()->json(['reading' => $this->reading($academy)]);
    }

    // =========================================================================
    // A desk's assistant
    // =========================================================================

    /** POST /api/whatsapp-desks/{desk}/agent/run — look now: the next minute's sweep does it. */
    public function runAgent(string $desk = Desks::SALES): JsonResponse
    {
        $academy = $this->academy();
        abort_unless(in_array($desk, Desks::DESKS, true), 404);
        $state = DeskAgent::state($academy, $desk);
        abort_if($state === null, 422, 'AGENT_OFF');
        abort_if($state['blocked'] !== null, 422, 'AGENT_'.$state['blocked']);
        DeskAgent::patch($academy, $desk, ['run_requested_at' => CarbonImmutable::now()->toIso8601String()]);

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/whatsapp-desks/agent/proposals/{id}/decide {approve} — the owner's own yes or no to
     * something the assistant asked the team: done under the owner's name, by the page's own rules.
     */
    public function decideProposal(Request $request, string $id): JsonResponse
    {
        $academy = $this->academy();
        $approve = (bool) $request->validate(['approve' => ['required', 'boolean']])['approve'];
        $proposal = DB::table('crm_agent_actions')->where('id', $id)->where('academy_id', $academy)->where('kind', 'PROPOSE')->where('status', 'PENDING')->lockForUpdate()->first();
        abort_if($proposal === null, 404);
        $payload = json_decode((string) $proposal->payload, true) ?: [];
        $leadId = (string) (json_decode((string) $proposal->lead_ids, true)[0] ?? '');
        if ($approve) {
            if (($payload['kind'] ?? null) === 'TRIAL') {
                // One asked before the assistant wrote the teacher and the hour down with it.
                abort_unless(isset($payload['teacher'], $payload['at'], $payload['minutes']), 422, 'AGENT_TRIAL_FROM_PAGE');
                $at = CarbonImmutable::parse((string) $payload['at']);
                abort_if($at->isPast(), 422, 'AGENT_TRIAL_PAST');
                abort_if((new TeacherTime)->clash((string) $payload['teacher'], $at, (int) $payload['minutes'], Inbox::timezone($academy)) !== null, 422, 'AGENT_TEACHER_BUSY');
            }
            $by = (string) (DB::table('users')->where('id', $this->ctx()->userId)->value('full_name') ?? '');
            $payload['undo'] = DB::transaction(fn (): array => SalesAgentTools::carryOut((string) $payload['kind'], $leadId, $payload, [
                'agent_action' => $id, 'why' => $proposal->reason, 'approved_by' => $by !== '' ? $by : null,
            ]));
        }
        DB::table('crm_agent_actions')->where('id', $id)->update([
            'status' => $approve ? 'APPROVED' : 'DECLINED', 'decided_by' => $this->realUser(), 'decided_at' => now(), 'payload' => json_encode($payload),
        ]);
        $this->audit('whatsapp_desks.agent_proposal_decided', $id, after: ['approve' => $approve, 'kind' => $payload['kind'] ?? null, 'lead_id' => $leadId]);

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/whatsapp-desks/agent/actions/{id}/undo — take back one change the assistant made to
     * a lead. What somebody has moved since stays as they put it.
     */
    public function undoAction(string $id): JsonResponse
    {
        $academy = $this->academy();
        $action = DB::table('crm_agent_actions')->where('id', $id)->where('academy_id', $academy)->lockForUpdate()->first();
        abort_if($action === null || ! AgentChange::undoable($action), 404);
        abort_unless(DB::transaction(fn (): bool => AgentChange::undo($academy, $action, $this->realUser(), $this->ctx()->role)), 409, 'AGENT_UNDO_CHANGED');

        return response()->json(['ok' => true]);
    }

    // =========================================================================
    // عين المدير
    // =========================================================================

    /**
     * GET /api/whatsapp-desks/watch?day= — what the review found for the owner: the notes still
     * open, the ones he closed lately, and one day's exact numbers on every read-only number.
     */
    public function watch(Request $request): JsonResponse
    {
        $academy = $this->academy();
        $zone = Inbox::timezone($academy);
        $asked = $request->validate(['day' => ['sometimes', 'date_format:Y-m-d']])['day'] ?? null;
        $today = CarbonImmutable::now($zone)->startOfDay();
        $day = $asked !== null ? CarbonImmutable::createFromFormat('Y-m-d', $asked, $zone)->startOfDay() : $today;
        if ($day->greaterThan($today)) {
            $day = $today;
        }

        $base = fn () => DB::table('whatsapp_findings as f')
            ->leftJoin('users as u', 'u.id', '=', 'f.user_id')->leftJoin('crm_inbox_lines as l', 'l.id', '=', 'f.line_id')
            ->where('f.academy_id', $academy)
            ->select(['f.*', 'u.full_name as user_name', 'l.name as line_name']);
        $shape = fn (object $f): array => [
            'id' => $f->id, 'desk' => $f->desk, 'source' => $f->source, 'kind' => $f->kind, 'severity' => $f->severity, 'status' => $f->status,
            'title' => $f->title, 'detail' => $f->detail, 'evidence' => $f->evidence, 'advice' => $f->advice, 'contact' => $f->contact,
            'user_name' => $f->user_name, 'line_name' => $f->line_name, 'day' => (string) $f->day,
            'at' => self::iso($f->created_at), 'decided_at' => self::iso($f->decided_at),
        ];
        $open = $base()->where('f.status', 'OPEN')
            ->orderByRaw("case f.severity when 'HIGH' then 0 when 'MEDIUM' then 1 else 2 end")->orderByDesc('f.created_at')->limit(100)->get();
        $closed = $base()->where('f.status', '!=', 'OPEN')->where('f.decided_at', '>=', Inbox::ts(CarbonImmutable::now()->subDays(14)))
            ->orderByDesc('f.decided_at')->limit(60)->get();

        return response()->json([
            'day' => $day->toDateString(),
            'today' => $today->toDateString(),
            'on' => collect(Desks::DESKS)->filter(fn (string $desk): bool => DeskWatch::state($academy, $desk) !== null)->values()->all(),
            'numbers' => DeskWatch::numbers($academy, $day),
            'open' => $open->map($shape)->all(),
            'open_total' => DB::table('whatsapp_findings')->where('academy_id', $academy)->where('status', 'OPEN')->count(),
            'closed' => $closed->map($shape)->all(),
            // المتابعة لحد الإغلاق: the owner's academy only; null everywhere else.
            'closure' => ClosureReport::for($academy, CarbonImmutable::now()),
        ]);
    }

    /**
     * PUT /api/whatsapp-desks/owner-features {name, on} — the owner switches one piece of his
     * assistant's follow-up off, or on again. What the server's own settings switched off stays off.
     */
    public function ownerFeature(Request $request): JsonResponse
    {
        $academy = $this->academy();
        abort_unless(OwnerAutomation::enabled($academy), 404);
        $data = $request->validate(['name' => ['required', Rule::in(OwnerAutomation::FEATURES)], 'on' => ['required', 'boolean']]);
        abort_if($data['on'] && in_array($data['name'], (array) config('ai.owner.off', []), true), 422, 'FEATURE_LOCKED');
        OwnerAutomation::switch($academy, $data['name'], (bool) $data['on']);
        $this->audit('whatsapp_desks.owner_feature', $academy, after: ['name' => $data['name'], 'on' => (bool) $data['on']]);

        return response()->json(['closure' => ClosureReport::for($academy, CarbonImmutable::now())]);
    }

    /** GET /api/whatsapp-desks/auto-followups — the forgotten customers' follow-up: its switch and its latest list. */
    public function autoFollowUps(): JsonResponse
    {
        return response()->json(AutoFollowUps::page($this->academy(), CarbonImmutable::now()));
    }

    /**
     * PUT /api/whatsapp-desks/auto-followups {enabled, cap} — switch the follow-up's trial run on or
     * off, and set how many a number may be given in a day. It sends nothing either way.
     */
    public function updateAutoFollowUps(Request $request): JsonResponse
    {
        $academy = $this->academy();
        abort_unless(Inbox::enabled($academy) && AutoFollowUps::ready(), 422, 'NOT_AVAILABLE');
        $data = $request->validate(['enabled' => ['required', 'boolean'], 'cap' => ['sometimes', 'integer', 'min:1', 'max:60']]);
        AutoFollowUps::save($academy, ['enabled' => (bool) $data['enabled']] + (isset($data['cap']) ? ['cap' => (int) $data['cap']] : []));
        $this->audit('whatsapp_desks.auto_followups', $academy, after: $data);

        return response()->json(AutoFollowUps::page($academy, CarbonImmutable::now()));
    }

    /**
     * POST /api/whatsapp-desks/findings/{id}/decide {status} — the owner's word on a note: dealt
     * with, or wrong (the review is shown its wrong notes, so it does not repeat them), or open again.
     */
    public function decideFinding(Request $request, string $id): JsonResponse
    {
        $academy = $this->academy();
        $status = (string) $request->validate(['status' => ['required', Rule::in(DeskWatch::STATUSES)]])['status'];
        $finding = DB::table('whatsapp_findings')->where('id', $id)->where('academy_id', $academy)->first();
        abort_if($finding === null, 404);
        DB::table('whatsapp_findings')->where('id', $id)->update([
            'status' => $status,
            'decided_by' => $status === 'OPEN' ? null : $this->realUser(),
            'decided_at' => $status === 'OPEN' ? null : now(),
        ]);
        $this->audit('whatsapp_desks.finding_decided', $id, after: ['status' => $status, 'kind' => $finding->kind], before: ['status' => $finding->status]);

        return response()->json(['ok' => true]);
    }

    /** POST /api/whatsapp-desks/{desk}/watch/run — review now: the next minute's sweep does it. */
    public function runWatch(string $desk): JsonResponse
    {
        $academy = $this->academy();
        abort_unless(in_array($desk, Desks::DESKS, true), 404);
        abort_if(DeskWatch::state($academy, $desk) === null, 422, 'WATCH_OFF');
        DeskWatch::patch($academy, $desk, ['run_requested_at' => CarbonImmutable::now()->toIso8601String()]);

        return response()->json(['ok' => true]);
    }

    // =========================================================================
    // Payments read off WhatsApp
    // =========================================================================

    /** GET /api/whatsapp-desks/claims/{id}/proof — the receipt's picture, as the customer sent it. */
    public function claimProof(string $id): StreamedResponse
    {
        $academy = $this->academy();
        $path = DB::table('whatsapp_payment_claims')->where('id', $id)->where('academy_id', $academy)->value('proof_path');
        abort_if(! is_string($path) || ! Storage::disk('local')->exists($path), 404);

        return Storage::disk('local')->response($path, null, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * POST /api/whatsapp-desks/claims/{id}/record {invoice_id, amount_minor?} — a person settles
     * what the reading could not: this payment goes on that bill.
     */
    public function recordClaim(Request $request, string $id, PaymentClaims $claims): JsonResponse
    {
        $academy = $this->academy();
        Gate::authorize('invoice.mark_paid');
        $data = $request->validate([
            'invoice_id' => ['required', 'uuid'],
            'amount_minor' => ['nullable', 'integer', 'min:1'],
        ]);
        $claim = DB::transaction(fn (): object => $claims->recordOn(
            $academy, $id, $data['invoice_id'], isset($data['amount_minor']) ? (int) $data['amount_minor'] : null,
            $this->realUser(), $this->ctx()->role, CarbonImmutable::now(),
        ));
        $this->audit('whatsapp_desks.claim_recorded', $id, after: ['invoice_id' => $data['invoice_id'], 'amount_minor' => (int) $claim->amount_minor]);

        return response()->json(['ok' => true]);
    }

    /** POST /api/whatsapp-desks/claims/{id}/dismiss {done} — recorded by hand already, or not a payment. */
    public function dismissClaim(Request $request, string $id, PaymentClaims $claims): JsonResponse
    {
        $academy = $this->academy();
        $done = (bool) $request->validate(['done' => ['required', 'boolean']])['done'];
        $claims->dismiss($academy, $id, $done, $this->realUser(), CarbonImmutable::now());
        $this->audit('whatsapp_desks.claim_dismissed', $id, after: ['done' => $done]);

        return response()->json(['ok' => true]);
    }

    // =========================================================================
    // Trial lessons
    // =========================================================================

    /** GET /api/whatsapp-desks/trials — the coming trial lessons and each one's WhatsApp group. */
    public function trials(): JsonResponse
    {
        $academy = $this->academy();
        $now = CarbonImmutable::now();
        $rows = DB::table('trials as tr')
            ->leftJoin('teachers as te', 'te.id', '=', 'tr.teacher_id')
            ->leftJoin('students as st', 'st.id', '=', 'tr.student_id')
            ->leftJoin('crm_leads as cl', 'cl.id', '=', 'tr.lead_id')
            ->leftJoin('whatsapp_groups as g', 'g.id', '=', 'tr.whatsapp_group_id')
            ->where('tr.academy_id', $academy)->where('tr.status', 'SCHEDULED')->whereNull('tr.deleted_at')
            ->whereBetween('tr.scheduled_at_utc', [$now->subMinutes(30)->format('Y-m-d\TH:i:s.uP'), $now->addDays(14)->format('Y-m-d\TH:i:s.uP')])
            ->orderBy('tr.scheduled_at_utc')->limit(100)
            ->get([
                'tr.id', 'tr.scheduled_at_utc', 'te.full_name as teacher',
                DB::raw('coalesce(st.full_name, cl.full_name, tr.lead_name) as student'),
                'g.jid as group_jid', 'g.name as group_name',
            ]);

        return response()->json(['trials' => $rows->map(fn (object $t): array => [
            'id' => $t->id, 'student' => $t->student, 'teacher' => $t->teacher, 'starts_at' => self::iso($t->scheduled_at_utc),
            'group_jid' => $t->group_jid, 'group_name' => $t->group_name,
        ])->all()]);
    }

    /**
     * PUT /api/whatsapp-desks/trials/{id}/group {jid} — the trial's own WhatsApp group (the family,
     * the teacher, the desk), where its reminders are posted; null clears it.
     */
    public function trialGroup(Request $request, string $id): JsonResponse
    {
        $academy = $this->academy();
        $data = $request->validate(['jid' => ['present', 'nullable', 'string', 'max:100', 'regex:/^[0-9-]+@g\.us$/']]);
        $trial = DB::table('trials')->where('id', $id)->where('academy_id', $academy)->whereNull('deleted_at')->first(['id']);
        abort_if($trial === null, 404);

        $groupId = null;
        if ($data['jid'] !== null) {
            $lineId = DB::table('whatsapp_desks')->where('academy_id', $academy)->where('desk', Desks::SALES)->value('send_line_id');
            $listing = $this->listGroups($academy, $lineId !== null ? (string) $lineId : 'main');
            if ($listing instanceof JsonResponse) {
                return $listing;
            }
            $match = collect($listing)->firstWhere('id', $data['jid']);
            if ($match === null || ! $match['can_send']) {
                return response()->json(['code' => $match === null ? 'NOT_A_MEMBER' : 'ADMINS_ONLY', 'message' => 'The sales desk\'s number cannot post in that group.'], 422);
            }
            $existing = DB::table('whatsapp_groups')->where('academy_id', $academy)->where('jid', $data['jid'])->first(['id']);
            $groupId = $existing !== null ? (string) $existing->id : (string) Str::uuid();
            if ($existing === null) {
                DB::table('whatsapp_groups')->insert([
                    'id' => $groupId, 'academy_id' => $academy, 'jid' => $data['jid'], 'kind' => 'LESSON', 'language' => 'ar',
                    'name' => $match['subject'] !== '' ? $match['subject'] : (string) $data['jid'],
                    'send_line_id' => $lineId, 'created_by' => $this->realUser(),
                ]);
            }
        }
        DB::table('trials')->where('id', $trial->id)->update(['whatsapp_group_id' => $groupId, 'updated_at' => now()]);
        $this->audit('whatsapp_desks.trial_group', $id, after: ['jid' => $data['jid']]);

        return response()->json(['ok' => true]);
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    /** @return array<string, mixed> */
    private function targetRules(): array
    {
        return [
            'label' => ['nullable', 'string', 'max:60'],
            'events' => ['present', 'array'],
            'events.*' => ['string'],
            'notices' => ['present', 'array'],
            'notices.*' => ['string'],
            'settings' => ['sometimes', 'array'],
            ...collect(GroupAlertCatalog::SETTING_BOUNDS)->mapWithKeys(fn (array $b, string $key): array => [
                "settings.{$key}" => ['sometimes', 'integer', "min:{$b[0]}", "max:{$b[1]}"],
            ])->all(),
        ];
    }

    /**
     * The groups a sending number is in, or the response saying why they cannot be listed.
     *
     * @return list<array{id: string, subject: string, size: int, announce: bool, is_admin: bool, can_send: bool}>|JsonResponse
     */
    private function listGroups(string $academy, string $sender): array|JsonResponse
    {
        if ($sender === 'main' || $sender === '') {
            $token = $this->sender->tokenFor($academy);
        } else {
            abort_unless(Str::isUuid($sender), 404);
            $line = $this->number('SEND', $sender);
            try {
                $token = $line->token !== null ? Crypt::decryptString((string) $line->token) : null;
            } catch (\Throwable) {
                $token = null;
            }
        }
        if ($token === null) {
            return response()->json(['code' => 'NOT_CONNECTED', 'message' => 'Link this number first.'], 409);
        }
        $res = $this->client->listGroups($token);
        if (! $res['ok']) {
            $error = (string) $res['error'];
            $notConnected = str_starts_with($error, 'http_409') || str_starts_with($error, 'http_401');

            return response()->json([
                'code' => $notConnected ? 'NOT_CONNECTED' : 'GATEWAY_UNAVAILABLE',
                'message' => $notConnected ? 'Link this number first.' : 'Could not reach the WhatsApp service. Please retry.',
            ], $notConnected ? 409 : 503);
        }

        return $res['groups'];
    }

    /**
     * @return array{name: string, desk?: string, user_id?: ?string}
     */
    private function numberInput(Request $request, string $academy, string $kind): array
    {
        abort_unless(in_array($kind, ['SEND', 'READ'], true), 404);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:60'],
            'desk' => [$kind === 'READ' ? 'required' : 'nullable', Rule::in(Desks::DESKS)],
            'user_id' => ['nullable', 'uuid', Rule::in(array_column($this->staff($academy), 'id'))],
            // The sales section it is the number of: who writes to it is that section's, and so is the
            // group told about them. Left out = as it was.
            'department' => ['sometimes', 'nullable', 'string', Rule::in(array_column(LeadWork::departments($academy), 'code'))],
        ]);
        if ($kind === 'SEND') {
            return ['name' => trim($data['name'])];
        }

        return ['name' => trim($data['name']), 'desk' => $data['desk'], 'user_id' => $data['user_id'] ?? null]
            + ($data['desk'] !== Desks::SALES ? ['department' => null] : (array_key_exists('department', $data) ? ['department' => $data['department']] : []));
    }

    /**
     * The gateway's view of a number, as the pairing screen shows it; a number the gateway already
     * holds as connected is marked so here too, since the webhook saying so may not have landed.
     *
     * @param  array<string, mixed>  $status
     * @return array{state: string, qr: ?string, phone: ?string, load: ?array<string, ?int>}
     */
    private function live(string $kind, object $line, array $status): array
    {
        $state = (string) ($status['state'] ?? 'disconnected');
        $phone = $line->phone;
        $load = null;
        if ($state === 'connected') {
            $digits = preg_replace('/\D+/', '', explode(':', explode('@', (string) ($status['phoneJid'] ?? ''))[0])[0]) ?? '';
            $phone = preg_match('/^[1-9][0-9]{7,14}$/', $digits) === 1 ? '+'.$digits : $phone;
            if ($line->status !== 'CONNECTED' || $line->phone !== $phone) {
                DB::table($this->table($kind))->where('id', $line->id)->update([
                    'status' => 'CONNECTED', 'phone' => $phone, 'connected_at' => DB::raw('coalesce(connected_at, now())'), 'updated_at' => now(),
                ]);
            }
            if ($kind === 'SEND' && $line->token !== null) {
                try {
                    $probe = $this->client->status(Crypt::decryptString((string) $line->token));
                    $load = $probe === null ? null : ['queue' => $probe['queue_depth'], 'sent_today' => $probe['sent_today'], 'daily_cap' => $probe['daily_cap']];
                } catch (\Throwable) {
                    $load = null;
                }
            }
        }
        $qr = $state === 'qr' ? ($this->gateway->getQr((string) $line->wa_session_id)['qr'] ?? null) : null;

        return ['state' => $state, 'qr' => $qr, 'phone' => $phone, 'load' => $load];
    }

    /** @return array<string, mixed> */
    private function presentTarget(object $g): array
    {
        $desk = (string) $g->desk;

        return [
            'id' => $g->id,
            'type' => $g->kind === 'DIRECT' ? 'person' : 'group',
            'jid' => $g->jid,
            'name' => $g->name,
            'label' => $g->label,
            'phone' => Desks::personPhone((string) $g->jid),
            'user_id' => $g->user_id,
            'events' => Desks::alerts($desk, GroupAlertCatalog::decodeEvents($g->events)),
            'notices' => Desks::notices($desk, is_string($g->desk_events) ? (json_decode($g->desk_events, true) ?: []) : []),
            'settings' => GroupAlertCatalog::decodeSettings($g->settings),
            'is_active' => (bool) $g->is_active,
        ];
    }

    /**
     * A desk's assistant as the screen shows it: its choices, why it cannot run, its last look,
     * what it asked that still waits, and the log of what it did (or, in a dry run, would have).
     * `about` is what a supervision or payments message was about; the sales one's are leads.
     *
     * @return array<string, mixed>
     */
    private function agent(string $academy, string $desk, mixed $raw): array
    {
        $options = DeskAgent::options($raw, $desk);
        $state = DeskAgent::state($academy, $desk);
        $last = DeskAgent::rows('crm_agent_runs', $academy, $desk)->where('steps', '>', 0)->orderByDesc('started_at')->first();
        $rows = DeskAgent::rows('crm_agent_actions', $academy, $desk)->orderByDesc('created_at')->orderByDesc('id')->limit(60)->get();
        $pending = DeskAgent::rows('crm_agent_actions', $academy, $desk)->where('kind', 'PROPOSE')->where('status', 'PENDING')->orderBy('created_at')->limit(15)->get();
        $all = $rows->concat($pending);
        $ids = fn (string $column): array => $all->flatMap(fn (object $a): array => json_decode((string) $a->{$column}, true) ?: [])->unique()->values()->all();
        $leads = DB::table('crm_leads')->where('academy_id', $academy)->whereIn('id', $ids('lead_ids'))->pluck('full_name', 'id');
        $people = DB::table('users')->whereIn('id', $ids('user_ids'))->pluck('full_name', 'id');
        $deciders = DB::table('users')->whereIn('id', $all->where('status', 'UNDONE')->pluck('decided_by')->filter()->unique()->all())->pluck('full_name', 'id');
        $sections = $desk === Desks::SALES ? LeadWork::departments($academy) : [];
        $allSections = DeskAgent::scoped() ? SalesSections::own($academy, SalesSections::main($academy)) : [];
        $own = $desk === Desks::SALES ? $allSections : [];
        $shape = function (object $a) use ($leads, $people, $deciders, $own, $allSections): array {
            $payload = json_decode((string) $a->payload, true) ?: [];
            $evidence = is_array($payload['evidence'] ?? null) ? $payload['evidence'] : null;

            return [
                'id' => $a->id, 'kind' => $a->kind, 'status' => $a->status, 'text' => $a->text, 'reason' => $a->reason, 'at' => self::iso($a->created_at),
                'proposal' => $a->kind === 'PROPOSE' ? ($payload['kind'] ?? null) : null,
                // A trial proposed with its teacher and hour can be said yes to from the page.
                'ready' => ($payload['kind'] ?? null) !== 'TRIAL' || isset($payload['teacher'], $payload['at'], $payload['minutes']),
                'result' => $payload['result'] ?? null, 'due' => $payload['due'] ?? null,
                // Something that could not wait: the first word on it, or a reminder.
                'urgent' => $payload['urgent'] ?? null,
                'leads' => collect(json_decode((string) $a->lead_ids, true) ?: [])->map(fn (string $id): array => ['id' => $id, 'name' => $leads[$id] ?? null])->all(),
                'people' => collect(json_decode((string) $a->user_ids, true) ?: [])->map(fn (string $id): ?string => $people[$id] ?? null)->filter()->values()->all(),
                'about' => collect($payload['about'] ?? [])->map(fn (array $x): array => ['kind' => $x['kind'] ?? null, 'name' => $x['name'] ?? null])
                    ->when($a->kind === Handovers::KIND, fn ($all) => $all->push(['kind' => null, 'name' => $payload['who'] ?? null]))->values()->all(),
                // Which of the desk's groups it was for, when it has more than one; and the desk it was handed to.
                'group' => $own !== [] ? ($own[$a->scope ?? '']['label'] ?? null) : null,
                'handed_to' => $a->kind === Handovers::KIND ? ['desk' => $payload['to'] ?? null, 'section' => $allSections[$payload['to_scope'] ?? '']['label'] ?? null] : null,
                'answers' => $payload['answers'] ?? null,
                // The message a change rests on, who said yes to it, and whether it can be taken back.
                'evidence' => $evidence !== null ? ['who' => $evidence['who'] ?? null, 'by' => $evidence['by'] ?? null, 'text' => (string) ($evidence['text'] ?? '')] : null,
                'approved_by' => $a->status === 'APPROVED' ? ($payload['by'] ?? null) : null,
                'undoable' => AgentChange::undoable($a),
                'undone_by' => $a->status === 'UNDONE' ? ($deciders[$a->decided_by] ?? null) : null,
            ];
        };

        return [
            'enabled' => $options['enabled'], 'mode' => $options['mode'], 'acts' => $options['acts'], 'every_minutes' => $options['every_minutes'],
            'group_id' => $options['group_id'], 'per_day' => $options['per_day'], 'per_person_daily' => $options['per_person_daily'],
            // Each sales section and the group it is followed up on; no id = the main group, or (with a
            // name) one the sales page chose that is not among this desk's groups.
            'sections' => array_map(function (array $d) use ($academy): array {
                $id = $d['group_jid'] !== null ? DB::table('whatsapp_groups')->where('academy_id', $academy)->where('desk', Desks::SALES)->where('jid', $d['group_jid'])->value('id') : null;

                return ['code' => $d['code'], 'name' => $d['name'], 'group_id' => $id, 'group_name' => $d['group_name']];
            }, $sections),
            'instructions' => $options['instructions'] ?? DeskAgent::defaultInstructions($desk),
            'default_instructions' => DeskAgent::defaultInstructions($desk),
            'every_choices' => DeskAgent::EVERY,
            'blocked' => $state['blocked'] ?? null,
            'run_requested' => $options['run_requested_at'] !== null,
            'last_run' => $last === null ? null : ['at' => self::iso($last->started_at), 'status' => $last->status, 'mode' => $last->mode, 'summary' => $last->summary],
            'proposals' => $pending->map($shape)->values()->all(),
            'log' => $rows->map($shape)->values()->all(),
        ];
    }

    /**
     * A desk's review as its card shows it: the choices, and how its last look went.
     *
     * @return array<string, mixed>
     */
    private function watchOptions(string $desk, mixed $raw, ?object $last): array
    {
        $options = DeskWatch::options($raw, $desk);

        return [
            'enabled' => $options['enabled'], 'every_minutes' => $options['every_minutes'],
            'instructions' => $options['instructions'] ?? DeskWatch::defaultInstructions($desk),
            'default_instructions' => DeskWatch::defaultInstructions($desk),
            'every_choices' => DeskWatch::EVERY,
            'run_requested' => $options['run_requested_at'] !== null,
            'last_run' => $last === null ? null : [
                'at' => self::iso($last->started_at), 'status' => $last->status, 'chats' => (int) $last->chats, 'findings' => (int) $last->findings,
            ],
        ];
    }

    /**
     * The payments read off WhatsApp that a person has to look at, each with the bills its payer
     * still owes, then the latest ones that recorded themselves.
     *
     * @return list<array<string, mixed>>
     */
    private function claims(string $academy): array
    {
        $rows = DB::table('whatsapp_payment_claims as c')
            ->leftJoin('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->leftJoin('guardians as g', 'g.id', '=', 'c.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'c.student_id')
            ->leftJoin('crm_leads as d', 'd.id', '=', 'c.lead_id')
            ->where('c.academy_id', $academy)
            ->where(fn ($q) => $q->where('c.status', 'REVIEW')
                ->orWhere(fn ($r) => $r->where('c.status', 'RECORDED')->where('c.resolved_at', '>=', now()->subDays(14))))
            ->orderByRaw("case when c.status = 'REVIEW' then 0 else 1 end")->orderByDesc('c.last_at')->limit(60)
            ->get(['c.*', 'l.name as line_name', DB::raw('coalesce(g.full_name, s.full_name, d.full_name) as payer_name')]);

        return $rows->map(function (object $c) use ($academy): array {
            $bills = [];
            if ($c->status === 'REVIEW' && ($c->guardian_id !== null || $c->student_id !== null)) {
                $payer = ['guardians' => array_filter([$c->guardian_id]), 'students' => array_filter([$c->student_id]), 'lead' => null];
                if ($c->guardian_id !== null) {
                    $payer['students'] = DB::table('students')->where('guardian_id', $c->guardian_id)->whereNull('deleted_at')->pluck('id')->all();
                }
                $bills = PaymentClaims::openBills($academy, $payer)->map(fn (object $b): array => [
                    'id' => $b->id, 'payer_name' => $b->payer_name, 'period' => sprintf('%04d-%02d', (int) $b->period_year, (int) $b->period_month),
                    'remaining_minor' => (int) $b->remaining_minor, 'currency' => (string) $b->currency,
                ])->all();
            }

            return [
                'id' => $c->id, 'status' => $c->status, 'reason' => $c->reason, 'desk' => $c->desk, 'line_name' => $c->line_name,
                'name' => $c->contact_name, 'phone' => $c->contact_phone, 'payer_name' => $c->payer_name,
                'payer' => $c->guardian_id !== null ? 'GUARDIAN' : ($c->student_id !== null ? 'STUDENT' : ($c->lead_id !== null ? 'LEAD' : null)),
                'amount_minor' => $c->amount_minor !== null ? (int) $c->amount_minor : null, 'currency' => $c->currency,
                'method' => $c->method, 'reference' => $c->reference, 'paid_on' => $c->paid_on, 'note' => $c->note,
                'has_proof' => $c->proof_path !== null, 'at' => self::iso($c->last_at), 'resolved_at' => self::iso($c->resolved_at),
                'bills' => $bills,
                'recorded_on' => $c->status === 'RECORDED' ? PaymentClaims::billNames($academy, json_decode((string) $c->invoice_ids, true) ?: []) : [],
            ];
        })->all();
    }

    /**
     * How the read numbers are watched, without the sales page's own choices.
     *
     * @return array{reply_minutes: int, escalate_minutes: int, from: string, to: string, all_day: bool, alerts: bool, report: bool, report_time: string}
     */
    private function reading(string $academy): array
    {
        $all = Inbox::settings($academy);

        return [
            'reply_minutes' => $all['reply_minutes'], 'escalate_minutes' => $all['escalate_minutes'],
            'from' => $all['from'], 'to' => $all['to'], 'all_day' => $all['all_day'], 'alerts' => $all['alerts'],
            'report' => $all['report'], 'report_time' => $all['report_time'],
        ];
    }

    /**
     * The academy's active staff, for choosing whose number a read line is and who is written to.
     *
     * @return list<array{id: string, name: string, phone: ?string}>
     */
    private function staff(string $academy): array
    {
        return DB::table('user_roles as ur')->join('users as u', 'u.id', '=', 'ur.user_id')
            ->where('ur.academy_id', $academy)->where('u.is_active', true)->where('ur.role', '<>', 'TEACHER')
            ->orderBy('u.full_name')->get(['u.id', 'u.full_name', 'u.phone'])->unique('id')
            ->map(fn (object $u): array => [
                'id' => (string) $u->id, 'name' => (string) $u->full_name,
                'phone' => LessonGroupReminders::phone($u->phone),
            ])->values()->all();
    }

    private function table(string $kind): string
    {
        abort_unless(in_array($kind, ['SEND', 'READ'], true), 404);

        return $kind === 'SEND' ? 'whatsapp_send_lines' : 'crm_inbox_lines';
    }

    private function number(string $kind, string $id): object
    {
        $line = DB::table($this->table($kind))->where('id', $id)->where('academy_id', $this->ctx()->academyId)->whereNull('deleted_at')->first();
        abort_if($line === null, 404);

        return $line;
    }

    private function target(string $id): object
    {
        $target = DB::table('whatsapp_groups')->where('id', $id)->where('academy_id', $this->ctx()->academyId)->whereNotNull('desk')->first();
        abort_if($target === null, 404);

        return $target;
    }

    private function clean(mixed $value): ?string
    {
        $value = is_string($value) ? trim($value) : '';

        return $value !== '' ? $value : null;
    }

    private function gatewayDown(): JsonResponse
    {
        return response()->json(['message' => 'The WhatsApp gateway could not be reached.', 'code' => 'GATEWAY_UNAVAILABLE'], 502);
    }

    /** @param ?array<string, mixed> $after @param ?array<string, mixed> $before */
    private function audit(string $action, ?string $id, ?array $after = null, ?array $before = null): void
    {
        $ctx = $this->ctx();
        Audit::log($action, 'whatsapp_desk', $id ?? $ctx->academyId, $ctx->academyId, $ctx->userId, $ctx->role, after: $after, before: $before);
    }

    /** A Super Admin inside an academy has no row in its users: nothing to point `created_by` at. */
    private function realUser(): ?string
    {
        $id = $this->ctx()->userId;

        return is_string($id) && Str::isUuid($id) && DB::table('users')->where('id', $id)->exists() ? $id : null;
    }

    private function ctx(): AuthContext
    {
        return app(AuthContext::class);
    }

    /** The academy being set up; the owner's and the Super Admin's screen only. */
    private function academy(): string
    {
        $ctx = $this->ctx();
        abort_if($ctx->academyId === null, 403, 'Enter an academy to manage its WhatsApp desks.');
        Gate::authorize('settings.manage');
        abort_unless(in_array($ctx->role, LeadWork::MANAGERS, true), 403);

        return $ctx->academyId;
    }

    /** Since when a linked number has been out: its row last changed when it dropped. */
    private static function downSince(object $line): ?string
    {
        return in_array($line->status, ['DISCONNECTED', 'LOGGED_OUT'], true) ? self::iso($line->updated_at) : null;
    }

    private static function iso(mixed $at): ?string
    {
        return $at === null ? null : CarbonImmutable::parse((string) $at)->utc()->toIso8601ZuluString();
    }
}
