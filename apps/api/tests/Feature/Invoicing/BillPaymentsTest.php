<?php

declare(strict_types=1);

use App\Services\LessonPackages;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

/**
 * Money recorded by hand on bills, for an academy without receipts: a second part payment adds to
 * the first, a mistake can be taken back, a family's packages are paid in one go, and the same money
 * is not counted on a hand-made bill and on the package's own bill.
 */
uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

beforeEach(function () {
    Carbon::setTestNow('2026-06-11 12:00:00');
    Storage::fake('local');

    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP',
        'timezone' => 'Africa/Cairo',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-pay-'.uniqid().'@test.local']);
    $this->guardian = $this->createGuardian($this->academy, ['full_name' => 'أسرة حسن']);
    $this->yusuf = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'يوسف']);
    $this->maryam = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'مريم']);
    $this->stranger = $this->createStudent($this->academy, null, ['full_name' => 'طالب آخر']);

    Sanctum::actingAs($this->owner);
});

afterEach(fn () => Carbon::setTestNow());

/** Open an 8-hour package through the API, as the desk does. */
function payOpenPackage(string $studentId, int $price, array $extra = []): array
{
    return test()->postJson('/api/packages', $extra + [
        'student_id' => $studentId, 'label' => 'باقة 8 ساعات', 'hours' => 8, 'price_minor' => $price,
        'currency' => 'EGP', 'bill_timing' => 'ON_START', 'starts_on' => '2026-06-11', 'auto_renew' => false,
    ])->assertCreated()->json();
}

function payHandBill(array $payer, int $amount): string
{
    return (string) test()->postJson('/api/invoices/quick', $payer + [
        'amount_minor' => $amount, 'currency' => 'EGP', 'description' => 'اشتراك يونيو',
    ])->assertCreated()->json('id');
}

function payRecord(string $invoiceId, array $payload = [])
{
    return test()->postJson("/api/invoices/{$invoiceId}/mark-paid", $payload + ['payment_method' => 'BANK_TRANSFER']);
}

function payBill(string $invoiceId): object
{
    test()->asAcademy(test()->academy);
    $bill = DB::table('invoices')->where('id', $invoiceId)->first();
    test()->clearTenantContext();

    return $bill;
}

/** @return list<string> the invoice ids on the Due page */
function payDueIds(): array
{
    return collect(test()->getJson('/api/packages')->assertOk()->json('packages'))
        ->filter(fn ($p) => $p['due'] && $p['set_aside_at'] === null)->pluck('invoice_id')->sort()->values()->all();
}

// ── Part payments ────────────────────────────────────────────────────────────

it('adds a second part payment to the first, and is paid when the two cover the bill', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 100000);

    payRecord($bill, ['received_minor' => 40000, 'seen_paid_minor' => 0, 'payment_reference' => 'TRX-1'])
        ->assertOk()->assertJsonPath('status', 'PARTIALLY_PAID')->assertJsonPath('amount_paid_minor', 40000);
    payRecord($bill, ['received_minor' => 60000, 'seen_paid_minor' => 40000])
        ->assertOk()->assertJsonPath('status', 'PAID')->assertJsonPath('amount_paid_minor', 100000)
        // The first transfer's reference is not wiped by a second payment that brings none.
        ->assertJsonPath('payment_reference', 'TRX-1');

    expect(payBill($bill)->paid_at)->not->toBeNull();
});

it('refuses more than what is left, and says how much that is', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 100000);
    payRecord($bill, ['received_minor' => 40000])->assertOk();

    $res = payRecord($bill, ['received_minor' => 70000])->assertStatus(422);

    expect((string) $res->json('message'))->toContain('600.00')
        ->and((int) payBill($bill)->amount_paid_minor)->toBe(40000);
});

