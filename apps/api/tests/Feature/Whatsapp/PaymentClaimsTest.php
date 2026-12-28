<?php

declare(strict_types=1);

use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
use App\Services\Crm\InboxAlerts;
use App\Services\ModuleBilling;
use Carbon\CarbonImmutable;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * تحويلات الواتساب (part of `whatsapp.desks`): a customer sends the transfer's screenshot to a read
 * number; the bill is marked paid when nothing is left to judgement, and the payments desk is
 * asked otherwise. The gateway and Claude are stand-ins. What is under test is the judgement:
 * which receipts record themselves, on which bill, with which method, and which ones wait for a
 * person. The clock starts at 15:00 in Cairo (13:00 UTC).
 */
final class ReceiptClaude implements Claude
{
    /** @var list<array<string, mixed>|Throwable> */
    public array $readings = [];

    /** @var list<array{model: string, text: string, pictures: int}> */
    public array $calls = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        $content = $messages[0]['content'];
        $this->calls[] = [
            'model' => $model, 'text' => (string) $content[0]['text'],
            'pictures' => count(array_filter($content, fn (array $b): bool => $b['type'] === 'image')),
        ];
        $next = array_shift($this->readings) ?? throw new RuntimeException('ReceiptClaude ran out of readings.');
        if ($next instanceof Throwable) {
            throw $next;
        }

        return new ClaudeReply('tool_use', [], '', [['id' => 'call_1', 'name' => 'record_payment', 'input' => $next]], 2400, 90);
    }
}

beforeEach(function () {
    Storage::fake('local');
    Carbon::setTestNow('2026-11-03 13:00:00');
    config()->set('services.whatsapp_gateway.webhook_secret', 'webhook-secret-for-tests');
    config()->set('services.whatsapp_gateway.base_url', 'http://gateway.test');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: [
        'timezone' => 'Africa/Cairo', 'default_currency' => 'EGP',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ], modules: ['MANAGEMENT', 'WHATSAPP']);
    giveWhatsAppToken($this->academy, 'tok-own');
    paySwitch($this->academy, true);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-pay@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Mona Teacher', 'phone' => '+201000000077']);
    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'أم يوسف', 'whatsapp_phone' => '+201001112223']);
    $this->yusuf = $this->createStudent($this->academy, $this->parent, ['full_name' => 'يوسف']);
    // The conversations are not read for the sales page here: only for payments.
    DB::table('crm_settings')->upsert([['academy_id' => $this->academy, 'delays' => '{}', 'inbox' => json_encode(['ai' => false, 'alerts' => false, 'report' => false])]], ['academy_id'], ['inbox']);
    $this->clearTenantContext();

    $this->sent = [];      // every message handed to the gateway: token, to, text
    $this->created = [];   // sessions the gateway was asked to make
    $this->pictures = [];  // what the gateway still holds, by message id
    $token = fn (HttpRequest $r): string => str_replace('Bearer ', '', (string) ($r->header('Authorization')[0] ?? ''));
    Http::fake([
        'gateway.test/sessions' => function (HttpRequest $r) {
            $this->created[] = $r->data();
            $n = count($this->created);

            return Http::response(['sessionId' => 'pay-sess-'.$n, 'token' => ($r['send'] ?? false) ? 'tok-line-'.$n : null], 201);
        },
        'gateway.test/sessions/*/media/*' => function (HttpRequest $r) {
            $id = rawurldecode(basename($r->url()));

            return isset($this->pictures[$id])
                ? Http::response(['mime' => 'image/jpeg', 'data' => base64_encode($this->pictures[$id])], 200)
                : Http::response(['error' => 'media_gone'], 404);
        },
        'gateway.test/sessions/*/qr' => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR'], 200),
        'gateway.test/sessions/*/status' => Http::response(['state' => 'qr'], 200),
        'gateway.test/sessions/*' => Http::response(['ok' => true], 200),
        '*/api/status' => Http::response(['status' => 'CONNECTED', 'queueDepth' => 0, 'sentToday' => 0, 'dailyCap' => 500], 200),
        '*/api/groups' => Http::response(['groups' => [
            ['id' => '500-5@g.us', 'subject' => 'المدفوعات', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
        ]], 200),
        '*/api/messages/*' => Http::response(['state' => 'sent'], 200),
        '*/api/send-message' => function (HttpRequest $r) use ($token) {
            $this->sent[] = ['token' => $token($r), 'to' => (string) $r['to'], 'text' => (string) $r['text']];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
    ]);
    $this->claude = new ReceiptClaude;
    app()->instance(Claude::class, $this->claude);
    Sanctum::actingAs($this->owner);

    // The payments desk: its own sending number, its group, and the switch on.
    $send = $this->postJson('/api/whatsapp-desks/numbers', ['kind' => 'SEND', 'name' => 'رقم المدفوعات'])->assertCreated()->json('id');
    $this->postJson("/api/whatsapp-desks/numbers/SEND/{$send}/connect")->assertOk();
    payHook('connection.update', ['lineId' => $send, 'state' => 'CONNECTED', 'phoneJid' => '201555000111:3@s.whatsapp.net'], 'pay-sess-1');
    $this->sendLine = $send;
    payDesk(['enabled' => true, 'mode' => 'AUTO']);
    $this->postJson('/api/whatsapp-desks/PAYMENTS/targets', ['type' => 'group', 'jid' => '500-5@g.us', 'events' => [], 'notices' => ['WA_PAYMENTS']])->assertCreated();
    // The supervision's phone, read only: families write here.
    [$this->line, $this->session] = payRead('SUPERVISION', 'موبايل الإشراف');
});

