<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesSchedules;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

/**
 * Settings → "سياسة الحصص" (2026-12-14): an academy may write down what an absence or a cancellation
 * costs the student and pays the teacher. Off by default — then lessons are recorded exactly as
 * before. The teacher here is paid 60 an hour and the lesson is an hour: a half is 30.
 */
uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

beforeEach(function () {
    Carbon::setTestNow('2026-05-15 12:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP',
        'timezone' => 'Africa/Cairo',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-policy@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-policy@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['user_id' => $this->teacherUser->getKey(), 'currency' => 'EGP', 'session_rate_minor' => 6000]);
    $this->student = $this->createStudent($this->academy);
    $this->assignTeacher($this->academy, $this->student, $this->teacher);
    $this->clearTenantContext();

    $this->lesson = function (int $hoursAgo = 2): string {
        $this->clearTenantContext();
        $id = $this->createSession($this->academy, $this->student, $this->teacher, [
            'scheduled_at_utc' => now()->subHours($hoursAgo)->format('Y-m-d H:i:sP'),
            'duration_minutes' => 60,
            'status' => 'SCHEDULED',
        ]);
        $this->clearTenantContext();

        return $id;
    };
    $this->sessionId = ($this->lesson)();

    /** Save the policy as the owner: every row left out keeps the card's starting answer. */
    $this->policy = function (array $rules = [], bool $enabled = true): void {
        Sanctum::actingAs($this->owner);
        $this->putJson('/api/academy/lesson-policy', ['enabled' => $enabled, 'rules' => $rules])
            ->assertOk()
            ->assertJsonPath('enabled', $enabled);
    };
    $this->row = function (?string $id = null): object {
        $this->asAcademy($this->academy);
        $row = DB::table('sessions')->where('id', $id ?? $this->sessionId)->first();
        $this->clearTenantContext();

        return $row;
    };
    $this->teacherPay = function (?string $id = null): ?int {
        $this->asAcademy($this->academy);
        $amount = DB::table('payout_line_items')->where('session_id', $id ?? $this->sessionId)->value('amount_minor');
        $this->clearTenantContext();

        return $amount === null ? null : (int) $amount;
    };
});

afterEach(fn () => Carbon::setTestNow());