it('records nothing from a screen that has not seen the latest payment', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 100000);
    payRecord($bill, ['received_minor' => 40000, 'seen_paid_minor' => 0])->assertOk();

    // The same click again, or a colleague's open window: it still thinks nothing was paid.
    payRecord($bill, ['received_minor' => 40000, 'seen_paid_minor' => 0])->assertStatus(422);

    expect((int) payBill($bill)->amount_paid_minor)->toBe(40000);
});

it('keeps the first transfer picture when a later payment brings its own', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 100000);
    payRecord($bill, ['received_minor' => 40000, 'payment_proof' => UploadedFile::fake()->image('a.png')])->assertOk();
    $first = (string) payBill($bill)->payment_proof_path;
    payRecord($bill, ['received_minor' => 60000, 'payment_proof' => UploadedFile::fake()->image('b.png')])->assertOk();
    $second = (string) payBill($bill)->payment_proof_path;

    expect($second)->not->toBe($first);
    Storage::disk('local')->assertExists([$first, $second]);
});

it('leaves no picture behind when the payment is refused', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 100000);

    payRecord($bill, ['received_minor' => 999999, 'payment_proof' => UploadedFile::fake()->image('a.png')])->assertStatus(422);

    expect(Storage::disk('local')->allFiles())->toBe([]);
});

// ── Taking a payment back ────────────────────────────────────────────────────

it('takes back a payment recorded by mistake: the package is due again and the log says why', function () {
    $package = payOpenPackage($this->yusuf, 100000);
    payRecord($package['invoice_id'], ['payment_reference' => 'WRONG'])->assertOk();
    expect(payDueIds())->toBe([]);
    $row = collect($this->getJson('/api/packages')->json('packages'))->firstWhere('id', $package['id']);
    expect($row['can_undo_payment'])->toBeTrue();
    $this->getJson("/api/invoices/{$package['invoice_id']}")->assertOk()->assertJsonPath('invoice.can_undo_payment', true);

    $this->postJson("/api/invoices/{$package['invoice_id']}/undo-payment", ['reason' => 'اتسجلت على طالب غلط'])
        ->assertOk()->assertJsonPath('status', 'OPEN')->assertJsonPath('undone_minor', 100000);

    $bill = payBill($package['invoice_id']);
    expect($bill->status)->toBe('OPEN')->and((int) $bill->amount_paid_minor)->toBe(0)
        ->and($bill->paid_at)->toBeNull()->and($bill->payment_method)->toBeNull()->and($bill->payment_reference)->toBeNull()
        ->and(payDueIds())->toBe([$package['invoice_id']]);

    $this->asAcademy($this->academy);
    $log = DB::table('audit_log')->where('action', 'invoice.payment_undone')->first();
    expect(json_decode((string) $log->after, true)['reason'])->toBe('اتسجلت على طالب غلط')
        ->and(json_decode((string) $log->before, true)['payment_reference'])->toBe('WRONG');
});

it('sends a bill whose month was closed back to waiting for payment, never to open', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 50000);
    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $bill)->update(['status' => 'CLOSED', 'closed_at' => now()]);
    $this->clearTenantContext();
    payRecord($bill)->assertOk();

    $this->postJson("/api/invoices/{$bill}/undo-payment", ['reason' => 'خطأ'])->assertOk()->assertJsonPath('status', 'CLOSED');
});

