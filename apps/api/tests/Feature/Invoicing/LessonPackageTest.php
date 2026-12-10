<?php

declare(strict_types=1);

use App\Services\Invoicing;
use App\Services\LessonPackages;
use App\Services\ModuleBilling;
use App\Services\Xpay\XpayFulfillment;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesSchedules;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

/*
|--------------------------------------------------------------------------
| Lesson packages — the hour-based billing mode (docs/lesson-packages)
|--------------------------------------------------------------------------
|
| These tests pin the three rules the whole design rests on:
|   1. A package student never also collects a monthly invoice line (one clock).
|   2. A lesson never splits across two packages — it overdraws the one it is on.
|   3. Consumption is reversible while the bill is OPEN and frozen once it is not.
*/

beforeEach(function () {
    Carbon::setTestNow('2026-06-11 12:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    // PRO grants the `invoicing` entitlement the /api/packages routes gate on.
    $proPlan = DB::table('plans')->where('code', 'PRO')->value('id');
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP',
        'timezone' => 'Africa/Cairo',
        'invoice_grouping' => 'PER_GUARDIAN',
        'plan_id' => $proPlan,
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-pkg@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-pkg@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['user_id' => $this->teacherUser->id]);
    $this->guardian = $this->createGuardian($this->academy, ['whatsapp_phone' => '+201009998887', 'currency' => 'EGP']);
    $this->student = $this->createStudent($this->academy, $this->guardian);

    // Package student: price_minor is the DEFAULT HOURLY RATE (200 EGP/hour), not a session fee.
    $this->asAcademy($this->academy);
    DB::table('subscriptions')->insert([
        'id' => (string) Str::uuid(),
        'academy_id' => $this->academy,
        'student_id' => $this->student,
        'plan_label' => 'Hours package',
        'price_minor' => 20000,
        'currency' => 'EGP',
        'price_basis' => 'PER_PACKAGE',
        'sessions_per_month' => null,
        'status' => 'ACTIVE',
        'start_date' => '2026-01-01',
    ]);

    /**
     * Open a package directly through the engine. Hours in, minutes stored. Renewal is OFF unless
     * asked for: most of these tests are about a block that ran out with nothing next.
     */
    $this->openPackage = function (float $hours, int $priceMinor, string $timing = 'ON_START', bool $carryOver = false, bool $autoRenew = false): array {
        $this->asAcademy($this->academy);

        return app(LessonPackages::class)->open([
            'student_id' => $this->student,
            'label' => $hours.' hours',
            'minutes_total' => (int) round($hours * 60),
            'price_minor' => $priceMinor,
            'currency' => 'EGP',
            'bill_timing' => $timing,
            'starts_on' => '2026-06-01',
            'carry_over' => $carryOver,
            'auto_renew' => $autoRenew,
        ], (string) $this->owner->id, 'ACADEMY_OWNER');
    };

    $this->attend = function (string $session): void {
        Sanctum::actingAs($this->owner);
        $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    };

    /** A June lesson of the given length. */
    $this->lesson = function (int $minutes, string $at = '2026-06-02 10:00:00+00'): string {
        return $this->createSession($this->academy, $this->student, $this->teacher, [
            'scheduled_at_utc' => $at,
            'duration_minutes' => $minutes,
            'status' => 'SCHEDULED',
        ]);
    };

    $this->packageRow = function (string $id): object {
        $this->asAcademy($this->academy);

        return DB::table('lesson_packages')->where('id', $id)->first();
    };
});

afterEach(fn () => Carbon::setTestNow());

// ─── One clock ───────────────────────────────────────────────────────────────

it('burns package minutes instead of writing a monthly invoice line', function () {
    $package = ($this->openPackage)(4, 80000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);

    // The lesson consumed an hour…
    $row = ($this->packageRow)($package['package_id']);
    expect((int) $row->minutes_consumed)->toBe(60)
        ->and((int) $row->minutes_overdrawn)->toBe(0)
        ->and($row->status)->toBe('ACTIVE');

    // …and produced NO AUTO monthly invoice line for it. The only invoice is the package's own.
    expect(DB::table('invoice_line_items')->where('session_id', $session)->count())->toBe(0)
        ->and(DB::table('invoices')->where('academy_id', $this->academy)->where('kind', 'AUTO')->count())->toBe(0);

    // The session is still flagged billed — the shared idempotency guard, whichever engine ran.
    expect((bool) DB::table('sessions')->where('id', $session)->value('billed'))->toBeTrue();
});

it('bills ON_START packages the moment they open', function () {
    $package = ($this->openPackage)(10, 200000);

    $this->asAcademy($this->academy);
    $invoice = DB::table('invoices')->where('id', $package['invoice_id'])->first();

    expect($invoice)->not->toBeNull()
        ->and($invoice->kind)->toBe('MANUAL')
        ->and((int) $invoice->total_minor)->toBe(200000)
        ->and((string) $invoice->student_id)->toBe($this->student)
        // A package belongs to one child, so it never folds into the shared guardian invoice — and
        // an academy without accounting keeps it addressed to the child (pinned: see the receipts
        // case at the end of this file for where it moves).
        ->and($invoice->guardian_id)->toBeNull();
});

it('does not bill ON_COMPLETION packages until they close', function () {
    $package = ($this->openPackage)(2, 40000, 'ON_COMPLETION');

    expect($package['invoice_id'])->toBeNull();

    $session = ($this->lesson)(120);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);

    // Exhausted by that one lesson → closed and billed the agreed price exactly.
    expect($row->status)->toBe('COMPLETED')
        ->and($row->closed_reason)->toBe('EXHAUSTED')
        ->and($row->invoice_id)->not->toBeNull();

    expect((int) DB::table('invoices')->where('id', $row->invoice_id)->value('total_minor'))->toBe(40000);
});

// ─── A lesson never splits ───────────────────────────────────────────────────

it('overdraws rather than splitting a lesson across two packages', function () {
    // 30 minutes bought at 200 EGP/hour; the lesson is 90 minutes.
    $package = ($this->openPackage)(0.5, 10000);
    $session = ($this->lesson)(90);
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);

    expect((int) $row->minutes_consumed)->toBe(90)
        ->and((int) $row->minutes_overdrawn)->toBe(60)
        ->and($row->status)->toBe('COMPLETED');

    // ONE ledger row, on ONE package. This is the rule, and the unique index enforces it.
    $credits = DB::table('lesson_package_credits')->where('session_id', $session)->get();
    expect($credits)->toHaveCount(1)
        ->and((int) $credits[0]->minutes)->toBe(90)
        ->and((int) $credits[0]->minutes_overdrawn)->toBe(60)
        // 60 overdrawn minutes at the package's own snapshotted rate (10 000 per 30 min = 20 000/h).
        ->and((int) $credits[0]->amount_minor)->toBe(20000);
});

it('takes the last lesson\'s overdraft out of the next package instead of billing it', function () {
    $first = ($this->openPackage)(0.5, 10000);              // 30 min @ 20 000/hour
    $session = ($this->lesson)(90);
    ($this->attend)($session);

    $this->asAcademy($this->academy);
    expect(($this->packageRow)($first['package_id'])->overdraft_invoice_id)->toBeNull();

    // The next block starts with those 60 minutes already used — no "extra hours" line anywhere.
    $second = ($this->openPackage)(4, 80000);

    $this->asAcademy($this->academy);
    $next = ($this->packageRow)($second['package_id']);
    $old = ($this->packageRow)($first['package_id']);

    expect((int) $next->minutes_consumed)->toBe(60)
        ->and((int) $next->absorbed_overdraft_minutes)->toBe(60)
        ->and(DB::table('invoice_line_items')->where('invoice_id', $second['invoice_id'])->count())->toBe(1)
        ->and((int) DB::table('invoices')->where('id', $second['invoice_id'])->value('total_minor'))->toBe(80000)
        ->and((string) $old->overdraft_absorbed_by)->toBe($second['package_id'])
        ->and($old->overdraft_invoice_id)->toBeNull();

    // Settled, so it is no longer an overdraft to chase — and there is nothing left to bill by hand.
    Sanctum::actingAs($this->owner);
    $row = collect($this->getJson('/api/packages')->assertOk()->json('packages'))->firstWhere('id', $first['package_id']);
    expect($row['overdraft_absorbed_into'])->toBe(2);
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('pendingOverdraft', 0);
    $this->postJson("/api/packages/{$first['package_id']}/bill-overdraft")->assertStatus(422);
});

// ─── Renewal ─────────────────────────────────────────────────────────────────

it('opens the next package on the same terms the moment one runs out', function () {
    $first = ($this->openPackage)(1, 20000, autoRenew: true);
    ($this->attend)(($this->lesson)(90));               // 60 inside, 30 past the end

    $this->asAcademy($this->academy);
    $old = ($this->packageRow)($first['package_id']);
    $next = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();

    expect($old->status)->toBe('COMPLETED')
        ->and($next)->not->toBeNull()
        ->and((int) $next->sequence_no)->toBe(2)
        ->and((bool) $next->opened_automatically)->toBeTrue()
        ->and((bool) $next->auto_renew)->toBeTrue()
        ->and($next->label)->toBe($old->label)
        ->and((int) $next->minutes_total)->toBe(60)
        ->and((int) $next->price_minor)->toBe(20000)
        ->and($next->starts_on)->toBe('2026-06-11')
        // The 30 minutes the last lesson ran over are the new block's first 30.
        ->and((int) $next->minutes_consumed)->toBe(30)
        ->and((string) $old->overdraft_absorbed_by)->toBe((string) $next->id)
        // ON_START: billed the moment it opens, for the block only.
        ->and((int) DB::table('invoices')->where('id', $next->invoice_id)->value('total_minor'))->toBe(20000);

    // The open card says the earlier block is still unpaid, by number.
    Sanctum::actingAs($this->owner);
    $open = $this->getJson('/api/packages?scope=open')->assertOk()->json('packages');
    expect($open[0]['opened_automatically'])->toBeTrue()
        ->and($open[0]['sequence_no'])->toBe(2)
        ->and($open[0]['previous_unpaid']['sequence_nos'])->toBe([1]);
});

it('leaves the extra hours off an ON_COMPLETION bill when the next block absorbs them', function () {
    $first = ($this->openPackage)(1, 20000, 'ON_COMPLETION', autoRenew: true);
    ($this->attend)(($this->lesson)(90));

    $this->asAcademy($this->academy);
    $old = ($this->packageRow)($first['package_id']);
    $lines = DB::table('invoice_line_items')->where('invoice_id', $old->invoice_id)->get();

    expect($lines)->toHaveCount(1)
        ->and((int) $lines[0]->amount_minor)->toBe(20000)
        ->and($old->overdraft_invoice_id)->toBeNull()
        ->and($old->overdraft_absorbed_by)->not->toBeNull()
        ->and((int) ($this->packageRow)((string) $old->overdraft_absorbed_by)->minutes_consumed)->toBe(30);
});

it('never renews a package closed by hand, or one set not to renew', function () {
    $closed = ($this->openPackage)(4, 80000, autoRenew: true);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$closed['package_id']}/close")->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->exists())->toBeFalse();

    $off = ($this->openPackage)(1, 20000, autoRenew: false);
    ($this->attend)(($this->lesson)(60, '2026-06-03 10:00:00+00'));

    $this->asAcademy($this->academy);
    expect(($this->packageRow)($off['package_id'])->status)->toBe('COMPLETED')
        ->and(DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->exists())->toBeFalse();
});

it('turns renewal off from the edit form', function () {
    $package = ($this->openPackage)(4, 80000, autoRenew: true);
    Sanctum::actingAs($this->owner);

    $this->patchJson("/api/packages/{$package['package_id']}", ['auto_renew' => false])
        ->assertOk()
        ->assertJsonPath('changed', ['auto_renew']);

    $this->asAcademy($this->academy);
    expect((bool) ($this->packageRow)($package['package_id'])->auto_renew)->toBeFalse();
});

it('parks new terms for the next renewal only: the running block and its bill stay as they are', function () {
    $package = ($this->openPackage)(1, 20000, autoRenew: true);
    Sanctum::actingAs($this->owner);

    $res = $this->patchJson("/api/packages/{$package['package_id']}", [
        'label' => '2 hours',
        'hours' => 2,
        'price_minor' => 30000,
        'applies_to' => 'NEXT',
    ])->assertOk();
    expect($res->json('changed'))->toBe([])
        ->and($res->json('next_terms'))->toBe(['label' => '2 hours', 'minutes_total' => 120, 'price_minor' => 30000]);

    $this->asAcademy($this->academy);
    $now = ($this->packageRow)($package['package_id']);
    expect((int) $now->price_minor)->toBe(20000)
        ->and((int) $now->minutes_total)->toBe(60)
        ->and((int) DB::table('invoices')->where('id', $now->invoice_id)->value('total_minor'))->toBe(20000);

    // The list says what the next block will be.
    Sanctum::actingAs($this->owner);
    expect($this->getJson('/api/packages?scope=open')->assertOk()->json('packages.0.next_terms.price_minor'))->toBe(30000);

    // It runs out → the renewal opens on the parked terms.
    ($this->attend)(($this->lesson)(60));
    $this->asAcademy($this->academy);
    $next = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect($next->label)->toBe('2 hours')
        ->and((int) $next->minutes_total)->toBe(120)
        ->and((int) $next->price_minor)->toBe(30000)
        ->and($next->next_terms)->toBeNull()
        ->and((int) DB::table('invoices')->where('id', $next->invoice_id)->value('total_minor'))->toBe(30000);
});

it('applies an edit to the running block when asked, which also drops terms parked for the next one', function () {
    $package = ($this->openPackage)(4, 80000, autoRenew: true);
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/packages/{$package['package_id']}", ['price_minor' => 90000, 'applies_to' => 'NEXT'])->assertOk();

    $this->patchJson("/api/packages/{$package['package_id']}", ['price_minor' => 85000, 'applies_to' => 'CURRENT'])
        ->assertOk()
        ->assertJsonPath('changed', ['price_minor', 'hourly_rate_minor']);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect((int) $row->price_minor)->toBe(85000)
        ->and($row->next_terms)->toBeNull()
        ->and((int) DB::table('invoices')->where('id', $row->invoice_id)->value('total_minor'))->toBe(85000);
});

