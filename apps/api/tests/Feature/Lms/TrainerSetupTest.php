<?php

declare(strict_types=1);

use App\Services\ModuleBilling;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * V1-08 — a new trainer reaches a first link they can sell from, without calling us (docs/lms/v1
 * PRODUCT.md, "the trainer's journey").
 *
 * The dashboard answer carries three things for that:
 *  - `setup`: the first steps, each ticked from what the account really holds (nobody marks a step
 *    by hand), whether the card shows at all, which course to carry on with and the link to share;
 *  - `attention`: what waits on the trainer right now: receipts to review, published courses that
 *    are not on offer and why, videos whose processing failed;
 *  - and every published course carries its public address (`public_url`), built in one place.
 *
 * Every query behind these names the academy (a Super Admin inside one is admitted to all rows of
 * `academies`), and the answer is checked next to a second, busy academy: for the empty academy's own
 * owner and for a Super Admin who entered it.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    config(['lms.site.root_domain' => 'acadmyq.test', 'lms.site.scheme' => 'https']);
    Storage::fake('local');

    /** A trainer's account as the public sign-up opens it: an LMS client on the module's trial. */
    $this->trainer = function (string $subdomain, array $overrides = []): array {
        $id = $this->createAcademy(overrides: $overrides + [
            'client_type' => 'LMS', 'status' => 'TRIAL', 'subdomain' => $subdomain,
            'name' => 'Studio '.$subdomain, 'default_currency' => 'EGP',
        ], modules: []);
        $this->enterAcademyAsSuperAdmin($id);
        app(ModuleBilling::class)->startTrial($id, 'LMS');
        $this->clearTenantContext();
        $owner = $this->makeUser($id, 'ACADEMY_OWNER');
        $this->clearTenantContext();

        return [$id, $owner];
    };

    [$this->academy, $this->owner] = ($this->trainer)('first-steps');
});

function tsAs($user): void
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();
    Sanctum::actingAs($user);
}

function tsDashboard($user): array
{
    tsAs($user);

    return test()->getJson('/api/courses/dashboard')->assertOk()->json();
}

/**
 * A draft course made through the owner's own routes, with one text lesson unless told otherwise.
 *
 * @return array{id: string, slug: string, section: string}
 */
function tsCourse($owner, array $attrs = [], bool $lesson = true): array
{
    tsAs($owner);
    $id = test()->postJson('/api/courses', $attrs + ['title' => 'Course '.uniqid()])->assertCreated()->json('courseId');
    $section = test()->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
    if ($lesson) {
        test()->postJson("/api/courses/{$id}/lessons", [
            'section_id' => $section, 'type' => 'TEXT', 'title' => 'Welcome', 'body' => 'Hello',
        ])->assertCreated();
    }

    return ['id' => $id, 'slug' => test()->getJson("/api/courses/{$id}")->json('course.slug'), 'section' => $section];
}

function tsPublish($owner, string $courseId)
{
    tsAs($owner);

    return test()->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED']);
}

function tsInstapay($owner, bool $active = true): void
{
    tsAs($owner);
    test()->putJson('/api/courses/payment-methods', [
        'methods' => [[
            'type' => 'INSTAPAY', 'account_number' => 'studio@instapay', 'account_name' => 'Studio', 'is_active' => $active,
        ]],
    ])->assertOk();
}

