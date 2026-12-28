<?php

declare(strict_types=1);

use App\Services\Ai\AiUnavailable;
use App\Services\Ai\OwnerAutomation;
use App\Support\AuthContext;
use Illuminate\Support\Facades\Process;
use Tests\Support\ScriptedClaude;

beforeEach(function () {
    config(['ai.owner' => ['academy' => 'a', 'user' => 'u', 'fallback' => true]]);
    Process::fake(['*' => Process::result(output: '{"text":"","actions":[{"name":"finish","input":{"summary":"ok"}}],"model":"sonnet"}')]);
    $this->api = new ScriptedClaude;
    $this->call = fn ($client) => $client->message('test', 'test', [], [['name' => 'finish']], 50, 'medium');
});

it('keeps other users, tenants and staff requests on the API', function () {
    $api = $this->api;
    expect(OwnerAutomation::forTask($api, 'b', 'wa_watch'))->toBe($api)
        ->and(OwnerAutomation::forTask($api, 'a', 'assistant', new AuthContext('u2', 'a', 'ACADEMY_OWNER', [])))->toBe($api)
        ->and(OwnerAutomation::forTask($api, 'a', 'sales_agent', incoming: [(object) ['user_id' => null]]))->toBe($api)
        ->and(OwnerAutomation::forTask($api, 'a', 'platform'))->toBe($api);
    Process::assertNothingRan();
});

it('uses the API first, only retries the failed step on empty balance and checks again after five minutes', function () {
    $this->api->says('api');
    $this->api->script[] = new AiUnavailable('no_credit');
    $this->api->says('refilled');
    $owner = new AuthContext('u', 'a', 'ACADEMY_OWNER', []);
    $client = OwnerAutomation::forTask($this->api, 'a', 'assistant', $owner);
    expect(($this->call)($client)->text)->toBe('api');
    Process::assertNothingRan();
    $reply = ($this->call)($client);
    expect($reply->ownerPlan)->toBeTrue()->and($reply->toolCalls[0]['name'])->toBe('finish');
    expect(($this->call)($client)->ownerPlan)->toBeTrue();
    $this->travel(301)->seconds();
    expect(($this->call)($client)->text)->toBe('refilled');
});

it('never retries a rate limit, refused key or network error on the plan', function (string $reason) {
    $this->api->script[] = new AiUnavailable($reason);
    expect(fn () => ($this->call)(OwnerAutomation::forTask($this->api, 'a', 'sales_agent')))->toThrow(AiUnavailable::class);
    Process::assertNothingRan();
})->with(['rate_limited', 'key_refused', 'unreachable', 'error']);
