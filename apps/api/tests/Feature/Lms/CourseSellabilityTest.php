<?php

declare(strict_types=1);

use App\Services\Lms\CourseSale;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * V1-02 — a course is only offered for sale when it can actually be acquired (docs/lms/14 R3, R7,
 * A04, A07).
 *
 * One rule ({@see CourseSale}) answers "can a visitor get this course right now":
 * it has a lesson, and it is free, or sold at checkout with a live receiving account, or unlocked by
 * codes. What these tests protect:
 *  - **Publishing a paid course with no way to buy it is refused**, for the owner and for the Super
 *    Admin, under a stable code the web translates.
 *  - **After publishing nothing is unpublished behind the owner's back.** Switching the last method
 *    off, turning codes off, adding a price or deleting the last lesson leaves the course published
 *    and its learners inside, but the public site says "not on sale" and checkout refuses.
 *  - **An order keeps the price and currency it was placed at**, and the selling currency cannot
 *    change under an order that may still be paid.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS',
        'subdomain' => 'sale',
        'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
});

function saleHeaders(?string $token = null): array
{
    $h = ['X-Academy' => 'sale'];
    if ($token !== null) {
        $h['Authorization'] = "Bearer {$token}";
    }

    return $h;
}

/**
 * A draft course with one text lesson, built through the owner's own routes.
 *
 * @return array{id: string, slug: string, lesson: string}
 */