it('parks for the next block even when this block\'s bill is already paid', function () {
    $package = ($this->openPackage)(4, 80000, autoRenew: true);
    Sanctum::actingAs($this->owner);
    $this->asAcademy($this->academy);
    $invoiceId = ($this->packageRow)($package['package_id'])->invoice_id;
    $this->clearTenantContext();
    $this->postJson("/api/invoices/{$invoiceId}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

    // On the running block a paid bill refuses a new price; for the next one it does not matter.
    $this->patchJson("/api/packages/{$package['package_id']}", ['price_minor' => 90000])->assertUnprocessable();
    $this->patchJson("/api/packages/{$package['package_id']}", ['price_minor' => 90000, 'applies_to' => 'NEXT'])
        ->assertOk()
        ->assertJsonPath('next_terms', ['price_minor' => 90000]);
});

// ─── A new hourly rate and the packages already owed ─────────────────────────

/** The rate form's save for a package student: 300/hour, asking (or not) to re-price the unpaid blocks. */
function newPackageRate($test, int $rateMinor, bool $repricePackages): TestResponse
{
    Sanctum::actingAs($test->owner);

    return $test->putJson("/api/students/{$test->student}/subscription", [
        'plan_label' => 'Hours package',
        'sessions_per_month' => null,
        'price_minor' => $rateMinor,
        'currency' => 'EGP',
        'price_basis' => 'PER_PACKAGE',
        'start_date' => '2026-01-01',
        'reprice_packages' => $repricePackages,
    ])->assertOk();
}

it('leaves an unpaid package alone when the new rate is for new packages only', function () {
    $package = ($this->openPackage)(4, 80000);

    newPackageRate($this, 30000, repricePackages: false)->assertJsonPath('repriced_packages', []);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect((int) $row->price_minor)->toBe(80000)
        ->and((int) DB::table('invoices')->where('id', $row->invoice_id)->value('total_minor'))->toBe(80000);
});

it('re-prices an unpaid package and its open bill at the new rate when asked', function () {
    $package = ($this->openPackage)(4, 80000);
    Sanctum::actingAs($this->owner);
    // The form is told, before saving, which blocks a new rate would move.
    $preview = $this->getJson("/api/students/{$this->student}/subscription/reprice-preview")->assertOk();
    expect(collect($preview->json('packages'))->pluck('id')->all())->toBe([$package['package_id']]);

    newPackageRate($this, 30000, repricePackages: true)
        ->assertJsonPath('repriced_packages.0.before_minor', 80000)
        ->assertJsonPath('repriced_packages.0.after_minor', 120000);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect((int) $row->price_minor)->toBe(120000)
        ->and((int) $row->hourly_rate_minor)->toBe(30000)
        ->and((string) $row->invoice_id)->toBe((string) $package['invoice_id'])
        ->and((int) DB::table('invoices')->where('id', $row->invoice_id)->value('total_minor'))->toBe(120000)
        ->and((int) DB::table('invoice_line_items')->where('invoice_id', $row->invoice_id)->sum('amount_minor'))->toBe(120000);
});

it('re-raises a closed unpaid package bill at the new rate, voiding the frozen one', function () {
    $package = ($this->openPackage)(4, 80000);
    $this->asAcademy($this->academy);
    // The month closed: the bill's totals are frozen by the database.
    DB::table('invoices')->where('id', $package['invoice_id'])->update(['status' => 'CLOSED', 'closed_at' => now()]);
    $this->clearTenantContext();

    newPackageRate($this, 30000, repricePackages: true)->assertJsonPath('repriced_packages.0.after_minor', 120000);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect(DB::table('invoices')->where('id', $package['invoice_id'])->value('status'))->toBe('VOID')
        ->and((string) $row->invoice_id)->not->toBe((string) $package['invoice_id'])
        ->and(DB::table('invoices')->where('id', $row->invoice_id)->value('status'))->toBe('OPEN')
        ->and((int) DB::table('invoices')->where('id', $row->invoice_id)->value('total_minor'))->toBe(120000);
});

it('never re-prices a package with money already paid toward its bill', function () {
    $package = ($this->openPackage)(4, 80000);
    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $package['invoice_id'])->update(['amount_paid_minor' => 10000, 'status' => 'PARTIALLY_PAID']);
    $this->clearTenantContext();

    newPackageRate($this, 30000, repricePackages: true)->assertJsonPath('repriced_packages', []);

    $this->asAcademy($this->academy);
    expect((int) ($this->packageRow)($package['package_id'])->price_minor)->toBe(80000);
});

// ─── Moving to another currency (Ahmed 2026-11-17) ───────────────────────────

/** The rate form's save in another currency — no "old packages too?" question needed. */
function newPackageCurrency($test, string $currency, int $rateMinor): TestResponse
{
    Sanctum::actingAs($test->owner);

    return $test->putJson("/api/students/{$test->student}/subscription", [
        'plan_label' => 'Hours package',
        'sessions_per_month' => null,
        'price_minor' => $rateMinor,
        'currency' => $currency,
        'price_basis' => 'PER_PACKAGE',
        'start_date' => '2026-01-01',
        'reprice_packages' => false,
    ])->assertOk();
}

it('moves an unpaid package and its bill to the new currency at the new rate', function () {
    $package = ($this->openPackage)(4, 80000);

    newPackageCurrency($this, 'USD', 1500)
        ->assertJsonPath('repriced_packages.0.after_minor', 6000)
        ->assertJsonPath('repriced_packages.0.currency', 'USD');

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect(trim((string) $row->currency))->toBe('USD')
        ->and((int) $row->price_minor)->toBe(6000)
        ->and((int) $row->hourly_rate_minor)->toBe(1500)
        // The EGP bill is voided; a USD one with the same lines takes its place.
        ->and(DB::table('invoices')->where('id', $package['invoice_id'])->value('status'))->toBe('VOID')
        ->and((string) $row->invoice_id)->not->toBe((string) $package['invoice_id']);
    $bill = DB::table('invoices')->where('id', $row->invoice_id)->first();
    expect(trim((string) $bill->currency))->toBe('USD')
        ->and((int) $bill->total_minor)->toBe(6000)
        ->and(DB::table('invoice_line_items')->where('invoice_id', $bill->id)->pluck('currency')->map(fn ($c) => trim((string) $c))->unique()->all())->toBe(['USD']);
});

it('keeps a paid running package as it is, and renews it in the new currency at the new rate', function () {
    $package = ($this->openPackage)(1, 20000, autoRenew: true);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/invoices/{$package['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

    newPackageCurrency($this, 'USD', 1500)->assertJsonPath('repriced_packages', []);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect(trim((string) $row->currency))->toBe('EGP')
        ->and((int) $row->price_minor)->toBe(20000)
        ->and(json_decode((string) $row->next_terms, true))->toBe(['currency' => 'USD', 'price_minor' => 1500]);

    // The hour runs out; the renewal opens in USD at 15/hour.
    ($this->attend)(($this->lesson)(60));
    $this->asAcademy($this->academy);
    $next = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect($next)->not->toBeNull()
        ->and(trim((string) $next->currency))->toBe('USD')
        ->and((int) $next->price_minor)->toBe(1500)
        ->and(trim((string) DB::table('invoices')->where('id', $next->invoice_id)->value('currency')))->toBe('USD');
});

it('moves a whole family to another currency in one step', function () {
    $package = ($this->openPackage)(4, 80000);
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/guardians/{$this->guardian}/currency", [
        'currency' => 'usd',
        'children' => [['student_id' => $this->student, 'price_minor' => 1500]],
    ])->assertOk()->assertJsonPath('children.0.packages.0.currency', 'USD');

    $this->asAcademy($this->academy);
    expect(trim((string) DB::table('guardians')->where('id', $this->guardian)->value('currency')))->toBe('USD');
    $sub = DB::table('subscriptions')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect(trim((string) $sub->currency))->toBe('USD')->and((int) $sub->price_minor)->toBe(1500);
    $row = ($this->packageRow)($package['package_id']);
    expect(trim((string) $row->currency))->toBe('USD')->and((int) $row->price_minor)->toBe(6000);

    // A child from another family is refused, and nothing moves.
    $other = $this->createStudent($this->academy, $this->createGuardian($this->academy));
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/guardians/{$this->guardian}/currency", [
        'currency' => 'SAR',
        'children' => [['student_id' => $other, 'price_minor' => 1000]],
    ])->assertUnprocessable();
    $this->asAcademy($this->academy);
    expect(trim((string) DB::table('guardians')->where('id', $this->guardian)->value('currency')))->toBe('USD');
});

it('cancels an unused renewal: its bill is voided and the overdraft goes back to be billed', function () {
    $first = ($this->openPackage)(1, 20000, autoRenew: true);
    ($this->attend)(($this->lesson)(90));

    $this->asAcademy($this->academy);
    $next = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();

    // Only the absorbed overdraft is on it — none of its own lessons — so it can still be voided.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$next->id}/cancel")->assertOk();

    $this->asAcademy($this->academy);
    expect(($this->packageRow)((string) $next->id)->status)->toBe('CANCELLED')
        ->and(DB::table('invoices')->where('id', $next->invoice_id)->value('status'))->toBe('VOID')
        ->and(($this->packageRow)($first['package_id'])->overdraft_absorbed_by)->toBeNull();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$first['package_id']}/bill-overdraft")->assertStatus(201);
});

it('undoes an unused renewal when the lesson that emptied the block is taken back', function () {
    $first = ($this->openPackage)(1, 20000, autoRenew: true);
    $session = ($this->lesson)(90);
    ($this->attend)($session);

    $this->asAcademy($this->academy);
    $next = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'CANCELLED_BY_TEACHER'])->assertOk();

    $this->asAcademy($this->academy);
    $old = ($this->packageRow)($first['package_id']);
    expect($old->status)->toBe('ACTIVE')
        ->and((int) $old->minutes_consumed)->toBe(0)
        ->and((int) $old->minutes_overdrawn)->toBe(0)
        ->and($old->overdraft_absorbed_by)->toBeNull()
        ->and(($this->packageRow)((string) $next->id)->status)->toBe('CANCELLED')
        ->and(DB::table('invoices')->where('id', $next->invoice_id)->value('status'))->toBe('VOID');
});

it('keeps a renewal that is already being taught from when an earlier lesson is taken back', function () {
    $first = ($this->openPackage)(1, 20000, autoRenew: true);
    $last = ($this->lesson)(90, '2026-06-02 10:00:00+00');
    ($this->attend)($last);
    ($this->attend)(($this->lesson)(15, '2026-06-03 10:00:00+00'));

    $this->asAcademy($this->academy);
    $next = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect((int) $next->minutes_consumed)->toBe(45);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$last}/attendance", ['status' => 'CANCELLED_BY_TEACHER'])->assertOk();

    // Two blocks are never open at once: the old one gets its minutes back but stays closed, and
    // the 30 overdrawn minutes leave the new one with the lesson they belonged to.
    $this->asAcademy($this->academy);
    expect(($this->packageRow)($first['package_id'])->status)->toBe('COMPLETED')
        ->and((int) ($this->packageRow)($first['package_id'])->minutes_consumed)->toBe(0)
        ->and(($this->packageRow)((string) $next->id)->status)->toBe('ACTIVE')
        ->and((int) ($this->packageRow)((string) $next->id)->minutes_consumed)->toBe(15)
        ->and((int) ($this->packageRow)((string) $next->id)->absorbed_overdraft_minutes)->toBe(0);
});

// ─── Reversal ────────────────────────────────────────────────────────────────

it('hands the minutes back when an outcome is corrected', function () {
    $package = ($this->openPackage)(4, 80000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'CANCELLED_BY_TEACHER'])->assertOk();

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);

    expect((int) $row->minutes_consumed)->toBe(0)
        ->and(DB::table('lesson_package_credits')->where('session_id', $session)->count())->toBe(0);
});

it('re-opens a package that only closed because it ran out', function () {
    $package = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->asAcademy($this->academy);
    expect(($this->packageRow)($package['package_id'])->status)->toBe('COMPLETED');

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'CANCELLED_BY_TEACHER'])->assertOk();

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect($row->status)->toBe('ACTIVE')
        ->and($row->closed_at)->toBeNull()
        ->and((int) $row->minutes_consumed)->toBe(0);
});

it('refuses to un-consume minutes once the package bill has been closed', function () {
    $package = ($this->openPackage)(1, 20000, 'ON_COMPLETION');
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    $invoiceId = (string) ($this->packageRow)($package['package_id'])->invoice_id;
    app(Invoicing::class)->closeInvoice($invoiceId, $this->academy, (string) $this->owner->id, 'ACADEMY_OWNER');

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'CANCELLED_BY_TEACHER'])
        ->assertStatus(422);

    // And the ledger is untouched — the rejection rolled the whole attendance change back.
    $this->asAcademy($this->academy);
    expect(DB::table('lesson_package_credits')->where('session_id', $session)->count())->toBe(1);
});

// ─── The no-package case ─────────────────────────────────────────────────────

it('bills a package student by the hour and alerts the owner when no package is open', function () {
    $session = ($this->lesson)(90);
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);

    // Revenue is never silently dropped: the lesson falls through to the ordinary invoice, priced
    // at the subscription's hourly rate × 1.5h rather than as a flat session fee.
    $line = DB::table('invoice_line_items')->where('session_id', $session)->first();
    expect($line)->not->toBeNull()
        ->and((int) $line->amount_minor)->toBe(30000);

    expect(DB::table('notifications')->where('type', 'NO_ACTIVE_PACKAGE')->count())->toBe(1);
});

