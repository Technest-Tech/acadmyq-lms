<?php

declare(strict_types=1);

namespace App\Services\Ai;

use App\Support\AuthContext;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * المساعد in the Super Admin's own panel: he asks about the company (its clients, who owes, what
 * came in and went out, support, sales) and Claude answers from the panel's pages, read only
 * ({@see PlatformTools}).
 *
 * The academies' assistant ({@see AcademyAssistant}) answers about ONE academy and is charged to
 * it. This one is ours: its own model and monthly cap (config `ai.platform`), its own record
 * (`platform_ai_turns`), and it never opens an academy's own students, lessons or bills.
 */
final class PlatformAssistant
{
    public function __construct(private readonly Claude $claude, private readonly PlatformTools $tools) {}

    /** @return array{status: string, answer: ?string, conversation_id: string} status: answered | capped | refused | failed */
    public function ask(AuthContext $ctx, string $question, ?string $conversationId): array
    {
        $now = CarbonImmutable::now();
        $conversationId ??= (string) Str::uuid7();

        $spent = (int) DB::table('platform_ai_turns')
            ->where('created_at', '>=', AiBudget::monthStart($now)->format('Y-m-d H:i:sP'))->sum('cost_micros');
        if ($spent >= (int) config('ai.platform.monthly_cap_cents') * AiBudget::MICROS_PER_CENT) {
            return ['status' => 'capped', 'answer' => null, 'conversation_id' => $conversationId];
        }

        $model = (string) config('ai.platform.model');
        $model = AiBudget::knows($model) ? $model : AiBudget::cheapestModel();
        $local = $now->setTimezone('Africa/Cairo');

        $messages = $this->history($ctx->userId, $conversationId);
        $messages[] = ['role' => 'user', 'content' => sprintf("[Now: %s %s, Cairo]\n\n%s", $local->englishDayOfWeek, $local->format('Y-m-d H:i'), trim($question))];

        $cost = 0;
        $used = [];
        $status = 'failed';
        $answer = null;
        try {
            $steps = (int) config('ai.assistant.max_steps', 6);
            for ($step = 1; $step <= $steps; $step++) {
                $reply = $this->claude->message($model, self::instructions(), $messages, PlatformTools::definitions(), (int) config('ai.assistant.max_tokens', 4000), (string) config('ai.assistant.effort', 'low'));
                $cost += AiBudget::cost($model, $reply->inputTokens, $reply->outputTokens, $reply->cacheReadTokens, $reply->cacheWriteTokens);

                if ($reply->stopReason === 'refusal') {
                    $status = 'refused';
                    break;
                }
                if ($reply->stopReason === 'tool_use' && $reply->toolCalls !== []) {
                    if ($step === $steps) {
                        break;
                    }
                    $results = [];
                    foreach ($reply->toolCalls as $call) {
                        $used[] = $call['name'];
                        $ran = $this->tools->run($call['name'], $call['input']);
                        $results[] = ['type' => 'tool_result', 'toolUseID' => $call['id'], 'content' => $ran['content'], 'isError' => ! $ran['ok']];
                    }
                    // Back exactly as it came, then every result in one user turn.
                    $messages[] = ['role' => 'assistant', 'content' => $reply->content];
                    $messages[] = ['role' => 'user', 'content' => $results];

                    continue;
                }
                if ($reply->text !== '') {
                    $status = 'answered';
                    $answer = str_replace(['**', '__'], '', $reply->text);
                }
                break;
            }
        } catch (AiUnavailable $e) {
            Log::warning('platform assistant: Claude unavailable', ['reason' => $e->reason, 'err' => $e->getPrevious()?->getMessage()]);
        }

        DB::table('platform_ai_turns')->insert([
            'id' => (string) Str::uuid7(),
            'user_id' => $ctx->userId,
            'conversation_id' => $conversationId,
            'question' => $question,
            'answer' => $answer,
            'status' => strtoupper($status),
            'tools' => json_encode(array_values(array_unique($used))),
            'model' => $model,
            'cost_micros' => $cost,
        ]);

        return ['status' => $status, 'answer' => $answer, 'conversation_id' => $conversationId];
    }

    /** @return list<array{role: string, content: string}> */
    private function history(string $userId, string $conversationId): array
    {
        return DB::table('platform_ai_turns')
            ->where('user_id', $userId)->where('conversation_id', $conversationId)->where('status', 'ANSWERED')
            ->orderByDesc('created_at')->orderByDesc('id')
            ->limit((int) config('ai.assistant.history_turns', 6))
            ->get(['question', 'answer'])->reverse()
            ->flatMap(fn (object $t): array => [
                ['role' => 'user', 'content' => (string) $t->question],
                ['role' => 'assistant', 'content' => (string) $t->answer],
            ])->values()->all();
    }

    /** The standing instructions: identical on every call, so they are read from the cache. */
    public static function instructions(): string
    {
        return <<<'TXT'
        You are the assistant inside the owner's panel of Acadmyq, a company that sells software to online academies, learning centres and course trainers. The person writing is the owner of the company. He asks about his own business: his clients, who owes money, what was collected and spent, support requests, sales leads, what needs him today.

        Every fact and number you give comes from a look-up made in this conversation. He acts on what you say, so when no look-up covers a question, or one fails, say plainly that you cannot see that. Never estimate or fill a gap from general knowledge.

        You see the company's side only. You cannot see inside a client's academy (its students' names, its lessons, its own bills or salaries). When he asks for that, tell him to enter that academy (the enter button in its file) and ask «المساعد الذكي» in its menu, if it is switched on for that client.

        You only read. You cannot send a message, record a payment or change a client. You may write a draft message for him to copy when he asks for one: short and polite, and open about what it is for.

        Each question starts with the date and hour in Cairo in square brackets. If a client's name could mean two clients, ask one short question back. Write a client's name exactly as the look-up gives it, never translated. The company's name is always written Acadmyq, in Latin letters.

        Reply in the language and dialect he wrote in: most often simple, direct Egyptian Arabic. Lead with the answer, then the few rows that support it. For a long list give the total and the ten rows that matter most. Plain text for a chat window: short lines, a "-" at the start of a list line. No tables, headings, asterisks or emoji. Write the finished answer once, without showing your working.

        Money is in whole units of its currency; write both, and never add different currencies together. Use the total a look-up gives; when it gives none, add carefully or leave it out. Say what a status means instead of its code. An unmarked lesson is one that took place and nobody recorded in the system: say that, never that the lesson or its payment is late. MANAGEMENT is the academy management system, LMS is the course platform, WHATSAPP is the WhatsApp service. A lapsed client is one whose period ended; an admin-suspended one was stopped by hand.
        TXT;
    }
}
