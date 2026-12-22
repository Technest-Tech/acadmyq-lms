<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Services\Lms\LmsWhatsApp;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Throwable;

/**
 * Sends one order message of a course site from the trainer's number, away from the request that
 * caused it. Already worded ({@see LmsWhatsApp}).
 *
 * With no number connected nothing is sent and nothing is logged: the buyer has the email, and there
 * is nobody here to press a wa.me link. A failure the sender knows never reached WhatsApp (the
 * gateway was down, the number was off for a minute) is tried again; any other is left, since a
 * second try could send the same message twice.
 */
final class SendLmsWhatsAppJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;

    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    public int $tries = 4;

    public int $timeout = 60;

    /** @param array<string, string> $meta the send log's columns, `dedupe_key` among them */
    public function __construct(
        public readonly string $academyId,
        public readonly string $phone,
        public readonly string $message,
        public readonly array $meta,
    ) {}

    public function handle(WhatsAppSender $sender): void
    {
        $context = new AuthContext(userId: self::SYSTEM_USER_ID, academyId: $this->academyId, role: 'SUPER_ADMIN', permissions: []);

        try {
            $result = Tenancy::withContext($context, fn (): ?array => $sender->tokenFor($this->academyId) === null
                ? null
                : $sender->sendOrLink($this->academyId, $this->phone, $this->message, $this->meta));
        } catch (Throwable $e) {
            // Inside the request that caused it (no queue), an order must not turn into an error page.
            if ($this->job === null || $this->job->getConnectionName() === 'sync') {
                logger()->error('A course-site WhatsApp message was not sent', ['error' => $e->getMessage()]);

                return;
            }

            throw $e;
        }

        // `duplicate` is the sender's word that this one is settled: sent, or not safe to repeat.
        if ($result !== null && ! $result['sent'] && ! $result['duplicate'] && $this->attempts() < $this->tries) {
            $this->release([60, 300, 1800][$this->attempts() - 1] ?? 1800);
        }
    }
}
