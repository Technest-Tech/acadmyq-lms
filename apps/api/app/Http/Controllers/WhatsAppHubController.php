<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\Ai\AiBudget;
use App\Services\Crm\Inbox;
use App\Services\Whatsapp\DeskDaily;
use App\Services\Whatsapp\DeskJobs;
use App\Services\Whatsapp\DeskLog;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\GroupAlertCatalog;
use App\Services\Whatsapp\PaymentClaims;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppConnection;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Throwable;

/**
 * The WhatsApp page of an academy that has desks (`whatsapp.desks`): what the page needs beside
 * the desks themselves ({@see WhatsAppDeskController}) — each desk's jobs as switches, the last
 * messages it sent, the one daily report, what Claude cost this month — and the owner's word on a
 * conversation that waits. The owner and the Super Admin only.
 */
final class WhatsAppHubController extends Controller
{
    public function __construct(
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
        private readonly WhatsAppConnection $connection,
        private readonly AiBudget $budget,
    ) {}

    /** GET /api/whatsapp-desks/hub — no gateway call. */
    public function show(): JsonResponse
    {
        $academy = $this->academy();
        $now = CarbonImmutable::now();
        $standing = $this->budget->standing($academy, $now);

        return response()->json([
            'jobs' => DeskJobs::states($academy),
            'log' => DeskLog::recent($academy, $now),
            'daily' => DeskDaily::options($academy),
            'timezone' => Inbox::timezone($academy),
            'claude' => [
                'ready' => (string) config('ai.api_key') !== '',
                'state' => $standing['state'],
                'spent_cents' => (int) round($standing['spent_micros'] / AiBudget::MICROS_PER_CENT),
                'cap_cents' => intdiv($standing['cap_micros'], AiBudget::MICROS_PER_CENT),
            ],
        ]);
    }

    /**
     * GET /api/whatsapp-desks/load — asked of the gateway: how the academy's own number stands, and
     * what each sending number has sent today of its daily allowance.
     */
    public function load(): JsonResponse
    {
        $academy = $this->academy();
        $own = $this->connection->status($this->ctx());
        $lines = [];
        foreach (DB::table('whatsapp_send_lines')->where('academy_id', $academy)->whereNull('deleted_at')->where('status', 'CONNECTED')->get(['id', 'token']) as $line) {
            try {
                $lines[(string) $line->id] = $this->sentToday(Crypt::decryptString((string) $line->token));
            } catch (Throwable) {
                $lines[(string) $line->id] = null; // encrypted under a rotated key: has to be linked again
            }
        }

        return response()->json([
            'own' => [
                'state' => $own['state'], 'phone' => $own['phone'], 'last_connected_at' => $own['last_connected_at'],
                'load' => $own['state'] === 'connected' ? $this->sentToday($this->sender->tokenFor($academy)) : null,
            ],
            'lines' => (object) $lines,
        ]);
    }

    /** PUT /api/whatsapp-desks/{desk}/jobs/{job} {on, …choices} — switch one of the desk's jobs. */
    public function updateJob(Request $request, string $desk, string $job): JsonResponse
    {
        $academy = $this->academy();
        abort_unless(in_array($job, DeskJobs::JOBS[$desk] ?? [], true), 404);
        $data = $request->validate([
            'on' => ['required', 'boolean'],
            'reply_minutes' => ['sometimes', 'integer', 'min:1', 'max:720'],
            'escalate_minutes' => ['sometimes', 'integer', 'min:2', 'max:1440', 'gt:reply_minutes'],
            'times' => ['sometimes', 'array', 'min:1', 'max:6'],
            'times.*' => ['date_format:H:i'],
            'events' => ['sometimes', 'array'],
            'events.*' => ['string'],
            'mode' => ['sometimes', Rule::in(PaymentClaims::MODES)],
            ...collect(GroupAlertCatalog::SETTING_BOUNDS)->mapWithKeys(fn (array $b, string $key): array => [$key => ['sometimes', 'integer', "min:{$b[0]}", "max:{$b[1]}"]])->all(),
        ]);
        $values = array_diff_key($data, ['on' => 1]);
        DB::transaction(fn () => DeskJobs::set($academy, $desk, $job, (bool) $data['on'], $values, CarbonImmutable::now()));
        $this->audit('whatsapp_desks.job_updated', after: ['desk' => $desk, 'job' => $job, 'on' => (bool) $data['on']] + $values);

        return response()->json(['jobs' => DeskJobs::states($academy)]);
    }

