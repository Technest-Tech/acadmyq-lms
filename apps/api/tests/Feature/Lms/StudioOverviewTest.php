<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * GET /api/courses/overview — the money half of the trainer's first screen (docs/lms/v1 V1-08).
 *
 * What these tests protect:
 *  - **A sale is a PAID order, counted on the day it was confirmed, on the academy's own clock.**
 *    An order confirmed at 00:30 Cairo time belongs to that Cairo day, whatever UTC says.
 *  - **A refund is not a sale.** Neither is an order still waiting on a decision.
 *  - **Two currencies are never one number.** Only the academy's own currency is totalled and
 *    charted; anything else is reported beside it.
 *  - **The review list is the orders a person still owes a decision**, one row per order, the same
 *    thing the sidebar badge counts.
 *  - **One academy only**, named in every query: for a Super Admin who entered an academy the
 *    `academies` policy admits every client's row, and nothing here leans on the others either.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    // Tuesday, noon in Cairo (UTC+2 in December).
    Carbon::setTestNow(Carbon::parse('2026-12-22 10:00:00', 'UTC'));

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'subdomain' => 'studio-a', 'default_currency' => 'EGP', 'timezone' => 'Africa/Cairo',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
    $this->clearTenantContext();

    $this->mkCourse = function (string $academyId, string $title, ?string $cover = null): string {
        $this->asAcademy($academyId);
        $id = (string) Str::uuid();
        DB::table('courses')->insert([
            'id' => $id, 'academy_id' => $academyId, 'title' => $title, 'slug' => Str::slug($title).'-'.substr($id, 0, 6),
            'status' => 'PUBLISHED', 'price_minor' => 50000, 'cover_image_path' => $cover,
        ]);
        $this->clearTenantContext();

        return $id;
    };

    $this->mkLearner = function (string $academyId, string $name): string {
        $this->asAcademy($academyId);
        $id = (string) Str::uuid();
        DB::table('learners')->insert([
            'id' => $id, 'academy_id' => $academyId, 'email' => substr($id, 0, 8).'@example.com',
            'password' => 'not-a-real-hash', 'full_name' => $name, 'status' => 'ACTIVE',
        ]);
        $this->clearTenantContext();

        return $id;
    };

    /** An order written straight into the books, in the state and at the moment the test needs. */
    $this->mkOrder = function (string $academyId, string $courseId, string $learnerId, array $o = []): string {
        $this->asAcademy($academyId);
        $id = (string) Str::uuid();
        DB::table('course_orders')->insert(array_merge([
            'id' => $id, 'academy_id' => $academyId, 'order_number' => 'ORD-'.substr($id, -10),
            'learner_id' => $learnerId, 'course_id' => $courseId, 'item_type' => 'COURSE',
            'price_minor' => 50000, 'currency' => 'EGP', 'status' => 'PAID',
            'payment_method_type' => 'INSTAPAY', 'buyer_name' => null,
            'confirmed_at' => '2026-12-22 08:00:00+00',
        ], $o));
        $this->clearTenantContext();

        return $id;
    };

    $this->mkReceipt = function (string $academyId, string $orderId, string $status = 'PENDING', string $method = 'INSTAPAY', string $at = '2026-12-22 09:00:00+00'): void {
        $this->asAcademy($academyId);
        DB::table('course_order_receipts')->insert([
            'id' => (string) Str::uuid(), 'academy_id' => $academyId, 'order_id' => $orderId,
            'method_type' => $method, 'file_path' => 'lms/receipts/x.jpg', 'review_status' => $status,
            'created_at' => $at,
        ]);
        $this->clearTenantContext();
    };
});

afterEach(function () {
    Carbon::setTestNow();
});

function soAs($user): void
{
    app()['auth']->forgetGuards();
    Sanctum::actingAs($user);
}

it('answers a brand-new account with seven empty days ending today, and nothing invented', function () {
    soAs($this->owner);

    $r = $this->getJson('/api/courses/overview')->assertOk();

    $r->assertJsonPath('days', 7)
        ->assertJsonPath('currency', 'EGP')
        ->assertJsonPath('timezone', 'Africa/Cairo')
        ->assertJsonPath('from', '2026-12-16')
        ->assertJsonPath('to', '2026-12-22')
        ->assertJsonPath('sales.total_minor', 0)
        ->assertJsonPath('sales.orders', 0)
        ->assertJsonPath('sales.other_currencies', [])
        ->assertJsonPath('review.count', 0)
        ->assertJsonPath('review.receipts', [])
        ->assertJsonPath('courses', []);

    $series = $r->json('sales.series');
    expect($series)->toHaveCount(7)
        ->and($series[0])->toBe(['date' => '2026-12-16', 'total_minor' => 0, 'orders' => 0])
        ->and($series[6])->toBe(['date' => '2026-12-22', 'total_minor' => 0, 'orders' => 0]);
});

