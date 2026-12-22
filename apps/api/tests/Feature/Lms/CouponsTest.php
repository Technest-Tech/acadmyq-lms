<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * Coupons and the crossed-out price (docs/lms/v1 V1-10).
 *
 * What these cases defend: the server alone decides what comes off, `price_minor` stays the amount
 * due, an order keeps the discount it was made with, and a use comes back when the order is over.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'name' => 'Noor', 'client_type' => 'LMS', 'subdomain' => 'noor-coupon', 'default_currency' => 'EGP',
        'timezone' => 'Africa/Cairo',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    $this->enterAcademyAsSuperAdmin($this->academy);
    $this->course = couponCourse($this->academy, 'photo', 40000);
    $this->other = couponCourse($this->academy, 'light', 35050);
    DB::table('lms_payment_methods')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'type' => 'INSTAPAY',
        'account_name' => 'Noor', 'account_number' => 'noor@instapay', 'is_active' => true,
    ]);
    $this->clearTenantContext();

    /** Sign a learner up and answer the headers of their requests. */
    $this->learner = function (string $email): array {
        $this->app['auth']->forgetGuards();
        $token = $this->withHeaders(['X-Academy' => 'noor-coupon'])->postJson('/api/learn/auth/register', [
            'full_name' => 'Mona', 'email' => $email, 'phone' => '01000000000',
            'password' => 'secret-pass-1', 'password_confirmation' => 'secret-pass-1',
        ])->assertCreated()->json('token');

        return ['X-Academy' => 'noor-coupon', 'Authorization' => "Bearer {$token}"];
    };
    /** Make a coupon as the trainer. */
    $this->coupon = function (array $data): array {
        $this->app['auth']->forgetGuards();
        $this->flushHeaders();
        Sanctum::actingAs($this->owner);
        $coupon = $this->postJson('/api/courses/coupons', $data)->assertCreated()->json('coupon');
        $this->app['auth']->forgetGuards();

        return $coupon;
    };
    $this->staff = function (): static {
        $this->app['auth']->forgetGuards();
        $this->flushHeaders();
        Sanctum::actingAs($this->owner);

        return $this;
    };
    $this->buy = function (array $headers, ?string $code, string $slug = 'photo') {
        $this->app['auth']->forgetGuards();

        return $this->flushHeaders()->withHeaders($headers)->postJson("/api/learn/courses/{$slug}/orders",
            ['accept_terms' => true] + ($code === null ? [] : ['coupon_code' => $code]));
    };
});

function couponCourse(string $academyId, string $slug, int $price): string
{
    [$id, $section] = [(string) Str::uuid(), (string) Str::uuid()];
    DB::table('courses')->insert(['id' => $id, 'academy_id' => $academyId, 'title' => ucfirst($slug), 'slug' => $slug,
        'status' => 'PUBLISHED', 'published_at' => now(), 'price_minor' => $price, 'checkout_enabled' => true]);
    DB::table('course_sections')->insert(['id' => $section, 'academy_id' => $academyId, 'course_id' => $id, 'title' => 'One', 'position' => 1]);
    DB::table('lessons')->insert(['id' => (string) Str::uuid(), 'academy_id' => $academyId, 'course_id' => $id,
        'section_id' => $section, 'title' => 'First', 'type' => 'TEXT', 'body' => 'Hi', 'position' => 1]);

    return $id;
}

// ── the price before ─────────────────────────────────────────────────────────

