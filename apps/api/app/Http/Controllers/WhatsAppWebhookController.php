<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Whatsapp\Assistant;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\GroupAlerts;
use App\Services\Whatsapp\GroupInbox;
use App\Services\Whatsapp\PlatformWhatsApp;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Receives signed webhooks from the self-hosted WhatsApp gateway (apps/wa-gateway). The HMAC is
 * verified by the `wa.webhook` middleware before we get here, so the payload is trusted. The gateway
 * is unauthenticated to Laravel (no Sanctum session), so writes to tenant tables run inside an
 * explicit academy context (Tenancy::withContext) keyed by the academyId in the payload.
 *
 * Events handled:
 *   • connection.update — mirror the session state onto academy_automation_settings; a LOGGED_OUT
 *     (device unlinked or banned) raises an operator alert (the human-re-scan signal), and so does
 *     a DISCONNECTED, which the gateway sends only when a linked number stays down.
 *   • message.status    — move WhatsApp group alerts along sent → delivered → read (or back to
 *     FAILED for a retry), and flip an automation_send_log row to FAILED on a send failure (the
 *     synchronous send already recorded SENT/optimistic).
 *   • message.inbound   — a text typed in the academy's assistant group (the only chat the gateway
 *     reads): {@see Assistant} answers it when it is a known request.
 *   • chat.message      — a private message of a sales line (a rep's own number, linked for reading
 *     only): {@see Inbox} files it. Every event that carries a `lineId` belongs to such a line and
 *     is kept away from the academy's own number.
 *   • group.message     — a message in a group such a line is in: {@see GroupInbox} keeps it for
 *     the review of the desk's conversations. Nothing answers it.
 *   • send.paused       — the gateway's anti-ban brake stopped a number's queue because WhatsApp
 *     started refusing its messages; an operator is told, since the next step may be a ban.
 */
final class WhatsAppWebhookController extends Controller
{
    public function handle(Request $request): JsonResponse
    {
        $event = (string) $request->json('event', '');
        $academyId = (string) $request->json('academyId', '');
        $data = (array) $request->json('data', []);

        if ($academyId === '' || $event === '') {
            return response()->json(['ok' => false, 'error' => 'invalid_payload'], 422);
        }

        try {
            // Acadmyq's own number belongs to no academy, so none of the tables below know it.
            if ($academyId === PlatformWhatsApp::OWNER && $event !== 'send.paused') {
                $this->onPlatformNumber($event, (string) $request->json('sessionId', ''), $data);

                return response()->json(['ok' => true]);
            }
            // A sales line (a rep's own number, read only) is not the academy's number: its events
            // never touch the academy's connection or its send log.
            if (isset($data['lineId']) && is_string($data['lineId']) && $data['lineId'] !== '') {
                // A line is either read (a rep's own number) or sent from (a desk's reminder number).
                if (! $this->onSendLine($event, $academyId, (string) $request->json('sessionId', ''), $data)) {
                    $this->onSalesLine($event, $academyId, (string) $request->json('sessionId', ''), $data);
                }

                return response()->json(['ok' => true]);
            }
            match ($event) {
                'connection.update' => $this->onConnectionUpdate($academyId, (string) $request->json('sessionId', ''), $data),
                'message.status' => $this->onMessageStatus($academyId, $data),
                'send.paused' => $this->alertPaused($academyId, $data),
                'message.inbound' => $this->onInbound($academyId, $data),
                default => null,
            };
        } catch (Throwable $e) {
            // Never 500 the gateway — it would just retry. Log and acknowledge.
            Log::error('wa webhook handling failed', ['event' => $event, 'academy' => $academyId, 'err' => $e->getMessage()]);
        }

        return response()->json(['ok' => true]);
    }

    /**
     * A text typed in a group the academy's own number listens in: the WhatsApp assistant's, or the
     * sales assistant's when it talks from this number. Each takes only its own group's.
     *
     * @param  array<string,mixed>  $data
     */
    private function onInbound(string $academyId, array $data): void
    {
        $this->inAcademyContext($academyId, fn () => app(Assistant::class)->handleInbound($academyId, $data));
        $this->inAcademyContext($academyId, fn () => DeskAgent::heard($academyId, null, $data, CarbonImmutable::now()));
    }

    /** @param array<string,mixed> $data */
    private function onSalesLine(string $event, string $academyId, string $sessionId, array $data): void
    {
        $this->inAcademyContext($academyId, function () use ($event, $academyId, $sessionId, $data): void {
            if ($event === 'chat.message') {
                app(Inbox::class)->receive($academyId, $data);
            } elseif ($event === 'group.message') {
                // A group the read-only number is in: kept for the review, never answered.
                app(GroupInbox::class)->receive($academyId, $data);
                // The team's own group, while a desk's assistant is on trial there.
                DeskAgent::overheard($academyId, $data, CarbonImmutable::now());
            } elseif ($event === 'connection.update') {
                $change = app(Inbox::class)->connection($academyId, (string) $data['lineId'], $sessionId, $data);
                if ($change !== null && $change['down']) {
                    app(InboxAlerts::class)->lineDown($academyId, $change['line']);
                }
            }
        });
    }