function saleCourse(array $attrs = []): array
{
    Sanctum::actingAs(test()->owner);
    $id = test()->postJson('/api/courses', $attrs + ['title' => 'Course '.uniqid()])
        ->assertCreated()->json('courseId');
    $sectionId = test()->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $lessonId = test()->postJson("/api/courses/{$id}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated()->json('lessonId');

    return [
        'id' => $id,
        'slug' => test()->getJson("/api/courses/{$id}")->json('course.slug'),
        'lesson' => (string) $lessonId,
    ];
}

function salePublish(string $courseId): TestResponse
{
    Sanctum::actingAs(test()->owner);

    return test()->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED']);
}

/** Save the InstaPay slot, live or switched off. */
function saleInstapay(bool $active = true): TestResponse
{
    Sanctum::actingAs(test()->owner);

    return test()->putJson('/api/courses/payment-methods', [
        'methods' => [[
            'type' => 'INSTAPAY',
            'account_number' => 'secret-handle@instapay',
            'account_name' => 'Sale Academy',
            'is_active' => $active,
        ]],
    ]);
}

function saleLearner(string $email = 'buyer@example.com'): string
{
    app()['auth']->forgetGuards();

    return test()->withHeaders(saleHeaders())->postJson('/api/learn/auth/register', [
        'full_name' => 'Buyer', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
}

/** The public course document, read as an anonymous visitor. */
function salePublic(string $slug): TestResponse
{
    app()['auth']->forgetGuards();

    return test()->withHeaders(saleHeaders())->getJson("/api/learn/courses/{$slug}");
}

function saleOrder(string $token, string $slug): TestResponse
{
    app()['auth']->forgetGuards();

    return test()->withHeaders(saleHeaders($token))
        ->postJson("/api/learn/courses/{$slug}/orders", ['accept_terms' => true]);
}

// ── publishing ───────────────────────────────────────────────────────────────

it('publishes a free course with no payment method, and anyone signed in can join it', function () {
    $course = saleCourse(['price_minor' => 0, 'code_enabled' => false]);

    salePublish($course['id'])->assertOk();

    salePublic($course['slug'])->assertOk()
        ->assertJsonPath('course.is_free', true)
        ->assertJsonPath('course.available', true)
        ->assertJsonPath('course.sells_online', false)
        ->assertJsonPath('course.payment_methods', []);

    $token = saleLearner();
    $this->withHeaders(saleHeaders($token))
        ->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();
    // A free course is never paid for.
    saleOrder($token, $course['slug'])->assertStatus(422);
});

it('publishes a paid course once a receiving account is live, and tells the public only which methods', function () {
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 50000, 'code_enabled' => false]);

    salePublish($course['id'])->assertOk();

    $public = salePublic($course['slug'])->assertOk()
        ->assertJsonPath('course.available', true)
        ->assertJsonPath('course.sells_online', true)
        // Only the live method, by type: Vodafone Cash and the bank were never switched on.
        ->assertJsonPath('course.payment_methods', ['INSTAPAY']);

    // The catalogue names the method; the account it pays into stays behind sign-in.
    expect($public->getContent())->not->toContain('secret-handle');
    expect($this->withHeaders(saleHeaders())->getJson('/api/learn/courses')->getContent())
        ->not->toContain('secret-handle');

    saleOrder(saleLearner(), $course['slug'])->assertCreated();
});

it('keeps a codes-only paid course legitimate', function () {
    $course = saleCourse(['price_minor' => 50000, 'checkout_enabled' => false, 'code_enabled' => true]);

    salePublish($course['id'])->assertOk();
    $code = $this->postJson('/api/courses/codes/batch', [
        'course_ids' => [$course['id']], 'count' => 1, 'max_redemptions' => 1,
    ])->assertCreated()->json('codes.0.code');

    salePublic($course['slug'])->assertOk()
        ->assertJsonPath('course.available', true)
        ->assertJsonPath('course.sells_online', false)
        ->assertJsonPath('course.code_enabled', true)
        ->assertJsonPath('course.payment_methods', []);

    $token = saleLearner();
    saleOrder($token, $course['slug'])->assertStatus(422);
    $this->withHeaders(saleHeaders($token))->postJson('/api/learn/redeem', ['code' => $code])->assertOk();
    $this->withHeaders(saleHeaders($token))
        ->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();
});

it('refuses to publish a paid course that nobody could buy', function () {
    // Checkout is on but the money has nowhere to land, and codes are off: the reproduced defect.
    $course = saleCourse(['price_minor' => 50000, 'checkout_enabled' => true, 'code_enabled' => false]);

    salePublish($course['id'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_not_purchasable');

    $this->getJson("/api/courses/{$course['id']}")
        ->assertJsonPath('course.status', 'DRAFT')
        ->assertJsonPath('course.sale_blocker', 'NO_PAYMENT_ROUTE');
    salePublic($course['slug'])->assertNotFound();

    // Both doors shut on the course itself is the same dead end, method or no method.
    saleInstapay()->assertOk();
    $shut = saleCourse(['price_minor' => 50000, 'checkout_enabled' => false, 'code_enabled' => false]);
    salePublish($shut['id'])->assertStatus(422)->assertJsonPath('code', 'course_not_purchasable');

    // The first course now has somewhere to send the money, so it publishes.
    salePublish($course['id'])->assertOk();
    salePublic($course['slug'])->assertOk()->assertJsonPath('course.available', true);
});

it('holds the Super Admin to the same publishing rule', function () {
    $course = saleCourse(['price_minor' => 50000, 'checkout_enabled' => true, 'code_enabled' => false]);
    app()['auth']->forgetGuards();

    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->postJson("/api/admin/lms/academies/{$this->academy}/courses/{$course['id']}/status", [
        'status' => 'PUBLISHED',
    ])->assertStatus(422)->assertJsonPath('code', 'course_not_purchasable');

    $this->asAcademy($this->academy);
    expect(DB::table('courses')->where('id', $course['id'])->value('status'))->toBe('DRAFT');
});

// ── after publishing ─────────────────────────────────────────────────────────

it('keeps a published course visible but off sale once the last payment method is switched off', function () {
    Storage::fake('local');
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 50000, 'code_enabled' => false]);
    salePublish($course['id'])->assertOk();

    // One learner already bought it, another has an order waiting for their transfer.
    $paid = saleLearner('paid@example.com');
    saleOrder($paid, $course['slug'])->assertCreated();
    Sanctum::actingAs($this->owner);
    $paidOrderId = $this->getJson('/api/courses/orders')->json('rows.0.id');
    $this->postJson("/api/courses/orders/{$paidOrderId}/approve")->assertOk();

    $waiting = saleLearner('waiting@example.com');
    $number = saleOrder($waiting, $course['slug'])->assertCreated()->json('order.order_number');

    // The owner switches the last method off. It is their account: the save goes through, and the
    // answer names the published courses that just lost their only way in.
    saleInstapay(active: false)
        ->assertOk()
        ->assertJsonPath('active_count', 0)
        ->assertJsonPath('off_sale_courses.0.id', $course['id']);

    // Still published, and the owner is told why it is not selling.
    $this->getJson("/api/courses/{$course['id']}")
        ->assertJsonPath('course.status', 'PUBLISHED')
        ->assertJsonPath('course.available', false)
        ->assertJsonPath('course.sale_blocker', 'NO_PAYMENT_ROUTE');
    $this->getJson('/api/courses')
        ->assertJsonPath('rows.0.sale_blocker', 'NO_PAYMENT_ROUTE');

    // The public site keeps the page but stops presenting it as buyable.
    salePublic($course['slug'])->assertOk()
        ->assertJsonPath('course.available', false)
        ->assertJsonPath('course.sells_online', false)
        ->assertJsonPath('course.payment_methods', []);
    $this->withHeaders(saleHeaders())->getJson('/api/learn/courses')
        ->assertJsonPath('courses.0.available', false);

    // No new order can be opened…
    saleOrder(saleLearner('late@example.com'), $course['slug'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_not_on_sale');

    // …the learner who already bought keeps watching…
    app()['auth']->forgetGuards();
    $this->withHeaders(saleHeaders($paid))
        ->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();

    // …and the order that was already open is untouched and can still be completed.
    app()['auth']->forgetGuards();
    $this->withHeaders(saleHeaders($waiting))->getJson("/api/learn/orders/{$number}")
        ->assertOk()
        ->assertJsonPath('order.status', 'AWAITING_PAYMENT')
        ->assertJsonPath('order.price_minor', 50000)
        ->assertJsonPath('order.currency', 'EGP');
    $this->withHeaders(saleHeaders($waiting))
        ->post("/api/learn/orders/{$number}/receipt", ['receipt' => UploadedFile::fake()->image('t.jpg')])
        ->assertCreated()
        ->assertJsonPath('order.status', 'UNDER_REVIEW');
    Sanctum::actingAs($this->owner);
    $waitingOrderId = collect($this->getJson('/api/courses/orders')->json('rows'))
        ->firstWhere('order_number', $number)['id'];
    $this->postJson("/api/courses/orders/{$waitingOrderId}/approve")
        ->assertOk()->assertJsonPath('order.status', 'PAID');
    app()['auth']->forgetGuards();
    $this->withHeaders(saleHeaders($waiting))
        ->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();

    // A04: the owner opens the other door, and the course is on offer again — by code this time.
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/courses/{$course['id']}", ['code_enabled' => true])
        ->assertOk()
        ->assertJsonPath('sale.available', true);
    salePublic($course['slug'])
        ->assertJsonPath('course.available', true)
        ->assertJsonPath('course.sells_online', false)
        ->assertJsonPath('course.code_enabled', true);
});

it('takes a published course off sale when a price is added or codes are switched off with no way to pay', function () {
    // Free and published: one click for anyone.
    $course = saleCourse(['price_minor' => 0, 'checkout_enabled' => true, 'code_enabled' => false]);
    salePublish($course['id'])->assertOk();
    $early = saleLearner('early@example.com');
    $this->withHeaders(saleHeaders($early))
        ->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();

    // The owner adds a price before setting up any receiving account. The edit is saved — it is not
    // unpublished, and nobody already inside loses anything — but the editor is told at once.
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/courses/{$course['id']}", ['price_minor' => 30000])
        ->assertOk()
        ->assertJsonPath('sale.available', false)
        ->assertJsonPath('sale.sale_blocker', 'NO_PAYMENT_ROUTE');

    salePublic($course['slug'])->assertOk()
        ->assertJsonPath('course.is_free', false)
        ->assertJsonPath('course.available', false);

    // Whoever joined while it was free is still inside.
    $this->withHeaders(saleHeaders($early))
        ->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();

    // For anyone new neither door opens: it is no longer free, and it cannot be paid for.
    $token = saleLearner();
    $this->withHeaders(saleHeaders($token))
        ->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertStatus(403);
    saleOrder($token, $course['slug'])->assertStatus(422)->assertJsonPath('code', 'course_not_on_sale');

    // Codes on → on offer; codes off again → off sale again.
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/courses/{$course['id']}", ['code_enabled' => true])
        ->assertOk()->assertJsonPath('sale.available', true);
    $this->patchJson("/api/courses/{$course['id']}", ['code_enabled' => false])
        ->assertOk()->assertJsonPath('sale.available', false);
    $this->getJson("/api/courses/{$course['id']}")->assertJsonPath('course.status', 'PUBLISHED');
});

it('takes a published course off sale when its last lesson is deleted', function () {
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 50000]);
    salePublish($course['id'])->assertOk();
    salePublic($course['slug'])->assertJsonPath('course.available', true);

    Sanctum::actingAs($this->owner);
    $this->deleteJson("/api/courses/{$course['id']}/lessons/{$course['lesson']}")->assertOk();

    // Nothing was unpublished, but an empty course is not sold: not by checkout, not as "available".
    $this->getJson("/api/courses/{$course['id']}")
        ->assertJsonPath('course.status', 'PUBLISHED')
        ->assertJsonPath('course.available', false)
        ->assertJsonPath('course.sale_blocker', 'NO_LESSONS');
    salePublic($course['slug'])->assertOk()->assertJsonPath('course.available', false);
    saleOrder(saleLearner(), $course['slug'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_not_on_sale');

    // A lesson comes back and so does the sale.
    Sanctum::actingAs($this->owner);
    $sectionId = $this->getJson("/api/courses/{$course['id']}")->json('sections.0.id');
    $this->postJson("/api/courses/{$course['id']}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Again', 'body' => 'Body',
    ])->assertCreated();
    salePublic($course['slug'])->assertJsonPath('course.available', true);
});

it('does not let anyone join a free course that has no lesson left', function () {
    $course = saleCourse(['price_minor' => 0]);
    salePublish($course['id'])->assertOk();
    $this->deleteJson("/api/courses/{$course['id']}/lessons/{$course['lesson']}")->assertOk();

    salePublic($course['slug'])->assertOk()->assertJsonPath('course.available', false);
    $this->withHeaders(saleHeaders(saleLearner()))
        ->postJson("/api/learn/courses/{$course['slug']}/enroll")
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_not_on_sale');
});

// ── the order keeps its own price and currency ───────────────────────────────

it('keeps a waiting order at its price and currency through a price change, an approval and a refund', function () {
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 75000]);
    salePublish($course['id'])->assertOk();

    $token = saleLearner();
    $number = saleOrder($token, $course['slug'])->assertCreated()->json('order.order_number');

    // The owner raises the price while the buyer is still at the bank.
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/courses/{$course['id']}", ['price_minor' => 120000])->assertOk();
    salePublic($course['slug'])->assertJsonPath('course.price_minor', 120000);

    // Asking again returns the SAME order at the price that was agreed, not a second one.
    saleOrder($token, $course['slug'])->assertCreated()
        ->assertJsonPath('order.order_number', $number)
        ->assertJsonPath('order.price_minor', 75000)
        ->assertJsonPath('order.currency', 'EGP');

    // Approved: the sale is booked at the order's price, and the course opens.
    Sanctum::actingAs($this->owner);
    $orderId = $this->getJson('/api/courses/orders')->json('rows.0.id');
    $this->postJson("/api/courses/orders/{$orderId}/approve")->assertOk()
        ->assertJsonPath('order.price_minor', 75000);
    $this->getJson('/api/courses/orders/summary')->assertOk()
        ->assertJsonPath('stats.revenue_minor', 75000)
        ->assertJsonPath('currency', 'EGP');
    app()['auth']->forgetGuards();
    $this->withHeaders(saleHeaders($token))
        ->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();

    // Refunded: the same amount leaves revenue, and viewing follows the decision.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/courses/orders/{$orderId}/refund", ['reason' => 'Asked for it back'])->assertOk()
        ->assertJsonPath('order.status', 'REFUNDED')
        ->assertJsonPath('order.price_minor', 75000)
        ->assertJsonPath('order.currency', 'EGP');
    $this->getJson('/api/courses/orders/summary')->assertOk()
        ->assertJsonPath('stats.revenue_minor', 0)
        ->assertJsonPath('stats.refunded_minor', 75000);
    app()['auth']->forgetGuards();
    $this->withHeaders(saleHeaders($token))
        ->getJson("/api/learn/courses/{$course['slug']}/content")->assertForbidden();
});

