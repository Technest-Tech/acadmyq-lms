<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SellsLmsItems;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SellsLmsItems::class);

/**
 * Every refusal a learner can meet between the course link and the first lesson carries a stable
 * `code` (docs/lms/v1 BACKLOG V1-08). The site translates the code; the English `message` beside it
 * is for logs and for an older client, and is never what an Arabic site should print.
 *
 * A refusal about one field keeps the `errors.<field>` shape a validation error has, so nothing
 * that read it before breaks.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('local');

    $this->subdomain = 'refusals';
    $this->academy = $this->createAcademy(modules: [], overrides: [
        'client_type' => 'LMS',
        'subdomain' => $this->subdomain,
        'default_currency' => 'EGP',
    ]);
    $this->subscription = $this->createModuleSubscription($this->academy, 'LMS', [
        'plan_id' => DB::table('plans')->where('code', 'LMS_BASIC')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);

    /** @return array{id: string, slug: string} */
    $this->course = function (string $title, int $price = 75000, array $extra = []): array {
        $this->atDesk();
        $id = $this->postJson('/api/courses', ['title' => $title, 'price_minor' => $price] + $extra)
            ->assertCreated()->json('courseId');
        $section = $this->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
        $this->postJson("/api/courses/{$id}/lessons", [
            'section_id' => $section, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
        ])->assertCreated();

        return ['id' => $id, 'slug' => $this->getJson("/api/courses/{$id}")->json('course.slug')];
    };
    $this->publish = fn (string $id): TestResponse => $this->atDesk()
        ->postJson("/api/courses/{$id}/publish", ['status' => 'PUBLISHED']);

    $this->putJson('/api/courses/payment-methods', [
        'methods' => [[
            'type' => 'INSTAPAY',
            'account_number' => 'noor@instapay',
            'account_name' => 'Noor Academy',
            'is_active' => true,
        ]],
    ])->assertOk();

    $paid = ($this->course)('Chemistry 101');
    ($this->publish)($paid['id'])->assertOk();
    $this->courseId = $paid['id'];
    $this->slug = $paid['slug'];

    $this->visitor = function (): static {
        app()['auth']->forgetGuards();
        $this->flushHeaders();

        return $this->withHeaders(['X-Academy' => $this->subdomain]);
    };
    $this->register = fn (string $email): TestResponse => ($this->visitor)()
        ->postJson('/api/learn/auth/register', [
            'full_name' => 'Learner', 'email' => $email, 'password' => 'password123',
        ]);

    $this->learnerToken = ($this->register)('mariam@example.com')->assertCreated()->json('token');

    $this->buy = fn (): string => $this->onSite()
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])
        ->assertCreated()->json('order.order_number');

    $this->code = fn (array $extra = []): string => $this->atDesk()->postJson('/api/courses/codes/batch', [
        'course_ids' => [$this->courseId], 'count' => 1, 'max_redemptions' => 1,
    ] + $extra)->assertCreated()->json('codes.0.code');

    /** Cap the site at this many active learners. */
    $this->capLearners = function (int $max): void {
        $this->asAcademy($this->academy);
        DB::table('module_subscriptions')->where('id', $this->subscription)
            ->update(['overrides' => json_encode(['limits' => ['maxLearners' => $max]])]);
        $this->clearTenantContext();
    };

    $this->learnerCount = function (): int {
        $this->asAcademy($this->academy);

        return DB::table('learners')->where('academy_id', $this->academy)->count();
    };
});

// ── registering and signing in ───────────────────────────────────────────────

it('tells someone who already has an account to sign in, even when the site is full', function () {
    ($this->capLearners)(1);

    // The one seat is taken by the learner registered in the setup.
    ($this->register)('new@example.com')
        ->assertStatus(402)
        ->assertJsonPath('code', 'learner_limit_reached');

    // Registering again with the email that holds that seat is not a question about seats.
    ($this->register)('MARIAM@example.com')
        ->assertStatus(422)
        ->assertJsonPath('code', 'email_taken')
        ->assertJsonValidationErrors('email');

    expect(($this->learnerCount)())->toBe(1);
});

