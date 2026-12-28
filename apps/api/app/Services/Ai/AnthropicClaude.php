<?php

declare(strict_types=1);

namespace App\Services\Ai;

use Anthropic\Client;
use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Core\Exceptions\AuthenticationException;
use Anthropic\Core\Exceptions\OverloadedException;
use Anthropic\Core\Exceptions\PermissionDeniedException;
use Anthropic\Core\Exceptions\RateLimitException;
use Anthropic\Messages\ToolUseBlock;
use GuzzleHttp\Client as GuzzleClient;

/**
 * The real {@see Claude}: Anthropic's Messages API through the official SDK, with the platform's key
 * (config/ai.php). The instructions are marked cacheable, so a conversation's later steps read them
 * at the cached price.
 */
final class AnthropicClaude implements Claude
{
    private ?Client $client = null;

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        try {
            $message = $this->client()->messages->create(
                maxTokens: $maxTokens,
                messages: $messages,
                model: $model,
                cacheControl: $longRun ? ['type' => 'ephemeral'] : null,
                outputConfig: ['effort' => $effort],
                // The tools come before the instructions in the prompt, so this one mark keeps both.
                system: [['type' => 'text', 'text' => $system, 'cacheControl' => ['type' => 'ephemeral'] + ($hourly ? ['ttl' => '1h'] : [])]],
                tools: $tools === [] ? null : $tools,
            );
        } catch (RateLimitException $e) {
            throw new AiUnavailable('rate_limited', $e);
        } catch (OverloadedException $e) {
            throw new AiUnavailable('overloaded', $e);
        } catch (AuthenticationException|PermissionDeniedException $e) {
            throw new AiUnavailable('key_refused', $e);
        } catch (APIStatusException $e) {
            // An account out of credit answers 400/402 with a billing error type.
            $empty = ($e->status === 402 && $e->getType() === 'billing_error' && $e->getErrorCode() === null)
                || (in_array($e->status, [400, 402], true) && preg_match('/credit balance is too low|insufficient credits|out of credits/i', (string) $e->getAPIMessage()));
            throw new AiUnavailable($empty ? 'no_credit' : 'error', $e);
        } catch (APIConnectionException $e) {
            throw new AiUnavailable('unreachable', $e);
        }

        $text = '';
        $calls = [];
        foreach ($message->content as $block) {
            if ($block->type === 'text') {
                $text .= $block->text;
            } elseif ($block instanceof ToolUseBlock) {
                $calls[] = ['id' => $block->id, 'name' => $block->name, 'input' => (array) $block->input];
            }
        }

        return new ClaudeReply(
            stopReason: $message->stopReason,
            content: $message->content,
            text: trim($text),
            toolCalls: $calls,
            inputTokens: (int) $message->usage->inputTokens,
            outputTokens: (int) $message->usage->outputTokens,
            cacheReadTokens: (int) ($message->usage->cacheReadInputTokens ?? 0),
            cacheWriteTokens: (int) ($message->usage->cacheCreationInputTokens ?? 0),
            cacheWriteHourTokens: (int) ($message->usage->cacheCreation->ephemeral1hInputTokens ?? 0),
        );
    }

    private function client(): Client
    {
        if ($this->client !== null) {
            return $this->client;
        }

        $key = trim((string) config('ai.api_key'));
        if ($key === '') {
            throw new AiUnavailable('not_configured');
        }

        // The SDK enforces no timeout of its own: the HTTP client carries it. One retry, so a
        // question never waits on Claude for more than twice the timeout.
        return $this->client = new Client(apiKey: $key, requestOptions: [
            'transporter' => new GuzzleClient(['timeout' => (float) config('ai.timeout', 45)]),
            'maxRetries' => 1,
        ]);
    }
}