afterEach(fn () => Carbon::setTestNow());

function paySwitch(string $academyId, bool $on): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    app(ModuleBilling::class)->setDisabledFeatures($academyId, 'WHATSAPP', [], $on ? ['whatsapp.desks'] : []);
    test()->clearTenantContext();
}

function payDesk(array $payments): void
{
    test()->putJson('/api/whatsapp-desks/PAYMENTS', ['send_line_id' => test()->sendLine, 'payments' => $payments])->assertOk();
}

function payHook(string $event, array $data, string $sessionId): void
{
    test()->clearTenantContext();
    $body = json_encode(['event' => $event, 'academyId' => test()->academy, 'sessionId' => $sessionId, 'data' => $data]);
    test()->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
    ], $body)->assertOk();
    Sanctum::actingAs(test()->owner);
}

/** A read-only number of a desk, linked and connected. @return array{0: string, 1: string} */
function payRead(string $desk, string $name): array
{
    $id = test()->postJson('/api/whatsapp-desks/numbers', ['kind' => 'READ', 'name' => $name, 'desk' => $desk])->assertCreated()->json('id');
    test()->postJson("/api/whatsapp-desks/numbers/READ/{$id}/connect")->assertOk();
    $session = 'pay-sess-'.count(test()->created);
    payHook('connection.update', ['lineId' => $id, 'state' => 'CONNECTED', 'phoneJid' => '20100000005'.count(test()->created).'@s.whatsapp.net'], $session);
    test()->enterAcademyAsSuperAdmin(test()->academy);
    DB::table('crm_inbox_lines')->where('id', $id)->update(['created_at' => '2026-11-03 12:00:00+00']);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return [$id, $session];
}

/** A customer's words on a read number. */
function paySays(string $phone, string $text, string $id, string $at = '2026-11-03T13:00:00Z', ?array $on = null): void
{
    [$line, $session] = $on ?? [test()->line, test()->session];
    payHook('chat.message', [
        'lineId' => $line, 'msgId' => $id, 'fromMe' => false, 'phone' => $phone, 'lid' => null, 'name' => 'عميل',
        'kind' => 'text', 'text' => $text, 'sentAt' => $at,
    ], $session);
}

/** A customer's picture on a read number; `$bytes` is what the gateway still holds of it (null: gone). */
function paySends(string $phone, string $id, ?string $bytes, string $at = '2026-11-03T13:00:10Z', ?array $on = null, string $caption = ''): void
{
    [$line, $session] = $on ?? [test()->line, test()->session];
    if ($bytes !== null) {
        test()->pictures = [...test()->pictures, $id => $bytes];
    }
    payHook('chat.message', [
        'lineId' => $line, 'msgId' => $id, 'fromMe' => false, 'phone' => $phone, 'lid' => null, 'name' => 'عميل',
        'kind' => 'image', 'text' => $caption, 'hasMedia' => true, 'sentAt' => $at,
    ], $session);
}

