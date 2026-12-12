<?php

declare(strict_types=1);

use App\Jobs\BillGroupMonthsJob;
use App\Jobs\RollSessionWindowJob;
use App\Services\GroupBilling;
use App\Services\ModuleBilling;
use App\Services\SessionGenerator;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesSchedules;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

/**
 * The break between two terms (`term_break`, Lingo 2026-12-12). Pinned here:
 *   - behind its own switch: 402 without it, and a plain holiday never cuts a charge;
 *   - the days between the term's last day and the resume day are closed like a holiday's;
 *   - a month the term's end cuts short is charged for the lessons before it only, and buys those;
 *   - a month with no lesson left before the break waits for the resume day, then is a whole month;
 *   - nothing already charged is rewritten: unused lessons are taken when work resumes;
 *   - a term ending past the generated board cuts nothing it should not;
 *   - moving the dates moves the closed days; removing the break resumes work and charges at once.
 */
beforeEach(function () {
    // Wednesday 17 June 2026, 12:00 Cairo. Mondays + Wednesdays — June: 1 3 8 10 15 17 22 24 29;
    // July: 1 6 8 13 15 20 22 27 29. The board is generated through 31 July.
    Carbon::setTestNow('2026-06-17 09:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo', 'invoice_grouping' => 'PER_GUARDIAN']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-term@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 't-term@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Miss Mona', 'user_id' => $this->teacherUser->getKey(), 'session_rate_minor' => 6000, 'currency' => 'EGP']);
    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'Parent of two']);
    $this->adam = $this->createStudent($this->academy, $this->parent, ['full_name' => 'Adam', 'status' => 'REGULAR']);
    $this->bassel = $this->createStudent($this->academy, $this->parent, ['full_name' => 'Bassel', 'status' => 'REGULAR']);
    $this->clearTenantContext();
});

afterEach(fn () => Carbon::setTestNow());

function tbInContext(string $academyId, callable $fn): mixed
{
    DB::statement("select set_config('app.current_academy_id', ?, true)", [$academyId]);
    DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
    try {
        return $fn();
    } finally {
        DB::statement("select set_config('app.current_academy_id', '', true)");
        DB::statement("select set_config('app.current_role', '', true)");
    }
}

/** Switch opt-in features on for the academy — `term_break` unless told otherwise. */
function tbSwitchOn($test, array $features = ['term_break']): void
{
    tbInContext($test->academy, fn () => app(ModuleBilling::class)->setDisabledFeatures($test->academy, 'MANAGEMENT', [], $features));
}

/** Mondays and Wednesdays at 17:00 Cairo from 1 June; a month is 8 hours for 480. */
function tbGroup($test, array $over = []): string
{
    Sanctum::actingAs($test->owner);

    return $test->postJson('/api/groups', array_merge([
        'name' => 'English A1',
        'teacher_id' => $test->teacher,
        'start_date' => '2026-06-01',
        'slots' => [
            ['weekday' => 1, 'start_time_local' => '17:00', 'duration_minutes' => 60],
            ['weekday' => 3, 'start_time_local' => '17:00', 'duration_minutes' => 60],
        ],
        'billing_mode' => 'MONTHLY',
        'price_minor' => 48000,
        'month_minutes' => 480,
        'currency' => 'EGP',
        'student_ids' => [$test->adam],
    ], $over))->assertCreated()->json('group.id');
}

function tbSet($test, string $termEndsOn, string $resumesOn)
{
    Sanctum::actingAs($test->owner);

    return $test->putJson('/api/term-break', ['term_ends_on' => $termEndsOn, 'resumes_on' => $resumesOn]);
}

function tbLesson($test, string $groupId, string $date): ?object
{
    return tbInContext($test->academy, fn () => DB::table('class_group_lessons')
        ->where('group_id', $groupId)->where('occurrence_local_date', $date)->first());
}

function tbHold($test, string $groupId, array $dates): void
{
    Sanctum::actingAs($test->owner);
    foreach ($dates as $date) {
        $lesson = tbLesson($test, $groupId, $date);
        $test->postJson("/api/group-lessons/{$lesson->id}/attendance", ['entries' => []])->assertOk();
    }
}

/** @return Collection<int, object> the group's charges for one student, oldest first */
function tbLines($test, string $groupId, string $studentId)
{
    return tbInContext($test->academy, fn () => DB::table('invoice_line_items')
        ->where('class_group_id', $groupId)->where('student_id', $studentId)
        ->orderBy('group_cycle')->orderBy('group_period')
        ->get());
}