/** A learner who signs up on the trainer's public site. Returns their token. */
function tsLearner(string $subdomain, string $email = 'lina@example.com'): string
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();

    $token = test()->withHeaders(['X-Academy' => $subdomain])->postJson('/api/learn/auth/register', [
        'full_name' => 'Lina', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
    test()->flushHeaders();

    return $token;
}

/** A lesson whose uploaded video stands at `$status`, written straight into the academy's rows. */
function tsVideoLesson(string $academyId, string $courseId, string $sectionId, string $status, string $title = 'Filmed lesson'): string
{
    $t = test();
    $t->asAcademy($academyId);
    $assetId = (string) Str::uuid();
    DB::table('media_assets')->insert([
        'id' => $assetId, 'academy_id' => $academyId, 'kind' => 'VIDEO', 'status' => $status,
        'original_filename' => 'lesson.mp4', 'size_bytes' => 1024,
    ]);
    $lessonId = (string) Str::uuid();
    DB::table('lessons')->insert([
        'id' => $lessonId, 'academy_id' => $academyId, 'course_id' => $courseId, 'section_id' => $sectionId,
        'title' => $title, 'type' => 'VIDEO_UPLOAD', 'media_asset_id' => $assetId,
    ]);
    $t->clearTenantContext();

    return $lessonId;
}

// ── the first steps ──────────────────────────────────────────────────────────────────────────────

it('shows a new, empty account every first step undone and nothing waiting', function () {
    $data = tsDashboard($this->owner);

    expect($data['setup']['show'])->toBeTrue();
    expect($data['setup']['done'])->toBe([
        'site' => false, 'payment' => false, 'lesson' => false, 'publish' => false, 'learner' => false,
    ]);
    expect($data['setup']['payment_not_needed'])->toBeFalse();
    expect($data['setup']['course_id'])->toBeNull();
    expect($data['setup']['share'])->toBeNull();

    expect($data['attention']['receipts'])->toBe(0);
    expect($data['attention']['off_sale'])->toBe(['count' => 0, 'courses' => []]);
    expect($data['attention']['failed_videos'])->toBe(['count' => 0, 'lessons' => []]);

    // What was there before is still there.
    expect($data)->toHaveKeys(['stats', 'storage', 'plan', 'site', 'recent_enrollments', 'top_courses']);
});

it('ticks each step from what the trainer really did, and takes the card away after the last one', function () {
    // 1. The site: it has its address from the start; the step is done once the trainer put
    //    something of their own on it (here, a tagline).
    tsAs($this->owner);
    $this->putJson('/api/courses/site', ['brand' => ['name' => 'Studio Lina', 'tagline' => 'Drawing for beginners']])->assertOk();
    $setup = tsDashboard($this->owner)['setup'];
    expect($setup['done']['site'])->toBeTrue();
    expect($setup['done']['payment'])->toBeFalse();

    // 2. A live receiving account.
    tsInstapay($this->owner);
    $setup = tsDashboard($this->owner)['setup'];
    expect([$setup['done']['payment'], $setup['payment_not_needed']])->toBe([true, false]);

    // 3. A course with nothing in it is not content yet; the card sends the trainer back to it.
    $course = tsCourse($this->owner, ['title' => 'Drawing basics', 'price_minor' => 50000], lesson: false);
    $setup = tsDashboard($this->owner)['setup'];
    expect($setup['done']['lesson'])->toBeFalse();
    expect($setup['course_id'])->toBe($course['id']);

    tsAs($this->owner);
    $this->postJson("/api/courses/{$course['id']}/lessons", [
        'section_id' => $course['section'], 'type' => 'TEXT', 'title' => 'Welcome', 'body' => 'Hello',
    ])->assertCreated();
    $setup = tsDashboard($this->owner)['setup'];
    expect($setup['done']['lesson'])->toBeTrue();
    expect($setup['done']['publish'])->toBeFalse();
    expect($setup['course_id'])->toBe($course['id']);
    expect($setup['share'])->toBeNull();

    // 4. Published and on offer: the link to share is the course's own public address.
    tsPublish($this->owner, $course['id'])->assertOk();
    $data = tsDashboard($this->owner);
    expect($data['setup']['done']['publish'])->toBeTrue();
    expect($data['setup']['share'])->toBe([
        'course_id' => $course['id'],
        'title' => 'Drawing basics',
        'url' => "https://first-steps.acadmyq.test/c/{$course['slug']}",
    ]);
    expect($data['setup']['share']['url'])->toBe($data['site']['url'].'/c/'.$course['slug']);
    expect($data['setup']['show'])->toBeTrue();

    // 5. The first learner arrives: every step is done and the card leaves by itself.
    tsLearner('first-steps');
    $setup = tsDashboard($this->owner)['setup'];
    expect($setup['done'])->toBe([
        'site' => true, 'payment' => true, 'lesson' => true, 'publish' => true, 'learner' => true,
    ]);
    expect($setup['show'])->toBeFalse();
});

it('does not take a site profile the trainer never wrote in as their identity', function () {
    // What the public sign-up leaves behind from the first minute: a row holding a brand colour.
    $this->asAcademy($this->academy);
    DB::table('lms_site_profiles')->insert([
        'academy_id' => $this->academy,
        'content' => json_encode(['brand' => ['color' => '#2918bc']]),
        'updated_at' => now(),
    ]);
    $this->clearTenantContext();
    expect(tsDashboard($this->owner)['setup']['done']['site'])->toBeFalse();

    // Saving the page with another colour, and the name the sign-up already gave it, is still not
    // the trainer's own words or picture: the whole document is stored, and none of it says so.
    tsAs($this->owner);
    $this->putJson('/api/courses/site', [
        'brand' => ['name' => 'Studio first-steps', 'color' => '#1d4ed8'],
        'hero' => ['primary_cta' => 'browse'],
        'about' => ['show' => true],
    ])->assertOk()->assertJsonPath('configured', true);
    expect(tsDashboard($this->owner)['setup']['done']['site'])->toBeFalse();

    // Each of these is theirs: a logo, a tagline, a headline or its line, a few words about them.
    foreach ([
        ['brand' => ['logo_url' => 'https://cdn.example.com/logo.png']],
        ['brand' => ['tagline' => 'Drawing for beginners']],
        ['hero' => ['title' => 'Learn to draw in a month']],
        ['hero' => ['subtitle' => 'Short lessons you can follow at home']],
        ['about' => ['body' => 'I have taught drawing for ten years.']],
    ] as $own) {
        tsAs($this->owner);
        $this->putJson('/api/courses/site', $own + ['brand' => ['color' => '#1d4ed8']])->assertOk();
        expect(tsDashboard($this->owner)['setup']['done']['site'])->toBeTrue();

        // Taken off again, the step is undone again.
        tsAs($this->owner);
        $this->putJson('/api/courses/site', ['brand' => ['color' => '#1d4ed8']])->assertOk();
        expect(tsDashboard($this->owner)['setup']['done']['site'])->toBeFalse();
    }
});

it('does not ask for a payment method from a trainer whose course is on offer without one', function () {
    // A priced course sold at checkout only cannot be published without an account: the step stays.
    $paid = tsCourse($this->owner, ['price_minor' => 50000, 'code_enabled' => false]);
    tsPublish($this->owner, $paid['id'])->assertStatus(422);
    $setup = tsDashboard($this->owner)['setup'];
    expect([$setup['done']['payment'], $setup['payment_not_needed']])->toBe([false, false]);

    // A free course on offer: no account is needed, and the step says so instead of nagging.
    $free = tsCourse($this->owner, ['title' => 'Free taster']);
    tsPublish($this->owner, $free['id'])->assertOk();
    $setup = tsDashboard($this->owner)['setup'];
    expect($setup['done']['publish'])->toBeTrue();
    expect([$setup['done']['payment'], $setup['payment_not_needed']])->toBe([true, true]);

    // With a live account it is simply done.
    tsInstapay($this->owner);
    $setup = tsDashboard($this->owner)['setup'];
    expect([$setup['done']['payment'], $setup['payment_not_needed']])->toBe([true, false]);
});

it('counts a course unlocked by access codes as a way to sell without a receiving account', function () {
    $course = tsCourse($this->owner, ['price_minor' => 50000, 'checkout_enabled' => false, 'code_enabled' => true]);
    tsPublish($this->owner, $course['id'])->assertOk();

    $setup = tsDashboard($this->owner)['setup'];
    expect($setup['done']['publish'])->toBeTrue();
    expect([$setup['done']['payment'], $setup['payment_not_needed']])->toBe([true, true]);
});

it('does not count a video that is still processing as a lesson a learner can open', function () {
    $course = tsCourse($this->owner, lesson: false);
    tsVideoLesson($this->academy, $course['id'], $course['section'], 'PROCESSING');

    $data = tsDashboard($this->owner);
    expect($data['setup']['done']['lesson'])->toBeFalse();
    expect($data['setup']['course_id'])->toBe($course['id']);
    // Still being processed is not a failure: nothing to act on yet.
    expect($data['attention']['failed_videos']['count'])->toBe(0);
});

it('leaves an archived course out of the steps', function () {
    $course = tsCourse($this->owner);
    tsAs($this->owner);
    $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'ARCHIVED'])->assertOk();

    $setup = tsDashboard($this->owner)['setup'];
    expect($setup['done']['lesson'])->toBeFalse();
    expect($setup['course_id'])->toBeNull();
});

