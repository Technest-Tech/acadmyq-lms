<?php

declare(strict_types=1);

use App\Jobs\SendSubstituteWeeklyStatementsJob;
use App\Services\SessionGenerator;
use App\Services\SubstituteStatements;
use Carbon\CarbonImmutable;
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

// أنا مسلم, support request #2: another teacher covers one private lesson — backup (احتياطي) or
// leave cover (تغطية إجازة) — it lands on THEIR account, and each kind pays its own hourly rate.

beforeEach(function () {
    Carbon::setTestNow('2026-06-11 12:00:00'); // a Thursday
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $proPlan = DB::table('plans')->where('code', 'PRO')->value('id');
    $this->academy = $this->createAcademy(overrides: ['default_currency' => 'EGP', 'timezone' => 'Africa/Cairo', 'plan_id' => $proPlan]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-sub@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-sub@test.local']);

    $this->main = $this->createTeacher($this->academy, ['full_name' => 'Main Teacher', 'session_rate_minor' => 9000, 'currency' => 'EGP', 'user_id' => $this->teacherUser->id]);
    $this->sub = $this->createTeacher($this->academy, ['full_name' => 'Sub Teacher', 'session_rate_minor' => 6000, 'currency' => 'EGP', 'phone' => '+201000000001']);
    $this->student = $this->createStudent($this->academy);
    $this->assignTeacher($this->academy, $this->student, $this->main);

    $this->lesson = fn (array $o = []): string => $this->createSession($this->academy, $this->student, $this->main, array_merge([
        'scheduled_at_utc' => '2026-06-08 10:00:00+00', 'duration_minutes' => 60, 'status' => 'SCHEDULED',
    ], $o));

    $this->rates = function (?int $backup, ?int $leave, bool $weekly = false): void {
        Sanctum::actingAs($this->owner);
        $this->putJson('/api/substitutes/settings', ['backup_rate_minor' => $backup, 'leave_rate_minor' => $leave, 'weekly_whatsapp' => $weekly])->assertOk();
    };

    $this->lineFor = function (string $sessionId): ?object {
        $this->asAcademy($this->academy);

        return DB::table('payout_line_items as li')->join('payouts as p', 'p.id', '=', 'li.payout_id')
            ->where('li.session_id', $sessionId)->first(['li.amount_minor', 'p.teacher_id']);
    };
});

afterEach(fn () => Carbon::setTestNow());

it('hands one lesson to a substitute who is then paid at the kind\'s rate, not the main teacher', function () {
    ($this->rates)(4000, 7000);
    $lesson = ($this->lesson)();

    Sanctum::actingAs($this->owner);
    $res = $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    expect($res->json('session.teacher_id'))->toBe($this->sub)
        ->and($res->json('session.original_teacher_id'))->toBe($this->main)
        ->and($res->json('session.original_teacher_name'))->toBe('Main Teacher')
        ->and($res->json('session.substitute_kind'))->toBe('BACKUP');

    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $line = ($this->lineFor)($lesson);
    expect($line->teacher_id)->toBe($this->sub)
        ->and((int) $line->amount_minor)->toBe(4000); // backup rate, one hour

    // The day list says who covered it and for whom.
    $day = $this->getJson('/api/sessions/day?from=2026-06-08T00:00:00Z&to=2026-06-09T00:00:00Z')->assertOk();
    $row = collect($day->json('sessions'))->firstWhere('id', $lesson);
    expect($row['teacher_name'])->toBe('Sub Teacher')
        ->and($row['original_teacher_name'])->toBe('Main Teacher')
        ->and($row['substitute_kind'])->toBe('BACKUP');
});

it('pays a leave cover at its own rate, pro-rated by length', function () {
    ($this->rates)(4000, 7000);
    $lesson = ($this->lesson)(['duration_minutes' => 30]);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'LEAVE'])->assertOk();
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();

    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(3500);
});

it('pays the substitute their own rate when the academy set none for that kind', function () {
    ($this->rates)(null, 7000);
    $lesson = ($this->lesson)();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();

    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(6000);
});

