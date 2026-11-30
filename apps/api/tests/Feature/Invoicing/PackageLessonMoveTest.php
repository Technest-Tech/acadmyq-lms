<?php

declare(strict_types=1);

use App\Services\LessonPackages;
use App\Services\ModuleBilling;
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

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

/**
 * A lesson moved across the line between two packages (Alrayan, 2026-11-30: "an old package says
 * 9 lessons and it should be 8, and I can't fix it so the new one comes out right"). The last lesson
 * of a finished block goes on to the next one, the first lesson of a block goes back to the finished
 * one before; that finished block's size follows, its price and the teacher's pay stay.
 */
beforeEach(function () {
    Carbon::setTestNow('2026-06-20 12:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP', 'timezone' => 'Africa/Cairo',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-move@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-move@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['user_id' => $this->teacherUser->id, 'full_name' => 'Ustadha']);
    $this->guardian = $this->createGuardian($this->academy, ['currency' => 'EGP']);
    $this->student = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Huda']);
    $this->asAcademy($this->academy);
    DB::table('subscriptions')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $this->student,
        'plan_label' => 'Package', 'price_minor' => 10000, 'currency' => 'EGP',
        'price_basis' => 'PER_PACKAGE', 'status' => 'ACTIVE', 'start_date' => '2026-01-01',
    ]);
    $this->clearTenantContext();

    $this->switchOn = function (): void {
        DB::statement("select set_config('app.current_academy_id', ?, true)", [$this->academy]);
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['packages_in_lessons']);
        DB::statement("select set_config('app.current_academy_id', '', true)");
        DB::statement("select set_config('app.current_role', '', true)");
    };
    /** A block of `$lessons` × 40 that renews by itself. */
    $this->open = function (int $lessons, array $extra = []): string {
        $this->asAcademy($this->academy);
        $id = app(LessonPackages::class)->open($extra + [
            'student_id' => $this->student, 'label' => "{$lessons} × 40", 'minutes_total' => $lessons * 40,
            'lesson_minutes' => 40, 'price_minor' => 39000, 'currency' => 'EGP',
            'starts_on' => '2026-06-01', 'auto_renew' => true,
        ], (string) $this->owner->id, 'ACADEMY_OWNER')['package_id'];
        $this->clearTenantContext();

        return $id;
    };
    $this->day = 1;
    /** One more lesson attended, a day after the last; returns the session id. */
    $this->attend = function (): string {
        $at = sprintf('2026-06-%02d 15:00:00+00', ++$this->day);
        $session = $this->createSession($this->academy, $this->student, $this->teacher, [
            'scheduled_at_utc' => $at, 'duration_minutes' => 40, 'status' => 'SCHEDULED',
        ]);
        Sanctum::actingAs($this->owner);
        $this->postJson("/api/sessions/{$session}/attendance", ['status' => 'ATTENDED'])->assertOk();

        return $session;
    };
    $this->block = function (int $sequence): object {
        $this->asAcademy($this->academy);
        $row = DB::table('lesson_packages')->where('student_id', $this->student)->where('sequence_no', $sequence)->first();
        $this->clearTenantContext();

        return $row;
    };
    $this->onBlock = function (string $session): int {
        $this->asAcademy($this->academy);
        $sequence = (int) DB::table('lesson_package_credits as c')->join('lesson_packages as p', 'p.id', '=', 'c.package_id')
            ->where('c.session_id', $session)->value('p.sequence_no');
        $this->clearTenantContext();

        return $sequence;
    };
    $this->payBill = function (string $packageId): string {
        $this->asAcademy($this->academy);
        $bill = (string) DB::table('lesson_packages')->where('id', $packageId)->value('invoice_id');
        $this->clearTenantContext();
        Sanctum::actingAs($this->owner);
        $this->postJson("/api/invoices/{$bill}/mark-paid", ['payment_method' => 'CASH'])->assertOk();

        return $bill;
    };
});

afterEach(fn () => Carbon::setTestNow());

