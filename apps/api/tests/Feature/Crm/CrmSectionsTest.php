<?php

declare(strict_types=1);

use App\Services\Crm\LeadReminders;
use Carbon\CarbonImmutable;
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
 * A sales desk with two sections (Alrayan: French and English). Each section sees its own leads,
 * the academy's site sends its leads in with everything it knows about them, and the academy's
 * WhatsApp number reminds each section's group who is waiting. The gateway is faked; the clock is
 * frozen at 06:00 UTC (09:00 in Cairo, summer time).
 */
beforeEach(function () {
    Carbon::setTestNow('2026-05-15 06:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP', 'timezone' => 'Africa/Cairo',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-sections@test.local']);

    $this->asAcademy($this->academy);
    $roleId = (string) Str::uuid();
    $role = 'CR_'.str_replace('-', '', $roleId);
    DB::table('academy_roles')->insert(['id' => $roleId, 'academy_id' => $this->academy, 'code' => $role, 'name' => 'Sales', 'is_active' => true]);
    foreach (['crm.read', 'crm.manage'] as $permission) {
        DB::table('academy_role_permissions')->insert([
            'academy_id' => $this->academy, 'role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('code', $permission)->value('id'),
        ]);
    }
    $this->french = $this->makeUser($this->academy, $role, ['email' => 'fr@test.local', 'full_name' => 'Mona French']);
    $this->english = $this->makeUser($this->academy, $role, ['email' => 'en@test.local', 'full_name' => 'Sara English']);
    $this->clearTenantContext();

    Sanctum::actingAs($this->owner);
    $this->putJson('/api/crm/workspace/team', [
        'departments' => [
            ['code' => 'fr', 'name' => 'القسم الفرنسي', 'members' => [$this->french->id], 'group_jid' => '111-1@g.us', 'group_name' => 'Sales FR'],
            ['code' => 'en', 'name' => 'القسم الإنجليزي', 'members' => [$this->english->id], 'group_jid' => '222-2@g.us', 'group_name' => 'Sales EN'],
        ],
        'reminders' => ['enabled' => true, 'times' => ['10:00', '15:00'], 'group_jid' => null, 'group_name' => null],
    ])->assertOk();

    $this->lead = fn (string $name, string $phone, ?string $department): string => $this->postJson('/api/crm/leads', [
        'full_name' => $name, 'whatsapp_phone' => $phone, 'source' => 'WHATSAPP', 'department' => $department,
    ])->assertCreated()->json('leadId');
    $this->fr = ($this->lead)('Amélie', '+33611111111', 'fr');
    $this->en = ($this->lead)('Emily', '+447911111111', 'en');
    $this->loose = ($this->lead)('No Section', '+201111111111', null);
});

afterEach(fn () => Carbon::setTestNow());

it('shows a section only its own leads, and the leads of no section', function () {
    Sanctum::actingAs($this->french);

    $names = collect($this->getJson('/api/crm/leads')->assertOk()->json('rows'))->pluck('full_name')->all();
    expect($names)->toContain('Amélie', 'No Section')->not->toContain('Emily');
    expect($this->getJson('/api/crm/leads/summary')->assertOk()->json('total'))->toBe(2);
    expect(collect($this->getJson('/api/crm/leads/board')->assertOk()->json('columns.NEW'))->pluck('full_name')->all())->not->toContain('Emily');

    $this->getJson("/api/crm/leads/{$this->en}")->assertNotFound();
    $this->patchJson("/api/crm/leads/{$this->en}", ['full_name' => 'Taken'])->assertNotFound();
    $this->postJson("/api/crm/leads/{$this->en}/notes", ['body' => 'hello'])->assertNotFound();
    $this->postJson("/api/crm/leads/{$this->en}/assign", ['version' => 0, 'assignee_id' => $this->french->id])->assertNotFound();
    $this->postJson("/api/crm/leads/{$this->en}/follow-up", ['version' => 0, 'result' => 'CONTACTED'])->assertNotFound();
    $this->deleteJson("/api/crm/leads/{$this->en}")->assertNotFound();

    $workspace = $this->getJson('/api/crm/workspace')->assertOk()->json();
    expect($workspace['my_departments'])->toBe(['fr']);
    expect(collect($workspace['departments'])->pluck('code')->all())->toBe(['fr', 'en']);
    expect($workspace['departments'][0])->not->toHaveKey('members');
    expect($workspace['reminders'])->toBeNull();
    expect(array_keys($workspace['team']))->toContain($this->french->id, $this->owner->id)->not->toContain($this->english->id);
});

it('files a lead a rep adds under her own section, and lets her pass one to the other section', function () {
    Sanctum::actingAs($this->french);
    $mine = $this->postJson('/api/crm/leads', ['full_name' => 'Chloé', 'source' => 'WHATSAPP'])->assertCreated()->json('leadId');
    $this->getJson("/api/crm/leads/{$mine}")->assertOk()->assertJsonPath('lead.department', 'fr');
    $this->postJson('/api/crm/leads', ['full_name' => 'Wrong', 'source' => 'WHATSAPP', 'department' => 'en'])->assertUnprocessable();

    // She takes it, then finds out the parent speaks English.
    $this->postJson("/api/crm/leads/{$mine}/assign", ['version' => 0, 'assignee_id' => $this->french->id])->assertOk();
    $this->patchJson("/api/crm/leads/{$mine}", ['department' => 'en'])->assertOk();
    $this->getJson("/api/crm/leads/{$mine}")->assertNotFound();

    Sanctum::actingAs($this->english);
    $this->getJson("/api/crm/leads/{$mine}")->assertOk()->assertJsonPath('lead.assignee_id', null);
    // A lead of her section cannot be handed to somebody outside it.
    $this->postJson("/api/crm/leads/{$mine}/assign", ['version' => 2, 'assignee_id' => $this->french->id])->assertUnprocessable();
    $this->postJson("/api/crm/leads/{$mine}/assign", ['version' => 2, 'assignee_id' => $this->english->id])->assertOk();
});

it('lets the owner see every section and filter by one, and frees the leads of a removed section', function () {
    $this->getJson('/api/crm/leads')->assertOk()->assertJsonPath('total', 3);
    $this->getJson('/api/crm/leads?filter[department]=en')->assertOk()->assertJsonPath('total', 1)->assertJsonPath('rows.0.full_name', 'Emily');
    $this->getJson('/api/crm/leads?filter[department]=none')->assertOk()->assertJsonPath('total', 1);

    Sanctum::actingAs($this->french);
    $this->putJson('/api/crm/workspace/team', ['departments' => [], 'reminders' => ['enabled' => false, 'times' => []]])->assertForbidden();
    $this->getJson('/api/crm/workspace/groups')->assertForbidden();

    Sanctum::actingAs($this->owner);
    $this->putJson('/api/crm/workspace/team', [
        'departments' => [['code' => 'fr', 'name' => 'FR', 'members' => [$this->french->id], 'group_jid' => null, 'group_name' => null]],
        'reminders' => ['enabled' => false, 'times' => ['09:00'], 'group_jid' => null, 'group_name' => null],
    ])->assertOk();
    $this->getJson("/api/crm/leads/{$this->en}")->assertOk()->assertJsonPath('lead.department', null);
});

it('takes a lead from the academy site with everything the site knows, once', function () {
    $key = makeWhatsAppApiKey($this->academy);
    $payload = [
        'ref' => 'alrayan:501', 'name' => 'Nadia Benali', 'phone' => '0033 6 12 34 56 78', 'lang' => 'FR',
        'age' => '7', 'program' => 'Coran enfants', 'for_whom' => 'child', 'slots' => 'soir', 'teacher_pref' => 'female',
        'page' => '/fr/cours-de-coran-en-ligne-pour-enfants/', 'channel' => 'paid_social', 'source' => 'Facebook', 'medium' => 'paid',
        'campaign' => 'FR | Enfants | Dec', 'ad' => 'Video 3', 'country' => 'FR', 'city' => 'Lyon', 'device' => 'mobile',
        'browser' => 'Safari', 'os' => 'iOS', 'details' => 'niveau: débutant',
    ];
    $headers = ['Authorization' => 'Bearer '.$key];

    $id = $this->postJson('/api/crm/v1/leads', $payload, $headers)->assertCreated()->assertJsonPath('result', 'created')->json('id');
    $this->postJson('/api/crm/v1/leads', $payload, $headers)->assertOk()->assertJsonPath('result', 'exists')->assertJsonPath('id', $id);
    $this->postJson('/api/crm/v1/leads', ['name' => 'No ref'], $headers)->assertUnprocessable();
    $this->postJson('/api/crm/v1/leads', $payload)->assertUnauthorized();

    Sanctum::actingAs($this->french);
    $lead = $this->getJson("/api/crm/leads/{$id}")->assertOk()->json('lead');
    expect($lead)->toMatchArray([
        'full_name' => 'Nadia Benali', 'whatsapp_phone' => '+33612345678', 'department' => 'fr', 'source' => 'FACEBOOK',
        'interested_in' => 'Coran enfants', 'prospect_age' => 7, 'status' => 'NEW', 'next_action' => 'REPLY', 'follow_up_at' => '2026-05-15',
    ]);
    expect($lead['intake'])->toMatchArray([
        'campaign' => 'FR | Enfants | Dec', 'ad' => 'Video 3', 'country' => 'FR', 'city' => 'Lyon', 'device' => 'mobile',
        'page' => '/fr/cours-de-coran-en-ligne-pour-enfants/', 'slots' => 'soir', 'teacher_pref' => 'female', 'details' => 'niveau: débutant',
    ]);
    Sanctum::actingAs($this->english);
    $this->getJson("/api/crm/leads/{$id}")->assertNotFound();
});

it('writes a second request from a known number on the lead it already has, and brings it back', function () {
    $this->patchJson("/api/crm/leads/{$this->fr}", ['status' => 'LOST', 'lost_reason' => 'price'])->assertOk();
    $key = makeWhatsAppApiKey($this->academy);

    $this->postJson('/api/crm/v1/leads', ['ref' => 'alrayan:777', 'name' => 'Amelie again', 'phone' => '+33611111111', 'campaign' => 'Retargeting'], ['Authorization' => 'Bearer '.$key])
        ->assertOk()->assertJsonPath('result', 'reopened')->assertJsonPath('id', $this->fr);

    Sanctum::actingAs($this->owner);
    $detail = $this->getJson("/api/crm/leads/{$this->fr}")->assertOk()->json();
    expect($detail['lead'])->toMatchArray(['status' => 'NEW', 'next_action' => 'REPLY', 'full_name' => 'Amélie']);
    expect($detail['lead']['intake']['campaign'])->toBe('Retargeting');
    expect(collect($detail['activities'])->pluck('body')->filter()->first())->toContain('Retargeting');
    $this->getJson('/api/crm/leads')->assertJsonPath('total', 3);
});

it('reminds each section in its own group about the leads it forgot, once per hour chosen', function () {
    giveWhatsAppToken($this->academy, 'tok-crm');
    $sent = [];
    Http::fake(['*/api/send-message' => function (HttpRequest $r) use (&$sent) {
        $sent[] = ['to' => $r['to'], 'text' => $r['text']];

        return Http::response(['data' => ['msgId' => 'wamid.'.count($sent)]], 200);
    }]);
    Sanctum::actingAs($this->owner);

    // 09:00 in Cairo: the French lead is sent a payment link, the English one says "later".
    $this->postJson("/api/crm/leads/{$this->fr}/assign", ['version' => 0, 'assignee_id' => $this->french->id])->assertOk();
    $this->postJson("/api/crm/leads/{$this->en}/assign", ['version' => 0, 'assignee_id' => $this->english->id])->assertOk();
    Sanctum::actingAs($this->french);
    $this->postJson("/api/crm/leads/{$this->fr}/follow-up", [
        'version' => 1, 'result' => 'PENDING', 'quote_minor' => 120000, 'quote_currency' => 'EGP', 'due' => '2026-05-15T09:30',
    ])->assertOk();
    Sanctum::actingAs($this->english);
    $this->postJson("/api/crm/leads/{$this->en}/follow-up", ['version' => 1, 'result' => 'LATER', 'next_action' => 'CONTACT', 'due' => '2026-05-15T09:45'])->assertOk();
    $this->clearTenantContext();

    $reminders = app(LeadReminders::class);
    // 09:59: not the hour yet.
    expect($reminders->runDue(CarbonImmutable::parse('2026-05-15 06:59:00')))->toBe([]);
    // 10:00: each section's group, its own lead only. The lead of no section has no group to go to.
    expect($reminders->runDue(CarbonImmutable::parse('2026-05-15 07:00:00')))->toBe([$this->academy => 2]);
    expect($reminders->runDue(CarbonImmutable::parse('2026-05-15 07:01:00')))->toBe([]);

    $byGroup = collect($sent)->keyBy('to');
    expect($byGroup->keys()->sort()->values()->all())->toBe(['111-1@g.us', '222-2@g.us']);
    expect($byGroup['111-1@g.us']['text'])
        ->toContain('القسم الفرنسي', 'اتبعتلهم رابط الدفع', 'Amélie', '1,200 EGP', 'مع Mona French')
        ->not->toContain('Emily', 'No Section');
    expect($byGroup['222-2@g.us']['text'])->toContain('قالوا هنرد عليكم', 'Emily', 'مع Sara English')->not->toContain('Amélie');

    // 15:00 is a new hour. Paid in the meantime: the French group has nothing to hear.
    Sanctum::actingAs($this->french);
    $this->postJson("/api/crm/leads/{$this->fr}/follow-up", ['version' => 2, 'result' => 'CONFIRMED', 'due' => '2026-05-16T10:00'])->assertOk();
    // Paid is handed to the office: out of the rep's follow-ups, listed as waiting to be enrolled.
    $this->getJson("/api/crm/leads/{$this->fr}")->assertJsonPath('lead.follow_up_at', null)->assertJsonPath('lead.next_action', null);
    expect(collect($this->getJson('/api/crm/leads?filter[due]=open')->assertOk()->json('data'))->pluck('id'))->not->toContain($this->fr);
    $this->getJson('/api/crm/leads?filter[payment]=CONFIRMED')->assertOk()->assertJsonPath('total', 1);
    $this->clearTenantContext();
    expect($reminders->runDue(CarbonImmutable::parse('2026-05-15 12:00:00')))->toBe([$this->academy => 1]);
    expect(end($sent)['to'])->toBe('222-2@g.us');
});

it('sends the general group the leads of no section, and sends nothing while switched off', function () {
    giveWhatsAppToken($this->academy, 'tok-crm');
    $sent = [];
    Http::fake(['*/api/send-message' => function (HttpRequest $r) use (&$sent) {
        $sent[] = ['to' => $r['to'], 'text' => $r['text']];

        return Http::response(['data' => ['msgId' => 'wamid.1']], 200);
    }]);
    $team = fn (bool $on) => $this->putJson('/api/crm/workspace/team', [
        'departments' => [['code' => 'fr', 'name' => 'القسم الفرنسي', 'members' => [$this->french->id], 'group_jid' => null, 'group_name' => null]],
        'reminders' => ['enabled' => $on, 'times' => ['10:00'], 'group_jid' => '333-3@g.us', 'group_name' => 'Sales'],
    ])->assertOk();

    $team(false);
    $this->clearTenantContext();
    expect(app(LeadReminders::class)->runDue(CarbonImmutable::parse('2026-05-15 07:00:00')))->toBe([]);

    Sanctum::actingAs($this->owner);
    $team(true);
    Carbon::setTestNow('2026-05-15 06:30:00');
    // "Send now" from the page: the three new leads nobody answered (the removed section's lead is no section's now).
    $this->postJson('/api/crm/workspace/reminders/send')->assertOk()->assertJson(['sent' => 1, 'groups' => 1, 'leads' => 3]);
    expect($sent[0]['to'])->toBe('333-3@g.us');
    expect($sent[0]['text'])->toContain('ليدز جديدة محدش رد عليها (3)', 'بدون مسؤول');
});

it('counts the four kinds of waiting, and keeps hand-set stages to the manager', function () {
    $this->postJson("/api/crm/leads/{$this->fr}/assign", ['version' => 0, 'assignee_id' => $this->owner->id])->assertOk();
    $this->postJson("/api/crm/leads/{$this->fr}/follow-up", ['version' => 1, 'result' => 'PENDING', 'quote_minor' => 90000, 'quote_currency' => 'EGP'])->assertOk();
    $this->postJson("/api/crm/leads/{$this->en}/assign", ['version' => 0, 'assignee_id' => $this->owner->id])->assertOk();
    $this->postJson("/api/crm/leads/{$this->en}/follow-up", ['version' => 1, 'result' => 'LATER'])->assertOk();

    $list = $this->getJson('/api/crm/leads?filter[due]=open')->assertOk()->json();
    expect($list['cases'])->toBe(['new' => 1, 'later' => 1, 'trial' => 0, 'payment' => 1]);
    $this->getJson('/api/crm/leads?filter[due]=open&filter[waiting]=payment')->assertOk()
        ->assertJsonPath('total', 1)->assertJsonPath('rows.0.full_name', 'Amélie');
    $this->getJson('/api/crm/leads?filter[due]=open&filter[waiting]=later')->assertOk()->assertJsonPath('rows.0.full_name', 'Emily');
    $this->getJson('/api/crm/leads?filter[due]=open&filter[waiting]=nonsense')->assertUnprocessable();

    Sanctum::actingAs($this->french);
    $this->patchJson("/api/crm/leads/{$this->loose}", ['status' => 'INTERESTED'])->assertForbidden();
    $this->patchJson("/api/crm/leads/{$this->loose}", ['full_name' => 'Renamed'])->assertOk();
    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/crm/leads/{$this->loose}", ['status' => 'INTERESTED'])->assertOk();
});

it('pays the rep the section commission when they confirm a payment, on their salary, once', function () {
    $this->putJson('/api/crm/workspace/team', [
        'departments' => [
            ['code' => 'fr', 'name' => 'القسم الفرنسي', 'members' => [$this->french->id], 'group_jid' => null, 'group_name' => null, 'commission_minor' => 15000],
            ['code' => 'en', 'name' => 'القسم الإنجليزي', 'members' => [$this->english->id], 'group_jid' => null, 'group_name' => null, 'commission_minor' => 10000],
        ],
        'reminders' => ['enabled' => false, 'times' => [], 'group_jid' => null, 'group_name' => null],
        'commission_minor' => 5000,
    ])->assertOk();
    $this->getJson('/api/crm/workspace')->assertJsonPath('departments.0.commission_minor', 15000)->assertJsonPath('commission_minor', 5000);

    // Mona is on the staff list, so her commission lands on her salary; Sara is not.
    $this->asAcademy($this->academy);
    $staffId = (string) Str::uuid();
    DB::table('staff')->insert(['id' => $staffId, 'academy_id' => $this->academy, 'user_id' => $this->french->id, 'full_name' => 'Mona French',
        'department' => 'OTHER', 'salary_minor' => 500000, 'currency' => 'EGP', 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);
    $this->clearTenantContext();

    $pay = function (object $rep, string $lead): void {
        Sanctum::actingAs($rep);
        $this->postJson("/api/crm/leads/{$lead}/assign", ['version' => 0, 'assignee_id' => $rep->id])->assertOk();
        $this->postJson("/api/crm/leads/{$lead}/follow-up", ['version' => 1, 'result' => 'PENDING', 'quote_minor' => 120000, 'quote_currency' => 'EGP'])->assertOk();
        $this->postJson("/api/crm/leads/{$lead}/follow-up", ['version' => 2, 'result' => 'CONFIRMED'])->assertOk();
    };
    $pay($this->french, $this->fr);
    $pay($this->french, $this->loose);
    $pay($this->english, $this->en);

    // A rep sees her own month; the reward is on her salary.
    Sanctum::actingAs($this->french);
    $mine = $this->getJson('/api/crm/workspace/commissions?year=2026&month=5')->assertOk()->json();
    expect($mine['can_void'])->toBeFalse();
    expect($mine['totals'])->toHaveCount(1);
    expect($mine['totals'][0])->toMatchArray(['rep_name' => 'Mona French', 'leads' => 2, 'amount_minor' => 20000, 'currency' => 'EGP']);
    expect(collect($mine['rows'])->pluck('on_salary')->unique()->all())->toBe([true]);

    Sanctum::actingAs($this->owner);
    $salary = collect($this->getJson('/api/staff-salaries?year=2026&month=5')->assertOk()->json('rows'))->firstWhere('id', $staffId);
    expect($salary['net_minor'])->toBe(520000);

    $all = $this->getJson('/api/crm/workspace/commissions?year=2026&month=5')->assertOk()->json();
    expect($all['can_void'])->toBeTrue();
    expect(collect($all['totals'])->pluck('amount_minor', 'rep_name')->all())->toBe(['Mona French' => 20000, 'Sara English' => 10000]);
    expect(collect($all['rows'])->firstWhere('lead_name', 'Emily')['on_salary'])->toBeFalse();

    // The owner takes one back: it leaves the report and the salary.
    $id = collect($all['rows'])->firstWhere('lead_name', 'No Section')['id'];
    Sanctum::actingAs($this->french);
    $this->deleteJson("/api/crm/workspace/commissions/{$id}")->assertForbidden();
    Sanctum::actingAs($this->owner);
    $this->deleteJson("/api/crm/workspace/commissions/{$id}")->assertOk();
    $salary = collect($this->getJson('/api/staff-salaries?year=2026&month=5')->assertOk()->json('rows'))->firstWhere('id', $staffId);
    expect($salary['net_minor'])->toBe(515000);
    expect($this->getJson('/api/crm/workspace/commissions?year=2026&month=5')->json('rows'))->toHaveCount(2);
});
