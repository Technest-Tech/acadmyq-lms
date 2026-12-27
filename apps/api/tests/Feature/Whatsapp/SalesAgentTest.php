<?php

declare(strict_types=1);

use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Crm\SalesAgent;
use App\Services\ModuleBilling;
use Carbon\CarbonImmutable;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * مساعد المبيعات (part of `whatsapp.desks`): Claude following the sales desk up from the owner's
 * written instructions. Claude here is a script of tool calls; what is under test is everything
 * around its judgement: when it is asked to look, what it is shown, what each tool really does,
 * the limits it cannot talk its way around, and whose name an approved change is made under.
 * The clock starts at 15:00 in Cairo (13:00 UTC).
 */
final class ScriptedClaude implements Claude
{
    /** @var list<list<array{0: string, 1: array<string, mixed>}>|Throwable> one entry per call */
    public array $turns = [];

    /** @var list<array{brief: string, results: list<array{content: string, isError: bool}>, tools: list<string>}> */
    public array $calls = [];

    /** @var array<string, string> a lead's name → the handle Claude was shown for it; a script says "@Amal" */
    public array $handles = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false): ClaudeReply
    {
        $last = end($messages)['content'];
        $this->calls[] = [
            'brief' => (string) $messages[0]['content'],
            'results' => is_array($last) ? array_map(fn (array $r): array => ['content' => (string) $r['content'], 'isError' => (bool) $r['isError']], $last) : [],
            'tools' => array_column($tools, 'name'),
        ];
        $seen = end($this->calls);
        preg_match_all('/\[(L\d+)\] ([A-Za-z]+)/', $seen['brief']."\n".implode("\n", array_column($seen['results'], 'content')), $m);
        $this->handles = [...$this->handles, ...array_combine($m[2], $m[1])];
        $next = array_shift($this->turns) ?? [['finish', ['summary' => 'لا جديد']]];
        if ($next instanceof Throwable) {
            throw $next;
        }
        $calls = [];
        foreach ($next as $i => [$name, $input]) {
            array_walk_recursive($input, function (mixed &$v): void {
                if (is_string($v) && str_starts_with($v, '@')) {
                    $v = $this->handles[substr($v, 1)] ?? $v;
                }
            });
            $calls[] = ['id' => 'call_'.count($this->calls).'_'.$i, 'name' => $name, 'input' => $input];
        }

        return new ClaudeReply('tool_use', [['type' => 'text', 'text' => '']], '', $calls, 4000, 200);
    }
}

beforeEach(function () {
    Carbon::setTestNow('2026-11-03 13:00:00');
    config()->set('services.whatsapp_gateway.webhook_secret', 'webhook-secret-for-tests');
    config()->set('services.whatsapp_gateway.base_url', 'http://gateway.test');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: [
        'timezone' => 'Africa/Cairo', 'default_currency' => 'EGP',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ], modules: ['MANAGEMENT', 'WHATSAPP']);
    giveWhatsAppToken($this->academy, 'tok-own');
    agentFeature(true);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-agent@test.local', 'full_name' => 'Ahmed']);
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
    $this->mai = $this->makeUser($this->academy, $role, ['email' => 'mai-agent@test.local', 'full_name' => 'Mai']);
    $this->asmaa = $this->makeUser($this->academy, $role, ['email' => 'asmaa-agent@test.local', 'full_name' => 'Asmaa']);
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('users')->where('id', $this->mai->id)->update(['phone' => '+201222222222']);
    DB::table('crm_settings')->upsert([['academy_id' => $this->academy, 'delays' => '{}', 'inbox' => json_encode(['ai' => false, 'alerts' => false, 'report' => false])]], ['academy_id'], ['inbox']);
    $this->clearTenantContext();

    $this->sent = [];      // every message handed to the gateway: token, to, text
    $this->created = [];   // sessions the gateway was asked to make
    $this->watched = [];   // what each number was told to listen in: token → jids
    $this->offline = false; // the sales number cannot send
    $token = fn (HttpRequest $r): string => str_replace('Bearer ', '', (string) ($r->header('Authorization')[0] ?? ''));
    Http::fake([
        'gateway.test/sessions' => function (HttpRequest $r) {
            $this->created = [...$this->created, $r->data()];

            return Http::response(['sessionId' => 'agent-sess-'.count($this->created), 'token' => 'tok-line-'.count($this->created)], 201);
        },
        'gateway.test/sessions/*/qr' => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR'], 200),
        'gateway.test/sessions/*' => Http::response(['ok' => true], 200),
        '*/api/status' => Http::response(['status' => 'CONNECTED', 'queueDepth' => 0, 'sentToday' => 0, 'dailyCap' => 500], 200),
        '*/api/groups' => Http::response(['groups' => [['id' => '200-2@g.us', 'subject' => 'Sales team', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true]]], 200),
        '*/api/messages/*' => Http::response(['state' => 'sent'], 200),
        '*/api/watched-groups' => function (HttpRequest $r) use ($token) {
            $this->watched = [...$this->watched, [$token($r), $r['jids']]];

            return Http::response(['jids' => $r['jids']], 200);
        },
        '*/api/send-message' => function (HttpRequest $r) use ($token) {
            if ($this->offline) {
                return Http::response(['error' => 'offline'], 503);
            }
            $this->sent = [...$this->sent, ['token' => $token($r), 'to' => (string) $r['to'], 'text' => (string) $r['text']]];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
    ]);
    $this->claude = new ScriptedClaude;
    app()->instance(Claude::class, $this->claude);
    Sanctum::actingAs($this->owner);

    // The sales desk: its own number, linked, and its team's group.
    $this->line = $this->postJson('/api/whatsapp-desks/numbers', ['kind' => 'SEND', 'name' => 'رقم المبيعات'])->assertCreated()->json('id');
    $this->postJson("/api/whatsapp-desks/numbers/SEND/{$this->line}/connect")->assertOk();
    agentHook('connection.update', ['lineId' => $this->line, 'state' => 'CONNECTED', 'phoneJid' => '201555000111:3@s.whatsapp.net']);
    $this->putJson('/api/whatsapp-desks/SALES', ['send_line_id' => $this->line])->assertOk();
    $this->group = $this->postJson('/api/whatsapp-desks/SALES/targets', ['type' => 'group', 'jid' => '200-2@g.us', 'events' => [], 'notices' => []])->assertCreated()->json('target.id');

    $this->amal = agentLead('Amal', '+201112223334', ['assignee_id' => $this->mai->id]);
});

