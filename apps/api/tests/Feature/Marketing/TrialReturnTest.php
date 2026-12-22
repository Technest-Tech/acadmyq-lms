<?php

declare(strict_types=1);

use App\Demo\WebTrials;
use App\Jobs\BuildTrialAcademyJob;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\RateLimiter;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * A visitor who closed the page gets back to the trial they opened: from any device, by proving the
 * same email again. Nobody else learns that the trial exists.
 */
beforeEach(function () {
    config([
        'billing.web_trial' => true, 'app.frontend_url' => 'https://site.example.test',
        'mail.mailers.trial.host' => 'smtp.example.test', 'mail.mailers.trial.username' => 'test',
        'mail.mailers.trial.password' => 'test', 'mail.mailers.trial.from.address' => 'trial@example.test',
    ]);
    RateLimiter::for('self-trial', fn () => []);
    RateLimiter::for('self-trial-code', fn () => []);
    config(['billing.web_trial_codes_per_hour' => 100]);
    Queue::fake();
    $this->mails = [];
    Mail::shouldReceive('mailer')->with('trial')->andReturnSelf();
    Mail::shouldReceive('raw')->andReturnUsing(function (string $text) {
        $this->mails[] = $text;

        return new stdClass;
    });
});

function trialPost($test, string $step, array $body)
{
    return $test->postJson('/api/public/self-trial/'.$step, $body);
}

/** Ask for a code at `$step` and type it: the answer to `verify`. */
function proveEmail($test, string $step, array $body)
{
    $nonce = trialPost($test, $step, $body)->assertOk()->json('nonce');

    return trialPost($test, 'verify', ['nonce' => $nonce, 'code' => explode("\n", end($test->mails))[1]]);
}

function trialForm(array $overrides = []): array
{
    return array_merge([
        'name' => 'Sample Visitor', 'phone' => '+201000000000', 'email' => 'visitor@example.com',
        'academy' => 'Example School', 'kind' => 'centre', 'consent' => true,
    ], $overrides);
}

it('brings a visitor back to the same trial from another device, while it builds and once it is ready', function () {
    proveEmail($this, 'start', trialForm())->assertOk()->assertJsonMissingPath('existing');
    $lead = WebTrials::latest('visitor@example.com');

    $again = proveEmail($this, 'back', ['email' => 'Visitor@Example.com'])->assertOk()->assertJsonPath('existing', true);
    trialPost($this, 'progress', ['ticket' => $again->json('ticket')])->assertExactJson(['status' => 'BUILDING']);

    app()->call([Queue::pushed(BuildTrialAcademyJob::class)->first(), 'handle']);

    // The message opens the details through its link and never carries the password itself.
    $mail = end($this->mails);
    expect($mail)->not->toContain($lead->trial_password);
    expect(preg_match('~https://site\.example\.test/contact\?intent=trial#trial=(\w{64})~', $mail, $link))->toBe(1);
    trialPost($this, 'progress', ['ticket' => $link[1]])->assertOk()
        ->assertJsonPath('status', 'READY')->assertJsonPath('user', $lead->trial_email)->assertJsonPath('password', $lead->trial_password);

    // Filling the form again with the same email opens the same academy, not a second one.
    $same = proveEmail($this, 'start', trialForm(['academy' => 'Another Name']))->assertOk()->assertJsonPath('existing', true);
    trialPost($this, 'progress', ['ticket' => $same->json('ticket')])->assertJsonPath('user', $lead->trial_email);
    Queue::assertPushed(BuildTrialAcademyJob::class, 1);

    // Once they choose their own password, the one we kept is not shown.
    $this->enterAcademyAsSuperAdmin($lead->trial_academy_id);
    DB::table('users')->where('email', $lead->trial_email)->update(['password' => Hash::make('their-own-password')]);
    $this->clearTenantContext();
    trialPost($this, 'progress', ['ticket' => $same->json('ticket')])->assertJsonPath('status', 'READY')->assertJsonPath('password', null);

    // When the days run out it says so, and does not hand out another trial.
    $this->travel(6)->days();
    proveEmail($this, 'back', ['email' => 'visitor@example.com'])->assertExactJson(['status' => 'EXPIRED']);
    proveEmail($this, 'start', trialForm())->assertExactJson(['status' => 'EXPIRED']);
    $this->travelBack();
});

it('tells an email without a trial only after the code, and gives an old link nothing', function () {
    $answer = trialPost($this, 'back', ['email' => 'stranger@example.com'])->assertOk();
    expect(array_keys($answer->json()))->toBe(['nonce']);
    trialPost($this, 'back', ['email' => 'stranger@example.com'])->assertTooManyRequests();
    $this->travel(2)->minutes();
    proveEmail($this, 'back', ['email' => 'stranger@example.com'])->assertExactJson(['status' => 'NONE']);
    trialPost($this, 'progress', ['ticket' => str_repeat('x', 64)])->assertNotFound();

    config(['billing.web_trial' => false]);
    trialPost($this, 'back', ['email' => 'stranger@example.com'])->assertNotFound();
});

it('lets the same email try again after a failed build, even when nobody was watching the page', function () {
    proveEmail($this, 'start', trialForm())->assertOk();
    Queue::pushed(BuildTrialAcademyJob::class)->first()->failed(new RuntimeException('Worker stopped'));
    expect(end($this->mails))->toContain('https://site.example.test/contact?intent=trial')->not->toContain('#trial=');
    expect(WebTrials::latest('visitor@example.com')->trial_status)->toBe('FAILED');

    proveEmail($this, 'back', ['email' => 'visitor@example.com'])->assertExactJson(['status' => 'NONE']);
    proveEmail($this, 'start', trialForm())->assertOk()->assertJsonStructure(['ticket'])->assertJsonMissingPath('existing');
    Queue::assertPushed(BuildTrialAcademyJob::class, 2);
});

it('keeps an email to one trial when the office has removed the academy', function () {
    proveEmail($this, 'start', trialForm())->assertOk();
    $lead = WebTrials::latest('visitor@example.com');
    $this->asSuperAdmin();
    DB::table('sales_leads')->where('id', $lead->id)->update(['trial_academy_id' => null, 'trial_status' => null]);
    $this->clearTenantContext();

    proveEmail($this, 'start', trialForm())->assertConflict();
});

it('stops returning the original password through old and new tickets after conversion', function () {
    $ticket = proveEmail($this, 'start', trialForm())->assertOk()->json('ticket');
    $lead = WebTrials::latest('visitor@example.com');
    app()->call([Queue::pushed(BuildTrialAcademyJob::class)->first(), 'handle']);
    $this->enterAcademyAsSuperAdmin($lead->trial_academy_id);
    expect(DB::table('module_subscriptions')->where('academy_id', $lead->trial_academy_id)->where('module', 'MANAGEMENT')->update(['is_trial' => false, 'trial_start' => null, 'trial_end' => null]))->toBe(1);
    $this->clearTenantContext();
    $fresh = proveEmail($this, 'back', ['email' => 'visitor@example.com'])->assertOk()->json('ticket');
    foreach ([$ticket, $fresh] as $key) {
        trialPost($this, 'progress', ['ticket' => $key])->assertOk()->assertJsonPath('status', 'READY')
            ->assertJsonPath('password', null)->assertJsonPath('expires', null);
    }
});