it('bills lessons after a package ran out on the student\'s own invoice, at that package\'s rate', function () {
    // 1 hour for 300 EGP — 300/hour, NOT the 200/hour the subscription has said since day one.
    $package = ($this->openPackage)(1, 30000);
    $last = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    $after = ($this->lesson)(90, '2026-06-03 10:00:00+00');
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/sessions/{$last}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson("/api/sessions/{$after}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    expect(($this->packageRow)($package['package_id'])->status)->toBe('COMPLETED');

    $line = DB::table('invoice_line_items')->where('session_id', $after)->first();
    $invoice = DB::table('invoices')->where('id', $line->invoice_id)->first();

    // 1.5h at the package's 300/hour — the deal the student is actually on.
    expect((int) $line->amount_minor)->toBe(45000)
        // On the student's own monthly bill: not folded into the guardian's shared one…
        ->and($invoice->kind)->toBe('AUTO')
        ->and($invoice->guardian_id)->toBeNull()
        ->and((string) $invoice->student_id)->toBe($this->student)
        // …and not onto the package's own MANUAL bill for the same month, which already went out.
        ->and((string) $invoice->id)->not->toBe($package['invoice_id'])
        ->and((int) DB::table('invoices')->where('id', $package['invoice_id'])->value('total_minor'))->toBe(30000);
});

it('alerts the owner every time a package runs out with nothing open, not only the first', function () {
    Sanctum::actingAs($this->owner);
    $mark = function (string $at): void {
        $session = ($this->lesson)(60, $at);
        Sanctum::actingAs($this->owner);
        $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    };

    $first = ($this->openPackage)(1, 20000);
    $mark('2026-06-02 10:00:00+00'); // empties the first block
    $mark('2026-06-03 10:00:00+00'); // taught with nothing open

    $second = ($this->openPackage)(1, 20000);
    $mark('2026-06-09 10:00:00+00');
    $mark('2026-06-10 10:00:00+00');

    $this->asAcademy($this->academy);
    $alerts = DB::table('notifications')->where('type', 'NO_ACTIVE_PACKAGE')->orderBy('created_at')->get();

    // One per block that ran out — the second used to be swallowed by a per-student dedupe.
    expect($alerts)->toHaveCount(2)
        ->and($alerts->pluck('subject_id')->map(fn ($id) => (string) $id)->sort()->values()->all())
        ->toBe(collect([$first['package_id'], $second['package_id']])->sort()->values()->all());
});

it('shows what was taught after a package ran out, and counts it until the next one opens', function () {
    $package = ($this->openPackage)(1, 20000);
    $last = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    $after = ($this->lesson)(90, '2026-06-03 10:00:00+00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$last}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson("/api/sessions/{$after}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $row = collect($this->getJson('/api/packages')->assertOk()->json('packages'))
        ->firstWhere('id', $package['package_id']);

    expect($row['awaiting_next_package'])->toBeTrue()
        ->and($row['gap']['lessons'])->toBe(1)
        ->and($row['gap']['minutes'])->toBe(90)
        ->and($row['gap']['amounts'])->toBe([['currency' => 'EGP', 'amount_minor' => 30000]]);

    $this->getJson('/api/packages/summary')
        ->assertOk()
        ->assertJsonPath('outOfHours', 1)
        // Paid or not, the student keeps showing up until somebody decides what comes next.
        ->assertJsonPath('total', 2);

    // Opening the next block is that decision: the finished one stops asking for it.
    $this->asAcademy($this->academy);
    app(LessonPackages::class)->open([
        'student_id' => $this->student,
        'label' => 'Next',
        'minutes_total' => 600,
        'price_minor' => 200000,
        'currency' => 'EGP',
        'starts_on' => '2026-06-11',
    ], (string) $this->owner->id, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);
    $row = collect($this->getJson('/api/packages')->assertOk()->json('packages'))
        ->firstWhere('id', $package['package_id']);

    expect($row['awaiting_next_package'])->toBeFalse()
        ->and($row['gap'])->toBeNull();
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('outOfHours', 0);
});

it('quotes a package student\'s next block at their last block\'s rate', function () {
    ($this->openPackage)(1, 30000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $student = collect($this->getJson('/api/packages/students')->assertOk()->json('students'))
        ->firstWhere('id', $this->student);

    expect($student['default_hourly_rate_minor'])->toBe(30000);
});

it('moves a student whose package already ran out back to monthly billing', function () {
    $package = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->postJson("/api/packages/{$package['package_id']}/close", ['return_to_monthly' => true])
        ->assertOk()
        ->assertJsonPath('returned_to_monthly', true);

    $this->asAcademy($this->academy);
    expect(DB::table('subscriptions')->where('student_id', $this->student)->value('price_basis'))->toBe('PER_HOUR')
        // Closing a block that had already closed itself leaves its record exactly as it was.
        ->and(($this->packageRow)($package['package_id'])->closed_reason)->toBe('EXHAUSTED');

    Sanctum::actingAs($this->owner);
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('outOfHours', 0);
});

it('imports already billed lessons from the package start date when the package opens', function () {
    $session = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    $oldInvoiceId = (string) DB::table('invoice_line_items')->where('session_id', $session)->value('invoice_id');

    $package = ($this->openPackage)(4, 80000);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect($package['imported_lessons'])->toBe(1)
        ->and($package['skipped_locked_lessons'])->toBe(0)
        ->and((int) $row->minutes_consumed)->toBe(60)
        ->and(DB::table('lesson_package_credits')->where('session_id', $session)->count())->toBe(1)
        ->and(DB::table('invoice_line_items')->where('session_id', $session)->count())->toBe(0)
        ->and((int) DB::table('invoices')->where('id', $oldInvoiceId)->value('total_minor'))->toBe(0);
});

it('imports a lesson completed today when the database uses the academy Cairo timezone', function () {
    DB::statement("set time zone 'Africa/Cairo'");

    try {
        Carbon::setTestNow(Carbon::parse('2026-09-08T01:20:00+00:00'));
        $session = ($this->lesson)(40, '2026-09-08 00:19:00+00');
        Sanctum::actingAs($this->owner);
        $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

        $this->asAcademy($this->academy);
        $package = app(LessonPackages::class)->open([
            'student_id' => $this->student,
            'label' => '16 lessons',
            'minutes_total' => 960,
            'price_minor' => 30000,
            'currency' => 'AED',
            'bill_timing' => 'ON_COMPLETION',
            'starts_on' => '2026-09-08',
        ], (string) $this->owner->id, 'ACADEMY_OWNER');

        expect($package['imported_lessons'])->toBe(1)
            ->and((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(40)
            ->and(DB::table('lesson_package_credits')->where('session_id', $session)->count())->toBe(1);
    } finally {
        DB::statement("set time zone 'UTC'");
    }
});

it('never moves a historical lesson off a paid invoice', function () {
    $session = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    $oldInvoiceId = (string) DB::table('invoice_line_items')->where('session_id', $session)->value('invoice_id');
    app(Invoicing::class)->closeInvoice($oldInvoiceId, $this->academy, (string) $this->owner->id, 'ACADEMY_OWNER');
    DB::table('invoices')->where('id', $oldInvoiceId)->update(['status' => 'PAID', 'amount_paid_minor' => 20000, 'paid_at' => now()]);

    $package = ($this->openPackage)(4, 80000);

    $this->asAcademy($this->academy);
    expect($package['imported_lessons'])->toBe(0)
        ->and($package['skipped_locked_lessons'])->toBe(1)
        ->and((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(0)
        ->and(DB::table('invoice_line_items')->where('session_id', $session)->count())->toBe(1)
        ->and(DB::table('lesson_package_credits')->where('session_id', $session)->count())->toBe(0);
});

it('moves a lesson off last month\'s closed bill when nobody has paid it', function () {
    // فتحية (Alrayan, 2026-10-31): a package from 18 Sep entered after September's bill had
    // closed left September's lessons behind on it.
    $session = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    ($this->attend)($session);

    $this->asAcademy($this->academy);
    $oldInvoiceId = (string) DB::table('invoice_line_items')->where('session_id', $session)->value('invoice_id');
    app(Invoicing::class)->closeInvoice($oldInvoiceId, $this->academy, (string) $this->owner->id, 'ACADEMY_OWNER');

    $package = ($this->openPackage)(4, 80000);

    $this->asAcademy($this->academy);
    expect($package['imported_lessons'])->toBe(1)
        ->and($package['skipped_locked_lessons'])->toBe(0)
        ->and((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(60)
        ->and(DB::table('invoice_line_items')->where('session_id', $session)->count())->toBe(0)
        // The bill held only that lesson: voided, and no empty bill takes its place.
        ->and(DB::table('invoices')->where('id', $oldInvoiceId)->value('status'))->toBe('VOID')
        ->and(DB::table('invoices')->where('guardian_id', $this->guardian)->where('status', '<>', 'VOID')
            ->where('id', '<>', $package['invoice_id'])->count())->toBe(0);
});

it('reissues a closed family bill without the lesson that moved onto the package', function () {
    $sibling = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Monthly Maya']);
    $this->asAcademy($this->academy);
    DB::table('subscriptions')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $sibling,
        'plan_label' => 'Hourly', 'price_minor' => 15000, 'currency' => 'EGP', 'price_basis' => 'PER_HOUR',
        'sessions_per_month' => null, 'status' => 'ACTIVE', 'start_date' => '2026-01-01',
    ]);
    $siblingLesson = $this->createSession($this->academy, $sibling, $this->teacher, [
        'scheduled_at_utc' => '2026-06-03 10:00:00+00', 'duration_minutes' => 60, 'status' => 'SCHEDULED',
    ]);
    // She was on monthly billing then, so her lesson sits on the family's bill with her sister's.
    DB::table('subscriptions')->where('student_id', $this->student)->update(['price_basis' => 'PER_HOUR']);
    $session = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    ($this->attend)($session);
    ($this->attend)($siblingLesson);

    $this->asAcademy($this->academy);
    $oldInvoiceId = (string) DB::table('invoice_line_items')->where('session_id', $session)->value('invoice_id');
    expect((string) DB::table('invoice_line_items')->where('session_id', $siblingLesson)->value('invoice_id'))->toBe($oldInvoiceId);
    app(Invoicing::class)->closeInvoice($oldInvoiceId, $this->academy, (string) $this->owner->id, 'ACADEMY_OWNER');

    $package = ($this->openPackage)(4, 80000);

    $this->asAcademy($this->academy);
    $siblingLine = DB::table('invoice_line_items')->where('session_id', $siblingLesson)->first();
    $reissued = DB::table('invoices')->where('id', $siblingLine->invoice_id)->first();
    expect($package['imported_lessons'])->toBe(1)
        ->and(DB::table('invoices')->where('id', $oldInvoiceId)->value('status'))->toBe('VOID')
        // The sister's lesson is still owed, on a closed bill for the same family and month.
        ->and($reissued->id)->not->toBe($oldInvoiceId)
        ->and($reissued->status)->toBe('CLOSED')
        ->and($reissued->guardian_id)->toBe($this->guardian)
        ->and((int) $reissued->period_month)->toBe(6)
        ->and((int) $reissued->total_minor)->toBe(15000)
        ->and(DB::table('invoice_line_items')->where('invoice_id', $reissued->id)->count())->toBe(1);
});

it('puts a lesson from a closed unpaid bill onto the package by hand, but not one from a paid bill', function () {
    // Both before the package's start, so only the hand-attach can move them.
    $may = ($this->lesson)(60, '2026-05-20 10:00:00+00');
    $april = ($this->lesson)(60, '2026-04-20 10:00:00+00');
    ($this->attend)($may);
    ($this->attend)($april);

    $this->asAcademy($this->academy);
    $mayBill = (string) DB::table('invoice_line_items')->where('session_id', $may)->value('invoice_id');
    $aprilBill = (string) DB::table('invoice_line_items')->where('session_id', $april)->value('invoice_id');
    foreach ([$mayBill, $aprilBill] as $bill) {
        app(Invoicing::class)->closeInvoice($bill, $this->academy, (string) $this->owner->id, 'ACADEMY_OWNER');
    }
    DB::table('invoices')->where('id', $aprilBill)->update(['status' => 'PAID', 'amount_paid_minor' => 20000, 'paid_at' => now()]);

    $package = ($this->openPackage)(4, 80000);
    Sanctum::actingAs($this->owner);

    $locked = collect($this->getJson("/api/packages/{$package['package_id']}/available-lessons")->assertOk()->json('lessons'))
        ->pluck('locked', 'id');
    expect($locked[$may])->toBeFalse()->and($locked[$april])->toBeTrue();

    $this->postJson("/api/packages/{$package['package_id']}/lessons", ['session_id' => $may])->assertOk();
    $this->postJson("/api/packages/{$package['package_id']}/lessons", ['session_id' => $april])
        ->assertStatus(422)->assertJsonValidationErrors('session_id');

    $this->asAcademy($this->academy);
    expect((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(60)
        ->and(DB::table('invoices')->where('id', $mayBill)->value('status'))->toBe('VOID')
        ->and(DB::table('invoices')->where('id', $aprilBill)->value('status'))->toBe('PAID');
});

it('carries the backlog on into the renewal when a backdated block fills up on it', function () {
    // انفال (Alrayan, 2026-11-01): block 1 filled on its 8th old lesson, renewed itself, and the
    // later lessons stayed on the monthly bill while the renewal sat empty.
    $lessons = [];
    foreach (['2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'] as $day) {
        $lessons[] = $id = ($this->lesson)(45, "{$day} 10:00:00+00");
        ($this->attend)($id);
    }

    // Two hours: the third lesson overdraws block 1 by 15 minutes, which the renewal absorbs.
    $first = ($this->openPackage)(2, 40000, autoRenew: true);

    $this->asAcademy($this->academy);
    $renewal = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect($first['imported_lessons'])->toBe(4)
        ->and(($this->packageRow)($first['package_id'])->status)->toBe('COMPLETED')
        ->and($renewal->id)->not->toBe($first['package_id'])
        ->and((int) $renewal->minutes_consumed)->toBe(60)
        // It starts at the first lesson it took, not the day it was opened.
        ->and((string) $renewal->starts_on)->toBe('2026-06-05')
        ->and(DB::table('invoice_line_items')->whereIn('session_id', $lessons)->count())->toBe(0)
        ->and(DB::table('lesson_package_credits')->where('package_id', $renewal->id)->value('session_id'))->toBe($lessons[3]);
});

it('ends the trial when a package is opened, so the lessons burn the package', function () {
    // ميرنا (Alrayan, 2026-11-01): left on TRIAL with a package; 18 lessons, nothing charged.
    $this->asAcademy($this->academy);
    DB::table('students')->where('id', $this->student)->update(['status' => 'TRIAL']);

    $package = ($this->openPackage)(4, 80000);
    $session = ($this->lesson)(60);
    ($this->attend)($session);

    $this->asAcademy($this->academy);
    expect(DB::table('students')->where('id', $this->student)->value('status'))->toBe('REGULAR')
        ->and((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(60);
});

it('can sync an existing package after its start date is corrected', function () {
    $session = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    $package = app(LessonPackages::class)->open([
        'student_id' => $this->student,
        'label' => '4 hours',
        'minutes_total' => 240,
        'price_minor' => 80000,
        'currency' => 'EGP',
        'bill_timing' => 'ON_START',
        'starts_on' => '2026-06-05',
    ], (string) $this->owner->id, 'ACADEMY_OWNER');
    expect($package['imported_lessons'])->toBe(0);

    DB::table('lesson_packages')->where('id', $package['package_id'])->update(['starts_on' => '2026-06-01']);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$package['package_id']}/sync-lessons")
        ->assertOk()
        ->assertJson(['imported' => 1, 'skipped_locked' => 0]);

    $this->asAcademy($this->academy);
    expect((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(60);
});

it('refuses an advance invoice for a package student', function () {
    Sanctum::actingAs($this->owner);

    $this->getJson('/api/invoices/advance-quote?student_id='.$this->student.'&start_date=2026-06-01')
        ->assertStatus(422);
});

// ─── Early close and carry-over ──────────────────────────────────────────────

it('bills an ON_COMPLETION package pro-rata when it is closed early', function () {
    $package = ($this->openPackage)(4, 80000, 'ON_COMPLETION');   // 20 000 per hour
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->postJson("/api/packages/{$package['package_id']}/close", ['reason' => 'Student left'])
        ->assertOk();

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);

    expect($row->status)->toBe('COMPLETED')
        // One hour used out of four → 20 000, not the full 80 000.
        ->and((int) DB::table('invoices')->where('id', $row->invoice_id)->value('total_minor'))->toBe(20000);
});

it('carries leftover minutes forward only when explicitly asked', function () {
    $first = ($this->openPackage)(4, 80000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson("/api/packages/{$first['package_id']}/close", ['reason' => 'Switched plan'])->assertOk();

    $second = ($this->openPackage)(4, 80000, 'ON_START', carryOver: true);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($second['package_id']);

    // 3 unused hours travel; the new block is worth 7 hours of lessons.
    expect((int) $row->carried_over_minutes)->toBe(180)
        ->and((int) $row->minutes_total)->toBe(240)
        ->and((int) $row->sequence_no)->toBe(2);
});

it('never lets a student run two packages at once', function () {
    ($this->openPackage)(4, 80000);

    expect(fn () => ($this->openPackage)(4, 80000))
        ->toThrow(ValidationException::class);
});

// ─── Attention queue / badge ─────────────────────────────────────────────────

it('counts an unpaid finished package in the attention summary', function () {
    $package = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->getJson('/api/packages/summary')
        ->assertOk()
        ->assertJsonPath('unpaid', 1)
        ->assertJsonPath('active', 0)
        ->assertJsonPath('completed', 1)
        ->assertJsonPath('financials.0.currency', 'EGP')
        ->assertJsonPath('financials.0.completed_value_minor', 20000)
        ->assertJsonPath('financials.0.outstanding_minor', 20000);
});

it('records a package payment with its transaction reference and private proof', function () {
    Storage::fake('local');
    $package = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->post("/api/invoices/{$package['invoice_id']}/mark-paid", [
        'payment_method' => 'BANK_TRANSFER',
        'payment_reason' => 'Paid by the parent',
        'payment_reference' => 'BANK-77881',
        'payment_proof' => UploadedFile::fake()->image('receipt.jpg'),
    ])->assertOk()
        ->assertJsonPath('status', 'PAID')
        ->assertJsonPath('payment_reference', 'BANK-77881');

    $this->asAcademy($this->academy);
    $invoice = DB::table('invoices')->where('id', $package['invoice_id'])->first();
    expect($invoice->payment_reference)->toBe('BANK-77881')
        ->and($invoice->payment_proof_path)->not->toBeNull();
    Storage::disk('local')->assertExists((string) $invoice->payment_proof_path);

    Sanctum::actingAs($this->owner);
    $this->get("/api/invoices/{$package['invoice_id']}/payment-proof")->assertOk();
});

it('flags the owner when a new package opens with an earlier one unpaid', function () {
    $first = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    // Lessons are never blocked by the accounts — the second package opens fine, loudly.
    ($this->openPackage)(4, 80000);

    $this->asAcademy($this->academy);
    expect(DB::table('notifications')->where('type', 'PACKAGE_UNPAID')->count())->toBe(1);
});

it('drops the earlier-package alert from the page and the bell once that bill is paid', function () {
    // The alert was a snapshot: written when the new block opened and never looked at again, so a
    // bill paid two days later stayed under "needs your decision" (Alrayan, 12-10).
    $first = ($this->openPackage)(1, 20000);
    ($this->attend)(($this->lesson)(60));
    ($this->openPackage)(4, 80000);

    Sanctum::actingAs($this->owner);
    $alert = collect($this->getJson('/api/notifications')->assertOk()->json('notifications'))->firstWhere('type', 'PACKAGE_UNPAID');
    expect($alert)->not->toBeNull()
        ->and($alert['data']['outstanding_minor'])->toBe(20000)
        ->and($this->getJson('/api/notifications/summary')->json('packages'))->toBeGreaterThanOrEqual(1);
    $before = $this->getJson('/api/notifications/summary')->json('packages');

    $this->post("/api/invoices/{$first['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

    $types = collect($this->getJson('/api/notifications')->assertOk()->json('notifications'))->pluck('type');
    expect($types)->not->toContain('PACKAGE_UNPAID')
        ->and($this->getJson('/api/notifications/summary')->json('packages'))->toBe($before - 1);

    // The row itself is kept: the alert is read against the bill, so an undone payment brings it back.
    $this->asAcademy($this->academy);
    expect(DB::table('notifications')->where('type', 'PACKAGE_UNPAID')->count())->toBe(1);
});

it('drops the earlier-package alert when that bill is cancelled', function () {
    $first = ($this->openPackage)(1, 20000);
    ($this->attend)(($this->lesson)(60));
    ($this->openPackage)(4, 80000);

    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $first['invoice_id'])->update(['status' => 'VOID']);

    Sanctum::actingAs($this->owner);
    expect(collect($this->getJson('/api/notifications')->assertOk()->json('notifications'))->pluck('type'))->not->toContain('PACKAGE_UNPAID');
});

it('bills a package in the currency it was sold in, not the student\'s default', function () {
    // The student's subscription is EGP; this block was agreed in USD. Every figure the package
    // owns — its invoice, its snapshotted hourly rate, and any later overdraft — follows the
    // package, because nothing in invoicing ever converts (§3.6).
    $this->asAcademy($this->academy);
    $package = app(LessonPackages::class)->open([
        'student_id' => $this->student,
        'label' => '10 hours (USD)',
        'minutes_total' => 600,
        'price_minor' => 50000,
        'currency' => 'usd',
        'bill_timing' => 'ON_START',
        'starts_on' => '2026-06-01',
    ], (string) $this->owner->id, 'ACADEMY_OWNER');

    $this->asAcademy($this->academy);
    $row = DB::table('lesson_packages')->where('id', $package['package_id'])->first();
    $invoice = DB::table('invoices')->where('id', $package['invoice_id'])->first();

    expect($row->currency)->toBe('USD')
        ->and((int) $row->hourly_rate_minor)->toBe(5000)
        ->and($invoice->currency)->toBe('USD')
        ->and((int) $invoice->total_minor)->toBe(50000);

    // The lesson's credit is stamped in the package's currency too.
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('lesson_package_credits')->where('session_id', $session)->value('currency'))
        ->toBe('USD');
});

// ─── Editing a package (a correction, never a re-write of history) ────────────

it('corrects an open package and moves its still-open bill with it', function () {
    $package = ($this->openPackage)(10, 200000);
    Sanctum::actingAs($this->owner);

    $this->patchJson("/api/packages/{$package['package_id']}", [
        'label' => '8 hours (corrected)',
        'hours' => 8,
        'price_minor' => 160000,
    ])->assertOk();

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);

    expect($row->label)->toBe('8 hours (corrected)')
        ->and((int) $row->minutes_total)->toBe(480)
        ->and((int) $row->price_minor)->toBe(160000)
        // The rate is derived, never typed: 160000 / 8h.
        ->and((int) $row->hourly_rate_minor)->toBe(20000);

    // The bill it already raised follows, line and total together.
    $invoice = DB::table('invoices')->where('id', $package['invoice_id'])->first();
    expect((int) $invoice->total_minor)->toBe(160000)
        ->and((int) $invoice->subtotal_minor)->toBe(160000);

    $line = DB::table('invoice_line_items')->where('invoice_id', $package['invoice_id'])->first();
    expect((int) $line->amount_minor)->toBe(160000)
        ->and($line->description)->toContain('8 hours (corrected)');
});

it('refuses to shrink a package below the hours already taught', function () {
    $package = ($this->openPackage)(4, 80000);
    $session = ($this->lesson)(120);
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    // 2h are gone; a 1h package would have taught more than it sold.
    $this->patchJson("/api/packages/{$package['package_id']}", ['hours' => 1])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['hours']);

    $this->asAcademy($this->academy);
    expect((int) ($this->packageRow)($package['package_id'])->minutes_total)->toBe(240)
        ->and(($this->packageRow)($package['package_id'])->status)->toBe('ACTIVE');
});

it('finishes a block corrected down to exactly what was taught, and renews it on the corrected terms', function () {
    // Alrayan, ولاء عمر (2026-11-24): 9 lessons typed for an 8-lesson block, 8 taught, the bill
    // paid. Here: 3h typed for a 2h block, 2h taught, paid. Same price — only the size was wrong.
    $package = ($this->openPackage)(3, 60000, autoRenew: true);
    foreach (['2026-06-02 10:00:00+00', '2026-06-03 10:00:00+00'] as $at) {
        ($this->attend)(($this->lesson)(60, $at));
    }
    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $package['invoice_id'])->update(['status' => 'PAID', 'amount_paid_minor' => 60000]);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $response = $this->patchJson("/api/packages/{$package['package_id']}", ['hours' => 2])
        ->assertOk()
        ->assertJson(['finished' => true]);

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect((int) $row->minutes_total)->toBe(120)
        ->and($row->status)->toBe('COMPLETED')
        ->and($row->closed_reason)->toBe('EXHAUSTED');

    // The paid bill keeps its money; only its words follow the corrected block.
    $invoice = DB::table('invoices')->where('id', $package['invoice_id'])->first();
    $line = DB::table('invoice_line_items')->where('invoice_id', $package['invoice_id'])->first();
    expect($invoice->status)->toBe('PAID')
        ->and((int) $invoice->total_minor)->toBe(60000)
        ->and((int) $line->amount_minor)->toBe(60000)
        ->and($line->description)->toBe(app(LessonPackages::class)->packageLineDescription('3 hours', 120, 0));

    // The renewal opened as the last lesson would have opened it: 2h at the same price.
    $renewedId = $response->json('renewed_package_id');
    expect($renewedId)->not->toBeNull();
    $renewed = ($this->packageRow)((string) $renewedId);
    expect($renewed->status)->toBe('ACTIVE')
        ->and((int) $renewed->sequence_no)->toBe(2)
        ->and((int) $renewed->minutes_total)->toBe(120)
        ->and((int) $renewed->price_minor)->toBe(60000);
});

it('corrects the size of a block whose bill is paid when the price does not move', function () {
    $package = ($this->openPackage)(10, 200000);
    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $package['invoice_id'])->update(['status' => 'PAID', 'amount_paid_minor' => 200000]);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/packages/{$package['package_id']}", ['hours' => 8, 'price_minor' => 200000])->assertOk();

    $this->asAcademy($this->academy);
    $row = ($this->packageRow)($package['package_id']);
    expect((int) $row->minutes_total)->toBe(480)
        ->and($row->status)->toBe('ACTIVE')
        ->and((int) DB::table('invoices')->where('id', $package['invoice_id'])->value('total_minor'))->toBe(200000);
});

it('refuses to re-price a package whose bill has been paid', function () {
    $package = ($this->openPackage)(10, 200000);

    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $package['invoice_id'])->update([
        'status' => 'PAID',
        'amount_paid_minor' => 200000,
    ]);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/packages/{$package['package_id']}", ['price_minor' => 100000])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['price_minor']);

    $this->asAcademy($this->academy);
    expect((int) ($this->packageRow)($package['package_id'])->price_minor)->toBe(200000);
});

it('refuses to edit a package that is no longer open', function () {
    $package = ($this->openPackage)(4, 80000);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$package['package_id']}/close")->assertOk();

    $this->patchJson("/api/packages/{$package['package_id']}", ['label' => 'too late'])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['package_id']);
});

/*
|--------------------------------------------------------------------------
| One place — selling a block IS the billing-mode switch
|--------------------------------------------------------------------------
|
| Package billing used to need two screens: flip the student's subscription basis on their
| profile, THEN open a package on /packages, because the picker there listed nobody who had not
| already been flipped. The prerequisite step was invisible from the screen that needed it, so
| these tests pin the correction — opening a package performs the switch, closing one is the way
| back, and a package can never sit on a student whom Invoicing still bills monthly.
*/

it('moves a monthly student onto package billing when their first package is opened', function () {
    $monthly = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Monthly Maya']);

    $this->asAcademy($this->academy);
    DB::table('subscriptions')->insert([
        'id' => (string) Str::uuid(),
        'academy_id' => $this->academy,
        'student_id' => $monthly,
        'plan_label' => '8 hrs/month',
        'price_minor' => 15000,
        'currency' => 'EGP',
        'price_basis' => 'PER_HOUR',
        'sessions_per_month' => 8,
        'status' => 'ACTIVE',
        'start_date' => '2026-01-01',
    ]);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/packages', [
        'student_id' => $monthly,
        'label' => '20 hours',
        'hours' => 20,
        'price_minor' => 400000,
        'currency' => 'EGP',
    ])->assertCreated()->assertJson(['switched_to_package_billing' => true]);

    $this->asAcademy($this->academy);
    $sub = DB::table('subscriptions')->where('student_id', $monthly)->where('status', 'ACTIVE')->first();

    expect($sub->price_basis)->toBe('PER_PACKAGE')
        // The default rate follows the deal just agreed: 400 000 / 20h = 200 EGP an hour.
        ->and((int) $sub->price_minor)->toBe(20000)
        // A monthly quota means nothing once the boundary is "N hours bought".
        ->and($sub->sessions_per_month)->toBeNull();
});

it('creates a subscription for a student who has none when a package is opened', function () {
    $fresh = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Brand New Basma']);

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/packages', [
        'student_id' => $fresh,
        'label' => '10 hours',
        'hours' => 10,
        'price_minor' => 250000,
        'currency' => 'USD',
        'starts_on' => '2026-06-05',
    ])->assertCreated()->assertJson(['switched_to_package_billing' => true]);

    $this->asAcademy($this->academy);
    $sub = DB::table('subscriptions')->where('student_id', $fresh)->where('status', 'ACTIVE')->first();

    expect($sub)->not->toBeNull()
        ->and($sub->price_basis)->toBe('PER_PACKAGE')
        ->and((int) $sub->price_minor)->toBe(25000)
        // Sold in USD, so the subscription it creates is agreed in USD too — nothing converts.
        ->and($sub->currency)->toBe('USD')
        ->and($sub->start_date)->toContain('2026-06-05');
});

