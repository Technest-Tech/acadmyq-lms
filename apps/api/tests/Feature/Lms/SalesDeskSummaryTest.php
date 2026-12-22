<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SellsLmsItems;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SellsLmsItems::class);

/**
 * GET /api/courses/orders/summary, and what cancelling an order does to its receipts (docs/lms/10 §2).
 *
 *  - **"Receipts to review" is the orders that wait for a decision.** An order that was cancelled
 *    waits for nobody, whatever its receipt row says, including the rows left PENDING before this.
 *  - **Closing an order closes its receipts.** They were not accepted (REJECTED), nobody gave a
 *    reason, and an earlier refusal keeps the reason it was given.
 *  - **Two currencies are never one number**, and every query names the academy.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('local');

    $this->subdomain = 'summary';
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'subdomain' => $this->subdomain, 'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);
    $this->courseId = $this->postJson('/api/courses', ['title' => 'Chemistry 101', 'price_minor' => 75000])
        ->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$this->courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->postJson("/api/courses/{$this->courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated();
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'noor@instapay', 'account_name' => 'Noor', 'is_active' => true,
    ]]])->assertOk();
    $this->postJson("/api/courses/{$this->courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->slug = $this->getJson("/api/courses/{$this->courseId}")->json('course.slug');

    app()['auth']->forgetGuards();
    $this->learnerToken = $this->withHeaders(['X-Academy' => $this->subdomain])
        ->postJson('/api/learn/auth/register', [
            'full_name' => 'Mariam Ali', 'email' => 'mariam@example.com', 'password' => 'password123',
        ])->assertCreated()->json('token');

    /** An order with its receipt, under review; returns its number. */
    $this->underReview = function (): string {
        $number = $this->onSite()->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])
            ->assertCreated()->json('order.order_number');
        $this->sendReceipt($number)->assertCreated();

        return $number;
    };

    $this->receiptsOf = function (string $number) {
        $id = $this->orderId($number);

        return DB::table('course_order_receipts')->where('academy_id', $this->academy)->where('order_id', $id)
            ->orderBy('created_at')->orderBy('id')->get();
    };
});

it('stops counting the receipt of an order the desk cancelled, and closes it', function () {
    $number = ($this->underReview)();
    $this->atDesk()->getJson('/api/courses/orders/summary')->assertOk()->assertJsonPath('stats.pending_receipts', 1);

    $id = $this->orderId($number);
    $this->atDesk()->postJson("/api/courses/orders/{$id}/cancel")->assertOk()->assertJsonPath('order.status', 'CANCELLED');

    $this->atDesk()->getJson('/api/courses/orders/summary')->assertOk()
        ->assertJsonPath('stats.pending_receipts', 0)
        ->assertJsonPath('stats.under_review', 0)
        ->assertJsonPath('stats.cancelled', 1);

    $receipt = ($this->receiptsOf)($number)->sole();
    expect($receipt->review_status)->toBe('REJECTED')
        ->and($receipt->rejection_reason)->toBeNull()
        ->and($receipt->reviewed_by)->toBe($this->owner->id)
        ->and($receipt->reviewed_at)->not->toBeNull();

    // The order says when it was closed, so its history can.
    expect($this->atDesk()->getJson("/api/courses/orders/{$id}")->assertOk()->json('order.cancelled_at'))->not->toBeNull();
});

it('closes the receipt when the buyer cancels, in nobody\'s name', function () {
    $number = ($this->underReview)();

    $this->onSite()->postJson("/api/learn/orders/{$number}/cancel")->assertOk();

    $receipt = ($this->receiptsOf)($number)->sole();
    expect($receipt->review_status)->toBe('REJECTED')
        ->and($receipt->reviewed_by)->toBeNull()
        ->and($receipt->rejection_reason)->toBeNull();
    $this->atDesk()->getJson('/api/courses/orders/summary')->assertOk()->assertJsonPath('stats.pending_receipts', 0);
});

it('keeps the reason an earlier receipt was refused for', function () {
    $number = ($this->underReview)();
    $this->rejectOrder($number, 'The amount does not match.')->assertOk();
    $this->sendReceipt($number, 'second.jpg')->assertCreated();

    $id = $this->orderId($number);
    $this->atDesk()->postJson("/api/courses/orders/{$id}/cancel")->assertOk();

    expect(($this->receiptsOf)($number)->pluck('rejection_reason')->all())
        ->toEqualCanonicalizing(['The amount does not match.', null])
        ->and(($this->receiptsOf)($number)->pluck('review_status')->unique()->all())->toBe(['REJECTED']);
});

it('does not count a receipt an older build left undecided on a cancelled order', function () {
    $number = ($this->underReview)();
    $id = $this->orderId($number);
    DB::table('course_orders')->where('academy_id', $this->academy)->where('id', $id)->update(['status' => 'CANCELLED']);

    $this->atDesk()->getJson('/api/courses/orders/summary')->assertOk()
        ->assertJsonPath('stats.pending_receipts', 0)
        ->assertJsonPath('stats.under_review', 0);
});

it('counts an order once however many receipts it holds', function () {
    $number = ($this->underReview)();
    $this->sendReceipt($number, 'second.jpg')->assertCreated();

    $this->atDesk()->getJson('/api/courses/orders/summary')->assertOk()
        ->assertJsonPath('stats.pending_receipts', 1)
        ->assertJsonPath('stats.under_review', 1);
});

it('lists what was collected per currency, the site\'s own first', function () {
    $number = ($this->underReview)();
    $this->approveOrder($number)->assertOk();
    $old = $this->orderRow($number);
    DB::table('course_orders')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'order_number' => 'ORD-OLD-USD',
        'learner_id' => $old->learner_id, 'course_id' => $old->course_id, 'item_type' => 'COURSE',
        'price_minor' => 900000, 'currency' => 'USD', 'status' => 'PAID', 'confirmed_at' => now()->subYear(),
    ]);

    expect($this->atDesk()->getJson('/api/courses/orders/summary')->assertOk()->json('revenue_by_currency'))->toBe([
        ['currency' => 'EGP', 'paid' => 1, 'revenue_minor' => 75000, 'this_month_minor' => 75000],
        ['currency' => 'USD', 'paid' => 1, 'revenue_minor' => 900000, 'this_month_minor' => 0],
    ]);
});

it('names the academy in every query behind the summary', function () {
    ($this->underReview)();
    $unnamed = [];
    DB::listen(function (QueryExecuted $query) use (&$unnamed): void {
        if (preg_match('/\b(course_orders|course_order_receipts)\b/', $query->sql) === 1
            && (! str_contains($query->sql, 'academy_id') || ! in_array($this->academy, $query->bindings, true))) {
            $unnamed[] = $query->sql;
        }
    });

    $this->atDesk()->getJson('/api/courses/orders/summary')->assertOk();

    expect($unnamed)->toBe([]);
});