afterEach(fn () => Carbon::setTestNow());

function agentFeature(bool $on): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    app(ModuleBilling::class)->setDisabledFeatures(test()->academy, 'WHATSAPP', [], $on ? ['whatsapp.desks'] : []);
    test()->clearTenantContext();
}

function agentHook(string $event, array $data, string $sessionId = 'agent-sess-1'): void
{
    test()->clearTenantContext();
    $body = json_encode(['event' => $event, 'academyId' => test()->academy, 'sessionId' => $sessionId, 'data' => $data]);
    test()->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
    ], $body)->assertOk();
    Sanctum::actingAs(test()->owner);
}

/** Save the assistant's choices on the sales desk. */
function agentSet(array $over = []): void
{
    test()->putJson('/api/whatsapp-desks/SALES', ['send_line_id' => test()->line, 'agent' => $over + [
        'enabled' => true, 'mode' => 'LIVE', 'acts' => true, 'every_minutes' => 30, 'group_id' => test()->group, 'per_day' => 25, 'per_person_daily' => 6,
    ]])->assertOk();
}

/** The same, with no number chosen for the desk: the academy's own. */
function agentSetOwn(array $over = []): void
{
    test()->putJson('/api/whatsapp-desks/SALES', ['send_line_id' => null, 'agent' => $over + [
        'enabled' => true, 'mode' => 'LIVE', 'acts' => true, 'every_minutes' => 30, 'group_id' => test()->group, 'per_day' => 25, 'per_person_daily' => 6,
    ]])->assertOk();
}

function agentOwn(string $status): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    DB::table('academy_automation_settings')->where('academy_id', test()->academy)->update(['wasender_session_status' => $status]);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);
}

function agentLead(string $name, string $phone, array $over = []): string
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $id = (string) Str::uuid();
    DB::table('crm_leads')->insert($over + [
        'id' => $id, 'academy_id' => test()->academy, 'full_name' => $name, 'whatsapp_phone' => $phone, 'source' => 'WHATSAPP', 'status' => 'NEW',
        'created_by' => test()->owner->id, 'next_action' => 'REPLY',
    ]);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $id;
}

/** What Claude does on its next call: a list of [tool, input]. */
function agentWill(array ...$calls): void
{
    $claude = test()->claude;
    $claude->turns[] = $calls;
}

function agentSweep(string $at = '2026-11-03 13:01:00'): array
{
    Carbon::setTestNow($at);
    test()->clearTenantContext();
    $done = app(InboxAlerts::class)->sweep(CarbonImmutable::parse($at.'+00'));
    Sanctum::actingAs(test()->owner);

    return $done[test()->academy] ?? [];
}

function agentRows(string $table, array $where = []): Collection
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->orderBy($table === 'crm_agent_runs' ? 'started_at' : 'created_at')->orderBy('id')->get();
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $rows;
}

function agentLeadRow(string $id): object
{
    return agentRows('crm_leads', ['id' => $id])->sole();
}

/** A text typed on the sales group, as the gateway reports it on the sales number. */
function agentTeamSays(string $text, string $id, ?string $phone = '201222222222', ?string $quoted = null, string $at = '2026-11-03T13:10:00Z', string $group = '200-2@g.us'): void
{
    if (CarbonImmutable::parse($at)->greaterThan(CarbonImmutable::now())) {
        Carbon::setTestNow(CarbonImmutable::parse($at));
    }
    agentHook('message.inbound', ['lineId' => test()->line, 'msgId' => $id, 'group' => $group, 'text' => $text, 'from' => $phone ?? '', 'name' => 'Mai', 'quoted' => $quoted, 'sentAt' => $at]);
}

