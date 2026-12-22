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
 * Two orders for the same course must never break a paying learner (docs/lms/v1, review of 829cad4 §1).
 *
 * What these tests protect:
 *  - **One order that can still become a sale, per learner and course.** A rejected order takes a new
 *    receipt, so buying again leads back to it; a second one is only opened after it is closed.
 *  - **Orders that already overlap in a database are refused in words, never with a 500.**
 *  - **A sale is counted once.** A second order for a course the learner has paid for is not approved.
 *  - **A refund takes back only what that order gave.** Another paid order, a redeemed code, a free
 *    join or access the learner held before keeps the course open.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('local');

    $this->subdomain = 'shop';
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS',
        'subdomain' => $this->subdomain,
        'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);

    $courseId = $this->postJson('/api/courses', [
        'title' => 'Chemistry 101',
        'price_minor' => 75000,
    ])->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated();
    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();

    $this->courseId = $courseId;
    $this->slug = $this->getJson("/api/courses/{$courseId}")->json('course.slug');

    $this->putJson('/api/courses/payment-methods', [
        'methods' => [[
            'type' => 'INSTAPAY',
            'account_number' => 'noor@instapay',
            'account_name' => 'Noor Academy',
            'is_active' => true,
        ]],
    ])->assertOk();

    app()['auth']->forgetGuards();

    $this->learnerToken = $this->withHeaders(['X-Academy' => $this->subdomain])
        ->postJson('/api/learn/auth/register', [
            'full_name' => 'Mariam Ali',
            'email' => 'mariam@example.com',
            'password' => 'password123',
            'phone' => '+201000000001',
        ])->assertCreated()->json('token');

    /** Place (or come back to) the learner's order for the course; returns the response. */
    $this->buy = fn () => $this->onSite()
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true]);

    /** Can the learner open the course right now? */
    $this->opens = fn (): bool => $this->onSite()
        ->getJson("/api/learn/courses/{$this->slug}/content")->status() === 200;

    /** A one-use code for the course. */
    $this->code = fn (): string => $this->atDesk()->postJson('/api/courses/codes/batch', [
        'course_ids' => [$this->courseId], 'count' => 1, 'max_redemptions' => 1,
    ])->assertCreated()->json('codes.0.code');
});

// ── buying again after a rejection ───────────────────────────────────────────

it('leads a learner who buys again back to the rejected order, not to a second one', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->sendReceipt($number)->assertCreated();
    $this->rejectOrder($number)->assertOk();

    // The checkout screen offers the rejected order as the one to continue…
    $this->onSite()->getJson("/api/learn/checkout/{$this->slug}")
        ->assertOk()
        ->assertJsonPath('open_order.order_number', $number)
        ->assertJsonPath('open_order.status', 'REJECTED');

    // …and "buy" answers with it instead of issuing a new number.
    ($this->buy)()
        ->assertCreated()
        ->assertJsonPath('order.order_number', $number)
        ->assertJsonPath('order.status', 'REJECTED');

    $this->asAcademy($this->academy);
    expect(DB::table('course_orders')->count())->toBe(1);

    // The corrected receipt goes where it always went.
    $this->sendReceipt($number, 'fixed.jpg')
        ->assertCreated()
        ->assertJsonPath('order.status', 'UNDER_REVIEW');
});

it('opens a fresh order only after the learner closes the rejected one', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->rejectOrder($number)->assertOk();

    $this->onSite()->postJson("/api/learn/orders/{$number}/cancel")->assertOk();

    $fresh = ($this->buy)()->assertCreated()->assertJsonPath('order.status', 'AWAITING_PAYMENT')
        ->json('order.order_number');
    expect($fresh)->not->toBe($number);

    $this->asAcademy($this->academy);
    expect(DB::table('course_orders')->orderBy('created_at')->pluck('status')->all())
        ->toBe(['CANCELLED', 'AWAITING_PAYMENT']);
});

// ── orders that already overlap in the database ──────────────────────────────

