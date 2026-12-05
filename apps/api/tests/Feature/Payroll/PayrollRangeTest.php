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

/*
|--------------------------------------------------------------------------
| GET /api/payouts/range — salaries between two dates
|--------------------------------------------------------------------------
|
| Payouts are month-bucketed, so a window can never be answered by reading
| `payouts.total_minor`. These tests pin that the window re-adds the parts: lessons sliced exactly
| on their academy-local date, adjustments anchored on the date they refer to, and nothing summed
| across currencies.
*/

beforeEach(function () {
    Carbon::setTestNow('2026-06-30 12:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $proPlan = DB::table('plans')->where('code', 'PRO')->value('id');
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP',
        'timezone' => 'Africa/Cairo',
        'invoice_grouping' => 'PER_GUARDIAN',
        'plan_id' => $proPlan,
    ]);

    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-range@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-range@test.local']);
    // 5000 per hour, so a 60-minute lesson pays exactly 5000.
    $this->teacher = $this->createTeacher($this->academy, [
        'user_id' => $this->teacherUser->id,
        'session_rate_minor' => 5000,
        'currency' => 'EGP',
    ]);

    $this->guardian = $this->createGuardian($this->academy, ['currency' => 'EGP']);
    $this->student = $this->createStudent($this->academy, $this->guardian);

    $this->asAcademy($this->academy);
    DB::table('subscriptions')->insert([
        'id' => (string) Str::uuid(),
        'academy_id' => $this->academy,
        'student_id' => $this->student,
        'plan_label' => '1:1 EGP',
        'price_minor' => 10000,
        'currency' => 'EGP',
        'price_basis' => 'PER_SESSION',
        'sessions_per_month' => null,
        'status' => 'ACTIVE',
        'start_date' => '2026-01-01',
    ]);

    /** An ATTENDED 60-minute lesson on the given UTC instant, driven through the real attendance path. */
    $this->lessonOn = function (string $at, int $minutes = 60): string {
        $id = $this->createSession($this->academy, $this->student, $this->teacher, [
            'scheduled_at_utc' => $at,
            'duration_minutes' => $minutes,
            'status' => 'SCHEDULED',
        ]);
        Sanctum::actingAs($this->owner);
        $this->postJson("/api/sessions/{$id}/attendance", ['status' => 'ATTENDED'])->assertOk();

        return $id;
    };

    $this->range = function (string $from, string $to) {
        Sanctum::actingAs($this->owner);

        return $this->getJson("/api/payouts/range?from={$from}&to={$to}");
    };
});

afterEach(fn () => Carbon::setTestNow());

it('sums only the lessons whose date falls inside the window', function () {
    ($this->lessonOn)('2026-06-05 10:00:00+00');
    ($this->lessonOn)('2026-06-15 10:00:00+00');
    ($this->lessonOn)('2026-06-25 10:00:00+00');

    // The middle lesson only: a window is not a month, and this is the whole point of the feature.
    ($this->range)('2026-06-10', '2026-06-20')
        ->assertOk()
        ->assertJsonPath('teachers.0.sessions', 1)
        ->assertJsonPath('teachers.0.lessons_minor', 5000)
        ->assertJsonPath('teachers.0.net_minor', 5000)
        ->assertJsonPath('currencies.0.net_minor', 5000)
        ->assertJsonPath('currencies.0.teachers', 1);
});

it('reports hours taught, not just money', function () {
    ($this->lessonOn)('2026-06-12 10:00:00+00', 90);
    ($this->lessonOn)('2026-06-13 10:00:00+00', 30);

    ($this->range)('2026-06-01', '2026-06-30')
        ->assertOk()
        ->assertJsonPath('teachers.0.minutes', 120)
        // 90 min + 30 min at 5000/hour = 7500 + 2500.
        ->assertJsonPath('teachers.0.lessons_minor', 10000);
});

