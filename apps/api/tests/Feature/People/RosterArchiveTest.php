<?php

declare(strict_types=1);

use App\Services\ModuleBilling;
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
| Archive, bring back, delete for good (`roster_archive`, 2026-12-24 and 12-26)
|--------------------------------------------------------------------------
| Archived comes back any time. Deleted for good is in no list, and what they taught stays: it is the
| families' bills and the salaries already paid. Without the switch every button does what it did.
*/

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-arch@test.local']);
    $this->login = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-arch@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ustadha Doaa', 'user_id' => $this->login->id]);
    $this->student = $this->createStudent($this->academy, $this->createGuardian($this->academy));
    // Taught and marked: the family's account and the salary stand on it.
    $this->lesson = $this->createSession($this->academy, $this->student, $this->teacher, ['status' => 'ATTENDED', 'scheduled_at_utc' => now()->subDays(20)]);

    $this->switchOn = function (): void {
        DB::statement("select set_config('app.current_academy_id', ?, true)", [$this->academy]);
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['roster_archive']);
        $this->clearTenantContext();
        Sanctum::actingAs($this->owner);
    };
    $this->find = function (string $table, string $id): ?object {
        $this->asAcademy($this->academy);

        return DB::table($table)->where('id', $id)->first();
    };
    /** Every id the roster shows, whatever the filter. */
    $this->listed = function (string $path): array {
        $ids = [];
        foreach (['', '?filter[status]=inactive', '?filter[status]=all'] as $query) {
            $ids = [...$ids, ...collect($this->getJson($path.$query)->assertOk()->json('rows'))->pluck('id')->all()];
        }

        return array_values(array_unique($ids));
    };
    Sanctum::actingAs($this->owner);
});

it('archives a teacher and brings them back, sign-in included', function () {
    ($this->switchOn)();

    $this->postJson("/api/teachers/{$this->teacher}/deactivate")->assertOk();
    expect(($this->find)('teachers', $this->teacher)->deleted_at)->not->toBeNull()
        ->and((bool) ($this->find)('users', (string) $this->login->id)->is_active)->toBeFalse()
        ->and(collect($this->getJson('/api/teachers')->json('rows'))->pluck('id'))->not->toContain($this->teacher);

    $this->postJson("/api/teachers/{$this->teacher}/reactivate")->assertOk();
    $row = ($this->find)('teachers', $this->teacher);
    expect($row->deleted_at)->toBeNull()->and((bool) $row->is_active)->toBeTrue()
        ->and((bool) ($this->find)('users', (string) $this->login->id)->is_active)->toBeTrue()
        ->and(collect($this->getJson('/api/teachers')->json('rows'))->pluck('id'))->toContain($this->teacher);

    // Already back: there is nothing in the archive to bring.
    $this->postJson("/api/teachers/{$this->teacher}/reactivate")->assertNotFound();
});

it('deletes an archived teacher for good and keeps what they taught', function () {
    ($this->switchOn)();
    $this->postJson("/api/teachers/{$this->teacher}/deactivate")->assertOk();
    expect(($this->listed)('/api/teachers'))->toContain($this->teacher);

    $this->deleteJson("/api/teachers/{$this->teacher}")->assertOk()->assertJson(['kept' => true]);

    expect(($this->listed)('/api/teachers'))->not->toContain($this->teacher)
        ->and(($this->find)('teachers', $this->teacher)->removed_at)->not->toBeNull()
        ->and(($this->find)('sessions', $this->lesson)->status)->toBe('ATTENDED')
        ->and((bool) ($this->find)('users', (string) $this->login->id)->is_active)->toBeFalse();
    $this->postJson("/api/teachers/{$this->teacher}/reactivate")->assertNotFound();
    $this->deleteJson("/api/teachers/{$this->teacher}")->assertNotFound();
});

