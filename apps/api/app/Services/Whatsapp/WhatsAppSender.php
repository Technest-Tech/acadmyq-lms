<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Throwable;

/**
 * The single WhatsApp sending seam used by BOTH the manual controllers (invoice/academy-bill
 * "send") and the scheduled automation jobs. It decides per-academy between two transports:
 *
 *   • WASENDER  — when the academy has an active Wasender token, the message is delivered through
 *                 the Wasender API using THAT academy's token (full tenant isolation).
 *   • DEEPLINK  — the fallback (and today's default while tokens are not yet provisioned): build a
 *                 wa.me deep link the operator opens/sends manually. Behaviour is byte-identical to
 *                 the pre-seam manual flow.
 *
 * Token resolution + the send log are guarded by Schema::hasTable so this seam works unchanged
 * before and after the automation tables exist — it simply "lights up" the WASENDER path and
 * logging once academy_automation_settings / automation_send_log are migrated and a token is set.
 *
 * @phpstan-type SendResult array{transport: string, sent: bool, duplicate: bool, phone: string, message: string, deeplink: string, error: ?string, message_id: ?string}
 */
final class WhatsAppSender
{
    /**
     * Failures after which the same logical send may be tried again. Each is certain not to have
     * reached WhatsApp (so a second try cannot double a message) and can heal by itself: the gateway
     * was down or busy, the number was not linked at that moment, or the message was dropped from the
     * gateway's queue unsent. A timeout is deliberately absent — the gateway may have taken it.
     * Postgres regex, matched against automation_send_log.error.
     */
    private const RETRYABLE = '^(gateway_unreachable|no_active_session|http_(401|409|429|503)|expired|queue_cleared)';

    /** A failed send is only worth another try while it is still news. */
    private const RETRY_WINDOW_DAYS = 3;

    /** @var array<string,bool> memoised Schema::hasTable results (one instance per request/job). */
    private array $tableCache = [];

    public function __construct(private readonly WasenderClient $wasender) {}

    /**
     * Deliver $message to $toPhone for $academyId — via Wasender if the academy has an active
     * token, otherwise as a wa.me deep link for manual sending. Always returns a usable deep link.
     *
     * $meta drives the send log (and idempotency): automation_type, recipient_kind, recipient_id,
     * template_key, ref_type, ref_id, dedupe_key.
     *
     * @param  array<string,mixed>  $meta
     * @return SendResult
     */
    public function sendOrLink(string $academyId, string $toPhone, string $message, array $meta = []): array
    {
        $deeplink = $this->deeplink($toPhone, $message);

        // Idempotency: a logical send already handled (by dedupe_key) is never repeated — unless it
        // failed in a way that is safe and worth trying again, which this call then takes over.
        $dedupeKey = isset($meta['dedupe_key']) ? (string) $meta['dedupe_key'] : null;
        if ($dedupeKey !== null && $this->alreadySent($academyId, $dedupeKey) && ! $this->claimRetry($academyId, $dedupeKey)) {
            return $this->result('DEEPLINK', sent: false, duplicate: true, phone: $toPhone, message: $message, deeplink: $deeplink, error: null);
        }

        $token = $this->tokenFor($academyId, Desks::deskOfSend($meta));

        if ($token !== null && $toPhone !== '') {
            $res = $this->wasender->sendMessage($token, $toPhone, $message);
            $this->record($academyId, $toPhone, $meta, $res['ok'] ? 'SENT' : 'FAILED', 'WASENDER', $res['error'], $res['message_id']);

            return $this->result('WASENDER', sent: $res['ok'], duplicate: false, phone: $toPhone, message: $message, deeplink: $deeplink, error: $res['error'], messageId: $res['message_id']);
        }

        // Fallback: no active token (or no phone on file) → produce the wa.me link for manual send.
        $this->record($academyId, $toPhone, $meta, 'SKIPPED', 'DEEPLINK', null, null);

        return $this->result('DEEPLINK', sent: false, duplicate: false, phone: $toPhone, message: $message, deeplink: $deeplink, error: null);
    }

