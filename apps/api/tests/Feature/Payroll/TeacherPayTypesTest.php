<?php

declare(strict_types=1);

use App\Jobs\OpenFixedSalaryPayoutsJob;
use App\Services\ModuleBilling;
use App\Services\Payroll;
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
| Teacher pay types — HOURLY, PER_STUDENT, FIXED
|--------------------------------------------------------------------------
|
| A teacher is paid one of three ways, and the month's statement is worked out from it:
|   • PER_STUDENT — every lesson at its own student's hourly rate, the teacher's rate as fallback;
|   • FIXED       — a monthly salary on the statement (`base_minor`), lessons at 0;
|   • HOURLY      — the one rate for everybody, as before.
| Pay is still snapshotted when a lesson is marked; re-pricing an open month is explicit.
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

    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-paytypes@test.local']);

    $this->guardian = $this->createGuardian($this->academy, ['currency' => 'EGP']);
    $this->yusuf = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Yusuf']);
    $this->maryam = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Maryam']);

    $this->asAcademy($this->academy);
    foreach ([$this->yusuf, $this->maryam] as $student) {
        DB::table('subscriptions')->insert([
            'id' => (string) Str::uuid(),
            'academy_id' => $this->academy,
            'student_id' => $student,
            'plan_label' => '1:1 EGP',
            'price_minor' => 10000,
            'currency' => 'EGP',
            'price_basis' => 'PER_SESSION',
            'sessions_per_month' => null,
            'status' => 'ACTIVE',
            'start_date' => '2026-01-01',
        ]);
    }

    /** An ATTENDED lesson, driven through the real attendance path. */
    $this->lesson = function (string $teacher, string $student, string $at = '2026-06-15 10:00:00+00', int $minutes = 60): string {
        $id = $this->createSession($this->academy, $student, $teacher, [
            'scheduled_at_utc' => $at,
            'duration_minutes' => $minutes,
            'status' => 'SCHEDULED',
        ]);
        Sanctum::actingAs($this->owner);
        $this->postJson("/api/sessions/{$id}/attendance", ['status' => 'ATTENDED'])->assertOk();

        return $id;
    };

    $this->payoutOf = function (string $teacher, int $month = 6): ?object {
        $this->asAcademy($this->academy);

        return DB::table('payouts')
            ->where('teacher_id', $teacher)
            ->where('period_year', 2026)
            ->where('period_month', $month)
            ->first();
    };

    $this->lineFor = function (string $session): int {
        $this->asAcademy($this->academy);

        return (int) DB::table('payout_line_items')->where('session_id', $session)->value('amount_minor');
    };
});

afterEach(fn () => Carbon::setTestNow());

it('pays each lesson at its own student\'s rate, and the default for anyone without one', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'pay_type' => 'PER_STUDENT']);
    DB::table('teacher_student_rates')->insert([
        'academy_id' => $this->academy,
        'teacher_id' => $teacher,
        'student_id' => $this->yusuf,
        'rate_minor' => 8000,
    ]);

    $withYusuf = ($this->lesson)($teacher, $this->yusuf, '2026-06-10 10:00:00+00', 60);
    $withMaryam = ($this->lesson)($teacher, $this->maryam, '2026-06-11 10:00:00+00', 30);

    expect(($this->lineFor)($withYusuf))->toBe(8000)        // Yusuf's own rate, one hour
        ->and(($this->lineFor)($withMaryam))->toBe(2500);    // the default, pro-rated to 30 min

    expect((int) ($this->payoutOf)($teacher)->total_minor)->toBe(10500);
});

it('ignores per-student rates left on file once the teacher is back on one hourly rate', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'pay_type' => 'HOURLY']);
    DB::table('teacher_student_rates')->insert([
        'academy_id' => $this->academy,
        'teacher_id' => $teacher,
        'student_id' => $this->yusuf,
        'rate_minor' => 8000,
    ]);

    $session = ($this->lesson)($teacher, $this->yusuf);

    expect(($this->lineFor)($session))->toBe(5000);
});

