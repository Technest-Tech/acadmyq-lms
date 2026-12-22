<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The accounts a trainer's money goes to (docs/lms/10 §2) are named by academy in every query, not
 * left to row-level security alone. The policy is taken away inside each test's transaction, so what
 * these see is the query itself: with a bare `where type = …` one trainer's save would land on
 * another trainer's account.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $open = function (string $subdomain, array $methods): string {
        $academy = $this->createAcademy(modules: ['LMS'], overrides: [
            'client_type' => 'LMS', 'subdomain' => $subdomain, 'default_currency' => 'EGP',
        ]);
        $this->asAcademy($academy);
        foreach ($methods as $position => $method) {
            DB::table('lms_payment_methods')->insert($method + [
                'academy_id' => $academy, 'position' => $position, 'is_active' => true,
            ]);
        }

        return $academy;
    };

    // The other trainer first, so a query that takes "the first InstaPay" takes the wrong one.
    $this->other = $open('other', [
        ['type' => 'INSTAPAY', 'account_number' => 'other@instapay'],
        ['type' => 'BANK_TRANSFER', 'account_number' => 'EG99', 'bank_name' => 'Other bank'],
    ]);
    $this->mine = $open('mine', [['type' => 'INSTAPAY', 'account_number' => 'mine@instapay']]);
    $this->owner = $this->makeUser($this->mine, 'ACADEMY_OWNER');

    DB::statement('drop policy tenant_isolation on lms_payment_methods');
    DB::statement('create policy tenant_isolation on lms_payment_methods using (true) with check (true)');
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
});

it('lists this academy\'s accounts and never another\'s', function () {
    $r = $this->getJson('/api/courses/payment-methods')->assertOk()->assertJsonPath('active_count', 1);

    expect(collect($r->json('methods'))->pluck('account_number', 'type')->all())->toBe([
        'INSTAPAY' => 'mine@instapay',
        'VODAFONE_CASH' => null,
        'BANK_TRANSFER' => null,
        'OTHER' => null,
    ]);
});

it('saves over this academy\'s account and leaves the other\'s alone', function () {
    $this->putJson('/api/courses/payment-methods', ['methods' => [
        ['type' => 'INSTAPAY', 'account_number' => 'new@instapay', 'is_active' => true, 'position' => 1],
        ['type' => 'BANK_TRANSFER', 'account_number' => 'EG11', 'is_active' => true, 'position' => 0],
    ]])->assertOk()->assertJsonPath('active_count', 2);

    $accounts = fn (string $academy): array => DB::table('lms_payment_methods')->where('academy_id', $academy)
        ->orderBy('position')->pluck('account_number', 'type')->all();
    expect($accounts($this->other))->toBe(['INSTAPAY' => 'other@instapay', 'BANK_TRANSFER' => 'EG99'])
        ->and($accounts($this->mine))->toBe(['BANK_TRANSFER' => 'EG11', 'INSTAPAY' => 'new@instapay']);

    // The log says what changed here, not what is live next door.
    $this->asAcademy($this->mine);
    $log = DB::table('audit_log')->where('academy_id', $this->mine)->where('action', 'lms_payment_method.update')->first();
    expect(json_decode((string) $log->before, true)['active'])->toBe(['INSTAPAY'])
        ->and(json_decode((string) $log->after, true)['active'])->toEqualCanonicalizing(['INSTAPAY', 'BANK_TRANSFER']);
});