it('moves a held lesson\'s pay from the main teacher to the substitute, and back when undone', function () {
    ($this->rates)(4000, 7000);
    $lesson = ($this->lesson)();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();
    expect(($this->lineFor)($lesson)->teacher_id)->toBe($this->main);

    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    $line = ($this->lineFor)($lesson);
    expect($line->teacher_id)->toBe($this->sub)->and((int) $line->amount_minor)->toBe(4000);

    $this->asAcademy($this->academy);
    expect((int) DB::table('payouts')->where('teacher_id', $this->main)->value('total_minor'))->toBe(0);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => null])->assertOk();
    $line = ($this->lineFor)($lesson);
    expect($line->teacher_id)->toBe($this->main)->and((int) $line->amount_minor)->toBe(9000);

    $this->asAcademy($this->academy);
    $row = DB::table('sessions')->where('id', $lesson)->first();
    expect($row->teacher_id)->toBe($this->main)->and($row->original_teacher_id)->toBeNull()->and($row->substitute_kind)->toBeNull();
});

it('refuses a cancelled lesson, a missing kind and a teacher login', function () {
    $cancelled = ($this->lesson)(['status' => 'CANCELLED_BY_TEACHER']);
    $lesson = ($this->lesson)(['scheduled_at_utc' => '2026-06-09 10:00:00+00']);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$cancelled}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertStatus(422);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub])->assertStatus(422)->assertJsonValidationErrors('kind');

    Sanctum::actingAs($this->teacherUser);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertForbidden();

    $this->asAcademy($this->academy);
    expect(DB::table('sessions')->where('id', $lesson)->value('teacher_id'))->toBe($this->main);
});

it('keeps a substitute on a future lesson when the timetable regenerates', function () {
    $schedule = $this->createSchedule($this->academy, $this->student, $this->main);
    $this->addSlot($this->academy, $schedule, 2); // Tuesdays
    $this->asAcademy($this->academy);
    app(SessionGenerator::class)->generateForSchedule($schedule, Carbon::parse('2026-06-01'), Carbon::parse('2026-07-31'));
    $target = DB::table('sessions')->where('schedule_id', $schedule)->where('occurrence_local_date', '2026-06-23')->value('id');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$target}/substitute", ['teacher_id' => $this->sub, 'kind' => 'LEAVE'])->assertOk();

    $this->asAcademy($this->academy);
    app(SessionGenerator::class)->generateForSchedule($schedule, Carbon::parse('2026-06-01'), Carbon::parse('2026-07-31'));

    $row = DB::table('sessions')->where('id', $target)->first();
    expect($row)->not->toBeNull()
        ->and($row->teacher_id)->toBe($this->sub)
        ->and($row->original_teacher_id)->toBe($this->main);
    expect(DB::table('sessions')->where('schedule_id', $schedule)->where('occurrence_local_date', '2026-06-23')->count())->toBe(1);
});

