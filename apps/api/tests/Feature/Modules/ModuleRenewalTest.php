<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * A paid period is renewed by the office, once per payment (docs/lms/v1 V1-07, R8, A11).
 *
 * Activation converts a trial or resumes a paused module and opens a period; it must never cut a
 * period that is already running. Renewal adds one interval, from the later of today and the
 * current end, and carries a reference: the same reference twice is one renewal, answered the same
 * way both times.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->admin = $this->makeUser(null, 'SUPER_ADMIN');
    $this->lms = $this->createAcademy(overrides: ['client_type' => 'LMS', 'name' => 'Renew Co'], modules: ['LMS']);
});

/** Shape the client's live sub for one module (period dates bound with their offset). */
function rnwShape(string $academyId, string $module, array $values): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    DB::table('module_subscriptions')->where('academy_id', $academyId)->where('module', $module)
        ->where('status', '<>', 'ENDED')
        ->update(array_map(fn ($v) => $v instanceof Carbon ? $v->toIso8601String() : $v, $values) + ['updated_at' => now()]);
    test()->clearTenantContext();
}

function rnwSub(string $academyId, string $module = 'LMS'): object
{
    test()->enterAcademyAsSuperAdmin($academyId);
    $sub = DB::table('module_subscriptions')->where('academy_id', $academyId)->where('module', $module)
        ->where('status', '<>', 'ENDED')->first();
    test()->clearTenantContext();

    return $sub;
}

function rnwRows(string $academyId): array
{
    test()->enterAcademyAsSuperAdmin($academyId);
    $rows = DB::table('module_subscription_renewals')->where('academy_id', $academyId)->orderBy('created_at')->get()->all();
    test()->clearTenantContext();

    return $rows;
}

function rnwAudits(string $academyId, string $action): int
{
    test()->enterAcademyAsSuperAdmin($academyId);
    $count = DB::table('audit_log')->where('academy_id', $academyId)->where('action', $action)->count();
    test()->clearTenantContext();

    return $count;
}

function rnwSame(?string $a, ?string $b): bool
{
    return $a !== null && $b !== null && Carbon::parse($a)->equalTo(Carbon::parse($b));
}

// ── activation keeps a running period ───────────────────────────────────────

it('activating a module that is already paid and mid-period keeps its period', function () {
    $start = now()->subMonths(2)->startOfMinute();
    $end = now()->addMonths(10)->startOfMinute();
    rnwShape($this->lms, 'LMS', [
        'is_trial' => false, 'billing_interval' => 'YEARLY',
        'current_period_start' => $start, 'current_period_end' => $end,
    ]);

    Sanctum::actingAs($this->admin);
    $paid = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/activate")->assertOk()->json('subscription');

    expect(Carbon::parse($paid['current_period_end'])->equalTo($end))->toBeTrue();
    $sub = rnwSub($this->lms);
    expect(Carbon::parse($sub->current_period_start)->equalTo($start))->toBeTrue();
    expect(Carbon::parse($sub->current_period_end)->equalTo($end))->toBeTrue();
});

it('the management side keeps its running period too (the legacy activate route)', function () {
    $mgmt = $this->createAcademy();
    $end = now()->addDays(20)->startOfMinute();
    rnwShape($mgmt, 'MANAGEMENT', ['current_period_start' => now()->subDays(10), 'current_period_end' => $end]);

    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/academies/{$mgmt}/subscription/activate")->assertOk();

    expect(Carbon::parse(rnwSub($mgmt, 'MANAGEMENT')->current_period_end)->equalTo($end))->toBeTrue();
});

it('converting a trial still opens a fresh period on the interval the office chose', function () {
    rnwShape($this->lms, 'LMS', [
        'is_trial' => true, 'trial_start' => now()->subDays(2), 'trial_end' => now()->addDays(3),
        'billing_interval' => 'YEARLY', 'current_period_start' => null, 'current_period_end' => null,
    ]);

    Sanctum::actingAs($this->admin);
    $paid = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/activate")->assertOk()->json('subscription');

    expect($paid['is_trial'])->toBeFalse();
    expect(abs(Carbon::parse($paid['current_period_start'])->timestamp - now()->timestamp))->toBeLessThan(5);
    expect(abs(Carbon::parse($paid['current_period_end'])->timestamp - now()->addYear()->timestamp))->toBeLessThan(5);
});

it('resuming a paused module opens a fresh period, and so does activating one whose period ran out', function () {
    rnwShape($this->lms, 'LMS', [
        'status' => 'PAUSED', 'is_trial' => false, 'billing_interval' => 'MONTHLY',
        'current_period_start' => now()->subMonths(1), 'current_period_end' => now()->addDays(9),
    ]);
    Sanctum::actingAs($this->admin);
    $resumed = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/activate")->assertOk()->json('subscription');
    expect(abs(Carbon::parse($resumed['current_period_end'])->timestamp - now()->addMonth()->timestamp))->toBeLessThan(5);

    rnwShape($this->lms, 'LMS', ['current_period_start' => now()->subMonths(2), 'current_period_end' => now()->subDays(3)]);
    $reopened = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/activate")->assertOk()->json('subscription');
    expect(abs(Carbon::parse($reopened['current_period_end'])->timestamp - now()->addMonth()->timestamp))->toBeLessThan(5);
});