it('will not take back a card payment, an unpaid bill, a prepaid block, or without a reason', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 50000);
    $this->postJson("/api/invoices/{$bill}/undo-payment", ['reason' => 'خطأ'])->assertStatus(422);

    payRecord($bill)->assertOk();
    $this->postJson("/api/invoices/{$bill}/undo-payment", [])->assertStatus(422);

    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $bill)->update(['payment_method' => 'GATEWAY']);
    $this->clearTenantContext();
    $this->getJson("/api/invoices/{$bill}")->assertJsonPath('invoice.can_undo_payment', false);
    $this->postJson("/api/invoices/{$bill}/undo-payment", ['reason' => 'خطأ'])->assertStatus(422);

    $package = payOpenPackage($this->maryam, 70000);
    payRecord($package['invoice_id'])->assertOk();
    $this->asAcademy($this->academy);
    $prepayment = (string) Str::uuid();
    DB::table('package_prepayments')->insert([
        'id' => $prepayment, 'academy_id' => $this->academy, 'student_id' => $this->maryam, 'package_id' => $package['id'],
        'blocks_total' => 1, 'blocks_used' => 1, 'block_price_minor' => 70000, 'amount_minor' => 70000, 'currency' => 'EGP', 'payment_method' => 'CASH', 'paid_on' => '2026-06-11',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('lesson_packages')->where('id', $package['id'])->update(['prepayment_id' => $prepayment]);
    $this->clearTenantContext();
    $this->postJson("/api/invoices/{$package['invoice_id']}/undo-payment", ['reason' => 'خطأ'])->assertStatus(422);

    expect((int) payBill($package['invoice_id'])->amount_paid_minor)->toBe(70000)
        ->and((int) payBill($bill)->amount_paid_minor)->toBe(50000);
});

it('lets only whoever records payments take one back or pay a family together', function () {
    $bill = payHandBill(['student_id' => $this->yusuf], 50000);
    payRecord($bill)->assertOk();
    $teacher = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-pay-'.uniqid().'@test.local']);
    Sanctum::actingAs($teacher);

    $this->postJson("/api/invoices/{$bill}/undo-payment", ['reason' => 'خطأ'])->assertForbidden();
    $this->postJson('/api/packages/pay-together', ['payment_method' => 'CASH', 'bills' => [['invoice_id' => $bill, 'due_minor' => 1]]])->assertForbidden();
});

// ── A family's packages in one go ────────────────────────────────────────────

it('pays every package of a family with one transfer, each on its own bill', function () {
    $a = payOpenPackage($this->yusuf, 60000);
    $b = payOpenPackage($this->maryam, 40000);
    payRecord($b['invoice_id'], ['received_minor' => 10000])->assertOk();

    $this->post('/api/packages/pay-together', [
        'bills' => [['invoice_id' => $a['invoice_id'], 'due_minor' => 60000], ['invoice_id' => $b['invoice_id'], 'due_minor' => 30000]],
        'payment_method' => 'BANK_TRANSFER', 'payment_reference' => 'FAM-9', 'payment_proof' => UploadedFile::fake()->image('transfer.png'),
    ], ['Accept' => 'application/json'])->assertOk()
        ->assertJsonPath('count', 2)->assertJsonPath('amounts', [['currency' => 'EGP', 'amount_minor' => 90000]]);

    foreach ([[$a, 60000], [$b, 40000]] as [$package, $total]) {
        $bill = payBill($package['invoice_id']);
        expect($bill->status)->toBe('PAID')->and((int) $bill->amount_paid_minor)->toBe($total)->and($bill->payment_reference)->toBe('FAM-9');
        // Each bill keeps its own copy, so taking one back cannot lose the other's.
        Storage::disk('local')->assertExists($bill->payment_proof_path);
    }
    expect(payBill($a['invoice_id'])->payment_proof_path)->not->toBe(payBill($b['invoice_id'])->payment_proof_path)
        ->and(payDueIds())->toBe([]);

    // One of the two can still be taken back by itself.
    $this->postJson("/api/invoices/{$a['invoice_id']}/undo-payment", ['reason' => 'خطأ'])->assertOk();
    expect(payDueIds())->toBe([$a['invoice_id']]);
});

