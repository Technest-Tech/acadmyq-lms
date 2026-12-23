<?php

declare(strict_types=1);

use App\Jobs\ExpireAcademyTrialsJob;
use App\Services\Lms\CourseSale;
use App\Services\Lms\SiteStanding;
use App\Services\PlatformAccounts;
use App\Support\Audit;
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
 * V1-07 (docs/lms/14 R7, A02, A11) — what a course site does when the trainer's plan ends.
 *
 * {@see SiteStanding} is the one rule. OPEN while the course platform is live; LAPSED when the plan
 * ended by its own lifecycle (a trial ran out, the module was paused for non-payment): the site
 * stays up for the people who already have something there and starts nothing new; CLOSED (404, as
 * before) for a deliberate Super Admin suspension, a deleted client, a client that never had the
 * course platform, or a lapse older than `lms.lapsed_access_days`.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    config(['lms.lapsed_access_days' => null, 'sanctum.stateful' => ['localhost:3000']]);
    Storage::fake('local');

    $this->admin = $this->makeUser(null, 'SUPER_ADMIN');
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS',
        'subdomain' => 'standing',
        'default_currency' => 'EGP',
        'name' => 'Standing Academy',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'trainer@standing.test']);
    $this->clearTenantContext();
});

/**
 * A request on a course site, anonymous or as one learner, carrying nothing over from the last one —
 * not even a staff sign-in's session, which the test session store would otherwise keep.
 */
function standingSite(?string $token = null, string $handle = 'standing'): mixed
{
    app()['auth']->forgetGuards();
    test()->flushSession();
    test()->flushHeaders();

    return test()->withHeaders(['X-Academy' => $handle] + ($token === null ? [] : ['Authorization' => "Bearer {$token}"]));
}

/** Act as a staff user (the owner, the Super Admin) on the panel's own routes. */
function standingAs(mixed $user): void
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();
    Sanctum::actingAs($user);
}

/** The staff sign-in, posted the way the browser posts it. */
function standingStaffLogin(string $email, string $password = 'password'): TestResponse
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();

    return test()->withHeader('Origin', 'http://localhost:3000')->postJson('/api/auth/login', compact('email', 'password'));
}

/**
 * A published course with one text lesson, built by the owner through their own routes.
 *
 * @return array{id: string, slug: string, lesson: string}
 */
function standingCourse(string $title, array $attrs = []): array
{
    standingAs(test()->owner);
    $id = test()->postJson('/api/courses', $attrs + ['title' => $title])->assertCreated()->json('courseId');
    $section = test()->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $lesson = test()->postJson("/api/courses/{$id}/lessons", [
        'section_id' => $section, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated()->json('lessonId');
    test()->postJson("/api/courses/{$id}/publish", ['status' => 'PUBLISHED'])->assertOk();

    return [
        'id' => (string) $id,
        'slug' => (string) test()->getJson("/api/courses/{$id}")->json('course.slug'),
        'lesson' => (string) $lesson,
    ];
}

function standingRegister(string $email): TestResponse
{
    return standingSite()->postJson('/api/learn/auth/register', [
        'full_name' => 'Learner', 'email' => $email, 'password' => 'password123',
    ]);
}

function standingLogin(string $email): TestResponse
{
    return standingSite()->postJson('/api/learn/auth/login', ['email' => $email, 'password' => 'password123']);
}

/** Place an order for a course and return its number. */
function standingOrder(string $token, string $slug): string
{
    return (string) standingSite($token)->postJson("/api/learn/courses/{$slug}/orders", ['accept_terms' => true])
        ->assertCreated()->json('order.order_number');
}

function standingReceipt(string $token, string $number): TestResponse
{
    return standingSite($token)->post("/api/learn/orders/{$number}/receipt", [
        'receipt' => UploadedFile::fake()->image('transfer.jpg'),
    ], ['Accept' => 'application/json']);
}

function standingOrderId(string $number): string
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $id = (string) DB::table('course_orders')->where('order_number', $number)->value('id');
    test()->clearTenantContext();

    return $id;
}

function standingAcademy(?string $id = null): object
{
    test()->asSuperAdmin();
    $row = DB::table('academies')->where('id', $id ?? test()->academy)->first();
    test()->clearTenantContext();

    return $row;
}

/** Every row a learner can own or start, so "nothing was written" can be checked in one go. */
function standingCounts(): array
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $counts = [];
    foreach (['courses', 'lessons', 'learners', 'enrollments', 'course_orders', 'course_order_receipts',
        'code_redemptions', 'product_entitlements', 'booking_requests', 'lms_payment_methods'] as $table) {
        $counts[$table] = DB::table($table)->where('academy_id', test()->academy)->count();
    }
    test()->clearTenantContext();

    return $counts;
}