it('refuses a corrected receipt on a rejected order that a newer order replaced, without a 500', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->sendReceipt($first)->assertCreated();
    $this->rejectOrder($first)->assertOk();
    $second = $this->orderLeftByOldCode($first);

    $filesBefore = count(Storage::disk('local')->allFiles());

    $this->sendReceipt($first, 'fixed.jpg')
        ->assertStatus(409)
        ->assertJsonPath('code', 'order_replaced')
        ->assertJsonPath('order_number', $second);

    // Nothing was half-written: the order is still rejected, with its one old receipt and no new file.
    $row = $this->orderRow($first);
    expect($row->status)->toBe('REJECTED')
        ->and(DB::table('course_order_receipts')->where('order_id', $row->id)->count())->toBe(1)
        ->and(count(Storage::disk('local')->allFiles()))->toBe($filesBefore);

    // The order page is told where to send the learner, and buying again lands on the same order.
    $this->onSite()->getJson("/api/learn/orders/{$first}")
        ->assertOk()
        ->assertJsonPath('continue_with.order_number', $second)
        ->assertJsonPath('continue_with.status', 'AWAITING_PAYMENT');
    $this->onSite()->getJson("/api/learn/orders/{$second}")->assertOk()->assertJsonPath('continue_with', null);
    ($this->buy)()->assertCreated()->assertJsonPath('order.order_number', $second);

    $this->sendReceipt($second)->assertCreated()->assertJsonPath('order.status', 'UNDER_REVIEW');
});

it('will not approve a second order for a course the learner has already paid for', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->sendReceipt($first)->assertCreated();
    $this->rejectOrder($first)->assertOk();
    $second = $this->orderLeftByOldCode($first);

    expect($this->revenue())->toBe(0);

    $this->approveOrder($first)->assertOk()->assertJsonPath('order.status', 'PAID');
    expect($this->revenue())->toBe(75000);

    // The same money is not counted twice: the desk is told which order already paid for it.
    $this->approveOrder($second)
        ->assertStatus(409)
        ->assertJsonPath('code', 'duplicate_paid_order')
        ->assertJsonPath('order_number', $first);

    expect($this->revenue())->toBe(75000)
        ->and($this->orderRow($second)->status)->toBe('AWAITING_PAYMENT');

    // The leftover order is closed out, and the learner keeps the course.
    $this->atDesk()->postJson('/api/courses/orders/'.$this->orderId($second).'/cancel')->assertOk();
    expect(($this->opens)())->toBeTrue();
});

it('refuses a receipt for an order whose course another order already paid for', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->rejectOrder($first)->assertOk();
    $second = $this->orderLeftByOldCode($first);
    $this->approveOrder($first)->assertOk();

    $this->sendReceipt($second)
        ->assertStatus(409)
        ->assertJsonPath('code', 'item_already_paid')
        ->assertJsonPath('order_number', $first);

    expect($this->orderRow($second)->status)->toBe('AWAITING_PAYMENT');
    $this->onSite()->getJson("/api/learn/orders/{$second}")
        ->assertOk()
        ->assertJsonPath('continue_with.order_number', $first)
        ->assertJsonPath('continue_with.status', 'PAID');
});

// ── a refund takes back only what that order gave ────────────────────────────

it('keeps the course open when one of two paid orders is refunded', function (string $enrolmentPointsAt) {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($first)->assertOk();
    // Both approved by the code before the fix; the enrolment remembers one of them.
    $second = $this->orderLeftByOldCode($first, 'PAID');
    $pointed = $enrolmentPointsAt === 'first' ? $first : $second;
    DB::table('enrollments')->update(['source_order_id' => $this->orderId($pointed)]);

    $refund = $this->refundOrder($first, ['reason' => 'Paid twice'])->assertOk()->assertJsonPath('order.status', 'REFUNDED');
    expect(($this->opens)())->toBeTrue();
    $refund->assertJsonPath('access.kept', true)->assertJsonPath('access.because', 'other_paid_order');

    $this->asAcademy($this->academy);
    $enrolment = DB::table('enrollments')->first();
    expect($enrolment->status)->toBe('ACTIVE')
        ->and((string) $enrolment->source_order_id)->toBe($this->orderId($second));

    // The last paid order is the last thing holding the course open.
    $refund = $this->refundOrder($second)->assertOk();
    expect(($this->opens)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);
})->with(['first', 'second']);