it('sends a price before only while it is above the price', function () {
    ($this->staff)()->patchJson("/api/courses/{$this->course}", ['compare_at_minor' => 60000])->assertOk();
    $this->getJson("/api/courses/{$this->course}")->assertJsonPath('course.compare_at_minor', 60000);

    $this->app['auth']->forgetGuards();
    $site = fn () => $this->withHeaders(['X-Academy' => 'noor-coupon']);
    $site()->getJson('/api/learn/courses/photo')->assertJsonPath('course.compare_at_minor', 60000);
    expect(collect($site()->getJson('/api/learn/courses')->json('courses'))->pluck('compare_at_minor', 'slug')->all())
        ->toEqual(['photo' => 60000, 'light' => null]);

    // The price went up past it: the old number stays in the editor and leaves the site.
    ($this->staff)()->patchJson("/api/courses/{$this->course}", ['price_minor' => 60000])->assertOk();
    $this->getJson("/api/courses/{$this->course}")->assertJsonPath('course.compare_at_minor', 60000);
    $this->app['auth']->forgetGuards();
    $site()->getJson('/api/learn/courses/photo')->assertJsonPath('course.compare_at_minor', null);
});

it('does the same for a book', function () {
    $id = ($this->staff)()->postJson('/api/courses/products', ['title' => 'Light', 'price_minor' => 9000, 'compare_at_minor' => 12000])
        ->assertCreated()->json('productId');
    $this->getJson("/api/courses/products/{$id}")->assertJsonPath('product.compare_at_minor', 12000);
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('digital_products')->where('id', $id)->update(['status' => 'PUBLISHED', 'published_at' => now()]);
    $slug = DB::table('digital_products')->where('id', $id)->value('slug');
    $this->clearTenantContext();
    $this->app['auth']->forgetGuards();

    $site = fn () => $this->withHeaders(['X-Academy' => 'noor-coupon']);
    $site()->getJson("/api/learn/products/{$slug}")->assertJsonPath('product.compare_at_minor', 12000);
    $site()->getJson('/api/learn/products')->assertJsonPath('products.0.compare_at_minor', 12000);
});

// ── what comes off ───────────────────────────────────────────────────────────

it('takes a percentage off and keeps the amount due, the price and the code on the order', function () {
    ($this->coupon)(['code' => 'ramadan 25', 'kind' => 'PERCENT', 'value' => 25]);
    $mona = ($this->learner)('mona@example.com');

    $this->withHeaders($mona)->getJson('/api/learn/checkout/photo')->assertJsonPath('takes_coupon', true);
    // Typed on a phone: small letters, a space, Arabic digits.
    $this->withHeaders($mona)->postJson('/api/learn/checkout/photo/coupon', ['coupon_code' => ' Ramadan٢٥ '])
        ->assertOk()->assertExactJson(['coupon' => [
            'code' => 'RAMADAN25', 'list_price_minor' => 40000, 'discount_minor' => 10000, 'total_minor' => 30000,
        ]]);

    $order = ($this->buy)($mona, 'ramadan25')->assertCreated()->json('order');
    expect($order)->toMatchArray([
        'status' => 'AWAITING_PAYMENT', 'price_minor' => 30000, 'list_price_minor' => 40000,
        'discount_minor' => 10000, 'coupon_code' => 'RAMADAN25',
    ]);

    // The desk sees the same, and the sale counts at what was paid.
    ($this->staff)()->getJson('/api/courses/orders')
        ->assertJsonPath('rows.0.price_minor', 30000)
        ->assertJsonPath('rows.0.list_price_minor', 40000)
        ->assertJsonPath('rows.0.coupon_code', 'RAMADAN25');
    $this->postJson("/api/courses/orders/{$order['id']}/approve")->assertOk();
    $this->getJson('/api/courses/orders/summary')->assertJsonPath('stats.revenue_minor', 30000);
});

it('takes an amount off, never more than the price, and rounds a percentage to the nearest piastre', function () {
    ($this->coupon)(['code' => 'HUNDRED', 'kind' => 'AMOUNT', 'value' => 10000]);
    ($this->coupon)(['code' => 'HUGE', 'kind' => 'AMOUNT', 'value' => 9900000]);
    ($this->coupon)(['code' => 'THIRD', 'kind' => 'PERCENT', 'value' => 33]);
    $mona = ($this->learner)('mona@example.com');
    $quote = fn (string $code) => $this->withHeaders($mona)
        ->postJson('/api/learn/checkout/light/coupon', ['coupon_code' => $code])->assertOk()->json('coupon');

    expect($quote('HUNDRED'))->toMatchArray(['discount_minor' => 10000, 'total_minor' => 25050])
        ->and($quote('HUGE'))->toMatchArray(['discount_minor' => 35050, 'total_minor' => 0])
        // 33% of 350.50 is 115.665.
        ->and($quote('THIRD'))->toMatchArray(['discount_minor' => 11567, 'total_minor' => 23483]);
});