it('counts a paid order on the day it was confirmed on the academy clock, and leaves refunds and open orders out', function () {
    $course = ($this->mkCourse)($this->academy, 'Chemistry');
    $a = ($this->mkLearner)($this->academy, 'Mariam Ali');
    $b = ($this->mkLearner)($this->academy, 'Omar Hassan');
    $c = ($this->mkLearner)($this->academy, 'Laila Ahmed');
    $d = ($this->mkLearner)($this->academy, 'Adel Samir');
    $e = ($this->mkLearner)($this->academy, 'Nour Said');

    // 22:30 UTC on the 21st is 00:30 on the 22nd in Cairo: today's sale.
    ($this->mkOrder)($this->academy, $course, $a, ['price_minor' => 75000, 'confirmed_at' => '2026-12-21 22:30:00+00']);
    // 21:59 UTC on the 16th is 23:59 on the 16th in Cairo: the first day of the seven.
    ($this->mkOrder)($this->academy, $course, $b, ['price_minor' => 40000, 'confirmed_at' => '2026-12-16 21:59:00+00']);
    // 21:59 UTC on the 15th is still the 15th in Cairo: outside seven days, inside thirty.
    ($this->mkOrder)($this->academy, $course, $c, ['price_minor' => 10000, 'confirmed_at' => '2026-12-15 21:59:00+00']);
    // Money that came back, and money that has not been confirmed.
    ($this->mkOrder)($this->academy, $course, $d, ['status' => 'REFUNDED', 'refunded_at' => '2026-12-22 09:00:00+00']);
    ($this->mkOrder)($this->academy, $course, $e, ['status' => 'UNDER_REVIEW', 'confirmed_at' => null]);

    soAs($this->owner);
    $week = $this->getJson('/api/courses/overview?days=7')->assertOk();

    $week->assertJsonPath('sales.total_minor', 115000)->assertJsonPath('sales.orders', 2);
    $byDate = collect($week->json('sales.series'))->keyBy('date');
    expect($byDate['2026-12-22'])->toMatchArray(['total_minor' => 75000, 'orders' => 1])
        ->and($byDate['2026-12-16'])->toMatchArray(['total_minor' => 40000, 'orders' => 1])
        ->and($byDate['2026-12-21'])->toMatchArray(['total_minor' => 0, 'orders' => 0]);

    $month = $this->getJson('/api/courses/overview?days=30')->assertOk();
    $month->assertJsonPath('days', 30)
        ->assertJsonPath('from', '2026-11-23')
        ->assertJsonPath('sales.total_minor', 125000)
        ->assertJsonPath('sales.orders', 3);
    expect($month->json('sales.series'))->toHaveCount(30);
});

it('never adds two currencies into one number', function () {
    $course = ($this->mkCourse)($this->academy, 'Chemistry');
    $a = ($this->mkLearner)($this->academy, 'Mariam Ali');
    $b = ($this->mkLearner)($this->academy, 'Omar Hassan');
    ($this->mkOrder)($this->academy, $course, $a, ['price_minor' => 75000]);
    ($this->mkOrder)($this->academy, $course, $b, ['price_minor' => 2000, 'currency' => 'USD']);

    soAs($this->owner);
    $r = $this->getJson('/api/courses/overview')->assertOk();

    $r->assertJsonPath('sales.total_minor', 75000)
        ->assertJsonPath('sales.orders', 1)
        ->assertJsonPath('sales.other_currencies', [['currency' => 'USD', 'total_minor' => 2000, 'orders' => 1]]);
    // The leaderboard is in the academy's currency too.
    expect($r->json('courses.0.revenue_minor'))->toBe(75000)
        ->and($r->json('courses.0.orders'))->toBe(1);
});