it('puts a fixed salary on the statement and pays its lessons nothing extra', function () {
    $teacher = $this->createTeacher($this->academy, [
        'session_rate_minor' => 5000,
        'pay_type' => 'FIXED',
        'fixed_salary_minor' => 600000,
    ]);

    $session = ($this->lesson)($teacher, $this->yusuf);

    expect(($this->lineFor)($session))->toBe(0);
    $payout = ($this->payoutOf)($teacher);
    expect((int) $payout->base_minor)->toBe(600000)
        ->and((int) $payout->total_minor)->toBe(600000);

    // Finalize's integrity sum now includes the salary: base + lines + rewards − deductions.
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/payouts/finalize', ['year' => 2026, 'month' => 6])
        ->assertOk()
        ->assertJsonPath('finalized', 1);

    $this->getJson("/api/payouts/{$payout->id}")
        ->assertOk()
        ->assertJsonPath('payout.base_minor', 600000)
        ->assertJsonPath('payout.sessions_minor', 0)
        ->assertJsonPath('payout.total_minor', 600000)
        ->assertJsonPath('payout.pay_type', 'FIXED');
});

it('opens this month\'s statement the moment a salaried teacher is created', function () {
    Sanctum::actingAs($this->owner);

    $id = $this->postJson('/api/teachers', [
        'full_name' => 'Ustadha Huda',
        'pay_type' => 'FIXED',
        'fixed_salary_minor' => 450000,
        'currency' => 'EGP',
    ])->assertCreated()->json('teacherId');

    $payout = ($this->payoutOf)($id);
    expect($payout)->not->toBeNull()
        ->and((int) $payout->base_minor)->toBe(450000)
        ->and((int) $payout->total_minor)->toBe(450000);

    $this->asAcademy($this->academy);
    expect((int) DB::table('teachers')->where('id', $id)->value('session_rate_minor'))->toBe(0);
});

it('requires the salary for a fixed teacher and the rate for everyone else', function () {
    Sanctum::actingAs($this->owner);

    $this->postJson('/api/teachers', ['full_name' => 'A', 'pay_type' => 'FIXED'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('fixed_salary_minor');

    $this->postJson('/api/teachers', ['full_name' => 'B', 'pay_type' => 'PER_STUDENT'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('session_rate_minor');

    $this->postJson('/api/teachers', ['full_name' => 'C', 'session_rate_minor' => 100, 'pay_type' => 'MONTHLY'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('pay_type');
});

it('saves per-student rates on create and returns them on read', function () {
    Sanctum::actingAs($this->owner);

    $id = $this->postJson('/api/teachers', [
        'full_name' => 'Ustadh Kareem',
        'pay_type' => 'PER_STUDENT',
        'session_rate_minor' => 5000,
        'student_rates' => [['student_id' => $this->yusuf, 'rate_minor' => 9000]],
    ])->assertCreated()->json('teacherId');

    $this->getJson("/api/teachers/{$id}")
        ->assertOk()
        ->assertJsonPath('teacher.pay_type', 'PER_STUDENT')
        ->assertJsonPath('student_rates.0.student_id', $this->yusuf)
        ->assertJsonPath('student_rates.0.rate_minor', 9000)
        // Not assigned to this teacher (yet) — the rate still stands for any lesson they teach.
        ->assertJsonPath('student_rates.0.is_current', false);
});

it('replaces the whole set of per-student rates on update, and refuses an unknown student', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'pay_type' => 'PER_STUDENT']);
    Sanctum::actingAs($this->owner);

    $this->patchJson("/api/teachers/{$teacher}", [
        'student_rates' => [
            ['student_id' => $this->yusuf, 'rate_minor' => 9000],
            ['student_id' => $this->maryam, 'rate_minor' => 7000],
        ],
    ])->assertOk()->assertJsonPath('changed', ['student_rates']);

    // Maryam left out → back on the default.
    $this->patchJson("/api/teachers/{$teacher}", [
        'student_rates' => [['student_id' => $this->yusuf, 'rate_minor' => 9500]],
    ])->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('teacher_student_rates')->where('teacher_id', $teacher)->pluck('rate_minor', 'student_id')->map(fn ($v) => (int) $v)->all())
        ->toBe([$this->yusuf => 9500]);

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", [
        'student_rates' => [['student_id' => (string) Str::uuid(), 'rate_minor' => 1]],
    ])->assertUnprocessable()->assertJsonValidationErrors('student_rates');
});