it('keeps the course open after a refund when a code unlocked it before the order was paid', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $code = ($this->code)();
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $code])->assertOk();

    // Paid in cash at the office afterwards: a first payment, so it is recorded.
    $this->approveOrder($number)->assertOk();
    expect($this->revenue())->toBe(75000);

    $refund = $this->refundOrder($number)->assertOk();
    expect(($this->opens)())->toBeTrue();
    $refund->assertJsonPath('access.kept', true)->assertJsonPath('access.because', 'code');
});

it('pulls the course on a refund when a code was typed after the purchase, and leaves that code whole', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($number)->assertOk();

    // The learner already holds the course, so the code is not spent on it (RedemptionController):
    // the order is still the only thing giving access.
    $code = ($this->code)();
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $code])
        ->assertOk()->assertJsonPath('already_enrolled', true);

    $refund = $this->refundOrder($number)->assertOk();
    expect(($this->opens)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);

    // The code was never used, so it opens the course now.
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $code])
        ->assertOk()->assertJsonPath('already_enrolled', false);
    expect(($this->opens)())->toBeTrue();
});

it('keeps the course open after a refund when the learner had joined it free', function () {
    $number = ($this->buy)()->assertCreated()->json('order.order_number');

    // The course was free for a while, and the learner joined it then.
    $this->atDesk()->patchJson("/api/courses/{$this->courseId}", ['price_minor' => 0])->assertOk();
    $this->onSite()->postJson("/api/learn/courses/{$this->slug}/enroll")->assertOk();
    $this->atDesk()->patchJson("/api/courses/{$this->courseId}", ['price_minor' => 75000])->assertOk();

    $this->approveOrder($number)->assertOk();

    $refund = $this->refundOrder($number)->assertOk();
    expect(($this->opens)())->toBeTrue();
    $refund->assertJsonPath('access.kept', true)->assertJsonPath('access.because', 'other_access');
});

it('keeps the course open after a refund when staff had restored access by hand', function () {
    // Bought, refunded and locked out…
    $old = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($old)->assertOk();
    $this->refundOrder($old)->assertOk();
    expect(($this->opens)())->toBeFalse();

    // …ordered again, and staff let them in by hand before the money arrived.
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    expect($number)->not->toBe($old);
    $learnerId = $this->orderRow($number)->learner_id;
    $this->atDesk()->postJson("/api/courses/learners/{$learnerId}/enrollment", [
        'course_id' => $this->courseId, 'status' => 'ACTIVE',
    ])->assertOk();

    $this->approveOrder($number)->assertOk();
    $refund = $this->refundOrder($number)->assertOk();
    expect(($this->opens)())->toBeTrue();
    $refund->assertJsonPath('access.kept', true)->assertJsonPath('access.because', 'other_access');
});

it('still pulls the course on a refund when the order was the only way in, even bought twice in a row', function () {
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($first)->assertOk();
    $refund = $this->refundOrder($first)->assertOk();
    expect(($this->opens)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);

    // A refunded order is over: buying again is a new order, and a new sale.
    $second = ($this->buy)()->assertCreated()->json('order.order_number');
    expect($second)->not->toBe($first);
    $this->approveOrder($second)->assertOk();
    expect(($this->opens)())->toBeTrue();

    $refund = $this->refundOrder($second)->assertOk();
    expect(($this->opens)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);

    // Kept on purpose is reported as the client's own choice.
    $third = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($third)->assertOk();
    $this->refundOrder($third, ['keep_access' => true])
        ->assertOk()
        ->assertJsonPath('access.kept', true)
        ->assertJsonPath('access.because', 'requested');
    expect(($this->opens)())->toBeTrue();
});

it('does not let a code that staff revoked keep the course open after a later purchase is refunded', function () {
    $code = ($this->code)();
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $code])->assertOk();

    $this->asAcademy($this->academy);
    $learnerId = DB::table('learners')->where('email', 'mariam@example.com')->value('id');
    $this->atDesk()->postJson("/api/courses/learners/{$learnerId}/enrollment", [
        'course_id' => $this->courseId, 'status' => 'REVOKED',
    ])->assertOk();

    // Locked out, so the learner buys the course; the order is now the only thing giving access.
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($number)->assertOk();
    expect(($this->opens)())->toBeTrue();

    $refund = $this->refundOrder($number)->assertOk();
    expect(($this->opens)())->toBeFalse();
    $refund->assertJsonPath('access.kept', false);
});

