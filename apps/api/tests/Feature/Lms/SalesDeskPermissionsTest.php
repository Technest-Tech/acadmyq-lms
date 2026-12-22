<?php

declare(strict_types=1);

use App\Models\User;
use Database\Seeders\DemoAcademySeeder;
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
 * The office side of an order (docs/lms/v1 BACKLOG V1-08, docs/lms/10 §4).
 *
 * Two different levels of trust, and a delegated employee may hold one without the other:
 *  - `course_order.manage`: decide an order — approve, reject, refund, cancel;
 *  - `payment_method.manage`: change the accounts the buyers' money is sent to.
 * The selling currency is a third (`payment_settings.manage`, or `settings.manage` on the academy
 * page), and neither of the two above carries it.
 *
 * And a rejected order: the desk can still approve it as it stands (money that arrived another
 * way, a rejection made by mistake), which makes it one sale and opens the course.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('local');

    $this->subdomain = 'desk';
    // A client holding both products. The role builder and staff logins belong to the management
    // product (FeatureCatalog: `custom_roles`, `staff`), so this is the client that can delegate.
    $this->academy = $this->createAcademy(modules: ['MANAGEMENT', 'LMS'], overrides: [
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
            'type' => 'INSTAPAY',
            'account_number' => 'noor@instapay',
            'account_name' => 'Noor Academy',
            'is_active' => true,
        ]],
    ])->assertOk();
    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();

    $this->courseId = $courseId;
    $this->slug = $this->getJson("/api/courses/{$courseId}")->json('course.slug');

    /** A staff login whose role, built by the owner in the role builder, holds exactly these capabilities. */
    $this->staffWith = function (string $name, array $capabilities): User {
        app()['auth']->forgetGuards();
        $this->flushSession();
        $this->flushHeaders();
        Sanctum::actingAs($this->owner);
        $code = $this->postJson('/api/roles', ['name' => $name, 'permissions' => $capabilities])
            ->assertCreated()->json('code');

        return $this->makeUser($this->academy, $code, ['email' => Str::slug($name).'@desk.test']);
    };

    /** The next request is made by this staff login. */
    $this->as = function (User $user): static {
        app()['auth']->forgetGuards();
        $this->flushSession();
        $this->flushHeaders();
        Sanctum::actingAs($user);

        return $this;
    };

    /** A learner on the site with an order for the course; returns the order number. */
    $this->orderFrom = function (string $email, bool $withReceipt = true): string {
        app()['auth']->forgetGuards();
        $this->flushHeaders();
        $this->learnerToken = $this->withHeaders(['X-Academy' => $this->subdomain])
            ->postJson('/api/learn/auth/register', [
                'full_name' => 'Learner', 'email' => $email, 'password' => 'password123',
            ])->assertCreated()->json('token');
        $number = $this->onSite()
            ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])
            ->assertCreated()->json('order.order_number');
        if ($withReceipt) {
            $this->sendReceipt($number)->assertCreated();
        }
        $this->flushHeaders();

        return $number;
    };

    $this->accounts = function (): array {
        $this->asAcademy($this->academy);

        return DB::table('lms_payment_methods')->where('academy_id', $this->academy)->orderBy('type')
            ->get(['type', 'account_number', 'is_active'])
            ->map(fn (object $m): array => [(string) $m->type, $m->account_number, (bool) $m->is_active])->all();
    };

    $this->currency = function (): string {
        $this->asSuperAdmin();
        $currency = (string) DB::table('academies')->where('id', $this->academy)->value('default_currency');
        $this->clearTenantContext();

        return $currency;
    };
});

const DESK_ACCOUNTS = [['INSTAPAY', 'noor@instapay', true]];

// ── two capabilities, held apart ─────────────────────────────────────────────

