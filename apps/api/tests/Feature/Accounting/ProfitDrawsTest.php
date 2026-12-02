<?php

declare(strict_types=1);

use App\Services\ModuleBilling;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * صرف من الأرباح (Lingo 2026-11-30, `profit_draws`). Pinned here:
 *   - the owner's month: income − expenses = profit, its share of the income, then the draws
 *     charged to that month and what is left;
 *   - a draw leaves its account (the balance counts it) but is never an expense;
 *   - "لي أنا بس": nobody but the owner reaches it, the account statement shows anyone else the
 *     amount alone, and the audit trail keeps it from them;
 *   - corrected or voided like an expense, a closed day refusing.
 */
beforeEach(function () {
    Storage::fake('local');
    Carbon::setTestNow('2026-11-30 09:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo', 'invoice_grouping' => 'PER_GUARDIAN']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-profit@test.local', 'full_name' => 'Lingo Owner']);
    $this->manager = $this->makeUser($this->academy, 'MANAGER', ['email' => 'manager-profit@test.local', 'full_name' => 'Shaimaa']);
    $this->accountant = $this->makeUser($this->academy, 'ACCOUNTANT', ['email' => 'acct-profit@test.local', 'full_name' => 'Hesabat']);
    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'A family', 'whatsapp_phone' => '+201001112299']);
    $this->clearTenantContext();
});

afterEach(fn () => Carbon::setTestNow());

/** @param list<string> $enabled */
function profitSwitch(string $academyId, array $enabled): void
{
    DB::statement("select set_config('app.current_academy_id', ?, true)", [$academyId]);
    DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
    try {
        app(ModuleBilling::class)->setDisabledFeatures($academyId, 'MANAGEMENT', [], $enabled);
    } finally {
        DB::statement("select set_config('app.current_academy_id', '', true)");
        DB::statement("select set_config('app.current_role', '', true)");
    }
}

/** The wallet (takes cash, opened with 1,000) and a month with 1,000 in and 700 spent. */
function profitMonth($test): string
{
    Sanctum::actingAs($test->owner);
    $wallet = $test->postJson('/api/treasury/accounts', ['name' => 'InstaPay', 'kind' => 'CASH', 'opening_balance_minor' => 100000, 'opening_on' => '2026-10-01', 'methods' => ['CASH']])
        ->assertCreated()->json('id');
    $test->postJson('/api/receipts', ['guardian_id' => $test->parent, 'amount_minor' => 100000, 'method' => 'CASH', 'received_on' => '2026-11-05'])->assertCreated();
    $categories = collect($test->getJson('/api/expenses')->assertOk()->json('categories'));
    $rent = $categories->firstWhere('key', 'rent')['id'];
    $salaries = $categories->firstWhere('key', 'staff_salaries')['id'];
    $test->postJson('/api/expenses', ['category_id' => $rent, 'cash_account_id' => $wallet, 'amount_minor' => 30000, 'spent_on' => '2026-11-03'])->assertCreated();
    $test->postJson('/api/expenses', ['category_id' => $salaries, 'cash_account_id' => $wallet, 'amount_minor' => 40000, 'spent_on' => '2026-11-10'])->assertCreated();

    return $wallet;
}

function profitBalance($test, string $id): int
{
    return collect($test->getJson('/api/treasury')->assertOk()->json('accounts'))->firstWhere('id', $id)['balance_minor'];
}

it('gives the owner her month: income, expenses, profit and its share, then how the profit was spent', function () {
    profitSwitch($this->academy, ['accounting', 'profit_draws']);
    $wallet = profitMonth($this);
    expect(profitBalance($this, $wallet))->toBe(130000);

    $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 20000, 'purpose' => 'Pr', 'drawn_on' => '2026-11-15'])
        ->assertCreated()->assertJsonPath('number', 'D-000001');
    $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 5000, 'purpose' => 'Charity', 'description' => 'Zakat'])->assertCreated();

    $month = $this->getJson('/api/accounting/profit?month=2026-11')->assertOk();
    expect($month->json('currencies'))->toBe([[
        'currency' => 'EGP', 'income_minor' => 100000, 'expenses_minor' => 70000, 'profit_minor' => 30000,
        'margin_percent' => 30, 'drawn_minor' => 25000, 'left_minor' => 5000,
    ]]);
    expect(array_column($month->json('categories'), 'amount_minor'))->toBe([40000, 30000]);
    expect(array_column($month->json('draws'), 'purpose'))->toBe(['Charity', 'Pr']);
    expect($month->json('draws.0'))->toMatchArray(['description' => 'Zakat', 'drawn_on' => '2026-11-30', 'profit_month' => '2026-11', 'account' => 'InstaPay', 'by' => 'Lingo Owner']);
    expect($month->json('purposes.0'))->toMatchArray(['purpose' => 'Pr', 'amount_minor' => 20000]);
    expect($month->json('known_purposes'))->toEqualCanonicalizing(['Pr', 'Charity']);

    // Out of the wallet — and still not an expense anywhere.
    expect(profitBalance($this, $wallet))->toBe(105000);
    expect($this->getJson('/api/expenses?from=2026-11-01&to=2026-11-30')->json('totals.0.amount_minor'))->toBe(70000);
    $year = collect($this->getJson('/api/accounting/income-expenses?year=2026')->json('months'))->firstWhere('month', '2026-11');
    expect($year['currencies'][0]['out_minor'])->toBe(70000);
    $ledger = $this->getJson("/api/treasury/accounts/{$wallet}/ledger?from=2026-11-01&to=2026-11-30")->assertOk();
    $draw = collect($ledger->json('entries'))->firstWhere('kind', 'PROFIT_DRAW');
    expect($draw)->toMatchArray(['party' => 'Pr', 'label' => 'D-000001', 'out_minor' => 20000]);
    expect($ledger->json('closing_minor'))->toBe(105000);
});

