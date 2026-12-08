<?php

declare(strict_types=1);

use App\Jobs\RollSessionWindowJob;
use App\Services\SessionGenerator;
use App\Services\Whatsapp\AssistantReport;
use Carbon\CarbonImmutable;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesSchedules;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

/**
 * `manual_lessons` (الإحسان, 2026-12-08): a client that types every lesson by hand. Its timetables
 * stay on screen but produce nothing; switching it on takes away the planned lessons not yet
 * started and leaves everything that happened, or was added by hand, alone.
 */
uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

beforeEach(function () {
    Carbon::setTestNow('2026-05-15 06:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo']);
    $this->teacher = $this->createTeacher($this->academy);
    $this->student = $this->createStudent($this->academy);
    $this->schedule = $this->createSchedule($this->academy, $this->student, $this->teacher);
    $this->addSlot($this->academy, $this->schedule, 5, '17:00:00', 30); // Fridays 17:00 Cairo
    $this->clearTenantContext();

    $this->roll = fn () => (new RollSessionWindowJob(onlyAcademyId: $this->academy))->handle(app(SessionGenerator::class))[$this->academy];
    $this->byHand = function (bool $on): void {
        $this->asAcademy($this->academy);
        DB::table('module_subscriptions')->where('academy_id', $this->academy)->where('module', 'MANAGEMENT')
            ->update(['overrides' => json_encode(['enabled' => $on ? ['manual_lessons'] : []])]);
        $this->clearTenantContext();
    };
    $this->lessons = function () {
        $this->asAcademy($this->academy);
        $rows = DB::table('sessions')->where('academy_id', $this->academy)->orderBy('scheduled_at_utc')->get();
        $this->clearTenantContext();

        return $rows;
    };
});

afterEach(fn () => Carbon::setTestNow());

it('creates no lessons from a timetable once the client adds lessons by hand', function () {
    ($this->byHand)(true);

    expect(($this->roll)())->toBe(['created' => 0, 'removed' => 0]);
    expect(($this->lessons)())->toHaveCount(0);
});

it('removes the planned lessons not yet started and keeps what happened or was added by hand', function () {
    $made = ($this->roll)()['created'];
    expect($made)->toBeGreaterThan(2);

    $all = ($this->lessons)();
    $this->asAcademy($this->academy);
    // The first upcoming lesson was taught; a one-off was typed by hand for next week.
    DB::table('sessions')->where('id', $all[0]->id)->update(['status' => 'ATTENDED']);
    $oneOff = (array) $all[1];
    $oneOff['id'] = (string) Str::uuid();
    $oneOff['schedule_id'] = null;
    $oneOff['slot_id'] = null;
    $oneOff['occurrence_local_date'] = null;
    $oneOff['scheduled_at_utc'] = '2026-05-20 10:00:00+00';
    DB::table('sessions')->insert($oneOff);
    $this->clearTenantContext();

    ($this->byHand)(true);
    $result = ($this->roll)();

    expect($result['created'])->toBe(0);
    expect($result['removed'])->toBe($made - 1);
    $left = ($this->lessons)();
    expect($left->pluck('id')->sort()->values()->all())->toBe(collect([$all[0]->id, $oneOff['id']])->sort()->values()->all());
});

it('fills the timetable in again when the switch goes off', function () {
    ($this->byHand)(true);
    ($this->roll)();
    ($this->byHand)(false);

    expect(($this->roll)()['created'])->toBeGreaterThan(0);
});

it('leaves every other academy generating as before', function () {
    $other = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo']);
    $schedule = $this->createSchedule($other, $this->createStudent($other), $this->createTeacher($other));
    $this->addSlot($other, $schedule, 5, '17:00:00', 30);
    $this->clearTenantContext();
    ($this->byHand)(true);

    $result = (new RollSessionWindowJob(onlyAcademyId: $other))->handle(app(SessionGenerator::class))[$other];

    expect($result['created'])->toBeGreaterThan(0);
});

it('clears the planned lessons the moment a Super Admin switches it on, and refills them when it goes off', function () {
    ($this->roll)();
    expect(($this->lessons)())->not->toHaveCount(0);

    $admin = $this->makeUser(null, 'SUPER_ADMIN', ['email' => 'root-byhand@test.local']);
    $this->clearTenantContext();
    Sanctum::actingAs($admin);
    $url = "/api/admin/clients/{$this->academy}/modules/management/features";

    $this->putJson($url, ['enabled' => ['manual_lessons']])->assertOk();
    expect(($this->lessons)())->toHaveCount(0);

    $this->putJson($url, ['enabled' => []])->assertOk();
    expect(($this->lessons)())->not->toHaveCount(0);
});