it('moves the last lesson of a 9 typed for 8 on to the new package: 8 × 40, same price, the paid bill reads 8', function () {
    ($this->switchOn)();
    $first = ($this->open)(9);
    $bill = ($this->payBill)($first);
    $lessons = [];
    for ($i = 0; $i < 9; $i++) {
        $lessons[] = ($this->attend)();
    }
    $onSecond = [($this->attend)(), ($this->attend)()];
    expect(($this->block)(1)->status)->toBe('COMPLETED')
        ->and((int) ($this->block)(2)->minutes_consumed)->toBe(80);

    // The log offers it on #1's last lesson only.
    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/{$first}/lessons")->assertOk()
        ->assertJsonPath('move.next.session_id', $lessons[8])
        ->assertJsonPath('move.next.to', 2)
        ->assertJsonPath('move.previous', null);

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$lessons[8]}/move?to=next")->assertOk()
        ->assertJsonPath('blocker', null)
        ->assertJsonPath('blocks.0.sequence_no', 1)
        ->assertJsonPath('blocks.0.lessons_before', 9)
        ->assertJsonPath('blocks.0.lessons_after', 8)
        ->assertJsonPath('blocks.0.label_after', '8 × 40')
        ->assertJsonPath('blocks.0.sent', 1)
        ->assertJsonPath('blocks.1.sequence_no', 2)
        ->assertJsonPath('blocks.1.used_before', 2)
        ->assertJsonPath('blocks.1.used_after', 3)
        ->assertJsonPath('blocks.1.took_from', 1)
        // #2 renewed at the same wrong size: said so.
        ->assertJsonPath('next_same_size.sequence_no', 2)
        ->assertJsonPath('next_same_size.lessons', 9);

    // Not the middle of a block.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$lessons[3]}/move", ['to' => 'next'])->assertUnprocessable();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$lessons[8]}/move", ['to' => 'next'])->assertOk();

    $one = ($this->block)(1);
    $two = ($this->block)(2);
    expect($one->status)->toBe('COMPLETED')
        ->and($one->label)->toBe('8 × 40')
        ->and((int) $one->minutes_total)->toBe(320)
        ->and((int) $one->minutes_consumed)->toBe(320)
        ->and((int) $one->price_minor)->toBe(39000)
        ->and($two->status)->toBe('ACTIVE')
        ->and((int) $two->minutes_consumed)->toBe(120)
        ->and(($this->onBlock)($lessons[8]))->toBe(2)
        ->and(($this->onBlock)($onSecond[0]))->toBe(2);

    $this->asAcademy($this->academy);
    $invoice = DB::table('invoices')->where('id', $bill)->first();
    $line = DB::table('invoice_line_items')->where('invoice_id', $bill)->whereNull('session_id')->first();
    $this->clearTenantContext();
    expect((int) $invoice->total_minor)->toBe(39000)
        ->and($line->description)->toContain('8 × 40');
});

it('fills the running package when it takes the last free lesson: it finishes and renews', function () {
    ($this->switchOn)();
    $first = ($this->open)(2);
    ($this->attend)();
    $last = ($this->attend)();           // #1 full → #2 opens
    ($this->attend)();                   // #2: 1 of 2
    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$last}/move?to=next")->assertOk()
        ->assertJsonPath('blocks.1.status_after', 'COMPLETED');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$last}/move", ['to' => 'next'])->assertOk();

    expect((int) ($this->block)(1)->minutes_total)->toBe(40)
        ->and(($this->block)(2)->status)->toBe('COMPLETED')
        ->and(($this->block)(3)->status)->toBe('ACTIVE')
        ->and($first)->toBe(($this->block)(1)->id);
});

it('passes a lesson down a chain of finished packages to the running one', function () {
    ($this->switchOn)();
    ($this->open)(2);
    $a = [($this->attend)(), ($this->attend)()];   // #1 full
    $b = [($this->attend)(), ($this->attend)()];   // #2 full
    $c = ($this->attend)();                        // #3: 1 of 2

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$a[1]}/move", ['to' => 'next'])->assertOk();

    expect(($this->onBlock)($a[1]))->toBe(2)
        ->and(($this->onBlock)($b[0]))->toBe(2)
        ->and(($this->onBlock)($b[1]))->toBe(3)
        ->and(($this->onBlock)($c))->toBe(3)
        ->and((int) ($this->block)(1)->minutes_total)->toBe(40)
        ->and(($this->block)(2)->status)->toBe('COMPLETED')
        ->and((int) ($this->block)(2)->minutes_consumed)->toBe(80)
        ->and(($this->block)(3)->status)->toBe('COMPLETED')
        ->and(($this->block)(4)->status)->toBe('ACTIVE');
});

