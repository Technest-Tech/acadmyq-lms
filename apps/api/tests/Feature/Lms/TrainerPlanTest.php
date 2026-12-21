<?php

declare(strict_types=1);

use App\Jobs\ExpireAcademyTrialsJob;
use App\Services\ModuleBilling;
use App\Support\ClientAttention;
use App\Support\Entitlement;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The trainer's plan, on their own dashboard, and the full trial → yearly → renewal → lapse → late
 * renewal cycle (docs/lms/v1 V1-07; docs/lms/14 R8, A02, A11).
 *
 * The dashboard says where the trainer stands (trial, paid until, or ended without a renewal), what
 * they use against their caps (a cap nobody set is "no limit set", never "unlimited"), what they
 * agreed to pay — only what their account in the platform book says, never the plan catalogue's
 * placeholder — and how to renew, with the pay link for the owner only.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->admin = $this->makeUser(null, 'SUPER_ADMIN');

    /** A trainer's account as the public sign-up opens it: an LMS client on the course module's trial. */
    $this->trainer = function (string $subdomain = 'cycle-co'): array {
        $id = $this->createAcademy(overrides: [
            'client_type' => 'LMS', 'status' => 'TRIAL', 'subdomain' => $subdomain, 'name' => 'Cycle Co',
        ], modules: []);
        $this->enterAcademyAsSuperAdmin($id);
        app(ModuleBilling::class)->startTrial($id, 'LMS');
        $this->clearTenantContext();
        $owner = $this->makeUser($id, 'ACADEMY_OWNER');
        $this->clearTenantContext();

        return [$id, $owner];
    };

    $this->learner = function (string $academyId, string $email): void {
        $this->asAcademy($academyId);
        DB::table('learners')->insert([
            'id' => (string) Str::uuid(), 'academy_id' => $academyId, 'email' => $email,
            'password' => 'not-a-real-hash', 'full_name' => 'Learner', 'status' => 'ACTIVE',
        ]);
        $this->clearTenantContext();
    };
});

function tpAs($user): void
{
    app()['auth']->forgetGuards();
    Sanctum::actingAs($user);
}

function tpDashboard($test, $user): array
{
    tpAs($user);

    return $test->getJson('/api/courses/dashboard')->assertOk()->json();
}

/** A published course with one text lesson, made by the trainer. */
function tpCourse($test, string $title): string
{
    $courseId = $test->postJson('/api/courses', ['title' => $title])->assertCreated()->json('courseId');
    $sectionId = $test->postJson("/api/courses/{$courseId}/sections", ['title' => 'S1'])->json('sectionId');
    $test->postJson("/api/courses/{$courseId}/lessons", ['section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Intro', 'body' => 'hi'])->assertCreated();
    $test->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();

    return $courseId;
}

/** The needs-attention items for one client, as the Super Admin's health page lists them. */
function tpAttention($test, string $academyId): array
{
    tpAs($test->admin);
    $client = collect($test->getJson('/api/admin/system/attention')->assertOk()->json('clients'))->firstWhere('id', $academyId);

    return collect($client['items'] ?? [])->mapWithKeys(fn (array $i) => [$i['code'] => $i['severity']])->all();
}