function tbNightly($test): void
{
    (new RollSessionWindowJob(onlyAcademyId: $test->academy))->handle(app(SessionGenerator::class));
    (new BillGroupMonthsJob(onlyAcademyId: $test->academy))->handle(app(GroupBilling::class));
}

// ── The switch and the dates ─────────────────────────────────────────────────

it('is behind its own switch, and only the academy’s settings may set it', function () {
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/term-break')->assertStatus(402);
    $this->putJson('/api/term-break', ['term_ends_on' => '2026-07-08', 'resumes_on' => '2026-07-20'])->assertStatus(402);

    tbSwitchOn($this);
    $this->getJson('/api/term-break')->assertOk()->assertJsonPath('term_break', null);

    // A teacher reads the notice, and sets nothing.
    Sanctum::actingAs($this->teacherUser);
    $this->getJson('/api/term-break')->assertOk();
    $this->putJson('/api/term-break', ['term_ends_on' => '2026-07-08', 'resumes_on' => '2026-07-20'])->assertForbidden();
    $this->deleteJson('/api/term-break')->assertForbidden();
});

it('refuses dates that close no day, or a resume day already here', function () {
    tbSwitchOn($this);
    tbSet($this, '2026-07-08', '2026-07-09')->assertStatus(422)->assertJsonValidationErrors('resumes_on');
    tbSet($this, '2026-06-01', '2026-06-17')->assertStatus(422)->assertJsonValidationErrors('resumes_on');
    tbSet($this, '2026-07-08', '2027-08-01')->assertStatus(422)->assertJsonValidationErrors('resumes_on');

    Sanctum::actingAs($this->owner);
    $this->getJson('/api/term-break')->assertOk()->assertJsonPath('term_break', null);
    $this->deleteJson('/api/term-break')->assertNotFound();
});

// ── Lessons ──────────────────────────────────────────────────────────────────

it('closes the days between the term’s last day and the resume day, for groups and private lessons alike', function () {
    tbSwitchOn($this);
    $groupId = tbGroup($this);
    $scheduleId = (function (): string {
        $id = $this->createSchedule($this->academy, $this->bassel, $this->teacher);
        $this->addSlot($this->academy, $id, 1, '17:00:00', 60);
        $this->clearTenantContext();

        return $id;
    })->call($this);
    (new RollSessionWindowJob(onlyAcademyId: $this->academy))->handle(app(SessionGenerator::class));

    Sanctum::actingAs($this->owner);
    $this->getJson('/api/term-break/preview?term_ends_on=2026-07-08&resumes_on=2026-07-20')->assertOk()
        ->assertJson(['group_lessons' => 2, 'sessions' => 1, 'groups_ending' => 0]);

    tbSet($this, '2026-07-08', '2026-07-20')->assertOk()
        ->assertJsonPath('term_break.term_ends_on', '2026-07-08')
        ->assertJsonPath('term_break.resumes_on', '2026-07-20')
        ->assertJsonPath('term_break.state', 'UPCOMING')
        ->assertJsonPath('cancelled.group_lessons', 2)
        ->assertJsonPath('cancelled.sessions', 1);

    // The term's last day and the resume day are days of work; what lies between is closed.
    expect(tbLesson($this, $groupId, '2026-07-08')->status)->toBe('SCHEDULED')
        ->and(tbLesson($this, $groupId, '2026-07-13')->status)->toBe('CANCELLED')
        ->and(tbLesson($this, $groupId, '2026-07-13')->cancel_reason)->toBe('HOLIDAY')
        ->and(tbLesson($this, $groupId, '2026-07-15')->status)->toBe('CANCELLED')
        ->and(tbLesson($this, $groupId, '2026-07-20')->status)->toBe('SCHEDULED');
    $private = tbInContext($this->academy, fn () => DB::table('sessions')->where('schedule_id', $scheduleId)->where('occurrence_local_date', '2026-07-13')->first());
    expect($private->status)->toBe('CANCELLED_BY_TEACHER')->and($private->status_reason)->toBe('HOLIDAY');

    // Inside the break the notice says work is stopped; on the resume day there is no break.
    Carbon::setTestNow('2026-07-10 09:00:00');
    $this->getJson('/api/term-break')->assertOk()->assertJsonPath('term_break.state', 'STOPPED');
    Carbon::setTestNow('2026-07-20 09:00:00');
    $this->getJson('/api/term-break')->assertOk()->assertJsonPath('term_break', null);
});

