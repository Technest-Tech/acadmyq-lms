<?php

declare(strict_types=1);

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

/**
 * The CRM pipeline's two BACKED stages — the ones a card cannot simply be dragged onto:
 * TRIAL (a real booking, which is what puts it on the calendar) and SUBSCRIBED (a real student,
 * which is what puts them on the Students page) — plus the links that keep the CRM, the trials
 * page and the calendar telling the same story about one person.
 */
beforeEach(function () {
    Carbon::setTestNow('2026-05-15 06:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $proPlan = DB::table('plans')->where('code', 'PRO')->value('id');
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP',
        'timezone' => 'Africa/Cairo',
        'plan_id' => $proPlan,
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-crm@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ms Noor']);
    $this->guardian = $this->createGuardian($this->academy);

    Sanctum::actingAs($this->owner);
    $this->lead = $this->postJson('/api/crm/leads', [
        'full_name' => 'Sara Ahmed',
        'whatsapp_phone' => '+201112223334',
        'source' => 'WHATSAPP',
    ])->assertCreated()->json('leadId');
});

afterEach(fn () => Carbon::setTestNow());

it('books a trial when a lead is moved into the TRIAL stage', function () {
    $res = $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 30,
        'notes' => 'Wants evening slots.',
    ])->assertCreated();

    $this->asAcademy($this->academy);

    $trial = DB::table('trials')->where('id', $res->json('trialId'))->first();
    expect($trial->lead_id)->toBe($this->lead);
    expect($trial->status)->toBe('SCHEDULED');
    expect($trial->teacher_id)->toBe($this->teacher);
    // The contact snapshot travels with the trial so the teacher taking it can read it.
    expect($trial->lead_name)->toBe('Sara Ahmed');
    expect($trial->lead_whatsapp)->toBe('+201112223334');
    // No phantom student was created for someone who has not enrolled.
    expect(DB::table('students')->where('full_name', 'Sara Ahmed')->exists())->toBeFalse();

    expect(DB::table('crm_leads')->where('id', $this->lead)->value('status'))->toBe('TRIAL');

    $types = DB::table('crm_lead_activities')->where('lead_id', $this->lead)->pluck('type');
    expect($types)->toContain('TRIAL_BOOKED')->toContain('STATUS_CHANGE');
});

it('books a trial for a lead with no phone number', function () {
    $anonymous = $this->postJson('/api/crm/leads', [
        'full_name' => 'Walk-in Dad',
        'source' => 'WALK_IN',
    ])->assertCreated()->json('leadId');

    $this->postJson("/api/crm/leads/{$anonymous}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 18:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 30,
    ])->assertCreated();

    $this->asAcademy($this->academy);
    expect(DB::table('trials')->where('lead_id', $anonymous)->value('lead_whatsapp'))->toBeNull();
});

it('refuses the TRIAL stage when no trial has been booked', function () {
    $this->patchJson("/api/crm/leads/{$this->lead}", ['status' => 'TRIAL'])
        ->assertStatus(422)
        ->assertJsonValidationErrors('status');

    $this->asAcademy($this->academy);
    expect(DB::table('crm_leads')->where('id', $this->lead)->value('status'))->toBe('NEW');
});

it('refuses the SUBSCRIBED stage until the student details are in', function () {
    $this->patchJson("/api/crm/leads/{$this->lead}", ['status' => 'SUBSCRIBED'])
        ->assertStatus(422)
        ->assertJsonValidationErrors('status');

    $this->asAcademy($this->academy);
    expect(DB::table('crm_leads')->where('id', $this->lead)->value('status'))->toBe('NEW');
});

it('subscribes the lead once the student record exists, and the trial follows them', function () {
    $trialId = $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 30,
    ])->assertCreated()->json('trialId');

    // The student details are collected by the one form that owns them (POST /students) …
    $studentId = $this->postJson('/api/students', [
        'full_name' => 'Sara Ahmed',
        'guardian_id' => $this->guardian,
        'whatsapp_phone' => '+201112223334',
        'status' => 'REGULAR',
    ])->assertCreated()->json('studentId');

    // … and only then can the lead reach SUBSCRIBED.
    $this->postJson("/api/crm/leads/{$this->lead}/convert", ['student_id' => $studentId])->assertOk();

    $this->asAcademy($this->academy);
    $lead = DB::table('crm_leads')->where('id', $this->lead)->first();
    expect($lead->status)->toBe('SUBSCRIBED');
    expect($lead->converted_student_id)->toBe($studentId);
    // The trial they sat is now that student's history, not a ghost prospect's.
    expect(DB::table('trials')->where('id', $trialId)->value('student_id'))->toBe($studentId);
});

