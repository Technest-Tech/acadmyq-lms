<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SellsLmsItems;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SellsLmsItems::class);

/**
 * Two orders for the same BOOK (docs/lms/v1, review of 829cad4 §1).
 *
 * Books go through the same order service as courses, with their own access table and their own
 * unique index, so every case in CourseOrderOverlapTest is proven here again on its own: one order
 * that can still become a sale, overlapping orders refused in words, a sale counted once, and a
 * refund that leaves the book with a buyer who still holds it another way.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('local');

    $this->subdomain = 'books';
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS',
        'subdomain' => $this->subdomain,
        'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);

    $this->putJson('/api/courses/payment-methods', [
        'methods' => [[
            'type' => 'INSTAPAY',
            'account_number' => 'shop@instapay',
            'account_name' => 'The Book Shop',
            'is_active' => true,
        ]],
    ])->assertOk();

    $this->productId = $this->postJson('/api/courses/products', [
        'title' => 'Arabic Grammar',
        'description' => 'Everything from the alphabet up.',
        'price_minor' => 25000,
    ])->assertCreated()->json('productId');
    $this->postJson("/api/courses/products/{$this->productId}/files", [
        'title' => 'The full book',
        'external_url' => 'https://files.example.com/grammar.pdf',
    ])->assertCreated();
    $this->postJson("/api/courses/products/{$this->productId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->slug = $this->getJson("/api/courses/products/{$this->productId}")->json('product.slug');

    app()['auth']->forgetGuards();

    $this->learnerToken = $this->withHeaders(['X-Academy' => $this->subdomain])
        ->postJson('/api/learn/auth/register', [
            'full_name' => 'Yousef Adel',
            'email' => 'yousef@example.com',
            'password' => 'password123',
            'phone' => '+201000000009',
        ])->assertCreated()->json('token');

    /** Place (or come back to) the learner's order for the book; returns the response. */
    $this->buy = fn () => $this->onSite()
        ->postJson("/api/learn/products/{$this->slug}/orders", ['accept_terms' => true]);

    /** Does the learner hold the book right now? */
    $this->owns = fn (): bool => (bool) $this->onSite()
        ->getJson("/api/learn/products/{$this->slug}/access")->assertOk()->json('owned');
});

// ── buying again after a rejection ───────────────────────────────────────────

it('leads a learner who buys a book again back to the rejected order, not to a second one', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->sendReceipt($number)->assertCreated();
    $this->rejectOrder($number)->assertOk();

    $this->onSite()->getJson("/api/learn/checkout/book/{$this->slug}")
        ->assertOk()
        ->assertJsonPath('open_order.order_number', $number)
        ->assertJsonPath('open_order.status', 'REJECTED');

    ($this->buy)()
        ->assertCreated()
        ->assertJsonPath('order.order_number', $number)
        ->assertJsonPath('order.status', 'REJECTED');

    $this->asAcademy($this->academy);
    expect(DB::table('course_orders')->count())->toBe(1);

    $this->sendReceipt($number, 'fixed.jpg')
        ->assertCreated()
        ->assertJsonPath('order.status', 'UNDER_REVIEW');
});

it('opens a fresh book order only after the learner closes the rejected one', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->rejectOrder($number)->assertOk();

    $this->onSite()->postJson("/api/learn/orders/{$number}/cancel")->assertOk();

    $fresh = ($this->buy)()->assertCreated()->assertJsonPath('order.status', 'AWAITING_PAYMENT')
        ->json('order.order_number');
    expect($fresh)->not->toBe($number);
});

// ── orders that already overlap in the database ──────────────────────────────

