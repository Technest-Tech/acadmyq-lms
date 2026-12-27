<?php

declare(strict_types=1);

namespace App\Services\Ai;

/**
 * One call to Claude. The only door the platform talks to the model through, so every call can be
 * metered ({@see AiBudget}) and tests can stand a scripted model in its place.
 */
interface Claude
{
    /**
     * @param  list<array<string, mixed>>  $messages  the conversation so far; an assistant turn's
     *                                                content is passed back exactly as it came
     * @param  list<array<string, mixed>>  $tools
     * @param  bool  $longRun  the conversation will be sent again with more added (many look-ups):
     *                         keep what was sent so far in the cache, not only the instructions
     * @param  bool  $hourly  the same instructions and tools are sent again within the hour, not within
     *                        five minutes: keep them cached for an hour, at twice the price to store
     *
     * @throws AiUnavailable when the model cannot be reached or refuses the call outright
     */
    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply;
}