function agentScreen(): array
{
    return collect(test()->getJson('/api/whatsapp-desks')->assertOk()->json('desks'))->firstWhere('desk', 'SALES')['agent'];
}

// ── what it is shown, and the dry run ────────────────────────────────────────

it('shows Claude the desk and the owner\'s instructions, and in a dry run sends and changes nothing', function () {
    agentSet(['mode' => 'DRY', 'group_id' => null, 'instructions' => "أي عميل جديد نبّه مي فورًا.\nما تبعتش بعد ٩ بالليل."]);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(
        ['say', ['text' => 'مي، أمل كتبت ولسه محدش رد عليها.', 'leads' => ['L1'], 'people' => ['U3'], 'why' => 'عميل جديد']],
        ['plan', ['lead' => 'L1', 'due' => '2026-11-04T11:00', 'why' => 'متابعة بكرة']],
        ['result', ['lead' => 'L1', 'result' => 'CONTACTED', 'why' => 'ردت']],
    );
    agentWill(['finish', ['summary' => 'عميلة واحدة جديدة، نبهت مي.']]);

    expect(agentSweep())->toMatchArray(['agent' => 'PASS']);

    $brief = $this->claude->calls[0]['brief'];
    expect($brief)->toContain('DRY RUN')->toContain('[L1] Amal')->toContain('stage NEW')->toContain('owner Mai')
        ->toContain('Mai')->toContain('Asmaa')->toContain('Ahmed')
        ->toContain('أي عميل جديد نبّه مي فورًا')->toContain('2026-11-03 Tuesday 15:01')->toContain('Working hours 10:00–22:00');
    // The details it asked for came back before it spoke.
    expect($this->claude->calls[1]['results'][0])->isError->toBeFalse();
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('Amal')->toContain('+201112223334');
    // It has no tool for what it must never do.
    expect($this->claude->calls[0]['tools'])->toBe(['lead_details', 'find_leads', 'say', 'note', 'plan', 'result', 'propose', 'act_for', 'decline', 'teachers', 'finish']);

    expect($this->sent)->toBe([]);
    expect(agentLeadRow($this->amal))->status->toBe('NEW')->follow_up_at->toBeNull();
    expect(agentRows('crm_agent_actions')->pluck('status', 'kind')->all())->toBe(['SAY' => 'DRY', 'PLAN' => 'DRY', 'RESULT' => 'DRY']);
    expect(agentRows('crm_agent_runs')->sole())->status->toBe('OK')->mode->toBe('DRY')->summary->toBe('عميلة واحدة جديدة، نبهت مي.');
    expect(agentRows('ai_usage')->pluck('feature')->unique()->all())->toBe(['sales_agent']);

    $screen = agentScreen();
    expect($screen)->toMatchArray(['enabled' => true, 'mode' => 'DRY', 'blocked' => null, 'instructions' => "أي عميل جديد نبّه مي فورًا.\nما تبعتش بعد ٩ بالليل."]);
    expect($screen['last_run'])->toMatchArray(['status' => 'OK', 'mode' => 'DRY', 'summary' => 'عميلة واحدة جديدة، نبهت مي.']);
    expect(collect($screen['log'])->firstWhere('kind', 'SAY'))->toMatchArray(['status' => 'DRY', 'text' => 'مي، أمل كتبت ولسه محدش رد عليها.', 'reason' => 'عميل جديد', 'people' => ['Mai']]);
    expect(collect($screen['log'])->firstWhere('kind', 'SAY')['leads'][0])->toMatchArray(['id' => $this->amal, 'name' => 'Amal']);
});

it('starts from the default instructions, and gives them back when the owner clears his own', function () {
    agentSet(['mode' => 'DRY']);
    expect(agentScreen()['instructions'])->toBe(SalesAgent::defaultInstructions())->toContain('متابعة فات ميعادها');
    agentSweep();
    expect($this->claude->calls[0]['brief'])->toContain('متابعة فات ميعادها');

    // His own text stays when a later save does not carry it (the switch, the limits).
    agentSet(['mode' => 'DRY', 'instructions' => 'نبّه مي بس.']);
    agentSet(['mode' => 'DRY', 'per_day' => 10]);
    expect(agentScreen())->toMatchArray(['instructions' => 'نبّه مي بس.', 'per_day' => 10]);

    agentSet(['mode' => 'DRY', 'instructions' => '   ']);
    expect(agentScreen()['instructions'])->toBe(SalesAgent::defaultInstructions());
});

// ── live: talking, and the CRM by itself ─────────────────────────────────────