/** The trial runs out and the nightly sweep runs. */
function standingTrialRunsOut(): void
{
    test()->travel(6)->days();
    app()->call([new ExpireAcademyTrialsJob, 'handle']);
    test()->clearTenantContext();
}

/**
 * A course platform on a five-day trial, with something sold, something waiting and something free:
 *  - Alice bought the paid course (approved), joined the free course, took the free book, and has an
 *    order for the second course that she has not paid yet;
 *  - Bob sent a receipt for the paid course that the trainer has not looked at.
 *
 * @return array<string, mixed>
 */
function standingShop(): array
{
    $t = test();
    standingAs($t->admin);
    $t->postJson("/api/admin/clients/{$t->academy}/modules/lms/subscription/trial", ['days' => 5])->assertOk();

    standingAs($t->owner);
    $t->putJson('/api/courses/payment-methods', ['methods' => [[
        'type' => 'INSTAPAY', 'account_number' => 'trainer@instapay', 'account_name' => 'Trainer', 'is_active' => true,
    ]]])->assertOk();
    $paid = standingCourse('Paid course', ['price_minor' => 50000, 'code_enabled' => false]);
    $second = standingCourse('Second course', ['price_minor' => 30000, 'code_enabled' => true]);
    $free = standingCourse('Free course', ['price_minor' => 0, 'code_enabled' => false]);

    standingAs($t->owner);
    $code = $t->postJson('/api/courses/codes/batch', [
        'course_ids' => [$second['id']], 'count' => 1, 'max_redemptions' => 5,
    ])->assertCreated()->json('codes.0.code');
    $bookId = $t->postJson('/api/courses/products', ['title' => 'Free book', 'price_minor' => 0])->assertCreated()->json('productId');
    $t->postJson("/api/courses/products/{$bookId}/files", ['title' => 'The book', 'external_url' => 'https://example.com/book.pdf'])->assertCreated();
    $t->postJson("/api/courses/products/{$bookId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $book = (string) $t->getJson("/api/courses/products/{$bookId}")->json('product.slug');
    $t->postJson('/api/courses/booking-forms', ['title' => 'Book a call', 'slug' => 'call'])->assertCreated();
    $methodId = (string) collect($t->getJson('/api/courses/payment-methods')->json('methods'))->firstWhere('type', 'INSTAPAY')['id'];

    $alice = (string) standingRegister('alice@example.com')->assertCreated()->json('token');
    $aliceOrder = standingOrder($alice, $paid['slug']);
    standingReceipt($alice, $aliceOrder)->assertCreated();
    standingAs($t->owner);
    $t->postJson('/api/courses/orders/'.standingOrderId($aliceOrder).'/approve')->assertOk();
    standingSite($alice)->postJson("/api/learn/courses/{$free['slug']}/enroll")->assertOk();
    standingSite($alice)->postJson("/api/learn/products/{$book}/claim")->assertCreated();
    $alicePending = standingOrder($alice, $second['slug']);

    $bob = (string) standingRegister('bob@example.com')->assertCreated()->json('token');
    $bobOrder = standingOrder($bob, $paid['slug']);
    standingReceipt($bob, $bobOrder)->assertCreated();

    return compact('paid', 'second', 'free', 'code', 'book', 'methodId', 'alice', 'aliceOrder', 'alicePending', 'bob', 'bobOrder');
}

// ── LAPSED: a trial that ran out ─────────────────────────────────────────────────────────────────

it('keeps a lapsed course site open to the people who already have something there, and starts nothing new', function () {
    $s = standingShop();
    $before = standingCounts();

    standingTrialRunsOut();
    $academy = standingAcademy();
    expect([$academy->status, $academy->suspension_kind])->toBe(['SUSPENDED', 'LAPSED']);

    // The site is still there. It says it is not taking anyone new, and offers no way in.
    standingSite()->getJson('/api/learn/site')->assertOk()
        ->assertJsonPath('standing', 'LAPSED')
        ->assertJsonPath('commerce.checkout', false)
        ->assertJsonPath('commerce.codes', false)
        ->assertJsonPath('commerce.free', false)
        ->assertJsonPath('commerce.free_course', null)
        ->assertJsonPath('commerce.books.free', false)
        ->assertJsonPath('commerce.books.checkout', false)
        ->assertJsonPath('commerce.bookings', []);
    $catalogue = standingSite()->getJson('/api/learn/courses')->assertOk()->json('courses');
    expect($catalogue)->toHaveCount(3)
        ->and(collect($catalogue)->pluck('available')->unique()->values()->all())->toBe([false])
        ->and(collect($catalogue)->pluck('sells_online')->unique()->values()->all())->toBe([false]);
    standingSite()->getJson("/api/learn/courses/{$s['paid']['slug']}")->assertOk()
        ->assertJsonPath('course.available', false)
        ->assertJsonPath('course.payment_methods', []);
    standingSite()->getJson("/api/learn/products/{$s['book']}")->assertOk()
        ->assertJsonPath('product.available', false)
        ->assertJsonPath('product.sells_online', false);

    // Alice signs in and keeps everything she has: courses, progress, a certificate, her book, her orders.
    $alice = (string) standingLogin('alice@example.com')->assertOk()->json('token');
    standingSite($alice)->getJson('/api/learn/me')->assertOk()->assertJsonCount(2, 'enrolled_course_ids');
    standingSite($alice)->getJson("/api/learn/courses/{$s['paid']['slug']}/content")->assertOk();
    standingSite($alice)->postJson("/api/learn/lessons/{$s['free']['lesson']}/progress", ['completed' => true])->assertOk();
    standingSite($alice)->getJson("/api/learn/courses/{$s['free']['slug']}/certificate")->assertOk()
        ->assertJsonPath('course_title', 'Free course');
    standingSite($alice)->getJson("/api/learn/products/{$s['book']}/access")->assertOk()
        ->assertJsonPath('owned', true)->assertJsonCount(1, 'files');
    standingSite($alice)->getJson('/api/learn/library')->assertOk()->assertJsonCount(1, 'products');
    standingSite($alice)->getJson('/api/learn/orders')->assertOk()->assertJsonCount(2, 'orders');

    // Her unpaid order stays, but shows no account to pay into and cannot be pointed at one…
    standingSite($alice)->getJson("/api/learn/orders/{$s['alicePending']}")->assertOk()
        ->assertJsonPath('order.status', 'AWAITING_PAYMENT')
        ->assertJsonPath('payment_methods', []);
    standingSite($alice)->postJson("/api/learn/orders/{$s['alicePending']}/method", ['payment_method_id' => $s['methodId']])
        ->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    // …while a transfer she had already made is still taken, and kept for the trainer to review.
    standingReceipt($alice, $s['alicePending'])->assertCreated()->assertJsonPath('order.status', 'UNDER_REVIEW');

    // Bob's receipt waits exactly where it was.
    standingSite($s['bob'])->getJson("/api/learn/orders/{$s['bobOrder']}")->assertOk()
        ->assertJsonPath('order.status', 'UNDER_REVIEW')
        ->assertJsonCount(1, 'receipts');

    // Nothing new starts, and every refusal carries one code the site translates.
    standingRegister('carol@example.com')->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    standingSite($s['bob'])->getJson("/api/learn/checkout/{$s['second']['slug']}")->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    standingSite($s['bob'])->postJson("/api/learn/courses/{$s['second']['slug']}/orders", ['accept_terms' => true])
        ->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    standingSite($s['bob'])->postJson("/api/learn/courses/{$s['free']['slug']}/enroll")->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    standingSite($s['bob'])->postJson('/api/learn/redeem', ['code' => $s['code']])->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    standingSite($s['bob'])->postJson("/api/learn/products/{$s['book']}/claim")->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    standingSite($s['bob'])->postJson("/api/learn/products/{$s['book']}/orders", ['accept_terms' => true])
        ->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
    standingSite()->postJson('/api/learn/bookings/call', ['full_name' => 'Dina', 'phone' => '01001234567'])
        ->assertStatus(422)->assertJsonPath('code', 'site_lapsed');

    // None of them wrote a row. The one receipt is Alice's, on the order she already had.
    expect(standingCounts())->toBe(array_replace($before, ['course_order_receipts' => $before['course_order_receipts'] + 1]));

    // The trainer is told what happened, and (no account with us yet) to contact us to renew.
    standingStaffLogin('trainer@standing.test')->assertForbidden()
        ->assertJsonPath('code', 'plan_lapsed')
        ->assertJsonPath('pay_url', null);
});

it('gives everything back, as it was, when the office activates the plan', function () {
    $s = standingShop();
    standingTrialRunsOut();
    standingReceipt($s['alice'], $s['alicePending'])->assertCreated();
    $before = standingCounts();

    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/activate")->assertOk();

    $academy = standingAcademy();
    expect([$academy->status, $academy->suspension_kind, $academy->subdomain, $academy->client_type])
        ->toBe(['ACTIVE', null, 'standing', 'LMS']);
    expect(standingCounts())->toBe($before);

    standingSite()->getJson('/api/learn/site')->assertOk()
        ->assertJsonPath('standing', 'OPEN')
        ->assertJsonPath('commerce.checkout', true)
        ->assertJsonPath('commerce.codes', true);
    standingSite()->getJson("/api/learn/courses/{$s['paid']['slug']}")->assertOk()
        ->assertJsonPath('course.available', true)
        ->assertJsonPath('course.payment_methods', ['INSTAPAY']);
    standingSite($s['alice'])->getJson("/api/learn/courses/{$s['paid']['slug']}/content")->assertOk();
    standingRegister('carol@example.com')->assertCreated();

    // The trainer is back in, and the receipts that waited through the lapse are there to decide.
    standingStaffLogin('trainer@standing.test')->assertOk();
    standingAs($this->owner);
    $this->postJson('/api/courses/orders/'.standingOrderId($s['alicePending']).'/approve')->assertOk();
    $this->postJson('/api/courses/orders/'.standingOrderId($s['bobOrder']).'/approve')->assertOk();
    standingSite($s['alice'])->getJson("/api/learn/courses/{$s['second']['slug']}/content")->assertOk();
    standingSite($s['bob'])->getJson("/api/learn/courses/{$s['paid']['slug']}/content")->assertOk();
});

it('does not drop the site between the end of a trial and the nightly sweep', function () {
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/trial", ['days' => 5])->assertOk();
    $course = standingCourse('Course', ['price_minor' => 0]);
    $token = (string) standingRegister('alice@example.com')->assertCreated()->json('token');
    standingSite($token)->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();

    $this->travel(6)->days();

    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'LAPSED');
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();
    standingRegister('bob@example.com')->assertStatus(422)->assertJsonPath('code', 'site_lapsed');
});