it('charges a draw to the month whose profit it comes out of', function () {
    profitSwitch($this->academy, ['accounting', 'profit_draws']);
    $wallet = profitMonth($this);
    Carbon::setTestNow('2026-12-02 10:00:00');

    $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 10000, 'purpose' => 'Pr', 'profit_month' => '2026-11'])->assertCreated();

    expect($this->getJson('/api/accounting/profit?month=2026-11')->json('currencies.0'))->toMatchArray(['drawn_minor' => 10000, 'left_minor' => 20000]);
    expect($this->getJson('/api/accounting/profit')->assertOk()->json('month'))->toBe('2026-12');
    expect($this->getJson('/api/accounting/profit')->json('draws'))->toBe([]);
    // The money left the wallet on the day it was taken.
    expect(collect($this->getJson("/api/treasury/accounts/{$wallet}/ledger?from=2026-12-01&to=2026-12-02")->json('entries'))->pluck('kind')->all())->toBe(['PROFIT_DRAW']);
});

it('is the owner\'s alone: nobody else reaches it, sees what it was for, or finds it in the trail', function () {
    profitSwitch($this->academy, ['accounting', 'profit_draws']);
    $wallet = profitMonth($this);
    $id = $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 20000, 'purpose' => 'Surg', 'description' => 'private'])->assertCreated()->json('id');

    foreach ([$this->manager, $this->accountant] as $user) {
        Sanctum::actingAs($user);
        $this->getJson('/api/accounting/profit')->assertForbidden();
        $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 100, 'purpose' => 'x'])->assertForbidden();
        $this->patchJson("/api/accounting/profit-draws/{$id}", ['amount_minor' => 100])->assertForbidden();
        $this->postJson("/api/accounting/profit-draws/{$id}/void", ['reason' => 'not mine'])->assertForbidden();

        // No line for it at all (Lingo 2026-12-02) — and still the balance the money really left.
        $ledger = $this->getJson("/api/treasury/accounts/{$wallet}/ledger?from=2026-11-01&to=2026-11-30")->assertOk();
        expect(collect($ledger->json('entries'))->pluck('kind')->all())->not->toContain('PROFIT_DRAW');
        expect($ledger->json('closing_minor'))->toBe(110000);
        expect(profitBalance($this, $wallet))->toBe(110000);
    }

    Sanctum::actingAs($this->manager);
    $trail = collect($this->getJson('/api/audit?pageSize=100')->assertOk()->json('rows'))->pluck('entity_type')->all();
    expect($trail)->toContain('expense')->not->toContain('profit_draw');
    Sanctum::actingAs($this->owner);
    expect(collect($this->getJson('/api/audit?pageSize=100')->assertOk()->json('rows'))->pluck('entity_type')->all())->toContain('profit_draw');

    // The owner of an academy without the switch has none of it either.
    profitSwitch($this->academy, ['accounting']);
    $this->getJson('/api/accounting/profit')->assertForbidden();
    $ledger = $this->getJson("/api/treasury/accounts/{$wallet}/ledger?from=2026-11-01&to=2026-11-30");
    expect(collect($ledger->json('entries'))->pluck('kind')->all())->not->toContain('PROFIT_DRAW');
    expect($ledger->json('closing_minor'))->toBe(110000);
});

it('stays out of reach without accounting', function () {
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/accounting/profit')->assertStatus(402);
});

it('corrects or voids a draw, and a closed day refuses both', function () {
    profitSwitch($this->academy, ['accounting', 'profit_draws']);
    $wallet = profitMonth($this);
    $id = $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 20000, 'purpose' => 'Pr', 'drawn_on' => '2026-11-20'])->assertCreated()->json('id');

    $this->patchJson("/api/accounting/profit-draws/{$id}", ['amount_minor' => 15000, 'purpose' => 'Personal', 'profit_month' => '2026-10'])
        ->assertOk()->assertJsonPath('changed', ['amount_minor', 'profit_year', 'profit_month', 'purpose']);
    expect($this->getJson('/api/accounting/profit?month=2026-11')->json('draws'))->toBe([]);
    expect($this->getJson('/api/accounting/profit?month=2026-10')->json('draws.0'))->toMatchArray(['amount_minor' => 15000, 'purpose' => 'Personal']);
    expect(profitBalance($this, $wallet))->toBe(115000);

    $this->postJson("/api/accounting/profit-draws/{$id}/void", ['reason' => 'typed twice'])->assertOk();
    expect($this->getJson('/api/accounting/profit?month=2026-10')->json('draws'))->toBe([]);
    expect(profitBalance($this, $wallet))->toBe(130000);

    $kept = $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 1000, 'purpose' => 'Pr', 'drawn_on' => '2026-11-20'])->assertCreated()->json('id');
    $this->postJson('/api/treasury/closings', ['cash_account_id' => $wallet, 'day' => '2026-11-29', 'counted_minor' => 129000])->assertCreated();
    $this->patchJson("/api/accounting/profit-draws/{$kept}", ['amount_minor' => 500])->assertStatus(422);
    $this->postJson("/api/accounting/profit-draws/{$kept}/void", ['reason' => 'late'])->assertStatus(422);
    $this->postJson('/api/accounting/profit-draws', ['cash_account_id' => $wallet, 'amount_minor' => 1000, 'purpose' => 'Pr', 'drawn_on' => '2026-11-28'])->assertStatus(422);
});
