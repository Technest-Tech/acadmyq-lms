<?php

declare(strict_types=1);

use App\Services\DemoBookings;
use App\Services\Whatsapp\PlatformWhatsApp;
use Illuminate\Foundation\Http\Middleware\ValidateCsrfToken;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * A call or meeting booked on the site: confirmed, reminded about, moved and cancelled, over
 * Acadmyq's own WhatsApp number. Every send here goes to a faked gateway.
 */
beforeEach(function () {
    $this->clearTenantContext();
    RateLimiter::clear('demo-requests');
    config([
        'app.frontend_url' => 'https://site.test',
        'services.wasender.base_url' => 'http://gateway.test',
        'services.whatsapp_gateway.base_url' => 'http://gateway.test',
        'services.whatsapp_gateway.admin_secret' => 'admin',
        'services.whatsapp_gateway.webhook_secret' => 'hook',
    ]);
});

function asAcadmyq(callable $fn): mixed
{
    return PlatformWhatsApp::asPlatform($fn);
}

/** Open half-hours, `$hours` from now, rounded to the half-hour. @return list<int> */
function openDemoTimes(int ...$hours): array
{
    return array_map(function (int $h): int {
        $at = intdiv(time() + $h * 3600, 1800) * 1800 + 1800;
        asAcadmyq(fn () => DB::table('sales_demo_slots')->insert(['starts_at' => gmdate('c', $at)]));

        return $at;
    }, $hours);
}

function linkPlatformNumber(?string $notify = '+201000000009'): void
{
    asAcadmyq(fn () => DB::table('platform_whatsapp')->insert([
        'id' => 1, 'session_id' => 'sess-1', 'token' => Crypt::encryptString('gw-token'), 'state' => 'CONNECTED',
        'phone' => '201000000001', 'notify_phone' => $notify,
    ]));
}

function bookingForm(int $at, array $more = []): array
{
    return array_merge([
        'name' => 'سارة أحمد', 'phone' => '01112223334', 'product' => 'ACADEMY_MANAGEMENT',
        'consent' => true, 'locale' => 'ar', 'slot' => $at, 'way' => 'MEETING',
    ], $more);
}

/** @return list<string> the messages in this status, as "AUDIENCE KIND" */
function bookingMessages(string $status = 'PENDING'): array
{
    return asAcadmyq(fn () => DB::table('demo_booking_messages')->where('status', $status)->get()
        ->map(fn ($m) => $m->audience.' '.$m->kind)->sort()->values()->all());
}

/** @return list<array{to: string, text: string}> what the faked gateway was asked to send */
function bookingTexts(): array
{
    return Http::recorded(fn (Request $r) => str_ends_with($r->url(), '/api/send-message'))
        ->map(fn ($pair) => ['to' => $pair[0]['to'], 'text' => $pair[0]['text']])->values()->all();
}

function fakeBookingGateway(int $status = 200): void
{
    $n = 0;
    Http::fake(['gateway.test/api/send-message' => function () use (&$n, $status) {
        $n++;

        return $status === 200
            ? Http::response(['success' => true, 'data' => ['msgId' => "wa-{$n}"]])
            : Http::response(['message' => 'not connected'], $status);
    }]);
}

it('books the time, gives the visitor a private link and messages both sides once', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    [$at] = openDemoTimes(72);

    $res = $this->postJson('/api/public/demo-requests', bookingForm($at))->assertCreated()->assertJsonPath('booking.whatsapp', true);
    $token = $res->json('booking.token');
    expect(bookingMessages())->toBe(['OFFICE BOOKED', 'OFFICE DAY_BEFORE', 'OFFICE HOUR_BEFORE', 'VISITOR BOOKED', 'VISITOR DAY_BEFORE', 'VISITOR HOUR_BEFORE']);
    expect(bookingTexts())->toBe([]); // Nothing is sent while the visitor waits.

    $this->artisan('demo:booking-messages')->assertSuccessful();
    $this->artisan('demo:booking-messages')->assertSuccessful();

    $sent = collect(bookingTexts());
    expect($sent)->toHaveCount(2);
    $visitor = $sent->firstWhere('to', '+201112223334')['text'];
    $office = $sent->firstWhere('to', '+201000000009')['text'];
    expect($visitor)->toContain('السلام عليكم سارة، معاك Acadmyq.')->toContain('الميتنج')->toContain('بتوقيت القاهرة')
        ->toContain("https://site.test/booking/{$token}")->toContain('لينك الميتنج هيوصلك هنا');
    expect($office)->toContain('حجز جديد: ميتنج مع سارة أحمد')->toContain('+201112223334')
        ->toContain('لسه محطتش لينك الميتنج')->not->toContain($token);

    // The link shows the time and nothing about who booked it.
    $this->getJson("/api/public/demo-bookings/{$token}")->assertOk()
        ->assertJsonStructure(['refresh_after'])->assertJson(['status' => 'BOOKED', 'at' => $at, 'way' => 'MEETING', 'meeting_url' => null]);
    $this->getJson('/api/public/demo-bookings/'.str_repeat('x', 32))->assertNotFound();
});