it('lets a receipt reviewer decide orders and nothing about where the money goes', function () {
    $approve = ($this->orderFrom)('approve@example.com');
    $reject = ($this->orderFrom)('reject@example.com');
    $cancel = ($this->orderFrom)('cancel@example.com', withReceipt: false);

    $reviewer = ($this->staffWith)('Receipt reviewer', ['course_order.read', 'course_order.manage']);
    ($this->as)($reviewer);

    // The queue, an order, its receipt and the accounts the money should have reached.
    $this->getJson('/api/courses/orders')->assertOk()->assertJsonCount(3, 'rows');
    $this->getJson('/api/courses/orders/summary')->assertOk();
    $id = $this->orderId($approve);
    ($this->as)($reviewer);
    $receiptId = $this->getJson("/api/courses/orders/{$id}")->assertOk()->json('receipts.0.id');
    $this->get("/api/courses/orders/{$id}/receipts/{$receiptId}/file")->assertOk();
    $this->getJson('/api/courses/payment-methods')->assertOk()->assertJsonPath('active_count', 1);

    // Every decision.
    $this->postJson("/api/courses/orders/{$id}/approve")->assertOk()->assertJsonPath('order.status', 'PAID');
    $this->postJson("/api/courses/orders/{$id}/refund", ['reason' => 'Paid twice'])
        ->assertOk()->assertJsonPath('order.status', 'REFUNDED');
    $rejectId = $this->orderId($reject);
    $cancelId = $this->orderId($cancel);
    ($this->as)($reviewer);
    $this->postJson("/api/courses/orders/{$rejectId}/reject", ['reason' => 'The amount does not match.'])
        ->assertOk()->assertJsonPath('order.status', 'REJECTED');
    $this->postJson("/api/courses/orders/{$cancelId}/cancel")->assertOk()->assertJsonPath('order.status', 'CANCELLED');

    // Not one thing about the receiving accounts: add, edit, switch off, empty. There is no delete:
    // an account is removed by saving it blank through the same route.
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'VODAFONE_CASH', 'account_number' => '01000000000', 'is_active' => true,
    ]]])->assertForbidden();
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'mine@instapay', 'is_active' => true,
    ]]])->assertForbidden();
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'noor@instapay', 'is_active' => false,
    ]]])->assertForbidden();
    $this->putJson('/api/courses/payment-methods', ['methods' => [['type' => 'INSTAPAY']]])->assertForbidden();
    $this->deleteJson('/api/courses/payment-methods')->assertStatus(405);
    // Nor the currency, from either page that edits it.
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])->assertForbidden();
    $this->patchJson('/api/academy', ['default_currency' => 'SAR'])->assertForbidden();

    expect(($this->accounts)())->toBe(DESK_ACCOUNTS)
        ->and(($this->currency)())->toBe('EGP');
});

it('lets the keeper of the receiving accounts change them and decide no order', function () {
    $number = ($this->orderFrom)('buyer@example.com');
    $id = $this->orderId($number);

    $keeper = ($this->staffWith)('Accounts keeper', ['payment_method.manage']);
    ($this->as)($keeper);

    // Their own screen opens, and saves: add an account, edit one, switch one off.
    $this->getJson('/api/courses/payment-methods')->assertOk()->assertJsonPath('active_count', 1);
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'VODAFONE_CASH', 'account_number' => '01000000000', 'is_active' => true,
    ]]])->assertOk()->assertJsonPath('active_count', 2);
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'office@instapay', 'is_active' => true,
    ]]])->assertOk();
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'VODAFONE_CASH', 'account_number' => '01000000000', 'is_active' => false,
    ]]])->assertOk()->assertJsonPath('active_count', 1);
    expect(($this->accounts)())->toBe([['INSTAPAY', 'office@instapay', true], ['VODAFONE_CASH', '01000000000', false]]);

    // No order: not the queue, not one order, not its receipt, not a decision.
    ($this->as)($keeper);
    $this->getJson('/api/courses/orders')->assertForbidden();
    $this->getJson('/api/courses/orders/summary')->assertForbidden();
    $this->getJson("/api/courses/orders/{$id}")->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/approve")->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/reject", ['reason' => 'No.'])->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/refund")->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/cancel")->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/status", ['status' => 'PAID'])->assertForbidden();
    // The currency is not theirs either.
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])->assertForbidden();
    $this->patchJson('/api/academy', ['default_currency' => 'SAR'])->assertForbidden();

    expect($this->orderRow($number)->status)->toBe('UNDER_REVIEW')
        ->and(($this->currency)())->toBe('EGP');
});