it('does not hand the course back to an old code after it was removed, bought and refunded', function () {
    // docs/lms/v1/DECISIONS.md, the hole from the 22 December review.
    $code = ($this->code)();
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $code])->assertOk();
    expect(($this->opens)())->toBeTrue();

    $this->asAcademy($this->academy);
    $learnerId = DB::table('learners')->where('email', 'mariam@example.com')->value('id');
    $this->atDesk()->postJson("/api/courses/learners/{$learnerId}/enrollment", [
        'course_id' => $this->courseId, 'status' => 'REVOKED',
    ])->assertOk();
    expect(($this->opens)())->toBeFalse();

    // Bought, approved, refunded: the order gave the course and took it back.
    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($number)->assertOk();
    expect(($this->opens)())->toBeTrue();
    $this->refundOrder($number)->assertOk()->assertJsonPath('access.kept', false);
    expect(($this->opens)())->toBeFalse();

    // The code already gave this course once. Typing it again changes nothing.
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $code])
        ->assertOk()
        ->assertJsonPath('already_redeemed', true)
        ->assertJsonPath('courses', []);
    expect(($this->opens)())->toBeFalse();

    $this->asAcademy($this->academy);
    $row = DB::table('access_codes')->where('academy_id', $this->academy)->where('code', $code)->first();
    expect((int) $row->redemptions_count)->toBe(1)
        ->and(DB::table('code_redemptions')->where('code_id', $row->id)->count())->toBe(1)
        ->and(DB::table('enrollments')->where('academy_id', $this->academy)->value('status'))->toBe('REVOKED');

    // Something new opens it again: a code the learner has not used, counted as a use.
    $fresh = ($this->code)();
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $fresh])
        ->assertOk()->assertJsonPath('already_redeemed', false);
    expect(($this->opens)())->toBeTrue();
});

it('keeps a bought course open after a refund when a code the learner has used covers it too', function (string $boughtFirst) {
    // A two-course code. The learner uses it for the other course; this one they buy, either before
    // using the code or while the code was still waiting for this course to open.
    $this->atDesk();
    $otherId = $this->postJson('/api/courses', ['title' => 'Physics 101', 'price_minor' => 50000])
        ->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$otherId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->postJson("/api/courses/{$otherId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated();
    $this->postJson("/api/courses/{$otherId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $bundle = $this->postJson('/api/courses/codes/batch', [
        'course_ids' => [$this->courseId, $otherId], 'count' => 1, 'max_redemptions' => 1,
    ])->assertCreated()->json('codes.0.code');
    $redeem = fn () => $this->onSite()->postJson('/api/learn/redeem', ['code' => $bundle])->assertOk();
    $publish = fn (string $status) => $this->atDesk()
        ->postJson("/api/courses/{$this->courseId}/publish", ['status' => $status])->assertOk();
    $enrollment = function (string $status): void {
        $this->asAcademy($this->academy);
        $learnerId = DB::table('learners')->where('academy_id', $this->academy)->where('email', 'mariam@example.com')->value('id');
        $this->atDesk()->postJson("/api/courses/learners/{$learnerId}/enrollment", [
            'course_id' => $this->courseId, 'status' => $status,
        ])->assertOk();
    };

    if ($boughtFirst === 'bought, then the code') {
        $number = ($this->buy)()->assertCreated()->json('order.order_number');
        $this->approveOrder($number)->assertOk();
        $redeem()->assertJsonPath('already_redeemed', false)->assertJsonCount(2, 'courses');
    } else {
        $publish('DRAFT');
        $redeem()->assertJsonPath('pending_count', 1)->assertJsonCount(1, 'courses');
        $publish('PUBLISHED');
        $number = ($this->buy)()->assertCreated()->json('order.order_number');
        $this->approveOrder($number)->assertOk();
    }
    expect(($this->opens)())->toBeTrue();

    // The money goes back. The code is still theirs, and it covers this course.
    $this->refundOrder($number)->assertOk()
        ->assertJsonPath('access.kept', true)->assertJsonPath('access.because', 'code');
    expect(($this->opens)())->toBeTrue()
        ->and($this->revenue())->toBe(0);

    // From here the course is the code's, and the office can take it away for good: typing the code
    // again does not undo that, and neither does buying the course and having the money returned.
    $enrollment('REVOKED');
    $redeem()->assertJsonPath('already_redeemed', true);
    expect(($this->opens)())->toBeFalse();
    $again = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($again)->assertOk();
    $redeem();
    $this->refundOrder($again)->assertOk()->assertJsonPath('access.kept', false);
    $redeem();
    expect(($this->opens)())->toBeFalse();

    $this->asAcademy($this->academy);
    expect((int) DB::table('access_codes')->where('academy_id', $this->academy)->where('code', $bundle)->value('redemptions_count'))->toBe(1);
})->with(['bought, then the code', 'the code, then bought']);

