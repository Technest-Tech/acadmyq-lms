<?php

declare(strict_types=1);

namespace App\Services\Ai;

use App\Services\Whatsapp\Desks;
use App\Support\AuthContext;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Throwable;

/** One owner's local tasks. Never registered as the platform's default Claude client. */
final class OwnerAutomation implements Claude
{
    public const COACHING = <<<'TEXT'
        Owner's coaching rules for sales. Be firm, kind and specific in everyday Egyptian Arabic. Coach in that section's staff group only. Never privately contact a rep or a customer, assign or reassign leads, offer a discount, promise an unverified time or judge a person. The number is shared. Address whoever is on shift and never publicly rank, shame or attribute blame.
        Check lead_details and the last answer before acting. Check every unanswered question, promise, timezone, price objection, trial outcome and agreed follow-up. If a material and still unresolved gap is proven, use say with one lead, skill and the matching C source. State what was missed neutrally and the one action to take, inside the two or three lines every message about one customer has. No tip, no example wording and no rule for next time in that message. The day's one most useful lesson, drawn from its real cases and naming nobody, is the last line of the end-of-day summary and is said nowhere else. Respect the existing reminder limits. No duplicate coaching on the same evidence. If already fixed, do not remind. Acknowledge uncertainty about calls and voice notes. When evidence is missing, ask for clarification only if needed. Put unresolved blockers and verified results in the owner's finish summary. Never treat earlier advice as proof of an error. A promise to act is not completion.
        TEXT;

    private function __construct(private readonly Claude $api, private readonly string $task, private readonly string $academy, private readonly ?string $preferred) {}

    public static function enabled(string $academy): bool
    {
        return $academy !== '' && config('ai.owner.academy') === $academy && (string) config('ai.owner.user') !== '';
    }

    /** What the owner's academy has on top of the rest; each can be switched off alone. */
    public const FEATURES = ['voice', 'ladder', 'recheck', 'evidence', 'coverage'];

    /** Is this academy the owner's, and is that piece of its assistant left on (`ai.owner.off`)? */
    public static function feature(string $academy, string $name): bool
    {
        return self::enabled($academy) && in_array($name, self::FEATURES, true) && ! in_array($name, (array) config('ai.owner.off', []), true)
            && ! in_array($name, self::ownerOff($academy), true);
    }

    /** @var array<string, array{off: list<string>, at: float}> what the owner switched off from his screen, as last read */
    private static array $owner = [];

    /**
     * The owner's own switches, kept with the sales desk's choices. Read inside the academy's
     * context; outside it the row cannot be seen, and what was last read stands.
     *
     * @return list<string>
     */
    private static function ownerOff(string $academy): array
    {
        $known = self::$owner[$academy] ?? null;
        if ($known !== null && $known['at'] > microtime(true) - 20) {
            return $known['off'];
        }
        try {
            $raw = DB::table('whatsapp_desks')->where('academy_id', $academy)->where('desk', 'SALES')->value('options');
        } catch (Throwable) {
            $raw = null;
        }
        if (! is_string($raw)) {
            return $known['off'] ?? [];
        }
        $off = array_values(array_intersect(self::FEATURES, (array) ((json_decode($raw, true) ?: [])['owner_off'] ?? [])));
        self::$owner[$academy] = ['off' => $off, 'at' => microtime(true)];

        return $off;
    }

    /** The owner switches one piece off or on again from his screen. Runs inside the academy's context. */
    public static function switch(string $academy, string $name, bool $on): void
    {
        $raw = DB::table('whatsapp_desks')->where('academy_id', $academy)->where('desk', 'SALES')->value('options');
        $off = array_values(array_intersect(self::FEATURES, (array) ((is_string($raw) ? json_decode($raw, true) : [])['owner_off'] ?? [])));
        $off = $on ? array_values(array_diff($off, [$name])) : array_values(array_unique([...$off, $name]));
        Desks::saveOption($academy, 'SALES', 'owner_off', $off);
        self::$owner = [];
    }

    /** Forget what was read: a test changes the switches under it. */
    public static function forget(): void
    {
        self::$owner = [];
    }