it('puts a booked trial on the calendar, and takes a cancelled one off', function () {
    $trialId = $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 30,
    ])->assertCreated()->json('trialId');

    $feed = $this->getJson('/api/calendar?from=2026-06-15&to=2026-06-20')->assertOk();
    $trial = collect($feed->json('trials'))->firstWhere('id', $trialId);
    expect($trial)->not->toBeNull();
    expect($trial['display_name'])->toBe('Sara Ahmed');
    expect($trial['teacher_name'])->toBe('Ms Noor');
    // A trial is never disguised as a session — the actions that apply to a lesson do not apply.
    expect(collect($feed->json('sessions'))->pluck('id'))->not->toContain($trialId);

    $this->deleteJson("/api/trials/{$trialId}")->assertOk();

    $after = $this->getJson('/api/calendar?from=2026-06-15&to=2026-06-20')->assertOk();
    expect(collect($after->json('trials'))->pluck('id'))->not->toContain($trialId);
});

it('reports a trial outcome back onto the lead timeline', function () {
    $trialId = $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 30,
    ])->assertCreated()->json('trialId');

    $this->patchJson("/api/trials/{$trialId}", [
        'status' => 'NO_SHOW',
        'outcome_notes' => 'Never arrived.',
    ])->assertOk();

    $timeline = $this->getJson("/api/crm/leads/{$this->lead}")->assertOk()->json('activities');
    $outcome = collect($timeline)->firstWhere('type', 'TRIAL_OUTCOME');
    expect($outcome)->not->toBeNull();
    expect($outcome['meta']['status'])->toBe('NO_SHOW');
});

it('subscribes the lead when the conversion is done from the trials page', function () {
    $trialId = $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 30,
    ])->assertCreated()->json('trialId');

    $studentId = $this->postJson('/api/students', [
        'full_name' => 'Sara Ahmed',
        'guardian_id' => $this->guardian,
        'status' => 'REGULAR',
    ])->assertCreated()->json('studentId');

    $this->patchJson("/api/trials/{$trialId}", ['status' => 'COMPLETED'])->assertOk();
    $this->postJson("/api/trials/{$trialId}/convert", ['student_id' => $studentId])->assertOk();

    $this->asAcademy($this->academy);
    $lead = DB::table('crm_leads')->where('id', $this->lead)->first();
    expect($lead->status)->toBe('SUBSCRIBED');
    expect($lead->converted_student_id)->toBe($studentId);
});

it('shows the lead its current trial on the board', function () {
    $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 45,
    ])->assertCreated();

    $board = $this->getJson('/api/crm/leads/board')->assertOk()->json();
    $card = collect($board['columns']['TRIAL'])->firstWhere('id', $this->lead);

    expect($card)->not->toBeNull();
    expect($card['trial_teacher_name'])->toBe('Ms Noor');
    expect($card['trial_status'])->toBe('SCHEDULED');
    expect($card['trial_duration_minutes'])->toBe(45);
    expect($board['counts']['TRIAL'])->toBe(1);

    // The list view carries the same trial, so both views read the same lead.
    $list = $this->getJson('/api/crm/leads')->assertOk()->json('rows');
    $row = collect($list)->firstWhere('id', $this->lead);
    expect($row['trial_teacher_name'])->toBe('Ms Noor');
    expect($row['trial_scheduled_at_utc'])->not->toBeNull();

    $summary = $this->getJson('/api/crm/leads/summary')->assertOk()->json();
    expect($summary['trial'])->toBe(1);
    // A lead sitting in a trial is still very much being worked.
    expect($summary['open'])->toBe(1);
});

it('offers the trial form a teacher roster without the teacher surface', function () {
    $res = $this->getJson('/api/crm/teachers')->assertOk();

    expect(collect($res->json('teachers'))->pluck('id'))->toContain($this->teacher);
    expect($res->json('timezone'))->toBe('Africa/Cairo');
    expect($res->json('durations'))->toContain(30);
});

it('forbids a teacher from reaching the CRM', function () {
    $teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-crm@test.local']);
    Sanctum::actingAs($teacherUser);

    $this->getJson('/api/crm/leads/board')->assertForbidden();
    $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'timezone' => 'Africa/Cairo',
        'duration_minutes' => 30,
    ])->assertForbidden();
});