it('posts on the team\'s group from the sales number and keeps the lead\'s record, under its own name', function () {
    agentSet();
    expect($this->watched)->toContain(['tok-line-1', ['200-2@g.us']]);
    agentWill(
        ['say', ['text' => 'مي، أمل مستنية رد من بدري.', 'leads' => ['L1'], 'people' => ['U3'], 'why' => 'مستنية رد']],
        ['note', ['lead' => 'L1', 'text' => 'العميلة سألت عن مواعيد المساء.', 'why' => 'من المحادثة']],
        ['result', ['lead' => 'L1', 'result' => 'NO_REPLY', 'due' => '2026-11-04T12:30', 'note' => 'اتصلنا ومردتش', 'why' => 'مي قالت']],
    );
    agentSweep();

    expect($this->sent)->toBe([['token' => 'tok-line-1', 'to' => '200-2@g.us', 'text' => 'مي، أمل مستنية رد من بدري.']]);
    $lead = agentLeadRow($this->amal);
    expect($lead)->no_reply->toBeTrue()->follow_up_at->toBe('2026-11-04')->next_action->toBe('CONTACT')->assignee_id->toBe((string) $this->mai->id);
    expect(substr((string) $lead->follow_up_time, 0, 5))->toBe('12:30');
    $timeline = agentRows('crm_lead_activities', ['lead_id' => $this->amal]);
    expect($timeline->pluck('body')->filter()->values()->all())->toEqualCanonicalizing(['العميلة سألت عن مواعيد المساء.', 'اتصلنا ومردتش']);
    expect($timeline->pluck('created_by')->unique()->values()->all())->toBe([Inbox::SYSTEM_USER_ID]);
    expect(agentRows('crm_agent_actions')->pluck('status', 'kind')->all())->toBe(['SAY' => 'DONE', 'NOTE' => 'DONE', 'RESULT' => 'DONE']);
    expect(agentRows('crm_agent_actions', ['kind' => 'SAY'])->sole()->wa_id)->toBe('wamid.1');

    // The page shows the stage the assistant recorded.
    expect($this->getJson('/api/whatsapp-desks')->assertOk()->json('desks.0.agent.log.0.result'))->toBe('NO_REPLY');
});

it('moves a follow-up date and an interested lead, and leaves money and closed leads to people', function () {
    agentSet();
    $paying = agentLead('Dina', '+201112220001', ['status' => 'CONTACTED', 'payment_state' => 'PENDING', 'next_action' => 'PAYMENT']);
    $lost = agentLead('Hoda', '+201112220002', ['status' => 'LOST']);
    agentWill(['find_leads', ['query' => 'Hoda']]);
    agentWill(
        ['plan', ['lead' => '@Amal', 'due' => '2026-11-05T17:00', 'note' => 'قالت تكلمها الخميس', 'why' => 'x']],
        ['result', ['lead' => '@Amal', 'result' => 'INTERESTED', 'why' => 'x']],
        ['result', ['lead' => '@Dina', 'result' => 'CONTACTED', 'why' => 'x']],
        ['plan', ['lead' => '@Hoda', 'due' => '2026-11-05T17:00', 'why' => 'x']],
        ['plan', ['lead' => '@Amal', 'due' => '2026-11-01T17:00', 'why' => 'x']],
        ['plan', ['lead' => 'L9', 'due' => '2026-11-05T17:00', 'why' => 'x']],
    );
    agentSweep();

    expect($this->claude->calls[0]['brief'])->toContain('] Dina')->toContain('payment link sent')->not->toContain('Hoda');
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('] Hoda · +201112220002 · stage LOST');
    $results = collect($this->claude->calls[2]['results']);
    expect($results->pluck('isError')->all())->toBe([false, false, true, true, true, true]);
    expect($results[2]['content'])->toContain('payment in progress');
    expect($results[3]['content'])->toContain('closed');
    expect($results[4]['content'])->toContain('future');
    expect($results[5]['content'])->toContain('no lead L9');

    expect(agentLeadRow($this->amal))->status->toBe('INTERESTED')->follow_up_at->toBe('2026-11-05');
    expect(agentLeadRow($paying))->status->toBe('CONTACTED')->payment_state->toBe('PENDING');
    expect(agentLeadRow($lost))->status->toBe('LOST');
});

it('only talks when the owner lets it talk only', function () {
    agentSet(['acts' => false]);
    agentWill(
        ['plan', ['lead' => 'L1', 'due' => '2026-11-05T17:00', 'why' => 'x']],
        ['note', ['lead' => 'L1', 'text' => 'ملاحظة', 'why' => 'x']],
        ['propose', ['kind' => 'LOST', 'lead' => 'L1', 'text' => 'أقفل أمل؟', 'why' => 'x']],
        ['say', ['text' => 'مي، كلمي أمل.', 'leads' => ['L1'], 'people' => [], 'why' => 'x']],
    );
    agentSweep();

    expect(collect($this->claude->calls[1]['results'])->pluck('isError')->all())->toBe([true, true, true, false]);
    expect(agentLeadRow($this->amal)->follow_up_at)->toBeNull();
    expect($this->sent)->toHaveCount(1);

    // Not even on a rep's own word.
    agentTeamSays('اقفلوا أمل', 'T-1');
    agentWill(['act_for', ['message' => 'M1', 'kind' => 'LOST', 'lead' => 'L1']]);
    agentSweep('2026-11-03 13:11:00');
    expect(end($this->claude->calls)['results'][0])->toMatchArray(['isError' => true]);
    expect(agentLeadRow($this->amal)->status)->toBe('NEW');
});