// ── LAPSED vs CLOSED: a pause for non-payment, and a suspension on purpose ───────────────────────

it('treats a pause for non-payment as a lapse, and a deliberate suspension as a closure that a pause cannot soften', function () {
    $course = standingCourse('Course', ['price_minor' => 0]);
    $token = (string) standingRegister('alice@example.com')->assertCreated()->json('token');
    standingSite($token)->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();

    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/pause")->assertOk();
    expect([standingAcademy()->status, standingAcademy()->suspension_kind])->toBe(['SUSPENDED', 'LAPSED']);
    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'LAPSED');
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();

    // Suspended on purpose: closed, and a second pause does not turn it back into a lapse.
    standingAs($this->admin);
    $this->postJson("/api/admin/academies/{$this->academy}/suspend", ['reason' => 'Fraud'])->assertOk();
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/pause")->assertOk();
    expect(standingAcademy()->suspension_kind)->toBe('ADMIN');
    standingSite()->getJson('/api/learn/site')->assertNotFound();
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertNotFound();

    // Lifting the suspension leaves the unpaid plan where it was: a lapse again.
    standingAs($this->admin);
    $this->postJson("/api/admin/academies/{$this->academy}/reactivate")->assertOk();
    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'LAPSED');

    // A trial extension is a way back too.
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/trial", ['days' => 7])->assertOk();
    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'OPEN');
    standingRegister('bob@example.com')->assertCreated();
});

