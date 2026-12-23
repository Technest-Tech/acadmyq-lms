<?php

declare(strict_types=1);

namespace App\Services\Ai;

use RuntimeException;

/**
 * Claude could not be asked: no key on this server, the key was refused, the account is out of
 * money or rate, or the service is down. `reason` is a short code the panel turns into words.
 */
final class AiUnavailable extends RuntimeException
{
    public function __construct(public readonly string $reason, ?\Throwable $previous = null)
    {
        parent::__construct("AI unavailable: {$reason}", 0, $previous);
    }
}
