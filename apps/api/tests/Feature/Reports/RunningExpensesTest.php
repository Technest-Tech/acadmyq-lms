<?php

declare(strict_types=1);

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * المصاريف on the financial statistics page (Ahmed, 2026-12-08): what the academy spends besides
 * teachers and team, typed by hand. Pinned here:
 *   - a line counts in the month of the day it was spent, and the year comes back summed per month
 *     and currency;
 *   - corrected in place, removed = never counted again;
 *   - whoever reads the page reads them (finance.overview); only finance.expenses writes;
 *   - one academy never sees another's.
 */
beforeEach(function () {
    Carbon::setTestNow('2026-12-08 09:00:00');
    $this->clearTenantContext();
    $pro = DB::table('plans')->where('code', 'PRO')->value('id');

    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'plan_id' => $pro]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-costs@test.local', 'full_name' => 'The Owner']);
    $this->teacher = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-costs@test.local']);
    $this->supervisor = $this->makeUser($this->academy, 'SUPERVISOR', ['email' => 'supervisor-costs@test.local']);

    $this->other = $this->createAcademy(overrides: ['default_currency' => 'USD', 'plan_id' => $pro]);
    $this->otherOwner = $this->makeUser($this->other, 'ACADEMY_OWNER', ['email' => 'owner-costs-b@test.local']);
    $this->clearTenantContext();
});

afterEach(fn () => Carbon::setTestNow());

it('counts a line in the month it was spent and sums the year per month and currency', function () {
    Sanctum::actingAs($this->owner);

    $ads = $this->postJson('/api/running-expenses', ['title' => '  Facebook campaign ', 'category' => 'ADS', 'amount_minor' => 250000, 'spent_on' => '2026-12-03'])
        ->assertCreated()->json('id');
    $this->postJson('/api/running-expenses', ['title' => 'Zoom', 'category' => 'TOOLS', 'amount_minor' => 1500, 'currency' => 'usd', 'spent_on' => '2026-12-01'])->assertCreated();
    $this->postJson('/api/running-expenses', ['title' => 'Rent', 'amount_minor' => 400000, 'spent_on' => '2026-11-30', 'note' => 'November'])->assertCreated();

    $december = $this->getJson('/api/running-expenses?year=2026&month=12')->assertOk()->json();

    expect($december['default_currency'])->toBe('EGP')
        ->and(collect($december['rows'])->pluck('title')->all())->toBe(['Facebook campaign', 'Zoom'])
        ->and($december['rows'][0])->toMatchArray(['id' => $ads, 'category' => 'ADS', 'amount_minor' => 250000, 'currency' => 'EGP', 'spent_on' => '2026-12-03', 'by' => 'The Owner'])
        ->and($december['rows'][1]['currency'])->toBe('USD')
        ->and($december['by_month'])->toEqualCanonicalizing([
            ['month' => 11, 'currency' => 'EGP', 'total_minor' => 400000],
            ['month' => 12, 'currency' => 'EGP', 'total_minor' => 250000],
            ['month' => 12, 'currency' => 'USD', 'total_minor' => 1500],
        ]);

    $november = $this->getJson('/api/running-expenses?year=2026&month=11')->assertOk()->json('rows');
    expect($november)->toHaveCount(1)
        ->and($november[0])->toMatchArray(['title' => 'Rent', 'category' => 'OTHER', 'note' => 'November']);
});

it('corrects a line in place and stops counting a removed one', function () {
    Sanctum::actingAs($this->owner);
    $id = $this->postJson('/api/running-expenses', ['title' => 'Ads', 'category' => 'ADS', 'amount_minor' => 100000, 'spent_on' => '2026-12-03'])->assertCreated()->json('id');
    $gone = $this->postJson('/api/running-expenses', ['title' => 'Typed twice', 'amount_minor' => 100000, 'spent_on' => '2026-12-03'])->assertCreated()->json('id');

    $this->patchJson("/api/running-expenses/{$id}", ['amount_minor' => 120000, 'spent_on' => '2026-11-28', 'title' => 'Ads (Nov)'])->assertOk();
    $this->deleteJson("/api/running-expenses/{$gone}")->assertOk();

    expect($this->getJson('/api/running-expenses?year=2026&month=12')->assertOk()->json('rows'))->toBe([]);
    $body = $this->getJson('/api/running-expenses?year=2026&month=11')->assertOk()->json();
    expect($body['rows'])->toHaveCount(1)
        ->and($body['rows'][0])->toMatchArray(['title' => 'Ads (Nov)', 'amount_minor' => 120000])
        ->and($body['by_month'])->toBe([['month' => 11, 'currency' => 'EGP', 'total_minor' => 120000]]);

    // Gone is gone: it cannot be corrected or removed twice.
    $this->patchJson("/api/running-expenses/{$gone}", ['amount_minor' => 5])->assertNotFound();
    $this->deleteJson("/api/running-expenses/{$gone}")->assertNotFound();
});

it('refuses a line with no name, no amount or a far-off day', function () {
    Sanctum::actingAs($this->owner);

    $this->postJson('/api/running-expenses', ['title' => '   ', 'amount_minor' => 100, 'spent_on' => '2026-12-03'])->assertStatus(422);
    $this->postJson('/api/running-expenses', ['title' => 'Ads', 'amount_minor' => 0, 'spent_on' => '2026-12-03'])->assertStatus(422);
    $this->postJson('/api/running-expenses', ['title' => 'Ads', 'amount_minor' => 100, 'spent_on' => '2062-12-03'])->assertStatus(422);
    $this->postJson('/api/running-expenses', ['title' => 'Ads', 'amount_minor' => 100, 'spent_on' => '2026-12-03', 'category' => 'SALARIES'])->assertStatus(422);
});

it('keeps them from people who do not read the money totals, and writing from people who only read', function () {
    Sanctum::actingAs($this->owner);
    $id = $this->postJson('/api/running-expenses', ['title' => 'Ads', 'amount_minor' => 100, 'spent_on' => '2026-12-03'])->assertCreated()->json('id');

    foreach ([$this->teacher, $this->supervisor] as $user) {
        Sanctum::actingAs($user);
        $this->getJson('/api/running-expenses?year=2026&month=12')->assertForbidden();
        $this->postJson('/api/running-expenses', ['title' => 'Ads', 'amount_minor' => 100, 'spent_on' => '2026-12-03'])->assertForbidden();
        $this->patchJson("/api/running-expenses/{$id}", ['amount_minor' => 5])->assertForbidden();
        $this->deleteJson("/api/running-expenses/{$id}")->assertForbidden();
    }
});

it('never shows one academy another academy\'s lines', function () {
    Sanctum::actingAs($this->owner);
    $id = $this->postJson('/api/running-expenses', ['title' => 'Ads', 'amount_minor' => 100, 'spent_on' => '2026-12-03'])->assertCreated()->json('id');

    Sanctum::actingAs($this->otherOwner);
    $body = $this->getJson('/api/running-expenses?year=2026&month=12')->assertOk()->json();
    expect($body['rows'])->toBe([])
        ->and($body['by_month'])->toBe([])
        ->and($body['default_currency'])->toBe('USD');
    $this->patchJson("/api/running-expenses/{$id}", ['amount_minor' => 5])->assertNotFound();
    $this->deleteJson("/api/running-expenses/{$id}")->assertNotFound();
});