it('keeps a message that could not be sent in the log, and tells Claude so', function () {
    agentSet();
    $this->offline = true;
    agentWill(['say', ['text' => 'مي، كلمي أمل.', 'leads' => ['L1'], 'people' => ['U3'], 'why' => 'x']]);
    agentSweep();

    expect($this->claude->calls[1]['results'][0])->toMatchArray(['isError' => true]);
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('could not be sent');
    expect(agentRows('crm_agent_actions')->sole())->kind->toBe('SAY')->status->toBe('FAILED');
    expect(collect(agentScreen()['log'])->sole()['status'])->toBe('FAILED');
});

// ── the limits ───────────────────────────────────────────────────────────────

it('will not nag: the same lead again too soon, one person too often, or more than the day allows', function () {
    agentSet(['per_person_daily' => 2, 'per_day' => 3, 'every_minutes' => 15]);
    $b = agentLead('Basma', '+201112220003', ['assignee_id' => $this->mai->id]);
    $c = agentLead('Carla', '+201112220004', ['assignee_id' => $this->asmaa->id]);
    $d = agentLead('Dalia', '+201112220005', ['assignee_id' => $this->asmaa->id]);
    agentWill(
        ['say', ['text' => 'مي: أمل', 'leads' => ['@Amal'], 'people' => ['U3'], 'why' => 'x']],
        ['say', ['text' => 'مي: أمل تاني', 'leads' => ['@Amal'], 'people' => ['U3'], 'why' => 'x']],          // same lead, minutes later
        ['say', ['text' => 'مي: بسمة', 'leads' => ['@Basma'], 'people' => ['U3'], 'why' => 'x']],
        ['say', ['text' => 'مي: للمرة التالتة', 'leads' => [], 'people' => ['U3'], 'why' => 'x']],                 // her third today
        ['say', ['text' => 'أسماء: كارلا', 'leads' => ['@Carla'], 'people' => ['U2'], 'why' => 'x']],
        ['say', ['text' => 'أسماء: داليا', 'leads' => ['@Dalia'], 'people' => ['U2'], 'why' => 'x']],           // the day's fourth
        ['note', ['lead' => '@Dalia', 'text' => 'ملاحظة', 'why' => 'x']],
    );
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep();

    $results = collect(end($this->claude->calls)['results']);
    expect($results->pluck('isError')->all())->toBe([false, true, false, true, false, true, false]);
    expect($results[1]['content'])->toContain('less than 45 minutes');
    expect($results[3]['content'])->toContain('Mai')->toContain('limit');
    expect($results[5]['content'])->toContain("day's limit");
    expect(array_column($this->sent, 'text'))->toBe(['مي: أمل', 'مي: بسمة', 'أسماء: كارلا']);
    expect(agentRows('crm_agent_actions', ['kind' => 'NOTE']))->toHaveCount(1);
});

// ── a person's yes ───────────────────────────────────────────────────────────

it('asks before closing a lead, and closes it under the name of the rep who said yes on the group', function () {
    agentSet();
    agentWill(['propose', ['kind' => 'LOST', 'lead' => 'L1', 'text' => 'مي، أمل مردتش ٣ مرات. أقفلها؟', 'reason' => 'لا ترد', 'why' => '٣ محاولات']]);
    agentSweep();

    expect($this->sent)->toHaveCount(1);
    expect(agentLeadRow($this->amal)->status)->toBe('NEW');
    $proposal = agentRows('crm_agent_actions')->sole();
    expect($proposal)->kind->toBe('PROPOSE')->status->toBe('PENDING')->wa_id->toBe('wamid.1');
    expect(agentScreen()['proposals'][0])->toMatchArray(['proposal' => 'LOST', 'status' => 'PENDING', 'text' => 'مي، أمل مردتش ٣ مرات. أقفلها؟']);

    // Mai answers on the group, as a reply to that message.
    agentTeamSays('تمام اقفليها', 'T-1', quoted: 'wamid.1');
    expect(agentRows('crm_agent_heard')->sole())->user_id->toBe((string) $this->mai->id)->quoted_wa_id->toBe('wamid.1')->handled_at->toBeNull();
    agentWill(['act_for', ['message' => 'M1', 'kind' => 'LOST', 'lead' => 'L1', 'proposal' => 'P1']]);
    agentWill(['say', ['text' => 'تم، قفلتها.', 'leads' => ['L1'], 'people' => [], 'reply_to' => 'M1', 'why' => 'رد']], ['finish', ['summary' => 'قفلت أمل بموافقة مي.']]);

    expect(agentSweep('2026-11-03 13:11:00'))->toMatchArray(['agent' => 'REPLY']);
    $brief = $this->claude->calls[2]['brief'];
    expect($brief)->toContain('[P1] LOST for L1')->toContain('[M1] 15:10 Mai (U3) (replying to your proposal P1 about L1')->toContain('تمام اقفليها');
    expect($this->claude->calls[3]['results'][0])->toMatchArray(['isError' => false, 'content' => "done, under Mai's name"]);

    expect(agentLeadRow($this->amal))->status->toBe('LOST')->lost_reason->toBe('لا ترد');
    $entry = agentRows('crm_lead_activities', ['lead_id' => $this->amal])->last();
    expect($entry->created_by)->toBe((string) $this->mai->id);
    expect(agentRows('crm_agent_actions', ['kind' => 'PROPOSE'])->sole())->status->toBe('APPROVED')->decided_by->toBe((string) $this->mai->id);
    expect(agentRows('crm_agent_heard')->sole()->handled_at)->not->toBeNull();
    // Its answer to her is not held back by "this lead was mentioned minutes ago".
    expect(array_column($this->sent, 'text'))->toBe(['مي، أمل مردتش ٣ مرات. أقفلها؟', 'تم، قفلتها.']);
    // The owner's session is the owner's again.
    $this->getJson('/api/whatsapp-desks')->assertOk();
});