/** What Claude will say it read. */
function payReads(array $reading = []): void
{
    $claude = test()->claude;
    $claude->readings[] = $reading + [
        'verdict' => 'RECEIPT', 'amount' => 450, 'currency' => 'EGP', 'method' => 'INSTAPAY', 'reference' => 'IP-778812',
        'paid_on' => '2026-11-03', 'clear' => true, 'receipt_picture' => 1, 'note' => 'InstaPay transfer to the academy',
    ];
}

function paySweep(string $at = '2026-11-03 13:02:00'): int
{
    Carbon::setTestNow($at);
    test()->clearTenantContext();
    $done = app(InboxAlerts::class)->sweep(CarbonImmutable::parse($at.'+00'));
    Sanctum::actingAs(test()->owner);

    return (int) ($done[test()->academy]['payments'] ?? 0);
}

function payRows(string $table, array $where = []): Collection
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->orderBy('created_at')->get();
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $rows;
}

/** A bill the family still owes. */
function payBill(int $total = 45000, array $overrides = []): string
{
    [$id] = test()->createInvoice(test()->academy, test()->parent, $overrides + ['status' => 'CLOSED', 'total_minor' => $total, 'period_month' => 10]);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $id;
}

function payInvoice(string $id): object
{
    return payRows('invoices', ['id' => $id])->sole();
}

// ── recorded by itself ───────────────────────────────────────────────────────

it('marks the bill paid from a clear receipt, writes how it was paid, keeps the picture, and tells the payments group', function () {
    $bill = payBill(45000);
    paySays('201001112223', 'السلام عليكم تم التحويل', 'W-1');
    paySends('201001112223', 'W-2', 'jpeg-bytes-of-the-receipt');
    payReads();

    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('PENDING')->desk->toBe('SUPERVISION')->guardian_id->toBe($this->parent);
    // Not while they are still writing.
    expect(paySweep('2026-11-03 13:00:30'))->toBe(0);
    expect($this->claude->calls)->toBe([]);
    expect(paySweep())->toBe(1);

    $invoice = payInvoice($bill);
    expect($invoice)->status->toBe('PAID')->payment_method->toBe('BANK_TRANSFER')->payment_reference->toBe('IP-778812');
    expect((int) $invoice->amount_paid_minor)->toBe(45000);
    expect($invoice->payment_reason)->toContain('واتساب')->toContain('إنستاباي');
    expect($invoice->paid_at)->not->toBeNull();
    expect(Storage::disk('local')->get((string) $invoice->payment_proof_path))->toBe('jpeg-bytes-of-the-receipt');

    $claim = payRows('whatsapp_payment_claims')->sole();
    expect($claim)->status->toBe('RECORDED')->method->toBe('INSTAPAY')->reference->toBe('IP-778812')->currency->toBe('EGP');
    expect((int) $claim->amount_minor)->toBe(45000);
    expect(json_decode($claim->invoice_ids, true))->toBe([$bill]);
    expect($claim->alerted_at)->not->toBeNull();

    // The model saw the conversation and the one picture; the call is on the academy's meter.
    expect($this->claude->calls)->toHaveCount(1);
    expect($this->claude->calls[0])->pictures->toBe(1);
    expect($this->claude->calls[0]['text'])->toContain('تم التحويل')->toContain('picture #1');
    expect(payRows('ai_usage')->sole())->feature->toBe('wa_payments');

    // The payments group hears of it from the desk's own number; the customer hears nothing.
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-line-1', 'to' => '500-5@g.us']);
    expect($this->sent[0]['text'])->toContain('تم تسجيله')->toContain('450 EGP')->toContain('إنستاباي')->toContain('IP-778812')->toContain('أم يوسف')->toContain('موبايل الإشراف');

    $audit = payRows('audit_log', ['action' => 'invoice.marked_paid'])->sole();
    expect(json_decode($audit->after, true))->toMatchArray(['via' => 'whatsapp', 'status' => 'PAID', 'has_payment_proof' => true]);

    $home = $this->getJson('/api/whatsapp-desks')->assertOk()->json();
    expect(collect($home['desks'])->firstWhere('desk', 'PAYMENTS')['payments'])->toBe(['enabled' => true, 'mode' => 'AUTO']);
    expect($home['claims'])->toHaveCount(1);
    expect($home['claims'][0])->toMatchArray(['status' => 'RECORDED', 'payer' => 'GUARDIAN', 'payer_name' => 'أم يوسف', 'amount_minor' => 45000, 'method' => 'INSTAPAY', 'has_proof' => true]);
    expect($home['claims'][0]['recorded_on'][0])->toContain('أم يوسف')->toContain('10/2026');
});