it('closes the site outright when the office suspends a live client on purpose, and opens it on reactivation', function () {
    $course = standingCourse('Course', ['price_minor' => 0]);
    $token = (string) standingRegister('alice@example.com')->assertCreated()->json('token');
    standingSite($token)->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();

    standingAs($this->admin);
    $this->postJson("/api/admin/academies/{$this->academy}/suspend", ['reason' => 'Terms broken'])->assertOk();
    expect(standingAcademy()->suspension_kind)->toBe('ADMIN');

    standingSite()->getJson('/api/learn/site')->assertNotFound();
    standingSite()->getJson('/api/learn/courses')->assertNotFound();
    standingLogin('alice@example.com')->assertNotFound();
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertNotFound();
    $refused = standingStaffLogin('trainer@standing.test')->assertForbidden()->assertJsonPath('code', 'academy_suspended');
    expect($refused->json())->not->toHaveKey('pay_url');

    standingAs($this->admin);
    $this->postJson("/api/admin/academies/{$this->academy}/reactivate")->assertOk();
    expect(standingAcademy()->suspension_kind)->toBeNull();
    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'OPEN');
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();
});

it('still answers 404 for a client that never had the course platform, a deleted one, and a suspension nobody can account for', function () {
    $course = standingCourse('Course', ['price_minor' => 0]);

    // A management client with an address of its own.
    $this->createAcademy(overrides: ['subdomain' => 'school']);
    $this->clearTenantContext();
    standingSite(null, 'school')->getJson('/api/learn/site')->assertNotFound();
    standingSite(null, 'school')->getJson('/api/learn/courses')->assertNotFound();

    // A suspension written before the kind existed and not recognised as a lapse: closed, as before.
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('academies')->where('id', $this->academy)->update(['status' => 'SUSPENDED', 'suspended_reason' => 'Trial expired']);
    $this->clearTenantContext();
    standingSite()->getJson('/api/learn/site')->assertNotFound();
    standingSite()->getJson("/api/learn/courses/{$course['slug']}")->assertNotFound();

    // A lapsed client that is then deleted: closed while deleted, lapsed again once restored.
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('academies')->where('id', $this->academy)->update(['status' => 'ACTIVE', 'suspended_reason' => null]);
    $this->clearTenantContext();
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/pause")->assertOk();
    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'LAPSED');
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/trash")->assertOk();
    standingSite()->getJson('/api/learn/site')->assertNotFound();
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/restore")->assertOk();
    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'LAPSED');
});