it('moves this month\'s statement by the difference when a teacher goes onto, within, or off a salary', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000]);
    ($this->lesson)($teacher, $this->yusuf);   // 5000 of lessons already on June's statement

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", ['pay_type' => 'FIXED', 'fixed_salary_minor' => 300000])->assertOk();
    $p = ($this->payoutOf)($teacher);
    expect((int) $p->base_minor)->toBe(300000)->and((int) $p->total_minor)->toBe(305000);

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", ['fixed_salary_minor' => 350000])->assertOk();
    $p = ($this->payoutOf)($teacher);
    expect((int) $p->base_minor)->toBe(350000)->and((int) $p->total_minor)->toBe(355000);

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", ['pay_type' => 'HOURLY'])->assertOk();
    $p = ($this->payoutOf)($teacher);
    expect((int) $p->base_minor)->toBe(0)->and((int) $p->total_minor)->toBe(5000);
});

it('re-prices an open month at the teacher\'s current rates only when asked', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000]);
    $session = ($this->lesson)($teacher, $this->yusuf);
    $payoutId = (string) ($this->payoutOf)($teacher)->id;

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", [
        'pay_type' => 'PER_STUDENT',
        'student_rates' => [['student_id' => $this->yusuf, 'rate_minor' => 8000]],
    ])->assertOk();

    // Editing pay never rewrites a lesson already paid (AC-4.5)…
    expect(($this->lineFor)($session))->toBe(5000);

    // …until the owner applies it to the month.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$payoutId}/reprice")
        ->assertOk()
        ->assertJsonPath('delta_minor', 3000);

    expect(($this->lineFor)($session))->toBe(8000)
        ->and((int) ($this->payoutOf)($teacher)->total_minor)->toBe(8000);

    // Idempotent: nothing left to move.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$payoutId}/reprice")->assertOk()->assertJsonPath('delta_minor', 0);

    // And the statement still passes finalize's integrity check afterwards.
    $this->postJson('/api/payouts/finalize', ['year' => 2026, 'month' => 6])->assertOk();

    // A sealed statement can be recalculated too, and it stays sealed.
    $this->postJson("/api/payouts/{$payoutId}/reprice")->assertOk()->assertJsonPath('delta_minor', 0);
    expect(($this->payoutOf)($teacher)->finalized_at)->not->toBeNull();
});

// ── الإحسان, December 2026: rates typed on the 12th, and a month of lessons left at zero ──
it('prices the lessons already on an open statement when a teacher gets their first price', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 0]);
    $hour = ($this->lesson)($teacher, $this->yusuf, '2026-06-10 10:00:00+00', 60);
    $half = ($this->lesson)($teacher, $this->maryam, '2026-06-11 10:00:00+00', 30);
    expect((int) ($this->payoutOf)($teacher)->total_minor)->toBe(0);

    $this->patchJson("/api/teachers/{$teacher}", ['session_rate_minor' => 8000])->assertOk();

    expect(($this->lineFor)($hour))->toBe(8000)
        ->and(($this->lineFor)($half))->toBe(4000)
        ->and((int) ($this->payoutOf)($teacher)->total_minor)->toBe(12000)
        ->and(DB::table('audit_log')->where('action', 'payout.repriced')->count())->toBe(1);

    // From here on it is a changed price, and that reaches nothing already priced.
    $this->patchJson("/api/teachers/{$teacher}", ['session_rate_minor' => 9000])->assertOk();
    expect((int) ($this->payoutOf)($teacher)->total_minor)->toBe(12000);
});

it('reaches a sealed statement with a first price only when asked', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 0]);
    ($this->lesson)($teacher, $this->yusuf, '2026-05-10 10:00:00+00', 60);
    $this->asAcademy($this->academy);
    DB::table('payouts')->where('teacher_id', $teacher)->update(['finalized_at' => '2026-06-03 00:00:00+00']);

    $this->patchJson("/api/teachers/{$teacher}", ['session_rate_minor' => 8000])->assertOk();

    expect((int) ($this->payoutOf)($teacher, 5)->total_minor)->toBe(0);
});