it('moves with its dates: lessons the new dates free come back, the ones they cover are cancelled', function () {
    tbSwitchOn($this);
    $groupId = tbGroup($this);
    tbSet($this, '2026-07-08', '2026-07-20')->assertOk();

    tbSet($this, '2026-07-13', '2026-07-27')->assertOk()
        ->assertJsonPath('term_break.term_ends_on', '2026-07-13')
        ->assertJsonPath('restored.group_lessons', 1)
        ->assertJsonPath('cancelled.group_lessons', 2);

    expect(tbLesson($this, $groupId, '2026-07-13')->status)->toBe('SCHEDULED')
        ->and(tbLesson($this, $groupId, '2026-07-15')->status)->toBe('CANCELLED')
        ->and(tbLesson($this, $groupId, '2026-07-20')->status)->toBe('CANCELLED')
        ->and(tbLesson($this, $groupId, '2026-07-22')->status)->toBe('CANCELLED')
        ->and(tbLesson($this, $groupId, '2026-07-27')->status)->toBe('SCHEDULED');
    expect(tbInContext($this->academy, fn () => DB::table('academy_holidays')->where('kind', 'TERM_BREAK')->count()))->toBe(1);
});

// ── Money: a month sold as hours / lessons ───────────────────────────────────

it('charges a month the term’s end cuts short for its lessons before it only, then nothing until work resumes', function () {
    tbSwitchOn($this);
    $groupId = tbGroup($this);
    expect(tbLines($this, $groupId, $this->adam))->toHaveCount(1);
    tbSet($this, '2026-07-08', '2026-07-20')->assertOk();
    expect(tbLines($this, $groupId, $this->adam))->toHaveCount(1);

    // The 8th lesson uses the month up. Four lessons are left before the term's last day
    // (29 June, 1 6 8 July): the next month is those four, for half the price.
    Carbon::setTestNow('2026-06-24 16:00:00');
    tbHold($this, $groupId, ['2026-06-01', '2026-06-03', '2026-06-08', '2026-06-10', '2026-06-15', '2026-06-17', '2026-06-22', '2026-06-24']);
    $lines = tbLines($this, $groupId, $this->adam);
    expect($lines)->toHaveCount(2)
        ->and((int) $lines[1]->amount_minor)->toBe(24000)
        ->and((int) $lines[1]->group_minutes)->toBe(240)
        ->and((int) $lines[1]->group_cycle)->toBe(2)
        ->and($lines[1]->description)->toBe('English A1 — month 2 (4/8 h — term ends 2026-07-08 / حتى نهاية الترم)');

    // The term's last lesson uses those up. Lessons wait after the break, but no month is raised.
    Carbon::setTestNow('2026-07-08 16:00:00');
    tbHold($this, $groupId, ['2026-06-29', '2026-07-01', '2026-07-06', '2026-07-08']);
    expect(tbLines($this, $groupId, $this->adam))->toHaveCount(2);
    Carbon::setTestNow('2026-07-15 03:00:00');
    tbNightly($this);
    expect(tbLines($this, $groupId, $this->adam))->toHaveCount(2);

    // The day work resumes: a whole month, dated that day.
    Carbon::setTestNow('2026-07-20 03:00:00');
    tbNightly($this);
    tbNightly($this);
    $lines = tbLines($this, $groupId, $this->adam);
    expect($lines)->toHaveCount(3)
        ->and((int) $lines[2]->amount_minor)->toBe(48000)
        ->and((int) $lines[2]->group_minutes)->toBe(480)
        ->and(Carbon::parse($lines[2]->group_period)->format('Y-m-d'))->toBe('2026-07-20')
        ->and($lines[2]->description)->toBe('English A1 — month 3 (8 h)');
});

it('counts the cut month in lessons where the centre counts lessons', function () {
    tbSwitchOn($this, ['centre', 'term_break']);
    $groupId = tbGroup($this, ['month_lessons' => 8]);
    tbSet($this, '2026-07-08', '2026-07-20')->assertOk();

    Carbon::setTestNow('2026-06-24 16:00:00');
    tbHold($this, $groupId, ['2026-06-01', '2026-06-03', '2026-06-08', '2026-06-10', '2026-06-15', '2026-06-17', '2026-06-22', '2026-06-24']);
    $lines = tbLines($this, $groupId, $this->adam);
    expect($lines)->toHaveCount(2)
        ->and((int) $lines[1]->amount_minor)->toBe(24000)
        ->and($lines[1]->description)->toBe('English A1 — month 2 (4/8 lessons — term ends 2026-07-08 / حتى نهاية الترم)');
});

