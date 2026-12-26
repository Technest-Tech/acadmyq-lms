<?php

declare(strict_types=1);

namespace App\Http\Controllers\Crm;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\Ai\AiBudget;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\GatewayAdminClient;
use App\Support\Audit;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * خطوط المبيعات in the panel ({@see Inbox}): the linked numbers and their set-up (the desk's
 * managers), who is waiting for an answer, and a conversation as the lead's card shows it.
 *
 * A rep sees the lines of her own sections, as she sees their leads. Nothing here can send a
 * WhatsApp message: a line is read, never written from.
 */
final class InboxController extends Controller
{
    use InteractsWithScheduling;

    /** Numbers one academy may link. Each is a socket the gateway keeps open. */
    private const MAX_LINES = 6;

    private const SHOWN_MESSAGES = 60;

    public function __construct(private readonly GatewayAdminClient $gateway) {}

    /** GET /api/crm/inbox — the lines, the desk's choices, and who is waiting now. */
    public function index(AiBudget $budget): JsonResponse
    {
        Gate::authorize('crm.read');
        $academy = $this->currentAcademyId();
        $mine = $this->sections();
        $manager = $this->manages();

        $lines = DB::table('crm_inbox_lines as l')->leftJoin('users as u', 'u.id', '=', 'l.user_id')
            ->where('l.academy_id', $academy)->whereNull('l.deleted_at')->where('l.desk', Desks::SALES)->orderBy('l.created_at')
            ->get(['l.id', 'l.name', 'l.department', 'l.user_id', 'u.full_name as user_name', 'l.phone', 'l.status', 'l.connected_at', 'l.last_message_at'])
            ->filter(fn (object $l): bool => LeadWork::sees($mine, $l->department))->values();
        $waiting = LeadWork::scope(InboxAlerts::waiting($academy, Desks::SALES), $mine, 'l.department')->limit(100)->get();
        $dayStart = CarbonImmutable::now()->setTimezone(Inbox::timezone($academy))->startOfDay();
        $today = DB::table('crm_chats')->where('academy_id', $academy)->where('last_at', '>=', Inbox::ts($dayStart))
            ->groupBy('line_id')->selectRaw('line_id, count(*) as n')->pluck('n', 'line_id');

        return response()->json([
            'manager' => $manager,
            'settings' => Inbox::settings($academy),
            'max_lines' => self::MAX_LINES,
            // Claude's readings stop for the month once the academy's allowance is used.
            'ai_paused' => $manager && Inbox::settings($academy)['ai'] && $budget->standing($academy)['state'] === 'capped',
            'lines' => $lines->map(fn (object $l): array => [
                'id' => $l->id, 'name' => $l->name, 'department' => $l->department,
                'user_id' => $l->user_id, 'user_name' => $l->user_name, 'phone' => $l->phone, 'status' => $l->status,
                'connected_at' => self::iso($l->connected_at), 'last_message_at' => self::iso($l->last_message_at),
                'today' => (int) ($today[$l->id] ?? 0),
                'waiting' => $waiting->where('line_id', $l->id)->count(),
            ])->all(),
            'waiting' => $waiting->map(fn (object $c): array => [
                'id' => $c->id, 'lead_id' => $c->lead_id, 'name' => $c->lead_name ?? $c->contact_name,
                'phone' => $c->contact_phone, 'known_as' => $c->known_as, 'line_id' => $c->line_id, 'line_name' => $c->line_name,
                'waiting_since' => self::iso($c->waiting_since), 'summary' => $c->summary, 'stage' => $c->stage, 'next_step' => $c->next_step,
            ])->all(),
        ]);
    }