it('spans a month boundary — the thing a month filter cannot do', function () {
    ($this->lessonOn)('2026-06-28 10:00:00+00');
    // Attendance cannot be recorded before a lesson has started, so step the clock past it. The
    // two lessons land in different monthly statements, which is exactly what a window has to
    // reach across.
    Carbon::setTestNow('2026-07-10 12:00:00');
    ($this->lessonOn)('2026-07-02 10:00:00+00');

    ($this->range)('2026-06-25', '2026-07-05')
        ->assertOk()
        ->assertJsonPath('teachers.0.sessions', 2)
        ->assertJsonPath('teachers.0.lessons_minor', 10000);
});

it('includes rewards and deductions recorded inside the window and nets them off', function () {
    $session = ($this->lessonOn)('2026-06-15 10:00:00+00');

    $this->asAcademy($this->academy);
    $payoutId = (string) DB::table('payout_line_items')->where('session_id', $session)->value('payout_id');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$payoutId}/adjustments", [
        'type' => 'REWARD',
        'amount_minor' => 2000,
        'reason' => 'Cover lesson',
    ])->assertCreated();
    $this->postJson("/api/payouts/{$payoutId}/adjustments", [
        'type' => 'DEDUCTION',
        'amount_minor' => 500,
        'reason' => 'Late',
    ])->assertCreated();

    ($this->range)('2026-06-01', '2026-06-30')
        ->assertOk()
        ->assertJsonPath('teachers.0.rewards_minor', 2000)
        ->assertJsonPath('teachers.0.deductions_minor', 500)
        ->assertJsonPath('teachers.0.net_minor', 6500);
});

it('leaves out an adjustment recorded outside the window', function () {
    $session = ($this->lessonOn)('2026-06-15 10:00:00+00');

    $this->asAcademy($this->academy);
    $payoutId = (string) DB::table('payout_line_items')->where('session_id', $session)->value('payout_id');

    // Recorded on the 29th — outside a window that stops on the 20th.
    Carbon::setTestNow('2026-06-29 09:00:00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$payoutId}/adjustments", [
        'type' => 'DEDUCTION',
        'amount_minor' => 500,
        'reason' => 'Late',
    ])->assertCreated();

    ($this->range)('2026-06-10', '2026-06-20')
        ->assertOk()
        ->assertJsonPath('teachers.0.deductions_minor', 0)
        ->assertJsonPath('teachers.0.net_minor', 5000);
});

it('counts a bonus typed after the month ended in the month of its statement (أنا مسلم #12)', function () {
    $session = ($this->lessonOn)('2026-06-15 10:00:00+00');

    $this->asAcademy($this->academy);
    $payoutId = (string) DB::table('payout_line_items')->where('session_id', $session)->value('payout_id');

    // June's bonus, typed on 3 July onto June's statement.
    Carbon::setTestNow('2026-07-03 09:00:00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$payoutId}/adjustments", [
        'type' => 'REWARD',
        'amount_minor' => 2000,
        'reason' => 'June evaluation',
    ])->assertCreated();

    ($this->range)('2026-06-01', '2026-06-30')
        ->assertOk()
        ->assertJsonPath('teachers.0.rewards_minor', 2000)
        ->assertJsonPath('teachers.0.net_minor', 7000);

    // July has nothing of it.
    expect(($this->range)('2026-07-01', '2026-07-31')->assertOk()->json('teachers'))->toBe([]);
});

it('never sums two currencies into one figure', function () {
    ($this->lessonOn)('2026-06-15 10:00:00+00');

    // A second teacher paid in USD, with their own student.
    $otherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-usd@test.local']);
    $other = $this->createTeacher($this->academy, [
        'user_id' => $otherUser->id,
        'session_rate_minor' => 3000,
        'currency' => 'USD',
    ]);
    $session = $this->createSession($this->academy, $this->student, $other, [
        'scheduled_at_utc' => '2026-06-16 10:00:00+00',
        'duration_minutes' => 60,
        'status' => 'SCHEDULED',
    ]);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $body = ($this->range)('2026-06-01', '2026-06-30')->assertOk()->json();

    expect($body['currencies'])->toHaveCount(2);
    $byCurrency = collect($body['currencies'])->keyBy('currency');
    expect((int) $byCurrency['EGP']['net_minor'])->toBe(5000)
        ->and((int) $byCurrency['USD']['net_minor'])->toBe(3000);
});