it('reports a Saturday-to-Friday week per substitute, each kind apart, and writes the WhatsApp statement', function () {
    ($this->rates)(4000, 7000);
    // Week of Sat 6 June → Fri 12 June. Two backup hours, one leave half-hour, one still to mark.
    $b1 = ($this->lesson)(['scheduled_at_utc' => '2026-06-06 10:00:00+00']);
    $b2 = ($this->lesson)(['scheduled_at_utc' => '2026-06-08 10:00:00+00']);
    $l1 = ($this->lesson)(['scheduled_at_utc' => '2026-06-09 10:00:00+00', 'duration_minutes' => 30]);
    $pending = ($this->lesson)(['scheduled_at_utc' => '2026-06-12 10:00:00+00']);
    $outside = ($this->lesson)(['scheduled_at_utc' => '2026-06-05 10:00:00+00']); // the Friday before

    Sanctum::actingAs($this->owner);
    foreach ([[$b1, 'BACKUP'], [$b2, 'BACKUP'], [$l1, 'LEAVE'], [$pending, 'BACKUP'], [$outside, 'BACKUP']] as [$id, $kind]) {
        $this->postJson("/api/sessions/{$id}/substitute", ['teacher_id' => $this->sub, 'kind' => $kind])->assertOk();
    }
    foreach ([$b1, $b2, $l1, $outside] as $id) {
        $this->postJson("/api/sessions/{$id}/attendance", ['status' => 'ATTENDED'])->assertOk();
    }

    expect(SubstituteStatements::weekOf(CarbonImmutable::parse('2026-06-11')))->toBe(['2026-06-06', '2026-06-12']);

    $res = $this->getJson('/api/substitutes/report?from=2026-06-06&to=2026-06-12')->assertOk();
    expect($res->json('teachers'))->toHaveCount(1);
    $t = $res->json('teachers.0');
    expect($t['teacher_name'])->toBe('Sub Teacher')
        ->and($t['backup'])->toBe(['lessons' => 2, 'minutes' => 120, 'amount_minor' => 8000])
        ->and($t['leave'])->toBe(['lessons' => 1, 'minutes' => 30, 'amount_minor' => 3500])
        ->and($t['total_minor'])->toBe(11500)
        ->and($t['pending'])->toBe(1)
        ->and($t)->not->toHaveKey('teacher_phone');

    $this->asAcademy($this->academy);
    $report = app(SubstituteStatements::class)->report($this->academy, '2026-06-06', '2026-06-12');
    $text = app(SubstituteStatements::class)->message($report['teachers'][0], '2026-06-06', '2026-06-12', 'Test Academy');
    expect($text)->toContain('السبت 6/6')->toContain('الجمعة 12/6')
        ->toContain('احتياطي: 2 حصة — 2 ساعة — 80 EGP')
        ->toContain('تغطية إجازة: 1 حصة — 0.5 ساعة — 35 EGP')
        ->toContain('الإجمالي المستحق: 115 EGP');
});

it('sends each substitute last week\'s statement once, from Saturday 10:00 academy time, only when switched on', function () {
    ($this->rates)(4000, 7000, weekly: false);
    $lesson = ($this->lesson)(['scheduled_at_utc' => '2026-06-08 10:00:00+00']);
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $sends = function (): int {
        $this->asAcademy($this->academy);

        return DB::table('automation_send_log')->where('automation_type', 'SUBSTITUTE_WEEKLY')->count();
    };

    // Switched off: nothing, even on Saturday.
    $this->clearTenantContext();
    app()->call([new SendSubstituteWeeklyStatementsJob(null, '2026-06-13 08:30:00+00'), 'handle']); // Sat 11:30 Cairo
    expect($sends())->toBe(0);

    ($this->rates)(4000, 7000, weekly: true);
    $this->clearTenantContext();
    app()->call([new SendSubstituteWeeklyStatementsJob(null, '2026-06-13 06:30:00+00'), 'handle']); // Sat 09:30 Cairo — too early
    expect($sends())->toBe(0);

    $this->clearTenantContext();
    app()->call([new SendSubstituteWeeklyStatementsJob(null, '2026-06-13 08:30:00+00'), 'handle']);
    app()->call([new SendSubstituteWeeklyStatementsJob(null, '2026-06-13 09:30:00+00'), 'handle']); // the next hour: no repeat
    expect($sends())->toBe(1);

    $this->asAcademy($this->academy);
    $row = DB::table('automation_send_log')->where('automation_type', 'SUBSTITUTE_WEEKLY')->first();
    expect($row->dedupe_key)->toBe("substitute-week:{$this->sub}:2026-06-06")
        ->and($row->recipient_kind)->toBe('TEACHER');
});