// ── How long learners keep access: a placeholder until the owner decides ────────────────────────

it('keeps learners in for as long as lms.lapsed_access_days says, and with no end while it is unset', function () {
    $course = standingCourse('Course', ['price_minor' => 0]);
    $token = (string) standingRegister('alice@example.com')->assertCreated()->json('token');
    standingSite($token)->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();
    config(['lms.lapsed_access_days' => 3]);

    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/pause")->assertOk();

    $this->travel(2)->days();
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();

    $this->travel(2)->days();
    standingSite()->getJson('/api/learn/site')->assertNotFound();
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertNotFound();
    // The trainer's way back does not expire with the learners' window.
    standingStaffLogin('trainer@standing.test')->assertForbidden()->assertJsonPath('code', 'plan_lapsed');

    // Unset (the default): no end.
    config(['lms.lapsed_access_days' => null]);
    $this->travel(400)->days();
    standingSite($token)->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk();
});

// ── The trainer's way back ───────────────────────────────────────────────────────────────────────

it('tells only the owner, and only after the password, how to renew a lapsed course platform', function () {
    $teacher = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher@standing.test']);
    $this->asSuperAdmin();
    $clientId = app(PlatformAccounts::class)->ensureForAcademy($this->academy);
    $payToken = (string) DB::table('finance_clients')->where('id', $clientId)->value('pay_token');
    $this->clearTenantContext();
    expect($payToken)->not->toBe('');

    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/pause")->assertOk();

    // A wrong password learns nothing beyond what it always did.
    $probe = standingStaffLogin('trainer@standing.test', 'not-the-password')->assertStatus(422);
    expect($probe->getContent())->not->toContain($payToken)->not->toContain('plan_lapsed');

    standingStaffLogin('trainer@standing.test')->assertForbidden()
        ->assertJsonPath('code', 'plan_lapsed')
        ->assertJsonPath('pay_url', app(PlatformAccounts::class)->payUrl($payToken));

    // Staff of the same client get today's answer, not the client's bill.
    $staff = standingStaffLogin($teacher->email)->assertForbidden()->assertJsonPath('code', 'academy_suspended');
    expect($staff->getContent())->not->toContain($payToken);

    // A management client whose plan lapsed is told exactly what it was told before.
    $school = $this->createAcademy(overrides: ['name' => 'School']);
    $this->makeUser($school, 'ACADEMY_OWNER', ['email' => 'owner@school.test']);
    $this->clearTenantContext();
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$school}/modules/management/subscription/pause")->assertOk();
    expect(standingAcademy($school)->suspension_kind)->toBe('LAPSED');
    $other = standingStaffLogin('owner@school.test')->assertForbidden()->assertJsonPath('code', 'academy_suspended');
    expect($other->json())->not->toHaveKey('pay_url');
});