it('records nothing for the family when one bill changed, belongs to another family, or is not a package', function () {
    $a = payOpenPackage($this->yusuf, 60000);
    $b = payOpenPackage($this->maryam, 40000);
    $c = payOpenPackage($this->stranger, 40000);
    $hand = payHandBill(['student_id' => $this->yusuf], 5000);
    $pay = fn (array $bills) => $this->postJson('/api/packages/pay-together', ['payment_method' => 'CASH', 'bills' => $bills]);
    $first = ['invoice_id' => $a['invoice_id'], 'due_minor' => 60000];

    $pay([$first, ['invoice_id' => $b['invoice_id'], 'due_minor' => 39999]])->assertStatus(422);
    $pay([$first, ['invoice_id' => $c['invoice_id'], 'due_minor' => 40000]])->assertStatus(422);
    $pay([$first, ['invoice_id' => $hand, 'due_minor' => 5000]])->assertStatus(422);
    expect((int) payBill($a['invoice_id'])->amount_paid_minor)->toBe(0);

    $pay([$first])->assertOk();
    // The button pressed twice: the second press finds nothing owed.
    $pay([$first])->assertStatus(422);
    expect((int) payBill($a['invoice_id'])->amount_paid_minor)->toBe(60000);
});

it('leaves a package set aside from Due out of the family link, until it is put back', function () {
    $a = payOpenPackage($this->yusuf, 60000);
    $b = payOpenPackage($this->maryam, 40000);
    $token = Str::afterLast((string) $this->postJson("/api/packages/family/{$this->guardian}/pay-link")->assertOk()->json('url'), '/f/');
    $page = function () use ($token): array {
        $this->clearTenantContext();

        return $this->getJson("/api/f/{$token}")->assertOk()->json('totals');
    };
    expect($page())->toBe([['currency' => 'EGP', 'amount_minor' => 100000]]);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$b['id']}/set-aside", ['aside' => true])->assertOk();
    expect($page())->toBe([['currency' => 'EGP', 'amount_minor' => 60000]]);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/{$b['id']}/set-aside", ['aside' => false])->assertOk();
    expect($page())->toBe([['currency' => 'EGP', 'amount_minor' => 100000]]);
});

// ── The same money on two bills ──────────────────────────────────────────────

it('offers a student\'s hand-made bills before a package opens, and nobody else\'s', function () {
    $own = payHandBill(['student_id' => $this->yusuf], 60000);
    $family = payHandBill(['guardian_id' => $this->guardian], 60000);
    $typed = payHandBill(['payer_name' => 'يُوسف'], 60000);
    payHandBill(['student_id' => $this->maryam], 60000);
    payHandBill(['student_id' => $this->stranger], 60000);

    $ids = fn (): array => collect($this->getJson("/api/packages/paid-bills?student_id={$this->yusuf}")->assertOk()->json('bills'))->pluck('id')->sort()->values()->all();
    expect($ids())->toBe(collect([$own, $family, $typed])->sort()->values()->all());

    // Months later they are somebody else's business.
    Carbon::setTestNow('2026-08-20 12:00:00');
    expect($ids())->toBe([]);
});

it('opens a package on the paid bill the desk points at: one bill, nothing due', function () {
    $hand = payHandBill(['student_id' => $this->yusuf], 60000);
    payRecord($hand)->assertOk();

    $package = payOpenPackage($this->yusuf, 60000, ['link_invoice_id' => $hand]);

    expect($package['invoice_id'])->toBe($hand)->and(payDueIds())->toBe([]);
    $this->asAcademy($this->academy);
    expect(DB::table('invoices')->where('status', '<>', 'VOID')->where('student_id', $this->yusuf)->count())->toBe(1);
});

it('opens a package on an unpaid bill without calling it paid', function () {
    $hand = payHandBill(['student_id' => $this->yusuf], 60000);

    $package = payOpenPackage($this->yusuf, 60000, ['link_invoice_id' => $hand, 'bill_timing' => 'ON_COMPLETION']);

    expect($package['invoice_id'])->toBe($hand)->and(payBill($hand)->status)->toBe('OPEN')->and(payDueIds())->toBe([$hand]);
});