it('leaves an existing package student alone rather than re-pricing them from a new block', function () {
    // Their subscription already reads PER_PACKAGE at 200 EGP/hour. This block is discounted to
    // 150; the running package snapshots its own rate, so quietly rewriting the agreed default
    // from a one-off discount would be a silent re-price nobody asked for.
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/packages', [
        'student_id' => $this->student,
        'label' => '10 discounted hours',
        'hours' => 10,
        'price_minor' => 150000,
        'currency' => 'EGP',
    ])->assertCreated()->assertJson(['switched_to_package_billing' => false]);

    $this->asAcademy($this->academy);
    $sub = DB::table('subscriptions')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();

    expect((int) $sub->price_minor)->toBe(20000);
});

it('returns the student to monthly billing when the package is closed with that asked for', function () {
    $package = ($this->openPackage)(10, 200000);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$package['package_id']}/close", [
        'reason' => 'finished the term',
        'return_to_monthly' => true,
    ])->assertOk()->assertJson(['returned_to_monthly' => true]);

    $this->asAcademy($this->academy);
    $sub = DB::table('subscriptions')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();

    expect($sub->price_basis)->toBe('PER_HOUR')
        // The last rate anyone agreed with this family stays their rate — closing a block is not
        // an occasion to invent a new price.
        ->and((int) $sub->price_minor)->toBe(20000);
});

it('keeps a student on package billing when the close does not ask for the way back', function () {
    $package = ($this->openPackage)(10, 200000);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$package['package_id']}/close")
        ->assertOk()
        ->assertJson(['returned_to_monthly' => false]);

    $this->asAcademy($this->academy);
    expect(DB::table('subscriptions')->where('student_id', $this->student)->where('status', 'ACTIVE')->value('price_basis'))
        ->toBe('PER_PACKAGE');
});

it('refuses to return a student to monthly billing while a package is still open', function () {
    ($this->openPackage)(10, 200000);

    $this->asAcademy($this->academy);
    expect(fn () => app(LessonPackages::class)->returnToMonthly($this->student, $this->academy, null, 'ACADEMY_OWNER'))
        ->toThrow(ValidationException::class);
});