it('shows the timetable hours on the calendar as information, never as lessons', function () {
    ($this->byHand)(true);
    ($this->roll)();
    $owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-byhand@test.local']);
    $this->clearTenantContext();
    Sanctum::actingAs($owner);

    $res = $this->getJson('/api/calendar?from=2026-05-15&to=2026-05-28')->assertOk();
    expect($res->json('sessions'))->toBe([]);
    $planned = $res->json('planned');
    expect($planned)->toHaveCount(2)
        ->and($planned[0]['scheduled_at_utc'])->toStartWith('2026-05-15T14:00:00')
        ->and($planned[1]['scheduled_at_utc'])->toStartWith('2026-05-22T14:00:00')
        ->and($planned[0]['student_id'])->toBe($this->student)
        ->and($planned[0]['teacher_id'])->toBe($this->teacher)
        ->and($planned[0]['duration_minutes'])->toBe(30);
    expect(($this->lessons)())->toHaveCount(0);

    // A lesson typed by hand over the first hour: the calendar shows the lesson, not both.
    $this->asAcademy($this->academy);
    DB::table('sessions')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $this->student,
        'teacher_id' => $this->teacher, 'scheduled_at_utc' => '2026-05-15 14:10:00+00', 'duration_minutes' => 30,
        'status' => 'ATTENDED',
    ]);
    $this->clearTenantContext();

    $res = $this->getJson('/api/calendar?from=2026-05-15&to=2026-05-28')->assertOk();
    expect($res->json('sessions'))->toHaveCount(1)
        ->and($res->json('planned'))->toHaveCount(1)
        ->and($res->json('planned.0.scheduled_at_utc'))->toStartWith('2026-05-22T14:00:00');

    // Another teacher's calendar has none of it, and a timetable that starts later implies nothing before.
    $other = $this->createTeacher($this->academy);
    $this->asAcademy($this->academy);
    DB::table('schedules')->where('id', $this->schedule)->update(['start_date' => '2026-05-20']);
    $this->clearTenantContext();
    expect($this->getJson('/api/calendar?from=2026-05-15&to=2026-05-28&teacherId='.$other)->json('planned'))->toBe([]);
    $this->asAcademy($this->academy);
    DB::table('sessions')->where('academy_id', $this->academy)->delete();
    $this->clearTenantContext();
    expect($this->getJson('/api/calendar?from=2026-05-15&to=2026-05-28')->json('planned'))->toHaveCount(1);
});

it('keeps the timetable feed empty for an academy whose lessons are generated', function () {
    ($this->roll)();
    $owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-auto@test.local']);
    $this->clearTenantContext();
    Sanctum::actingAs($owner);

    $res = $this->getJson('/api/calendar?from=2026-05-15&to=2026-05-28')->assertOk();
    expect($res->json('planned'))->toBe([])
        ->and($res->json('sessions'))->toHaveCount(2);
});

it('writes the WhatsApp day message from the timetable hours, with no outcome to wait for', function () {
    ($this->byHand)(true);
    $this->asAcademy($this->academy);
    $report = new AssistantReport;
    $now = CarbonImmutable::parse('2026-05-15 06:00:00', 'UTC');

    $day = $report->summary($this->academy, $now, true, false, false);
    expect($day)->toHaveCount(1)
        ->and($day[0])->toContain('1 حصة')->toContain('5:00 م')
        ->and($day[0])->not->toContain('لم تُسجَّل');

    // Asked for outcomes, a timetable hour has none — and it is never "over and not marked".
    expect($report->summary($this->academy, $now, true, false, true)[0])->not->toContain('لم تُسجَّل');
    $late = CarbonImmutable::parse('2026-05-15 20:00:00', 'UTC');
    expect($report->unmarked($this->academy, $late)[0])->toContain('كل الحصص التي انتهت مسجَّلة');
    expect($report->lessonStatuses($this->academy, $late)[0])->toContain('من الجدول');
    $this->clearTenantContext();
});