it('reads a phone the way people type it, and refuses one it cannot dial', function (string $typed, ?string $dialled) {
    expect(DemoBookings::dial($typed))->toBe($dialled);
})->with([
    ['01112223334', '+201112223334'], ['٠١١١٢٢٢٣٣٣٤', '+201112223334'], ['+20 111 222 3334', '+201112223334'],
    ['00201112223334', '+201112223334'], ['201112223334', '+201112223334'], ['+966 50 123 4567', '+966501234567'],
    ['966501234567', '+966501234567'], ['0501234567', null], ['12345', null], ['كلمني', null],
]);

it('asks for a fuller number only when a time is booked', function () {
    [$at] = openDemoTimes(72);
    $this->postJson('/api/public/demo-requests', bookingForm($at, ['phone' => '0501234567']))->assertJsonValidationErrors('phone');
    $this->postJson('/api/public/demo-requests', bookingForm($at, ['phone' => '0501234567', 'slot' => null]))
        ->assertCreated()->assertExactJson(['ok' => true]);
    $this->getJson('/api/public/demo-slots')->assertJsonCount(1, 'slots');
});

it('tells both sides about a request that came without a time, and the visitor only once a day', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    $form = fn (array $more = []) => bookingForm(0, ['slot' => null, 'name' => 'جهاد محمد', 'message' => '[Demo] · ميتنج أونلاين · موقع جديد', ...$more]);
    $this->postJson('/api/public/demo-requests', $form())->assertCreated()->assertExactJson(['ok' => true]);
    expect(bookingMessages())->toBe(['OFFICE REQUEST', 'VISITOR REQUEST']);

    $this->artisan('demo:booking-messages')->assertSuccessful();
    $this->artisan('demo:booking-messages')->assertSuccessful();
    $sent = collect(bookingTexts());
    expect($sent)->toHaveCount(2)
        ->and($sent->firstWhere('to', '+201112223334')['text'])->toBe("السلام عليكم جهاد، معاك Acadmyq.\nوصلنا طلبك، وهنكلمك على الرقم ده.")
        ->and($sent->firstWhere('to', '+201000000009')['text'])->toContain('طلب جديد من الموقع: ميتنج من غير ميعاد')
        ->toContain('الاسم: جهاد محمد')->toContain('+201112223334')->toContain('كتب: موقع جديد');

    // The same number again, typed another way: the office hears of it, the visitor is not messaged twice.
    $this->postJson('/api/public/demo-requests', $form(['phone' => '+20 111 222 3334', 'message' => '[Trial] ']))->assertCreated();
    expect(bookingMessages())->toBe(['OFFICE REQUEST']);
    $this->artisan('demo:booking-messages');
    expect(collect(bookingTexts())->last()['text'])->toContain('طلب جديد من الموقع: حساب تجريبي')->not->toContain('كتب:');

    // A number we cannot dial still reaches the office, as it was typed.
    $this->postJson('/api/public/demo-requests', $form(['phone' => '0501234567']))->assertCreated();
    $this->artisan('demo:booking-messages');
    expect(collect(bookingTexts()))->toHaveCount(4)->last()->text->toContain('0501234567');
});

it('keeps one open booking per number', function () {
    [$a, $b] = openDemoTimes(48, 72);
    $token = $this->postJson('/api/public/demo-requests', bookingForm($a))->assertCreated()->json('booking.token');
    $this->postJson('/api/public/demo-requests', bookingForm($b, ['phone' => '+201112223334']))->assertJsonValidationErrors('booked');
    $this->postJson("/api/public/demo-bookings/{$token}/cancel")->assertOk();
    $this->postJson('/api/public/demo-requests', bookingForm($b))->assertCreated();
});

