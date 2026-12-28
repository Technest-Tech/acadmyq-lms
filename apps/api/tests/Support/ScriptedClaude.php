<?php

declare(strict_types=1);

namespace Tests\Support;

use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
use RuntimeException;
use Throwable;

/** Claude for a test: replies come from a script, and every call is kept to look at. */
final class ScriptedClaude implements Claude
{
    /** @var list<ClaudeReply|Throwable> */
    public array $script = [];

    /** @var list<array{model: string, system: string, messages: array, tools: array, effort: string}> */
    public array $calls = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        $this->calls[] = compact('model', 'system', 'messages', 'tools', 'effort');
        $next = array_shift($this->script) ?? throw new RuntimeException('ScriptedClaude ran out of replies.');
        if ($next instanceof Throwable) {
            throw $next;
        }

        return $next;
    }

    /** The model asks for one look-up. */
    public function wants(string $tool, array $input = [], string $id = 'call_1'): self
    {
        $this->script[] = new ClaudeReply('tool_use', [['type' => 'tool_use', 'id' => $id, 'name' => $tool, 'input' => $input]], '', [['id' => $id, 'name' => $tool, 'input' => $input]], 1000, 100);

        return $this;
    }

    /** The model answers. */
    public function says(string $text, int $in = 2000, int $out = 300): self
    {
        $this->script[] = new ClaudeReply('end_turn', [['type' => 'text', 'text' => $text]], $text, [], $in, $out);

        return $this;
    }

    /** What the look-up handed back to the model on call number $n (1-based), decoded. */
    public function resultSeenOn(int $n): array
    {
        $last = end($this->calls[$n - 1]['messages']);

        return ['raw' => $last['content'][0]['content'], 'error' => $last['content'][0]['isError'], 'data' => json_decode($last['content'][0]['content'], true)];
    }

    /** @return list<string> the look-ups offered on the first call */
    public function offered(): array
    {
        return array_column($this->calls[0]['tools'], 'name');
    }
}