it('pays every open bill when the transfer is exactly all the family owes, and a wallet stays a wallet in the note', function () {
    $october = payBill(30000);
    $november = payBill(20000, ['period_month' => 11, 'status' => 'OPEN']);
    paySends('201001112223', 'W-1', 'receipt-500', caption: 'ايصال الدفع');
    payReads(['amount' => 500, 'method' => 'WALLET', 'reference' => null]);

    expect(paySweep())->toBe(1);
    expect(payInvoice($october))->status->toBe('PAID')->payment_method->toBe('OTHER');
    expect(payInvoice($october)->payment_reason)->toContain('محفظة');
    expect(payInvoice($november))->status->toBe('PAID');
    expect(json_decode(payRows('whatsapp_payment_claims')->sole()->invoice_ids, true))->toEqualCanonicalizing([$october, $november]);
});

it('pays one bill out of several when the amount is that bill\'s, and leaves the other alone', function () {
    $october = payBill(30000);
    $november = payBill(20000, ['period_month' => 11]);
    paySends('201001112223', 'W-1', 'receipt-200', caption: 'تم الدفع');
    payReads(['amount' => 200]);

    paySweep();
    expect(payInvoice($november))->status->toBe('PAID');
    expect(payInvoice($october))->status->toBe('CLOSED');
    expect((int) payInvoice($october)->amount_paid_minor)->toBe(0);
});

it('pays what is left of a part-paid bill', function () {
    $bill = payBill(45000, ['status' => 'PARTIALLY_PAID', 'amount_paid_minor' => 15000]);
    paySends('201001112223', 'W-1', 'receipt-300', caption: 'باقي الاشتراك');
    payReads(['amount' => 300, 'method' => 'BANK_TRANSFER']);

    paySweep();
    expect(payInvoice($bill))->status->toBe('PAID');
    expect((int) payInvoice($bill)->amount_paid_minor)->toBe(45000);
});

it('writes a receipt on an academy kept by receipts: InstaPay stays InstaPay, with its reference and picture', function () {
    $this->enterAcademyAsSuperAdmin($this->academy);
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['accounting']);
    DB::table('students')->where('id', $this->yusuf)->update(['status' => 'REGULAR']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/groups', [
        'name' => 'English A1', 'teacher_id' => $this->teacher, 'start_date' => '2026-11-01',
        'slots' => [['weekday' => 1, 'start_time_local' => '17:00', 'duration_minutes' => 60]],
        'billing_mode' => 'MONTHLY', 'price_minor' => 45000, 'currency' => 'EGP', 'student_ids' => [$this->yusuf],
    ])->assertCreated();
    $bill = payRows('invoices')->sole();
    expect((int) $bill->total_minor - (int) $bill->amount_paid_minor)->toBe(45000);

    paySends('201001112223', 'W-1', 'instapay-screenshot', caption: 'تم التحويل انستا باي');
    payReads();
    expect(paySweep())->toBe(1);

    $receipt = payRows('receipts')->sole();
    expect($receipt)->method->toBe('INSTAPAY')->reference->toBe('IP-778812')->guardian_id->toBe($this->parent);
    expect((int) $receipt->amount_minor)->toBe(45000);
    expect($receipt->note)->toContain('واتساب');
    expect(Storage::disk('local')->get((string) $receipt->proof_path))->toBe('instapay-screenshot');
    expect((int) payInvoice($bill->id)->amount_paid_minor)->toBe(45000);
    expect(payRows('whatsapp_payment_claims')->sole()->status)->toBe('RECORDED');
    expect($this->sent[0]['text'])->toContain('تم تسجيله');

    // The same family's next receipt has nothing left to pay: a person is asked.
    paySends('201001112223', 'W-2', 'another', '2026-11-03T13:10:00Z', caption: 'تم التحويل');
    payReads(['reference' => 'IP-999']);
    paySweep('2026-11-03 13:12:00');
    expect(payRows('whatsapp_payment_claims', ['status' => 'REVIEW'])->sole()->reason)->toBe('NO_BILL');
    expect(payRows('receipts'))->toHaveCount(1);
});