    /** PUT /api/crm/inbox/settings — minutes, working hours, the report, whether Claude reads. */
    public function configure(Request $request): JsonResponse
    {
        $this->managersOnly();
        $academy = $this->currentAcademyId();
        $data = $request->validate([
            'reply_minutes' => ['required', 'integer', 'min:1', 'max:720'],
            'escalate_minutes' => ['required', 'integer', 'min:2', 'max:1440', 'gt:reply_minutes'],
            'from' => ['required', 'date_format:H:i'],
            'to' => ['required', 'date_format:H:i'],
            'alerts' => ['required', 'boolean'],
            'auto_lead' => ['required', 'boolean'],
            'ai' => ['required', 'boolean'],
            'report' => ['required', 'boolean'],
            'report_time' => ['required', 'date_format:H:i'],
            'keep_days' => ['required', 'integer', 'min:3', 'max:180'],
        ]);
        foreach (['alerts', 'auto_lead', 'ai', 'report'] as $flag) {
            $data[$flag] = (bool) $data[$flag];
        }
        DB::table('crm_settings')->upsert([['academy_id' => $academy, 'inbox' => json_encode($data)]], ['academy_id'], ['inbox']);
        Audit::log('crm.inbox_settings', 'academy', $academy, $academy, $this->ctx()->userId, $this->ctx()->role, after: $data);

        return response()->json(['settings' => Inbox::settings($academy)]);
    }

    /** POST /api/crm/inbox/lines — a number to link: whose it is and which section it sells for. */
    public function store(Request $request): JsonResponse
    {
        $this->managersOnly();
        $academy = $this->currentAcademyId();
        $data = $this->lineInput($request, $academy);
        $count = DB::table('crm_inbox_lines')->where('academy_id', $academy)->whereNull('deleted_at')->where('desk', Desks::SALES)->count();
        abort_if($count >= self::MAX_LINES, 422, 'INBOX_LINES_FULL');

        $id = (string) Str::uuid7();
        DB::table('crm_inbox_lines')->insert(['id' => $id, 'academy_id' => $academy, 'created_by' => $this->ctx()->userId] + $data);
        Audit::log('crm.inbox_line.create', 'crm_inbox_line', $id, $academy, $this->ctx()->userId, $this->ctx()->role, after: $data);

        return response()->json(['id' => $id], 201);
    }

    /** PATCH /api/crm/inbox/lines/{id} */
    public function update(Request $request, string $id): JsonResponse
    {
        $this->managersOnly();
        $academy = $this->currentAcademyId();
        $line = $this->line($id);
        $data = $this->lineInput($request, $academy);
        DB::table('crm_inbox_lines')->where('id', $line->id)->update($data + ['updated_at' => now()]);
        Audit::log('crm.inbox_line.update', 'crm_inbox_line', $id, $academy, $this->ctx()->userId, $this->ctx()->role,
            before: ['name' => $line->name, 'department' => $line->department, 'user_id' => $line->user_id], after: $data);

        return response()->json(['ok' => true]);
    }