// ── when the card shows ──────────────────────────────────────────────────────────────────────────

it('never shows a long-standing client a beginner card, unless it still has no learner', function () {
    [$old, $oldOwner] = ($this->trainer)('old-hand', ['created_at' => now()->subDays(200)]);

    // No learner yet: it is still starting, however old the account is.
    expect(tsDashboard($oldOwner)['setup']['show'])->toBeTrue();

    // Learners arrived long ago by codes; it never saved its site or added an account. No card.
    tsLearner('old-hand');
    $setup = tsDashboard($oldOwner)['setup'];
    expect($setup['done']['learner'])->toBeTrue();
    expect($setup['done']['site'])->toBeFalse();
    expect($setup['show'])->toBeFalse();

    // A new account in the same state keeps its card until the steps are done.
    tsLearner('first-steps');
    $setup = tsDashboard($this->owner)['setup'];
    expect([$setup['done']['learner'], $setup['show']])->toBe([true, true]);
});

// ── needs you now ────────────────────────────────────────────────────────────────────────────────

it('counts the receipts waiting for a decision, for whoever may see orders', function () {
    tsInstapay($this->owner);
    $course = tsCourse($this->owner, ['price_minor' => 50000]);
    tsPublish($this->owner, $course['id'])->assertOk();

    $token = tsLearner('first-steps');
    $headers = ['X-Academy' => 'first-steps', 'Authorization' => "Bearer {$token}"];
    $number = $this->withHeaders($headers)
        ->postJson("/api/learn/courses/{$course['slug']}/orders", ['accept_terms' => true])
        ->assertCreated()->json('order.order_number');

    // An order nobody paid yet is not waiting on the trainer.
    expect(tsDashboard($this->owner)['attention']['receipts'])->toBe(0);

    app()['auth']->forgetGuards();
    $this->withHeaders($headers)
        ->post("/api/learn/orders/{$number}/receipt", ['receipt' => UploadedFile::fake()->image('transfer.jpg')])
        ->assertCreated();
    expect(tsDashboard($this->owner)['attention']['receipts'])->toBe(1);

    // A supervisor builds courses and never sees the money: no count at all, not a zero.
    $supervisor = $this->makeUser($this->academy, 'SUPERVISOR');
    $this->clearTenantContext();
    $data = tsDashboard($supervisor);
    expect($data['attention']['receipts'])->toBeNull();
    expect($data['setup']['done']['publish'])->toBeTrue();
});

