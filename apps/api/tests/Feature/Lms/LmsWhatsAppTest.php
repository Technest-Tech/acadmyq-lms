<?php

declare(strict_types=1);

use App\Support\Lms\BuyerPhone;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as GatewayRequest;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * Order messages from the trainer's own WhatsApp number (App\Services\Lms\LmsWhatsApp).
 *
 * What matters: nothing leaves until the client has WhatsApp, the trainer switched it on and a number
 * is connected; the buyer gets the same facts as in the email; and a gateway in trouble never fails
 * an order or sends a message twice.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Mail::fake();
    Storage::fake('local');

    $this->academy = $this->createAcademy(modules: ['LMS', 'WHATSAPP'], overrides: [
        'client_type' => 'LMS', 'subdomain' => 'wasite', 'name' => 'Noor Academy', 'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'trainer@wasite.test']);

    Sanctum::actingAs($this->owner);
    $courseId = $this->postJson('/api/courses', ['title' => 'Chemistry 101', 'price_minor' => 75000])->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->postJson("/api/courses/{$courseId}/lessons", ['section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body'])->assertCreated();
    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->slug = $this->getJson("/api/courses/{$courseId}")->json('course.slug');
    $this->putJson('/api/courses/payment-methods', [
        'methods' => [['type' => 'INSTAPAY', 'account_number' => 'noor@instapay', 'account_name' => 'Noor Ahmed', 'is_active' => true]],
    ])->assertOk();
    app()['auth']->forgetGuards();
});

function waConnect(): void
{
    $t = test();
    $t->asAcademy($t->academy);
    DB::table('academy_automation_settings')->updateOrInsert(['academy_id' => $t->academy], ['wasender_token' => Crypt::encryptString('trainer-token')]);
    $t->clearTenantContext();
}

function waSwitch(bool $on): void
{
    $t = test();
    Sanctum::actingAs($t->owner);
    $t->putJson('/api/courses/whatsapp-messages', ['enabled' => $on])->assertOk()->assertJson(['enabled' => $on]);
    app()['auth']->forgetGuards();
}

/** A new learner buys the course; returns [order number, their headers]. */
function waOrder(?string $phone = '0100 123 4567', string $email = 'mariam@example.com'): array
{
    $t = test();
    $token = $t->withHeaders(['X-Academy' => 'wasite'])->postJson('/api/learn/auth/register', array_filter([
        'full_name' => 'Mariam Ali', 'email' => $email, 'password' => 'password123', 'phone' => $phone,
    ]))->assertCreated()->json('token');
    $headers = ['X-Academy' => 'wasite', 'Authorization' => "Bearer {$token}"];
    $number = $t->withHeaders($headers)->postJson("/api/learn/courses/{$t->slug}/orders", ['accept_terms' => true])
        ->assertCreated()->json('order.order_number');

    return [$number, $headers];
}

/** @return list<array{to: string, text: string}> */
function waSent(): array
{
    return Http::recorded(fn (GatewayRequest $r) => str_ends_with($r->url(), '/api/send-message'))
        ->map(fn (array $pair) => ['to' => $pair[0]['to'], 'text' => $pair[0]['text']])->values()->all();
}

it('follows an order on WhatsApp, from the trainer\'s number, with where to pay and the answer', function () {
    Http::fake(['*' => Http::response(['data' => ['msgId' => 'wamid.1']], 200)]);
    waConnect();
    waSwitch(true);

    [$number, $headers] = waOrder();
    [$placed] = waSent();
    expect($placed['to'])->toBe('+201001234567')
        ->and($placed['text'])->toStartWith('*Noor Academy*')
        ->toContain($number)->toContain('noor@instapay')->toContain('Noor Ahmed')->toContain('750 ج.م.')
        ->toContain("/orders/{$number}")
        ->not->toContain(':order');
    Http::assertSent(fn (GatewayRequest $r) => $r->hasHeader('Authorization', 'Bearer trainer-token'));

    // A receipt they just uploaded is not news to them.
    $this->withHeaders($headers)->post("/api/learn/orders/{$number}/receipt", ['receipt' => UploadedFile::fake()->image('t.jpg')])->assertCreated();
    expect(waSent())->toHaveCount(1);

    Sanctum::actingAs($this->owner);
    $orderId = $this->getJson('/api/courses/orders')->json('rows.0.id');
    $reject = fn (string $reason) => $this->postJson("/api/courses/orders/{$orderId}/reject", ['reason' => $reason])->assertOk();
    $again = function () use ($headers, $number): void {
        app()['auth']->forgetGuards();
        $this->withHeaders($headers)->post("/api/learn/orders/{$number}/receipt", ['receipt' => UploadedFile::fake()->image('n.jpg')])->assertCreated();
        Sanctum::actingAs($this->owner);
    };

    // Rejected twice for two reasons: two messages, each with its own.
    $reject('The amount does not match.');
    $again();
    $reject('The picture is not clear.');
    $again();
    $this->postJson("/api/courses/orders/{$orderId}/approve")->assertOk();

    $sent = waSent();
    expect($sent)->toHaveCount(4)
        ->and($sent[1]['text'])->toContain('The amount does not match.')
        ->and($sent[2]['text'])->toContain('The picture is not clear.')
        ->and($sent[3]['text'])->toContain('Chemistry 101')->toContain("/watch/{$this->slug}");

    $this->asAcademy($this->academy);
    $log = DB::table('automation_send_log')->get();
    expect($log)->toHaveCount(4)
        ->and($log->pluck('status')->unique()->all())->toBe(['SENT'])
        ->and($log->pluck('automation_type')->unique()->all())->toBe(['LMS'])
        ->and($log->pluck('ref_id')->unique()->all())->toBe([$orderId]);
});