it('lists the receipts still waiting on a decision, newest first, with who paid, how and how much', function () {
    $course = ($this->mkCourse)($this->academy, 'Chemistry');
    $a = ($this->mkLearner)($this->academy, 'Mariam Ali');
    $b = ($this->mkLearner)($this->academy, 'Omar Hassan');
    $c = ($this->mkLearner)($this->academy, 'Laila Ahmed');

    $first = ($this->mkOrder)($this->academy, $course, $a, ['status' => 'UNDER_REVIEW', 'confirmed_at' => null, 'price_minor' => 95000]);
    ($this->mkReceipt)($this->academy, $first, 'PENDING', 'INSTAPAY', '2026-12-21 09:00:00+00');
    $second = ($this->mkOrder)($this->academy, $course, $b, ['status' => 'UNDER_REVIEW', 'confirmed_at' => null, 'price_minor' => 145000, 'buyer_name' => 'Omar H.']);
    // An earlier receipt on the same order was refused; only the new one is waiting.
    ($this->mkReceipt)($this->academy, $second, 'REJECTED', 'VODAFONE_CASH', '2026-12-20 09:00:00+00');
    ($this->mkReceipt)($this->academy, $second, 'PENDING', 'VODAFONE_CASH', '2026-12-22 09:30:00+00');
    // Decided already: not on the list.
    $done = ($this->mkOrder)($this->academy, $course, $c);
    ($this->mkReceipt)($this->academy, $done, 'APPROVED');

    soAs($this->owner);
    $r = $this->getJson('/api/courses/overview')->assertOk();

    $r->assertJsonPath('review.count', 2);
    expect($r->json('review.receipts'))->toHaveCount(2)
        ->and($r->json('review.receipts.0'))->toMatchArray([
            'order_id' => $second, 'buyer_name' => 'Omar H.', 'method_type' => 'VODAFONE_CASH',
            'price_minor' => 145000, 'currency' => 'EGP', 'item_title' => 'Chemistry',
        ])
        ->and($r->json('review.receipts.1'))->toMatchArray([
            'order_id' => $first, 'buyer_name' => 'Mariam Ali', 'method_type' => 'INSTAPAY', 'price_minor' => 95000,
        ]);
    // The same number the sidebar badge shows.
    expect($this->getJson('/api/courses/orders/summary')->json('stats.under_review'))->toBe(2);
});

it('asks for one decision per order: a second receipt adds nothing, and a cancelled order asks for none', function () {
    $course = ($this->mkCourse)($this->academy, 'Chemistry');
    $a = ($this->mkLearner)($this->academy, 'Mariam Ali');
    $b = ($this->mkLearner)($this->academy, 'Omar Hassan');

    $twice = ($this->mkOrder)($this->academy, $course, $a, ['status' => 'UNDER_REVIEW', 'confirmed_at' => null]);
    ($this->mkReceipt)($this->academy, $twice, 'PENDING', 'INSTAPAY', '2026-12-21 09:00:00+00');
    ($this->mkReceipt)($this->academy, $twice, 'PENDING', 'VODAFONE_CASH', '2026-12-22 09:00:00+00');
    // Cancelling an order leaves its receipt undecided for good.
    $cancelled = ($this->mkOrder)($this->academy, $course, $b, ['status' => 'CANCELLED', 'confirmed_at' => null]);
    ($this->mkReceipt)($this->academy, $cancelled, 'PENDING');

    soAs($this->owner);
    $r = $this->getJson('/api/courses/overview')->assertOk();

    $r->assertJsonPath('review.count', 1);
    expect($r->json('review.receipts'))->toHaveCount(1)
        ->and($r->json('review.receipts.0'))->toMatchArray(['order_id' => $twice, 'method_type' => 'VODAFONE_CASH']);
    expect($this->getJson('/api/courses/orders/summary')->json('stats.under_review'))->toBe(1);
});

it('ranks what sold in the same period by money, with its cover and paid orders', function () {
    $chem = ($this->mkCourse)($this->academy, 'Chemistry', 'https://cdn.example.com/chem.jpg');
    $bio = ($this->mkCourse)($this->academy, 'Biology');
    $old = ($this->mkCourse)($this->academy, 'Old Course');
    $a = ($this->mkLearner)($this->academy, 'Mariam Ali');
    $b = ($this->mkLearner)($this->academy, 'Omar Hassan');

    ($this->mkOrder)($this->academy, $chem, $a, ['price_minor' => 30000]);
    ($this->mkOrder)($this->academy, $chem, $b, ['price_minor' => 30000]);
    ($this->mkOrder)($this->academy, $bio, $a, ['price_minor' => 90000]);
    ($this->mkOrder)($this->academy, $old, $a, ['price_minor' => 500000, 'confirmed_at' => '2026-12-01 10:00:00+00']);

    soAs($this->owner);
    $week = $this->getJson('/api/courses/overview?days=7')->assertOk()->json('courses');

    expect($week)->toHaveCount(2)
        ->and($week[0])->toMatchArray(['item_type' => 'COURSE', 'id' => $bio, 'title' => 'Biology', 'orders' => 1, 'revenue_minor' => 90000, 'cover_url' => null])
        ->and($week[1])->toMatchArray(['id' => $chem, 'orders' => 2, 'revenue_minor' => 60000, 'cover_url' => 'https://cdn.example.com/chem.jpg']);

    $month = $this->getJson('/api/courses/overview?days=30')->assertOk()->json('courses');
    expect($month[0])->toMatchArray(['id' => $old, 'revenue_minor' => 500000]);
});