it('lists a published course that is not on offer, with the reason', function () {
    tsInstapay($this->owner);
    $paid = tsCourse($this->owner, ['title' => 'Paid only', 'price_minor' => 50000, 'code_enabled' => false]);
    tsPublish($this->owner, $paid['id'])->assertOk();
    $onOffer = tsCourse($this->owner, ['title' => 'Free one']);
    tsPublish($this->owner, $onOffer['id'])->assertOk();
    expect(tsDashboard($this->owner)['attention']['off_sale'])->toBe(['count' => 0, 'courses' => []]);

    // The last receiving account is switched off: the priced course stays published, off sale.
    tsInstapay($this->owner, active: false);
    $data = tsDashboard($this->owner);
    expect($data['attention']['off_sale'])->toBe([
        'count' => 1,
        'courses' => [['id' => $paid['id'], 'title' => 'Paid only', 'sale_blocker' => 'NO_PAYMENT_ROUTE']],
    ]);
    // The free course is still on offer, so the trainer still has something published to share.
    expect($data['setup']['done']['publish'])->toBeTrue();
    expect($data['setup']['share']['course_id'])->toBe($onOffer['id']);
});

it('lists a lesson whose video failed, with the course it is in', function () {
    $course = tsCourse($this->owner, ['title' => 'Filmed course']);
    $lessonId = tsVideoLesson($this->academy, $course['id'], $course['section'], 'FAILED', 'Lesson two');
    tsVideoLesson($this->academy, $course['id'], $course['section'], 'READY', 'Lesson three');

    expect(tsDashboard($this->owner)['attention']['failed_videos'])->toBe([
        'count' => 1,
        'lessons' => [[
            'lesson_id' => $lessonId, 'lesson_title' => 'Lesson two',
            'course_id' => $course['id'], 'course_title' => 'Filmed course',
        ]],
    ]);
});

// ── one academy's facts only ─────────────────────────────────────────────────────────────────────

