<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SellsLmsItems;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SellsLmsItems::class);

/**
 * A learner follows their order to the end without calling anyone (docs/lms/v1 BACKLOG V1-08,
 * journey 2 in PRODUCT.md, acceptance case A06).
 *
 * The order page is the truth at every status, and it says whether the course is open to them
 * right now (`has_access`), which a status alone does not: a refund can leave access in place, and
 * the office can remove it from a paid order. Each decision also reaches the learner as a
 * notification that carries what the site needs to link to the order or the course.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('local');

    $this->subdomain = 'follow';
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS',
        'subdomain' => $this->subdomain,
        'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);

    $courseId = $this->postJson('/api/courses', ['title' => 'Chemistry 101', 'price_minor' => 75000])
        ->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated();
    $this->putJson('/api/courses/payment-methods', [
        'methods' => [[
            'type' => 'INSTAPAY', 'account_number' => 'noor@instapay', 'account_name' => 'Noor Academy', 'is_active' => true,
        ]],
    ])->assertOk();
    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();

    $this->courseId = $courseId;
    $this->slug = $this->getJson("/api/courses/{$courseId}")->json('course.slug');

    $this->signUp = function (string $email): string {
        app()['auth']->forgetGuards();
        $this->flushHeaders();

        return $this->withHeaders(['X-Academy' => $this->subdomain])
            ->postJson('/api/learn/auth/register', [
                'full_name' => 'Learner', 'email' => $email, 'password' => 'password123',
            ])->assertCreated()->json('token');
    };
    $this->learnerToken = ($this->signUp)('mariam@example.com');

    $this->buy = fn (): string => $this->onSite()
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])
        ->json('order.order_number');
    $this->page = fn (string $number): TestResponse => $this->onSite()->getJson("/api/learn/orders/{$number}")->assertOk();
    $this->feed = fn (): TestResponse => $this->onSite()->getJson('/api/learn/notifications')->assertOk();
    /** The newest notification of a type, as the site receives it. */
    $this->notice = fn (string $type): ?array => collect(($this->feed)()->json('notifications'))->firstWhere('type', $type);
});

it('walks an order from placed to rejected to paid, telling the learner at each step', function () {
    $number = ($this->buy)();

    // Placed: an account to pay into, nothing sent, the course shut.
    ($this->page)($number)
        ->assertJsonPath('order.status', 'AWAITING_PAYMENT')
        ->assertJsonPath('has_access', false)
        ->assertJsonCount(1, 'payment_methods')
        ->assertJsonCount(0, 'receipts');
    ($this->feed)()->assertJsonPath('unread', 0);

    // Receipt sent: under review, and the learner is told it arrived.
    $this->sendReceipt($number)->assertCreated();
    ($this->page)($number)->assertJsonPath('order.status', 'UNDER_REVIEW')->assertJsonPath('has_access', false);
    ($this->feed)()->assertJsonPath('unread', 1);
    expect(($this->notice)('RECEIPT_RECEIVED')['data'])->toMatchArray([
        'order_number' => $number, 'item_type' => 'COURSE', 'course_slug' => $this->slug,
    ]);

    // Rejected: the office's reason, word for word, on the page and in the notification.
    $this->rejectOrder($number, 'المبلغ المحوَّل أقل من سعر الكورس.')->assertOk();
    ($this->page)($number)
        ->assertJsonPath('order.status', 'REJECTED')
        ->assertJsonPath('order.rejection_reason', 'المبلغ المحوَّل أقل من سعر الكورس.')
        ->assertJsonPath('receipts.0.review_status', 'REJECTED')
        ->assertJsonPath('has_access', false)
        // Still payable: the accounts are shown so a corrected transfer has somewhere to go.
        ->assertJsonCount(1, 'payment_methods');
    $rejected = ($this->notice)('ORDER_REJECTED');
    expect($rejected['body'])->toBe('المبلغ المحوَّل أقل من سعر الكورس.')
        ->and($rejected['data']['order_number'])->toBe($number)
        ->and($rejected['read_at'])->toBeNull();

    // Buying again leads back to the same order, and a corrected receipt reopens the review.
    expect(($this->buy)())->toBe($number);
    $this->sendReceipt($number, 'corrected.jpg')->assertCreated();
    ($this->page)($number)
        ->assertJsonPath('order.status', 'UNDER_REVIEW')
        ->assertJsonPath('order.rejection_reason', null)
        ->assertJsonCount(2, 'receipts');

    // Approved: the course is open, and the notification names the course to open.
    $this->approveOrder($number)->assertOk();
    $this->approveOrder($number)->assertOk();
    ($this->page)($number)->assertJsonPath('order.status', 'PAID')->assertJsonPath('has_access', true)
        ->assertJsonCount(0, 'payment_methods');
    $approved = ($this->notice)('ORDER_APPROVED');
    expect($approved['data'])->toMatchArray(['order_number' => $number, 'item_type' => 'COURSE', 'course_slug' => $this->slug]);
    $this->onSite()->getJson("/api/learn/courses/{$this->slug}/content")->assertOk();

    // One order, one enrolment, one sale, one approval notice.
    $this->asAcademy($this->academy);
    expect(DB::table('course_orders')->where('academy_id', $this->academy)->count())->toBe(1)
        ->and(DB::table('enrollments')->where('academy_id', $this->academy)->count())->toBe(1)
        ->and(DB::table('learner_notifications')->where('academy_id', $this->academy)->where('type', 'ORDER_APPROVED')->count())->toBe(1)
        ->and($this->revenue())->toBe(75000);

    // Reading the feed clears the count, and only this learner's.
    ($this->feed)()->assertJsonPath('unread', 4);
    $this->onSite()->postJson('/api/learn/notifications/read')->assertOk();
    ($this->feed)()->assertJsonPath('unread', 0)->assertJsonCount(4, 'notifications');
});