it('deletes a working teacher for good straight away, group lessons and all', function () {
    ($this->switchOn)();
    $this->asAcademy($this->academy);
    $group = (string) Str::uuid();
    DB::table('class_groups')->insert(['id' => $group, 'academy_id' => $this->academy, 'name' => 'Old group', 'teacher_id' => $this->teacher,
        'timezone' => 'Africa/Cairo', 'start_date' => '2026-06-01', 'status' => 'ARCHIVED']);
    DB::table('class_group_lessons')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'group_id' => $group,
        'teacher_id' => $this->teacher, 'occurrence_local_date' => '2026-06-02', 'scheduled_at_utc' => '2026-06-02 15:00:00+00',
        'duration_minutes' => 60, 'status' => 'HELD']);

    $this->deleteJson("/api/teachers/{$this->teacher}")->assertOk()->assertJson(['kept' => true]);

    $this->asAcademy($this->academy);
    expect(DB::table('class_group_lessons')->where('teacher_id', $this->teacher)->count())->toBe(1)
        ->and(($this->listed)('/api/teachers'))->not->toContain($this->teacher);
});

it('deletes one added by mistake entirely', function () {
    ($this->switchOn)();
    $mistake = $this->createTeacher($this->academy, ['full_name' => 'Typed twice']);

    $this->deleteJson("/api/teachers/{$mistake}")->assertOk()->assertJsonMissing(['kept' => true]);
    expect(($this->find)('teachers', $mistake))->toBeNull();
});

it('will not archive or delete a teacher who still has a group or lessons to come, and says what is left', function () {
    ($this->switchOn)();
    $this->createSession($this->academy, $this->student, $this->teacher, ['status' => 'SCHEDULED', 'scheduled_at_utc' => now()->addDays(3)]);
    $this->asAcademy($this->academy);
    DB::table('class_groups')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'name' => 'Running', 'teacher_id' => $this->teacher,
        'timezone' => 'Africa/Cairo', 'start_date' => '2026-06-01']);

    foreach ([fn () => $this->postJson("/api/teachers/{$this->teacher}/deactivate"), fn () => $this->deleteJson("/api/teachers/{$this->teacher}")] as $call) {
        $call()->assertStatus(422)->assertJson(['code' => 'teacher_still_teaching', 'groups' => 1, 'students' => 0, 'upcoming' => 1]);
    }
    expect(($this->find)('teachers', $this->teacher)->deleted_at)->toBeNull();
});

it('keeps the plan\'s teacher limit when one comes back', function () {
    ($this->switchOn)();
    $this->postJson("/api/teachers/{$this->teacher}/deactivate")->assertOk();
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->putJson("/api/admin/clients/{$this->academy}/modules/MANAGEMENT/features",
        ['disabled' => [], 'enabled' => ['roster_archive'], 'limits' => ['maxTeachers' => 1]])->assertOk();
    $this->clearTenantContext();
    $this->createTeacher($this->academy, ['full_name' => 'The only seat']);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/teachers/{$this->teacher}/reactivate")->assertStatus(422)->assertJsonValidationErrors('teachers');
    expect(($this->find)('teachers', $this->teacher)->deleted_at)->not->toBeNull();
});

it('deletes an employee for good, archived or not, and never the one signed in', function () {
    ($this->switchOn)();
    $id = $this->postJson('/api/staff', ['full_name' => 'Sara', 'department' => 'HR'])->assertCreated()->json('staffId');
    $this->postJson("/api/staff/{$id}/deactivate")->assertOk();
    $this->postJson("/api/staff/{$id}/reactivate")->assertOk();
    $this->deleteJson("/api/staff/{$id}")->assertOk();

    expect(($this->listed)('/api/staff'))->not->toContain($id)
        ->and(($this->find)('staff', $id)->removed_at)->not->toBeNull();
    $this->postJson("/api/staff/{$id}/reactivate")->assertNotFound();
    $this->deleteJson("/api/staff/{$id}")->assertNotFound();

    $me = $this->postJson('/api/staff', ['full_name' => 'Me', 'department' => 'HR'])->assertCreated()->json('staffId');
    $this->asAcademy($this->academy);
    DB::table('staff')->where('id', $me)->update(['user_id' => $this->owner->id]);
    $this->deleteJson("/api/staff/{$me}")->assertStatus(422);
    expect(($this->find)('staff', $me)->removed_at)->toBeNull();
});