it('refuses to change the selling currency while an order could still be paid in the old one', function () {
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 75000]);
    salePublish($course['id'])->assertOk();

    $token = saleLearner();
    $number = saleOrder($token, $course['slug'])->assertCreated()->json('order.order_number');

    // Open order: approving it later would book EGP revenue under a SAR label.
    Sanctum::actingAs($this->owner);
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'currency_has_open_orders');
    $this->getJson('/api/courses/payment-methods')->assertJsonPath('currency', 'EGP');

    // A rejected order is not finished either: a new receipt, or the owner, can still turn it PAID.
    $orderId = $this->getJson('/api/courses/orders')->json('rows.0.id');
    $this->postJson("/api/courses/orders/{$orderId}/reject", ['reason' => 'Unreadable'])->assertOk();
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'currency_has_open_orders');

    // And once money has changed hands the currency is fixed, as before.
    $this->postJson("/api/courses/orders/{$orderId}/approve")->assertOk();
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'currency_has_sales');

    app()['auth']->forgetGuards();
    $this->withHeaders(saleHeaders($token))->getJson("/api/learn/orders/{$number}")
        ->assertJsonPath('order.currency', 'EGP')
        ->assertJsonPath('order.price_minor', 75000);
});

it('lets the client close out a rejected order, which frees the currency without taking the money', function () {
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 75000]);
    salePublish($course['id'])->assertOk();
    saleOrder(saleLearner(), $course['slug'])->assertCreated();

    Sanctum::actingAs($this->owner);
    $orderId = $this->getJson('/api/courses/orders')->json('rows.0.id');
    $this->postJson("/api/courses/orders/{$orderId}/reject", ['reason' => 'Unreadable'])->assertOk();
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'currency_has_open_orders');

    // Rejected was a dead end before: it could only be approved, which fixes the currency for good.
    $this->postJson("/api/courses/orders/{$orderId}/cancel")->assertOk()
        ->assertJsonPath('order.status', 'CANCELLED');
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])->assertOk();
    $this->getJson('/api/courses/payment-methods')->assertJsonPath('currency', 'SAR');

    // A finished order still cannot be cancelled.
    $this->postJson("/api/courses/orders/{$orderId}/cancel")->assertStatus(422);
});

