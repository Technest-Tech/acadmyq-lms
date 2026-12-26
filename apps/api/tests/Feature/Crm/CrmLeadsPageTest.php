<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The leads page: one list with a tab per stage, and one save after each call. What the rep picks
 * is the stage the page shows next. The clock is frozen at 06:00 UTC (09:00 in Cairo).
 */
beforeEach(function () {
    Carbon::setTestNow('2026-05-15 06:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP', 'timezone' => 'Africa/Cairo',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-page@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ms Noor']);

    $this->asAcademy($this->academy);
    $roleId = (string) Str::uuid();
    $role = 'CR_'.str_replace('-', '', $roleId);
    DB::table('academy_roles')->insert(['id' => $roleId, 'academy_id' => $this->academy, 'code' => $role, 'name' => 'Sales', 'is_active' => true]);
    foreach (['crm.read', 'crm.manage'] as $permission) {
        DB::table('academy_role_permissions')->insert([
            'academy_id' => $this->academy, 'role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('code', $permission)->value('id'),
        ]);
    }
    $this->rep = $this->makeUser($this->academy, $role, ['email' => 'rep-page@test.local', 'full_name' => 'Mona']);
    $this->other = $this->makeUser($this->academy, $role, ['email' => 'other-page@test.local', 'full_name' => 'Sara']);
    $this->clearTenantContext();

    Sanctum::actingAs($this->rep);
    $this->lead = $this->postJson('/api/crm/leads', ['full_name' => 'Amal', 'whatsapp_phone' => '+201112223334', 'source' => 'WHATSAPP'])
        ->assertCreated()->json('leadId');
    $this->url = "/api/crm/leads/{$this->lead}";

    /** Save on the lead as it is now, whoever is signed in. */
    $this->save = function (array $body, ?string $lead = null) {
        $url = '/api/crm/leads/'.($lead ?? $this->lead);
        $version = $this->getJson($url)->assertOk()->json('lead.work_version');

        return $this->postJson("$url/follow-up", ['version' => $version] + $body);
    };
    $this->show = fn (): array => $this->getJson($this->url)->assertOk()->json('lead');
    $this->book = fn (string $at, array $more = []) => $this->postJson("{$this->url}/trial", [
        'teacher_id' => $this->teacher, 'local_datetime' => $at, 'duration_minutes' => 30,
    ] + $more);
});

afterEach(fn () => Carbon::setTestNow());

it('shows the stage that was picked, on the list, its tabs and the lead', function () {
    expect(($this->show)())->toMatchArray(['stage' => 'NEW', 'assignee_id' => null]);

    foreach ([
        ['CONTACTED', 'CONTACTED'], ['NO_REPLY', 'NO_REPLY'], ['PENDING', 'PAYMENT'], ['CONTACTED', 'CONTACTED'], ['LOST', 'LOST'], ['CONTACTED', 'CONTACTED'],
    ] as [$pick, $stage]) {
        ($this->save)(['result' => $pick])->assertOk()->assertJsonPath('stage', $stage);
        expect(($this->show)()['stage'])->toBe($stage);
        $list = $this->getJson("/api/crm/leads?filter[stage]={$stage}")->assertOk();
        expect($list->json('rows.0.stage'))->toBe($stage)
            ->and($list->json("stages.{$stage}"))->toBe(1)
            ->and(array_sum($list->json('stages')))->toBe(1);
    }
    // The first rep to work it has it, and the row says who touched it last.
    expect(($this->show)())->toMatchArray(['assignee_id' => $this->rep->id, 'last_author' => 'Mona', 'lost_reason' => null]);
});

it('keeps the payment behind a call nobody answered', function () {
    ($this->save)(['result' => 'PENDING', 'quote_minor' => 32500, 'quote_currency' => 'EGP'])->assertOk();
    ($this->save)(['result' => 'NO_REPLY'])->assertOk()->assertJsonPath('stage', 'NO_REPLY');
    expect(($this->show)())->toMatchArray(['payment_state' => 'PENDING', 'next_action' => 'PAYMENT']);
    ($this->save)(['quote_minor' => 100, 'result' => 'PENDING'])->assertUnprocessable();
});

it('takes a date, takes it away, and fills in the desk\'s own delay when none is given', function () {
    ($this->save)(['result' => 'CONTACTED', 'due' => '2026-05-20T18:30'])->assertOk();
    expect(($this->show)())->toMatchArray(['follow_up_at' => '2026-05-20', 'follow_up_time' => '18:30']);

    // A date still to come is left alone by the next call; one that has passed is replaced.
    ($this->save)(['result' => 'NO_REPLY'])->assertOk();
    expect(($this->show)())->toMatchArray(['follow_up_at' => '2026-05-20', 'follow_up_time' => '18:30']);
    Carbon::setTestNow('2026-05-21 06:00:00');
    ($this->save)(['result' => 'NO_REPLY'])->assertOk();
    expect(($this->show)())->toMatchArray(['follow_up_at' => '2026-05-22', 'follow_up_time' => '09:00']);

    ($this->save)(['due' => null])->assertOk();
    expect(($this->show)())->toMatchArray(['follow_up_at' => null, 'stage' => 'NO_REPLY']);
    // Correcting the name does not bring a date back.
    $this->patchJson($this->url, ['full_name' => 'Amal S.'])->assertOk();
    expect(($this->show)()['follow_up_at'])->toBeNull();

    ($this->save)(['note' => 'Wants evenings'])->assertOk();
    expect(($this->show)())->toMatchArray(['last_note' => 'Wants evenings', 'stage' => 'NO_REPLY']);
    ($this->save)([])->assertUnprocessable();
    ($this->save)(['result' => 'CONTACTED', 'due' => '2026-05-21T08:00'])->assertUnprocessable();
    expect(($this->show)()['stage'])->toBe('NO_REPLY');
});

it('counts today\'s follow-ups apart from the requests nobody answered yet', function () {
    $list = fn (string $query = '') => $this->getJson('/api/crm/leads?'.$query)->assertOk();
    expect($list()->json('due'))->toBe(0);
    ($this->save)(['result' => 'CONTACTED', 'due' => '2026-05-15T18:00'])->assertOk();
    expect($list()->json('due'))->toBe(1)
        ->and($list('filter[due]=planned')->json('total'))->toBe(1)
        // The tab's number holds whichever tab is open.
        ->and($list('filter[stage]=LOST')->json('due'))->toBe(1);
    ($this->save)(['result' => 'CONTACTED', 'due' => '2026-05-16T18:00'])->assertOk();
    expect($list()->json('due'))->toBe(0);
    Carbon::setTestNow('2026-05-16 06:00:00');
    expect($list()->json('due'))->toBe(1);
});

it('confirms a payment straight away and hands the lead to the office', function () {
    ($this->save)(['result' => 'CONFIRMED'])->assertOk()->assertJsonPath('stage', 'SUBSCRIBED');
    expect(($this->show)())->toMatchArray(['payment_state' => 'CONFIRMED', 'follow_up_at' => null, 'converted_student_id' => null]);
    // From here a rep writes notes only.
    ($this->save)(['result' => 'CONTACTED'])->assertUnprocessable();
    ($this->save)(['note' => 'Paid by transfer'])->assertOk();
    expect(($this->show)()['stage'])->toBe('SUBSCRIBED');
});

it('lets a manager undo a payment confirmed by mistake, and its commission with it', function () {
    Sanctum::actingAs($this->owner);
    $this->putJson('/api/crm/workspace/team', ['departments' => [], 'commission_minor' => 5000, 'reminders' => ['enabled' => false, 'times' => []]])->assertOk();
    Sanctum::actingAs($this->rep);
    ($this->save)(['result' => 'CONFIRMED'])->assertOk();
    $this->asAcademy($this->academy);
    expect(DB::table('crm_commissions')->where('lead_id', $this->lead)->whereNull('voided_at')->count())->toBe(1);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    ($this->save)(['result' => 'PENDING'])->assertOk()->assertJsonPath('stage', 'PAYMENT');
    // The manager stepped in; the lead is still the rep's.
    expect(($this->show)())->toMatchArray(['payment_state' => 'PENDING', 'assignee_id' => $this->rep->id]);
    $this->asAcademy($this->academy);
    expect(DB::table('crm_commissions')->where('lead_id', $this->lead)->whereNull('voided_at')->count())->toBe(0);
});

it('lets only a manager book a trial for a lead that has paid, and takes the commission back', function () {
    Sanctum::actingAs($this->owner);
    $this->putJson('/api/crm/workspace/team', ['departments' => [], 'commission_minor' => 5000, 'reminders' => ['enabled' => false, 'times' => []]])->assertOk();
    Sanctum::actingAs($this->rep);
    ($this->save)(['result' => 'CONFIRMED'])->assertOk();
    ($this->book)('2026-05-16 17:00')->assertUnprocessable();
    expect(($this->show)()['stage'])->toBe('SUBSCRIBED');

    Sanctum::actingAs($this->owner);
    ($this->book)('2026-05-16 17:00')->assertCreated();
    expect(($this->show)())->toMatchArray(['stage' => 'TRIAL', 'payment_state' => null, 'assignee_id' => $this->rep->id]);
    $this->asAcademy($this->academy);
    expect(DB::table('crm_commissions')->where('lead_id', $this->lead)->whereNull('voided_at')->count())->toBe(0);
});

it('names the calls that are due, and the ones nobody answered, in the group reminder', function () {
    giveWhatsAppToken($this->academy, 'tok-page');
    $sent = [];
    Http::fake(['*/api/send-message' => function (HttpRequest $r) use (&$sent) {
        $sent[] = $r['text'];

        return Http::response(['data' => ['msgId' => 'wamid.1']], 200);
    }]);
    $silent = $this->postJson('/api/crm/leads', ['full_name' => 'Karim', 'source' => 'PHONE'])->assertCreated()->json('leadId');
    ($this->save)(['result' => 'CONTACTED', 'due' => '2026-05-15T09:30'])->assertOk();
    ($this->save)(['result' => 'NO_REPLY', 'due' => '2026-05-15T09:30'], $silent)->assertOk();

    Sanctum::actingAs($this->owner);
    $this->putJson('/api/crm/workspace/team', [
        'departments' => [], 'reminders' => ['enabled' => true, 'times' => ['10:00'], 'group_jid' => '333-3@g.us', 'group_name' => 'Sales'],
    ])->assertOk();
    Carbon::setTestNow('2026-05-15 07:00:00');
    $this->postJson('/api/crm/workspace/reminders/send')->assertOk()->assertJson(['sent' => 1, 'leads' => 2]);
    expect($sent[0])->toContain('اتكلمنا معاهم وميعاد متابعتهم عدى (1)', 'Amal', 'مردوش علينا ومحتاجين محاولة تانية (1)', 'Karim');
});

it('keeps a rep off a colleague\'s lead, until the colleague leaves the team', function () {
    ($this->save)(['result' => 'CONTACTED'])->assertOk();
    Sanctum::actingAs($this->other);
    ($this->save)(['result' => 'LOST'])->assertConflict();

    $this->asAcademy($this->academy);
    expect(DB::table('users')->where('id', $this->rep->id)->update(['is_active' => false]))->toBe(1);
    $this->clearTenantContext();
    ($this->save)(['result' => 'CONTACTED'])->assertOk();
    expect(($this->show)()['assignee_id'])->toBe($this->other->id);
});

it('moves a trial instead of adding a second one, and keeps the old one when the new is refused', function () {
    $live = function (): array {
        $this->asAcademy($this->academy);
        $rows = DB::table('trials')->where('lead_id', $this->lead)->where('status', 'SCHEDULED')->pluck('id')->all();
        $this->clearTenantContext();

        return $rows;
    };
    ($this->save)(['result' => 'PENDING'])->assertOk();
    $first = ($this->book)('2026-05-16 17:00')->assertCreated()->json('trialId');
    // The trial is where the lead stands now, not the payment asked for before it.
    expect(($this->show)())->toMatchArray(['stage' => 'TRIAL', 'payment_state' => null, 'assignee_id' => $this->rep->id]);

    $this->postJson("{$this->url}/trial", ['teacher_id' => (string) Str::uuid(), 'local_datetime' => '2026-05-17 17:00', 'duration_minutes' => 30, 'replace' => true])->assertUnprocessable();
    expect($live())->toBe([$first]);

    $second = ($this->book)('2026-05-17 17:00', ['replace' => true])->assertCreated()->json('trialId');
    expect($live())->toBe([$second]);
    expect(collect($this->getJson($this->url)->json('activities'))->where('type', 'TRIAL_BOOKED')->pluck('meta.moved')->sort()->values()->all())->toBe([false, true]);
});

it('marks the trial as attended from the lead, once it has started', function () {
    ($this->save)(['result' => 'TRIAL_DONE'])->assertUnprocessable();
    ($this->save)(['result' => 'TRIAL'])->assertUnprocessable();
    $trial = ($this->book)('2026-05-15 12:00')->assertCreated()->json('trialId');
    ($this->save)(['result' => 'TRIAL_DONE'])->assertUnprocessable();
    expect(($this->show)()['stage'])->toBe('TRIAL');
    // Nobody picked up; then they did, and the lesson is still on.
    ($this->save)(['result' => 'NO_REPLY'])->assertOk()->assertJsonPath('stage', 'NO_REPLY');
    ($this->save)(['result' => 'TRIAL'])->assertOk()->assertJsonPath('stage', 'TRIAL');
    expect(($this->show)())->toMatchArray(['next_action' => 'CONFIRM_TRIAL', 'follow_up_time' => '11:00']);

    Carbon::setTestNow('2026-05-15 09:40:00');
    // A call in between does not lose the trial.
    ($this->save)(['result' => 'CONTACTED'])->assertOk()->assertJsonPath('stage', 'CONTACTED');
    ($this->save)(['result' => 'TRIAL_DONE'])->assertOk()->assertJsonPath('stage', 'TRIAL_DONE');
    expect(($this->show)()['next_action'])->toBe('TRIAL_FEEDBACK');
    $this->asAcademy($this->academy);
    expect(DB::table('trials')->where('id', $trial)->value('status'))->toBe('COMPLETED');
});

it('writes down that WhatsApp or the phone was opened, once per attempt', function () {
    $this->postJson("{$this->url}/contact", ['via' => 'whatsapp'])->assertOk();
    $this->postJson("{$this->url}/contact", ['via' => 'whatsapp'])->assertOk();
    $this->postJson("{$this->url}/contact", ['via' => 'call'])->assertOk();
    $this->postJson("{$this->url}/contact", ['via' => 'pigeon'])->assertUnprocessable();
    $detail = $this->getJson($this->url)->assertOk()->json();
    expect(collect($detail['activities'])->where('meta.event', 'OPENED'))->toHaveCount(2)
        // Opening the chat says nothing about how it went.
        ->and($detail['lead'])->toMatchArray(['stage' => 'NEW', 'work_version' => 0, 'last_contact_at' => null, 'last_author' => 'Mona']);
    // Three minutes later it is another attempt.
    $this->asAcademy($this->academy);
    DB::table('crm_lead_activities')->where('lead_id', $this->lead)->update(['created_at' => '2026-05-15 05:57:00+00']);
    $this->clearTenantContext();
    $this->postJson("{$this->url}/contact", ['via' => 'call'])->assertOk();
    expect(collect($this->getJson($this->url)->json('activities'))->where('meta.event', 'OPENED'))->toHaveCount(3);
});

it('filters by the days a lead came in and by campaign, on the academy\'s clock', function () {
    $this->asAcademy($this->academy);
    // 22:30 UTC on the 13th is already the 14th in Cairo.
    DB::table('crm_leads')->where('id', $this->lead)->update([
        'created_at' => '2026-05-13 22:30:00+00', 'intake' => json_encode(['campaign' => 'Ramadan', 'city' => 'Paris']),
    ]);
    $this->clearTenantContext();
    $this->postJson('/api/crm/leads', ['full_name' => 'Today', 'source' => 'PHONE'])->assertCreated();
    $names = fn (string $query): array => array_column($this->getJson('/api/crm/leads?'.$query)->assertOk()->json('rows'), 'full_name');

    expect($names('filter[from]=2026-05-14&filter[to]=2026-05-14'))->toBe(['Amal'])
        ->and($names('filter[to]=2026-05-13'))->toBe([])
        ->and($names('filter[from]=2026-05-15'))->toBe(['Today'])
        ->and($names('filter[campaign]=Ramadan'))->toBe(['Amal'])
        ->and($names('search=paris'))->toBe(['Amal']);
    $this->getJson('/api/crm/leads')->assertJsonPath('campaigns.0.name', 'Ramadan')->assertJsonPath('campaigns.0.leads', 1);
    $this->getJson('/api/crm/leads?filter[stage]=WRONG')->assertUnprocessable();
});

it('keeps "no answer" until something else happens, for leads that were there before', function () {
    ($this->save)(['result' => 'NO_REPLY'])->assertOk();
    // What the migration does for them: read the last result back.
    $this->asAcademy($this->academy);
    DB::table('crm_leads')->where('id', $this->lead)->update(['no_reply' => false]);
    $this->clearTenantContext();
    expect((require database_path('migrations/2026_12_26_000001_crm_no_reply.php'))->fill())->toBe(1);
    expect(($this->show)()['stage'])->toBe('NO_REPLY');

    ($this->book)('2026-05-16 17:00')->assertCreated();
    expect(($this->show)()['stage'])->toBe('TRIAL');
});