it('takes a substitute lesson paid by hand off the month\'s salary, and puts it back (أنا مسلم 2026-12-05)', function () {
    ($this->rates)(4000, 7000);
    $lesson = ($this->lesson)();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();

    $payout = function (): object {
        $this->asAcademy($this->academy);

        return DB::table('payouts')->where('teacher_id', $this->sub)->first(['id', 'total_minor', 'deductions_minor']);
    };
    expect((int) $payout()->total_minor)->toBe(4000);

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/substitutes/paid', ['session_ids' => [$lesson]])->assertOk()->assertJsonPath('count', 1);
    // Twice is once.
    $this->postJson('/api/substitutes/paid', ['session_ids' => [$lesson]])->assertOk();
    expect((int) $payout()->total_minor)->toBe(0)
        ->and((int) $payout()->deductions_minor)->toBe(4000);

    Sanctum::actingAs($this->owner);
    $report = $this->getJson('/api/substitutes/report?from=2026-06-06&to=2026-06-12')->assertOk();
    expect($report->json('lessons.0.paid_outside'))->toBeTrue()
        ->and($report->json('teachers.0.total_minor'))->toBe(4000)
        ->and($report->json('teachers.0.paid_minor'))->toBe(4000);

    $this->postJson('/api/substitutes/paid', ['session_ids' => [$lesson], 'paid' => false])->assertOk();
    expect((int) $payout()->total_minor)->toBe(4000)
        ->and((int) $payout()->deductions_minor)->toBe(0);
});

it('drops the paid-by-hand mark when the lesson leaves the substitute', function () {
    ($this->rates)(4000, 7000);
    $lesson = ($this->lesson)();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();
    $this->postJson('/api/substitutes/paid', ['session_ids' => [$lesson]])->assertOk();

    // The substitute is taken off: the line goes back to the main teacher.
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => null])->assertOk();

    $this->asAcademy($this->academy);
    $p = DB::table('payouts')->where('teacher_id', $this->sub)->first(['total_minor', 'deductions_minor']);
    expect((int) $p->total_minor)->toBe(0)
        ->and((int) $p->deductions_minor)->toBe(0)
        ->and(DB::table('payout_adjustments')->where('session_id', $lesson)->count())->toBe(0);
});

// أنا مسلم, support request #2 follow-up (2026-12-05): what covering a lesson pays differs by student
// and by teacher, so one lesson may carry its own hourly price; the week's summary is copied with
// each kind's price and where the substitute's money goes.

it('pays a substitute lesson the price typed for it, and drops that price with the substitute', function () {
    ($this->rates)(4000, 7000);
    $lesson = ($this->lesson)();

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'LEAVE', 'rate_minor' => 6000])
        ->assertOk()->assertJsonPath('session.substitute_rate_minor', 6000);
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();
    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(6000); // not the leave rate's 70

    // Saving the same substitute again without a price keeps the one typed.
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'LEAVE'])
        ->assertOk()->assertJsonPath('session.substitute_rate_minor', 6000);

    // Another substitute starts without it; handing the lesson back clears it.
    $this->asAcademy($this->academy);
    $other = $this->createTeacher($this->academy, ['full_name' => 'Other Sub', 'session_rate_minor' => 5000, 'currency' => 'EGP']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $other, 'kind' => 'LEAVE'])
        ->assertOk()->assertJsonPath('session.substitute_rate_minor', null);
    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(7000);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => null])->assertOk();
    $this->asAcademy($this->academy);
    expect(DB::table('sessions')->where('id', $lesson)->value('substitute_rate_minor'))->toBeNull();
});

it('re-prices a paid substitute lesson from the substitutes page, and back, but not one paid by hand', function () {
    ($this->rates)(null, null);
    $lesson = ($this->lesson)(['duration_minutes' => 40]);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'LEAVE'])->assertOk();
    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();
    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(4000); // the substitute's own 60 an hour

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/substitutes/rate', ['session_id' => $lesson, 'rate_minor' => 7000])
        ->assertOk()->assertJsonPath('pay_minor', 4667);
    $line = ($this->lineFor)($lesson);
    expect((int) $line->amount_minor)->toBe(4667)->and($line->teacher_id)->toBe($this->sub);
    $this->asAcademy($this->academy);
    expect((int) DB::table('payouts')->where('teacher_id', $this->sub)->value('total_minor'))->toBe(4667)
        ->and(DB::table('payout_line_items')->where('session_id', $lesson)->count())->toBe(1);

    Sanctum::actingAs($this->owner);
    $report = $this->getJson('/api/substitutes/report?from=2026-06-06&to=2026-06-12')->assertOk();
    expect($report->json('lessons.0.rate_minor'))->toBe(7000)
        ->and($report->json('lessons.0.hourly_minor'))->toBe(7000)
        ->and($report->json('teachers.0.rates'))->toBe(['backup' => [], 'leave' => [7000]]);

    // Paid by hand at that price: it stays until that is undone.
    $this->postJson('/api/substitutes/paid', ['session_ids' => [$lesson]])->assertOk();
    $this->postJson('/api/substitutes/rate', ['session_id' => $lesson, 'rate_minor' => 5000])
        ->assertUnprocessable()->assertJsonValidationErrors('rate_minor');
    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(4667);

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/substitutes/paid', ['session_ids' => [$lesson], 'paid' => false])->assertOk();
    $this->postJson('/api/substitutes/rate', ['session_id' => $lesson, 'rate_minor' => null])
        ->assertOk()->assertJsonPath('pay_minor', 4000);
    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(4000);
});