// ── left to the payments desk ────────────────────────────────────────────────

it('asks the payments desk instead of guessing', function (string $reason, Closure $arrange, string $says) {
    $bill = payBill(45000);
    $arrange();
    paySweep();

    expect(payInvoice($bill))->status->toBe('CLOSED');
    expect((int) payInvoice($bill)->amount_paid_minor)->toBe(0);
    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('REVIEW')->reason->toBe($reason);
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-line-1', 'to' => '500-5@g.us']);
    expect($this->sent[0]['text'])->toContain('يحتاج من يسجله')->toContain($says)->toContain('/whatsapp');
})->with([
    'the amount is no bill\'s' => ['AMOUNT_MISMATCH', function () {
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads(['amount' => 400]);
    }, 'لا يطابق'],
    'two bills of the same amount' => ['SEVERAL_BILLS', function () {
        payBill(45000, ['period_month' => 11]);
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads();
    }, 'أكثر من فاتورة'],
    'another currency than the bill\'s' => ['NO_BILL', function () {
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads(['currency' => 'USD']);
    }, 'لا توجد فاتورة'],
    'a number the academy does not know' => ['UNKNOWN_PAYER', function () {
        paySends('201999999999', 'W-1', 'r', caption: 'حولت الاشتراك');
        payReads();
    }, 'غير مسجَّل'],
    'a receipt that cannot be read with certainty' => ['UNCLEAR', function () {
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads(['clear' => false]);
    }, 'غير واضح'],
    'a transfer that is still pending on the receipt' => ['UNCLEAR', function () {
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads(['amount' => null, 'clear' => false]);
    }, 'لم يُقرأ'],
    'words and no receipt' => ['NO_RECEIPT', function () {
        paySays('201001112223', 'حولت لكم المبلغ على انستا باي', 'W-1');
        payReads(['verdict' => 'SAYS_PAID', 'amount' => 450, 'receipt_picture' => null]);
    }, 'لم يرسل إيصالًا'],
    'a picture the gateway no longer holds' => ['UNREADABLE', function () {
        paySays('201001112223', 'تم التحويل', 'W-1');
        paySends('201001112223', 'W-2', null);
        payReads(['verdict' => 'SAYS_PAID', 'amount' => null, 'receipt_picture' => null]);
    }, 'تعذّر فتح الصورة'],
    'an old receipt' => ['OLD_RECEIPT', function () {
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads(['paid_on' => '2026-10-01']);
    }, 'قديم'],
    'a receipt with no date on it' => ['NO_DATE', function () {
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads(['paid_on' => '']);
    }, 'بلا تاريخ'],
    'the desk records by hand' => ['ASK', function () {
        payDesk(['enabled' => true, 'mode' => 'ASK']);
        paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
        payReads();
    }, 'التسجيل التلقائي موقوف'],
]);

it('never calls a picture a receipt when the model was shown none', function () {
    payBill(45000);
    paySays('201001112223', 'تم التحويل', 'W-1');
    payReads(['verdict' => 'RECEIPT', 'receipt_picture' => 1]); // it "read" a receipt out of words

    paySweep();
    expect($this->claude->calls[0])->pictures->toBe(0);
    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('REVIEW')->reason->toBe('NO_RECEIPT');
});