it('refuses the same currency change from the academy settings page, and from there alone lets the rest save', function () {
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 75000]);
    salePublish($course['id'])->assertOk();
    saleOrder(saleLearner(), $course['slug'])->assertCreated();

    Sanctum::actingAs($this->owner);
    // Nothing is half-saved: the name sent alongside the currency is refused with it.
    $this->patchJson('/api/academy', ['name' => 'Renamed Academy', 'default_currency' => 'SAR'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'currency_has_open_orders');
    $unchanged = $this->getJson('/api/academy')->assertOk()
        ->assertJsonPath('academy.default_currency', 'EGP');
    expect($unchanged->json('academy.name'))->not->toBe('Renamed Academy');

    // Sending the currency it already has is not a change, so the page's other fields still save.
    $this->patchJson('/api/academy', ['name' => 'Renamed Academy', 'default_currency' => 'EGP'])->assertOk();
    $this->getJson('/api/academy')->assertJsonPath('academy.name', 'Renamed Academy');
});

it('lets the currency change once the only order was cancelled, and leaves that order as it was', function () {
    saleInstapay()->assertOk();
    $course = saleCourse(['price_minor' => 75000]);
    salePublish($course['id'])->assertOk();

    $token = saleLearner();
    $number = saleOrder($token, $course['slug'])->assertCreated()->json('order.order_number');
    $this->withHeaders(saleHeaders($token))->postJson("/api/learn/orders/{$number}/cancel")->assertOk();

    Sanctum::actingAs($this->owner);
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])
        ->assertOk()->assertJsonPath('currency', 'SAR');

    salePublic($course['slug'])->assertJsonPath('course.currency', 'SAR');
    $this->withHeaders(saleHeaders($token))->getJson("/api/learn/orders/{$number}")
        ->assertJsonPath('order.status', 'CANCELLED')
        ->assertJsonPath('order.currency', 'EGP')
        ->assertJsonPath('order.price_minor', 75000);
});
