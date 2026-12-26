<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/*
|--------------------------------------------------------------------------
| Deleting a teacher for good (DELETE /api/teachers/{id})
|--------------------------------------------------------------------------
| Their own history goes with them. What is also somebody else's (a group's lessons, a student's
| package) refuses the delete in words, where it used to be a server error (Lingo, 2026-12-24).
*/

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-tdel@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ustadha Doaa']);
    $this->other = $this->createTeacher($this->academy, ['full_name' => 'Ustadh Omar']);
    $this->student = $this->createStudent($this->academy, $this->createGuardian($this->academy));

    /** A group led by one teacher, with one held lesson taught by another. */
    $this->group = function (string $leader, ?string $taughtBy = null): string {
        $this->asAcademy($this->academy);
        $id = (string) Str::uuid();
        DB::table('class_groups')->insert([
            'id' => $id, 'academy_id' => $this->academy, 'name' => 'Prep 3 math', 'teacher_id' => $leader,
            'timezone' => 'Africa/Cairo', 'start_date' => '2026-06-01',
        ]);
        if ($taughtBy !== null) {
            DB::table('class_group_lessons')->insert([
                'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'group_id' => $id, 'teacher_id' => $taughtBy,
                'occurrence_local_date' => '2026-06-02', 'scheduled_at_utc' => '2026-06-02 15:00:00+00',
                'duration_minutes' => 60, 'status' => 'HELD',
            ]);
        }

        return $id;
    };

    Sanctum::actingAs($this->owner);
});

it('refuses to delete a teacher whose lessons are a group\'s record, and leaves everything in place', function () {
    ($this->group)($this->other, $this->teacher);
    $own = $this->createSession($this->academy, $this->student, $this->teacher);

    $this->deleteJson("/api/teachers/{$this->teacher}")
        ->assertStatus(422)
        ->assertJson(['code' => 'teacher_has_group_lessons', 'groups' => 0, 'lessons' => 1]);

    $this->asAcademy($this->academy);
    expect(DB::table('teachers')->where('id', $this->teacher)->exists())->toBeTrue()
        ->and(DB::table('sessions')->where('id', $own)->exists())->toBeTrue()
        ->and(DB::table('class_group_lessons')->where('teacher_id', $this->teacher)->count())->toBe(1);

    // The way out it points to works, and the group keeps its lesson.
    $this->postJson("/api/teachers/{$this->teacher}/deactivate")->assertOk();
    expect($this->getJson('/api/teachers')->json('rows.*.id'))->not->toContain($this->teacher);
});

it('says how many running groups still have this teacher at their head', function () {
    ($this->group)($this->teacher);

    $this->deleteJson("/api/teachers/{$this->teacher}")
        ->assertStatus(422)
        ->assertJson(['code' => 'teacher_has_group_lessons', 'groups' => 1, 'lessons' => 0]);
});

it('refuses in words, not with a server error, when some other record still needs the teacher', function () {
    $lesson = $this->createSession($this->academy, $this->student, $this->teacher, ['status' => 'ATTENDED']);
    $this->asAcademy($this->academy);
    // The lesson was taught by them; another teacher is on it now.
    DB::table('sessions')->where('id', $lesson)->update([
        'teacher_id' => $this->other, 'original_teacher_id' => $this->teacher, 'substitute_kind' => 'BACKUP',
    ]);
    $mine = $this->createSession($this->academy, $this->student, $this->teacher, ['scheduled_at_utc' => '2026-06-20 10:00:00+00']);

    $this->deleteJson("/api/teachers/{$this->teacher}")->assertStatus(422)->assertJson(['code' => 'teacher_has_records']);

    $this->asAcademy($this->academy);
    expect(DB::table('teachers')->where('id', $this->teacher)->exists())->toBeTrue()
        ->and(DB::table('sessions')->where('id', $mine)->exists())->toBeTrue();
});

it('deletes a teacher who had asked to cancel a lesson', function () {
    $lesson = $this->createSession($this->academy, $this->student, $this->teacher);
    $this->asAcademy($this->academy);
    DB::table('session_cancellation_requests')->insert([
        'academy_id' => $this->academy, 'session_id' => $lesson, 'teacher_id' => $this->teacher, 'reason' => 'ill', 'status' => 'APPROVED',
    ]);

    $this->deleteJson("/api/teachers/{$this->teacher}")->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('teachers')->where('id', $this->teacher)->exists())->toBeFalse()
        ->and(DB::table('session_cancellation_requests')->count())->toBe(0);
});