    /**
     * DELETE /api/crm/inbox/lines/{id} — unlink the number and forget its messages. The leads and
     * their timelines stay: they are the desk's, not the line's.
     */
    public function destroy(string $id): JsonResponse
    {
        $this->managersOnly();
        $academy = $this->currentAcademyId();
        $line = $this->line($id);
        // Dropped locally only once the gateway has really let go: otherwise a live socket would
        // go on reading a number nobody can see in the panel.
        if ($line->wa_session_id !== null && ! $this->gateway->deleteSession((string) $line->wa_session_id)) {
            return response()->json(['message' => 'The WhatsApp gateway could not be reached.', 'code' => 'GATEWAY_UNAVAILABLE'], 502);
        }
        DB::table('crm_chat_messages')->where('academy_id', $academy)
            ->whereIn('chat_id', fn ($q) => $q->select('id')->from('crm_chats')->where('line_id', $line->id))->delete();
        DB::table('crm_inbox_lines')->where('id', $line->id)->update([
            'deleted_at' => now(), 'wa_session_id' => null, 'status' => 'LOGGED_OUT', 'updated_at' => now(),
        ]);
        Audit::log('crm.inbox_line.delete', 'crm_inbox_line', $id, $academy, $this->ctx()->userId, $this->ctx()->role, before: ['name' => $line->name, 'phone' => $line->phone]);

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/crm/inbox/lines/{id}/connect — start pairing: the QR the rep scans from her phone
     * (WhatsApp → Linked devices), exactly as she would link WhatsApp Web.
     */
    public function connect(string $id): JsonResponse
    {
        $this->managersOnly();
        $academy = $this->currentAcademyId();
        $line = $this->line($id);

        if ($line->wa_session_id !== null) {
            $status = $this->gateway->getStatus((string) $line->wa_session_id);
            if (! $status['ok'] && ! ($status['missing'] ?? false)) {
                // Unreachable is not "gone": pairing again now could unlink a healthy line.
                return response()->json(['message' => 'The WhatsApp gateway could not be reached.', 'code' => 'GATEWAY_UNAVAILABLE'], 502);
            }
            if ($status['ok'] && in_array($status['state'] ?? null, ['connected', 'qr'], true)) {
                return response()->json($this->live($line, $status));
            }
        }
        $created = $this->gateway->createSession($academy, (string) $line->id);
        if (! $created['ok'] || $created['session_id'] === null) {
            return response()->json(['message' => 'The WhatsApp gateway could not be reached.', 'code' => 'GATEWAY_UNAVAILABLE'], 502);
        }
        DB::table('crm_inbox_lines')->where('id', $line->id)->update([
            'wa_session_id' => $created['session_id'], 'status' => 'QR', 'updated_at' => now(),
        ]);
        Audit::log('crm.inbox_line.connect', 'crm_inbox_line', $id, $academy, $this->ctx()->userId, $this->ctx()->role, after: ['name' => $line->name]);
        $qr = $this->gateway->getQr((string) $created['session_id']);

        return response()->json(['state' => $qr['state'] ?? 'qr', 'qr' => $qr['qr'] ?? null, 'phone' => null]);
    }

    /** GET /api/crm/inbox/lines/{id}/status — where the pairing stands, straight from the gateway. */
    public function status(string $id): JsonResponse
    {
        $this->managersOnly();
        $line = $this->line($id);
        if ($line->wa_session_id === null) {
            return response()->json(['state' => 'disconnected', 'qr' => null, 'phone' => $line->phone]);
        }
        $status = $this->gateway->getStatus((string) $line->wa_session_id);
        if (! $status['ok']) {
            return response()->json(['state' => ($status['missing'] ?? false) ? 'disconnected' : 'unknown', 'qr' => null, 'phone' => $line->phone]);
        }

        return response()->json($this->live($line, $status));
    }

    /** GET /api/crm/leads/{id}/chats — the lead's WhatsApp conversations with the desk's lines. */
    public function forLead(string $id): JsonResponse
    {
        Gate::authorize('crm.read');
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->first(['id', 'department']);
        abort_unless($lead && LeadWork::sees($this->sections(), $lead->department), 404);

        $chats = $this->chats()->where('c.lead_id', $id)->orderByDesc('c.last_at')->limit(6)->get();

        return response()->json(['chats' => $chats->map(fn (object $c): array => $this->present($c))->all()]);
    }

    /** GET /api/crm/inbox/chats/{id} — one conversation (a parent's, or one not yet a lead). */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('crm.read');

        return response()->json(['chat' => $this->present($this->chat($id))]);
    }

    /**
     * POST /api/crm/inbox/chats/{id}/settle — "no answer needed": the customer's last word closed
     * the exchange. The wait ends; the lead goes back to an ordinary follow-up.
     */
    public function settle(string $id): JsonResponse
    {
        Gate::authorize('crm.manage');
        $academy = $this->currentAcademyId();
        $chat = $this->chat($id);
        if ($chat->waiting_since !== null) {
            Inbox::settle((string) $chat->id);
            $lead = $chat->lead_id === null ? null
                : DB::table('crm_leads')->where('id', $chat->lead_id)->whereNull('deleted_at')->lockForUpdate()->first();
            if ($lead !== null && $lead->next_action === 'REPLY' && $lead->payment_state === null && $lead->converted_student_id === null) {
                $at = Inbox::clock($academy, CarbonImmutable::now())->addMinutes(LeadWork::delays($academy)['retry']);
                Inbox::write((string) $chat->id, $lead, LeadWork::schedule('CONTACT', $at), (string) $this->ctx()->userId, ['event' => 'INBOX_SETTLED', 'via' => 'whatsapp_settled']);
            }
        }

        return response()->json(['ok' => true]);
    }