it('does not let someone who only watches the queue decide an order or touch an account', function () {
    $number = ($this->orderFrom)('buyer@example.com');
    $id = $this->orderId($number);

    ($this->as)(($this->staffWith)('Queue watcher', ['course_order.read']));

    $this->getJson('/api/courses/orders')->assertOk();
    $this->getJson("/api/courses/orders/{$id}")->assertOk();
    $this->postJson("/api/courses/orders/{$id}/approve")->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/reject", ['reason' => 'No.'])->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/cancel")->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/status", ['status' => 'PAID'])->assertForbidden();
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'mine@instapay', 'is_active' => true,
    ]]])->assertForbidden();

    expect($this->orderRow($number)->status)->toBe('UNDER_REVIEW')
        ->and(($this->accounts)())->toBe(DESK_ACCOUNTS);
});

it('keeps both from someone whose role holds neither', function () {
    $number = ($this->orderFrom)('buyer@example.com');
    $id = $this->orderId($number);

    ($this->as)(($this->staffWith)('Course builder', ['course.read', 'course.manage', 'learner.read']));

    $this->getJson('/api/courses/orders')->assertForbidden();
    $this->getJson('/api/courses/payment-methods')->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/approve")->assertForbidden();
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'mine@instapay', 'is_active' => true,
    ]]])->assertForbidden();

    expect($this->orderRow($number)->status)->toBe('UNDER_REVIEW')
        ->and(($this->accounts)())->toBe(DESK_ACCOUNTS);
});

it('gives the built-in accountant the orders and not the receiving accounts', function () {
    $number = ($this->orderFrom)('buyer@example.com');
    $id = $this->orderId($number);

    ($this->as)($this->makeUser($this->academy, 'ACCOUNTANT', ['email' => 'accountant@desk.test']));

    $this->getJson('/api/courses/orders')->assertOk();
    $this->postJson("/api/courses/orders/{$id}/approve")->assertOk()->assertJsonPath('order.status', 'PAID');
    $this->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'mine@instapay', 'is_active' => true,
    ]]])->assertForbidden();
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])->assertForbidden();

    expect(($this->accounts)())->toBe(DESK_ACCOUNTS);
});

it('holds the same split for staff who sign in with their own email and password', function () {
    $number = ($this->orderFrom)('buyer@example.com');
    $id = $this->orderId($number);
    $reviewer = ($this->staffWith)('Receipt reviewer', ['course_order.read', 'course_order.manage']);
    $keeper = ($this->staffWith)('Accounts keeper', ['payment_method.manage']);

    // The browser's own way in: a session cookie from the login page, no test shortcut.
    $signIn = function (User $user): void {
        app()['auth']->forgetGuards();
        $this->flushSession();
        $this->flushHeaders();
        $this->withHeaders(['Referer' => 'http://localhost', 'Origin' => 'http://localhost']);
        $this->postJson('/api/auth/login', ['email' => $user->email, 'password' => $this->userPassword])
            ->assertOk()->assertJsonPath('academyId', $this->academy);
        app()['auth']->forgetGuards();
    };
    $swap = ['methods' => [['type' => 'INSTAPAY', 'account_number' => 'mine@instapay', 'is_active' => true]]];

    $signIn($keeper);
    $this->postJson("/api/courses/orders/{$id}/approve")->assertForbidden();
    expect($this->orderRow($number)->status)->toBe('UNDER_REVIEW');

    $signIn($reviewer);
    $this->putJson('/api/courses/payment-methods', $swap)->assertForbidden();
    $this->putJson('/api/courses/payment-currency', ['currency' => 'SAR'])->assertForbidden();
    $this->postJson("/api/courses/orders/{$id}/approve")->assertOk()->assertJsonPath('order.status', 'PAID');
    expect(($this->accounts)())->toBe(DESK_ACCOUNTS)
        ->and($this->orderRow($number)->decided_by)->toBe($reviewer->id);

    $signIn($keeper);
    $this->postJson("/api/courses/orders/{$id}/refund")->assertForbidden();
    $this->putJson('/api/courses/payment-methods', $swap)->assertOk();
    expect(($this->accounts)())->toBe([['INSTAPAY', 'mine@instapay', true]])
        ->and($this->orderRow($number)->status)->toBe('PAID');
});

