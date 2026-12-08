<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Thin HTTP wrapper over the Wasender WhatsApp API (https://wasenderapi.com/api). The auth
 * token is per-academy and passed in on every call — this client holds NO token state, so one
 * instance serves every academy and a token can never leak between tenants. The token is never
 * logged.
 *
 * Only the endpoints the platform needs are wrapped: send-message, the number-on-WhatsApp check,
 * and the session status probe used by the "Test connection" admin action. All failures are
 * swallowed into a {ok:false, error} shape so callers (the WhatsAppSender seam, jobs) never throw
 * on a provider hiccup — they fall back to the wa.me deep-link path instead.
 */
final class WasenderClient
{
    /**
     * Send a plain-text WhatsApp message via Wasender.
     *
     * @param  string  $token  the academy's Wasender API token (decrypted, never logged)
     * @param  string  $to  recipient — E.164 (e.g. +201234567890) or a Wasender JID
     * @return array{ok: bool, message_id: ?string, error: ?string}
     */
    public function sendMessage(string $token, string $to, string $text): array
    {
        try {
            $res = $this->http($token)->post('/api/send-message', [
                'to' => $to,
                'text' => $text,
            ]);

            if (! $res->successful()) {
                return ['ok' => false, 'message_id' => null, 'error' => $this->errorFrom($res->status(), $res->json())];
            }

            $body = $res->json();
            $messageId = $body['data']['msgId'] ?? $body['data']['id'] ?? $body['msgId'] ?? $body['id'] ?? null;

            return ['ok' => true, 'message_id' => $messageId !== null ? (string) $messageId : null, 'error' => null];
        } catch (Throwable $e) {
            // Never surface the token or a stack trace to the caller; just a short reason.
            return ['ok' => false, 'message_id' => null, 'error' => $this->thrownReason($e)];
        }
    }

    /**
     * Send an image message (by public https URL) via the gateway, with an optional caption. The
     * gateway fetches the URL server-side and rejects non-public targets (SSRF guard), so a bad URL
     * surfaces here as a 4xx {ok:false,error} rather than an exception.
     *
     * @param  string  $token  the academy's gateway token (decrypted, never logged)
     * @param  string  $to  recipient — E.164 or a JID
     * @param  string  $imageUrl  public https URL of the image
     * @return array{ok: bool, message_id: ?string, error: ?string}
     */
    public function sendImage(string $token, string $to, string $imageUrl, ?string $caption = null): array
    {
        try {
            $payload = ['to' => $to, 'imageUrl' => $imageUrl];
            if ($caption !== null && $caption !== '') {
                $payload['caption'] = $caption;
            }
            $res = $this->http($token)->post('/api/send-message', $payload);

            if (! $res->successful()) {
                return ['ok' => false, 'message_id' => null, 'error' => $this->errorFrom($res->status(), $res->json())];
            }

            $body = $res->json();
            $messageId = $body['data']['msgId'] ?? $body['data']['id'] ?? $body['msgId'] ?? $body['id'] ?? null;

            return ['ok' => true, 'message_id' => $messageId !== null ? (string) $messageId : null, 'error' => null];
        } catch (Throwable $e) {
            return ['ok' => false, 'message_id' => null, 'error' => $this->thrownReason($e)];
        }
    }

    /**
     * Is the given number registered on WhatsApp? Best-effort — returns false on any error.
     */
    public function onWhatsApp(string $token, string $jid): bool
    {
        try {
            $res = $this->http($token)->get('/api/on-whatsapp/'.rawurlencode($jid));
            if (! $res->successful()) {
                return false;
            }
            $body = $res->json();

            return (bool) ($body['exists'] ?? $body['data']['exists'] ?? $body['onWhatsApp'] ?? false);
        } catch (Throwable) {
            return false;
        }
    }

    /**
     * Probe the WhatsApp session status for this token (powers the admin "Test connection").
     * Returns an uppercased status string (e.g. 'CONNECTED') or null when unreachable.
     */
    public function sessionStatus(string $token): ?string
    {
        return $this->status($token)['status'] ?? null;
    }

    /**
     * The session's status with what the gateway says about its send queue: how many messages wait,
     * how many went out today, and the number's cap for the day. The three are null on a gateway that
     * does not report them. Null altogether when unreachable.
     *
     * @return array{status: string, queue_depth: ?int, sent_today: ?int, daily_cap: ?int}|null
     */
    public function status(string $token): ?array
    {
        try {
            $res = $this->http($token)->get('/api/status');
            if (! $res->successful()) {
                return null;
            }
            $body = $res->json();
            $status = $body['status'] ?? $body['data']['status'] ?? null;
            if ($status === null) {
                return null;
            }

            $number = fn (string $key): ?int => is_numeric($body[$key] ?? null) ? (int) $body[$key] : null;

            return [
                'status' => strtoupper((string) $status),
                'queue_depth' => $number('queueDepth'),
                'sent_today' => $number('sentToday'),
                'daily_cap' => $number('dailyCap'),
            ];
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * The WhatsApp groups the academy's linked number belongs to.
     *
     * @return array{ok: bool, groups: list<array{id: string, subject: string, size: int, announce: bool, is_admin: bool, can_send: bool}>, error: ?string}
     */
    public function listGroups(string $token): array
    {
        try {
            $res = $this->http($token)->timeout(max(30, (int) config('services.wasender.timeout', 15)))->get('/api/groups');
            if (! $res->successful()) {
                return ['ok' => false, 'groups' => [], 'error' => $this->errorFrom($res->status(), $res->json())];
            }

            $groups = [];
            foreach ((array) ($res->json('groups') ?? []) as $g) {
                if (! is_array($g) || ! isset($g['id'])) {
                    continue;
                }
                $groups[] = [
                    'id' => (string) $g['id'],
                    'subject' => (string) ($g['subject'] ?? ''),
                    'size' => (int) ($g['size'] ?? 0),
                    'announce' => (bool) ($g['announce'] ?? false),
                    'is_admin' => (bool) ($g['isAdmin'] ?? false),
                    'can_send' => (bool) ($g['canSend'] ?? true),
                ];
            }

            return ['ok' => true, 'groups' => $groups, 'error' => null];
        } catch (Throwable) {
            return ['ok' => false, 'groups' => [], 'error' => 'transport_error'];
        }
    }

    /**
     * Make a new WhatsApp group owned by the academy's linked number, with these members in it.
     *
     * @param  list<string>  $phones  digits only, country code first
     * @return array{ok: bool, group: ?array{id: string, subject: string, size: int, invite_link: ?string}, error: ?string}
     */
    public function createGroup(string $token, string $subject, array $phones): array
    {
        try {
            $res = $this->http($token)->timeout(max(45, (int) config('services.wasender.timeout', 15)))
                ->post('/api/groups', ['subject' => $subject, 'participants' => array_values($phones)]);
            $g = $res->json('group');
            if (! $res->successful() || ! is_array($g) || ! isset($g['id'])) {
                return ['ok' => false, 'group' => null, 'error' => $this->errorFrom($res->status(), $res->json())];
            }

            return ['ok' => true, 'error' => null, 'group' => [
                'id' => (string) $g['id'],
                'subject' => (string) ($g['subject'] ?? $subject),
                'size' => (int) ($g['size'] ?? 0),
                'invite_link' => isset($g['inviteLink']) && is_string($g['inviteLink']) ? $g['inviteLink'] : null,
            ]];
        } catch (Throwable $e) {
            return ['ok' => false, 'group' => null, 'error' => $this->thrownReason($e)];
        }
    }

    /**
     * Tell the gateway which groups this academy's number listens in — the only chats whose typed
     * messages it passes on. An empty list stops it listening anywhere.
     *
     * @param  list<string>  $jids
     */
    public function watchGroups(string $token, array $jids): bool
    {
        try {
            return $this->http($token)->put('/api/watched-groups', ['jids' => array_values($jids)])->successful();
        } catch (Throwable) {
            return false;
        }
    }

    /**
     * What the gateway knows about a message it accepted: queued | sent | failed | unknown. Null when
     * the gateway cannot be asked — unreachable, or too old to have the route (a 404) — which callers
     * must treat as "no information", never as "lost".
     *
     * @return array{state: string, error: ?string}|null
     */
    public function messageState(string $token, string $messageId): ?array
    {
        try {
            $res = $this->http($token)->get('/api/messages/'.rawurlencode($messageId));
            if (! $res->successful()) {
                return null;
            }
            $state = $res->json('state');

            return is_string($state)
                ? ['state' => $state, 'error' => is_string($res->json('error')) ? $res->json('error') : null]
                : null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * A pre-configured PendingRequest: bearer auth, JSON, the configured base URL + timeout.
     */
    private function http(string $token): PendingRequest
    {
        return Http::withToken($token)
            ->acceptJson()
            ->asJson()
            ->baseUrl((string) config('services.wasender.base_url'))
            ->timeout((int) config('services.wasender.timeout', 15));
    }

    /**
     * Why a send threw. `gateway_unreachable` is the one case that is certain: the connection was
     * never made (host not found, connection refused), so the gateway never saw the message and it
     * is safe to send again. Anything else — a timeout above all — may have been accepted before the
     * reply was lost, so it stays the ambiguous `transport_error` that nothing retries.
     */
    private function thrownReason(Throwable $e): string
    {
        return preg_match('/cURL error (6|7)\b/', $e->getMessage()) === 1 ? 'gateway_unreachable' : 'transport_error';
    }

    /**
     * @param  array<string,mixed>|null  $body
     */
    private function errorFrom(int $status, ?array $body): string
    {
        $message = $body['message'] ?? $body['error'] ?? null;

        return $message !== null ? "http_{$status}: ".(string) $message : "http_{$status}";
    }
}