it('prices a lesson still to be marked, and keeps the price for whoever may not decide pay', function () {
    ($this->rates)(4000, null);
    $lesson = ($this->lesson)();
    $main = ($this->lesson)(['scheduled_at_utc' => '2026-06-09 10:00:00+00']);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$lesson}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    $this->postJson('/api/substitutes/rate', ['session_id' => $lesson, 'rate_minor' => 5500])->assertOk()->assertJsonPath('pay_minor', null);
    // A lesson nobody substitutes has no such price.
    $this->postJson('/api/substitutes/rate', ['session_id' => $main, 'rate_minor' => 5500])->assertNotFound();

    $this->postJson("/api/sessions/{$lesson}/attendance", ['status' => 'ATTENDED'])->assertOk();
    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(5500);

    // A teacher login reaches neither door.
    Sanctum::actingAs($this->teacherUser);
    $this->postJson('/api/substitutes/rate', ['session_id' => $lesson, 'rate_minor' => 9000])->assertForbidden();
    expect((int) ($this->lineFor)($lesson)->amount_minor)->toBe(5500);
});

it('writes each kind\'s hourly price and where the money goes into the week\'s summary', function () {
    ($this->rates)(4000, null);
    $this->asAcademy($this->academy);
    DB::table('teachers')->where('id', $this->sub)->update(['payout_method' => 'WALLET', 'payout_handle' => '01012345678']);
    $this->clearTenantContext();

    $b1 = ($this->lesson)(['scheduled_at_utc' => '2026-06-06 10:00:00+00']);
    $l1 = ($this->lesson)(['scheduled_at_utc' => '2026-06-08 10:00:00+00', 'duration_minutes' => 40]);
    $l2 = ($this->lesson)(['scheduled_at_utc' => '2026-06-09 10:00:00+00']);

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/sessions/{$b1}/substitute", ['teacher_id' => $this->sub, 'kind' => 'BACKUP'])->assertOk();
    $this->postJson("/api/sessions/{$l1}/substitute", ['teacher_id' => $this->sub, 'kind' => 'LEAVE', 'rate_minor' => 7000])->assertOk();
    $this->postJson("/api/sessions/{$l2}/substitute", ['teacher_id' => $this->sub, 'kind' => 'LEAVE'])->assertOk();
    foreach ([$b1, $l1, $l2] as $id) {
        $this->postJson("/api/sessions/{$id}/attendance", ['status' => 'ATTENDED'])->assertOk();
    }

    $t = $this->getJson('/api/substitutes/report?from=2026-06-06&to=2026-06-12')->assertOk()->json('teachers.0');
    expect($t['payout_method'])->toBe('WALLET')
        ->and($t['payout_handle'])->toBe('01012345678')
        ->and($t['rates'])->toBe(['backup' => [4000], 'leave' => [6000, 7000]])
        ->and($t['message'])->toContain('احتياطي: 1 حصة — 1 ساعة — 40 EGP (سعر الساعة 40 EGP)')
        ->toContain('تغطية إجازة: 2 حصة')
        ->toContain('(سعر الساعة 60 EGP / 70 EGP)')
        ->toContain('الإجمالي المستحق: 146.67 EGP')
        ->toContain('التحويل على: محفظة إلكترونية — 01012345678');
});
