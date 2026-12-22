<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class);

/**
 * The code behind the public site's "open your own" form, looked at by somebody who should not get
 * through: what a waiting sign-up leaves in the cache table, how often a code can be guessed, and
 * that the limits meant for a script do not shut out a visitor correcting their form.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    config([
        'billing.web_trial' => true, 'billing.web_course_signup' => true,
        'mail.mailers.trial.host' => 'smtp.example.test', 'mail.mailers.trial.username' => 'test',
        'mail.mailers.trial.password' => 'test', 'mail.mailers.trial.from.address' => 'trial@example.test',
        // The store the platform runs on, so what is looked at is the real row.
        'cache.default' => 'database',
    ]);
    app()->forgetInstance('cache');
    app()->forgetInstance('cache.store');
    Queue::fake();
    $this->mails = [];
    $this->mailDown = false;
    Mail::shouldReceive('mailer')->with('trial')->andReturnSelf();
    Mail::shouldReceive('raw')->andReturnUsing(function (string $text) {
        if ($this->mailDown) {
            throw new RuntimeException('smtp is down');
        }
        $this->mails[] = $text;

        return new stdClass;
    });
});

function proofAsk($test, array $overrides = [])
{
    return $test->postJson('/api/public/self-trial/start', array_merge([
        'intent' => 'courses', 'name' => 'Sara Trainer', 'phone' => '+201000000000',
        'email' => 'sara@example.com', 'academy' => 'Sara Courses', 'subdomain' => 'sara-courses',
        'password' => 'her-own-password', 'consent' => true, 'locale' => 'ar',
    ], $overrides));
}

function proofType($test, string $nonce, string $code)
{
    return $test->postJson('/api/public/self-trial/verify', compact('nonce', 'code'));
}

function proofCode($test): string
{
    preg_match('/^\d{6}$/m', (string) end($test->mails), $found);

    return $found[0];
}

function wrongCode(string $right): string
{
    return $right === '111111' ? '222222' : '111111';
}

it('leaves nothing readable about a waiting sign-up in the cache table, and still opens with the code', function () {
    $nonce = proofAsk($this)->assertOk()->json('nonce');
    $code = proofCode($this);

    $rows = DB::table('cache')->get();
    $all = $rows->map(fn ($r) => $r->key.'|'.$r->value)->implode("\n");
    expect($rows->count())->toBeGreaterThan(0)
        ->and($rows->filter(fn ($r) => str_contains($r->key, 'trial-code:'))->count())->toBe(1);
    foreach (['sara@example.com', 'Sara', '+201000000000', '$2y$', $code, hash('sha256', $code), $nonce] as $secret) {
        expect($all)->not->toContain($secret);
    }

    proofType($this, $nonce, $code)->assertOk()->assertJsonStructure(['ticket']);
    expect(DB::table('cache')->where('key', 'like', '%trial-code:%')->count())->toBe(0);
});

it('does not count a refused form against the visitor, nor against the contact form', function () {
    $this->createAcademy(overrides: ['subdomain' => 'taken-site']);
    $this->clearTenantContext();

    foreach (range(1, 8) as $i) {
        proofAsk($this, ['subdomain' => 'taken-site'])->assertUnprocessable();
    }
    proofAsk($this)->assertOk();

    $this->postJson('/api/public/demo-requests', ['name' => ''])->assertUnprocessable();
});

it('sends one visitor six codes an hour, whatever the addresses', function () {
    foreach (range(1, 6) as $i) {
        proofAsk($this, ['email' => "visitor{$i}@example.com", 'subdomain' => "site-number-{$i}"])->assertOk();
    }
    proofAsk($this, ['email' => 'visitor7@example.com', 'subdomain' => 'site-number-7'])->assertStatus(429);
    expect($this->mails)->toHaveCount(6);

    $this->travel(61)->minutes();
    proofAsk($this, ['email' => 'visitor7@example.com', 'subdomain' => 'site-number-7'])->assertOk();
});

it('does not charge the visitor for a message that never left', function () {
    $this->mailDown = true;
    foreach (range(1, 7) as $i) {
        proofAsk($this)->assertStatus(503);
    }
    $this->mailDown = false;
    proofAsk($this)->assertOk();
});

it('bounds the guesses at one email over every code sent to it, from any number of visitors', function () {
    $wrong = 0;
    foreach (range(1, 4) as $round) {
        $nonce = proofAsk($this->withServerVariables(['REMOTE_ADDR' => "10.0.0.{$round}"]))->assertOk()->json('nonce');
        $code = proofCode($this);
        foreach (range(1, 5) as $try) {
            proofType($this, $nonce, wrongCode($code))->assertUnprocessable();
            $wrong++;
        }
        // The sixth try at one code is refused even when it is right.
        proofType($this, $nonce, $code)->assertStatus(429);
        $this->travel(2)->minutes();
    }
    expect($wrong)->toBe(20);

    // A fresh code, typed right the first time: the day's guesses at this email are spent.
    $nonce = proofAsk($this->withServerVariables(['REMOTE_ADDR' => '10.0.0.9']))->assertOk()->json('nonce');
    proofType($this, $nonce, proofCode($this))->assertStatus(429);

    // Another email is not touched by it, and this one is free again the next day.
    $other = proofAsk($this, ['email' => 'mona@example.com', 'subdomain' => 'mona-courses'])->assertOk()->json('nonce');
    proofType($this, $other, proofCode($this))->assertOk();
    $this->travel(25)->hours();
    $nonce = proofAsk($this)->assertOk()->json('nonce');
    proofType($this, $nonce, proofCode($this))->assertOk()->assertJsonStructure(['ticket']);
});

it('sends one inbox ten codes a day at most', function () {
    foreach (range(1, 10) as $i) {
        proofAsk($this->withServerVariables(['REMOTE_ADDR' => "10.0.1.{$i}"]))->assertOk();
        $this->travel(2)->minutes();
    }
    proofAsk($this->withServerVariables(['REMOTE_ADDR' => '10.0.1.99']))->assertStatus(429);
    expect($this->mails)->toHaveCount(10);
});
