<?php

declare(strict_types=1);

use App\Services\ModuleBilling;
use App\Services\Payroll;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/*
|--------------------------------------------------------------------------
| Rewards and deductions with a day of their own (`salary_rewards`, 2026-12-26)
|--------------------------------------------------------------------------
| Salaries run from the 21st to the 20th there. A reward typed on 30 November, while paying the window
| that closed on the 20th, was read by the day it was typed and came down again in the next window.
| With the switch the office gives it its day; without the switch nothing changes.
*/

beforeEach(function () {
    Carbon::setTestNow('2026-11-30 12:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP', 'timezone' => 'Africa/Cairo',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-dates@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'currency' => 'EGP']);

    $this->switchOn = function (): void {
        DB::statement("select set_config('app.current_academy_id', ?, true)", [$this->academy]);
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['salary_rewards']);
        $this->clearTenantContext();
    };

    $this->give = function (array $body = []) {
        Sanctum::actingAs($this->owner);

        return $this->postJson("/api/quality/teachers/{$this->teacher}/adjustments",
            $body + ['type' => 'REWARD', 'amount_minor' => 2000, 'reason' => 'Bonus']);
    };

    /** The teacher's rewards in a window. */
    $this->rewards = function (string $from, string $to): int {
        Sanctum::actingAs($this->owner);
        $rows = $this->getJson("/api/payouts/range?from={$from}&to={$to}")->assertOk()->json('teachers');

        return (int) (collect($rows)->firstWhere('teacher_id', $this->teacher)['rewards_minor'] ?? 0);
    };

    $this->row = function (string $id): ?object {
        $this->asAcademy($this->academy);

        return DB::table('payout_adjustments as adj')->join('payouts as p', 'p.id', '=', 'adj.payout_id')
            ->where('adj.id', $id)->first(['adj.*', 'p.period_month', 'p.finalized_at', 'p.total_minor', 'p.rewards_minor']);
    };
});

afterEach(fn () => Carbon::setTestNow());

it('counts a reward once, in the window its day falls in', function () {
    ($this->switchOn)();
    // Typed on the 30th for the window that closed on the 20th.
    $id = ($this->give)(['effective_on' => '2026-11-20'])->assertCreated()->json('adjustmentId');

    expect(($this->row)($id)->effective_on)->toBe('2026-11-20')
        ->and(($this->rewards)('2026-10-21', '2026-11-20'))->toBe(2000)
        ->and(($this->rewards)('2026-11-21', '2026-12-20'))->toBe(0);
});

it('puts it on the statement of the month its day is in, without a month being picked', function () {
    ($this->switchOn)();
    $id = ($this->give)(['effective_on' => '2026-10-25'])->assertCreated()->json('adjustmentId');

    expect((int) ($this->row)($id)->period_month)->toBe(10)
        ->and(($this->rewards)('2026-10-21', '2026-11-20'))->toBe(2000);
});

it('moves an old reward back to its window by changing its day', function () {
    // Typed before the switch: no day, so it counts on the 30th, in the wrong window.
    $id = ($this->give)()->assertCreated()->json('adjustmentId');
    ($this->switchOn)();
    expect(($this->rewards)('2026-11-21', '2026-12-20'))->toBe(2000);

    $this->patchJson("/api/quality/adjustments/{$id}", ['effective_on' => '2026-11-18'])
        ->assertOk()->assertJsonPath('adjustmentId', $id);

    expect(($this->rewards)('2026-10-21', '2026-11-20'))->toBe(2000)
        ->and(($this->rewards)('2026-11-21', '2026-12-20'))->toBe(0);
});

it('moves the money with the day when the day is in another month', function () {
    ($this->switchOn)();
    $id = ($this->give)(['effective_on' => '2026-11-05'])->assertCreated()->json('adjustmentId');
    $november = (string) ($this->row)($id)->payout_id;

    Sanctum::actingAs($this->owner);
    $new = $this->patchJson("/api/quality/adjustments/{$id}", ['effective_on' => '2026-10-28'])->assertOk()->json('adjustmentId');

    $row = ($this->row)($new);
    expect(($this->row)($id))->toBeNull()
        ->and((int) $row->period_month)->toBe(10)
        ->and((int) $row->rewards_minor)->toBe(2000)
        ->and((int) $row->total_minor)->toBe(2000)
        ->and($row->reason)->toBe('Bonus')
        ->and((int) DB::table('payouts')->where('id', $november)->value('total_minor'))->toBe(0);
});