it('ignores a price or a discount the browser sends', function () {
    ($this->coupon)(['code' => 'TEN', 'kind' => 'PERCENT', 'value' => 10]);
    $mona = ($this->learner)('mona@example.com');

    $this->withHeaders($mona)->postJson('/api/learn/courses/photo/orders', [
        'accept_terms' => true, 'coupon_code' => 'TEN', 'discount_minor' => 40000, 'price_minor' => 0, 'total_minor' => 0,
    ])->assertCreated()->assertJsonPath('order.price_minor', 36000);
});

// ── when a code does not work ────────────────────────────────────────────────

it('says why a code does not work, and places no order', function () {
    ($this->coupon)(['code' => 'LIGHTONLY', 'kind' => 'PERCENT', 'value' => 10, 'course_id' => $this->other]);
    ($this->coupon)(['code' => 'OVER', 'kind' => 'PERCENT', 'value' => 10, 'ends_at' => '2026-01-01']);
    ($this->coupon)(['code' => 'OFF', 'kind' => 'PERCENT', 'value' => 10, 'is_active' => false]);
    ($this->coupon)(['code' => 'ONCE', 'kind' => 'PERCENT', 'value' => 10, 'max_uses' => 1]);
    ($this->buy)(($this->learner)('first@example.com'), 'ONCE')->assertCreated();
    $mona = ($this->learner)('mona@example.com');

    foreach (['NOPE' => 'coupon_invalid', 'OFF' => 'coupon_invalid', 'OVER' => 'coupon_expired',
        'LIGHTONLY' => 'coupon_other_course', 'ONCE' => 'coupon_used_up'] as $code => $why) {
        $this->withHeaders($mona)->postJson('/api/learn/checkout/photo/coupon', ['coupon_code' => $code])
            ->assertStatus(422)->assertJsonPath('code', $why)->assertJsonStructure(['errors' => ['coupon_code']]);
        ($this->buy)($mona, $code)->assertStatus(422)->assertJsonPath('code', $why);
    }

    $this->withHeaders($mona)->getJson('/api/learn/orders')->assertJsonCount(0, 'orders');
    // Nothing that works on this course is left, so the checkout does not ask.
    $this->withHeaders($mona)->getJson('/api/learn/checkout/photo')->assertJsonPath('takes_coupon', false);
    $this->withHeaders($mona)->getJson('/api/learn/checkout/light')->assertJsonPath('takes_coupon', true);
});

it('runs to the end of its last day on the academy clock', function () {
    ($this->coupon)(['code' => 'LASTDAY', 'kind' => 'PERCENT', 'value' => 10, 'ends_at' => '2027-01-15']);
    $mona = ($this->learner)('mona@example.com');
    $try = fn () => $this->withHeaders($mona)->postJson('/api/learn/checkout/photo/coupon', ['coupon_code' => 'LASTDAY']);

    $this->travelTo('2027-01-15T21:30:00Z'); // 23:30 in Cairo
    $try()->assertOk();
    $this->travelTo('2027-01-15T22:30:00Z'); // the 16th in Cairo
    $try()->assertStatus(422)->assertJsonPath('code', 'coupon_expired');
});