    /**
     * An event of a desk's sending number ({@see Desks}). Its messages are in the same ledgers as
     * the academy's own, so their delivery reports are applied the same way; its connection is its
     * own row, never the academy's.
     *
     * @param  array<string,mixed>  $data
     * @return bool false when the line is not a sending number (a read-only line, or unknown)
     */
    private function onSendLine(string $event, string $academyId, string $sessionId, array $data): bool
    {
        $lineId = (string) $data['lineId'];
        if (! Desks::ready() || preg_match('/^[0-9a-f-]{36}$/i', $lineId) !== 1) {
            return false;
        }
        $line = $this->inAcademyContext($academyId, fn () => DB::table('whatsapp_send_lines')
            ->where('id', $lineId)->where('academy_id', $academyId)->whereNull('deleted_at')->first());
        if ($line === null) {
            return false;
        }

        if ($event === 'message.status') {
            $this->onMessageStatus($academyId, $data);
        } elseif ($event === 'message.inbound') {
            // A text typed in a group this number listens in: a desk's assistant's own group.
            $this->inAcademyContext($academyId, fn () => DeskAgent::heard($academyId, $lineId, $data, CarbonImmutable::now()));
        } elseif ($event === 'send.paused') {
            $this->alertPaused($academyId, $data);
        } elseif ($event === 'connection.update' && $line->wa_session_id === $sessionId) {
            // Only the line's current session speaks for it.
            $state = strtoupper((string) ($data['state'] ?? ''));
            if (! in_array($state, ['CONNECTED', 'DISCONNECTED', 'LOGGED_OUT'], true)) {
                return true;
            }
            $digits = preg_replace('/\D+/', '', explode(':', explode('@', (string) ($data['phoneJid'] ?? ''))[0])[0]) ?? '';
            $this->inAcademyContext($academyId, function () use ($academyId, $line, $state, $digits, $data): void {
                DB::table('whatsapp_send_lines')->where('id', $line->id)->update([
                    'status' => $state,
                    'updated_at' => now(),
                    ...($state === 'CONNECTED' ? ['connected_at' => now()] + (preg_match('/^[1-9][0-9]{7,14}$/', $digits) === 1 ? ['phone' => '+'.$digits] : []) : []),
                ]);
                // A QR nobody scanned in time is an abandoned pairing, not a number that dropped.
                if ($line->status === 'CONNECTED' && ($state === 'DISCONNECTED' || ($state === 'LOGGED_OUT' && ($data['reason'] ?? null) !== 'qr_timeout'))) {
                    app(InboxAlerts::class)->senderDown($academyId, $line);
                }
            });
            if ($line->status === 'CONNECTED' && $state === 'LOGGED_OUT' && ($data['reason'] ?? null) !== 'qr_timeout') {
                $this->slack(":warning: A desk's WhatsApp number («{$line->name}») of academy `{$academyId}` was logged out. Its reminders leave from the academy's own number until it is linked again.");
            }
        }

        return true;
    }

    /** @param array<string,mixed> $data */
    private function onPlatformNumber(string $event, string $sessionId, array $data): void
    {
        if (app(PlatformWhatsApp::class)->webhook($event, $sessionId, $data)) {
            Log::warning('The platform WhatsApp number is down: booking messages are waiting.', ['state' => $data['state'] ?? null]);
            $this->slack(':warning: Acadmyq\'s own WhatsApp number is disconnected. Booking confirmations and reminders are waiting until it is linked again (Super Admin → demo requests).');
        }
    }

    /** @param array<string,mixed> $data */
    private function onConnectionUpdate(string $academyId, string $sessionId, array $data): void
    {
        $state = strtoupper((string) ($data['state'] ?? ''));

        // Only the academy's CURRENT session speaks for it. A replaced session's late "logged out"
        // used to land after the new one connected and paint a working number as disconnected.
        $current = $this->inAcademyContext($academyId, function () use ($academyId, $sessionId, $state): bool {
            $row = DB::table('academy_automation_settings')->where('academy_id', $academyId);
            if ($sessionId !== '') {
                $row->where('wa_session_id', $sessionId);
            }

            return $row->update([
                'wasender_session_status' => $state !== '' ? $state : null,
                'updated_at' => now(),
            ]) > 0;
        });

        // A QR nobody scanned in time is an abandoned pairing, not a number that dropped.
        if ($current && $state === 'LOGGED_OUT' && ($data['reason'] ?? null) !== 'qr_timeout') {
            $this->alertLoggedOut($academyId, $data);
        }

        // The gateway only reports DISCONNECTED once a linked number has failed to come back for a
        // while — short drops heal by themselves and are never sent.
        if ($current && $state === 'DISCONNECTED') {
            $minutes = (int) ($data['downMinutes'] ?? 0);
            $queued = (int) ($data['queued'] ?? 0);
            Log::warning("WhatsApp session down for academy {$academyId} for {$minutes} min.", ['academy' => $academyId, 'queued' => $queued]);
            $this->slack(":warning: WhatsApp number of academy `{$academyId}` has been disconnected for {$minutes} min and is not coming back by itself ({$queued} messages waiting). Check the gateway.");
        }
    }