it('leaves the Super Admin a way back for one deleted for good', function () {
    ($this->switchOn)();
    $this->deleteJson("/api/teachers/{$this->teacher}")->assertOk();
    $this->clearTenantContext();
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));

    $row = collect($this->getJson("/api/admin/clients/{$this->academy}/deleted")->assertOk()->json('items'))->firstWhere('id', $this->teacher);
    expect($row['kind'])->toBe('teacher')->and($row['deleted_by'])->not->toBeNull();
    $this->postJson("/api/admin/clients/{$this->academy}/deleted/teacher/{$this->teacher}/restore", ['apply' => true])->assertOk();

    $back = ($this->find)('teachers', $this->teacher);
    expect($back->removed_at)->toBeNull()->and($back->deleted_at)->toBeNull()
        ->and(($this->find)('users', (string) $this->login->id)->email)->toBe('teacher-arch@test.local');
});

it('frees the email of one deleted for good, so they can be added again', function () {
    ($this->switchOn)();
    $again = ['full_name' => 'Ustadha Doaa', 'create_login' => true, 'email' => 'teacher-arch@test.local', 'password' => 'secret-pass-1',
        'session_rate_minor' => 5000, 'currency' => 'EGP'];
    $this->postJson("/api/teachers/{$this->teacher}/deactivate")->assertOk();
    // Archived, the email is still theirs: they come back with it.
    expect(($this->find)('users', (string) $this->login->id)->email)->toBe('teacher-arch@test.local');

    Sanctum::actingAs($this->owner);
    $this->deleteJson("/api/teachers/{$this->teacher}")->assertOk();
    $new = $this->postJson('/api/teachers', $again)->assertCreated()->json('teacherId');
    expect($new)->not->toBe($this->teacher);

    // Brought back by the Super Admin afterwards: the email is the new one's now.
    $this->clearTenantContext();
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->postJson("/api/admin/clients/{$this->academy}/deleted/teacher/{$this->teacher}/restore", ['apply' => true])->assertOk();
    expect(($this->find)('teachers', $this->teacher)->deleted_at)->toBeNull()
        ->and(($this->find)('users', (string) $this->login->id)->email)->not->toBe('teacher-arch@test.local');
});

it('changes nothing for an academy without the switch', function () {
    // Disabling still ignores a running group, as it does today.
    $this->asAcademy($this->academy);
    DB::table('class_groups')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'name' => 'Running', 'teacher_id' => $this->teacher,
        'timezone' => 'Africa/Cairo', 'start_date' => '2026-06-01']);
    $this->deleteJson("/api/teachers/{$this->teacher}")->assertStatus(422)->assertJson(['code' => 'teacher_has_group_lessons']);
    $this->postJson("/api/teachers/{$this->teacher}/deactivate")->assertOk();
    $this->postJson("/api/teachers/{$this->teacher}/reactivate")->assertForbidden();

    // Deleting is the delete it always was: the row and its lessons go.
    $other = $this->createTeacher($this->academy, ['full_name' => 'Ustadh Omar']);
    $taught = $this->createSession($this->academy, $this->student, $other, ['status' => 'ATTENDED', 'scheduled_at_utc' => now()->subDays(9)]);
    $this->deleteJson("/api/teachers/{$other}")->assertOk()->assertJsonMissing(['kept' => true]);
    expect(($this->find)('teachers', $other))->toBeNull()->and(($this->find)('sessions', $taught))->toBeNull();

    $staff = $this->postJson('/api/staff', ['full_name' => 'Sara', 'department' => 'HR'])->assertCreated()->json('staffId');
    $this->deleteJson("/api/staff/{$staff}")->assertForbidden();
    expect(($this->find)('staff', $staff)->removed_at)->toBeNull();
});