it('runs a trainer from trial to a yearly plan, through a renewal, a lapse and a late renewal, on the same account', function () {
    [$id, $owner] = ($this->trainer)();

    // ── On trial: the days left, no warning yet, no price, nothing to pay.
    tpAs($owner);
    $courseId = tpCourse($this, 'Algebra');
    ($this->learner)($id, 'lina@example.com');
    $plan = tpDashboard($this, $owner)['plan'];
    expect($plan['standing']['state'])->toBe('trial');
    expect($plan['standing']['days_left'])->toBe((int) config('billing.trial_days'));
    expect($plan['standing']['warn'])->toBeFalse();
    expect($plan['price'])->toBeNull();
    expect($plan['pay_url'])->toBeNull();

    // Three days before the end, the trainer is warned.
    $this->travel((int) config('billing.trial_days') - 3)->days();
    $plan = tpDashboard($this, $owner)['plan'];
    expect([$plan['standing']['state'], $plan['standing']['days_left'], $plan['standing']['warn']])->toBe(['trial', 3, true]);

    // ── The office sells a year through the fields it already has. No price is invented.
    tpAs($this->admin);
    $this->putJson("/api/admin/clients/{$id}/modules/lms/subscription", ['billing_interval' => 'YEARLY'])->assertOk();
    $paid = $this->postJson("/api/admin/clients/{$id}/modules/lms/subscription/activate")->assertOk()->json('subscription');
    $yearEnd = Carbon::parse($paid['current_period_end']);
    expect(abs($yearEnd->timestamp - now()->addYear()->timestamp))->toBeLessThan(5);

    $plan = tpDashboard($this, $owner)['plan'];
    expect($plan['standing']['state'])->toBe('active');
    expect($plan['standing']['interval'])->toBe('YEARLY');
    expect(Carbon::parse($plan['standing']['ends_at'])->equalTo($yearEnd))->toBeTrue();
    expect($plan['standing']['warn'])->toBeFalse();
    expect($plan['price'])->toBeNull();

    // Months later, an activation clicked again keeps the year the client has.
    $this->travel(300)->days();
    tpAs($this->admin);
    $kept = $this->postJson("/api/admin/clients/{$id}/modules/lms/subscription/activate")->assertOk()->json('subscription');
    expect(Carbon::parse($kept['current_period_end'])->equalTo($yearEnd))->toBeTrue();

    // ── Renewed early: a whole year on top of what is left. Re-sent: nothing more.
    $renewed = $this->postJson("/api/admin/clients/{$id}/modules/lms/subscription/renew", ['reference' => 'pay-2027'])
        ->assertOk()->assertJsonPath('replayed', false)->json('subscription');
    $twoYears = Carbon::parse($renewed['current_period_end']);
    expect($twoYears->equalTo($yearEnd->copy()->addYearsNoOverflow(1)))->toBeTrue();
    $again = $this->postJson("/api/admin/clients/{$id}/modules/lms/subscription/renew", ['reference' => 'pay-2027'])
        ->assertOk()->assertJsonPath('replayed', true)->json('subscription');
    expect(Carbon::parse($again['current_period_end'])->equalTo($twoYears))->toBeTrue();

    // Two weeks before the end of the paid period, the trainer is warned.
    $this->travelTo($twoYears->copy()->subDays(14)->addHour());
    expect(tpDashboard($this, $owner)['plan']['standing']['warn'])->toBeTrue();
    $this->travelTo($twoYears->copy()->subDays(16));
    expect(tpDashboard($this, $owner)['plan']['standing']['warn'])->toBeFalse();
    expect(tpAttention($this, $id))->not->toHaveKey('lms_period_ended');

    // ── The period passes with no renewal. Nothing is shut: a paying client is stopped only by the
    //    owner. The trainer is told, and the Super Admin sees it flagged.
    $this->travelTo($twoYears->copy()->addDays(6));
    app()->call([new ExpireAcademyTrialsJob, 'handle']);
    $this->clearTenantContext();

    $dash = tpDashboard($this, $owner);
    expect($dash['plan']['standing']['state'])->toBe('ended');
    expect(Carbon::parse($dash['plan']['standing']['since'])->equalTo($twoYears))->toBeTrue();
    expect($dash['plan']['standing']['warn'])->toBeTrue();
    expect($dash['stats']['published_courses'])->toBe(1);
    $this->postJson('/api/courses', ['title' => 'Geometry'])->assertCreated();

    $this->enterAcademyAsSuperAdmin($id);
    expect(DB::table('academies')->where('id', $id)->value('status'))->toBe('ACTIVE');
    expect(DB::table('module_subscriptions')->where('academy_id', $id)->where('module', 'LMS')->value('status'))->toBe('ACTIVE');
    expect(Entitlement::resolve($id)['capabilities'])->toContain('lms');
    $this->clearTenantContext();

    expect(tpAttention($this, $id))->toBe(['lms_period_ended' => 'WARN']);
    tpAs($this->admin);
    $detail = $this->getJson("/api/admin/lms/academies/{$id}")->assertOk()->json('period');
    expect([$detail['module'], $detail['standing']['state']])->toBe(['LMS', 'ended']);
    expect(collect($detail['renewals'])->pluck('reference')->all())->toBe(['pay-2027']);
    $row = collect($this->getJson('/api/admin/lms/usage')->assertOk()->json('academies'))->firstWhere('academy_id', $id);
    expect($row['period_state'])->toBe('ended');
    expect(Carbon::parse($row['period_ended_at'])->equalTo($twoYears))->toBeTrue();

    // ── Renewed late: a year from the day it is recorded.
    $late = $this->postJson("/api/admin/clients/{$id}/modules/lms/subscription/renew", ['reference' => 'pay-2029'])
        ->assertOk()->json('subscription');
    expect(abs(Carbon::parse($late['current_period_start'])->timestamp - now()->timestamp))->toBeLessThan(5);
    expect(abs(Carbon::parse($late['current_period_end'])->timestamp - now()->addYear()->timestamp))->toBeLessThan(5);
    expect(tpDashboard($this, $owner)['plan']['standing']['state'])->toBe('active');
    expect(tpAttention($this, $id))->not->toHaveKey('lms_period_ended');

    // ── Same account throughout: one client, its address, its course and its learner.
    $this->enterAcademyAsSuperAdmin($id);
    expect(DB::table('academies')->where('id', $id)->value('subdomain'))->toBe('cycle-co');
    expect(DB::table('courses')->where('id', $courseId)->value('status'))->toBe('PUBLISHED');
    expect(DB::table('learners')->where('academy_id', $id)->where('email', 'lina@example.com')->exists())->toBeTrue();
    expect(DB::table('module_subscription_renewals')->where('academy_id', $id)->count())->toBe(2);
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('client_type', 'LMS')->count())->toBe(1);
    $this->travelBack();
});

