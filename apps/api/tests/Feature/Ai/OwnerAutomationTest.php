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

it('starts eligible personal work on the correct subscription model without spending API credit', function (string $task, bool $complex, string $expected) {
    config(['ai.owner.hybrid' => true]);
    Process::fake(function ($proc) {
        $data = json_decode($proc->input, true);

        return Process::result(json_encode([
            'text' => '', 'actions' => [['name' => 'finish', 'input' => ['summary' => 'ok']]],
            'model' => $data['complex'] ? 'opus' : 'sonnet',
        ]));
    });
    $ctx = new AuthContext('u', 'a', 'ACADEMY_OWNER', []);
    $reply = ($this->call)(OwnerAutomation::forTask($this->api, 'a', $task, $ctx, complex: $complex));
    expect($reply->recordedModel('api'))->toBe('owner-plan-'.$expected)
        ->and($this->api->calls)->toBeEmpty();
})->with([
    ['assistant', false, 'opus'], ['wa_watch', false, 'opus'], ['sales_agent', false, 'sonnet'],
    ['sales_agent', true, 'opus'], ['payments_agent', false, 'sonnet'], ['supervision_agent', true, 'opus'],
]);

it('keeps classifiers and staff decisions on the configured API with hybrid routing', function () {
    config(['ai.owner.hybrid' => true]);
    foreach (['agent_triage', 'crm_inbox'] as $task) {
        $this->api->says('api');
        expect(($this->call)(OwnerAutomation::forTask($this->api, 'a', $task))->text)->toBe('api');
    }
    $client = OwnerAutomation::forTask($this->api, 'a', 'sales_agent', incoming: [(object) ['triage' => 'FOR', 'user_id' => 'rep']], complex: true);
    $this->api->says('staff');
    expect($client)->toBe($this->api)->and(($this->call)($client)->text)->toBe('staff');
    Process::assertNothingRan();
});

it('tries the other plan model on a quick Opus failure and avoids the API', function () {
    config(['ai.owner.hybrid' => true]);
    Process::fake(fn ($p) => json_decode($p->input, true)['complex']
        ? Process::result(exitCode: 1)
        : Process::result('{"text":"","actions":[{"name":"finish","input":{}}],"model":"sonnet"}'));
    $client = OwnerAutomation::forTask($this->api, 'a', 'wa_watch');
    expect(($this->call)($client)->recordedModel('api'))->toBe('owner-plan-sonnet')
        ->and($this->api->calls)->toBeEmpty();
    Process::assertRanTimes(fn () => true, 2);
});

it('rejects unverified tools, falls back once and resumes on the plan after the cooldown', function () {
    config(['ai.owner.hybrid' => true]);
    Process::fake(fn () => Process::result('{"text":"","actions":[{"name":"pay","input":{}}],"model":"sonnet"}'));
    $client = OwnerAutomation::forTask($this->api, 'a', 'sales_agent');
    $this->api->says('api1')->says('api2');
    expect(($this->call)($client)->text)->toBe('api1');
    expect(($this->call)($client)->text)->toBe('api2');
    Process::assertRanTimes(fn () => true, 1);
    $this->travel(121)->seconds();
    Process::fake(fn () => Process::result('{"text":"","actions":[{"name":"finish","input":{}}],"model":"sonnet"}'));
    expect(($this->call)($client)->ownerPlan)->toBeTrue();
});

it('does not retry when both sources are exhausted', function () {
    config(['ai.owner.hybrid' => true]);
    Process::fake(fn () => Process::result(exitCode: 1));
    $this->api->script[] = new AiUnavailable('no_credit');
    $client = OwnerAutomation::forTask($this->api, 'a', 'sales_agent');
    expect(fn () => ($this->call)($client))->toThrow(AiUnavailable::class);
    expect(fn () => ($this->call)($client))->toThrow(AiUnavailable::class);
    expect($this->api->calls)->toHaveCount(1);
    Process::assertRanTimes(fn () => true, 1);
});