it('rejects a window that runs backwards, and requires both ends', function () {
    Sanctum::actingAs($this->owner);

    $this->getJson('/api/payouts/range?from=2026-06-20&to=2026-06-10')->assertStatus(422);
    $this->getJson('/api/payouts/range?from=2026-06-20')->assertStatus(422);
});

it('forbids a teacher from reading the academy-wide salary window', function () {
    Sanctum::actingAs($this->teacherUser);

    $this->getJson('/api/payouts/range?from=2026-06-01&to=2026-06-30')->assertStatus(403);
});

it('lists the monthly statements a window touches, on both sides of the boundary', function () {
    ($this->lessonOn)('2026-06-28 10:00:00+00');
    Carbon::setTestNow('2026-07-10 12:00:00');
    ($this->lessonOn)('2026-07-02 10:00:00+00');

    Sanctum::actingAs($this->owner);

    // A window is days, a statement is a month — overlap is the only honest relation.
    $both = $this->getJson('/api/payouts?filter[period_from]=2026-06&filter[period_to]=2026-07')
        ->assertOk()
        ->json();
    expect($both['total'])->toBe(2);

    $juneOnly = $this->getJson('/api/payouts?filter[period_from]=2026-06&filter[period_to]=2026-06')
        ->assertOk()
        ->json();
    expect($juneOnly['total'])->toBe(1)
        ->and((int) $juneOnly['rows'][0]['period_month'])->toBe(6);
});

it('carries the statements a window touches on the teacher\'s own row (Ahmed 2026-11-22)', function () {
    ($this->lessonOn)('2026-06-28 10:00:00+00');
    Carbon::setTestNow('2026-07-10 12:00:00');
    ($this->lessonOn)('2026-07-02 10:00:00+00');

    $this->asAcademy($this->academy);
    $june = (string) DB::table('payouts')->where('teacher_id', $this->teacher)->where('period_month', 6)->value('id');
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/payouts/{$june}/transfer", ['transferred' => true])->assertOk();

    // One row for the teacher, both months on it in order, each with what the transfer switch needs.
    $body = ($this->range)('2026-06-25', '2026-07-05')->assertOk()->json();
    expect($body['teachers'])->toHaveCount(1);
    $statements = $body['teachers'][0]['statements'];
    expect($statements)->toHaveCount(2)
        ->and($statements[0]['id'])->toBe($june)
        ->and($statements[0]['period_month'])->toBe(6)
        ->and($statements[0]['status'])->toBe('OPEN')
        ->and($statements[0]['total_minor'])->toBe(5000)
        ->and($statements[0]['transferred_at'])->not->toBeNull()
        ->and($statements[0]['transferred_minor'])->toBe(5000)
        ->and($statements[0]['paid_out_minor'])->toBe(0)
        ->and($statements[1]['period_month'])->toBe(7)
        ->and($statements[1]['transferred_at'])->toBeNull();
});

it('keeps a statement reachable when the window only cuts into its month, without counting it', function () {
    // June's lesson is on the 5th; the window starts on the 25th, so it earns nothing in the window
    // but its June statement is one the window touches.
    ($this->lessonOn)('2026-06-05 10:00:00+00');

    $body = ($this->range)('2026-06-25', '2026-06-30')->assertOk()->json();
    expect($body['teachers'])->toHaveCount(1)
        ->and($body['teachers'][0]['net_minor'])->toBe(0)
        ->and($body['teachers'][0]['statements'])->toHaveCount(1)
        ->and($body['teachers'][0]['statements'][0]['total_minor'])->toBe(5000)
        // What the window costs stays the window's: the statement adds no teacher and no money.
        ->and($body['currencies'])->toHaveCount(0);
});