it('rewrites nothing already charged: lessons paid for and not taken are taken when work resumes', function () {
    tbSwitchOn($this);
    $groupId = tbGroup($this);
    // The term ends today; the month Adam paid on 1 June still holds two lessons (22 and 24 June).
    tbSet($this, '2026-06-17', '2026-06-29')->assertOk()->assertJsonPath('cancelled.group_lessons', 2);

    Carbon::setTestNow('2026-06-17 16:00:00');
    tbHold($this, $groupId, ['2026-06-01', '2026-06-03', '2026-06-08', '2026-06-10', '2026-06-15', '2026-06-17']);
    Carbon::setTestNow('2026-06-29 03:00:00');
    tbNightly($this);
    $lines = tbLines($this, $groupId, $this->adam);
    expect($lines)->toHaveCount(1)->and((int) $lines[0]->amount_minor)->toBe(48000);

    // Back at work: the two lessons left are taken first, and the one that uses them up raises a whole month.
    Carbon::setTestNow('2026-07-01 16:00:00');
    tbHold($this, $groupId, ['2026-06-29', '2026-07-01']);
    $lines = tbLines($this, $groupId, $this->adam);
    expect($lines)->toHaveCount(2)
        ->and((int) $lines[1]->amount_minor)->toBe(48000)
        ->and((int) $lines[1]->group_minutes)->toBe(480);
});

it('charges a student who joins near the term’s end for the lessons left, and one who enrols for the new term a whole month at once', function () {
    tbSwitchOn($this);
    $groupId = tbGroup($this);
    tbSet($this, '2026-07-08', '2026-07-20')->assertOk();

    // Joins from 29 June: four lessons before the term ends.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/groups/{$groupId}/members", ['student_ids' => [$this->bassel], 'joined_on' => '2026-06-29'])->assertCreated();
    $lines = tbLines($this, $groupId, $this->bassel);
    expect($lines)->toHaveCount(1)
        ->and((int) $lines[0]->amount_minor)->toBe(24000)
        ->and((int) $lines[0]->group_minutes)->toBe(240);

    // Enrolled during the break, for the new term: pays the whole first month on enrolling.
    $other = tbGroup($this, ['name' => 'English B1', 'student_ids' => []]);
    Carbon::setTestNow('2026-07-10 09:00:00');
    $this->postJson("/api/groups/{$other}/members", ['student_ids' => [$this->bassel], 'joined_on' => '2026-07-20'])->assertCreated();
    $lines = tbLines($this, $other, $this->bassel);
    expect($lines)->toHaveCount(1)
        ->and((int) $lines[0]->amount_minor)->toBe(48000)
        ->and((int) $lines[0]->group_minutes)->toBe(480);
});

it('reads the timetable past the generated board: a term ending later cuts by the lessons it really leaves', function () {
    tbSwitchOn($this);
    // A month of 30 hours; the board holds 13 lessons from today through 31 July.
    $far = tbGroup($this, ['name' => 'Far', 'price_minor' => 30000, 'month_minutes' => 1800, 'student_ids' => []]);

    // The term ends on 30 September: 13 on the board + 18 more in August and September — a whole month fits.
    tbSet($this, '2026-09-30', '2026-10-10')->assertOk();
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/groups/{$far}/members", ['student_ids' => [$this->adam], 'joined_on' => '2026-06-17'])->assertCreated();
    $lines = tbLines($this, $far, $this->adam);
    expect($lines)->toHaveCount(1)
        ->and((int) $lines[0]->amount_minor)->toBe(30000)
        ->and((int) $lines[0]->group_minutes)->toBe(1800)
        ->and($lines[0]->description)->toBe('Far — month 1 (30 h)');

    // The term ends on 12 August instead: 13 on the board + 4 in August = 17 of the 30.
    tbSet($this, '2026-08-12', '2026-08-24')->assertOk();
    $this->postJson("/api/groups/{$far}/members", ['student_ids' => [$this->bassel], 'joined_on' => '2026-06-17'])->assertCreated();
    $lines = tbLines($this, $far, $this->bassel);
    expect($lines)->toHaveCount(1)
        ->and((int) $lines[0]->amount_minor)->toBe(17000)
        ->and((int) $lines[0]->group_minutes)->toBe(1020)
        ->and($lines[0]->description)->toBe('Far — month 1 (17/30 h — term ends 2026-08-12 / حتى نهاية الترم)');
});