    /**
     * Deliver an image (by public https URL, optional caption) to $toPhone for $academyId via the
     * gateway. Unlike sendOrLink there is NO deep-link fallback — a wa.me link cannot carry media —
     * so with no active session this records a FAILED row and returns an error result. Used by the
     * external WhatsApp API; idempotency + logging mirror sendOrLink.
     *
     * @param  array<string,mixed>  $meta
     * @return SendResult
     */
    public function sendImage(string $academyId, string $toPhone, string $imageUrl, ?string $caption = null, array $meta = []): array
    {
        $meta['media_url'] = $imageUrl;
        $meta['media_type'] = 'image';
        $caption ??= '';

        $dedupeKey = isset($meta['dedupe_key']) ? (string) $meta['dedupe_key'] : null;
        if ($dedupeKey !== null && $this->alreadySent($academyId, $dedupeKey) && ! $this->claimRetry($academyId, $dedupeKey)) {
            return $this->result('WASENDER', sent: false, duplicate: true, phone: $toPhone, message: $caption, deeplink: '', error: null);
        }

        $token = $this->tokenFor($academyId, Desks::deskOfSend($meta));

        if ($token === null || $toPhone === '') {
            $error = $token === null ? 'no_active_session' : 'no_recipient';
            $this->record($academyId, $toPhone, $meta, 'FAILED', 'WASENDER', $error, null);

            return $this->result('WASENDER', sent: false, duplicate: false, phone: $toPhone, message: $caption, deeplink: '', error: $error);
        }

        $res = $this->wasender->sendImage($token, $toPhone, $imageUrl, $caption);
        $this->record($academyId, $toPhone, $meta, $res['ok'] ? 'SENT' : 'FAILED', 'WASENDER', $res['error'], $res['message_id']);

        return $this->result('WASENDER', sent: $res['ok'], duplicate: false, phone: $toPhone, message: $caption, deeplink: '', error: $res['error'], messageId: $res['message_id']);
    }

    /** Build a wa.me deep link from an E.164 phone + message (matches WhatsAppReportBuilder). */
    public function deeplink(string $phone, string $message): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';