it('does not take a yes from a number that is not staff, nor do what the page would refuse that person', function () {
    agentSet();
    // Amal is Mai's. A stranger on the group, then Asmaa (no phone on file), then Mai asking for what only a manager may.
    agentTeamSays('اقفلوا أمل', 'T-1', phone: '201999999999');
    agentWill(['act_for', ['message' => 'M1', 'kind' => 'LOST', 'lead' => 'L1', 'reason' => 'x']], ['act_for', ['message' => 'M7', 'kind' => 'LOST', 'lead' => 'L1']]);
    agentSweep('2026-11-03 13:11:00');
    expect($this->claude->calls[0]['brief'])->toContain('NOT a team member on file');
    expect(collect($this->claude->calls[1]['results'])->pluck('isError')->all())->toBe([true, true]);
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('not on file as a member of staff');
    expect(agentLeadRow($this->amal)->status)->toBe('NEW');

    // Asmaa's lead: Mai may not hand it to herself from the page, so not through the assistant either.
    $hers = agentLead('Carla', '+201112220004', ['assignee_id' => $this->asmaa->id, 'status' => 'CONTACTED']);
    agentTeamSays('حوّل كارلا ليا', 'T-2', at: '2026-11-03T13:20:00Z');
    agentWill(['find_leads', ['query' => 'Carla']]);
    agentWill(['act_for', ['message' => 'M1', 'kind' => 'REASSIGN', 'lead' => '@Carla', 'to' => 'U3']]);
    agentSweep('2026-11-03 13:21:00');
    $refusal = end($this->claude->calls)['results'][0];
    expect($refusal['isError'])->toBeTrue();
    expect($refusal['content'])->toContain('refused');
    expect(agentLeadRow($hers)->assignee_id)->toBe((string) $this->asmaa->id);
});

it('hands a lead over and books a trial when the rep herself asks for it on the group', function () {
    agentSet();
    agentTeamSays('احجز لأمل تجريبية بكرة ٥ مع مس نور وبعدين حوّلها لأسماء', 'T-1');
    agentWill(['teachers', []]);
    agentWill(
        ['act_for', ['message' => 'M1', 'kind' => 'TRIAL', 'lead' => 'L1', 'teacher' => 'T1', 'when' => '2026-11-04T17:00', 'minutes' => 30]],
        ['act_for', ['message' => 'M1', 'kind' => 'REASSIGN', 'lead' => 'L1', 'to' => 'U2']],
    );
    agentSweep('2026-11-03 13:11:00');

    expect($this->claude->calls[1]['results'][0]['content'])->toContain('[T1] Ms Noor');
    expect(collect($this->claude->calls[2]['results'])->pluck('isError')->all())->toBe([false, false]);
    $trial = agentRows('trials', ['lead_id' => $this->amal])->sole();
    expect($trial)->teacher_id->toBe($this->teacher)->status->toBe('SCHEDULED');
    expect(CarbonImmutable::parse($trial->scheduled_at_utc)->utc()->format('Y-m-d H:i'))->toBe('2026-11-04 15:00');
    expect(agentLeadRow($this->amal))->assignee_id->toBe((string) $this->asmaa->id)->status->toBe('TRIAL');
    expect(agentRows('crm_agent_actions', ['status' => 'APPROVED']))->toHaveCount(2);
});

