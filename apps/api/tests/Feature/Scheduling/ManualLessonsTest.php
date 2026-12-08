<?php

declare(strict_types=1);

use App\Jobs\RollSessionWindowJob;
use App\Services\SessionGenerator;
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