it('lists every active student for the picker, with the mode each one is on today', function () {
    $monthly = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Monthly Maya']);

    $this->asAcademy($this->academy);
    DB::table('subscriptions')->insert([
        'id' => (string) Str::uuid(),
        'academy_id' => $this->academy,
        'student_id' => $monthly,
        'plan_label' => '8 hrs/month',
        'price_minor' => 15000,
        'currency' => 'EGP',
        'price_basis' => 'PER_HOUR',
        'sessions_per_month' => 8,
        'status' => 'ACTIVE',
        'start_date' => '2026-01-01',
    ]);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $students = collect($this->getJson('/api/packages/students')->assertOk()->json('students'))
        ->keyBy('id');

    // The monthly student is LISTED, not filtered out: opening a package is what moves them.
    expect($students)->toHaveKey($monthly)
        ->and($students[$monthly]['on_package_billing'])->toBeFalse()
        ->and($students[$monthly]['price_basis'])->toBe('PER_HOUR')
        ->and($students[$this->student]['on_package_billing'])->toBeTrue();
});

/*
|--------------------------------------------------------------------------
| Creating a student straight onto a package
|--------------------------------------------------------------------------
|
| The create form asks "monthly or package?" and does the whole setup in the one save, so a new
| package student is on /packages the moment they exist — no create, then /packages, then find
| them again.
*/

it('creates a student with their first package in one save', function () {
    Sanctum::actingAs($this->owner);

    $res = $this->postJson('/api/students', [
        'full_name' => 'Package Pia',
        'guardian_id' => $this->guardian,
        'status' => 'REGULAR',
        'package' => [
            'label' => '20 hours — June 2026',
            'hours' => 20,
            'price_minor' => 400000,
            'currency' => 'EGP',
            'bill_timing' => 'ON_START',
            'starts_on' => '2026-06-11',
        ],
    ])->assertCreated();

    $studentId = $res->json('studentId');
    expect($res->json('packageId'))->not->toBeNull()
        // ON_START: the bill goes out the moment the package opens, same as from /packages.
        ->and($res->json('packageInvoiceId'))->not->toBeNull();

    $this->asAcademy($this->academy);
    $sub = DB::table('subscriptions')->where('student_id', $studentId)->where('status', 'ACTIVE')->first();
    $package = DB::table('lesson_packages')->where('student_id', $studentId)->first();

    expect($sub->price_basis)->toBe('PER_PACKAGE')
        ->and((int) $sub->price_minor)->toBe(20000)
        ->and($package->status)->toBe('ACTIVE')
        ->and((int) $package->minutes_total)->toBe(1200)
        ->and(DB::table('students')->where('id', $studentId)->value('status'))->toBe('REGULAR');

    // And it is on the packages screen without anyone going there to open it.
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    $listed = collect($this->getJson('/api/packages')->assertOk()->json('packages'))->pluck('student_id');
    expect($listed)->toContain($studentId);
});

it('refuses monthly and package terms together, and creates nobody', function () {
    Sanctum::actingAs($this->owner);

    $this->postJson('/api/students', [
        'full_name' => 'Double Dana',
        'guardian_id' => $this->guardian,
        'status' => 'REGULAR',
        'subscription' => [
            'plan_label' => 'Hourly',
            'price_minor' => 15000,
            'price_basis' => 'PER_HOUR',
            'start_date' => '2026-06-11',
        ],
        'package' => ['label' => '10 hours', 'hours' => 10, 'price_minor' => 200000],
    ])->assertStatus(422)->assertJsonValidationErrors(['package']);

    $this->asAcademy($this->academy);
    expect(DB::table('students')->where('full_name', 'Double Dana')->exists())->toBeFalse();
});

it('keeps a role that may not manage packages from opening one at creation', function () {
    // A teacher can hold neither right, which is the plainest case of the gate: the inline package
    // is not a side door past package.manage.
    Sanctum::actingAs($this->teacherUser);

    $this->postJson('/api/students', [
        'full_name' => 'Sneaky Sam',
        'guardian_id' => $this->guardian,
        'package' => ['label' => '10 hours', 'hours' => 10, 'price_minor' => 200000],
    ])->assertForbidden();

    $this->asAcademy($this->academy);
    expect(DB::table('students')->where('full_name', 'Sneaky Sam')->exists())->toBeFalse();
});

it('refuses an inline package when invoicing is switched off for this client', function () {
    // Entitlements are module-driven: a client gets everything its modules own, and the per-client
    // switch on the client profile is the only way one goes missing. Switch it off that way.
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', ['invoicing']);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/students', [
        'full_name' => 'Free Plan Fady',
        'guardian_id' => $this->guardian,
        'package' => ['label' => '10 hours', 'hours' => 10, 'price_minor' => 200000],
    ])->assertStatus(402);

    $this->asAcademy($this->academy);
    expect(DB::table('students')->where('full_name', 'Free Plan Fady')->exists())->toBeFalse();
});

// ─── Open / Finished pages and payer reminders ──────────────────────────────