    /** @param array<string,mixed> $data */
    private function onMessageStatus(string $academyId, array $data): void
    {
        $msgId = isset($data['msgId']) ? (string) $data['msgId'] : '';
        $status = strtoupper((string) ($data['status'] ?? ''));
        if ($msgId === '' || $status === '') {
            return;
        }
        $error = isset($data['error']) ? (string) $data['error'] : null;

        $this->inAcademyContext($academyId, function () use ($academyId, $msgId, $status, $error) {
            // Group alerts track the whole walk — sent, delivered, read, failed — because "it reached
            // the group" is the promise that feature makes.
            app(GroupAlerts::class)->applyStatus($msgId, $status, $error, CarbonImmutable::now());

            // The send log's status stays SENT/FAILED (its enum has no DELIVERED/READ), but it records
            // WHEN the message reached a phone and when it was opened: "sent" alone only means the
            // gateway took it, and a number with a broken login sends messages nobody can open. A
            // read without an earlier delivery receipt still proves it arrived.
            if (in_array($status, ['DELIVERED', 'READ', 'PLAYED'], true)) {
                DB::table('automation_send_log')
                    ->where('academy_id', $academyId)
                    ->where('provider_message_id', $msgId)
                    ->update([
                        'delivered_at' => DB::raw('coalesce(delivered_at, now())'),
                        ...($status === 'DELIVERED' ? [] : ['read_at' => DB::raw('coalesce(read_at, now())')]),
                    ]);
            }

            if ($status === 'FAILED') {
                DB::table('automation_send_log')
                    ->where('academy_id', $academyId)
                    ->where('provider_message_id', $msgId)
                    ->update([
                        'status' => 'FAILED',
                        'error' => $error ?? 'send_failed',
                        'updated_at' => now(),
                    ]);
            }
        });
    }

    /** @param array<string,mixed> $data */
    private function alertLoggedOut(string $academyId, array $data): void
    {
        $probableBan = (bool) ($data['probableBan'] ?? false);
        $reason = $probableBan ? 'probable ban (403)' : 'device unlinked / 14-day offline (401)';
        Log::warning("WhatsApp session logged out for academy {$academyId}: {$reason}. Re-scan required.", [
            'academy' => $academyId,
            'reasonCode' => $data['reasonCode'] ?? null,
            'probableBan' => $probableBan,
        ]);

        // Best-effort Slack ping so an operator re-scans quickly (the human-in-the-loop signal).
        $this->slack(":warning: WhatsApp session logged out for academy `{$academyId}` — {$reason}. An admin must re-scan the QR.");
    }

    /**
     * The gateway stopped sending for this number because WhatsApp is refusing its messages. The
     * queue starts again by itself at `until`; what needs a person is finding out why (too many
     * messages to people who never wrote to the number, a restriction on the account).
     *
     * @param  array<string,mixed>  $data
     */
    private function alertPaused(string $academyId, array $data): void
    {
        $reason = (string) ($data['reason'] ?? 'unknown');
        $until = (string) ($data['until'] ?? '');
        $phone = (string) ($data['phone'] ?? '');
        Log::warning("WhatsApp sending paused for academy {$academyId}: {$reason}.", [
            'academy' => $academyId, 'phone' => $phone, 'until' => $until,
        ]);

        $this->slack(":octagonal_sign: WhatsApp sending PAUSED for academy `{$academyId}` ({$phone}) — WhatsApp is refusing its messages: {$reason}. Sending resumes at {$until}. Check the number before it gets banned.");
    }

    private function slack(string $text): void
    {
        $token = (string) config('services.slack.notifications.bot_user_oauth_token', '');
        $channel = (string) config('services.slack.notifications.channel', '');
        if ($token === '' || $channel === '') {
            return;
        }
        try {
            Http::withToken($token)->asJson()->timeout(8)->post('https://slack.com/api/chat.postMessage', [
                'channel' => $channel,
                'text' => $text,
            ]);
        } catch (Throwable) {
            // Slack is best-effort; the Log::warning above is the durable record.
        }
    }

    /**
     * Run a closure inside the given academy's RLS context. The webhook has no authenticated user, so
     * the user GUC is empty; the academy + SUPER_ADMIN role are enough for the automation tables'
     * tenant_isolation policy (using academy_id = app.current_academy_id()).
     *
     * @template T
     *
     * @param  callable():T  $fn
     * @return T
     */
    private function inAcademyContext(string $academyId, callable $fn): mixed
    {
        $ctx = new AuthContext(userId: '', academyId: $academyId, role: 'SUPER_ADMIN', permissions: []);

        return Tenancy::withContext($ctx, $fn);
    }
}