it('sends a new customer\'s receipt on the sales number to the payments desk, with a note on the lead', function () {
    $sales = payRead('SALES', 'موبايل مي');
    paySays('201777000111', 'عايز اشترك في الباقة', 'S-1', '2026-11-03T12:58:00Z', $sales);
    $lead = payRows('crm_leads')->sole();
    paySends('201777000111', 'S-2', 'new-client-receipt', on: $sales);
    payReads(['amount' => 600]);

    // No word about paying in the picture's own message: it is looked at because money was in the air.
    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('PENDING')->desk->toBe('SALES')->lead_id->toBe($lead->id);
    paySweep();

    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('REVIEW')->reason->toBe('NEW_CLIENT');
    expect($this->sent[0]['text'])->toContain('عميل جديد')->toContain('600 EGP')->toContain('موبايل مي');
    // The rep sees it on the lead; the lead's own payment is still hers to confirm.
    $note = payRows('crm_lead_activities', ['lead_id' => $lead->id])->first(fn (object $e): bool => str_contains((string) $e->body, 'واتساب'));
    expect($note)->not->toBeNull();
    expect($note->body)->toContain('600 EGP');
    expect(payRows('crm_leads')->sole()->payment_state)->toBe($lead->payment_state);

    $claim = $this->getJson('/api/whatsapp-desks')->json('claims.0');
    expect($claim)->toMatchArray(['status' => 'REVIEW', 'payer' => 'LEAD', 'reason' => 'NEW_CLIENT', 'bills' => []]);
});

// ── a person's answer ────────────────────────────────────────────────────────

it('lets the desk open the receipt and record it on a bill, or say it is done', function () {
    $bill = payBill(45000);
    paySends('201001112223', 'W-1', 'receipt-of-400', caption: 'تم التحويل');
    payReads(['amount' => 400, 'method' => 'CASH', 'reference' => null]);
    paySweep();

    $claim = $this->getJson('/api/whatsapp-desks')->assertOk()->json('claims.0');
    expect($claim)->toMatchArray(['status' => 'REVIEW', 'reason' => 'AMOUNT_MISMATCH', 'amount_minor' => 40000, 'has_proof' => true]);
    expect($claim['bills'])->toHaveCount(1);
    expect($claim['bills'][0])->toMatchArray(['id' => $bill, 'remaining_minor' => 45000, 'currency' => 'EGP', 'period' => '2026-10']);

    expect($this->get("/api/whatsapp-desks/claims/{$claim['id']}/proof")->assertOk()->streamedContent())->toBe('receipt-of-400');

    // A paid bill, or somebody else's, is not a place to put it.
    $this->postJson("/api/whatsapp-desks/claims/{$claim['id']}/record", ['invoice_id' => (string) Str::uuid()])->assertStatus(422);
    $this->postJson("/api/whatsapp-desks/claims/{$claim['id']}/record", ['invoice_id' => $bill])->assertOk();

    $invoice = payInvoice($bill);
    expect($invoice)->status->toBe('PARTIALLY_PAID')->payment_method->toBe('CASH');
    expect((int) $invoice->amount_paid_minor)->toBe(40000);
    expect(Storage::disk('local')->get((string) $invoice->payment_proof_path))->toBe('receipt-of-400');
    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('RECORDED')->resolved_by->toBe((string) $this->owner->id);

    // Answered once.
    $this->postJson("/api/whatsapp-desks/claims/{$claim['id']}/record", ['invoice_id' => $bill])->assertNotFound();
    $this->postJson("/api/whatsapp-desks/claims/{$claim['id']}/dismiss", ['done' => true])->assertNotFound();
});

it('closes a waiting payment as done or as not a payment, and never records more than the bill owes', function () {
    $bill = payBill(45000);
    paySends('201001112223', 'W-1', 'r1', caption: 'تم التحويل');
    payReads(['amount' => 900, 'reference' => 'A-1']);
    paySweep();
    $first = $this->getJson('/api/whatsapp-desks')->json('claims.0.id');
    $this->postJson("/api/whatsapp-desks/claims/{$first}/dismiss", ['done' => false])->assertOk();
    expect(payRows('whatsapp_payment_claims')->sole()->status)->toBe('DISMISSED');
    expect($this->getJson('/api/whatsapp-desks')->json('claims'))->toBe([]);

    paySends('201001112223', 'W-2', 'r2', '2026-11-03T13:10:00Z', caption: 'تم التحويل');
    payReads(['amount' => 900, 'reference' => 'A-2']);
    paySweep('2026-11-03 13:12:00');
    $second = $this->getJson('/api/whatsapp-desks')->json('claims.0.id');
    $this->postJson("/api/whatsapp-desks/claims/{$second}/record", ['invoice_id' => $bill])->assertOk();
    expect(payInvoice($bill))->status->toBe('PAID');
    expect((int) payInvoice($bill)->amount_paid_minor)->toBe(45000);
});