it('never shows the plan catalogue\'s placeholder price: only what the client\'s account agreed, and only to the owner', function () {
    [$id, $owner] = ($this->trainer)('price-co');
    // An old client's row can carry the catalogue's 499 placeholder (the legacy backfill copied plan
    // prices onto it), and the plan itself still says 499.
    $placeholder = (int) DB::table('plans')->where('code', 'LMS_BASIC')->value('price_minor');
    expect($placeholder)->toBeGreaterThan(0);
    $this->enterAcademyAsSuperAdmin($id);
    DB::table('module_subscriptions')->where('academy_id', $id)->where('module', 'LMS')->update([
        'plan_id' => DB::table('plans')->where('code', 'LMS_BASIC')->value('id'),
        'base_price_minor' => $placeholder, 'total_cost_minor' => $placeholder,
    ]);
    $this->clearTenantContext();

    $dash = tpDashboard($this, $owner);
    expect($dash['plan']['price'])->toBeNull();
    expect(json_encode($dash['plan']))->not->toContain((string) $placeholder);

    // The office agrees a yearly price with the client in its account: that, and the pay link, show.
    tpAs($this->admin);
    $this->putJson("/api/admin/clients/{$id}/agreement", [
        'plan' => 'YEARLY', 'currency' => 'EGP',
        'recurring' => ['amount_minor' => 600000, 'first_due_on' => now()->toDateString()],
    ])->assertOk();
    $this->asSuperAdmin();
    $token = DB::table('finance_clients')->where('linked_academy_id', $id)->value('pay_token');
    $this->clearTenantContext();

    $plan = tpDashboard($this, $owner)['plan'];
    expect($plan['price'])->toBe(['amount_minor' => 600000, 'currency' => 'EGP', 'interval' => 'YEARLY']);
    expect($plan['pay_url'])->toEndWith("/a/{$token}");

    // A member of the trainer's staff sees where the plan stands, but not the bill.
    $manager = $this->makeUser($id, 'MANAGER');
    $this->clearTenantContext();
    $staff = tpDashboard($this, $manager)['plan'];
    expect($staff['standing']['state'])->toBe('trial');
    expect($staff['price'])->toBeNull();
    expect($staff['pay_url'])->toBeNull();

    // And the database itself answers nothing to a non-owner who asks directly.
    $this->asAcademy($id, 'MANAGER');
    expect(DB::selectOne('select app.my_account_plan() as p')->p)->toBeNull();
    $this->asAcademy($id, 'ACADEMY_OWNER');
    expect(json_decode((string) DB::selectOne('select app.my_account_plan() as p')->p, true)['recurring']['amount_minor'])->toBe(600000);
});