it('does not count a used code as a source once it was switched off or its course stopped taking codes', function (string $closed) {
    $otherId = $this->atDesk()->postJson('/api/courses', ['title' => 'Physics 101', 'price_minor' => 50000])
        ->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$otherId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->postJson("/api/courses/{$otherId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated();
    $this->postJson("/api/courses/{$otherId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $issued = $this->postJson('/api/courses/codes/batch', [
        'course_ids' => [$this->courseId, $otherId], 'count' => 1, 'max_redemptions' => 1,
    ])->assertCreated()->json('codes.0');

    $this->postJson("/api/courses/{$this->courseId}/publish", ['status' => 'DRAFT'])->assertOk();
    $this->onSite()->postJson('/api/learn/redeem', ['code' => $issued['code']])->assertOk();
    $this->atDesk()->postJson("/api/courses/{$this->courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();

    if ($closed === 'the code') {
        $id = collect($this->getJson('/api/courses/codes')->json('codes'))->firstWhere('code', $issued['code'])['id'];
        $this->patchJson("/api/courses/codes/{$id}", ['is_active' => false])->assertOk();
    } else {
        $this->patchJson("/api/courses/{$this->courseId}", ['code_enabled' => false])->assertOk();
    }

    $number = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->approveOrder($number)->assertOk();
    $this->refundOrder($number)->assertOk()->assertJsonPath('access.kept', false);
    expect(($this->opens)())->toBeFalse();
})->with(['the code', 'the course']);

// ── what is already in a database ────────────────────────────────────────────

it('lists the overlapping orders already in a database for a person to settle, and changes nothing', function () {
    // A clean shop: one order, rejected and waiting for a better receipt.
    $first = ($this->buy)()->assertCreated()->json('order.order_number');
    $this->sendReceipt($first)->assertCreated();
    $this->rejectOrder($first)->assertOk();

    $this->artisan('lms:order-overlaps', ['--academy' => $this->academy])
        ->expectsOutputToContain('No overlapping orders.')
        ->assertSuccessful();

    // Two orders that can both still become a sale.
    $second = $this->orderLeftByOldCode($first);
    $this->artisan('lms:order-overlaps', ['--academy' => $this->academy])
        ->expectsOutputToContain('more than one order still open: Mariam Ali <mariam@example.com> · course "Chemistry 101" · '
            ."{$first} REJECTED 750.00 EGP, {$second} AWAITING_PAYMENT 750.00 EGP")
        ->assertSuccessful();

    // Both paid, as the older code allowed, with nobody enrolled: neither went through an approval.
    $this->asAcademy($this->academy);
    DB::table('course_orders')->update(['status' => 'PAID', 'confirmed_at' => now()]);
    $snapshot = fn () => [
        DB::table('course_orders')->orderBy('order_number')->get(['order_number', 'status', 'updated_at'])->toJson(),
        DB::table('enrollments')->count(),
        DB::table('audit_log')->count(),
    ];
    $this->asAcademy($this->academy);
    $before = $snapshot();

    $this->artisan('lms:order-overlaps')
        ->expectsOutputToContain('paid more than once: Mariam Ali <mariam@example.com> · course "Chemistry 101"')
        ->expectsOutputToContain("paid, but the buyer cannot open it: {$first}")
        ->expectsOutputToContain('Nothing was changed.')
        ->assertSuccessful();

    $this->asAcademy($this->academy);
    expect($snapshot())->toBe($before);
});