it('changes the day on a sealed statement and leaves it sealed', function () {
    ($this->switchOn)();
    $id = ($this->give)(['effective_on' => '2026-11-25'])->assertCreated()->json('adjustmentId');
    $payout = (string) ($this->row)($id)->payout_id;
    app(Payroll::class)->finalizePeriodPayouts($this->academy, 2026, 11, $this->owner->id, 'ACADEMY_OWNER');
    expect(($this->row)($id)->finalized_at)->not->toBeNull();
    Sanctum::actingAs($this->owner);

    $this->patchJson("/api/quality/adjustments/{$id}", ['effective_on' => '2026-11-19'])->assertOk();

    $row = ($this->row)($id);
    expect($row->effective_on)->toBe('2026-11-19')->and($row->finalized_at)->not->toBeNull()->and((int) $row->total_minor)->toBe(2000);
});

it('keeps a day typed on a statement inside that statement\'s month', function () {
    ($this->switchOn)();
    $payout = (string) ($this->row)(($this->give)(['effective_on' => '2026-11-05'])->json('adjustmentId'))->payout_id;
    Sanctum::actingAs($this->owner);
    $body = ['type' => 'DEDUCTION', 'amount_minor' => 500, 'reason' => 'Late'];

    $this->postJson("/api/payouts/{$payout}/adjustments", $body + ['effective_on' => '2026-10-31'])
        ->assertStatus(422)->assertJsonValidationErrors('effective_on');
    $this->postJson("/api/payouts/{$payout}/adjustments", $body + ['effective_on' => '2026-11-12'])->assertCreated();

    $dates = collect($this->getJson("/api/payouts/{$payout}")->assertOk()->json('adjustments'))->pluck('effective_on');
    expect($dates->sort()->values()->all())->toBe(['2026-11-05', '2026-11-12']);
});

it('says on the list which day each one counts on, and whether it can be changed', function () {
    ($this->switchOn)();
    ($this->give)(['effective_on' => '2026-11-20'])->assertCreated();
    ($this->give)(['reason' => 'No day'])->assertCreated();

    $rows = collect($this->getJson('/api/quality/adjustments')->assertOk()->json('rows'))->keyBy('reason');
    expect($rows['Bonus']['counts_on'])->toBe('2026-11-20')
        ->and($rows['Bonus']['datable'])->toBeTrue()
        ->and($rows['No day']['counts_on'])->toBe('2026-11-30');
});

it('does not change the day of a row the system wrote', function () {
    ($this->switchOn)();
    $id = ($this->give)()->assertCreated()->json('adjustmentId');
    $this->asAcademy($this->academy);
    DB::table('payout_adjustments')->where('id', $id)->update(['source' => 'QUALITY']);

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/quality/adjustments/{$id}", ['effective_on' => '2026-11-18'])->assertStatus(422);
    expect(($this->row)($id)->effective_on)->toBeNull();
});

it('is refused, and changes nothing, for an academy without the switch', function () {
    ($this->give)(['effective_on' => '2026-11-18'])->assertStatus(422)->assertJsonValidationErrors('effective_on');
    $id = ($this->give)()->assertCreated()->json('adjustmentId');
    $this->patchJson("/api/quality/adjustments/{$id}", ['effective_on' => '2026-11-18'])->assertStatus(422);

    // Read by the day it was typed, as always.
    $row = ($this->row)($id);
    expect($row->effective_on)->toBeNull()
        ->and(($this->rewards)('2026-11-21', '2026-12-20'))->toBe(2000)
        ->and(($this->rewards)('2026-10-21', '2026-11-20'))->toBe(0);
});

it('is closed to a teacher', function () {
    ($this->switchOn)();
    $id = ($this->give)()->assertCreated()->json('adjustmentId');
    Sanctum::actingAs($this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-dates@test.local']));
    $this->patchJson("/api/quality/adjustments/{$id}", ['effective_on' => '2026-11-18'])->assertForbidden();
});