it('gives each student\'s first price to their own lessons, and leaves a price of zero typed on purpose', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 0, 'pay_type' => 'PER_STUDENT']);
    DB::table('teacher_student_rates')->insert([
        'academy_id' => $this->academy, 'teacher_id' => $teacher, 'student_id' => $this->maryam, 'rate_minor' => 0,
    ]);
    $yusuf = ($this->lesson)($teacher, $this->yusuf, '2026-06-10 10:00:00+00', 60);
    $maryam = ($this->lesson)($teacher, $this->maryam, '2026-06-11 10:00:00+00', 60);

    $this->patchJson("/api/teachers/{$teacher}", ['student_rates' => [
        ['student_id' => $this->yusuf, 'rate_minor' => 7000],
        ['student_id' => $this->maryam, 'rate_minor' => 5000],
    ]])->assertOk();

    expect(($this->lineFor)($yusuf))->toBe(7000)
        ->and(($this->lineFor)($maryam))->toBe(0)
        ->and((int) ($this->payoutOf)($teacher)->total_minor)->toBe(7000);
});

it('does not pay by the lesson what a fixed salary already covered', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 0, 'pay_type' => 'FIXED', 'fixed_salary_minor' => 300000]);
    $lesson = ($this->lesson)($teacher, $this->yusuf, '2026-06-10 10:00:00+00', 60);

    $this->patchJson("/api/teachers/{$teacher}", ['pay_type' => 'HOURLY', 'session_rate_minor' => 8000])->assertOk();

    expect(($this->lineFor)($lesson))->toBe(0);
});

it('narrows a teacher\'s own statements to the months they asked for', function () {
    $user = $this->makeUser($this->academy, 'TEACHER', ['email' => 'own-months@test.local']);
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'user_id' => $user->id]);
    ($this->lesson)($teacher, $this->yusuf, '2026-05-10 10:00:00+00', 60);
    ($this->lesson)($teacher, $this->yusuf, '2026-06-10 10:00:00+00', 60);

    Sanctum::actingAs($user);
    expect($this->getJson('/api/me/payouts')->json('total'))->toBe(2);
    $may = $this->getJson('/api/me/payouts?filter[period_from]=2026-05&filter[period_to]=2026-05')->assertOk();
    expect($may->json('total'))->toBe(1)->and($may->json('rows.0.period_month'))->toBe(5);
});

it('previews what the new rates change on the open statements and last month\'s, and applies it to an open one', function () {
    // Alrayan, 2026-11-02: October ran on one rate; the per-student rates were entered afterwards.
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'pay_type' => 'HOURLY']);
    $june = ($this->lesson)($teacher, $this->yusuf);
    $may = ($this->lesson)($teacher, $this->maryam, '2026-05-15 10:00:00+00');
    Carbon::setTestNow('2026-07-02 12:00:00');

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", [
        'pay_type' => 'PER_STUDENT',
        'student_rates' => [['student_id' => $this->yusuf, 'rate_minor' => 8000]],
    ])->assertOk();

    $statements = $this->getJson("/api/payouts/recalc-preview?teacher_id={$teacher}")->assertOk()->json('statements');
    expect($statements)->toHaveCount(2)
        ->and($statements[0]['period_month'])->toBe(6)
        ->and($statements[0]['finalized'])->toBeFalse()
        ->and($statements[0]['delta_minor'])->toBe(3000)
        ->and($statements[0]['lines_changed'])->toBe(1)
        // An older month still open is offered too; Maryam has no rate of her own, so nothing moves.
        ->and($statements[1]['period_month'])->toBe(5)
        ->and($statements[1]['delta_minor'])->toBe(0);
    // The preview changed nothing.
    expect(($this->lineFor)($june))->toBe(5000)->and(($this->lineFor)($may))->toBe(5000);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$statements[0]['id']}/reprice")->assertOk()->assertJsonPath('delta_minor', 3000);
    expect(($this->lineFor)($june))->toBe(8000);
});