it('moves a booking, opens the old time again and drops the old reminders', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    [$a, $b] = openDemoTimes(48, 72);
    $token = $this->postJson('/api/public/demo-requests', bookingForm($a))->json('booking.token');
    $this->artisan('demo:booking-messages');

    $this->postJson("/api/public/demo-bookings/{$token}/move", ['at' => $b + 1800])->assertJsonValidationErrors('slot');
    $this->postJson("/api/public/demo-bookings/{$token}/move", ['at' => $b])->assertOk()->assertJsonPath('at', $b);

    $this->getJson('/api/public/demo-slots')->assertJsonCount(1, 'slots')->assertJsonPath('slots.0.at', $a);
    expect(bookingMessages('DROPPED'))->toHaveCount(4);
    expect(bookingMessages())->toBe(['OFFICE DAY_BEFORE', 'OFFICE HOUR_BEFORE', 'OFFICE MOVED', 'VISITOR DAY_BEFORE', 'VISITOR HOUR_BEFORE', 'VISITOR MOVED']);
    $reminder = asAcadmyq(fn () => DB::selectOne("select extract(epoch from next_attempt_at)::bigint as at from demo_booking_messages where status = 'PENDING' and kind = 'HOUR_BEFORE' limit 1"));
    expect((int) $reminder->at)->toBe($b - 3600);
});

it('cancels once, frees the time, and reminds nobody afterwards', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    [$at] = openDemoTimes(72);
    $token = $this->postJson('/api/public/demo-requests', bookingForm($at))->json('booking.token');

    $this->postJson("/api/public/demo-bookings/{$token}/cancel")->assertOk()->assertJsonPath('status', 'CANCELLED');
    $this->postJson("/api/public/demo-bookings/{$token}/cancel")->assertUnprocessable();
    $this->postJson("/api/public/demo-bookings/{$token}/move", ['at' => $at])->assertUnprocessable();

    $this->getJson('/api/public/demo-slots')->assertJsonPath('slots.0.at', $at);
    expect(bookingMessages())->toBe(['OFFICE CANCELLED', 'VISITOR CANCELLED']);
    $this->artisan('demo:booking-messages');
    expect(collect(bookingTexts())->pluck('text')->implode("\n"))->toContain('اتلغى')->toContain('العميل لغى الميعاد')->not->toContain('حجزنا');
});

it('does not send a reminder on top of a confirmation made just before', function () {
    openDemoTimes(1);
    [$soon] = openDemoTimes(5);
    $this->postJson('/api/public/demo-requests', bookingForm($soon))->assertCreated();
    expect(bookingMessages())->toBe(['OFFICE BOOKED', 'OFFICE HOUR_BEFORE', 'VISITOR BOOKED', 'VISITOR HOUR_BEFORE']);
});

it('sends each reminder when it comes due, and drops one that is too late to help', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    [$at] = openDemoTimes(72);
    $this->postJson('/api/public/demo-requests', bookingForm($at, ['locale' => 'en', 'name' => 'Sara Ali', 'way' => 'CALL']));
    $this->artisan('demo:booking-messages');
    asAcadmyq(function () {
        DB::statement("update demo_booking_messages set next_attempt_at = now() - interval '1 minute' where kind = 'DAY_BEFORE'");
        DB::statement("update demo_booking_messages set next_attempt_at = now() - interval '9 minutes', expires_at = now() - interval '1 minute' where kind = 'HOUR_BEFORE'");
    });
    $this->artisan('demo:booking-messages');

    $texts = collect(bookingTexts())->pluck('text');
    expect($texts)->toHaveCount(4);
    expect($texts->implode("\n"))->toContain('Hello Sara, this is Acadmyq.')->toContain('A reminder of your call')->toContain('عندك ميعاد بكرة: مكالمة مع Sara Ali');
    expect(bookingMessages('EXPIRED'))->toHaveCount(2);
});