it('lets the owner say yes or no to a proposal from the screen', function () {
    agentSet();
    $other = agentLead('Basma', '+201112220003', ['assignee_id' => $this->mai->id, 'status' => 'CONTACTED']);
    agentWill(
        ['propose', ['kind' => 'REASSIGN', 'lead' => '@Amal', 'to' => 'U2', 'text' => 'أنقل أمل لأسماء؟', 'why' => 'x']],
        ['propose', ['kind' => 'LOST', 'lead' => '@Basma', 'text' => 'أقفل بسمة؟', 'reason' => 'غير مهتمة', 'why' => 'x']],
        ['propose', ['kind' => 'LOST', 'lead' => '@Basma', 'text' => 'أقفل بسمة؟', 'why' => 'x']], // asked already
    );
    agentSweep();
    expect(end($this->claude->calls)['results'][2]['isError'])->toBeTrue();
    $proposals = collect(agentScreen()['proposals']);
    expect($proposals)->toHaveCount(2);

    $this->postJson('/api/whatsapp-desks/agent/proposals/'.$proposals->firstWhere('proposal', 'REASSIGN')['id'].'/decide', ['approve' => true])->assertOk();
    $this->postJson('/api/whatsapp-desks/agent/proposals/'.$proposals->firstWhere('proposal', 'LOST')['id'].'/decide', ['approve' => false])->assertOk();

    expect(agentLeadRow($this->amal)->assignee_id)->toBe((string) $this->asmaa->id);
    expect(agentLeadRow($other)->status)->toBe('CONTACTED');
    expect(agentRows('crm_agent_actions')->pluck('status')->all())->toEqualCanonicalizing(['APPROVED', 'DECLINED']);
    expect(agentScreen()['proposals'])->toBe([]);
    // Answered once.
    $this->postJson('/api/whatsapp-desks/agent/proposals/'.$proposals[0]['id'].'/decide', ['approve' => true])->assertNotFound();
});

it('forgets a proposal nobody answered in a day', function () {
    agentSet();
    agentWill(['propose', ['kind' => 'LOST', 'lead' => 'L1', 'text' => 'أقفل أمل؟', 'why' => 'x']]);
    agentSweep();
    agentSweep('2026-11-04 13:30:00');
    expect(agentRows('crm_agent_actions')->sole()->status)->toBe('EXPIRED');
    expect(end($this->claude->calls)['brief'])->toContain("YOUR PROPOSALS STILL WAITING FOR A YES:\n- none");
});

// ── when it looks ────────────────────────────────────────────────────────────

it('looks on its own clock, not at all at night, and not again while nothing has changed', function () {
    agentSet(['every_minutes' => 30]);
    agentSweep('2026-11-03 13:01:00');
    expect($this->claude->calls)->toHaveCount(1);
    // Too soon.
    agentSweep('2026-11-03 13:20:00');
    expect($this->claude->calls)->toHaveCount(1);
    // Time, but the picture is the same as half an hour ago: no call to Claude.
    agentSweep('2026-11-03 13:32:00');
    expect($this->claude->calls)->toHaveCount(1);
    expect(agentRows('crm_agent_runs'))->toHaveCount(2);
    // Something changed: a new lead.
    agentLead('Basma', '+201112220003');
    agentSweep('2026-11-03 13:40:00'); // too soon after the quiet look
    expect($this->claude->calls)->toHaveCount(1);
    agentSweep('2026-11-03 14:03:00');
    expect($this->claude->calls)->toHaveCount(2);
    expect(end($this->claude->calls)['brief'])->toContain('Basma');
    // Unchanged for a long while: it still looks once an hour, because waiting is itself news.
    agentSweep('2026-11-03 14:35:00');
    expect($this->claude->calls)->toHaveCount(2);
    agentSweep('2026-11-03 15:06:00');
    expect($this->claude->calls)->toHaveCount(3);

    // 23:30 in Cairo: closed.
    agentSweep('2026-11-03 21:30:00');
    expect($this->claude->calls)->toHaveCount(3);
    // "Look now" works at any hour, on the next sweep.
    $this->postJson('/api/whatsapp-desks/agent/run')->assertOk();
    expect(agentScreen()['run_requested'])->toBeTrue();
    expect(agentSweep('2026-11-03 21:31:00'))->toMatchArray(['agent' => 'MANUAL']);
    expect($this->claude->calls)->toHaveCount(4);
    expect(agentScreen()['run_requested'])->toBeFalse();
});

it('keeps what the team typed until a look could be had, and does not ask a model that is down every minute', function () {
    agentSet();
    agentSweep('2026-11-03 13:01:00');
    agentTeamSays('كلمت أمل وهتدفع الخميس', 'T-1', at: '2026-11-03T13:05:00Z');
    $claude = $this->claude;
    $claude->turns[] = new AiUnavailable('down');
    agentSweep('2026-11-03 13:06:00');
    expect(agentRows('crm_agent_runs')->last()->status)->toBe('UNAVAILABLE');
    expect(agentRows('crm_agent_heard')->sole()->handled_at)->toBeNull();
    agentSweep('2026-11-03 13:08:00');
    expect($this->claude->calls)->toHaveCount(2);

    agentWill(['note', ['lead' => 'L1', 'text' => 'مي كلمتها، هتدفع الخميس.', 'why' => 'رد مي']], ['plan', ['lead' => 'L1', 'due' => '2026-11-05T12:00', 'why' => 'الخميس']]);
    agentSweep('2026-11-03 13:12:00');
    expect($this->claude->calls)->toHaveCount(4); // its changes, then its closing word
    expect(end($this->claude->calls)['brief'])->toContain('كلمت أمل وهتدفع الخميس');
    expect(agentRows('crm_agent_heard')->sole()->handled_at)->not->toBeNull();
    expect(agentLeadRow($this->amal)->follow_up_at)->toBe('2026-11-05');
});