it('still refuses a new email on a full site, and still lets the existing learner in', function () {
    ($this->capLearners)(1);

    ($this->register)('new@example.com')->assertStatus(402)->assertJsonPath('code', 'learner_limit_reached');
    expect(($this->learnerCount)())->toBe(1);

    ($this->visitor)()->postJson('/api/learn/auth/login', [
        'email' => 'mariam@example.com', 'password' => 'password123',
    ])->assertOk();

    // A free seat again: the new email registers.
    ($this->capLearners)(2);
    ($this->register)('new@example.com')->assertCreated();
    ($this->register)('third@example.com')->assertStatus(402);
});

it('names a duplicate email, a wrong password and a blocked account apart', function () {
    ($this->register)('mariam@example.com')
        ->assertStatus(422)
        ->assertJsonPath('code', 'email_taken')
        ->assertJsonValidationErrors('email');

    $login = fn (string $email, string $password): TestResponse => ($this->visitor)()
        ->postJson('/api/learn/auth/login', ['email' => $email, 'password' => $password]);

    $login('mariam@example.com', 'wrong-password')
        ->assertStatus(422)->assertJsonPath('code', 'invalid_credentials')->assertJsonValidationErrors('email');
    // An unknown email reads exactly like a wrong password: the site does not say who has an account.
    $login('nobody@example.com', 'password123')
        ->assertStatus(422)->assertJsonPath('code', 'invalid_credentials');

    $this->asAcademy($this->academy);
    DB::table('learners')->where('academy_id', $this->academy)->update(['status' => 'BLOCKED']);
    $login('mariam@example.com', 'password123')
        ->assertStatus(422)->assertJsonPath('code', 'account_blocked')->assertJsonValidationErrors('email');
    // The password is checked first: a stranger is not told the account is blocked.
    $login('mariam@example.com', 'wrong-password')->assertJsonPath('code', 'invalid_credentials');

    // A token issued before the block stops working, with the same code.
    $this->onSite()->getJson('/api/learn/me')->assertStatus(403)->assertJsonPath('code', 'account_blocked');
});

// ── codes ────────────────────────────────────────────────────────────────────

it('gives each code refusal its own code, and writes nothing', function () {
    $expired = ($this->code)(['expires_at' => now()->addDay()->toIso8601String()]);
    $off = ($this->code)();
    $spent = ($this->code)();
    $orphan = ($this->code)();

    $offId = collect($this->atDesk()->getJson('/api/courses/codes')->json('codes'))->firstWhere('code', $off)['id'];
    $this->patchJson("/api/courses/codes/{$offId}", ['is_active' => false])->assertOk();

    $other = ($this->register)('other@example.com')->assertCreated()->json('token');
    $redeem = function (string $code, ?string $token = null): TestResponse {
        app()['auth']->forgetGuards();
        $this->flushHeaders();

        return $this->withHeaders([
            'X-Academy' => $this->subdomain,
            'Authorization' => 'Bearer '.($token ?? $this->learnerToken),
        ])->postJson('/api/learn/redeem', ['code' => $code]);
    };
    $redeem($spent, $other)->assertOk();
    $this->travel(2)->days();

    $redeem('NO-SUCH-CODE')->assertStatus(422)->assertJsonPath('code', 'code_invalid')->assertJsonValidationErrors('code');
    $redeem($off)->assertStatus(422)->assertJsonPath('code', 'code_inactive')->assertJsonValidationErrors('code');
    $redeem($expired)->assertStatus(422)->assertJsonPath('code', 'code_expired')->assertJsonValidationErrors('code');
    $redeem($spent)->assertStatus(422)->assertJsonPath('code', 'code_used_up')->assertJsonValidationErrors('code');

    // The course stops taking codes: a code minted for it opens nothing any more.
    $this->atDesk()->patchJson("/api/courses/{$this->courseId}", ['code_enabled' => false])->assertOk();
    $redeem($orphan)->assertStatus(422)->assertJsonPath('code', 'code_no_courses')->assertJsonValidationErrors('code');

    $this->asAcademy($this->academy);
    expect(DB::table('code_redemptions')->where('academy_id', $this->academy)->count())->toBe(1)
        ->and(DB::table('enrollments')->where('academy_id', $this->academy)->count())->toBe(1)
        ->and((int) DB::table('access_codes')->where('academy_id', $this->academy)->sum('redemptions_count'))->toBe(1);
});