it('removing the break resumes work: its lessons come back and whoever waited is charged at once', function () {
    tbSwitchOn($this);
    $groupId = tbGroup($this);
    tbSet($this, '2026-07-08', '2026-07-20')->assertOk();
    Carbon::setTestNow('2026-07-08 16:00:00');
    tbHold($this, $groupId, ['2026-06-01', '2026-06-03', '2026-06-08', '2026-06-10', '2026-06-15', '2026-06-17', '2026-06-22', '2026-06-24', '2026-06-29', '2026-07-01', '2026-07-06', '2026-07-08']);
    expect(tbLines($this, $groupId, $this->adam))->toHaveCount(2);

    Sanctum::actingAs($this->owner);
    $this->deleteJson('/api/term-break')->assertOk()->assertJsonPath('restored.group_lessons', 2);

    expect(tbLesson($this, $groupId, '2026-07-13')->status)->toBe('SCHEDULED')
        ->and(tbLesson($this, $groupId, '2026-07-15')->status)->toBe('SCHEDULED');
    $lines = tbLines($this, $groupId, $this->adam);
    expect($lines)->toHaveCount(3)
        ->and((int) $lines[2]->amount_minor)->toBe(48000)
        ->and((int) $lines[2]->group_minutes)->toBe(480);
    $this->getJson('/api/term-break')->assertOk()->assertJsonPath('term_break', null);
});

it('a plain holiday on the same days cuts no charge', function () {
    tbSwitchOn($this, ['centre', 'term_break']);
    $groupId = tbGroup($this);
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/holidays', ['name' => 'Eid', 'starts_on' => '2026-07-09', 'ends_on' => '2026-07-19'])->assertCreated();

    Carbon::setTestNow('2026-06-24 16:00:00');
    tbHold($this, $groupId, ['2026-06-01', '2026-06-03', '2026-06-08', '2026-06-10', '2026-06-15', '2026-06-17', '2026-06-22', '2026-06-24']);
    $lines = tbLines($this, $groupId, $this->adam);
    expect($lines)->toHaveCount(2)
        ->and((int) $lines[1]->amount_minor)->toBe(48000)
        ->and((int) $lines[1]->group_minutes)->toBe(480);
});

it('the two-month offer on a cut month adds one whole month to the lessons it bought', function () {
    tbSwitchOn($this, ['accounting', 'term_break']);
    $groupId = tbGroup($this);
    tbSet($this, '2026-07-08', '2026-07-20')->assertOk();
    Carbon::setTestNow('2026-06-24 16:00:00');
    tbHold($this, $groupId, ['2026-06-01', '2026-06-03', '2026-06-08', '2026-06-10', '2026-06-15', '2026-06-17', '2026-06-22', '2026-06-24']);
    $cut = tbLines($this, $groupId, $this->adam)[1];
    expect((int) $cut->group_minutes)->toBe(240);

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/receipts', [
        'guardian_id' => $this->parent, 'amount_minor' => 118000, 'currency' => 'EGP', 'method' => 'CASH',
        'two_month_offers' => [['line_id' => $cut->id, 'amount_minor' => 70000]],
    ])->assertCreated();
    expect((int) tbLines($this, $groupId, $this->adam)[1]->group_minutes)->toBe(720);
});

// ── Money: a calendar month ──────────────────────────────────────────────────

it('charges a calendar month for the lessons the break leaves in it', function () {
    tbSwitchOn($this);
    $groupId = tbGroup($this, ['price_minor' => 45000, 'month_minutes' => null]);
    tbSet($this, '2026-07-08', '2026-07-20')->assertOk();

    // July's timetable is 9 lessons; the break takes 13 and 15 July.
    Carbon::setTestNow('2026-07-01 03:00:00');
    tbNightly($this);
    $july = tbLines($this, $groupId, $this->adam)->last();
    expect($july->description)->toBe('English A1 — July 2026 (7/9)')
        ->and((int) $july->amount_minor)->toBe(35000);
});