// ── a rejected order at the desk ─────────────────────────────────────────────

it('approves a rejected order as it stands: one sale, the course opens, the learner is told', function () {
    $number = ($this->orderFrom)('buyer@example.com');
    $id = $this->orderId($number);
    $token = $this->learnerToken;
    $opens = function () use ($token): bool {
        app()['auth']->forgetGuards();
        $this->flushHeaders();

        return $this->withHeaders(['X-Academy' => $this->subdomain, 'Authorization' => "Bearer {$token}"])
            ->getJson("/api/learn/courses/{$this->slug}/content")->status() === 200;
    };
    $desk = function (): static {
        $this->flushHeaders();

        return $this->atDesk();
    };

    $desk()->postJson("/api/courses/orders/{$id}/reject", ['reason' => 'The amount does not match.'])->assertOk();
    expect($opens())->toBeFalse();

    // Rejected twice is not a thing; the order is still the learner's to fix or the desk's to approve.
    $desk()->postJson("/api/courses/orders/{$id}/reject", ['reason' => 'Again.'])
        ->assertStatus(422)->assertJsonPath('code', 'order_not_rejectable');
    $desk()->postJson("/api/courses/orders/{$id}/refund")
        ->assertStatus(422)->assertJsonPath('code', 'order_not_refundable');

    // The buyer settled it another way. The desk approves the order it had rejected.
    $desk()->postJson("/api/courses/orders/{$id}/approve")->assertOk()
        ->assertJsonPath('order.status', 'PAID')
        ->assertJsonPath('order.rejection_reason', null);
    // Pressed twice: still one sale.
    $desk()->postJson("/api/courses/orders/{$id}/approve")->assertOk()->assertJsonPath('order.status', 'PAID');
    expect($this->revenue())->toBe(75000)
        ->and($opens())->toBeTrue();

    $this->asAcademy($this->academy);
    $order = DB::table('course_orders')->where('academy_id', $this->academy)->where('id', $id)->first();
    $notified = DB::table('learner_notifications')->where('academy_id', $this->academy)
        ->where('learner_id', $order->learner_id)->pluck('type')->all();
    expect($notified)->toEqualCanonicalizing(['RECEIPT_RECEIVED', 'ORDER_REJECTED', 'ORDER_APPROVED'])
        ->and(DB::table('enrollments')->where('academy_id', $this->academy)->where('learner_id', $order->learner_id)->count())->toBe(1);

    // An order that is over cannot be approved back to life.
    $desk()->postJson("/api/courses/orders/{$id}/refund")->assertOk();
    $desk()->postJson("/api/courses/orders/{$id}/approve")
        ->assertStatus(422)->assertJsonPath('code', 'order_not_approvable');
    $cancelled = ($this->orderFrom)('other@example.com', withReceipt: false);
    $cancelledId = $this->orderId($cancelled);
    $desk()->postJson("/api/courses/orders/{$cancelledId}/cancel")->assertOk();
    $desk()->postJson("/api/courses/orders/{$cancelledId}/approve")
        ->assertStatus(422)->assertJsonPath('code', 'order_not_approvable');
    expect($this->revenue())->toBe(0);
});