it('shows usage against the caps that are enforced, and a cap nobody set as no cap', function () {
    [$id, $owner] = ($this->trainer)('caps-co');
    tpAs($owner);
    tpCourse($this, 'One');
    $this->postJson('/api/courses', ['title' => 'Draft'])->assertCreated();
    ($this->learner)($id, 'a@example.com');

    $usage = tpDashboard($this, $owner)['plan']['usage'];
    expect($usage)->toBe([
        'courses' => ['used' => 1, 'limit' => null],
        'learners' => ['used' => 1, 'limit' => null],
    ]);

    tpAs($this->admin);
    $this->postJson("/api/admin/lms/academies/{$id}/limits", ['limits' => ['maxCourses' => 3, 'maxLearners' => 50]])->assertOk();

    $usage = tpDashboard($this, $owner)['plan']['usage'];
    expect($usage['courses'])->toBe(['used' => 1, 'limit' => 3]);
    expect($usage['learners'])->toBe(['used' => 1, 'limit' => 50]);
});

it('names the row that governs an old-shape client (a MANAGEMENT row carrying the LMS plan), so its renew button renews that row', function () {
    $id = $this->createAcademy(overrides: ['client_type' => 'LMS', 'name' => 'Old Shape'], modules: []);
    $this->createModuleSubscription($id, 'MANAGEMENT', [
        'plan_id' => DB::table('plans')->where('code', 'LMS_BASIC')->value('id'),
        'billing_interval' => 'YEARLY',
        'current_period_start' => now()->subYear()->subDays(3)->toIso8601String(),
        'current_period_end' => now()->subDays(3)->toIso8601String(),
    ]);
    $this->clearTenantContext();

    tpAs($this->admin);
    $period = $this->getJson("/api/admin/lms/academies/{$id}")->assertOk()->json('period');
    expect([$period['module'], $period['standing']['state']])->toBe(['MANAGEMENT', 'ended']);
    expect(collect($this->getJson('/api/admin/lms/usage')->json('academies'))->firstWhere('academy_id', $id)['period_state'])->toBe('ended');

    $this->postJson("/api/admin/clients/{$id}/modules/".strtolower($period['module']).'/subscription/renew', ['reference' => 'old-1'])->assertOk();
    expect($this->getJson("/api/admin/lms/academies/{$id}")->json('period.standing.state'))->toBe('active');
});

it('words the attention item as a warning with the day the period ended', function () {
    $items = ClientAttention::items(
        ['id' => 'x', 'name' => 'X', 'status' => 'ACTIVE', 'modules' => ['LMS'], 'lms_period' => ['state' => 'ended', 'since' => '2027-03-01T10:00:00+00:00']],
        null,
        Carbon::parse('2027-03-11T12:00:00+00:00'),
    );
    expect($items)->toBe([['code' => 'lms_period_ended', 'severity' => 'WARN', 'params' => ['since' => '2027-03-01T10:00:00+00:00', 'days' => 10]]]);

    // A trial that ran out is the existing trial rule's; an active period is nothing to report.
    foreach (['trial_ended', 'active', 'trial'] as $state) {
        expect(ClientAttention::items(['id' => 'x', 'name' => 'X', 'status' => 'ACTIVE', 'modules' => ['LMS'], 'lms_period' => ['state' => $state, 'since' => '2027-03-01T10:00:00+00:00']], null, Carbon::parse('2027-03-11T12:00:00+00:00')))->toBe([]);
    }
});
