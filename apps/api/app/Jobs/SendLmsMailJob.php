<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Mail\LmsNotice;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\Mail;
use Throwable;

/**
 * Hands one course-site message to the mail server, away from the request that caused it: a slow
 * or failing mail server must never hold up an order or a sign-up.
 *
 * It reads no table. Everything it sends was worded when it was queued.
 */
final class SendLmsMailJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;

    public int $tries = 4;

    public int $timeout = 30;

    /** @param array<string, mixed> $notice */
    public function __construct(public readonly string $to, public readonly array $notice) {}

    /** @return list<int> */
    public function backoff(): array
    {
        return [60, 300, 1800];
    }

    public function handle(): void
    {
        $mailer = config('lms.mail.mailer');

        try {
            /** @phpstan-ignore-next-line the notice is shaped by LmsMail */
            Mail::mailer(is_string($mailer) && $mailer !== '' ? $mailer : null)->to($this->to)->send(new LmsNotice($this->notice));
        } catch (Throwable $e) {
            // No queue (sync): this runs inside the request that caused it, right after its commit.
            // There is nothing to retry and the order is already placed, so it must not turn into
            // an error page. On a real queue the worker retries, then failed() has the last word.
            if ($this->job === null || $this->job->getConnectionName() === 'sync') {
                $this->failed($e);

                return;
            }

            throw $e;
        }
    }

    /** After the last try. The address is not written whole: a log is not a place for one. */
    public function failed(?Throwable $e): void
    {
        logger()->error('A course-site email was not delivered', [
            'template' => $this->notice['template'] ?? null,
            'to' => preg_replace('/^(.).*(@.*)$/u', '$1***$2', $this->to),
            'error' => $e?->getMessage(),
        ]);
    }
}
