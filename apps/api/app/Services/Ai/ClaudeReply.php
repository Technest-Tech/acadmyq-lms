<?php

declare(strict_types=1);

namespace App\Services\Ai;

/** What one call to Claude came back with: its words, the look-ups it asks for, and its tokens. */
final class ClaudeReply
{
    /**
     * @param  mixed  $content  the reply's content exactly as received, to hand back on the next call
     * @param  list<array{id: string, name: string, input: array<string, mixed>}>  $toolCalls
     */
    public function __construct(
        public readonly ?string $stopReason,
        public readonly mixed $content,
        public readonly string $text,
        public readonly array $toolCalls,
        public readonly int $inputTokens = 0,
        public readonly int $outputTokens = 0,
        public readonly int $cacheReadTokens = 0,
        public readonly int $cacheWriteTokens = 0,
        /** The part of `cacheWriteTokens` stored for an hour, which costs more to store. */
        public readonly int $cacheWriteHourTokens = 0,
        public readonly bool $ownerPlan = false,
        public readonly string $ownerModel = 'sonnet',
    ) {}

    public function recordedModel(string $apiModel): string
    {
        return $this->ownerPlan ? 'owner-plan-'.$this->ownerModel : $apiModel;
    }
}