it('carries a sealed statement\'s difference onto the open one, once, and only what moved since', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000, 'pay_type' => 'PER_STUDENT']);
    $june = ($this->lesson)($teacher, $this->yusuf);
    $juneId = (string) ($this->payoutOf)($teacher)->id;

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/payouts/finalize', ['year' => 2026, 'month' => 6])->assertOk();
    Carbon::setTestNow('2026-07-05 12:00:00');

    $setRate = function (int $rate) use ($teacher): void {
        Sanctum::actingAs($this->owner);
        $this->patchJson("/api/teachers/{$teacher}", ['student_rates' => [['student_id' => $this->yusuf, 'rate_minor' => $rate]]])->assertOk();
    };
    $preview = fn () => $this->getJson("/api/payouts/recalc-preview?teacher_id={$teacher}")->assertOk()->json('statements.0');

    $setRate(8000);
    expect($preview())->toMatchArray(['id' => $juneId, 'finalized' => true, 'delta_minor' => 3000]);

    $this->postJson("/api/payouts/{$juneId}/carry-reprice")->assertOk()->assertJsonPath('delta_minor', 3000);

    // June is sealed as it was paid; July owes the difference.
    $sealed = ($this->payoutOf)($teacher);
    $july = ($this->payoutOf)($teacher, 7);
    expect((int) $sealed->total_minor)->toBe(5000)
        ->and(($this->lineFor)($june))->toBe(5000)
        ->and((int) $july->rewards_minor)->toBe(3000)
        ->and((int) $july->total_minor)->toBe(3000);

    // A second run owes nothing.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$juneId}/carry-reprice")->assertOk()->assertJsonPath('delta_minor', 0);
    expect((int) ($this->payoutOf)($teacher, 7)->total_minor)->toBe(3000);

    // The rate was too high: only the move since comes back, as a deduction.
    $setRate(7000);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$juneId}/carry-reprice")->assertOk()->assertJsonPath('delta_minor', -1000);
    $july = ($this->payoutOf)($teacher, 7);
    expect((int) $july->deductions_minor)->toBe(1000)->and((int) $july->total_minor)->toBe(2000);

    // An open statement is recalculated in place, never carried.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$july->id}/carry-reprice")->assertUnprocessable();
});

it('offers the students a teacher has taught but no longer holds for pricing', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 5000]);
    ($this->lesson)($teacher, $this->yusuf);

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/teachers/{$teacher}")->assertOk()
        ->assertJsonPath('past_students.0.id', $this->yusuf)
        ->assertJsonCount(1, 'past_students');

    // Once they have a rate on file they are listed there instead, not twice.
    $this->patchJson("/api/teachers/{$teacher}", ['student_rates' => [['student_id' => $this->yusuf, 'rate_minor' => 8000]]])->assertOk();
    $this->getJson("/api/teachers/{$teacher}")->assertOk()->assertJsonCount(0, 'past_students');
});

it('reports fixed salaries in the salary window, anchored on the month they are for', function () {
    $fixed = $this->createTeacher($this->academy, ['pay_type' => 'FIXED', 'fixed_salary_minor' => 400000]);
    app(Payroll::class)->syncFixedSalary($fixed);

    Sanctum::actingAs($this->owner);
    $this->getJson('/api/payouts/range?from=2026-06-01&to=2026-06-30')
        ->assertOk()
        ->assertJsonPath('teachers.0.teacher_id', $fixed)
        ->assertJsonPath('teachers.0.base_minor', 400000)
        ->assertJsonPath('teachers.0.net_minor', 400000)
        ->assertJsonPath('currencies.0.base_minor', 400000);

    // A window that starts after the 1st does not carry a slice of the month's salary. The teacher
    // keeps a row only so June's statement can still be opened and ticked from it — at 0.
    $this->getJson('/api/payouts/range?from=2026-06-10&to=2026-06-30')
        ->assertOk()
        ->assertJsonCount(1, 'teachers')
        ->assertJsonPath('teachers.0.base_minor', 0)
        ->assertJsonPath('teachers.0.net_minor', 0)
        ->assertJsonCount(1, 'teachers.0.statements')
        ->assertJsonCount(0, 'currencies');
});