it('says on a refunded and on a paid order whether the course is still open to the learner', function () {
    // Refunded, and the refund took the course.
    $number = ($this->buy)();
    $this->approveOrder($number)->assertOk();
    $this->refundOrder($number, ['reason' => 'Asked for it back'])->assertOk();
    ($this->page)($number)
        ->assertJsonPath('order.status', 'REFUNDED')
        ->assertJsonPath('order.refund_reason', 'Asked for it back')
        ->assertJsonPath('has_access', false);
    expect(($this->notice)('ORDER_REFUNDED')['data']['order_number'])->toBe($number);

    // Refunded, and the office chose to leave the course open.
    $second = ($this->buy)();
    expect($second)->not->toBe($number);
    $this->approveOrder($second)->assertOk();
    $this->refundOrder($second, ['keep_access' => true])->assertOk();
    ($this->page)($second)->assertJsonPath('order.status', 'REFUNDED')->assertJsonPath('has_access', true);

    // Paid, and the office later removed the access by hand: the page does not promise the course.
    $other = ($this->signUp)('omar@example.com');
    $this->learnerToken = $other;
    $third = ($this->buy)();
    $this->approveOrder($third)->assertOk();
    $learnerId = $this->orderRow($third)->learner_id;
    $this->atDesk()->postJson("/api/courses/learners/{$learnerId}/enrollment", [
        'course_id' => $this->courseId, 'status' => 'REVOKED',
    ])->assertOk();
    ($this->page)($third)->assertJsonPath('order.status', 'PAID')->assertJsonPath('has_access', false);
});

it('keeps one learner\'s orders and notifications from another', function () {
    $number = ($this->buy)();
    $this->sendReceipt($number)->assertCreated();
    $this->rejectOrder($number)->assertOk();

    $this->learnerToken = ($this->signUp)('omar@example.com');
    ($this->feed)()->assertJsonPath('unread', 0)->assertJsonCount(0, 'notifications');
    $this->onSite()->getJson("/api/learn/orders/{$number}")->assertStatus(404)->assertJsonPath('code', 'order_not_found');
    $this->onSite()->postJson("/api/learn/orders/{$number}/cancel")->assertStatus(404);
    $this->onSite()->postJson('/api/learn/notifications/read')->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('learner_notifications')->where('academy_id', $this->academy)->whereNull('read_at')->count())->toBe(2)
        ->and($this->orderRow($number)->status)->toBe('REJECTED');
});

it('lets the learner close a rejected order and start a fresh one', function () {
    $number = ($this->buy)();
    $this->sendReceipt($number)->assertCreated();
    $this->rejectOrder($number)->assertOk();

    $this->onSite()->postJson("/api/learn/orders/{$number}/cancel")->assertOk();
    ($this->page)($number)->assertJsonPath('order.status', 'CANCELLED')->assertJsonCount(0, 'payment_methods');

    $fresh = ($this->buy)();
    expect($fresh)->not->toBe($number);
    ($this->page)($fresh)->assertJsonPath('order.status', 'AWAITING_PAYMENT');
});