it('splits open and finished packages, and flags a new block opened before the last one was paid', function () {
    $first = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $second = ($this->openPackage)(4, 80000);

    Sanctum::actingAs($this->owner);
    $open = $this->getJson('/api/packages?scope=open')->assertOk()->json('packages');
    $finished = $this->getJson('/api/packages?scope=finished')->assertOk()->json('packages');

    expect(array_column($open, 'id'))->toBe([$second['package_id']])
        ->and(array_column($finished, 'id'))->toBe([$first['package_id']])
        ->and($open[0]['previous_unpaid'])->toBe([
            'packages' => 1,
            'sequence_nos' => [1],
            'amounts' => [['currency' => 'EGP', 'amount_minor' => 20000]],
        ])
        ->and($finished[0]['follow_up'])->toBeTrue()
        ->and($finished[0]['previous_unpaid'])->toBeNull();

    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('finishedAttention', 1);
    $this->getJson("/api/packages/{$second['package_id']}")
        ->assertOk()
        ->assertJsonPath('package.previous_unpaid.sequence_nos', [1]);

    // Paying the old bill clears the flag on the new block and the badge on the finished page.
    $this->postJson("/api/invoices/{$first['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

    $open = $this->getJson('/api/packages?scope=open')->assertOk()->json('packages');
    $finished = $this->getJson('/api/packages?scope=finished')->assertOk()->json('packages');
    expect($open[0]['previous_unpaid'])->toBeNull()
        ->and($finished[0]['follow_up'])->toBeFalse()
        // Still on the finished page, now as paid — with the day it was paid.
        ->and($finished[0]['invoice_status'])->toBe('PAID')
        ->and($finished[0]['paid_at'])->not->toBeNull();
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('finishedAttention', 0);
});

it('counts a finished package once on the badge, however many reasons it has', function () {
    // Ran out, never paid, AND still being taught — unpaid and out of hours at the same time.
    ($this->openPackage)(1, 20000);
    $last = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    $after = ($this->lesson)(60, '2026-06-03 10:00:00+00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$last}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson("/api/sessions/{$after}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $this->getJson('/api/packages/summary')
        ->assertOk()
        ->assertJsonPath('unpaid', 1)
        ->assertJsonPath('outOfHours', 1)
        ->assertJsonPath('finishedAttention', 1);
});

it('sends the parent a short payment reminder for an unpaid finished package and counts it', function () {
    $package = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $first = $this->postJson("/api/packages/{$package['package_id']}/remind", ['locale' => 'ar'])
        ->assertOk()
        ->assertJsonPath('kind', 'PAYMENT')
        // The package bill is addressed to the child; the reminder still reaches the parent.
        ->assertJsonPath('phone', '+201009998887')
        // Never through the gateway: a wa.me link the staff member opens and sends themselves.
        ->assertJsonPath('sent', false)
        ->assertJsonPath('transport', 'DEEPLINK')
        ->assertJsonPath('reminders_sent', 1)
        ->json();

    expect($first['deeplink'])->toStartWith('https://wa.me/201009998887?text=');

    // One fact per line, the amount in bold, the package by its number — never the stored label.
    expect($first['message'])->toContain('*تذكير بسداد باقة الحصص*')
        ->and($first['message'])->toContain('• الباقة: رقم 1 — ساعة واحدة')
        ->and($first['message'])->toContain('• المبلغ المستحق: *200 EGP*')
        ->and($first['message'])->toContain("للدفع من خلال الرابط:\nhttp")
        ->and($first['message'])->not->toContain('1 hours');

    Carbon::setTestNow('2026-06-12 09:30:00');
    $this->postJson("/api/packages/{$package['package_id']}/remind", ['locale' => 'en'])
        ->assertOk()
        ->assertJsonPath('reminders_sent', 2)
        ->assertJsonPath('message', fn (string $m) => str_contains($m, 'Amount due: *200 EGP*') && str_contains($m, "Pay here:\nhttp"));

    $row = collect($this->getJson('/api/packages?scope=finished')->json('packages'))->firstWhere('id', $package['package_id']);
    expect($row['reminders_sent'])->toBe(2)
        ->and($row['last_reminded_at'])->toBe('2026-06-12T09:30:00+00:00');

    $this->asAcademy($this->academy);
    expect(DB::table('audit_log')->where('action', 'lesson_package.reminder_sent')->count())->toBe(2);
});

it('sends a renewal reminder, without a pay link, for a paid package that ran out with nothing next', function () {
    $package = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson("/api/invoices/{$package['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

    $res = $this->postJson("/api/packages/{$package['package_id']}/remind", ['locale' => 'en'])
        ->assertOk()
        ->assertJsonPath('kind', 'RENEWAL')
        ->json();

    expect($res['message'])->toContain('to renew the package')
        ->and($res['message'])->not->toContain('http');
});

it('refuses a reminder when there is nothing to remind about, and keeps it from roles that cannot message payers', function () {
    $first = ($this->openPackage)(1, 20000);
    $session = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson("/api/invoices/{$first['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();
    ($this->openPackage)(4, 80000);

    // Paid, and the next block is open: nothing left to chase.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$first['package_id']}/remind")->assertStatus(422);

    Sanctum::actingAs($this->teacherUser);
    $this->postJson("/api/packages/{$first['package_id']}/remind")->assertForbidden();

    $this->asAcademy($this->academy);
    expect((int) DB::table('lesson_packages')->where('id', $first['package_id'])->value('reminders_sent'))->toBe(0);
});

it('marks a package paid the moment its XPay payment link is paid', function () {
    $package = ($this->openPackage)(1, 20000);
    ($this->attend)(($this->lesson)(60));

    // The webhook and the return page both settle through XpayFulfillment; the package reads its
    // paid state from its own invoice, so nobody has to press "Mark as paid".
    $this->asAcademy($this->academy);
    DB::select('select app.xpay_record_session(?, ?, ?, ?, ?, ?, ?, ?)', [
        'cs_pkg_1', $this->academy, $package['invoice_id'], 20000, 'EGP', 'open', 'unpaid', null,
    ]);
    $marked = app(XpayFulfillment::class)->settle([
        'id' => 'cs_pkg_1',
        'status' => 'complete',
        'paymentStatus' => 'paid',
        'currency' => 'EGP',
        'amountTotal' => 20000,
    ], $this->academy, $package['invoice_id'], 20000);
    expect($marked)->toBeTrue();

    Sanctum::actingAs($this->owner);
    $row = collect($this->getJson('/api/packages?scope=finished')->assertOk()->json('packages'))
        ->firstWhere('id', $package['package_id']);
    expect($row['invoice_status'])->toBe('PAID')
        ->and($row['outstanding_minor'])->toBe(0)
        ->and($row['payment_method'])->toBe('GATEWAY')
        ->and($row['paid_at'])->not->toBeNull()
        ->and($row['follow_up'])->toBeFalse();
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('finishedAttention', 0);
});

it('lists every package with money still owed on it as due, open or finished, and totals it per currency', function () {
    // #1 opens today (paid up front, not yet paid) → due while it is still OPEN.
    $first = ($this->openPackage)(1, 20000);
    Sanctum::actingAs($this->owner);
    $due = $this->getJson('/api/packages?scope=due')->assertOk()->json('packages');
    expect(array_column($due, 'id'))->toBe([$first['package_id']])
        ->and($due[0]['status'])->toBe('ACTIVE')
        ->and($due[0]['due'])->toBeTrue();
    $this->getJson('/api/packages/summary')->assertOk()
        ->assertJsonPath('due', 1)
        ->assertJsonPath('dueAmounts', [['currency' => 'EGP', 'amount_minor' => 20000]]);

    // Paid → gone from Due, still on Open.
    $this->postJson("/api/invoices/{$first['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();
    expect($this->getJson('/api/packages?scope=due')->json('packages'))->toBe([]);
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('due', 0);
    expect(collect($this->getJson('/api/packages?scope=open')->json('packages'))->firstWhere('id', $first['package_id'])['due'])->toBeFalse();

    // It runs out and #2 opens itself, unpaid → #2 is the one that is due; #1 is history.
    ($this->attend)(($this->lesson)(60));
    $this->asAcademy($this->academy);
    ($this->packageRow)($first['package_id']); // refresh context
    DB::table('lesson_packages')->where('id', $first['package_id'])->update(['auto_renew' => true]);
    $second = ($this->openPackage)(1, 20000);

    Sanctum::actingAs($this->owner);
    $due = $this->getJson('/api/packages?scope=due')->assertOk()->json('packages');
    expect(array_column($due, 'id'))->toBe([$second['package_id']]);
    $finished = $this->getJson('/api/packages?scope=finished')->assertOk()->json('packages');
    expect(array_column($finished, 'id'))->toBe([$first['package_id']])
        ->and($finished[0]['due'])->toBeFalse();
});

// ─── Whose bill, once the academy is on receipts ─────────────────────────────

it('files a new package bill under the parent once the academy is on receipts, and still reads and reminds it', function () {
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['accounting']);
    $this->clearTenantContext();

    $package = ($this->openPackage)(1, 20000);
    $this->asAcademy($this->academy);
    $invoice = DB::table('invoices')->where('id', $package['invoice_id'])->first();
    expect((string) $invoice->guardian_id)->toBe($this->guardian)
        ->and($invoice->student_id)->toBeNull()
        // The line still names the child it is for.
        ->and((string) DB::table('invoice_line_items')->where('invoice_id', $invoice->id)->value('student_id'))->toBe($this->student);

    Sanctum::actingAs($this->owner);
    $row = collect($this->getJson('/api/packages')->assertOk()->json('packages'))->firstWhere('id', $package['package_id']);
    expect($row['invoice_id'])->toBe($package['invoice_id'])->and($row['outstanding_minor'])->toBe(20000);
    $this->postJson("/api/packages/{$package['package_id']}/remind", ['locale' => 'en'])
        ->assertOk()->assertJsonPath('kind', 'PAYMENT')->assertJsonPath('phone', '+201009998887');

    // Paying it from the package card (the invoice's own payer, now the parent) settles it.
    $this->postJson("/api/invoices/{$package['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();
    $this->asAcademy($this->academy);
    expect((string) DB::table('receipts')->value('guardian_id'))->toBe($this->guardian);
    expect((int) DB::table('invoices')->where('id', $package['invoice_id'])->value('amount_paid_minor'))->toBe(20000);
});

it('shows the receipt that paid a package bill on the package row, for the Paid tab', function () {
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['accounting']);
    $this->clearTenantContext();

    $package = ($this->openPackage)(1, 20000);
    Sanctum::actingAs($this->owner);

    // Unpaid: no receipts yet.
    $row = collect($this->getJson('/api/packages')->assertOk()->json('packages'))->firstWhere('id', $package['package_id']);
    expect($row['receipts'])->toBe([]);

    $this->postJson("/api/invoices/{$package['invoice_id']}/mark-paid", [
        'payment_method' => 'CASH',
        'payment_reference' => 'DESK-42',
        'payment_reason' => 'paid at the desk',
    ])->assertOk();

    // On receipts the payment's details live on the receipt, so the row carries it.
    $row = collect($this->getJson('/api/packages')->assertOk()->json('packages'))->firstWhere('id', $package['package_id']);
    expect($row['outstanding_minor'])->toBe(0)
        ->and($row['receipts'])->toHaveCount(1)
        ->and($row['receipts'][0]['amount_minor'])->toBe(20000)
        ->and($row['receipts'][0]['method'])->toBe('CASH')
        ->and($row['receipts'][0]['reference'])->toBe('DESK-42')
        ->and($row['receipts'][0]['note'])->toBe('paid at the desk')
        ->and($row['receipts'][0]['number'])->toStartWith('R-')
        ->and($row['receipts'][0]['public_url'])->toContain('/rc/');

    // The single-package read carries them too.
    $this->getJson("/api/packages/{$package['package_id']}")->assertOk()
        ->assertJsonPath('package.receipts.0.reference', 'DESK-42');
});

it('keeps a package bill on the student where the academy bills each student, even on receipts', function () {
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['accounting']);
    DB::table('academies')->where('id', $this->academy)->update(['invoice_grouping' => 'PER_STUDENT']);
    $this->clearTenantContext();

    $package = ($this->openPackage)(1, 20000);
    $this->asAcademy($this->academy);
    $invoice = DB::table('invoices')->where('id', $package['invoice_id'])->first();
    expect((string) $invoice->student_id)->toBe($this->student)->and($invoice->guardian_id)->toBeNull();
});

it('pay first: a block that runs out waits for its bill to be paid before the next opens, and opens itself on payment', function () {
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['accounting']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/accounting/family/{$this->guardian}/renewal-policy", ['policy' => 'PAY_FIRST'])->assertOk();

    $first = ($this->openPackage)(1, 20000, autoRenew: true);
    ($this->attend)(($this->lesson)(60));

    // Ran out, unpaid: no second block — and the packages page says why.
    $this->asAcademy($this->academy);
    expect(DB::table('lesson_packages')->where('student_id', $this->student)->count())->toBe(1);
    Sanctum::actingAs($this->owner);
    $row = collect($this->getJson('/api/packages?scope=finished')->assertOk()->json('packages'))->firstWhere('id', $first['package_id']);
    expect($row['renewal_held'])->toBeTrue();

    // Opening one by hand is refused, with the reason.
    $this->postJson('/api/packages', ['student_id' => $this->student, 'label' => '1 hour', 'hours' => 1, 'price_minor' => 20000])
        ->assertStatus(422)->assertJsonValidationErrors('student_id');

    // Paid: the renewal opens by itself, on the same terms.
    $this->postJson("/api/invoices/{$first['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();
    $this->asAcademy($this->academy);
    $next = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect($next)->not->toBeNull()
        ->and((bool) $next->opened_automatically)->toBeTrue()
        ->and((int) $next->minutes_total)->toBe(60)
        ->and(DB::table('lesson_packages')->where('id', $first['package_id'])->value('renewal_held_at'))->toBeNull();
});

it('renews freely by default, on receipts too', function () {
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['accounting']);
    $this->clearTenantContext();

    ($this->openPackage)(1, 20000, autoRenew: true);
    ($this->attend)(($this->lesson)(60));

    $this->asAcademy($this->academy);
    expect(DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->count())->toBe(1);
});

// ─── A centre: one subscription per subject ──────────────────────────────────

it('a centre sells one subscription per subject: each lesson draws from its own subject\'s block', function () {
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['centre']);
    $this->clearTenantContext();

    // Maths with the existing teacher, English with another; a third teacher has no block.
    $english = $this->createTeacher($this->academy, ['full_name' => 'Mr English']);
    $other = $this->createTeacher($this->academy, ['full_name' => 'Ms Other']);
    $this->asAcademy($this->academy);
    foreach ([[$this->teacher, 'Maths'], [$english, 'English']] as [$teacher, $course]) {
        DB::table('student_teacher_assignments')->insert(['academy_id' => $this->academy, 'student_id' => $this->student, 'teacher_id' => $teacher, 'course' => $course, 'started_at' => now()]);
    }

    $open = function (string $teacherId, float $hours) {
        $this->asAcademy($this->academy);

        return app(LessonPackages::class)->open([
            'student_id' => $this->student, 'teacher_id' => $teacherId, 'label' => "{$hours} hours", 'minutes_total' => (int) round($hours * 60),
            'price_minor' => 20000, 'currency' => 'EGP', 'bill_timing' => 'ON_START', 'starts_on' => '2026-06-01', 'auto_renew' => false,
        ], (string) $this->owner->id, 'ACADEMY_OWNER');
    };
    $maths = $open($this->teacher, 2);
    $eng = $open($english, 1);

    // Two open blocks, each with its subject; a second Maths block is refused.
    expect(fn () => $open($this->teacher, 1))->toThrow(ValidationException::class);
    Sanctum::actingAs($this->owner);
    $rows = collect($this->getJson("/api/packages?student_id={$this->student}")->assertOk()->json('packages'))->keyBy('id');
    expect($rows[$maths['package_id']]['subject'])->toMatchArray(['teacher_id' => $this->teacher, 'course' => 'Maths'])
        ->and($rows[$eng['package_id']]['subject']['course'])->toBe('English');

    // A Maths lesson spends Maths hours; an English one spends English hours (and runs it out).
    ($this->attend)(($this->lesson)(60));
    ($this->attend)($this->createSession($this->academy, $this->student, $english, ['scheduled_at_utc' => '2026-06-03 10:00:00+00', 'duration_minutes' => 60, 'status' => 'SCHEDULED']));
    expect((int) ($this->packageRow)($maths['package_id'])->minutes_consumed)->toBe(60)
        ->and(($this->packageRow)($eng['package_id'])->status)->toBe('COMPLETED');

    // A lesson with a teacher who has no block (and nothing untied) bills by the hour, as before.
    $loose = $this->createSession($this->academy, $this->student, $other, ['scheduled_at_utc' => '2026-06-04 10:00:00+00', 'duration_minutes' => 60, 'status' => 'SCHEDULED']);
    ($this->attend)($loose);
    $this->asAcademy($this->academy);
    expect(DB::table('lesson_package_credits')->where('session_id', $loose)->exists())->toBeFalse()
        ->and((int) ($this->packageRow)($maths['package_id'])->minutes_consumed)->toBe(60);

    // The picker knows the student's subjects and which already hold an open block.
    $picker = collect($this->getJson('/api/packages/students')->assertOk()->json('students'))->firstWhere('id', $this->student);
    expect(collect($picker['subjects'])->pluck('course')->sort()->values()->all())->toBe(['English', 'Maths'])
        ->and($picker['open_subjects'])->toBe([$this->teacher]);
});

it('keeps one subscription per student where the academy is not a centre', function () {
    $this->asAcademy($this->academy);
    DB::table('student_teacher_assignments')->insert(['academy_id' => $this->academy, 'student_id' => $this->student, 'teacher_id' => $this->teacher, 'course' => 'Quran', 'started_at' => now()]);

    expect(fn () => app(LessonPackages::class)->open([
        'student_id' => $this->student, 'teacher_id' => $this->teacher, 'label' => '2 hours', 'minutes_total' => 120,
        'price_minor' => 20000, 'currency' => 'EGP', 'starts_on' => '2026-06-01',
    ], (string) $this->owner->id, 'ACADEMY_OWNER'))->toThrow(ValidationException::class);

    ($this->openPackage)(1, 20000);
    expect(fn () => ($this->openPackage)(1, 20000))->toThrow(ValidationException::class);
});

it('a centre adds a subscription for a subject the student is only now starting: the subject link is made with it', function () {
    $this->asAcademy($this->academy, 'SUPER_ADMIN');
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['centre']);
    $this->clearTenantContext();
    $maths = $this->createTeacher($this->academy, ['full_name' => 'Ms Rahma']);
    ($this->openPackage)(1, 20000); // the "any lesson" block, as a group-only centre has today

    Sanctum::actingAs($this->owner);
    $body = ['student_id' => $this->student, 'label' => 'Maths', 'hours' => 8, 'price_minor' => 80000, 'teacher_id' => $maths];
    // Not one of the student's subjects yet, and not asked to make it one: refused, nothing written.
    $this->postJson('/api/packages', $body)->assertStatus(422)->assertJsonValidationErrors('teacher_id');

    $res = $this->postJson('/api/packages', $body + ['new_subject' => true, 'course' => 'Maths'])->assertCreated();
    $this->asAcademy($this->academy);
    $link = DB::table('student_teacher_assignments')->where('student_id', $this->student)->where('teacher_id', $maths)->whereNull('ended_at')->first();
    expect($link)->not->toBeNull()->and($link->course)->toBe('Maths');
    $tied = DB::table('lesson_packages')->where('id', $res->json('id'))->first();
    expect((string) $tied->teacher_id)->toBe($maths)->and($tied->course)->toBe('Maths');
    expect(DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->count())->toBe(2);

    // A second Maths block is refused — and the refusal leaves no stray link behind.
    $english = $this->createTeacher($this->academy, ['full_name' => 'Mr Ali']);
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/packages', $body + ['new_subject' => true, 'course' => 'Maths'])->assertStatus(422);
    $this->asAcademy($this->academy);
    expect(DB::table('student_teacher_assignments')->where('student_id', $this->student)->whereNull('ended_at')->count())->toBe(1);
    // English as a new subject opens a third block.
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/packages', ['student_id' => $this->student, 'label' => 'English', 'hours' => 4, 'price_minor' => 40000, 'teacher_id' => $english, 'new_subject' => true, 'course' => 'English'])->assertCreated();
    $this->asAcademy($this->academy);
    expect(DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->count())->toBe(3);
});

/*
|--------------------------------------------------------------------------
| The first package was paid before the student was on file
|--------------------------------------------------------------------------
|
| The desk raises a hand-made bill under a typed name, the family pays, and only then is the
| student added. "First package already paid" finds that bill by name and opens the package ON it,
| marked paid; none found, the package raises its own bill, marked paid. Never on the Due page
| (Ahmed 2026-11-17, matching by name 2026-11-22).
*/

/** A hand-made bill under a typed name, paid in full unless told otherwise. */
function paidNameBill(string $payer = 'Pia Newcomer', int $amountMinor = 400000, bool $pay = true, string $currency = 'EGP'): string
{
    $id = test()->postJson('/api/invoices/quick', [
        'payer_name' => $payer, 'amount_minor' => $amountMinor, 'currency' => $currency, 'description' => 'First package',
    ])->assertCreated()->json('id');

    if ($pay) {
        test()->postJson("/api/invoices/{$id}/mark-paid", ['payment_method' => 'CASH'])->assertOk();
    }

    return $id;
}

it('opens the first package on the bill paid before the student was added', function () {
    Sanctum::actingAs($this->owner);
    $bill = paidNameBill();

    $listed = collect($this->getJson('/api/packages/paid-bills?name=Pia%20Newcomer')->assertOk()->json('bills'));
    expect($listed->pluck('id')->all())->toBe([$bill])
        ->and($listed[0]['payer_name'])->toBe('Pia Newcomer')
        ->and($listed[0]['total_minor'])->toBe(400000)
        ->and($listed[0]['amount_paid_minor'])->toBe(400000);

    $res = $this->postJson('/api/students', [
        'full_name' => 'Pia Newcomer',
        'guardian_id' => $this->guardian,
        'status' => 'REGULAR',
        'package' => ['label' => '20 hours', 'hours' => 20, 'price_minor' => 400000, 'currency' => 'EGP', 'paid_first' => true, 'paid_invoice_id' => $bill],
    ])->assertCreated();

    $studentId = $res->json('studentId');
    expect($res->json('packageInvoiceId'))->toBe($bill);

    $this->asAcademy($this->academy);
    $invoice = DB::table('invoices')->where('id', $bill)->first();
    expect(DB::table('invoices')->where('kind', 'MANUAL')->count())->toBe(1)
        ->and($invoice->payer_name)->toBeNull()
        ->and($invoice->student_id)->toBe($studentId)
        ->and($invoice->status)->toBe('PAID')
        ->and(DB::table('invoice_line_items')->where('invoice_id', $bill)->value('student_id'))->toBe($studentId)
        ->and(DB::table('lesson_packages')->where('student_id', $studentId)->value('invoice_id'))->toBe($bill);

    // Not on the Due page, and the bill cannot be used for a second student.
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    $due = collect($this->getJson('/api/packages?scope=due')->assertOk()->json('packages'))->pluck('student_id');
    expect($due)->not->toContain($studentId)
        ->and($this->getJson('/api/packages/paid-bills?name=Pia%20Newcomer')->assertOk()->json('bills'))->toBe([]);
});

it('finds the bill by the student or parent name however it was spelt, and nobody else\'s', function () {
    Sanctum::actingAs($this->owner);
    $fatma = paidNameBill('  فاطمة   أحمد ', pay: false);
    $parent = paidNameBill('إسراء محمود');
    paidNameBill('فاطمة أحمدين');
    paidNameBill('فاطمه احمد', currency: 'USD');

    $find = fn (string $query) => collect($this->getJson('/api/packages/paid-bills?'.$query)->assertOk()->json('bills'))->pluck('id')->all();

    expect($find('name='.urlencode('فاطمه احمد').'&currency=EGP'))->toBe([$fatma])
        ->and($find('name='.urlencode('Someone Else').'&parent_name='.urlencode('اسراء محمود').'&currency=EGP'))->toBe([$parent])
        ->and($find('name='.urlencode('Nobody Here')))->toBe([])
        // No name at all: nothing is guessed.
        ->and($find('currency=EGP'))->toBe([]);
});

it('marks the found bill paid when the money came in but nobody had marked it', function () {
    Sanctum::actingAs($this->owner);
    $bill = paidNameBill('Not Yet', pay: false);

    $res = $this->postJson('/api/students', [
        'full_name' => 'Not Yet', 'guardian_id' => $this->guardian, 'status' => 'REGULAR',
        'package' => ['label' => '20 hours', 'hours' => 20, 'price_minor' => 400000, 'currency' => 'EGP', 'paid_first' => true, 'paid_invoice_id' => $bill, 'paid_method' => 'BANK_TRANSFER'],
    ])->assertCreated();
    expect($res->json('packageInvoiceId'))->toBe($bill);

    $this->asAcademy($this->academy);
    $invoice = DB::table('invoices')->where('id', $bill)->first();
    expect($invoice->status)->toBe('PAID')
        ->and((int) $invoice->amount_paid_minor)->toBe(400000)
        ->and($invoice->payment_method)->toBe('BANK_TRANSFER')
        // Still the desk's own bill: it stays on Custom bills.
        ->and((bool) $invoice->hand_made)->toBeTrue();
});

it('raises the package bill already paid when no hand-made bill was found, and keeps it off Custom bills', function () {
    Sanctum::actingAs($this->owner);

    $res = $this->postJson('/api/students', [
        'full_name' => 'Walk In', 'guardian_id' => $this->guardian, 'status' => 'REGULAR',
        'package' => ['label' => '8 hours', 'hours' => 8, 'price_minor' => 160000, 'currency' => 'EGP', 'bill_timing' => 'ON_COMPLETION', 'paid_first' => true],
    ])->assertCreated();

    $studentId = $res->json('studentId');
    $billId = $res->json('packageInvoiceId');
    expect($billId)->not->toBeNull();

    $this->asAcademy($this->academy);
    $bill = DB::table('invoices')->where('id', $billId)->first();
    expect($bill->status)->toBe('PAID')
        ->and((int) $bill->amount_paid_minor)->toBe(160000)
        ->and($bill->payment_method)->toBe('CASH')
        ->and((bool) $bill->hand_made)->toBeFalse()
        // Billed on start, whatever was asked: the money is already in.
        ->and(DB::table('lesson_packages')->where('student_id', $studentId)->value('bill_timing'))->toBe('ON_START');

    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    expect(collect($this->getJson('/api/packages?scope=due')->assertOk()->json('packages'))->pluck('student_id'))->not->toContain($studentId)
        ->and(collect($this->getJson('/api/invoices?filter[source]=hand')->assertOk()->json('rows'))->pluck('id'))->not->toContain($billId);
});

it('refuses a bill in another currency or already a package bill, and creates nobody', function () {
    Sanctum::actingAs($this->owner);

    $attempt = fn (array $package) => $this->postJson('/api/students', [
        'full_name' => 'Refused Rami', 'guardian_id' => $this->guardian, 'status' => 'REGULAR',
        'package' => ['label' => '20 hours', 'hours' => 20, 'price_minor' => 400000, 'paid_first' => true] + $package,
    ]);

    $paid = paidNameBill('Paid Pia');
    $attempt(['currency' => 'USD', 'paid_invoice_id' => $paid])->assertStatus(422)->assertJsonValidationErrors('package.paid_invoice_id');

    $attempt(['currency' => 'EGP', 'paid_invoice_id' => $paid])->assertCreated();
    $attempt(['currency' => 'EGP', 'paid_invoice_id' => $paid])->assertStatus(422)->assertJsonValidationErrors('package.paid_invoice_id');

    $this->asAcademy($this->academy);
    expect(DB::table('students')->where('full_name', 'Refused Rami')->count())->toBe(1);
});

it('lists only the bills typed at the desk under Custom bills, not package bills', function () {
    Sanctum::actingAs($this->owner);
    $quick = paidNameBill('Desk Bill', 50000, pay: false);
    $package = ($this->openPackage)(10, 200000);

    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    $hand = collect($this->getJson('/api/invoices?filter[kind]=MANUAL&filter[source]=hand')->assertOk()->json('rows'))->pluck('id');
    $lessons = collect($this->getJson('/api/invoices?filter[source]=lessons')->assertOk()->json('rows'))->pluck('id');
    expect($hand->all())->toBe([$quick])
        ->and($lessons)->not->toContain($package['invoice_id'])
        ->and($lessons)->not->toContain($quick);

    $summary = $this->getJson('/api/invoices/summary?kind=MANUAL&source=hand')->assertOk();
    expect($summary->json('counts.all'))->toBe(1)
        ->and($summary->json('money.0.billed_minor'))->toBe(50000);
});

// ─── Paying packages ahead (Ahmed 2026-11-17) ────────────────────────────────

/** Pay ahead for this student: `blocks` coming packages, and the running one's bill with it. */
function prepayPackages($test, int $blocks, bool $includeCurrent = true): TestResponse
{
    Sanctum::actingAs($test->owner);

    return $test->postJson('/api/packages/prepay', [
        'students' => [['student_id' => $test->student, 'blocks' => $blocks, 'include_current' => $includeCurrent]],
        'payment_method' => 'CASH',
        'payment_reference' => 'two months ahead',
    ]);
}

function activeBlock($test): object
{
    (fn () => $this->asAcademy($this->academy))->call($test);

    return DB::table('lesson_packages')->where('student_id', $test->student)->where('status', 'ACTIVE')->first();
}

it('pays the running package and the next two ahead: those renewals open paid, the third is due', function () {
    $first = ($this->openPackage)(1, 20000, autoRenew: true);

    prepayPackages($this, 2)->assertCreated()
        ->assertJsonPath('prepayments.0.blocks', 2)
        ->assertJsonPath('prepayments.0.amount_minor', 40000)
        ->assertJsonPath('totals.0.amount_minor', 60000);

    $this->asAcademy($this->academy);
    expect(DB::table('invoices')->where('id', $first['invoice_id'])->value('status'))->toBe('PAID');

    // Block #2 opens already paid, and says one more is prepaid.
    ($this->attend)(($this->lesson)(60, '2026-06-02 10:00:00+00'));
    $second = activeBlock($this);
    expect(DB::table('invoices')->where('id', $second->invoice_id)->value('status'))->toBe('PAID')
        ->and($second->prepayment_id)->not->toBeNull();
    Sanctum::actingAs($this->owner);
    $row = collect($this->getJson("/api/packages?student_id={$this->student}&scope=open")->assertOk()->json('packages'))->firstWhere('id', (string) $second->id);
    expect($row['prepaid'])->toBeTrue()->and($row['prepaid_blocks_left'])->toBe(1);

    // #3 too.
    ($this->attend)(($this->lesson)(60, '2026-06-03 10:00:00+00'));
    $third = activeBlock($this);
    expect(DB::table('invoices')->where('id', $third->invoice_id)->value('status'))->toBe('PAID');

    // The paid-for period is over: #4 is owed like any block, and it is the only one on Due.
    ($this->attend)(($this->lesson)(60, '2026-06-04 10:00:00+00'));
    $fourth = activeBlock($this);
    expect(DB::table('invoices')->where('id', $fourth->invoice_id)->value('status'))->toBe('OPEN');
    Sanctum::actingAs($this->owner);
    $due = collect($this->getJson("/api/packages?student_id={$this->student}&scope=due")->assertOk()->json('packages'))->pluck('id')->all();
    expect($due)->toBe([(string) $fourth->id]);
});

it('gives the block back when a prepaid renewal is undone before it was used', function () {
    ($this->openPackage)(1, 20000, autoRenew: true);
    prepayPackages($this, 1)->assertCreated();
    ($this->attend)(($this->lesson)(60));
    $renewal = activeBlock($this);
    expect(DB::table('invoices')->where('id', $renewal->invoice_id)->value('status'))->toBe('PAID');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$renewal->id}/cancel")->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('invoices')->where('id', $renewal->invoice_id)->value('status'))->toBe('VOID')
        ->and((int) DB::table('package_prepayments')->where('student_id', $this->student)->value('blocks_used'))->toBe(0);
});