it('moves the first lesson of the new package back to the old one: the old one grows, the new one has one more left', function () {
    ($this->switchOn)();
    $first = ($this->open)(2);
    ($this->attend)();
    ($this->attend)();                   // #1 full → #2
    $firstOfTwo = ($this->attend)();
    ($this->attend)();                   // #2 full → #3
    expect(($this->block)(2)->status)->toBe('COMPLETED');
    $onThree = ($this->attend)();        // #3: 1 of 2

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/{$this->block->__invoke(2)->id}/lessons")->assertOk()
        ->assertJsonPath('move.previous.session_id', $firstOfTwo)
        ->assertJsonPath('move.previous.to', 1);

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$firstOfTwo}/move?to=previous")->assertOk()
        ->assertJsonPath('blocker', null)
        ->assertJsonPath('blocks.0.sequence_no', 1)
        ->assertJsonPath('blocks.0.lessons_after', 3)
        ->assertJsonPath('blocks.0.label_after', '3 × 40')
        ->assertJsonPath('blocks.1.sequence_no', 2)
        ->assertJsonPath('blocks.1.sent', 1)
        ->assertJsonPath('blocks.1.took', 1)
        ->assertJsonPath('blocks.1.took_from', 3);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$firstOfTwo}/move", ['to' => 'previous'])->assertOk();

    expect(($this->onBlock)($firstOfTwo))->toBe(1)
        ->and(($this->block)(1)->label)->toBe('3 × 40')
        ->and((int) ($this->block)(1)->minutes_consumed)->toBe(120)
        ->and(($this->onBlock)($onThree))->toBe(2)
        ->and(($this->block)(2)->status)->toBe('COMPLETED')
        ->and((int) ($this->block)(3)->minutes_consumed)->toBe(0)
        ->and(($this->block)(3)->status)->toBe('ACTIVE')
        ->and($first)->toBe(($this->block)(1)->id);
});

it('moves the first lesson of the running package back: it just has one more left', function () {
    ($this->switchOn)();
    ($this->open)(2);
    ($this->attend)();
    ($this->attend)();                   // #1 full → #2
    $firstOfTwo = ($this->attend)();     // #2: 1 of 2

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$firstOfTwo}/move", ['to' => 'previous'])->assertOk();

    expect(($this->onBlock)($firstOfTwo))->toBe(1)
        ->and((int) ($this->block)(1)->minutes_total)->toBe(120)
        ->and(($this->block)(1)->status)->toBe('COMPLETED')
        ->and((int) ($this->block)(2)->minutes_consumed)->toBe(0)
        ->and(($this->block)(2)->status)->toBe('ACTIVE');
});

it('offers no way back to an old package still counted in hours (مسك, Alrayan)', function () {
    ($this->switchOn)();
    // Sold before the academy counted lessons: hours, no lesson length. Its renewal counts lessons.
    ($this->open)(2, ['lesson_minutes' => null]);
    ($this->attend)();
    ($this->attend)();
    expect(($this->block)(1)->lesson_minutes)->toBeNull()
        ->and((int) ($this->block)(2)->lesson_minutes)->toBe(40);
    $firstOfTwo = ($this->attend)();

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/{$this->block->__invoke(2)->id}/lessons")->assertOk()
        ->assertJsonPath('move.previous', null);
    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$firstOfTwo}/move?to=previous")->assertOk()
        ->assertJsonPath('blocker', 'NOT_IN_LESSONS');
});

it('offers nothing where packages count minutes, and refuses a move there', function () {
    ($this->open)(2);
    ($this->attend)();
    $last = ($this->attend)();
    ($this->attend)();

    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/{$this->block->__invoke(1)->id}/lessons")->assertOk()
        ->assertJsonPath('move.next', null);
    Sanctum::actingAs($this->owner);
    $this->getJson("/api/packages/lessons/{$last}/move?to=next")->assertOk()
        ->assertJsonPath('blocker', 'NOT_IN_LESSONS');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/packages/lessons/{$last}/move", ['to' => 'next'])->assertUnprocessable();
});

it('rewrites the lesson count in the label in the digits it was written in', function () {
    expect(LessonPackages::relabelLessons('9 × 40', 9, 8))->toBe('8 × 40')
        ->and(LessonPackages::relabelLessons('٩ × ٤٠ د — نوفمبر 2026', 9, 8))->toBe('٨ × ٤٠ د — نوفمبر 2026')
        ->and(LessonPackages::relabelLessons('باقه ١٢ حصة', 12, 11))->toBe('باقه ١١ حصة')
        ->and(LessonPackages::relabelLessons('10 × 30', 9, 8))->toBe('10 × 30')
        ->and(LessonPackages::relabelLessons('Monthly', 9, 8))->toBe('Monthly');
});