it('waits for the number to be linked, and retries only what never reached WhatsApp', function () {
    [$at] = openDemoTimes(72);
    fakeBookingGateway(409);
    $this->postJson('/api/public/demo-requests', bookingForm($at))->assertJsonPath('booking.whatsapp', false);
    $this->artisan('demo:booking-messages');
    expect(bookingTexts())->toBe([]);

    linkPlatformNumber(notify: null); // The office has not said where to write yet.
    $this->artisan('demo:booking-messages');
    expect(bookingTexts())->toHaveCount(1);
    $row = asAcadmyq(fn () => DB::table('demo_booking_messages')->where('audience', 'VISITOR')->where('kind', 'BOOKED')->first());
    expect($row->status)->toBe('PENDING')->and($row->attempts)->toBe(1);
    expect(bookingMessages())->toContain('OFFICE BOOKED');
});

it('never sends twice when the answer was lost on the way back', function () {
    linkPlatformNumber(notify: null);
    [$at] = openDemoTimes(72);
    Http::fake(['gateway.test/*' => Http::failedConnection('cURL error 28: timed out')]);
    $this->postJson('/api/public/demo-requests', bookingForm($at));
    $this->artisan('demo:booking-messages');
    expect(bookingMessages('FAILED'))->toBe(['VISITOR BOOKED']);
});

it('never carries a stranger\'s sentence to the number they typed', function () {
    linkPlatformNumber(notify: null);
    fakeBookingGateway();
    [$at] = openDemoTimes(72);
    $this->postJson('/api/public/demo-requests', bookingForm($at, ['name' => 'https://spam.test اضغط هنا', 'message' => 'اكسب فلوس']));
    $this->artisan('demo:booking-messages');
    expect(bookingTexts()[0]['text'])->toStartWith('السلام عليكم، معاك')->not->toContain('spam')->not->toContain('اكسب');
});

it('lets the office see, move, link and cancel bookings', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    [$a, $b] = openDemoTimes(48, 72);
    $this->postJson('/api/public/demo-requests', bookingForm($a));
    $this->artisan('demo:booking-messages');

    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-booking@test.local']));
    $row = $this->getJson('/api/admin/demo-bookings')->assertOk()->assertJsonCount(1, 'bookings')
        ->assertJsonPath('bookings.0.name', 'سارة أحمد')->assertJsonPath('bookings.0.message_status', 'SENT')->json('bookings.0');

    $this->putJson("/api/admin/demo-bookings/{$row['id']}/link", ['url' => 'javascript:alert(1)'])->assertJsonValidationErrors('url');
    $this->putJson("/api/admin/demo-bookings/{$row['id']}/link", ['url' => 'https://meet.test/abc'])->assertOk()
        ->assertJsonPath('bookings.0.meeting_url', 'https://meet.test/abc');
    expect(bookingMessages())->toContain('VISITOR LINK');

    $this->postJson("/api/admin/demo-bookings/{$row['id']}/move", ['at' => $b])->assertOk()->assertJsonPath('bookings.0.at', $b);
    // The office's own change is not news to the office, and its old time does not open again.
    expect(bookingMessages())->toContain('VISITOR MOVED')->not->toContain('OFFICE MOVED')->toContain('OFFICE HOUR_BEFORE');
    $this->getJson('/api/admin/demo-slots')->assertJsonCount(1, 'slots');

    $this->postJson("/api/admin/demo-bookings/{$row['id']}/cancel")->assertOk()->assertJsonCount(0, 'bookings');
    expect(bookingMessages())->toBe(['VISITOR CANCELLED']);
});

it('keeps the bookings and the number away from academies', function () {
    $academy = $this->createAcademy();
    [$at] = openDemoTimes(72);
    $this->postJson('/api/public/demo-requests', bookingForm($at));
    Sanctum::actingAs($this->makeUser($academy, 'ACADEMY_OWNER', ['email' => 'owner-booking@test.local']));
    $this->getJson('/api/admin/demo-bookings')->assertForbidden();
    $this->getJson('/api/admin/platform-whatsapp')->assertForbidden();
    $this->postJson('/api/admin/platform-whatsapp/connect')->assertForbidden();

    linkPlatformNumber();
    $this->asAcademy($academy);
    expect(DB::table('demo_bookings')->count() + DB::table('platform_whatsapp')->count() + DB::table('demo_booking_messages')->count())->toBe(0);
});