it('takes back the prepaid blocks not used yet', function () {
    ($this->openPackage)(1, 20000, autoRenew: true);
    $id = prepayPackages($this, 2)->assertCreated()->json('prepayments.0.prepayment_id');

    Sanctum::actingAs($this->owner);
    $this->deleteJson("/api/packages/prepayments/{$id}")->assertOk();

    ($this->attend)(($this->lesson)(60));
    $renewal = activeBlock($this);
    expect(DB::table('invoices')->where('id', $renewal->invoice_id)->value('status'))->toBe('OPEN')
        ->and($renewal->prepayment_id)->toBeNull();
});

it('pays ahead only on an open package billed when it starts, and only for whoever may take money', function () {
    prepayPackages($this, 1)->assertUnprocessable(); // nothing open

    ($this->openPackage)(1, 20000, timing: 'ON_COMPLETION', autoRenew: true);
    prepayPackages($this, 1)->assertUnprocessable();

    $this->asAcademy($this->academy);
    expect(DB::table('package_prepayments')->count())->toBe(0);

    Sanctum::actingAs($this->teacherUser);
    $this->postJson('/api/packages/prepay', [
        'students' => [['student_id' => $this->student, 'blocks' => 1]],
        'payment_method' => 'CASH',
    ])->assertForbidden();
});

it('on receipts: one receipt pays the running block and leaves the rest as credit each renewal takes', function () {
    $this->asAcademy($this->academy);
    DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['accounting']);
    $this->clearTenantContext();

    $first = ($this->openPackage)(1, 20000, autoRenew: true);
    prepayPackages($this, 1)->assertCreated();

    $this->asAcademy($this->academy);
    expect(DB::table('package_prepayments')->value('receipt_id'))->not->toBeNull()
        ->and((int) DB::table('invoices')->where('id', $first['invoice_id'])->value('amount_paid_minor'))->toBe(20000);

    ($this->attend)(($this->lesson)(60));
    $renewal = activeBlock($this);
    expect((int) DB::table('invoices')->where('id', $renewal->invoice_id)->value('amount_paid_minor'))->toBe(20000)
        ->and($renewal->prepayment_id)->not->toBeNull()
        ->and((int) DB::table('package_prepayments')->value('blocks_used'))->toBe(1);
});

// ─── A cancelled lesson: counts or not, and the teacher's share (Ahmed 2026-11-17) ──

/** Cancel a lesson as the student's, charged to the package or not. */
function cancelLesson($test, string $session, bool $charge): void
{
    Sanctum::actingAs($test->owner);
    $test->postJson("/api/sessions/{$session}/cancel", ['cancelled_by' => 'student', 'charge_student' => $charge])->assertOk();
}

function setCounting($test, string $session, bool $counts, ?int $teacherPercent = null): TestResponse
{
    Sanctum::actingAs($test->owner);

    return $test->postJson("/api/packages/lessons/{$session}/counting", array_filter(['counts' => $counts, 'teacher_percent' => $teacherPercent], fn ($v) => $v !== null));
}