it('serves each learner once, whatever the course, and gives the use back when the order is cancelled', function () {
    $coupon = ($this->coupon)(['code' => 'TEN', 'kind' => 'PERCENT', 'value' => 10, 'max_uses' => 1]);
    $mona = ($this->learner)('mona@example.com');
    $order = ($this->buy)($mona, 'TEN')->assertCreated()->json('order');
    ($this->buy)($mona, 'TEN', 'light')->assertStatus(422)->assertJsonPath('code', 'coupon_already_used');

    $uses = fn () => collect(($this->staff)()->getJson('/api/courses/coupons')->json('coupons'))->firstWhere('id', $coupon['id']);
    expect($uses())->toMatchArray(['uses' => 1, 'state' => 'used']);

    // Rejected is not over: the same order takes a corrected receipt, so it keeps the use.
    ($this->staff)()->postJson("/api/courses/orders/{$order['id']}/reject", ['reason' => 'Blurry'])->assertOk();
    expect($uses())->toMatchArray(['uses' => 1, 'state' => 'used']);

    // Closed for good, by the desk here: the use is back for anyone.
    ($this->staff)()->postJson("/api/courses/orders/{$order['id']}/cancel")->assertOk();
    expect($uses())->toMatchArray(['uses' => 0, 'state' => 'active']);
    ($this->buy)(($this->learner)('sara@example.com'), 'TEN')->assertCreated();
});

it('keeps the use of a refunded order spent', function () {
    ($this->coupon)(['code' => 'TEN', 'kind' => 'PERCENT', 'value' => 10]);
    $mona = ($this->learner)('mona@example.com');
    $order = ($this->buy)($mona, 'TEN')->json('order');
    ($this->staff)()->postJson("/api/courses/orders/{$order['id']}/approve")->assertOk();
    $this->postJson("/api/courses/orders/{$order['id']}/refund", [])->assertOk();

    ($this->buy)($mona, 'TEN')->assertStatus(422)->assertJsonPath('code', 'coupon_already_used');
});

// ── orders already made ──────────────────────────────────────────────────────

it('leaves an order as it was when the coupon is changed or deleted', function () {
    $coupon = ($this->coupon)(['code' => 'TEN', 'kind' => 'PERCENT', 'value' => 10]);
    $mona = ($this->learner)('mona@example.com');
    $number = ($this->buy)($mona, 'TEN')->json('order.order_number');
    $still = fn () => $this->flushHeaders()->withHeaders($mona)->getJson("/api/learn/orders/{$number}")
        ->assertJsonPath('order.price_minor', 36000)->assertJsonPath('order.coupon_code', 'TEN');

    ($this->staff)()->patchJson("/api/courses/coupons/{$coupon['id']}", ['kind' => 'AMOUNT', 'value' => 100, 'is_active' => false])
        ->assertOk()->assertJsonPath('coupon.state', 'inactive');
    $this->app['auth']->forgetGuards();
    $still();
    ($this->staff)()->deleteJson("/api/courses/coupons/{$coupon['id']}")->assertOk();
    $this->app['auth']->forgetGuards();
    $still();
});

it('does not walk someone with a coupon into an order made without one', function () {
    ($this->coupon)(['code' => 'TEN', 'kind' => 'PERCENT', 'value' => 10]);
    $mona = ($this->learner)('mona@example.com');
    $order = ($this->buy)($mona, null)->assertCreated()->json('order');
    expect($order)->toMatchArray(['price_minor' => 40000, 'list_price_minor' => 40000, 'discount_minor' => 0, 'coupon_code' => null]);

    ($this->buy)($mona, 'TEN')->assertStatus(422)
        ->assertJsonPath('code', 'coupon_order_open')->assertJsonPath('order_number', $order['order_number']);

    $this->withHeaders($mona)->postJson("/api/learn/orders/{$order['order_number']}/cancel")->assertOk();
    ($this->buy)($mona, 'TEN')->assertCreated()->assertJsonPath('order.price_minor', 36000);
    // Pressed twice: the same order, not a refusal.
    ($this->buy)($mona, 'TEN')->assertCreated()->assertJsonPath('order.price_minor', 36000);
});

// ── a coupon for the whole price ─────────────────────────────────────────────