// ── The one sale rule ───────────────────────────────────────────────────────────────────────────

it('reports the lapse through the one sale rule, only on a lapsed site', function () {
    $course = (object) ['id' => 'unused', 'price_minor' => 50000, 'checkout_enabled' => true, 'code_enabled' => true];

    expect(CourseSale::state($course, true, true, true))
        ->toMatchArray(['available' => true, 'sells_online' => true, 'sale_blocker' => null]);

    request()->attributes->set(SiteStanding::ATTRIBUTE, SiteStanding::LAPSED);
    try {
        expect(CourseSale::state($course, true, true, true))
            ->toMatchArray(['available' => false, 'sells_online' => false, 'sale_blocker' => CourseSale::SITE_LAPSED]);
    } finally {
        request()->attributes->remove(SiteStanding::ATTRIBUTE);
    }
});

// ── The backfill ────────────────────────────────────────────────────────────────────────────────

it('backfills the kind of each existing suspension from what is known, and leaves the unclear ones closed', function () {
    $make = function (array $overrides): string {
        $id = $this->createAcademy(overrides: $overrides, modules: []);
        $this->clearTenantContext();

        return $id;
    };
    $suspended = fn (?string $reason): array => ['status' => 'SUSPENDED', 'suspended_reason' => $reason, 'suspended_at' => now()];

    $trial = $make($suspended('Trial expired'));
    $paused = $make($suspended('All module subscriptions paused'));
    $ended = $make($suspended('All module subscriptions ended'));
    $typed = $make($suspended('Unpaid since March'));
    $blank = $make($suspended(null));
    $active = $make(['status' => 'ACTIVE']);

    // An admin who typed the job's own words: the audit trail says it was a person, so it stays closed.
    $lookalike = $make($suspended('Trial expired'));
    $this->enterAcademyAsSuperAdmin($lookalike);
    Audit::log('academy.suspend', 'academy', $lookalike, $lookalike, $this->admin->id, 'SUPER_ADMIN',
        after: ['status' => 'SUSPENDED', 'reason' => 'Trial expired'], before: ['status' => 'ACTIVE']);

    // Deleted clients: one that was live (nothing to record), one that had lapsed (restored as a lapse).
    $deletedLive = $make(['status' => 'ACTIVE']);
    $deletedLapsed = $make($suspended('Trial expired'));
    foreach ([$deletedLive, $deletedLapsed] as $id) {
        $this->enterAcademyAsSuperAdmin($id);
        DB::table('academies')->where('id', $id)->update(['deleted_at' => DB::raw('now()')]);
    }
    $this->clearTenantContext();

    $this->asSuperAdmin();
    $seeded = DB::table('academies')->whereNotIn('id', [$trial, $paused, $ended, $typed, $blank, $active, $lookalike, $deletedLive, $deletedLapsed])
        ->whereRaw("(case when deleted_at is not null then status_before_delete else status end) = 'SUSPENDED'")->count();
    $this->clearTenantContext();

    $migration = require database_path('migrations/2026_12_22_000001_academy_suspension_kind.php');
    expect($migration->fill())->toBe(7 + $seeded);

    $this->asSuperAdmin();
    $kinds = DB::table('academies')->pluck('suspension_kind', 'id');
    $this->clearTenantContext();
    expect([
        $kinds[$trial], $kinds[$paused], $kinds[$ended], $kinds[$typed], $kinds[$blank], $kinds[$active],
        $kinds[$lookalike], $kinds[$deletedLive], $kinds[$deletedLapsed],
    ])->toBe(['LAPSED', 'LAPSED', 'ADMIN', 'ADMIN', 'ADMIN', null, 'ADMIN', null, 'LAPSED']);

    // Run again, nothing left to do.
    expect($migration->fill())->toBe(0);
});