        return 'https://wa.me/'.$digits.'?text='.rawurlencode($message);
    }

    /**
     * The academy's decrypted, active gateway token, or null when none is configured. Public accessor
     * for the callers that talk to the gateway directly (number-check / status on the external API).
     *
     * With a `$desk` ({@see Desks}) it is the token of the number that desk sends from, for an
     * academy that gave the desk a number of its own; for every other academy, and for a desk
     * without one, it is the academy's own number as ever.
     */
    public function tokenFor(string $academyId, ?string $desk = null): ?string
    {
        if ($desk !== null) {
            $line = Desks::sender($academyId, $desk);
            if ($line !== null) {
                return $line['token'];
            }
        }

        return $this->activeTokenFor($academyId);
    }

    /**
     * The academy's decrypted, active Wasender token, or null to fall back to the deep link.
     * Returns null until academy_automation_settings exists and a token is stored (so the seam
     * behaves as deep-link-only today and switches to WASENDER automatically once configured).
     */
    private function activeTokenFor(string $academyId): ?string
    {
        if (! $this->tableExists('academy_automation_settings')) {
            return null;
        }

        $row = DB::table('academy_automation_settings')
            ->where('academy_id', $academyId)
            ->first(['wasender_token']);

        if ($row === null || $row->wasender_token === null || $row->wasender_token === '') {
            return null;
        }

        try {
            return Crypt::decryptString((string) $row->wasender_token);
        } catch (Throwable) {
            // A token encrypted under a rotated APP_KEY can't be read — fall back to the deep link
            // rather than throw; the academy re-enters the token to restore automated delivery.
            return null;
        }
    }

    /**
     * Has this (academy, dedupe_key) send already been handled? Transport-agnostic: a prior real
     * send (SENT) OR a produced deep link (SKIPPED) both count, so a daily/periodic key never
     * double-fires regardless of whether a token was configured. A FAILED row counts too — whether
     * it may be tried again is {@see claimRetry()}'s call, not this one's.
     */
    private function alreadySent(string $academyId, string $dedupeKey): bool
    {
        if (! $this->tableExists('automation_send_log')) {
            return false;
        }

        return DB::table('automation_send_log')
            ->where('academy_id', $academyId)
            ->where('dedupe_key', $dedupeKey)
            ->exists();
    }

    /**
     * Take over a failed send for one more try. True only when the logged failure is one of the
     * RETRYABLE kinds and still recent; the row is moved to QUEUED in the same statement, so two
     * runs racing for the same key cannot both send, and {@see record()} writes the outcome back
     * onto that row. A try that dies before recording leaves the row QUEUED — handled, never doubled.
     */
    private function claimRetry(string $academyId, string $dedupeKey): bool
    {
        return DB::table('automation_send_log')
            ->where('academy_id', $academyId)
            ->where('dedupe_key', $dedupeKey)
            ->where('status', 'FAILED')
            ->where('created_at', '>=', now()->subDays(self::RETRY_WINDOW_DAYS))
            ->whereRaw('error ~ ?', [self::RETRYABLE])
            ->update(['status' => 'QUEUED', 'updated_at' => now()]) > 0;
    }

    /**
     * Append a send-log row (idempotent on academy_id+dedupe_key), or write the outcome of a retry
     * back onto the row {@see claimRetry()} took over. Never throws — logging must not break a send.
     *
     * @param  array<string,mixed>  $meta
     */
    private function record(string $academyId, string $phone, array $meta, string $status, string $transport, ?string $error, ?string $providerMessageId): void
    {
        if (! $this->tableExists('automation_send_log')) {
            return;
        }

        try {
            if (isset($meta['dedupe_key'])) {
                $retried = DB::table('automation_send_log')
                    ->where('academy_id', $academyId)
                    ->where('dedupe_key', (string) $meta['dedupe_key'])
                    ->where('status', 'QUEUED')
                    ->update([
                        'transport' => $transport,
                        'recipient_phone' => $phone !== '' ? $phone : null,
                        'status' => $status,
                        'error' => $error,
                        'provider_message_id' => $providerMessageId,
                        'updated_at' => now(),
                    ]);
                if ($retried > 0) {
                    return;
                }
            }

            DB::table('automation_send_log')->insertOrIgnore([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'automation_type' => isset($meta['automation_type']) ? (string) $meta['automation_type'] : 'MANUAL',
                'channel' => 'WHATSAPP',
                'transport' => $transport,
                'recipient_kind' => isset($meta['recipient_kind']) ? (string) $meta['recipient_kind'] : 'ACADEMY_OWNER',
                'recipient_id' => $meta['recipient_id'] ?? null,
                'recipient_phone' => $phone !== '' ? $phone : null,
                'template_key' => $meta['template_key'] ?? null,
                'ref_type' => $meta['ref_type'] ?? null,
                'ref_id' => $meta['ref_id'] ?? null,
                'status' => $status,
                'error' => $error,
                'provider_message_id' => $providerMessageId,
                'dedupe_key' => $meta['dedupe_key'] ?? null,
                'media_url' => $meta['media_url'] ?? null,
                'media_type' => $meta['media_type'] ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        } catch (Throwable) {
            // swallow — a logging failure must never abort the send/link
        }
    }

    private function tableExists(string $table): bool
    {
        return $this->tableCache[$table] ??= Schema::hasTable($table);
    }

    /**
     * @return SendResult
     */
    private function result(string $transport, bool $sent, bool $duplicate, string $phone, string $message, string $deeplink, ?string $error, ?string $messageId = null): array
    {
        return [
            'transport' => $transport,
            'sent' => $sent,
            'duplicate' => $duplicate,
            'phone' => $phone,
            'message' => $message,
            'deeplink' => $deeplink,
            'error' => $error,
            'message_id' => $messageId,
        ];
    }
}