    /** PUT /api/whatsapp-desks/daily — the one daily report: when, to whom, and what is in it. */
    public function updateDaily(Request $request): JsonResponse
    {
        $academy = $this->academy();
        $data = $request->validate([
            'enabled' => ['required', 'boolean'],
            'time' => ['required', 'date_format:H:i'],
            'target_id' => ['present', 'nullable', 'uuid'],
            'phone' => ['present', 'nullable', 'string', 'regex:/^\+[1-9][0-9]{7,14}$/'],
            'parts' => ['present', 'array'],
            'parts.*' => [Rule::in(DeskDaily::PARTS)],
        ]);
        abort_if($data['target_id'] !== null && ! DB::table('whatsapp_groups')->where('academy_id', $academy)->where('id', $data['target_id'])->whereNotNull('desk')->exists(), 422, 'TARGET_NOT_FOUND');
        abort_if($data['enabled'] && $data['target_id'] === null && $data['phone'] === null, 422, 'DAILY_NO_RECIPIENT');
        abort_if($data['enabled'] && $data['parts'] === [], 422, 'DAILY_EMPTY');
        DeskDaily::save($academy, [
            'enabled' => (bool) $data['enabled'], 'time' => $data['time'], 'target_id' => $data['target_id'],
            'phone' => $data['target_id'] === null ? $data['phone'] : null,
            'parts' => array_values(array_intersect(DeskDaily::PARTS, $data['parts'])),
        ]);
        $daily = DeskDaily::options($academy);
        $this->audit('whatsapp_desks.daily_updated', after: $daily);

        return response()->json(['daily' => $daily]);
    }

    /** GET /api/whatsapp-desks/chats/{id} — the last words of a conversation, on any desk's number. */
    public function chat(string $id): JsonResponse
    {
        $chat = $this->conversation($id);
        $messages = DB::table('crm_chat_messages')->where('chat_id', $chat->id)->orderByDesc('sent_at')->orderByDesc('id')->limit(12)
            ->get(['id', 'from_me', 'kind', 'body', 'sent_at'])->reverse()->values();

        return response()->json(['messages' => $messages->map(fn (object $m): array => [
            'id' => $m->id, 'from_me' => (bool) $m->from_me, 'kind' => $m->kind, 'body' => $m->body,
            'sent_at' => CarbonImmutable::parse((string) $m->sent_at)->utc()->toIso8601ZuluString(),
        ])->all()]);
    }

    /** POST /api/whatsapp-desks/chats/{id}/settle — it was answered, or needs no answer: the wait ends. */
    public function settleChat(string $id): JsonResponse
    {
        $chat = $this->conversation($id);
        Inbox::noAnswerNeeded($this->academy(), $chat, $this->actor());
        $this->audit('whatsapp_desks.chat_settled', $id);

        return response()->json(['before' => $chat->settled_at]);
    }

    /** POST /api/whatsapp-desks/chats/{id}/reopen {before} — that was a mistake: it waits again. */
    public function reopenChat(Request $request, string $id): JsonResponse
    {
        $before = $request->validate(['before' => ['present', 'nullable', 'date', 'before_or_equal:now']])['before'];
        $chat = $this->conversation($id);
        Inbox::waitAgain($this->academy(), (string) $chat->id, $before, $this->actor());
        $this->audit('whatsapp_desks.chat_reopened', $id);

        return response()->json(['ok' => true]);
    }

    /** POST /api/whatsapp-desks/claims/{id}/reopen — a payment put aside by mistake waits again. */
    public function reopenClaim(string $id): JsonResponse
    {
        $changed = DB::table('whatsapp_payment_claims')->where('id', $id)->where('academy_id', $this->academy())
            ->whereIn('status', ['DISMISSED', 'DONE'])->whereNotNull('resolved_at')->where('resolved_at', '>=', Inbox::ts(CarbonImmutable::now()->subDay()))
            ->update(['status' => 'REVIEW', 'resolved_by' => null, 'resolved_at' => null, 'updated_at' => now()]);
        abort_if($changed === 0, 404);
        $this->audit('whatsapp_desks.claim_reopened', $id);

        return response()->json(['ok' => true]);
    }

    /** @return ?array{sent_today: ?int, daily_cap: ?int} */
    private function sentToday(?string $token): ?array
    {
        $probe = $token === null ? null : $this->client->status($token);

        return $probe === null ? null : ['sent_today' => $probe['sent_today'], 'daily_cap' => $probe['daily_cap']];
    }

    private function conversation(string $id): object
    {
        $chat = DB::table('crm_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->where('c.id', $id)->where('c.academy_id', $this->academy())->whereNull('l.deleted_at')->first(['c.*']);
        abort_if($chat === null, 404);

        return $chat;
    }

    /** @param ?array<string, mixed> $after */
    private function audit(string $action, ?string $id = null, ?array $after = null): void
    {
        $ctx = $this->ctx();
        Audit::log($action, 'whatsapp_desk', $id ?? $ctx->academyId, $ctx->academyId, $ctx->userId, $ctx->role, after: $after);
    }

    /** Who a change is written under: the owner, or the system for a Super Admin inside the academy. */
    private function actor(): string
    {
        $id = $this->ctx()->userId;

        return is_string($id) && Str::isUuid($id) && DB::table('users')->where('id', $id)->exists() ? $id : Inbox::SYSTEM_USER_ID;
    }

    private function ctx(): AuthContext
    {
        return app(AuthContext::class);
    }

    private function academy(): string
    {
        $ctx = $this->ctx();
        abort_if($ctx->academyId === null, 403, 'Enter an academy to manage its WhatsApp desks.');
        Gate::authorize('settings.manage');
        abort_unless(in_array($ctx->role, LeadWork::MANAGERS, true), 403);

        return $ctx->academyId;
    }
}