it('is not kept open, or brought back, by the WhatsApp that carries its messages', function () {
    $this->asSuperAdmin();
    $this->createModuleSubscription($this->academy, 'WHATSAPP');
    $this->clearTenantContext();
    $course = standingCourse('Physics');
    $status = function (): string {
        $this->asSuperAdmin();
        $status = (string) DB::table('academies')->where('id', $this->academy)->value('status');
        $this->clearTenantContext();

        return $status;
    };

    // The course platform is not renewed; WhatsApp is still paid for. The site lapses all the same.
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription/pause")->assertOk();
    expect($status())->toBe('SUSPENDED');
    standingRegister('late@example.com')->assertStatus(422)->assertJsonPath('code', SiteStanding::REFUSAL_CODE);

    // Selling the add-on again does not reopen what was not renewed.
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/whatsapp/subscription", ['mode' => 'active'])->assertCreated();
    expect($status())->toBe('SUSPENDED');

    // Renewing the course platform does, and stopping only WhatsApp takes nothing else away.
    standingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->academy}/modules/lms/subscription", ['mode' => 'active'])->assertCreated();
    expect($status())->toBe('ACTIVE');
    $this->postJson("/api/admin/clients/{$this->academy}/modules/whatsapp/subscription/pause")->assertOk();
    expect($status())->toBe('ACTIVE');
    standingRegister('welcome@example.com')->assertCreated();
    expect($course['slug'])->not->toBeEmpty();
});

// ── the office stops new sales on a live site ────────────────────────────────────────────────────

it('stops new sales on a live site from the office, keeps what learners own, and resumes them', function () {
    $s = standingShop();
    $before = standingCounts();
    $sales = "/api/admin/lms/academies/{$this->academy}/sales";

    // Only the office, and only with a reason.
    standingAs($this->owner);
    $this->postJson($sales, ['paused' => true, 'reason' => 'x'])->assertForbidden();
    standingAs($this->admin);
    $this->postJson($sales, ['paused' => true])->assertUnprocessable();
    $this->postJson($sales, ['paused' => true, 'reason' => 'A refund dispute'])->assertOk()
        ->assertJsonPath('academy.lms_status', 'TRIAL');
    expect($this->getJson("/api/admin/lms/academies/{$this->academy}")->json('academy.sales_paused_at'))->not->toBeNull();

    // Visitors meet a site that takes nothing new…
    standingSite()->getJson('/api/learn/site')->assertOk()
        ->assertJsonPath('standing', 'LAPSED')
        ->assertJsonPath('commerce.checkout', false);
    standingRegister('carol@example.com')->assertUnprocessable()->assertJsonPath('code', 'site_lapsed');
    standingSite($s['bob'])->postJson("/api/learn/courses/{$s['second']['slug']}/orders", ['accept_terms' => true])
        ->assertUnprocessable()->assertJsonPath('code', 'site_lapsed');

    // …while a buyer keeps the course, and nothing was written.
    $alice = (string) standingLogin('alice@example.com')->assertOk()->json('token');
    standingSite($alice)->getJson("/api/learn/courses/{$s['paid']['slug']}/content")->assertOk();
    expect(standingCounts())->toBe($before);

    // The trainer's own panel is as it was: the plan is live, and they still add content.
    standingAs($this->owner);
    $this->postJson('/api/courses', ['title' => 'Made meanwhile'])->assertCreated();

    standingAs($this->admin);
    $this->postJson($sales, ['paused' => false, 'reason' => 'Settled'])->assertOk()
        ->assertJsonPath('academy.sales_paused_at', null);
    standingSite()->getJson('/api/learn/site')->assertOk()->assertJsonPath('standing', 'OPEN');
    standingRegister('carol@example.com')->assertCreated();

    $this->enterAcademyAsSuperAdmin($this->academy);
    expect(DB::table('audit_log')->where('academy_id', $this->academy)->whereIn('action', ['lms.sales_paused', 'lms.sales_resumed'])->count())->toBe(2);
});

it('keeps the capacity caps when sales are stopped, and the stop when the caps change', function () {
    standingAs($this->admin);
    $base = "/api/admin/lms/academies/{$this->academy}";
    $this->postJson("{$base}/limits", ['limits' => ['maxCourses' => 7]])->assertOk();
    $this->postJson("{$base}/sales", ['paused' => true, 'reason' => 'Check'])->assertOk()
        ->assertJsonPath('academy.lms_overrides.maxCourses', 7);
    expect($this->postJson("{$base}/limits", ['limits' => []])->assertOk()->json('academy.sales_paused_at'))->not->toBeNull();
});
