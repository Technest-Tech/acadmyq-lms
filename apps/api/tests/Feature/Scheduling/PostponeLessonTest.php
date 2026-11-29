<?php

declare(strict_types=1);

use App\Services\Whatsapp\LessonGroupReminders;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesSchedules;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

// أنا مسلم, support request #4: the student excused themselves hours ahead, the make-up time is
// only agreed later — the lesson must stop now (no reminder) and wait for its time.

beforeEach(function () {
    Carbon::setTestNow('2026-06-11 08:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-pp@test.local']);
    $this->otherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'other-pp@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'PP Teacher']);
    $this->other = $this->createTeacher($this->academy, ['full_name' => 'Other', 'user_id' => $this->otherUser->id]);
    $this->student = $this->createStudent($this->academy, null, ['full_name' => 'Laila']);
    $this->assignTeacher($this->academy, $this->student, $this->teacher);
    // Today 14:00 Cairo (11:00 UTC), three hours from now.
    $this->lesson = $this->createSession($this->academy, $this->student, $this->teacher, [
        'scheduled_at_utc' => '2026-06-11 11:00:00+00', 'duration_minutes' => 45, 'status' => 'SCHEDULED',
    ]);
});

afterEach(fn () => Carbon::setTestNow());

it('stops the lesson now, lists it as waiting, and makes the successor when the time is picked', function () {
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$this->lesson}/postpone", ['reason' => 'اعتذار الطالب'])->assertOk();

    $this->asAcademy($this->academy);
    $row = DB::table('sessions')->where('id', $this->lesson)->first();
    expect($row->status)->toBe('RESCHEDULED')->and($row->awaiting_time_since)->not->toBeNull()->and($row->status_reason)->toBe('اعتذار الطالب');
    expect(DB::table('sessions')->where('original_session_id', $this->lesson)->exists())->toBeFalse();

    Sanctum::actingAs($this->owner);
    $list = $this->getJson('/api/sessions/awaiting-time')->assertOk();
    expect($list->json('total'))->toBe(1)
        ->and($list->json('sessions.0.id'))->toBe($this->lesson)
        ->and($list->json('sessions.0.student_name'))->toBe('Laila');

    // The time is agreed two days later — after the original slot.
    Carbon::setTestNow('2026-06-13 09:00:00');
    $res = $this->postJson("/api/sessions/{$this->lesson}/pick-time", ['local_datetime' => '2026-06-14 18:00'])->assertCreated();
    $successorId = $res->json('sessionId');

    $this->asAcademy($this->academy);
    $successor = DB::table('sessions')->where('id', $successorId)->first();
    expect($successor->status)->toBe('SCHEDULED')
        ->and($successor->original_session_id)->toBe($this->lesson)
        ->and((int) $successor->duration_minutes)->toBe(45)
        ->and(Carbon::parse($successor->scheduled_at_utc)->utc()->toIso8601String())->toBe('2026-06-14T15:00:00+00:00');

    Sanctum::actingAs($this->owner);
    expect($this->getJson('/api/sessions/awaiting-time')->json('total'))->toBe(0);
    // A second pick mints nothing.
    $this->postJson("/api/sessions/{$this->lesson}/pick-time", ['local_datetime' => '2026-06-15 18:00'])->assertStatus(422);
    $this->asAcademy($this->academy);
    expect(DB::table('sessions')->where('original_session_id', $this->lesson)->count())->toBe(1);
});

it('never reminds a lesson waiting for its time', function () {
    $this->asAcademy($this->academy);
    $window = ['2026-06-11 10:00:00+00', '2026-06-11 12:00:00+00'];
    $candidates = fn () => collect((new ReflectionMethod(LessonGroupReminders::class, 'privateLessons'))
        ->invoke(app(LessonGroupReminders::class), $this->academy, $window, true));

    expect($candidates()->pluck('subject')->join(','))->toContain($this->lesson);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$this->lesson}/postpone")->assertOk();

    $this->asAcademy($this->academy);
    expect($candidates()->pluck('subject')->join(','))->not->toContain($this->lesson);
});

it('puts the lesson back where it was, and refuses a lesson already marked', function () {
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$this->lesson}/postpone")->assertOk();
    $this->postJson("/api/sessions/{$this->lesson}/postpone/undo")->assertOk();

    $this->asAcademy($this->academy);
    $row = DB::table('sessions')->where('id', $this->lesson)->first();
    expect($row->status)->toBe('SCHEDULED')->and($row->awaiting_time_since)->toBeNull();

    $marked = $this->createSession($this->academy, $this->student, $this->teacher, ['scheduled_at_utc' => '2026-06-10 11:00:00+00', 'status' => 'ATTENDED']);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$marked}/postpone")->assertStatus(422);
    // An ordinary reschedule is not "waiting": undo refuses it.
    $this->postJson("/api/sessions/{$this->lesson}/reschedule", ['local_datetime' => '2026-06-12 18:00'])->assertCreated();
    $this->postJson("/api/sessions/{$this->lesson}/postpone/undo")->assertStatus(422);
});

it('lets a teacher postpone only their own lesson', function () {
    Sanctum::actingAs($this->otherUser);
    $this->postJson("/api/sessions/{$this->lesson}/postpone")->assertForbidden();
    expect($this->getJson('/api/sessions/awaiting-time')->assertOk()->json('total'))->toBe(0);
});