it('hears only its own group on the sales number, once, and nothing in a dry run', function () {
    agentSet();
    agentTeamSays('رسالة', 'T-1');
    agentTeamSays('رسالة', 'T-1');                                   // the same message again
    agentTeamSays('جروب تاني', 'T-2', group: '999-9@g.us');
    agentTeamSays('قديمة', 'T-3', at: '2026-11-03T10:00:00Z');       // replayed history
    expect(agentRows('crm_agent_heard')->pluck('wa_id')->all())->toBe(['T-1']);

    agentSet(['mode' => 'DRY']);
    expect(end($this->watched))->toBe(['tok-line-1', []]);
    agentTeamSays('في التجربة', 'T-4');
    expect(agentRows('crm_agent_heard'))->toHaveCount(1);
});

// ── the switch ───────────────────────────────────────────────────────────────

it('will not go live without a linked number and a group, and says which is missing', function () {
    agentSet(['group_id' => null]);
    expect(agentScreen()['blocked'])->toBe('NO_GROUP');
    $this->postJson('/api/whatsapp-desks/agent/run')->assertStatus(422);
    agentSweep();
    expect($this->claude->calls)->toBe([]);

    // No number chosen for the desk, and the academy's own is logged out: nothing to talk from.
    agentOwn('LOGGED_OUT');
    $this->watched = [];
    agentSetOwn();
    expect(agentScreen()['blocked'])->toBe('NO_NUMBER');
    expect($this->watched)->toBe([]);
    agentSweep('2026-11-03 13:40:00');
    expect($this->claude->calls)->toBe([]);

    // Somebody else's group is not a choice.
    $this->putJson('/api/whatsapp-desks/SALES', ['send_line_id' => $this->line, 'agent' => [
        'enabled' => true, 'mode' => 'LIVE', 'acts' => true, 'every_minutes' => 30, 'group_id' => (string) Str::uuid(), 'per_day' => 25, 'per_person_daily' => 6,
    ]])->assertStatus(422);
});

it('talks from the academy\'s own number when the owner chose no other, beside the WhatsApp assistant', function () {
    // The older assistant already listens in its own group on that number.
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('whatsapp_assistants')->insert(['academy_id' => $this->academy, 'group_jid' => '700-7@g.us', 'group_name' => 'المساعد', 'is_active' => true, 'replies_enabled' => true]);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    agentSetOwn();
    expect(agentScreen()['blocked'])->toBeNull();
    expect(end($this->watched))->toBe(['tok-own', ['700-7@g.us', '200-2@g.us']]);

    agentWill(['say', ['text' => 'مي، أمل مستنية رد', 'leads' => ['L1'], 'people' => ['U3'], 'why' => 'سألت من ساعة']]);
    agentSweep();
    expect(collect($this->sent)->pluck('token')->unique()->values()->all())->toBe(['tok-own']);
    // Said again at the look, and still both groups.
    expect(end($this->watched))->toBe(['tok-own', ['700-7@g.us', '200-2@g.us']]);

    // What the team types on that number is heard, only in the assistant's group.
    $says = fn (string $id, string $group) => agentHook('message.inbound', ['msgId' => $id, 'group' => $group, 'text' => 'كلمتها', 'from' => '201222222222', 'name' => 'Mai', 'sentAt' => '2026-11-03T13:01:00Z'], '');
    $says('O-1', '200-2@g.us');
    $says('O-2', '700-7@g.us');
    expect(agentRows('crm_agent_heard')->pluck('wa_id')->all())->toBe(['O-1']);

    // Given a number of its own, it moves there and the academy's number keeps only the older one.
    $this->watched = [];
    agentSet();
    expect($this->watched)->toBe([['tok-own', ['700-7@g.us']], ['tok-line-1', ['200-2@g.us']]]);
    $says('O-3', '200-2@g.us');
    expect(agentRows('crm_agent_heard'))->toHaveCount(1);
});

it('is off until switched on, and stops with the feature', function () {
    agentSweep();
    expect($this->claude->calls)->toBe([]);
    expect(agentScreen())->toMatchArray(['enabled' => false, 'mode' => 'DRY']);
    $desks = collect($this->getJson('/api/whatsapp-desks')->json('desks'));
    expect($desks->firstWhere('desk', 'PAYMENTS')['agent'])->toMatchArray(['enabled' => false, 'mode' => 'DRY', 'acts' => false]);
    $this->postJson('/api/whatsapp-desks/agent/run')->assertStatus(422);

    agentSet();
    agentFeature(false);
    Sanctum::actingAs($this->owner);
    agentTeamSays('رسالة', 'T-1');
    agentSweep('2026-11-03 13:40:00');
    expect($this->claude->calls)->toBe([]);
    expect($this->sent)->toBe([]);
});