it('leaves a trainer who has WhatsApp in their own workspace', function () {
    Sanctum::actingAs($this->owner);

    // `lms.only` is what the panel draws the studio by; losing it would drop them into the school app.
    expect($this->getJson('/api/auth/me')->assertOk()->json('capabilities'))
        ->toContain('lms')->toContain('lms.only')->toContain('whatsapp.automation');
});

it('says nothing until the trainer switches it on', function () {
    Http::fake();
    waConnect();
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/courses/whatsapp-messages')->assertOk()->assertExactJson(['enabled' => false]);
    app()['auth']->forgetGuards();

    waOrder();
    waSwitch(true);
    waSwitch(false);
    waOrder(email: 'other@example.com');

    Http::assertNothingSent();
});

it('says nothing with no number connected, with no phone, and once WhatsApp leaves the plan', function () {
    Http::fake(['*' => Http::response(['data' => ['msgId' => 'x']], 200)]);
    waSwitch(true);
    waOrder(email: 'a@example.com');
    $this->asAcademy($this->academy);
    expect(DB::table('automation_send_log')->count())->toBe(0);
    $this->clearTenantContext();

    waConnect();
    waOrder(null, 'b@example.com');
    waOrder('12345', 'c@example.com');

    $this->asSuperAdmin();
    DB::table('module_subscriptions')->where('academy_id', $this->academy)->where('module', 'WHATSAPP')->update(['status' => 'PAUSED']);
    $this->clearTenantContext();
    waOrder(email: 'd@example.com');

    expect(waSent())->toBe([]);
});

it('never fails an order because the gateway is down, and does not repeat what may have arrived', function () {
    Http::fake(['*' => Http::response(['error' => 'boom'], 500)]);
    waConnect();
    waSwitch(true);

    [$number] = waOrder();
    expect($number)->not->toBeEmpty()->and(waSent())->toHaveCount(1);
    $this->asAcademy($this->academy);
    expect(DB::table('automation_send_log')->value('status'))->toBe('FAILED');
});

it('keeps the switch to the owner, and to a client that has WhatsApp', function () {
    $teacher = $this->makeUser($this->academy, 'TEACHER', ['email' => 'helper@wasite.test']);
    Sanctum::actingAs($teacher);
    $this->putJson('/api/courses/whatsapp-messages', ['enabled' => true])->assertForbidden();

    $plain = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'plainsite']);
    Sanctum::actingAs($this->makeUser($plain, 'ACADEMY_OWNER', ['email' => 'owner@plainsite.test']));
    $this->getJson('/api/courses/whatsapp-messages')->assertStatus(402);
    $this->putJson('/api/courses/whatsapp-messages', ['enabled' => true])->assertStatus(402);
});

it('reads the number a buyer typed, and gives up on one it cannot be sure of', function (?string $typed, string $currency, ?string $expected) {
    expect(BuyerPhone::e164($typed, $currency))->toBe($expected);
})->with([
    ['01001234567', 'EGP', '+201001234567'],
    ['0100 123-4567', 'EGP', '+201001234567'],
    ['٠١٠٠١٢٣٤٥٦٧', 'EGP', '+201001234567'],
    ['1001234567', 'EGP', '+201001234567'],
    ['201001234567', 'EGP', '+201001234567'],
    ['00201001234567', 'EGP', '+201001234567'],
    ['+20 0100 123 4567', 'EGP', '+201001234567'],
    ['+966 50 123 4567', 'EGP', '+966501234567'],
    ['0501234567', 'SAR', '+966501234567'],
    ['0501234567', 'AED', '+971501234567'],
    ['51234567', 'KWD', '+96551234567'],
    ['0501234567', 'EGP', null],
    ['0223456789', 'EGP', null],
    ['01001234567', 'USD', null],
    ['12345', 'EGP', null],
    ['', 'EGP', null],
    [null, 'EGP', null],
]);