it('refuses to open a package on another student\'s bill', function () {
    $hand = payHandBill(['student_id' => $this->stranger], 60000);

    $this->postJson('/api/packages', [
        'student_id' => $this->yusuf, 'label' => 'باقة', 'hours' => 8, 'price_minor' => 60000, 'currency' => 'EGP', 'link_invoice_id' => $hand,
    ])->assertStatus(422);
});

it('warns while recording on the package that a hand-made bill already holds the money, and links it', function () {
    $hand = payHandBill(['student_id' => $this->yusuf], 60000);
    payRecord($hand)->assertOk();
    $package = payOpenPackage($this->yusuf, 60000);

    $twins = $this->getJson('/api/packages/bill-twins?invoice_ids[]='.$package['invoice_id'])->assertOk()->json('twins');
    expect($twins)->toHaveCount(1)
        ->and($twins[0]['asked_on'])->toBe('PACKAGE')->and($twins[0]['hand_made']['id'])->toBe($hand)
        ->and($twins[0]['already_paid'])->toBeTrue()->and($twins[0]['can_link'])->toBeTrue();

    $this->postJson("/api/packages/{$package['id']}/link-bill", ['invoice_id' => $hand])->assertOk()->assertJsonPath('paid', true);

    expect(payBill($package['invoice_id'])->status)->toBe('VOID')->and(payDueIds())->toBe([]);
    $row = collect($this->getJson('/api/packages')->json('packages'))->firstWhere('id', $package['id']);
    expect($row['invoice_id'])->toBe($hand);
    // Linked now: nothing left to ask.
    $this->getJson('/api/packages/bill-twins?invoice_ids[]='.$hand)->assertOk()->assertJsonPath('twins', []);
});

it('warns from the hand-made side too: the package is waiting, or was just paid the same amount', function () {
    $package = payOpenPackage($this->yusuf, 60000);
    $hand = payHandBill(['payer_name' => 'يوسف'], 60000);
    $twins = fn (): array => $this->getJson('/api/packages/bill-twins?invoice_ids[]='.$hand)->assertOk()->json('twins');

    expect($twins()[0]['asked_on'])->toBe('HAND_MADE')->and($twins()[0]['package']['id'])->toBe($package['id'])
        ->and($twins()[0]['already_paid'])->toBeFalse()->and($twins()[0]['can_link'])->toBeTrue();

    payRecord($package['invoice_id'])->assertOk();
    expect($twins()[0]['already_paid'])->toBeTrue()->and($twins()[0]['can_link'])->toBeFalse();
    $this->postJson("/api/packages/{$package['id']}/link-bill", ['invoice_id' => $hand])->assertStatus(422);
});

it('does not warn about an old hand-made bill, another currency, or another child', function () {
    payHandBill(['student_id' => $this->maryam], 60000);
    $this->postJson('/api/invoices/quick', ['student_id' => $this->yusuf, 'amount_minor' => 60000, 'currency' => 'USD', 'description' => 'x'])->assertCreated();
    payHandBill(['student_id' => $this->yusuf], 60000);
    Carbon::setTestNow('2026-07-20 12:00:00');
    $package = payOpenPackage($this->yusuf, 60000, ['starts_on' => '2026-07-20']);

    $this->getJson('/api/packages/bill-twins?invoice_ids[]='.$package['invoice_id'])->assertOk()->assertJsonPath('twins', []);
});

it('never points a Super Admin inside one academy at the same name in another', function () {
    $hand = payHandBill(['payer_name' => 'يوسف'], 60000);
    $other = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id')]);
    $namesake = $this->createStudent($other, null, ['full_name' => 'يوسف']);
    Sanctum::actingAs($this->makeUser($other, 'ACADEMY_OWNER', ['email' => 'owner-other-'.uniqid().'@test.local']));
    payOpenPackage($namesake, 60000);

    $admin = $this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-pay-'.uniqid().'@test.local']);
    Sanctum::actingAs($admin);
    $this->withHeader('Origin', 'http://localhost:3000')->withSession(['entered_academy_id' => $this->academy])
        ->getJson('/api/packages/bill-twins?invoice_ids[]='.$hand)->assertOk()->assertJsonPath('twins', []);
});