it('links the platform number by QR without ever replacing a live one', function () {
    $state = 'qr';
    Http::fake(function (Request $r) use (&$state) {
        return match (true) {
            $r->method() === 'POST' && str_ends_with($r->url(), '/sessions') => Http::response(['sessionId' => 'sess-1', 'token' => 'gw'], 201),
            $r->method() === 'DELETE' => Http::response(['ok' => true]),
            str_ends_with($r->url(), '/qr') => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR']),
            str_ends_with($r->url(), '/api/send-message') => Http::response(['success' => true, 'data' => ['msgId' => 'wa-1']]),
            default => Http::response(['state' => $state, 'phoneJid' => $state === 'connected' ? '201000000001:3@s.whatsapp.net' : null]),
        };
    });
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-wa@test.local']));
    $this->getJson('/api/admin/platform-whatsapp')->assertOk()->assertJsonPath('state', 'disconnected');
    $this->postJson('/api/admin/platform-whatsapp/connect')->assertOk()->assertJsonPath('qr', 'data:image/png;base64,QR');
    $state = 'connected';
    $this->postJson('/api/admin/platform-whatsapp/connect')->assertOk()->assertJsonPath('state', 'connected')->assertJsonPath('phone', '201000000001');
    expect(Http::recorded(fn (Request $r) => $r->method() === 'POST' && str_ends_with($r->url(), '/sessions')))->toHaveCount(1);
    Http::assertSent(fn (Request $r) => $r->method() === 'POST' && $r['academyId'] === PlatformWhatsApp::OWNER);

    $this->postJson('/api/admin/platform-whatsapp/test')->assertOk()->assertJsonPath('sent', false);
    $this->putJson('/api/admin/platform-whatsapp/notify', ['phone' => '123'])->assertJsonValidationErrors('phone');
    $this->putJson('/api/admin/platform-whatsapp/notify', ['phone' => '01000000009'])->assertJsonPath('notify_phone', '+201000000009');
    $this->postJson('/api/admin/platform-whatsapp/test')->assertJsonPath('sent', true);
    $this->postJson('/api/admin/platform-whatsapp/logout')->assertOk()->assertJsonPath('state', 'disconnected')->assertJsonPath('notify_phone', '+201000000009');
});

it('follows the gateway\'s reports about its own number', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    [$at] = openDemoTimes(72);
    $this->postJson('/api/public/demo-requests', bookingForm($at));
    $this->artisan('demo:booking-messages');
    $hook = function (array $body) {
        $json = json_encode($body);

        return $this->call('POST', '/api/internal/wa/webhook', [], [], [], [
            'CONTENT_TYPE' => 'application/json', 'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $json, 'hook'),
        ], $json)->assertOk();
    };
    $state = fn () => asAcadmyq(fn () => DB::table('platform_whatsapp')->value('state'));

    $hook(['event' => 'message.status', 'academyId' => PlatformWhatsApp::OWNER, 'sessionId' => 'sess-1', 'data' => ['msgId' => 'wa-1', 'status' => 'DELIVERED']]);
    $hook(['event' => 'message.status', 'academyId' => PlatformWhatsApp::OWNER, 'sessionId' => 'sess-1', 'data' => ['msgId' => 'wa-2', 'status' => 'FAILED', 'error' => 'not_on_whatsapp']]);
    expect(asAcadmyq(fn () => DB::table('demo_booking_messages')->whereNotNull('delivered_at')->count()))->toBe(1);
    expect(bookingMessages('FAILED'))->toHaveCount(1);

    $hook(['event' => 'connection.update', 'academyId' => PlatformWhatsApp::OWNER, 'sessionId' => 'old', 'data' => ['state' => 'logged_out']]);
    expect($state())->toBe('CONNECTED');
    $hook(['event' => 'connection.update', 'academyId' => PlatformWhatsApp::OWNER, 'sessionId' => 'sess-1', 'data' => ['state' => 'logged_out']]);
    expect($state())->toBe('LOGGED_OUT');
});

it('takes a visitor\'s change without a session cookie', function () {
    // CSRF checks are off under test, so ask the middleware itself what it lets through: the page
    // sends these with no session, and once died on a 419 that no test here could see.
    $except = $this->app->make(ValidateCsrfToken::class)->getExcludedPaths();
    expect(Str::is($except, 'api/public/demo-bookings/abc/move'))->toBeTrue()
        ->and(Str::is($except, 'api/admin/demo-bookings/abc/move'))->toBeFalse();
});