// ── renewal ─────────────────────────────────────────────────────────────────

it('an early renewal adds a whole interval to what is left, and records who, when and against what', function () {
    $start = now()->subMonths(11)->startOfMinute();
    $end = now()->addDays(30)->startOfMinute();
    rnwShape($this->lms, 'LMS', [
        'is_trial' => false, 'billing_interval' => 'YEARLY',
        'current_period_start' => $start, 'current_period_end' => $end,
    ]);

    Sanctum::actingAs($this->admin);
    $res = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'pay-2026-001'])
        ->assertOk()->assertJsonPath('replayed', false);

    expect(Carbon::parse($res->json('subscription.current_period_end'))->equalTo($end->copy()->addYear()))->toBeTrue();
    $sub = rnwSub($this->lms);
    expect(Carbon::parse($sub->current_period_start)->equalTo($start))->toBeTrue();
    expect(Carbon::parse($sub->current_period_end)->equalTo($end->copy()->addYear()))->toBeTrue();

    $rows = rnwRows($this->lms);
    expect($rows)->toHaveCount(1);
    expect($rows[0]->reference)->toBe('pay-2026-001');
    expect($rows[0]->module)->toBe('LMS');
    expect((string) $rows[0]->renewed_by)->toBe((string) $this->admin->id);
    expect(Carbon::parse($rows[0]->previous_period_end)->equalTo($end))->toBeTrue();
    expect(Carbon::parse($rows[0]->period_end)->equalTo($end->copy()->addYear()))->toBeTrue();
    expect($res->json('renewal.reference'))->toBe('pay-2026-001');
    expect(rnwAudits($this->lms, 'module_subscription.renewed'))->toBe(1);
});

it('the same reference sent again extends once and answers the same', function () {
    $end = now()->addDays(5)->startOfMinute();
    rnwShape($this->lms, 'LMS', ['is_trial' => false, 'billing_interval' => 'MONTHLY', 'current_period_end' => $end]);

    Sanctum::actingAs($this->admin);
    $first = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'click-abc'])->assertOk();
    $again = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'click-abc'])->assertOk()
        ->assertJsonPath('replayed', true);

    expect(rnwSame($again->json('subscription.current_period_end'), $first->json('subscription.current_period_end')))->toBeTrue();
    expect($again->json('renewal.id'))->toBe($first->json('renewal.id'));
    expect(rnwRows($this->lms))->toHaveCount(1);
    expect(rnwAudits($this->lms, 'module_subscription.renewed'))->toBe(1);
    expect(Carbon::parse(rnwSub($this->lms)->current_period_end)->equalTo($end->copy()->addMonthNoOverflow()))->toBeTrue();

    // A second payment is a second renewal.
    $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'click-def'])->assertOk()
        ->assertJsonPath('replayed', false);
    expect(Carbon::parse(rnwSub($this->lms)->current_period_end)->equalTo($end->copy()->addMonthsNoOverflow(2)))->toBeTrue();
    expect(rnwRows($this->lms))->toHaveCount(2);
});

it('a late renewal starts from the day it is recorded, not from the old end', function () {
    rnwShape($this->lms, 'LMS', [
        'is_trial' => false, 'billing_interval' => 'YEARLY',
        'current_period_start' => now()->subYear()->subDays(10), 'current_period_end' => now()->subDays(10),
    ]);

    Sanctum::actingAs($this->admin);
    $sub = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'late-1'])
        ->assertOk()->json('subscription');

    expect(abs(Carbon::parse($sub['current_period_start'])->timestamp - now()->timestamp))->toBeLessThan(5);
    expect(abs(Carbon::parse($sub['current_period_end'])->timestamp - now()->addYear()->timestamp))->toBeLessThan(5);
});