it('keeps recording a payment to who may mark a bill paid', function () {
    payBill(45000);
    paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
    payReads(['amount' => 400]);
    paySweep();
    $claim = payRows('whatsapp_payment_claims')->sole()->id;

    Sanctum::actingAs($this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-pay@test.local']));
    $this->getJson('/api/whatsapp-desks')->assertForbidden();
    $this->postJson("/api/whatsapp-desks/claims/{$claim}/dismiss", ['done' => true])->assertForbidden();
    $this->get("/api/whatsapp-desks/claims/{$claim}/proof")->assertForbidden();
});

it('stops asking once the family has paid some other way', function () {
    $bill = payBill(45000);
    paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
    payReads(['amount' => 400]);
    paySweep();
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('whatsapp_payment_claims')->update(['created_at' => '2026-11-03 12:00:00+00']);
    DB::table('invoices')->where('id', $bill)->update(['status' => 'PAID', 'amount_paid_minor' => 45000, 'payment_method' => 'CASH', 'paid_at' => now()]);
    $this->clearTenantContext();

    paySweep('2026-11-03 13:05:00');
    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('DONE')->reason->toBe('PAID_ELSEWHERE');
});

// ── what is not a payment, and what is the same payment ─────────────────────

it('records one payment once: the same receipt sent again, or to a second number, changes nothing', function () {
    $october = payBill(45000);
    paySends('201001112223', 'W-1', 'the-very-same-picture', caption: 'تم التحويل');
    payReads();
    paySweep();
    expect(payInvoice($october)->status)->toBe('PAID');

    // November's bill is the same amount; the receipt is sent again, to sales this time.
    $november = payBill(45000, ['period_month' => 11]);
    $sales = payRead('SALES', 'موبايل مي');
    paySends('201001112223', 'S-1', 'the-very-same-picture', '2026-11-03T13:10:00Z', $sales, 'الايصال');
    payReads();
    paySweep('2026-11-03 13:12:00');

    expect(payInvoice($november))->status->toBe('CLOSED');
    expect(payRows('whatsapp_payment_claims')->pluck('status', 'reason')->all())->toEqual(['' => 'RECORDED', 'DUPLICATE' => 'IGNORED']);
    expect($this->sent)->toHaveCount(1);

    // A screenshot taken again (other bytes), same reference and amount: still the same payment.
    paySends('201001112223', 'W-9', 'another-screenshot-of-it', '2026-11-03T13:20:00Z', caption: 'وصل التحويل');
    payReads();
    paySweep('2026-11-03 13:22:00');
    expect(payInvoice($november))->status->toBe('CLOSED');
    expect($this->sent)->toHaveCount(1);
});

it('looks at a picture from somebody who owes, and drops it quietly when it is no payment', function () {
    $bill = payBill(45000);
    paySends('201001112223', 'W-1', 'homework-photo');
    payReads(['verdict' => 'NOT_PAYMENT', 'amount' => null, 'receipt_picture' => null]);

    paySweep();
    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('IGNORED');
    expect(payInvoice($bill)->status)->toBe('CLOSED');
    expect($this->sent)->toBe([]);
    expect($this->getJson('/api/whatsapp-desks')->json('claims'))->toBe([]);
});

it('does not look at pictures and chat that have nothing to do with money', function () {
    // Nothing owed, no word about paying: a photo is a photo.
    paySends('201001112223', 'W-1', 'homework-photo');
    paySays('201001112223', 'السلام عليكم، يوسف هيتأخر النهارده', 'W-2');
    // The academy's own teacher is never a payer.
    paySays('201000000077', 'تم التحويل للطالب الجديد', 'W-3');
    // Old history replayed after the number was offline.
    payBill(45000);
    paySends('201001112223', 'W-4', 'old-photo', '2026-11-02T09:00:00Z', caption: 'تم التحويل');

    expect(payRows('whatsapp_payment_claims'))->toHaveCount(0);
    expect(paySweep())->toBe(0);
    expect($this->claude->calls)->toBe([]);
});

it('looks at no more than three silent pictures a day from one conversation', function () {
    payBill(45000);
    foreach ([1, 2, 3, 4] as $n) {
        paySends('201001112223', 'W-'.$n, 'photo-'.$n, "2026-11-03T13:0{$n}:00Z");
        if ($n < 4) {
            payReads(['verdict' => 'NOT_PAYMENT', 'amount' => null, 'receipt_picture' => null]);
            paySweep("2026-11-03 13:0{$n}:50");
        }
    }
    expect(payRows('whatsapp_payment_claims'))->toHaveCount(3);
    expect($this->claude->calls)->toHaveCount(3);

    // A word about paying is always looked at.
    paySays('201001112223', 'ده ايصال التحويل', 'W-5', '2026-11-03T13:06:00Z');
    expect(payRows('whatsapp_payment_claims', ['status' => 'PENDING']))->toHaveCount(1);
});

it('tries again while the model cannot be reached, then asks a person', function () {
    $bill = payBill(45000);
    paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
    foreach ([2, 3, 4, 5] as $minute) {
        $this->claude->readings[] = new AiUnavailable('down');
        expect(paySweep("2026-11-03 13:0{$minute}:00"))->toBe(0);
        expect(payRows('whatsapp_payment_claims')->sole()->status)->toBe('PENDING');
    }
    $this->claude->readings[] = new AiUnavailable('down');
    expect(paySweep('2026-11-03 13:06:00'))->toBe(1);
    expect(payRows('whatsapp_payment_claims')->sole())->status->toBe('REVIEW')->reason->toBe('NOT_READ');
    expect($this->sent[0]['text'])->toContain('تعذّرت القراءة');
    expect(payInvoice($bill)->status)->toBe('CLOSED');
});

it('reads it on the next try when the model is back', function () {
    $bill = payBill(45000);
    paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
    $this->claude->readings[] = new AiUnavailable('down');
    paySweep();
    payReads();
    paySweep('2026-11-03 13:03:00');
    expect(payInvoice($bill)->status)->toBe('PAID');
});

// ── the switch ───────────────────────────────────────────────────────────────

it('does nothing until the payments desk switches it on, and nothing for an academy without the desks', function () {
    payDesk(['enabled' => false, 'mode' => 'AUTO']);
    $bill = payBill(45000);
    paySends('201001112223', 'W-1', 'r', caption: 'تم التحويل');
    expect(payRows('whatsapp_payment_claims'))->toHaveCount(0);

    // Switched on, a claim opens; the feature taken away before the sweep, it is never worked out.
    payDesk(['enabled' => true, 'mode' => 'AUTO']);
    paySends('201001112223', 'W-2', 'r2', caption: 'تم التحويل');
    expect(payRows('whatsapp_payment_claims'))->toHaveCount(1);
    paySwitch($this->academy, false);
    Sanctum::actingAs($this->owner);
    paySweep();
    expect($this->claude->calls)->toBe([]);
    expect(payInvoice($bill)->status)->toBe('CLOSED');
    expect($this->sent)->toBe([]);
    $this->getJson('/api/whatsapp-desks')->assertStatus(402);
});

it('keeps the payments switch on the payments desk only', function () {
    $this->putJson('/api/whatsapp-desks/SALES', ['send_line_id' => null, 'payments' => ['enabled' => true, 'mode' => 'AUTO']])->assertOk();
    $this->putJson('/api/whatsapp-desks/PAYMENTS', ['send_line_id' => $this->sendLine, 'payments' => ['enabled' => true, 'mode' => 'SOMETIMES']])->assertStatus(422);
    $home = $this->getJson('/api/whatsapp-desks')->assertOk()->json('desks');
    expect(collect($home)->firstWhere('desk', 'SALES')['payments'])->toBeNull();
    expect(collect($home)->firstWhere('desk', 'PAYMENTS')['payments'])->toBe(['enabled' => true, 'mode' => 'AUTO']);
    expect(collect($home)->firstWhere('desk', 'PAYMENTS')['notices'] ?? null)->not->toBeNull();
});