it('is off by default: no absence outcome, and a cancellation charges and pays nobody, as before', function () {
    Sanctum::actingAs($this->owner);

    $this->getJson('/api/academy/lesson-policy')->assertOk()
        ->assertJsonPath('enabled', false)
        ->assertJsonPath('rules.ABSENT_UNEXCUSED', ['student' => true, 'teacher' => 0])
        ->assertJsonPath('rules.CANCELLED_BY_STUDENT', ['student' => false, 'teacher' => 0]);
    $this->getJson('/api/auth/me')->assertOk()->assertJsonPath('academy.lessonPolicy', null);

    $this->postJson("/api/sessions/{$this->sessionId}/attendance", ['status' => 'ABSENT_UNEXCUSED'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('status');
    expect(($this->row)()->status)->toBe('SCHEDULED');

    $this->postJson("/api/sessions/{$this->sessionId}/attendance", ['status' => 'CANCELLED_BY_STUDENT'])->assertOk();
    $row = ($this->row)();
    expect($row->status)->toBe('CANCELLED_BY_STUDENT')
        ->and((bool) $row->billed)->toBeFalse()
        ->and((bool) $row->paid_to_teacher)->toBeFalse();
});

it('lets a teacher record an absence, and the policy — not the teacher — decides the money', function () {
    ($this->policy)(['ABSENT_UNEXCUSED' => ['student' => true, 'teacher' => 50]]);

    Sanctum::actingAs($this->teacherUser);
    $this->getJson('/api/auth/me')->assertOk()
        ->assertJsonPath('academy.lessonPolicy.ABSENT_UNEXCUSED', ['student' => true, 'teacher' => 50]);

    // The teacher's own answers are not theirs to give: the policy stands.
    $this->postJson("/api/sessions/{$this->sessionId}/attendance", [
        'status' => 'ABSENT_UNEXCUSED', 'charge_student' => false, 'pay_teacher' => true, 'teacher_pay_percent' => 100,
    ])->assertOk();

    $row = ($this->row)();
    expect($row->status)->toBe('ABSENT_UNEXCUSED')
        ->and((bool) $row->bill_override)->toBeTrue()
        ->and((bool) $row->billed)->toBeTrue()
        ->and((bool) $row->teacher_override)->toBeTrue()
        ->and((int) $row->teacher_pay_share_bp)->toBe(5000)
        ->and(($this->teacherPay)())->toBe(3000);

    $this->asAcademy($this->academy);
    expect((string) DB::table('invoice_line_items')->where('session_id', $this->sessionId)->value('description'))->toStartWith('Missed lesson');
});

it('records an excused absence that costs nothing when the policy says so', function () {
    ($this->policy)(['ABSENT_EXCUSED' => ['student' => false, 'teacher' => 0]]);

    Sanctum::actingAs($this->teacherUser);
    $this->postJson("/api/sessions/{$this->sessionId}/attendance", ['status' => 'ABSENT_EXCUSED', 'reason' => 'مرض'])->assertOk();

    $row = ($this->row)();
    expect($row->status)->toBe('ABSENT_EXCUSED')
        ->and($row->bill_override)->toBeFalse()
        ->and((bool) $row->billed)->toBeFalse()
        ->and((bool) $row->paid_to_teacher)->toBeFalse()
        ->and(($this->teacherPay)())->toBeNull();
});

it('answers a cancellation the office left open, and steps aside for one it answered', function () {
    ($this->policy)(['CANCELLED_BY_STUDENT' => ['student' => true, 'teacher' => 25]]);
    Sanctum::actingAs($this->owner);

    // Nothing said: the policy's answer.
    $this->postJson("/api/sessions/{$this->sessionId}/attendance", ['status' => 'CANCELLED_BY_STUDENT'])->assertOk();
    $row = ($this->row)();
    expect((bool) $row->billed)->toBeTrue()
        ->and((int) $row->teacher_pay_share_bp)->toBe(2500)
        ->and(($this->teacherPay)())->toBe(1500);

    // The office answers for this one lesson: its answer.
    $second = ($this->lesson)(5);
    $this->postJson("/api/sessions/{$second}/attendance", [
        'status' => 'CANCELLED_BY_STUDENT', 'charge_student' => false, 'pay_teacher' => true, 'teacher_pay_percent' => 100,
    ])->assertOk();
    $row = ($this->row)($second);
    expect((bool) $row->billed)->toBeFalse()
        ->and($row->teacher_pay_share_bp)->toBeNull()
        ->and(($this->teacherPay)($second))->toBe(6000);

    // The calendar's cancel sends no money answers at all.
    $third = ($this->lesson)(8);
    $this->postJson("/api/sessions/{$third}/cancel", ['cancelled_by' => 'student'])->assertOk();
    $row = ($this->row)($third);
    expect((bool) $row->billed)->toBeTrue()->and(($this->teacherPay)($third))->toBe(1500);
});

it('keeps a teacher\'s cancellation behind the owner\'s approval, which then follows the policy', function () {
    ($this->policy)(['CANCELLED_BY_TEACHER' => ['student' => false, 'teacher' => 0], 'CANCELLED_BY_STUDENT' => ['student' => true, 'teacher' => 50]]);

    Sanctum::actingAs($this->teacherUser);
    $this->postJson("/api/sessions/{$this->sessionId}/attendance", ['status' => 'CANCELLED_BY_STUDENT'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('status');
    $this->postJson("/api/sessions/{$this->sessionId}/cancellation-request", ['cancelled_by' => 'student', 'reason' => 'سفر'])->assertStatus(201);
    $this->asAcademy($this->academy);
    $requestId = DB::table('session_cancellation_requests')->where('session_id', $this->sessionId)->value('id');
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/cancellation-requests/{$requestId}/approve", [])->assertOk();

    $row = ($this->row)();
    expect($row->status)->toBe('CANCELLED_BY_STUDENT')
        ->and((bool) $row->billed)->toBeTrue()
        ->and(($this->teacherPay)())->toBe(3000);
});

it('never reaches back: a lesson already recorded keeps its answer when the policy changes or goes off', function () {
    ($this->policy)(['ABSENT_UNEXCUSED' => ['student' => true, 'teacher' => 100]]);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$this->sessionId}/attendance", ['status' => 'ABSENT_UNEXCUSED'])->assertOk();

    ($this->policy)(['ABSENT_UNEXCUSED' => ['student' => false, 'teacher' => 0]]);
    $row = ($this->row)();
    expect((bool) $row->billed)->toBeTrue()->and(($this->teacherPay)())->toBe(6000);

    // Switched off: what was typed is kept, the old lesson stands, and absence is no longer offered.
    ($this->policy)([], false);
    $this->getJson('/api/academy/lesson-policy')->assertOk()
        ->assertJsonPath('enabled', false)
        ->assertJsonPath('rules.ABSENT_UNEXCUSED', ['student' => false, 'teacher' => 0]);
    $this->getJson('/api/auth/me')->assertOk()->assertJsonPath('academy.lessonPolicy', null);
    expect((bool) ($this->row)()->billed)->toBeTrue();

    $second = ($this->lesson)(5);
    $this->postJson("/api/sessions/{$second}/attendance", ['status' => 'ABSENT_UNEXCUSED'])->assertUnprocessable();
    $this->postJson("/api/sessions/{$second}/attendance", ['status' => 'CANCELLED_BY_STUDENT'])->assertOk();
    expect((bool) ($this->row)($second)->billed)->toBeFalse();
});

it('is the owner\'s to set, takes only the shares the system knows, and is not for a centre', function () {
    Sanctum::actingAs($this->teacherUser);
    $this->getJson('/api/academy/lesson-policy')->assertForbidden();
    $this->putJson('/api/academy/lesson-policy', ['enabled' => true])->assertForbidden();

    Sanctum::actingAs($this->owner);
    $this->putJson('/api/academy/lesson-policy', ['enabled' => true, 'rules' => ['ABSENT_EXCUSED' => ['teacher' => 33]]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('rules.ABSENT_EXCUSED.teacher');

    $this->putJson('/api/academy/lesson-policy', ['enabled' => true, 'rules' => ['ABSENT_EXCUSED' => ['teacher' => 25]]])->assertOk()
        ->assertJsonPath('rules.ABSENT_EXCUSED', ['student' => false, 'teacher' => 25]);
    $this->asAcademy($this->academy);
    expect(DB::table('audit_log')->where('action', 'academy.lesson_policy_updated')->count())->toBe(1);

    DB::table('module_subscriptions')->where('academy_id', $this->academy)->where('module', 'MANAGEMENT')
        ->update(['overrides' => json_encode(['enabled' => ['centre']])]);
    $this->clearTenantContext();
    $this->putJson('/api/academy/lesson-policy', ['enabled' => false])->assertOk();
    $this->putJson('/api/academy/lesson-policy', ['enabled' => true])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('enabled');
});