it('puts a deleted parent into the CRM as a former parent, lost, with the reason given (Lingo 2026-11-15)', function () {
    Sanctum::actingAs($this->owner);
    $guardianId = $this->postJson('/api/guardians', ['full_name' => 'Umm Lara', 'whatsapp_phone' => '+201000000777'])->assertCreated()->json('guardianId');
    $this->createStudent($this->academy, $guardianId, ['full_name' => 'Lara']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    $leadId = $this->deleteJson("/api/guardians/{$guardianId}", ['with_children' => true, 'reason' => 'Moved to another centre', 'to_crm' => true])
        ->assertOk()->json('lead_id');
    expect($leadId)->not->toBeNull();
    $lead = collect($this->getJson('/api/crm/leads?filter[status]=LOST')->assertOk()->json('rows'))->firstWhere('id', $leadId);
    expect($lead)->toMatchArray(['full_name' => 'Umm Lara', 'status' => 'LOST', 'lost_reason' => 'Moved to another centre'])
        ->and($lead['interested_in'])->toContain('Lara');

    // Without asking for it, no lead.
    $other = $this->postJson('/api/guardians', ['full_name' => 'Abu Omar', 'whatsapp_phone' => '+201000000778'])->assertCreated()->json('guardianId');
    $this->deleteJson("/api/guardians/{$other}", ['reason' => 'Done'])->assertOk()->assertJsonPath('lead_id', null);
});

it('books a lead\'s trial with the clock the lead lives on', function () {
    $id = $this->postJson("/api/crm/leads/{$this->lead}/trial", [
        'teacher_id' => $this->teacher,
        'local_datetime' => '2026-06-16 17:00',
        'student_timezone' => 'Asia/Kuwait',
        'duration_minutes' => 30,
    ])->assertCreated()->json('trialId');

    $this->asAcademy($this->academy);
    expect(DB::table('trials')->where('id', $id)->value('student_timezone'))->toBe('Asia/Kuwait');
});

it('assigns a shared contact only once, checks the team and records the handoff', function () {
    $url = "/api/crm/leads/{$this->lead}";
    $team = $this->getJson('/api/crm/workspace')->assertOk()->json('team');
    expect($team)->toHaveKey($this->owner->id);
    $this->postJson("$url/assign", ['version' => 0, 'assignee_id' => $this->teacher])->assertUnprocessable();
    $this->postJson("$url/assign", ['version' => 0, 'assignee_id' => $this->owner->id])->assertOk();
    $this->postJson("$url/assign", ['version' => 0, 'assignee_id' => null])->assertConflict();
    $this->postJson("$url/follow-up", ['version' => 0, 'result' => 'NO_REPLY'])->assertConflict();
    $this->getJson('/api/crm/leads?filter[assignee]=none')->assertOk()->assertJsonPath('total', 0);
    $this->postJson("$url/assign", ['version' => 1, 'assignee_id' => null])->assertOk();
    $detail = $this->getJson($url)->assertOk()->json();
    expect($detail['lead']['assignee_id'])->toBeNull();
    expect(collect($detail['activities'])->where('meta.event', 'ASSIGNED'))->toHaveCount(2);
});

it('keeps payment visible after enrolment until confirmation and preserves a no-reply', function () {
    $url = "/api/crm/leads/{$this->lead}";
    $this->postJson("$url/follow-up", ['version' => 0, 'result' => 'PENDING', 'quote_minor' => 32500, 'quote_currency' => 'EGP'])->assertOk();
    $this->postJson("$url/follow-up", ['version' => 1, 'result' => 'NO_REPLY', 'note' => 'Second attempt'])->assertOk();
    $this->getJson($url)->assertJsonPath('lead.payment_state', 'PENDING')->assertJsonPath('lead.next_action', 'PAYMENT')
        ->assertJsonPath('lead.follow_up_at', '2026-05-16');
    $id = $this->postJson('/api/students', ['full_name' => 'Sara', 'guardian_id' => $this->guardian, 'status' => 'REGULAR'])->assertCreated()->json('studentId');
    $this->postJson("$url/convert", ['student_id' => $id])->assertOk();
    $this->getJson('/api/crm/leads?filter[due]=upcoming&filter[payment]=PENDING')->assertOk()->assertJsonPath('total', 1);
    $this->postJson("$url/follow-up", ['version' => 3, 'result' => 'CONFIRMED'])->assertOk();
    $this->getJson('/api/crm/leads?filter[due]=open')->assertOk()->assertJsonPath('total', 0);
    $this->getJson($url)->assertJsonPath('lead.payment_state', 'CONFIRMED')->assertJsonPath('lead.follow_up_at', null);
});

it('schedules trial changes and no-shows in academy time and honours configured delays', function () {
    $url = "/api/crm/leads/{$this->lead}";
    $this->patchJson('/api/crm/workspace', ['after' => 30, 'before' => 90, 'retry' => 100, 'payment' => 500])->assertOk();
    $id = $this->postJson("$url/trial", ['teacher_id' => $this->teacher, 'local_datetime' => '2026-06-16 17:00', 'duration_minutes' => 30])->assertCreated()->json('trialId');
    $this->getJson($url)->assertJsonPath('lead.follow_up_time', '15:30');
    $this->patchJson("/api/trials/$id", ['status' => 'NO_SHOW'])->assertOk();
    $this->getJson($url)->assertJsonPath('lead.next_action', 'REBOOK');
    $this->getJson('/api/crm/leads?filter[due]=today&sort=follow_up,time')->assertOk()->assertJsonPath('buckets.today', 1);
    Carbon::setTestNow('2026-05-15 06:02:00');
    $this->getJson('/api/crm/leads?filter[due]=overdue')->assertOk()->assertJsonPath('total', 1);
    $this->patchJson("/api/trials/$id", ['status' => 'COMPLETED'])->assertOk();
    $this->getJson($url)->assertJsonPath('lead.next_action', 'TRIAL_FEEDBACK')->assertJsonPath('lead.follow_up_time', '18:00');
});

it('blocks duplicate WhatsApp contacts and past dates, without forcing phone numbers', function () {
    $this->postJson('/api/crm/leads', ['full_name' => 'Another', 'source' => 'WHATSAPP', 'whatsapp_phone' => '00 20 111 222 3334'])->assertUnprocessable();
    $this->postJson("/api/crm/leads/{$this->lead}/follow-up", ['version' => 0, 'result' => 'NO_REPLY', 'due' => '2025-01-01T12:00'])->assertUnprocessable();
    $this->getJson('/api/crm/leads?filter[due]=open')->assertOk()->assertJsonPath('total', 1);
});

it('lets a delegated sales rep work the queue but not take over a teammate or configure timing', function () {
    $this->asAcademy($this->academy);
    $roleId = (string) Str::uuid();
    $role = 'CR_'.str_replace('-', '', $roleId);
    DB::table('academy_roles')->insert([
        'id' => $roleId, 'academy_id' => $this->academy, 'code' => $role, 'name' => 'Sales', 'is_active' => true,
    ]);
    foreach (['crm.read', 'crm.manage'] as $permission) {
        DB::table('academy_role_permissions')->insert([
            'academy_id' => $this->academy, 'role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('code', $permission)->value('id'),
        ]);
    }
    $rep = $this->makeUser($this->academy, $role);
    $this->clearTenantContext();
    Sanctum::actingAs($rep);
    $url = "/api/crm/leads/{$this->lead}";
    $this->getJson('/api/crm/workspace')->assertOk()->assertJsonPath("team.{$rep->id}", $rep->full_name);
    $this->postJson("$url/assign", ['version' => 0, 'assignee_id' => $rep->id])->assertOk();
    $this->postJson("$url/follow-up", ['version' => 1, 'result' => 'INTERESTED', 'next_action' => 'DECISION'])->assertOk();
    $this->postJson("$url/assign", ['version' => 2, 'assignee_id' => $this->owner->id])->assertOk();
    $this->postJson("$url/assign", ['version' => 3, 'assignee_id' => $rep->id])->assertForbidden();
    $this->postJson("$url/follow-up", ['version' => 3, 'result' => 'LATER'])->assertConflict();
    $this->patchJson('/api/crm/workspace', ['retry' => 1, 'before' => 1, 'after' => 1, 'payment' => 1])->assertForbidden();
});

it('keeps the no-date bucket for legacy data and filters it by student and agent', function () {
    $this->asAcademy($this->academy);
    DB::table('crm_leads')->where('id', $this->lead)->update(['follow_up_at' => null, 'follow_up_time' => null, 'prospect_name' => 'عمر']);
    $this->clearTenantContext();
    $this->getJson('/api/crm/leads?filter[due]=unscheduled&filter[assignee]=none&search='.urlencode('عمر'))
        ->assertOk()->assertJsonPath('total', 1)->assertJsonPath('buckets.unscheduled', 1);
    $this->getJson('/api/crm/leads?filter[due]=open&sort=follow_up,time,created_at')
        ->assertOk()->assertJsonPath('rows.0.id', $this->lead);
});

it('separates internal notes from contact results in the queue and profile', function () {
    $url = "/api/crm/leads/{$this->lead}";
    $this->postJson("$url/notes", ['body' => 'First request'])->assertCreated();
    $this->getJson('/api/crm/leads')->assertOk()->assertJsonPath('rows.0.last_contact_at', null)->assertJsonPath('rows.0.last_note', 'First request');
    $this->postJson("$url/follow-up", ['version' => 0, 'result' => 'NO_REPLY'])->assertOk();
    $this->patchJson($url, ['prospect_age' => 121])->assertUnprocessable();
    $this->patchJson($url, ['prospect_age' => 8])->assertOk();
    foreach ([['/api/crm/leads', 'rows.0'], [$url, 'lead']] as [$route,$key]) {
        $this->getJson($route)->assertOk()->assertJsonPath("$key.last_contact_by", $this->owner->full_name)->assertJsonPath("$key.last_note", 'First request')->assertJsonPath("$key.last_result", 'NO_REPLY')->assertJsonPath("$key.prospect_age", 8);
    }
});