it('sets a cancelled lesson to count on the open package, the teacher paid half of it', function () {
    $package = ($this->openPackage)(4, 80000);
    $cancelled = ($this->lesson)(60);
    cancelLesson($this, $cancelled, charge: false);

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$cancelled}/counting?counts=1&teacher_percent=50")->assertOk()
        ->assertJsonPath('student.mode', 'ADD')
        ->assertJsonPath('student.package.sequence_no', 1)
        ->assertJsonPath('teacher.percent_after', 50);

    setCounting($this, $cancelled, true, 50)->assertOk();

    $this->asAcademy($this->academy);
    expect((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(60)
        ->and(DB::table('lesson_package_credits')->where('session_id', $cancelled)->exists())->toBeTrue()
        ->and((int) DB::table('sessions')->where('id', $cancelled)->value('teacher_pay_share_bp'))->toBe(5000)
        ->and(DB::table('payout_line_items')->where('session_id', $cancelled)->exists())->toBeTrue();

    // And back: not counted, the teacher not paid — the minutes and the salary line both come off.
    setCounting($this, $cancelled, false, 0)->assertOk()->assertJsonPath('student.mode', 'RELEASE');
    $this->asAcademy($this->academy);
    expect((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(0)
        ->and(DB::table('lesson_package_credits')->where('session_id', $cancelled)->exists())->toBeFalse()
        ->and(DB::table('payout_line_items')->where('session_id', $cancelled)->exists())->toBeFalse();
});

it('takes a counted cancellation off a finished, paid package: the next package gives a lesson back', function () {
    $first = ($this->openPackage)(2, 40000, autoRenew: true);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/invoices/{$first['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

    $cancelled = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    cancelLesson($this, $cancelled, charge: true);
    $one = ($this->lesson)(60, '2026-06-03 10:00:00+00');
    ($this->attend)($one); // block #1 full → #2 opens
    $two = ($this->lesson)(60, '2026-06-04 10:00:00+00');
    ($this->attend)($two); // on #2

    $this->asAcademy($this->academy);
    $second = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect((int) $second->sequence_no)->toBe(2)->and((int) $second->minutes_consumed)->toBe(60);

    setCounting($this, $cancelled, false)->assertOk()
        ->assertJsonPath('student.mode', 'FINISHED_PLAN')
        ->assertJsonPath('student.lessons_moved_back.sequence_no', 2)
        ->assertJsonPath('student.lessons_moved_back.lessons', 1);

    $this->asAcademy($this->academy);
    // #1 holds its two real lessons now; #2 has its hour back.
    expect(($this->packageRow)($first['package_id'])->status)->toBe('COMPLETED')
        ->and((string) DB::table('lesson_package_credits')->where('session_id', $two)->value('package_id'))->toBe($first['package_id'])
        ->and((int) ($this->packageRow)((string) $second->id)->minutes_consumed)->toBe(0)
        ->and(DB::table('lesson_package_credits')->where('session_id', $cancelled)->exists())->toBeFalse()
        ->and((bool) DB::table('sessions')->where('id', $cancelled)->value('billed'))->toBeFalse();
});

it('re-opens a finished, paid package when the cancellation was what ended it, undoing the unused renewal', function () {
    $first = ($this->openPackage)(1, 20000, autoRenew: true);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/invoices/{$first['invoice_id']}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

    $cancelled = ($this->lesson)(60);
    cancelLesson($this, $cancelled, charge: true); // the hour is gone → #2 renews
    $this->asAcademy($this->academy);
    $renewal = DB::table('lesson_packages')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    expect((int) $renewal->sequence_no)->toBe(2);

    setCounting($this, $cancelled, false)->assertOk()
        ->assertJsonPath('student.reopens', true)
        ->assertJsonPath('student.renewal_undone', true);

    $this->asAcademy($this->academy);
    expect(($this->packageRow)($first['package_id'])->status)->toBe('ACTIVE')
        ->and((int) ($this->packageRow)($first['package_id'])->minutes_consumed)->toBe(0)
        ->and(($this->packageRow)((string) $renewal->id)->status)->toBe('CANCELLED')
        ->and(DB::table('invoices')->where('id', $renewal->invoice_id)->value('status'))->toBe('VOID');
});

it('only changes cancelled or missed lessons, and only for someone who may move a cancellation\'s money', function () {
    ($this->openPackage)(4, 80000);
    $attended = ($this->lesson)(60);
    ($this->attend)($attended);
    setCounting($this, $attended, false)->assertUnprocessable();

    $cancelled = ($this->lesson)(60, '2026-06-03 10:00:00+00');
    cancelLesson($this, $cancelled, charge: false);
    Sanctum::actingAs($this->teacherUser);
    $this->postJson("/api/packages/lessons/{$cancelled}/counting", ['counts' => true])->assertForbidden();
});

it('corrects a sealed salary month in place when the teacher\'s share of a cancellation changes', function () {
    ($this->openPackage)(4, 80000);
    $cancelled = ($this->lesson)(60);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$cancelled}/cancel", ['cancelled_by' => 'student', 'charge_student' => true, 'pay_teacher' => true])->assertOk();

    $this->asAcademy($this->academy);
    $line = DB::table('payout_line_items')->where('session_id', $cancelled)->first();
    $sealedAt = '2026-07-03 08:00:00+00';
    DB::table('payouts')->where('id', $line->payout_id)->update(['finalized_at' => $sealedAt]);
    $totalBefore = (int) DB::table('payouts')->where('id', $line->payout_id)->value('total_minor');

    setCounting($this, $cancelled, true, 0)->assertOk()->assertJsonPath('teacher.percent_after', 0);

    $this->asAcademy($this->academy);
    $payout = DB::table('payouts')->where('id', $line->payout_id)->first();
    expect(DB::table('payout_line_items')->where('session_id', $cancelled)->exists())->toBeFalse()
        ->and((int) $payout->total_minor)->toBe($totalBefore - (int) $line->amount_minor)
        ->and($payout->finalized_at)->not->toBeNull()
        // The student's side did not move: it still counts.
        ->and(DB::table('lesson_package_credits')->where('session_id', $cancelled)->exists())->toBeTrue();
});

// ─── Edit and delete a lesson from the package log, even on an old block (Ahmed 2026-11-26) ──

/** Blocks of `$hours`, renewing, each bill paid: `$lessons` hour lessons attended one a day from June 2. */
function packageChain($test, int $hours, int $lessons): array
{
    $first = ($test->openPackage)($hours, 20000 * $hours, autoRenew: true);
    $ids = [];
    for ($i = 0; $i < $lessons; $i++) {
        $ids[] = ($test->lesson)(60, sprintf('2026-06-%02d 10:00:00+00', $i + 2));
        ($test->attend)(end($ids));
    }
    Sanctum::actingAs($test->owner);
    (fn () => $this->asAcademy($this->academy))->call($test);
    foreach (DB::table('lesson_packages')->where('student_id', $test->student)->where('status', 'COMPLETED')->pluck('invoice_id') as $bill) {
        $test->postJson("/api/invoices/{$bill}/mark-paid", ['payment_method' => 'CASH'])->assertOk();
    }

    return ['first' => $first['package_id'], 'lessons' => $ids];
}

/** sequence_no => [status, minutes used, lesson ids in date order] for the student's blocks. */
function blocksNow($test): array
{
    (fn () => $this->asAcademy($this->academy))->call($test);
    $out = [];
    foreach (DB::table('lesson_packages')->where('student_id', $test->student)->orderBy('sequence_no')->get() as $p) {
        $out[(int) $p->sequence_no] = [
            (string) $p->status,
            (int) $p->minutes_consumed,
            DB::table('lesson_package_credits as c')->join('sessions as s', 's.id', '=', 'c.session_id')
                ->where('c.package_id', $p->id)->orderBy('s.scheduled_at_utc')->pluck('s.id')->all(),
        ];
    }

    return $out;
}

it('deletes a lesson from an old block: every block after it gives one lesson back, down to the running one', function () {
    ['lessons' => [$l1, $l2, $l3, $l4, $l5]] = packageChain($this, 2, 5); // #1 l1 l2 · #2 l3 l4 · #3 l5
    expect(blocksNow($this))->toBe([
        1 => ['COMPLETED', 120, [$l1, $l2]],
        2 => ['COMPLETED', 120, [$l3, $l4]],
        3 => ['ACTIVE', 60, [$l5]],
    ]);

    Sanctum::actingAs($this->owner);
    $preview = $this->getJson("/api/packages/lessons/{$l1}/delete")->assertOk()
        ->assertJsonPath('student.mode', 'FINISHED_PLAN')
        ->assertJsonPath('teacher.percent_after', 0)
        ->json('student.blocks');
    expect(array_map(fn ($b) => [$b['sequence_no'], $b['used_before'], $b['used_after'], $b['status_after'], $b['took_back'], $b['gave_back']], $preview))->toBe([
        [1, 120, 120, 'COMPLETED', 1, 0],
        [2, 120, 120, 'COMPLETED', 1, 1],
        [3, 60, 0, 'ACTIVE', 0, 1],
    ]);

    $this->deleteJson("/api/packages/lessons/{$l1}")->assertOk();

    expect(blocksNow($this))->toBe([
        1 => ['COMPLETED', 120, [$l2, $l3]],
        2 => ['COMPLETED', 120, [$l4, $l5]],
        3 => ['ACTIVE', 0, []],
    ]);
    $this->asAcademy($this->academy);
    $gone = DB::table('sessions')->where('id', $l1)->first();
    expect($gone->hidden_at)->not->toBeNull()
        ->and((bool) $gone->billed)->toBeFalse()
        ->and((bool) $gone->paid_to_teacher)->toBeFalse()
        ->and(DB::table('payout_line_items')->where('session_id', $l1)->exists())->toBeFalse()
        // The others' teacher lines never move: pay follows the lesson.
        ->and(DB::table('payout_line_items')->whereIn('session_id', [$l2, $l3, $l4, $l5])->count())->toBe(4);
});

it('re-opens the last finished block at the end of the chain and undoes the renewal nobody used', function () {
    ['lessons' => [$l1, $l2, $l3]] = packageChain($this, 1, 3); // #1 l1 · #2 l2 · #3 l3 · #4 renewed, empty
    $renewal = activeBlock($this);
    expect((int) $renewal->sequence_no)->toBe(4);

    Sanctum::actingAs($this->owner);
    $blocks = $this->getJson("/api/packages/lessons/{$l1}/delete")->assertOk()->json('student.blocks');
    expect(array_column($blocks, 'status_after'))->toBe(['COMPLETED', 'COMPLETED', 'ACTIVE', 'CANCELLED'])
        ->and($blocks[3]['bill_voided']['amount_minor'])->toBe(20000);

    $this->deleteJson("/api/packages/lessons/{$l1}")->assertOk();

    expect(blocksNow($this))->toBe([
        1 => ['COMPLETED', 60, [$l2]],
        2 => ['COMPLETED', 60, [$l3]],
        3 => ['ACTIVE', 0, []],
        4 => ['CANCELLED', 0, []],
    ]);
    $this->asAcademy($this->academy);
    expect(DB::table('invoices')->where('id', $renewal->invoice_id)->value('status'))->toBe('VOID');
});

it('corrects an old lesson to a cancellation that does not count: the blocks move the same way, the lesson stays on the log', function () {
    ['lessons' => [$l1, $l2, $l3, $l4, $l5]] = packageChain($this, 2, 5);

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$l1}/counting?counts=0&teacher_percent=0&status=CANCELLED_BY_STUDENT")->assertOk()
        ->assertJsonPath('status_before', 'ATTENDED')
        ->assertJsonPath('status_after', 'CANCELLED_BY_STUDENT')
        ->assertJsonPath('student.mode', 'FINISHED_PLAN');

    $this->postJson("/api/packages/lessons/{$l1}/counting", ['counts' => false, 'teacher_percent' => 0, 'status' => 'CANCELLED_BY_STUDENT'])->assertOk();

    expect(blocksNow($this))->toBe([
        1 => ['COMPLETED', 120, [$l2, $l3]],
        2 => ['COMPLETED', 120, [$l4, $l5]],
        3 => ['ACTIVE', 0, []],
    ]);
    $this->asAcademy($this->academy);
    $lesson = DB::table('sessions')->where('id', $l1)->first();
    expect($lesson->status)->toBe('CANCELLED_BY_STUDENT')
        ->and($lesson->hidden_at)->toBeNull()
        ->and(DB::table('payout_line_items')->where('session_id', $l1)->exists())->toBeFalse();
});

it('corrects a cancellation to attended: it comes off the running block and the teacher is paid', function () {
    $package = ($this->openPackage)(4, 80000);
    $cancelled = ($this->lesson)(60);
    cancelLesson($this, $cancelled, charge: false);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$cancelled}/counting", ['counts' => true, 'status' => 'ATTENDED'])->assertOk()
        ->assertJsonPath('student.mode', 'ADD')
        ->assertJsonPath('student.blocks.0.used_after', 60)
        ->assertJsonPath('teacher.percent_after', 100);

    $this->asAcademy($this->academy);
    expect(DB::table('sessions')->where('id', $cancelled)->value('status'))->toBe('ATTENDED')
        ->and((int) ($this->packageRow)($package['package_id'])->minutes_consumed)->toBe(60)
        ->and(DB::table('payout_line_items')->where('session_id', $cancelled)->exists())->toBeTrue();
});

it('stops the chain where a lesson would not fit whole: the old block keeps its freed time and nothing after it moves', function () {
    $first = ($this->openPackage)(2, 40000, autoRenew: true);
    $l1 = ($this->lesson)(60, '2026-06-02 10:00:00+00');
    $l2 = ($this->lesson)(60, '2026-06-03 10:00:00+00');
    $l3 = ($this->lesson)(90, '2026-06-04 10:00:00+00');
    $l4 = ($this->lesson)(30, '2026-06-05 10:00:00+00');
    $l5 = ($this->lesson)(60, '2026-06-06 10:00:00+00');
    foreach ([$l1, $l2, $l3, $l4, $l5] as $l) {
        ($this->attend)($l);
    }
    expect(array_map(fn ($b) => $b[1], blocksNow($this)))->toBe([1 => 120, 2 => 120, 3 => 60]);

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$l1}/delete")->assertOk()
        ->assertJsonPath('student.stays_closed', 'NEXT_BLOCK_RUNNING');
    $this->deleteJson("/api/packages/lessons/{$l1}")->assertOk();

    expect(blocksNow($this))->toBe([
        1 => ['COMPLETED', 60, [$l2]],
        2 => ['COMPLETED', 120, [$l3, $l4]],
        3 => ['ACTIVE', 60, [$l5]],
    ]);
});

it('edits and deletes only for the office, and never marks a lesson that has not started', function () {
    ($this->openPackage)(4, 80000);
    $done = ($this->lesson)(60);
    ($this->attend)($done);
    $later = ($this->lesson)(60, '2026-06-20 10:00:00+00');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$later}/counting", ['counts' => true, 'status' => 'ATTENDED'])->assertUnprocessable();
    $this->postJson("/api/packages/lessons/{$done}/counting", ['counts' => true, 'status' => 'ABSENT_UNEXCUSED'])->assertUnprocessable();

    Sanctum::actingAs($this->teacherUser);
    $this->postJson("/api/packages/lessons/{$done}/counting", ['counts' => false, 'status' => 'CANCELLED_BY_TEACHER'])->assertForbidden();
    $this->getJson("/api/packages/lessons/{$done}/delete")->assertForbidden();
    $this->deleteJson("/api/packages/lessons/{$done}")->assertForbidden();

    // A deleted lesson is gone from here too.
    Sanctum::actingAs($this->owner);
    $this->deleteJson("/api/packages/lessons/{$done}")->assertOk();
    $this->deleteJson("/api/packages/lessons/{$done}")->assertNotFound();
});

it('marks the bills typed at the desk as hand-made when the column arrives, and nothing else', function () {
    Sanctum::actingAs($this->owner);
    $typed = paidNameBill('Old Desk Bill', 30000, pay: false);
    $adopted = paidNameBill('Pia Newcomer');
    $this->postJson('/api/students', [
        'full_name' => 'Pia Newcomer', 'guardian_id' => $this->guardian, 'status' => 'REGULAR',
        'package' => ['label' => '20 hours', 'hours' => 20, 'price_minor' => 400000, 'currency' => 'EGP', 'paid_first' => true, 'paid_invoice_id' => $adopted],
    ])->assertCreated();
    $package = ($this->openPackage)(10, 200000);

    // As the bills stood before the column existed.
    $this->asAcademy($this->academy);
    DB::table('invoices')->update(['hand_made' => false]);
    $this->clearTenantContext();

    $migration = require database_path('migrations/2026_11_29_000001_invoices_hand_made.php');
    expect($migration->fill())->toBe(2)
        ->and($migration->fill())->toBe(0);

    $this->asAcademy($this->academy);
    $hand = DB::table('invoices')->where('hand_made', true)->pluck('id')->all();
    expect($hand)->toEqualCanonicalizing([$typed, $adopted])
        ->and($hand)->not->toContain($package['invoice_id']);
});

// ─── Paid at the end, paid early (Sobol 2026-12-05) ──────────────────────────

it('bills a running pay-at-the-end package now, for its whole price, and never again when it finishes', function () {
    $package = ($this->openPackage)(2, 40000, 'ON_COMPLETION');
    $half = ($this->lesson)(60);
    ($this->attend)($half);

    Sanctum::actingAs($this->owner);
    $invoiceId = $this->postJson("/api/packages/{$package['package_id']}/bill-now")->assertCreated()->json('invoice_id');

    $row = ($this->packageRow)($package['package_id']);
    expect($row->bill_timing)->toBe('ON_START')
        ->and((string) $row->invoice_id)->toBe($invoiceId)
        ->and($row->status)->toBe('ACTIVE');
    expect((int) DB::table('invoices')->where('id', $invoiceId)->value('total_minor'))->toBe(40000);

    // A second press has nothing to bill.
    $this->postJson("/api/packages/{$package['package_id']}/bill-now")->assertStatus(422);

    // The block runs out: it keeps the one bill it has, for the same amount.
    ($this->attend)(($this->lesson)(60, '2026-06-03 10:00:00+00'));
    $row = ($this->packageRow)($package['package_id']);
    expect($row->status)->toBe('COMPLETED')->and((string) $row->invoice_id)->toBe($invoiceId);
    expect(DB::table('invoices')->where('student_id', $this->student)->orWhere('guardian_id', $this->guardian)->count())->toBe(1);
});

it('refuses to bill now a package that is paid up front', function () {
    $package = ($this->openPackage)(2, 40000);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$package['package_id']}/bill-now")->assertStatus(422);
});

// ─── A due package set aside (Sobol 2026-12-05) ──────────────────────────────

it('takes a due package off the Due count when it is set aside, and puts it back', function () {
    $package = ($this->openPackage)(1, 20000);

    Sanctum::actingAs($this->owner);
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('due', 1);

    $this->postJson("/api/packages/{$package['package_id']}/set-aside", ['aside' => true])->assertOk()->assertJsonPath('set_aside', true);

    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('due', 0);
    // Still owed, still listed: only the tab it sits on changes.
    $listed = collect($this->getJson('/api/packages')->assertOk()->json('packages'))->firstWhere('id', $package['package_id']);
    expect($listed['due'])->toBeTrue()->and($listed['set_aside_at'])->not->toBeNull()->and($listed['outstanding_minor'])->toBe(20000);

    $this->postJson("/api/packages/{$package['package_id']}/set-aside", ['aside' => false])->assertOk();
    $this->getJson('/api/packages/summary')->assertOk()->assertJsonPath('due', 1);
});