it('lands a period end near midnight on the same instant under a non-UTC database session', function () {
    $this->travelTo(Carbon::parse('2027-01-20T10:00:00Z'));
    // 23:30 in Cairo on the last day of January: a naive bind would move it hours, onto another day.
    rnwShape($this->lms, 'LMS', [
        'is_trial' => false, 'billing_interval' => 'MONTHLY',
        'current_period_start' => Carbon::parse('2026-12-31T21:30:00Z'), 'current_period_end' => Carbon::parse('2027-01-31T21:30:00Z'),
    ]);
    DB::statement("set time zone 'Africa/Cairo'");

    Sanctum::actingAs($this->admin);
    $sub = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'midnight'])
        ->assertOk()->json('subscription');

    expect(Carbon::parse($sub['current_period_end'])->utc()->toIso8601String())->toBe('2027-02-28T21:30:00+00:00');
    expect(Carbon::parse(rnwSub($this->lms)->current_period_end)->utc()->toIso8601String())->toBe('2027-02-28T21:30:00+00:00');
    expect(Carbon::parse(rnwRows($this->lms)[0]->previous_period_end)->utc()->toIso8601String())->toBe('2027-01-31T21:30:00+00:00');

    // Renewed late, a quarter of an hour after midnight in Cairo: the new period starts on 1 March
    // there and ends on 29 March, a quarter past midnight — a bare UTC bind would put it on the 28th.
    $this->travelTo(Carbon::parse('2027-02-28T22:15:00Z'));
    $late = $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'midnight-late'])
        ->assertOk()->json('subscription');
    expect(Carbon::parse($late['current_period_start'])->utc()->toIso8601String())->toBe('2027-02-28T22:15:00+00:00');
    expect(Carbon::parse($late['current_period_end'])->utc()->toIso8601String())->toBe('2027-03-28T22:15:00+00:00');
    expect(DB::selectOne("select to_char(current_period_end at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI') as d from module_subscriptions where academy_id = ? and module = 'LMS'", [$this->lms])->d)
        ->toBe('2027-03-29 00:15');
});

it('the legacy mirror follows a renewal of the primary module', function () {
    $mgmt = $this->createAcademy();
    $end = now()->addDays(3)->startOfMinute();
    rnwShape($mgmt, 'MANAGEMENT', ['billing_interval' => 'MONTHLY', 'current_period_start' => now()->subDays(27), 'current_period_end' => $end]);

    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$mgmt}/modules/management/subscription/renew", ['reference' => 'm-1'])->assertOk();

    $this->enterAcademyAsSuperAdmin($mgmt);
    $legacy = DB::table('academy_subscriptions')->where('academy_id', $mgmt)->where('status', '<>', 'ENDED')->first();
    expect(Carbon::parse($legacy->current_period_end)->equalTo($end->copy()->addMonthNoOverflow()))->toBeTrue();
});

it('refuses what is not a paid running module, and writes nothing for it', function () {
    Sanctum::actingAs($this->admin);

    // A trial is converted with activate, not renewed.
    rnwShape($this->lms, 'LMS', ['is_trial' => true, 'trial_end' => now()->addDays(2)]);
    $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'x-1'])
        ->assertStatus(422)->assertJsonPath('code', 'renewal_not_paid');

    // A paused module is resumed by the office first: a renewal never lifts a pause.
    rnwShape($this->lms, 'LMS', ['is_trial' => false, 'status' => 'PAUSED']);
    $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'x-2'])
        ->assertStatus(422)->assertJsonPath('code', 'renewal_not_paid');
    expect(rnwSub($this->lms)->status)->toBe('PAUSED');

    // No reference, no renewal.
    rnwShape($this->lms, 'LMS', ['status' => 'ACTIVE']);
    $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", [])->assertStatus(422);
    $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => str_repeat('a', 121)])->assertStatus(422);

    // A module the client does not hold.
    $this->postJson("/api/admin/clients/{$this->lms}/modules/video/subscription/renew", ['reference' => 'x-3'])->assertNotFound();

    expect(rnwRows($this->lms))->toBe([]);
    expect(rnwAudits($this->lms, 'module_subscription.renewed'))->toBe(0);
});

it('only the platform renews: the client owner cannot', function () {
    $owner = $this->makeUser($this->lms, 'ACADEMY_OWNER');
    Sanctum::actingAs($owner);
    $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'mine'])->assertForbidden();
    expect(rnwRows($this->lms))->toBe([]);
});

it('keeps renewals in the client\'s own tenant: another academy sees none, and only the platform writes them', function () {
    rnwShape($this->lms, 'LMS', ['is_trial' => false, 'current_period_end' => now()->addDays(4)]);
    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->lms}/modules/lms/subscription/renew", ['reference' => 'iso-1'])->assertOk();

    $other = $this->createAcademy();
    $this->asAcademy($other);
    expect(DB::table('module_subscription_renewals')->count())->toBe(0);

    // The client itself can read its history but cannot write a renewal of its own.
    $this->asAcademy($this->lms);
    expect(DB::table('module_subscription_renewals')->count())->toBe(1);
    $sub = DB::table('module_subscriptions')->where('academy_id', $this->lms)->where('module', 'LMS')->first();
    expect(fn () => DB::transaction(fn () => DB::table('module_subscription_renewals')->insert([
        'academy_id' => $this->lms, 'subscription_id' => $sub->id, 'module' => 'LMS', 'reference' => 'forged',
        'billing_interval' => 'MONTHLY', 'period_start' => now()->toIso8601String(), 'period_end' => now()->addYear()->toIso8601String(),
    ])))->toThrow(QueryException::class);
});
