<?php

declare(strict_types=1);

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

beforeEach(function () {
    Carbon::setTestNow('2026-06-11 12:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-cur@test.local']);
    $this->guardian = $this->createGuardian($this->academy, ['currency' => 'USD']);
    $this->student = $this->createStudent($this->academy, $this->guardian);

    // A bill written straight in, in the state the test is about.
    $this->bill = function (array $over = []): string {
        $this->asAcademy($over['academy_id'] ?? $this->academy);
        $id = (string) Str::uuid();
        DB::table('invoices')->insert($over + [
            'id' => $id,
            'academy_id' => $this->academy,
            'kind' => 'MANUAL',
            'period_year' => 2026,
            'period_month' => 6,
            'status' => 'OPEN',
            'currency' => 'USD',
            'subtotal_minor' => $over['total_minor'] ?? 5000,
            'total_minor' => 5000,
            'amount_paid_minor' => 0,
            'public_token' => Str::random(32),
        ]);

        return $id;
    };
});

afterEach(fn () => Carbon::setTestNow());

it('lists the bills behind one currency, and they add up to the summary', function () {
    $card = ($this->bill)(['guardian_id' => $this->guardian, 'status' => 'PAID', 'amount_paid_minor' => 5000, 'paid_at' => '2026-06-05 10:00:00+00', 'payment_method' => 'GATEWAY']);
    $hand = ($this->bill)(['payer_name' => 'Typed name', 'status' => 'PAID', 'total_minor' => 3000, 'amount_paid_minor' => 3000, 'paid_at' => '2026-06-08 10:00:00+00', 'payment_method' => 'BANK_TRANSFER', 'payment_proof_path' => 'x/proof.jpg']);
    $part = ($this->bill)(['student_id' => $this->student, 'status' => 'PARTIALLY_PAID', 'total_minor' => 9000, 'amount_paid_minor' => 4000, 'payment_method' => 'CASH']);
    $open = ($this->bill)(['student_id' => $this->student, 'total_minor' => 2000]);
    // None of these is this currency's money this month.
    ($this->bill)(['student_id' => $this->student, 'currency' => 'EGP', 'total_minor' => 70000, 'amount_paid_minor' => 70000, 'status' => 'PAID']);
    ($this->bill)(['student_id' => $this->student, 'period_month' => 5, 'amount_paid_minor' => 5000, 'status' => 'PAID']);
    ($this->bill)(['student_id' => $this->student, 'status' => 'VOID', 'total_minor' => 8000]);

    Sanctum::actingAs($this->owner);
    $res = $this->getJson('/api/invoices/currency-breakdown?currency=usd&period_year=2026&period_month=6')->assertOk();

    // The newest payment first, a part payment (no paid date) last.
    expect($res->json('currency'))->toBe('USD')
        ->and(array_column($res->json('paid'), 'id'))->toBe([$hand, $card, $part])
        ->and(array_column($res->json('paid'), 'amount_minor'))->toBe([3000, 5000, 4000])
        ->and(array_column($res->json('paid'), 'payment_method'))->toBe(['BANK_TRANSFER', 'GATEWAY', 'CASH'])
        ->and(array_column($res->json('paid'), 'has_proof'))->toBe([true, false, false])
        ->and($res->json('paid.0.payer_name'))->toBe('Typed name')
        ->and(Carbon::parse($res->json('paid.0.paid_at'))->toDateString())->toBe('2026-06-08')
        ->and($res->json('paid.2.paid_at'))->toBeNull()
        // What is left on the part-paid bill, then the untouched one.
        ->and(array_column($res->json('owing'), 'id'))->toBe([$part, $open])
        ->and(array_column($res->json('owing'), 'amount_minor'))->toBe([5000, 2000]);

    $usd = collect($this->getJson('/api/invoices/summary?period_year=2026&period_month=6')->assertOk()->json('money'))->firstWhere('currency', 'USD');
    expect(array_sum(array_column($res->json('paid'), 'amount_minor')))->toBe($usd['collected_minor'])
        ->and(array_sum(array_column($res->json('owing'), 'amount_minor')))->toBe($usd['due_minor']);
});

it('needs a currency, the right to read bills, and never shows another academy\'s', function () {
    $other = $this->createAcademy(overrides: ['default_currency' => 'USD']);
    ($this->bill)(['academy_id' => $other, 'payer_name' => 'Not ours', 'status' => 'PAID', 'amount_paid_minor' => 5000]);

    Sanctum::actingAs($this->owner);
    $this->getJson('/api/invoices/currency-breakdown')->assertStatus(422);
    $this->getJson('/api/invoices/currency-breakdown?currency=USD')->assertOk()->assertJson(['paid' => [], 'owing' => []]);

    $teacher = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-cur@test.local']);
    Sanctum::actingAs($teacher);
    $this->getJson('/api/invoices/currency-breakdown?currency=USD')->assertForbidden();
});