it('opens the course at once when the coupon covers the whole price', function () {
    ($this->coupon)(['code' => 'GIFT', 'kind' => 'PERCENT', 'value' => 100]);
    $mona = ($this->learner)('mona@example.com');

    $order = ($this->buy)($mona, 'GIFT')->assertCreated()->json('order');
    expect($order)->toMatchArray(['status' => 'PAID', 'price_minor' => 0, 'list_price_minor' => 40000,
        'discount_minor' => 40000, 'payment_method_type' => null]);
    $this->withHeaders($mona)->getJson('/api/learn/courses/photo/content')->assertOk();
    $this->withHeaders($mona)->getJson('/api/learn/notifications')->assertJsonPath('notifications.0.type', 'ORDER_APPROVED');

    // It is a use like any other, and no money.
    ($this->staff)()->getJson('/api/courses/coupons')->assertJsonPath('coupons.0.uses', 1);
    $this->getJson('/api/courses/orders/summary')->assertJsonPath('stats.revenue_minor', 0)->assertJsonPath('stats.paid', 1);
});

it('does not hand back a course the desk took away', function () {
    ($this->coupon)(['code' => 'GIFT', 'kind' => 'PERCENT', 'value' => 100]);
    $mona = ($this->learner)('mona@example.com');
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('enrollments')->insert([
        'academy_id' => $this->academy, 'course_id' => $this->course, 'status' => 'REVOKED',
        'learner_id' => DB::table('learners')->where('email', 'mona@example.com')->value('id'),
    ]);
    $this->clearTenantContext();

    ($this->buy)($mona, 'GIFT')->assertForbidden()->assertJsonPath('code', 'access_revoked');
    $this->withHeaders($mona)->getJson('/api/learn/orders')->assertJsonCount(0, 'orders');
});

// ── the trainer's page ───────────────────────────────────────────────────────

it('refuses a code twice, a value that makes no sense and a course that is not theirs', function () {
    ($this->coupon)(['code' => 'رمضان', 'kind' => 'PERCENT', 'value' => 10]);
    $stranger = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'other-coupon']);
    $this->enterAcademyAsSuperAdmin($stranger);
    $theirs = couponCourse($stranger, 'theirs', 1000);
    $this->clearTenantContext();

    $send = fn (array $data) => ($this->staff)()->postJson('/api/courses/coupons', $data + ['code' => 'NEW', 'kind' => 'PERCENT', 'value' => 10]);
    $send(['code' => ' رمضان '])->assertStatus(422)->assertJsonPath('code', 'coupon_code_taken');
    $send(['value' => 101])->assertStatus(422)->assertJsonValidationErrors('value');
    $send(['value' => 0])->assertStatus(422)->assertJsonValidationErrors('value');
    $send(['kind' => 'GIFT'])->assertStatus(422)->assertJsonValidationErrors('kind');
    $send(['code' => 'A/B?'])->assertStatus(422)->assertJsonValidationErrors('code');
    $send(['course_id' => $theirs])->assertStatus(422)->assertJsonValidationErrors('course_id');
    $this->getJson('/api/courses/coupons')->assertJsonCount(1, 'coupons');
});

it('opens to the owner and to a role that was given it, and to nobody else', function () {
    ($this->coupon)(['code' => 'TEN', 'kind' => 'PERCENT', 'value' => 10]);

    foreach (['SUPERVISOR' => 403, 'MANAGER' => 200] as $role => $status) {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs($this->makeUser($this->academy, $role));
        $this->getJson('/api/courses/coupons')->assertStatus($status);
    }
});

it('never shows one academy the coupons of another', function () {
    ($this->coupon)(['code' => 'TEN', 'kind' => 'PERCENT', 'value' => 10]);
    $stranger = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'other-coupon']);
    $this->app['auth']->forgetGuards();
    Sanctum::actingAs($this->makeUser($stranger, 'ACADEMY_OWNER'));
    $this->getJson('/api/courses/coupons')->assertOk()->assertJsonCount(0, 'coupons');
});
