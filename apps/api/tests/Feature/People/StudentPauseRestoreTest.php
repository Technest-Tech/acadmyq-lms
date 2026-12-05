<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/*
 * Support #5 (أنا مسلم): stopping a student is a pause, not a goodbye. Bringing them back puts the
 * subscription, the teacher and the timetable back as they were, with lessons from that day on —
 * and a stop can carry the day the student returns by themselves.
 */
beforeEach(function () {
    // A Wednesday.
    Carbon::setTestNow('2026-06-17 09:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-pause@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Pause Teacher']);

    Sanctum::actingAs($this->owner);
    $guardianId = $this->postJson('/api/guardians', ['full_name' => 'Fam', 'whatsapp_phone' => '+201000000411'])->json('guardianId');
    $this->student = $this->postJson('/api/students', [
        'full_name' => 'Paused',
        'guardian_id' => $guardianId,
        'teacher_id' => $this->teacher,
        'subscription' => [
            'plan_label' => '4/month', 'sessions_per_month' => 4,
            'price_minor' => 10000, 'currency' => 'EGP', 'price_basis' => 'PER_SESSION',
            'start_date' => '2026-06-01',
        ],
    ])->assertCreated()->json('studentId');
    // Every Monday 17:00.
    $this->putJson("/api/students/{$this->student}/schedule", [
        'slots' => [['weekday' => 1, 'start_time_local' => '17:00', 'duration_minutes' => 30]],
    ])->assertCreated();
});

afterEach(fn () => Carbon::setTestNow());

function pausedLessonDates(string $studentId): array
{
    test()->asAcademy(test()->academy);

    return DB::table('sessions')->where('student_id', $studentId)->where('status', 'SCHEDULED')
        ->orderBy('occurrence_local_date')->pluck('occurrence_local_date')
        ->map(fn ($d) => Carbon::parse($d)->format('Y-m-d'))->all();
}

it('puts the subscription, the teacher and the timetable back when the student is reactivated', function () {
    expect(pausedLessonDates($this->student))->toContain('2026-06-22')->toContain('2026-07-06');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/students/{$this->student}/deactivate")->assertOk();
    expect(pausedLessonDates($this->student))->toBe([]);

    // Two weeks away.
    Carbon::setTestNow('2026-07-01 09:00:00');
    Sanctum::actingAs($this->owner);
    $restored = $this->postJson("/api/students/{$this->student}/reactivate")->assertOk()->json('restored');
    expect($restored)->toMatchArray(['subscriptions' => 1, 'assignments' => 1, 'schedules' => 1]);

    $this->asAcademy($this->academy);
    expect(DB::table('subscriptions')->where('student_id', $this->student)->where('status', 'ACTIVE')->count())->toBe(1);
    expect(DB::table('student_teacher_assignments')->where('student_id', $this->student)->whereNull('ended_at')->value('teacher_id'))->toBe($this->teacher);
    expect(DB::table('schedules')->where('student_id', $this->student)->where('is_active', true)->whereNull('deleted_at')->count())->toBe(1);

    // Lessons from the day they came back — never the weeks they were away.
    $dates = pausedLessonDates($this->student);
    expect($dates)->toContain('2026-07-06')->not->toContain('2026-06-22')->not->toContain('2026-06-29');
});

it('leaves a subscription that ended long before the stop ended', function () {
    $this->asAcademy($this->academy);
    $old = (string) Illuminate\Support\Str::uuid();
    $live = DB::table('subscriptions')->where('student_id', $this->student)->where('status', 'ACTIVE')->first();
    DB::table('subscriptions')->insert(['id' => $old, 'status' => 'ENDED', 'updated_at' => '2026-05-01 10:00:00+00', 'created_at' => '2026-04-01 10:00:00+00'] + array_diff_key((array) $live, ['id' => 1, 'status' => 1, 'updated_at' => 1, 'created_at' => 1]));

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/students/{$this->student}/deactivate")->assertOk();
    $this->postJson("/api/students/{$this->student}/reactivate")->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('subscriptions')->where('id', $old)->value('status'))->toBe('ENDED');
    expect(DB::table('subscriptions')->where('id', $live->id)->value('status'))->toBe('ACTIVE');
});

it('brings a student stopped until a date back on that date, by the academy\'s day', function () {
    Sanctum::actingAs($this->owner);
    // Today or earlier is not a return date.
    $this->postJson("/api/students/{$this->student}/deactivate", ['resume_on' => '2026-06-17'])->assertStatus(422);
    $this->postJson("/api/students/{$this->student}/deactivate", ['resume_on' => '2026-07-01'])->assertOk();

    $this->clearTenantContext();
    Carbon::setTestNow('2026-06-30 12:00:00');
    $this->artisan('students:resume-paused')->assertSuccessful();
    $this->asAcademy($this->academy);
    expect(DB::table('students')->where('id', $this->student)->value('deleted_at'))->not->toBeNull();

    $this->clearTenantContext();
    Carbon::setTestNow('2026-07-01 06:00:00');
    $this->artisan('students:resume-paused')->assertSuccessful();
    $this->asAcademy($this->academy);
    $student = DB::table('students')->where('id', $this->student)->first();
    expect($student->deleted_at)->toBeNull();
    expect($student->resume_on)->toBeNull();
    expect($student->status)->toBe('REGULAR');
    expect(DB::table('subscriptions')->where('student_id', $this->student)->where('status', 'ACTIVE')->count())->toBe(1);
    expect(pausedLessonDates($this->student))->toContain('2026-07-06');
});
