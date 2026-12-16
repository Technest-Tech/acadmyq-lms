<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\DemoBookings;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * Acadmyq's own WhatsApp number: the one that confirms and reminds about bookings made on the site.
 *
 * It pairs through the same gateway as the academies' numbers, under an id of its own that no academy
 * has, so neither side can send from the other's. The pairing rule is the one learned in
 * {@see WhatsAppConnection}: a live session is reported, never replaced, because creating a session
 * logs the previous device out.
 */
final class PlatformWhatsApp
{
    /** What the gateway knows this number by, in the field that holds an academy's id. */
    public const OWNER = 'acad0000-0000-4000-8000-000000000001';

    public function __construct(private readonly GatewayAdminClient $gateway, private readonly WasenderClient $sender) {}

    /**
     * Where the number stands, straight from the gateway, with the QR while it is being paired.
     *
     * @return array{state: string, qr: ?string, phone: ?string, last_connected_at: ?string, notify_phone: ?string}
     */
    public function status(): array
    {
        $row = $this->row();
        $sessionId = $row?->session_id;
        if ($sessionId === null) {
            return $this->present('disconnected', $row);
        }
        $live = $this->gateway->getStatus($sessionId);
        if (! $live['ok']) {
            return $this->present(($live['missing'] ?? false) ? 'disconnected' : 'unknown', $row);
        }

        return $this->seen($sessionId, $live);
    }

    /** Pair the number, or report the pairing already under way. @throws RuntimeException if the gateway is down */
    public function connect(): array
    {
        $sessionId = $this->row()?->session_id;
        if ($sessionId !== null) {
            $live = $this->gateway->getStatus($sessionId);
            if (! $live['ok'] && ! ($live['missing'] ?? false)) {
                throw new RuntimeException('gateway_unavailable');
            }
            if ($live['ok'] && ($live['state'] ?? null) !== 'logged_out') {
                return $this->seen($sessionId, $live);
            }
        }

        $made = $this->gateway->createSession(self::OWNER);
        if (! $made['ok'] || $made['token'] === null || $made['session_id'] === null) {
            throw new RuntimeException('gateway_unavailable');
        }
        $this->save(['session_id' => $made['session_id'], 'token' => Crypt::encryptString($made['token']), 'state' => 'QR', 'phone' => null]);

        return $this->present('qr', $this->row(), $this->gateway->getQr($made['session_id'])['qr'] ?? null);
    }

    /** Unlink the number. False when the gateway could not be reached: nothing was changed. */
    public function logout(): bool
    {
        $sessionId = $this->row()?->session_id;
        if ($sessionId !== null && ! $this->gateway->deleteSession($sessionId)) {
            return false;
        }
        $this->save(['session_id' => null, 'token' => null, 'state' => null, 'phone' => null]);

        return true;
    }

    public function notifyPhone(): ?string
    {
        return $this->row()?->notify_phone;
    }

    public function setNotifyPhone(?string $phone): void
    {
        $this->save(['notify_phone' => $phone]);
    }

    /** Is it linked, by the gateway's last word? Asked on a public page, so no call goes out. */
    public function linked(): bool
    {
        $row = $this->row();

        return $row !== null && $row->token !== null && $row->state === 'CONNECTED';
    }

    /** Can it send now? Asks the gateway when our copy says no, in case a report of it never arrived. */
    public function ready(): bool
    {
        return $this->linked() || ($this->row()?->token !== null && $this->status()['state'] === 'connected');
    }

    /** @return array{ok: bool, message_id: ?string, error: ?string} */
    public function send(string $to, string $text): array
    {
        $token = $this->row()?->token;
        if ($token === null) {
            return ['ok' => false, 'message_id' => null, 'error' => 'no_active_session'];
        }
        try {
            $plain = Crypt::decryptString($token);
        } catch (Throwable) {
            return ['ok' => false, 'message_id' => null, 'error' => 'no_active_session'];
        }

        return $this->sender->sendMessage($plain, $to, $text);
    }

    /**
     * The gateway's reports about this number. Only the current session speaks for it: a replaced
     * one's late "logged out" must not paint a working number as down.
     *
     * @param  array<string,mixed>  $data
     * @return bool whether a linked number has just dropped and a person should know
     */
    public function webhook(string $event, string $sessionId, array $data): bool
    {
        if ($event === 'message.status') {
            app(DemoBookings::class)->applyStatus((string) ($data['msgId'] ?? ''), strtoupper((string) ($data['status'] ?? '')), isset($data['error']) ? (string) $data['error'] : null);

            return false;
        }
        if ($event !== 'connection.update' || $sessionId !== $this->row()?->session_id) {
            return false;
        }
        $state = strtoupper((string) ($data['state'] ?? ''));
        $this->save(['state' => $state !== '' ? $state : null]);

        return $state === 'DISCONNECTED' || ($state === 'LOGGED_OUT' && ($data['reason'] ?? null) !== 'qr_timeout');
    }

    /** @param array<string,mixed> $live */
    private function seen(string $sessionId, array $live): array
    {
        $state = (string) ($live['state'] ?? 'disconnected');
        $digits = preg_replace('/\D/', '', strtok((string) ($live['phoneJid'] ?? ''), ':@') ?: '');
        $row = $this->row();
        if ($row->state !== strtoupper($state) || $row->phone !== ($digits ?: null)) {
            $this->save(['state' => strtoupper($state), 'phone' => $digits ?: null]);
        }

        return $this->present($state, $this->row(), $state === 'qr' ? ($this->gateway->getQr($sessionId)['qr'] ?? null) : null, isset($live['lastConnectedAt']) ? (string) $live['lastConnectedAt'] : null);
    }

    private function present(string $state, ?object $row, ?string $qr = null, ?string $connectedAt = null): array
    {
        return [
            'state' => $state, 'qr' => $qr, 'phone' => $row?->phone,
            'last_connected_at' => $connectedAt, 'notify_phone' => $row?->notify_phone,
        ];
    }

    private function row(): ?object
    {
        return self::asPlatform(fn () => DB::table('platform_whatsapp')->first());
    }

    /** @param array<string,mixed> $values */
    private function save(array $values): void
    {
        self::asPlatform(fn () => DB::table('platform_whatsapp')->updateOrInsert(['id' => 1], $values + ['updated_at' => DB::raw('now()')]));
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public static function asPlatform(callable $fn): mixed
    {
        return Tenancy::withContext(new AuthContext(Audit::SYSTEM_ACTOR_ID, null, 'SUPER_ADMIN', []), $fn);
    }
}