it('still lists an open statement that stands at 0, so it can be opened and corrected', function () {
    $session = ($this->lessonOn)('2026-06-05 10:00:00+00');

    // Its only lesson removed from the statement: June is OPEN and at 0.
    $this->asAcademy($this->academy);
    $payoutId = (string) DB::table('payout_line_items')->where('session_id', $session)->value('payout_id');
    DB::table('payout_line_items')->where('payout_id', $payoutId)->delete();
    DB::table('payouts')->where('id', $payoutId)->update(['total_minor' => 0]);

    $body = ($this->range)('2026-06-25', '2026-06-30')->assertOk()->json();
    expect($body['teachers'])->toHaveCount(1)
        ->and($body['teachers'][0]['statements'][0]['id'])->toBe($payoutId)
        ->and($body['teachers'][0]['statements'][0]['total_minor'])->toBe(0)
        // Nothing behind the window's figures is open — the touched month says so on its own line.
        ->and($body['teachers'][0]['has_open'])->toBeFalse();
});

it('finds a teacher\'s statements by name, Arabic-forgiving (Lingo 2026-11-15)', function () {
    ($this->lessonOn)('2026-06-28 10:00:00+00');
    $this->asAcademy($this->academy);
    DB::table('teachers')->where('id', $this->teacher)->update(['full_name' => 'أحمد سامي']);
    Sanctum::actingAs($this->owner);

    // "احمد" (no hamza) finds "أحمد"; another name finds nothing.
    expect($this->getJson('/api/payouts?search='.urlencode('احمد'))->assertOk()->json('total'))->toBe(1)
        ->and($this->getJson('/api/payouts?search='.urlencode('منى'))->assertOk()->json('total'))->toBe(0);
});

// ─── The lessons behind a teacher's figure ──────────────────────────────────

it('lists exactly the lessons the window counted for that teacher', function () {
    ($this->lessonOn)('2026-06-05 10:00:00+00');
    $inside = ($this->lessonOn)('2026-06-15 10:00:00+00', 90);
    ($this->lessonOn)('2026-06-25 10:00:00+00');

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/payouts/range/lessons?teacher_id={$this->teacher}&from=2026-06-10&to=2026-06-20")
        ->assertOk()
        ->assertJsonCount(1, 'lessons')
        ->assertJsonPath('lessons.0.session_id', $inside)
        ->assertJsonPath('lessons.0.session_date', '2026-06-15')
        ->assertJsonPath('lessons.0.duration_minutes', 90)
        ->assertJsonPath('lessons.0.amount_minor', 7500)
        ->assertJsonPath('lessons.0.finalized', false);
});

it('keeps another teacher\'s lessons out of the list', function () {
    ($this->lessonOn)('2026-06-15 10:00:00+00');
    $other = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'currency' => 'EGP']);

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/payouts/range/lessons?teacher_id={$other}&from=2026-06-01&to=2026-06-30")
        ->assertOk()
        ->assertJsonCount(0, 'lessons');
});

it('forbids a teacher from listing salary lessons', function () {
    Sanctum::actingAs($this->teacherUser);
    $this->getJson("/api/payouts/range/lessons?teacher_id={$this->teacher}&from=2026-06-01&to=2026-06-30")
        ->assertForbidden();
});

it('carries where each teacher is paid, to copy beside the amount', function () {
    $this->asAcademy($this->academy);
    DB::table('teachers')->where('id', $this->teacher)->update(['payout_method' => 'INSTAPAY', 'payout_handle' => 'mona@instapay']);
    $this->clearTenantContext();
    ($this->lessonOn)('2026-06-15 10:00:00+00');

    // The window comes back as it was asked: the page reads `to` as a date (11-30 crash: it was the
    // last teacher's destination).
    ($this->range)('2026-06-01', '2026-06-30')->assertOk()
        ->assertJsonPath('from', '2026-06-01')
        ->assertJsonPath('to', '2026-06-30')
        ->assertJsonPath('teachers.0.payout_method', 'INSTAPAY')
        ->assertJsonPath('teachers.0.payout_handle', 'mona@instapay');
});