it('refuses a corrected receipt on a rejected book order that a newer order replaced, without a 500', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->sendReceipt($first)->assertCreated();
    $this->rejectOrder($first)->assertOk();
    $second = $this->orderLeftByOldCode($first);

    $filesBefore = count(Storage::disk('local')->allFiles());

    $this->sendReceipt($first, 'fixed.jpg')
        ->assertStatus(409)
        ->assertJsonPath('code', 'order_replaced')
        ->assertJsonPath('order_number', $second);

    $row = $this->orderRow($first);
    expect($row->status)->toBe('REJECTED')
        ->and(DB::table('course_order_receipts')->where('order_id', $row->id)->count())->toBe(1)
        ->and(count(Storage::disk('local')->allFiles()))->toBe($filesBefore);

    $this->onSite()->getJson("/api/learn/orders/{$first}")
        ->assertOk()
        ->assertJsonPath('continue_with.order_number', $second);
    ($this->buy)()->assertCreated()->assertJsonPath('order.order_number', $second);

    $this->sendReceipt($second)->assertCreated()->assertJsonPath('order.status', 'UNDER_REVIEW');
});

it('will not approve a second order for a book the learner has already paid for', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->sendReceipt($first)->assertCreated();
    $this->rejectOrder($first)->assertOk();
    $second = $this->orderLeftByOldCode($first);

    $this->approveOrder($first)->assertOk()->assertJsonPath('order.status', 'PAID');
    expect($this->revenue())->toBe(25000);

    $this->approveOrder($second)
        ->assertStatus(409)
        ->assertJsonPath('code', 'duplicate_paid_order')
        ->assertJsonPath('order_number', $first);

    expect($this->revenue())->toBe(25000)
        ->and($this->orderRow($second)->status)->toBe('AWAITING_PAYMENT')
        ->and(($this->owns)())->toBeTrue();
});

it('refuses a receipt for an order whose book another order already paid for', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->rejectOrder($first)->assertOk();
    $second = $this->orderLeftByOldCode($first);
    $this->approveOrder($first)->assertOk();

    $this->sendReceipt($second)
        ->assertStatus(409)
        ->assertJsonPath('code', 'item_already_paid')
        ->assertJsonPath('order_number', $first);

    expect($this->orderRow($second)->status)->toBe('AWAITING_PAYMENT');
});

// ── a refund takes back only what that order gave ────────────────────────────

it('leaves the book with a buyer when one of two paid orders is refunded', function (string $entitlementPointsAt) {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($first)->assertOk();
    $second = $this->orderLeftByOldCode($first, 'PAID');
    $pointed = $entitlementPointsAt === 'first' ? $first : $second;
    DB::table('product_entitlements')->update(['source_order_id' => $this->orderId($pointed)]);

    $refund = $this->refundOrder($first, ['reason' => 'Paid twice'])->assertOk();
    expect(($this->owns)())->toBeTrue();
    $refund->assertJsonPath('access.kept', true)->assertJsonPath('access.because', 'other_paid_order');

    $this->asAcademy($this->academy);
    $entitlement = DB::table('product_entitlements')->first();
    expect($entitlement->status)->toBe('ACTIVE')
        ->and((string) $entitlement->source_order_id)->toBe($this->orderId($second));

    $refund = $this->refundOrder($second)->assertOk();
    expect(($this->owns)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);
})->with(['first', 'second']);

it('leaves the book with a buyer staff had already handed it to', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');

    // Sold on WhatsApp and handed over by hand, while the site order was still waiting.
    $learnerId = $this->orderRow($number)->learner_id;
    $this->atDesk()->postJson("/api/courses/learners/{$learnerId}/product", [
        'product_id' => $this->productId, 'status' => 'ACTIVE',
    ])->assertOk();

    $this->approveOrder($number)->assertOk();
    $refund = $this->refundOrder($number)->assertOk();
    expect(($this->owns)())->toBeTrue();
    $refund->assertJsonPath('access.kept', true)->assertJsonPath('access.because', 'other_access');
});

it('still pulls the book on a refund when the order was the only way to it, even bought twice in a row', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($first)->assertOk();
    $refund = $this->refundOrder($first)->assertOk();
    expect(($this->owns)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);

    $second = ($this->buy)()->assertCreated()->json('order.order_number');
    expect($second)->not->toBe($first);
    $this->approveOrder($second)->assertOk();
    expect(($this->owns)())->toBeTrue();

    $refund = $this->refundOrder($second)->assertOk();
    expect(($this->owns)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);
});