it('never counts another academy, even for a Super Admin who entered this one', function () {
    // A second, busy academy: site saved, account live, a course on offer, a learner, a receipt in
    // review, a course off sale and a failed video.
    [$busy, $busyOwner] = ($this->trainer)('busy-shop');
    tsAs($busyOwner);
    $this->putJson('/api/courses/site', ['brand' => ['name' => 'Busy'], 'hero' => ['title' => 'Learn with Busy']])->assertOk();
    tsInstapay($busyOwner);
    $course = tsCourse($busyOwner, ['price_minor' => 50000, 'code_enabled' => false]);
    tsPublish($busyOwner, $course['id'])->assertOk();
    tsVideoLesson($busy, $course['id'], $course['section'], 'FAILED');
    $token = tsLearner('busy-shop');
    $headers = ['X-Academy' => 'busy-shop', 'Authorization' => "Bearer {$token}"];
    $number = $this->withHeaders($headers)
        ->postJson("/api/learn/courses/{$course['slug']}/orders", ['accept_terms' => true])
        ->assertCreated()->json('order.order_number');
    app()['auth']->forgetGuards();
    $this->withHeaders($headers)
        ->post("/api/learn/orders/{$number}/receipt", ['receipt' => UploadedFile::fake()->image('t.jpg')])
        ->assertCreated();
    $blocked = tsCourse($busyOwner, ['price_minor' => 70000, 'code_enabled' => false]);
    tsPublish($busyOwner, $blocked['id'])->assertOk();
    tsAs($busyOwner);
    $this->deleteJson("/api/courses/{$blocked['id']}/lessons/".DB::table('lessons')->where('course_id', $blocked['id'])->value('id'))->assertOk();

    $busyData = tsDashboard($busyOwner);
    expect($busyData['setup']['done'])->toBe([
        'site' => true, 'payment' => true, 'lesson' => true, 'publish' => true, 'learner' => true,
    ]);
    expect($busyData['attention']['receipts'])->toBe(1);
    expect($busyData['attention']['off_sale']['count'])->toBe(1);
    expect($busyData['attention']['failed_videos']['count'])->toBe(1);

    // The empty academy's own owner sees none of it.
    $mine = tsDashboard($this->owner);
    expect(array_filter($mine['setup']['done']))->toBe([]);

    // Nor does a Super Admin who entered the empty academy.
    $admin = $this->makeUser(null, 'SUPER_ADMIN');
    $this->clearTenantContext();
    tsAs($admin);
    // "Entered" lives in the session, so the request has to be stateful (a frontend Origin).
    $entered = $this->withHeader('Origin', 'http://localhost:3000')
        ->withSession(['entered_academy_id' => $this->academy])
        ->getJson('/api/courses/dashboard')->assertOk()->json();

    expect(array_filter($entered['setup']['done']))->toBe([]);
    expect($entered['setup']['course_id'])->toBeNull();
    expect($entered['setup']['share'])->toBeNull();
    expect($entered['attention']['receipts'])->toBe(0);
    expect($entered['attention']['off_sale']['count'])->toBe(0);
    expect($entered['attention']['failed_videos']['count'])->toBe(0);
});

// ── the course's public address ──────────────────────────────────────────────────────────────────

it('gives a published course its public address, in the list and in the editor, and none to a draft', function () {
    $draft = tsCourse($this->owner, ['title' => 'Still a draft']);
    $live = tsCourse($this->owner, ['title' => 'Live course']);
    tsPublish($this->owner, $live['id'])->assertOk();

    $siteUrl = tsDashboard($this->owner)['site']['url'];
    $expected = "{$siteUrl}/c/{$live['slug']}";
    expect($expected)->toBe("https://first-steps.acadmyq.test/c/{$live['slug']}");

    tsAs($this->owner);
    $rows = collect($this->getJson('/api/courses')->assertOk()->json('rows'))->keyBy('id');
    expect($rows[$live['id']]['public_url'])->toBe($expected);
    expect($rows[$draft['id']]['public_url'])->toBeNull();

    expect($this->getJson("/api/courses/{$live['id']}")->json('course.public_url'))->toBe($expected);
    expect($this->getJson("/api/courses/{$draft['id']}")->json('course.public_url'))->toBeNull();
});

it('falls back to the in-app path for the course address when no root domain is configured', function () {
    config(['lms.site.root_domain' => '']);
    $live = tsCourse($this->owner);
    tsPublish($this->owner, $live['id'])->assertOk();

    tsAs($this->owner);
    expect($this->getJson("/api/courses/{$live['id']}")->json('course.public_url'))
        ->toBe("/learn/first-steps/c/{$live['slug']}");
});