// ── the receipt ──────────────────────────────────────────────────────────────

it('refuses a receipt that is too big, of the wrong type or missing, and says what is allowed', function () {
    $number = ($this->buy)();
    $send = fn (array $body): TestResponse => $this->onSite()->post("/api/learn/orders/{$number}/receipt", $body);
    $allowed = fn (TestResponse $r): TestResponse => $r
        ->assertStatus(422)
        ->assertJsonValidationErrors('receipt')
        ->assertJsonPath('max_mb', 8)
        ->assertJsonPath('types', ['jpg', 'jpeg', 'png', 'webp', 'heic', 'pdf']);

    $allowed($send(['receipt' => UploadedFile::fake()->create('receipt.jpg', 9000, 'image/jpeg')]))
        ->assertJsonPath('code', 'receipt_too_large');
    $allowed($send(['receipt' => UploadedFile::fake()->create('receipt.docx', 20, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')]))
        ->assertJsonPath('code', 'receipt_wrong_type');
    $allowed($send([]))->assertJsonPath('code', 'receipt_missing');

    // A file PHP itself turned away for its size (upload_max_filesize) arrives broken, not absent.
    $path = tempnam(sys_get_temp_dir(), 'rcpt');
    $allowed($send(['receipt' => new UploadedFile($path, 'receipt.jpg', 'image/jpeg', UPLOAD_ERR_INI_SIZE, true)]))
        ->assertJsonPath('code', 'receipt_too_large');
    @unlink($path);

    // Nothing was kept, and the order is where it was.
    $this->asAcademy($this->academy);
    expect(DB::table('course_order_receipts')->where('academy_id', $this->academy)->count())->toBe(0)
        ->and($this->orderRow($number)->status)->toBe('AWAITING_PAYMENT')
        ->and(Storage::disk('local')->allFiles())->toBe([]);

    // What is allowed still goes through: a PDF from the bank, and a photo.
    $send(['receipt' => UploadedFile::fake()->create('transfer.pdf', 300, 'application/pdf')])->assertCreated();
    $send(['receipt' => UploadedFile::fake()->image('again.png')])->assertCreated();
});

// ── books and lessons ────────────────────────────────────────────────────────

it('codes the refusals of a free book and of a lesson that is not there', function () {
    $this->atDesk();
    $book = function (string $title, int $price): array {
        $id = $this->postJson('/api/courses/products', ['title' => $title, 'price_minor' => $price])
            ->assertCreated()->json('productId');
        $this->asAcademy($this->academy);
        DB::table('digital_products')->where('academy_id', $this->academy)->where('id', $id)->update(['status' => 'PUBLISHED']);

        return [$id, (string) DB::table('digital_products')->where('academy_id', $this->academy)->where('id', $id)->value('slug')];
    };
    [, $paid] = $book('Paid book', 5000);
    [, $empty] = $book('Free book', 0);

    $this->onSite()->postJson("/api/learn/products/{$paid}/claim")->assertStatus(422)->assertJsonPath('code', 'item_not_free');
    $this->onSite()->postJson("/api/learn/products/{$empty}/claim")->assertStatus(422)->assertJsonPath('code', 'item_not_ready');
    $this->onSite()->postJson('/api/learn/products/no-such-book/claim')->assertStatus(404)->assertJsonPath('code', 'item_not_found');

    $this->onSite()->getJson('/api/learn/courses/no-such-course/content')->assertStatus(404)->assertJsonPath('code', 'course_not_found');
    $this->onSite()->getJson('/api/learn/lessons/'.Str::uuid().'/playback')->assertStatus(404)->assertJsonPath('code', 'lesson_not_found');

    $this->asAcademy($this->academy);
    expect(DB::table('product_entitlements')->where('academy_id', $this->academy)->count())->toBe(0);
});

// ── buying and following the order ───────────────────────────────────────────

it('codes every refusal between the checkout and the order page', function () {
    $free = ($this->course)('Free taster', 0);
    ($this->publish)($free['id'])->assertOk();

    // A free course has no checkout.
    $this->onSite()->getJson("/api/learn/checkout/{$free['slug']}")
        ->assertStatus(422)->assertJsonPath('code', 'course_is_free');
    $this->onSite()->postJson("/api/learn/courses/{$free['slug']}/orders", ['accept_terms' => true])
        ->assertStatus(422)->assertJsonPath('code', 'course_is_free');
    // A paid course has no free join.
    $this->onSite()->postJson("/api/learn/courses/{$this->slug}/enroll")
        ->assertStatus(403)->assertJsonPath('code', 'course_not_free');
    // Not enrolled: the lessons stay shut.
    $this->onSite()->getJson("/api/learn/courses/{$this->slug}/content")
        ->assertStatus(403)->assertJsonPath('code', 'not_enrolled');

    $number = ($this->buy)();

    // A receiving account that is not live cannot be chosen.
    $this->onSite()->postJson("/api/learn/orders/{$number}/method", ['payment_method_id' => (string) Str::uuid()])
        ->assertStatus(422)->assertJsonPath('code', 'payment_method_unavailable');

    $this->sendReceipt($number)->assertCreated();
    $methodId = $this->orderRow($number)->payment_method_id;
    $this->onSite()->postJson("/api/learn/orders/{$number}/method", ['payment_method_id' => $methodId])
        ->assertStatus(422)->assertJsonPath('code', 'order_under_review');

    $this->approveOrder($number)->assertOk();

    // Paid: nothing left to pay, cancel or buy again.
    $this->sendReceipt($number)->assertStatus(422)->assertJsonPath('code', 'order_closed');
    $this->onSite()->postJson("/api/learn/orders/{$number}/cancel")
        ->assertStatus(422)->assertJsonPath('code', 'order_not_cancellable');
    $this->onSite()->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])
        ->assertStatus(409)->assertJsonPath('code', 'already_enrolled')->assertJsonPath('reason', 'already_enrolled');
    expect($this->orderRow($number)->status)->toBe('PAID');

    // An order that is not this learner's, or does not exist, is simply not found.
    $this->onSite()->getJson('/api/learn/orders/NO-SUCH')->assertStatus(404)->assertJsonPath('code', 'order_not_found');
});

it('tells a learner whose free access was removed that it was removed', function () {
    $free = ($this->course)('Free taster', 0);
    ($this->publish)($free['id'])->assertOk();
    $this->onSite()->postJson("/api/learn/courses/{$free['slug']}/enroll")->assertOk();

    $this->asAcademy($this->academy);
    DB::table('enrollments')->where('academy_id', $this->academy)->update(['status' => 'REVOKED']);

    $this->onSite()->postJson("/api/learn/courses/{$free['slug']}/enroll")
        ->assertStatus(403)->assertJsonPath('code', 'access_revoked');
    $this->onSite()->getJson("/api/learn/courses/{$free['slug']}/content")
        ->assertStatus(403)->assertJsonPath('code', 'not_enrolled');
});