it('keeps the money of a course deleted since, and says the course can no longer be opened', function () {
    $gone = ($this->mkCourse)($this->academy, 'Retired');
    $kept = ($this->mkCourse)($this->academy, 'Chemistry');
    $a = ($this->mkLearner)($this->academy, 'Mariam Ali');
    ($this->mkOrder)($this->academy, $gone, $a, ['price_minor' => 90000]);
    ($this->mkOrder)($this->academy, $kept, $a, ['price_minor' => 30000]);
    $this->asAcademy($this->academy);
    DB::table('courses')->where('id', $gone)->update(['deleted_at' => now()]);
    $this->clearTenantContext();

    soAs($this->owner);
    $r = $this->getJson('/api/courses/overview')->assertOk();

    $r->assertJsonPath('sales.total_minor', 120000);
    expect($r->json('courses.0'))->toMatchArray(['id' => $gone, 'title' => 'Retired', 'revenue_minor' => 90000, 'in_catalogue' => false])
        ->and($r->json('courses.1'))->toMatchArray(['id' => $kept, 'in_catalogue' => true]);
});

it('accepts seven or thirty days and nothing else', function () {
    soAs($this->owner);

    $this->getJson('/api/courses/overview?days=14')->assertStatus(422);
    $this->getJson('/api/courses/overview?days=abc')->assertStatus(422);
});

it('is closed to someone who may not see the sales', function () {
    $teacher = $this->makeUser($this->academy, 'TEACHER');
    $this->clearTenantContext();
    soAs($teacher);

    $this->getJson('/api/courses/overview')->assertForbidden();
});

it('is not offered to a client without the course platform', function () {
    $school = $this->createAcademy();
    $owner = $this->makeUser($school, 'ACADEMY_OWNER');
    $this->clearTenantContext();
    soAs($owner);

    $this->getJson('/api/courses/overview')->assertStatus(402);
});

it('shows a Super Admin who entered an academy that academy alone', function () {
    $course = ($this->mkCourse)($this->academy, 'Chemistry');
    $a = ($this->mkLearner)($this->academy, 'Mariam Ali');
    ($this->mkOrder)($this->academy, $course, $a, ['price_minor' => 75000]);

    $other = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'subdomain' => 'studio-b', 'default_currency' => 'SAR', 'timezone' => 'Asia/Riyadh',
    ]);
    $otherCourse = ($this->mkCourse)($other, 'Physics');
    $x = ($this->mkLearner)($other, 'Someone Else');
    $y = ($this->mkLearner)($other, 'Another One');
    ($this->mkOrder)($other, $otherCourse, $x, ['price_minor' => 990000, 'currency' => 'SAR']);
    $pending = ($this->mkOrder)($other, $otherCourse, $y, ['status' => 'UNDER_REVIEW', 'confirmed_at' => null, 'currency' => 'SAR']);
    ($this->mkReceipt)($other, $pending);

    $admin = $this->makeUser(null, 'SUPER_ADMIN');
    $this->clearTenantContext();
    soAs($admin);

    // Entering is a session on the panel's own origin. From there the `academies` policy admits
    // every client's row, so an unfiltered read of it could answer with another client's clock
    // and currency.
    $r = $this->withHeader('Origin', 'http://localhost:3000')
        ->withSession(['entered_academy_id' => $this->academy])
        ->getJson('/api/courses/overview')->assertOk();

    $r->assertJsonPath('currency', 'EGP')
        ->assertJsonPath('timezone', 'Africa/Cairo')
        ->assertJsonPath('sales.total_minor', 75000)
        ->assertJsonPath('sales.orders', 1)
        ->assertJsonPath('sales.other_currencies', [])
        ->assertJsonPath('review.count', 0)
        ->assertJsonPath('review.receipts', []);
    expect($r->json('courses'))->toHaveCount(1)
        ->and($r->json('courses.0.title'))->toBe('Chemistry');
});