it('delivers a visitor confirmation even with a full batch waiting for an office number', function () {
    linkPlatformNumber(null);
    fakeBookingGateway();
    [$at] = openDemoTimes(72);
    $this->postJson('/api/public/demo-requests', bookingForm($at))->assertCreated();
    asAcadmyq(function () {
        $id = DB::table('demo_bookings')->first()->id;
        DB::statement("insert into demo_booking_messages (booking_id,audience,kind,next_attempt_at,expires_at) select ?, 'OFFICE','BOOKED',now()-interval '2 minutes',now()+interval '1 hour' from generate_series(1,40)", [$id]);
    });
    $this->artisan('demo:booking-messages')->assertSuccessful();
    $this->artisan('demo:booking-messages')->assertSuccessful();
    expect(count(bookingTexts()))->toBe(1);
});

it('keeps a meeting open for thirty minutes but locks changes from the start', function () {
    [$at, $later] = openDemoTimes(24, 48);
    $token = $this->postJson('/api/public/demo-requests', bookingForm($at))->assertCreated()->json('booking.token');
    $endpoint = "/api/public/demo-bookings/$token";
    $id = asAcadmyq(fn () => DB::table('demo_bookings')->first()->id);
    $service = app(DemoBookings::class);
    $service->setLink($id, 'https://meet.test/one');
    $this->travelTo(now()->setTimestamp($at));
    $this->getJson($endpoint)->assertJsonPath('status', 'IN_PROGRESS')->assertJsonPath('refresh_after', 1800);
    $this->postJson($endpoint.'/cancel')->assertJsonValidationErrors('booking');
    $this->postJson($endpoint.'/move', ['at' => $later])->assertJsonValidationErrors('booking');
    $service->setLink($id, 'https://meet.test/two');
    $this->travel(1799)->seconds();
    $this->getJson($endpoint)->assertJsonPath('status', 'IN_PROGRESS')->assertJsonPath('meeting_url', 'https://meet.test/two');
    $this->travel(1)->seconds();
    $this->getJson($endpoint)->assertJsonPath('status', 'PAST')->assertJsonPath('meeting_url', null);
    $this->travelBack();
});

it('lets the office book a demo for somebody who agreed to be messaged, once per open time', function () {
    linkPlatformNumber();
    fakeBookingGateway();
    [$at, $later] = openDemoTimes(72, 96);
    $body = ['name' => 'أكاديمية تجريبية', 'phone' => '01000000088', 'product' => 'ACADEMY_MANAGEMENT', 'way' => 'MEETING', 'at' => $at, 'note' => 'سأل عن التقارير', 'consent' => true];

    $this->postJson('/api/admin/demo-bookings', $body)->assertUnauthorized();
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-office@test.local']));

    $this->postJson('/api/admin/demo-bookings', ['consent' => false] + $body)->assertJsonValidationErrors('consent');
    $this->postJson('/api/admin/demo-bookings', ['phone' => '12345678'] + $body)->assertJsonValidationErrors('phone');
    $this->postJson('/api/admin/demo-bookings', ['at' => $at + 1800 * 500] + $body)->assertJsonValidationErrors('slot');
    expect(asAcadmyq(fn () => DB::table('demo_requests')->count()))->toBe(0);

    $this->postJson('/api/admin/demo-bookings', $body)->assertCreated()
        ->assertJsonPath('bookings.0.at', $at)->assertJsonPath('bookings.0.name', 'أكاديمية تجريبية')->assertJsonPath('bookings.0.phone', '+201000000088');
    expect(asAcadmyq(fn () => (array) DB::table('demo_requests')->first(['source', 'status', 'consent'])))
        ->toBe(['source' => 'office', 'status' => 'CONTACTED', 'consent' => true]);

    // The time is taken, and one number holds one booking.
    $this->postJson('/api/admin/demo-bookings', ['phone' => '01000000077'] + $body)->assertJsonValidationErrors('slot');
    $this->postJson('/api/admin/demo-bookings', ['at' => $later] + $body)->assertJsonValidationErrors('booked');

    $this->artisan('demo:booking-messages')->assertSuccessful();
    expect(count(bookingTexts()))->toBe(2);
});