it('opens statements daily for active salaried teachers only, once', function () {
    $fixed = $this->createTeacher($this->academy, ['pay_type' => 'FIXED', 'fixed_salary_minor' => 400000]);
    $hourly = $this->createTeacher($this->academy, ['pay_type' => 'HOURLY']);
    $gone = $this->createTeacher($this->academy, [
        'pay_type' => 'FIXED',
        'fixed_salary_minor' => 400000,
        'is_active' => false,
        'deleted_at' => now(),
    ]);
    $this->clearTenantContext();

    expect((new OpenFixedSalaryPayoutsJob($this->academy))->handle(app(Payroll::class)))
        ->toBe([$this->academy => 1]);
    // Idempotent — tomorrow's run finds the statement already there.
    expect((new OpenFixedSalaryPayoutsJob($this->academy))->handle(app(Payroll::class)))
        ->toBe([$this->academy => 0]);

    expect((int) ($this->payoutOf)($fixed)->base_minor)->toBe(400000)
        ->and(($this->payoutOf)($hourly))->toBeNull()
        ->and(($this->payoutOf)($gone))->toBeNull();
});

// ── A fixed 40-minute price (`lesson40_price`, Lingo 2026-11-26) ──────────────────────────────────

it('pays an hourly teacher\'s own 40-minute price for a 40-minute lesson, and every other length by the hour', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 9000, 'pay_type' => 'HOURLY']);
    $switchOn = function (): void {
        DB::statement("select set_config('app.current_academy_id', ?, true)", [$this->academy]);
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['lesson40_price']);
        DB::statement("select set_config('app.current_academy_id', '', true)");
        DB::statement("select set_config('app.current_role', '', true)");
    };

    // No price, or no switch: two thirds of the hour, as always.
    $before = ($this->lesson)($teacher, $this->yusuf, '2026-06-08 10:00:00+00', 40);
    expect(($this->lineFor)($before))->toBe(6000);
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", ['lesson40_minor' => 7000])
        ->assertStatus(422)->assertJsonValidationErrors('lesson40_minor');

    $switchOn();
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/teachers/{$teacher}", ['lesson40_minor' => 7000])->assertOk();
    $this->getJson("/api/teachers/{$teacher}")->assertOk()->assertJsonPath('teacher.lesson40_minor', 7000);

    $forty = ($this->lesson)($teacher, $this->yusuf, '2026-06-10 10:00:00+00', 40);
    $hour = ($this->lesson)($teacher, $this->maryam, '2026-06-11 10:00:00+00', 60);
    $half = ($this->lesson)($teacher, $this->maryam, '2026-06-12 10:00:00+00', 30);
    expect(($this->lineFor)($forty))->toBe(7000)
        ->and(($this->lineFor)($hour))->toBe(9000)
        ->and(($this->lineFor)($half))->toBe(4500)
        ->and(($this->lineFor)($before))->toBe(6000);     // marked before the price: the month's re-pricing moves it

    $payout = ($this->payoutOf)($teacher);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/payouts/{$payout->id}/reprice")->assertOk();
    expect(($this->lineFor)($before))->toBe(7000)
        ->and((int) ($this->payoutOf)($teacher)->total_minor)->toBe(7000 + 7000 + 9000 + 4500);

    // Cleared: back to the share of the hour.
    $this->patchJson("/api/teachers/{$teacher}", ['lesson40_minor' => null])->assertOk();
    $this->postJson("/api/payouts/{$payout->id}/reprice")->assertOk();
    expect(($this->lineFor)($forty))->toBe(6000);
});

it('keeps a 40-minute price for hourly teachers only', function () {
    $teacher = $this->createTeacher($this->academy, ['session_rate_minor' => 9000, 'pay_type' => 'PER_STUDENT']);
    $this->asAcademy($this->academy);
    DB::table('teachers')->where('id', $teacher)->update(['lesson40_minor' => 7000]);

    $session = ($this->lesson)($teacher, $this->yusuf, '2026-06-10 10:00:00+00', 40);
    expect(($this->lineFor)($session))->toBe(6000);
});