it('will not replace a package bill that also carries an earlier block\'s extra minutes', function () {
    $package = payOpenPackage($this->yusuf, 60000);
    $hand = payHandBill(['student_id' => $this->yusuf], 60000);
    $this->asAcademy($this->academy);
    DB::table('lesson_packages')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $this->yusuf, 'label' => 'سابقة', 'minutes_total' => 480,
        'minutes_consumed' => 480, 'minutes_overdrawn' => 30, 'price_minor' => 60000, 'currency' => 'EGP', 'hourly_rate_minor' => 7500,
        'bill_timing' => 'ON_START', 'status' => 'COMPLETED', 'sequence_no' => 9, 'starts_on' => '2026-05-01', 'overdraft_invoice_id' => $package['invoice_id'],
        'created_at' => now(), 'updated_at' => now(),
    ]);
    expect(LessonPackages::billCarriesOthers($package['invoice_id'], $package['id']))->toBeTrue();
    $this->clearTenantContext();

    $this->postJson("/api/packages/{$package['id']}/link-bill", ['invoice_id' => $hand])->assertStatus(422);
    expect(payBill($package['invoice_id'])->status)->toBe('OPEN');
});

// ── The invoices page ────────────────────────────────────────────────────────

it('counts and lists last month\'s unpaid bills as late, in both lists', function () {
    $this->asAcademy($this->academy);
    $auto = function (int $month, int $total, int $paid = 0, string $status = 'OPEN'): string {
        $id = (string) Str::uuid();
        DB::table('invoices')->insert([
            'id' => $id, 'academy_id' => $this->academy, 'kind' => 'AUTO', 'student_id' => $this->yusuf, 'period_year' => 2026, 'period_month' => $month,
            'status' => $status, 'currency' => 'EGP', 'subtotal_minor' => $total, 'total_minor' => $total, 'amount_paid_minor' => $paid,
            'public_token' => 'tok-'.Str::random(20), 'created_at' => now(), 'updated_at' => now(),
        ]);

        return $id;
    };
    $may = $auto(5, 30000, 10000, 'PARTIALLY_PAID');
    $june = $auto(6, 20000);
    $auto(4, 50000, 50000, 'PAID');
    $this->clearTenantContext();
    $hand = payHandBill(['student_id' => $this->yusuf], 5000);

    $list = fn (string $query): array => collect($this->getJson("/api/invoices?{$query}")->assertOk()->json('rows'))->pluck('id')->sort()->values()->all();
    expect($list('filter[source]=lessons&filter[status]=OWING'))->toBe(collect([$may, $june])->sort()->values()->all())
        ->and($list('filter[source]=lessons&filter[late]=1'))->toBe([$may])
        ->and($list('filter[source]=hand&filter[late]=1'))->toBe([]);

    $summary = $this->getJson('/api/invoices/summary?source=lessons')->assertOk()->json();
    expect($summary['counts']['owing'])->toBe(2)->and($summary['counts']['late'])->toBe(1)
        ->and($summary['money'][0]['due_minor'])->toBe(40000)->and($summary['money'][0]['late_minor'])->toBe(20000);

    // A day on, the hand-made one is past its time as well.
    Carbon::setTestNow('2026-06-13 12:00:00');
    expect($list('filter[source]=hand&filter[late]=1'))->toBe([$hand])
        ->and($this->getJson('/api/invoices/summary?source=hand')->json('counts.late'))->toBe(1)
        // The numbers on the two tabs, only for the page that asks.
        ->and($this->getJson('/api/invoices/follow-up?late=1')->assertOk()->json('late'))->toBe(['hand' => 1, 'lessons' => 1])
        ->and($this->getJson('/api/invoices/follow-up')->json())->not->toHaveKey('late');
});