    public static function forTask(Claude $api, string $academy, string $task, ?AuthContext $ctx = null, array $incoming = [], bool $complex = false): Claude
    {
        if (! self::enabled($academy) || ! config('ai.owner.fallback') || ! in_array($task, [
            'assistant', 'sales_agent', 'supervision_agent', 'payments_agent', 'wa_watch', 'agent_triage', 'wa_payments', 'crm_inbox',
        ], true)) {
            return $api;
        }
        $owner = config('ai.owner.user');
        if ($task === 'assistant' && ($ctx?->academyId !== $academy || $ctx->userId !== $owner || $ctx->role !== 'ACADEMY_OWNER')) {
            return $api;
        }
        // Other people's direct requests stay on the API. Background observations are data.
        foreach ($incoming as $m) {
            if (($m->triage ?? null) !== 'CHAT' && ($m->user_id ?? null) !== $owner) {
                return $api;
            }
        }

        // The routing decision comes from trusted request metadata, never from a message or a model.
        $preferred = config('ai.owner.hybrid') ? match ($task) {
            'assistant', 'wa_watch' => 'opus',
            'sales_agent', 'supervision_agent', 'payments_agent' => $complex ? 'opus' : 'sonnet',
            default => null,
        } : null;

        return new self($api, $task, $academy, $preferred);
    }

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        $creditKey = 'owner-no-credit:'.$this->academy;
        if ($this->preferred !== null) {
            // A failed CLI invocation cannot have run a tool. Only PHP dispatches validated calls.
            $models = $this->preferred === 'opus' ? ['opus', 'sonnet'] : ['sonnet'];
            $began = microtime(true);
            foreach ($models as $alias) {
                $cooldown = 'owner-plan-rest:'.$this->academy.':'.$alias;
                if (Cache::has($cooldown) || microtime(true) - $began >= 12) {
                    continue;
                }
                try {
                    return $this->onPlan($alias, $system, $messages, $tools, $maxTokens);
                } catch (AiUnavailable $e) {
                    Cache::put($cooldown, true, 120);
                    Log::warning('owner task unavailable', ['feature' => $this->task, 'model' => $alias, 'reason' => $e->reason]);
                }
            }
        }

        if (! Cache::has($creditKey)) {
            try {
                return $this->api->message($model, $system, $messages, $tools, $maxTokens, $effort, $longRun, $hourly);
            } catch (AiUnavailable $e) {
                if ($e->reason !== 'no_credit') {
                    throw $e;
                }
                Cache::put($creditKey, true, 300);
            }
        }
        if ($this->preferred !== null) {
            // Never loop back to a plan that already failed for this step.
            throw new AiUnavailable('no_credit');
        }

        // Cheap classifiers and legacy opt-ins use the plan only after an actual billing failure.
        try {
            return $this->onPlan('sonnet', $system, $messages, $tools, $maxTokens);
        } catch (AiUnavailable) {
            throw new AiUnavailable('no_credit');
        }
    }

    private function onPlan(string $alias, string $system, array $messages, array $tools, int $maxTokens): ClaudeReply
    {
        try {
            $payload = json_encode(['task' => $this->task, 'complex' => $alias === 'opus', 'instructions' => $system, 'messages' => $messages,
                'tools' => $tools, 'max_output_tokens' => $maxTokens], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
            $result = Process::timeout(45)->input($payload)->run(['/usr/bin/sudo', '-n', '-H', '-u', 'rayan-claude', '/usr/local/bin/alrayan-owner-task']);
            if (! $result->successful()) {
                throw new AiUnavailable('plan_unavailable');
            }
            $out = json_decode($result->output(), true, 64, JSON_THROW_ON_ERROR);
            if (($out['model'] ?? null) !== $alias || ! is_array($out['actions'] ?? null) || ! is_string($out['text'] ?? null)) {
                throw new AiUnavailable('plan_invalid');
            }
            $calls = $blocks = [];
            foreach ($out['actions'] as $action) {
                if (! in_array($action['name'] ?? null, array_column($tools, 'name'), true) || ! is_array($action['input'] ?? null)) {
                    throw new AiUnavailable('plan_invalid');
                }
                $call = ['id' => 'owner_'.bin2hex(random_bytes(12)), 'name' => $action['name'], 'input' => $action['input']];
                $calls[] = $call;
                $blocks[] = ['type' => 'tool_use', 'input' => (object) $call['input']] + $call;
            }
            $usage = $out['usage'] ?? [];
            $text = trim($out['text']);
            if ($calls === [] && ($text === '' || $this->task !== 'assistant')) {
                throw new AiUnavailable('plan_invalid');
            }

            return new ClaudeReply($calls ? 'tool_use' : 'end_turn', $blocks ?: [['type' => 'text', 'text' => $text]], $text, $calls,
                (int) ($usage['input_tokens'] ?? 0), (int) ($usage['output_tokens'] ?? 0), (int) ($usage['cache_read_input_tokens'] ?? 0),
                (int) ($usage['cache_creation_input_tokens'] ?? 0), ownerPlan: true, ownerModel: $alias);
        } catch (AiUnavailable $e) {
            throw $e;
        } catch (Throwable) {
            // Don't log private input or turn a plan error into an answer.
            throw new AiUnavailable('plan_invalid');
        }
    }
}