    /** @return array{name: string, department: ?string, user_id: ?string} */
    private function lineInput(Request $request, string $academy): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:60'],
            'department' => ['nullable', 'string', Rule::in(array_column(LeadWork::departments($academy), 'code'))],
            'user_id' => ['nullable', 'uuid', Rule::in(array_keys(LeadWork::team($academy)))],
        ]);

        return ['name' => trim($data['name']), 'department' => $data['department'] ?? null, 'user_id' => $data['user_id'] ?? null];
    }

    /**
     * The gateway's view of a line, as the pairing screen shows it. A line the gateway already
     * holds as connected is marked so here too: the webhook that says so may not have landed yet.
     *
     * @param  array<string, mixed>  $status
     * @return array{state: string, qr: ?string, phone: ?string}
     */
    private function live(object $line, array $status): array
    {
        $state = (string) ($status['state'] ?? 'disconnected');
        $phone = $line->phone;
        if ($state === 'connected') {
            $digits = preg_replace('/\D+/', '', explode(':', explode('@', (string) ($status['phoneJid'] ?? ''))[0])[0]) ?? '';
            $phone = preg_match('/^[1-9][0-9]{7,14}$/', $digits) === 1 ? '+'.$digits : $phone;
            if ($line->status !== 'CONNECTED' || $line->phone !== $phone) {
                DB::table('crm_inbox_lines')->where('id', $line->id)->update([
                    'status' => 'CONNECTED', 'phone' => $phone, 'connected_at' => DB::raw('coalesce(connected_at, now())'), 'updated_at' => now(),
                ]);
            }
        }
        $qr = $state === 'qr' ? ($this->gateway->getQr((string) $line->wa_session_id)['qr'] ?? null) : null;

        return ['state' => $state, 'qr' => $qr, 'phone' => $phone];
    }

    private function chats(): Builder
    {
        $query = DB::table('crm_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->where('c.academy_id', $this->currentAcademyId())->whereNull('l.deleted_at')->where('l.desk', Desks::SALES)
            ->select(['c.*', 'l.name as line_name', 'l.department']);

        return LeadWork::scope($query, $this->sections(), 'l.department');
    }

    private function chat(string $id): object
    {
        $chat = $this->chats()->where('c.id', $id)->first();
        abort_if($chat === null, 404);

        return $chat;
    }

    /** @return array<string, mixed> */
    private function present(object $c): array
    {
        $messages = DB::table('crm_chat_messages')->where('chat_id', $c->id)
            ->orderByDesc('sent_at')->orderByDesc('id')->limit(self::SHOWN_MESSAGES)->get(['id', 'from_me', 'kind', 'body', 'sent_at'])->reverse()->values();

        return [
            'id' => $c->id, 'line_id' => $c->line_id, 'line_name' => $c->line_name, 'lead_id' => $c->lead_id,
            'name' => $c->contact_name, 'phone' => $c->contact_phone, 'known_as' => $c->known_as,
            'last_at' => self::iso($c->last_at), 'waiting_since' => self::iso($c->waiting_since),
            'summary' => $c->summary, 'stage' => $c->stage, 'next_step' => $c->next_step, 'next_on' => $c->next_on,
            'read_at' => self::iso($c->read_at),
            // Read to the end, or written in since?
            'reading_current' => $c->read_upto !== null && $c->read_upto >= $c->last_at,
            'total' => (int) $c->messages,
            'messages' => $messages->map(fn (object $m): array => [
                'id' => $m->id, 'from_me' => (bool) $m->from_me, 'kind' => $m->kind, 'body' => $m->body, 'sent_at' => self::iso($m->sent_at),
            ])->all(),
        ];
    }

    private function line(string $id): object
    {
        $line = DB::table('crm_inbox_lines')->where('id', $id)->where('academy_id', $this->currentAcademyId())
            ->whereNull('deleted_at')->where('desk', Desks::SALES)->first();
        abort_if($line === null, 404);

        return $line;
    }

    /** @return list<string>|null */
    private function sections(): ?array
    {
        return LeadWork::visible($this->currentAcademyId(), $this->ctx()->userId, (string) $this->ctx()->role);
    }

    private function manages(): bool
    {
        return Gate::allows('crm.manage') && in_array($this->ctx()->role, LeadWork::MANAGERS, true);
    }

    /** Linking a number and the desk's choices are the manager's, as the sections are. */
    private function managersOnly(): void
    {
        Gate::authorize('crm.manage');
        abort_unless(in_array($this->ctx()->role, LeadWork::MANAGERS, true), 403);
    }

    private static function iso(mixed $at): ?string
    {
        return $at === null ? null : CarbonImmutable::parse((string) $at)->utc()->toIso8601ZuluString();
    }
}
