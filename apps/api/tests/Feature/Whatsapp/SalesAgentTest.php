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
use Illuminate\Testing\TestResponse;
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

    /** @var array<string, string> C1 / M1 → that line, in the look going on; a script says "#some word of it" */
    public array $said = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false): ClaudeReply
    {
        $last = end($messages)['content'];
        $this->calls[] = [
            'brief' => (string) $messages[0]['content'],
            'results' => is_array($last) ? array_map(fn (array $r): array => ['content' => (string) $r['content'], 'isError' => (bool) $r['isError']], $last) : [],
            'tools' => array_column($tools, 'name'),
        ];
        $seen = end($this->calls);
        $shown = $seen['brief']."\n".implode("\n", array_column($seen['results'], 'content'));
        preg_match_all('/\[(L\d+)\] ([A-Za-z]+)/', $shown, $m);
        $this->handles = [...$this->handles, ...array_combine($m[2], $m[1])];
        $this->said = is_array($last) ? $this->said : [];
        preg_match_all('/\[([CM]\d+)\] (.+)/u', $shown, $m);
        $this->said = [...$this->said, ...array_combine($m[1], $m[2])];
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
                if (is_string($v) && str_starts_with($v, '#')) {
                    $found = array_keys(array_filter($this->said, fn (string $line): bool => str_contains($line, substr($v, 1))));
                    $v = end($found) ?: $v;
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
    config()->set('ai.feature_models.sales_agent', 'claude-sonnet-5-6'); // the cheapest one may only talk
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

/**
 * A lead's conversation on the sales desk's read-only number, which the reps share.
 *
 * @param  list<array{0: 'in'|'out', 1: string, 2: string}>  $messages  who, what, when (UTC)
 */
function agentChat(string $leadId, array $messages, array $over = []): string
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $lineId = DB::table('crm_inbox_lines')->where('academy_id', test()->academy)->value('id');
    if ($lineId === null) {
        $lineId = (string) Str::uuid7();
        DB::table('crm_inbox_lines')->insert(['id' => $lineId, 'academy_id' => test()->academy, 'name' => 'السيلز', 'desk' => 'SALES', 'status' => 'CONNECTED', 'phone' => '+201555000777', 'created_at' => '2026-11-01 08:00:00+00']);
    }
    $lead = DB::table('crm_leads')->where('id', $leadId)->first();
    $chatId = (string) Str::uuid7();
    $times = array_column($messages, 2);
    DB::table('crm_chats')->insert($over + [
        'id' => $chatId, 'academy_id' => test()->academy, 'line_id' => $lineId, 'contact_key' => $lead->whatsapp_phone, 'contact_phone' => $lead->whatsapp_phone,
        'contact_name' => $lead->full_name, 'lead_id' => $leadId, 'first_at' => $times[0].'+00', 'last_at' => end($times).'+00',
    ]);
    foreach ($messages as $i => [$who, $text, $at]) {
        DB::table('crm_chat_messages')->insert(['academy_id' => test()->academy, 'chat_id' => $chatId, 'wa_id' => "{$chatId}-{$i}", 'from_me' => $who === 'out', 'body' => $text, 'sent_at' => $at.'+00']);
    }
    Inbox::recount($chatId);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $chatId;
}

/** Run something in the academy's own context, and leave the owner signed in after it. */
function agentDb(callable $do): mixed
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $out = $do();
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $out;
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
    agentChat($this->amal, [['in', 'كام السعر؟', '2026-11-03 09:00:00'], ['out', 'أهلا بيكي', '2026-11-03 09:05:00'], ['in', 'هكلمكم بكرة', '2026-11-03 09:10:00']]);
    agentSet(['mode' => 'DRY', 'group_id' => null, 'instructions' => "أي عميل جديد نبّه مي فورًا.\nما تبعتش بعد ٩ بالليل."]);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(
        ['say', ['text' => 'مي، أمل كتبت ولسه محدش رد عليها.', 'leads' => ['L1'], 'people' => ['U3'], 'why' => 'عميل جديد']],
        ['plan', ['lead' => 'L1', 'due' => '2026-11-04T11:00', 'evidence' => '#بكرة', 'why' => 'متابعة بكرة']],
        ['result', ['lead' => 'L1', 'result' => 'LATER', 'evidence' => '#بكرة', 'why' => 'ردت']],
    );
    agentWill(['finish', ['summary' => 'عميلة واحدة جديدة، نبهت مي.']]);

    expect(agentSweep())->toMatchArray(['agent' => 'PASS']);

    $brief = $this->claude->calls[0]['brief'];
    expect($brief)->toContain('DRY RUN')->toContain('[L1] Amal')->toContain('stage NEW')->toContain('owner Mai')
        ->toContain('Mai')->toContain('Asmaa')->toContain('Ahmed')
        ->toContain('أي عميل جديد نبّه مي فورًا')->toContain('2026-11-03 Tuesday 15:01')->toContain('Working hours 10:00–22:00');
    // The details it asked for came back before it spoke.
    expect($this->claude->calls[1]['results'][0])->isError->toBeFalse();
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('Amal')->toContain('+201112223334')
        ->toContain('CUSTOMER: كام السعر؟')->toContain('US: أهلا بيكي')->toContain('age (empty)');
    // It has no tool for what it must never do.
    expect($this->claude->calls[0]['tools'])->toBe(['lead_details', 'find_leads', 'say', 'note', 'plan', 'result', 'details', 'close', 'book_trial', 'propose', 'act_for', 'decline', 'teachers', 'finish']);

    expect($this->sent)->toBe([]);
    expect(agentLeadRow($this->amal))->status->toBe('NEW')->follow_up_at->toBeNull();
    expect(agentRows('crm_agent_actions')->pluck('status', 'kind')->all())->toBe(['SAY' => 'DRY', 'PLAN' => 'DRY', 'RESULT' => 'DRY']);
    expect(agentRows('crm_agent_runs')->sole())->status->toBe('OK')->mode->toBe('DRY')->summary->toBe('عميلة واحدة جديدة، نبهت مي.');
    expect(agentRows('ai_usage')->pluck('feature')->unique()->all())->toBe(['sales_agent']);

    $screen = agentScreen();
    expect($screen)->toMatchArray(['enabled' => true, 'mode' => 'DRY', 'blocked' => null, 'instructions' => "أي عميل جديد نبّه مي فورًا.\nما تبعتش بعد ٩ بالليل."]);
    expect($screen['last_run'])->toMatchArray(['status' => 'OK', 'mode' => 'DRY', 'summary' => 'عميلة واحدة جديدة، نبهت مي.']);
    expect(collect($screen['log'])->firstWhere('kind', 'SAY'))->toMatchArray(['status' => 'DRY', 'text' => 'مي، أمل كتبت ولسه محدش رد عليها.', 'reason' => 'عميل جديد', 'people' => ['Mai'], 'undoable' => false]);
    expect(collect($screen['log'])->firstWhere('kind', 'PLAN'))->toMatchArray(['undoable' => false, 'evidence' => ['who' => 'CUSTOMER', 'by' => null, 'text' => 'هكلمكم بكرة']]);
    expect(collect($screen['log'])->firstWhere('kind', 'SAY')['leads'][0])->toMatchArray(['id' => $this->amal, 'name' => 'Amal']);
});

it('starts from the default instructions, and gives them back when the owner clears his own', function () {
    agentSet(['mode' => 'DRY']);
    expect(agentScreen()['instructions'])->toBe(SalesAgent::defaultInstructions())->toContain('متابعات فات ميعادها');
    agentSweep();
    expect($this->claude->calls[0]['brief'])->toContain('متابعات فات ميعادها');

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
    agentChat($this->amal, [['in', 'عندكم مواعيد بالليل؟', '2026-11-01 09:00:00'], ['out', 'أيوه، تحبي امتى؟', '2026-11-01 09:05:00']]);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(
        ['say', ['text' => 'مي، أمل مستنية رد من بدري.', 'leads' => ['L1'], 'people' => ['U3'], 'why' => 'مستنية رد']],
        ['note', ['lead' => 'L1', 'text' => 'العميلة سألت عن مواعيد المساء.', 'why' => 'من المحادثة']],
        ['result', ['lead' => 'L1', 'result' => 'NO_REPLY', 'due' => '2026-11-04T12:30', 'evidence' => '#تحبي', 'note' => 'اتصلنا ومردتش', 'why' => 'مفيش رد من يومين']],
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
    agentChat($this->amal, [['out', 'نكلمك امتى؟', '2026-11-03 09:00:00'], ['in', 'عايزة أشترك، كلموني الخميس ٥', '2026-11-03 09:10:00']]);
    agentWill(['find_leads', ['query' => 'Hoda']], ['lead_details', ['lead' => '@Amal']]);
    agentWill(
        ['plan', ['lead' => '@Amal', 'due' => '2026-11-05T17:00', 'evidence' => '#الخميس', 'note' => 'قالت تكلمها الخميس', 'why' => 'x']],
        ['result', ['lead' => '@Amal', 'result' => 'INTERESTED', 'evidence' => '#أشترك', 'why' => 'x']],
        ['result', ['lead' => '@Dina', 'result' => 'CONTACTED', 'evidence' => '#الخميس', 'why' => 'x']],
        ['plan', ['lead' => '@Hoda', 'due' => '2026-11-05T17:00', 'evidence' => '#الخميس', 'why' => 'x']],
        ['plan', ['lead' => '@Amal', 'due' => '2026-11-01T17:00', 'evidence' => '#الخميس', 'why' => 'x']],
        ['plan', ['lead' => 'L9', 'due' => '2026-11-05T17:00', 'evidence' => '#الخميس', 'why' => 'x']],
        ['plan', ['lead' => '@Amal', 'due' => '2026-11-06T17:00', 'why' => 'x']],                                         // resting on nothing
        ['result', ['lead' => '@Amal', 'result' => 'INTERESTED', 'evidence' => '#أشترك', 'why' => 'x']],                  // it stands there already
    );
    agentSweep();

    expect($this->claude->calls[0]['brief'])->toContain('] Dina')->toContain('payment link sent')->not->toContain('Hoda');
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('] Hoda · +201112220002 · stage LOST');
    $results = collect($this->claude->calls[2]['results']);
    expect($results->pluck('isError')->all())->toBe([false, false, true, true, true, true, true, true]);
    expect($results[6]['content'])->toContain('which message this rests on');
    expect($results[7]['content'])->toContain('nothing to change');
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

// ── the CRM without asking ───────────────────────────────────────────────────

/** The desk's sections, with nobody in them. */
function agentSections(array $codes): void
{
    agentDb(fn () => DB::table('crm_settings')->where('academy_id', test()->academy)->update([
        'departments' => json_encode(array_map(fn (string $code, string $name): array => ['code' => $code, 'name' => $name, 'members' => []], array_keys($codes), $codes)),
    ]));
}

/** The one line of the assistant's log of this kind. */
function agentDid(string $kind): object
{
    return agentRows('crm_agent_actions', ['kind' => $kind])->last();
}

function agentUndo(string $actionId): TestResponse
{
    Sanctum::actingAs(test()->owner);

    return test()->postJson("/api/whatsapp-desks/agent/actions/{$actionId}/undo");
}

/** Mai gives a lead another follow-up day, by hand, on the page. */
function agentMaiMoves(string $leadId, string $day): void
{
    $version = agentLeadRow($leadId)->work_version;
    Sanctum::actingAs(test()->mai);
    test()->postJson("/api/crm/leads/{$leadId}/follow-up", [
        'version' => $version, 'result' => 'LATER', 'next_action' => 'CONTACT', 'due' => $day.'T18:00',
    ])->assertOk();
    Sanctum::actingAs(test()->owner);
}

/** What Claude was told of the calls it made in its last turn. */
function agentResults(): array
{
    return end(test()->claude->calls)['results'];
}

it('fills in what the customer said about themselves, only where nobody wrote anything', function () {
    agentSet();
    agentSections(['en' => 'English', 'fr' => 'Français']);
    agentDb(fn () => DB::table('crm_leads')->where('id', $this->amal)->update(['interested_in' => 'Quran', 'department' => 'en']));
    agentChat($this->amal, [['in', 'Bonjour, mon fils Youssef a 8 ans, on habite à Lyon', '2026-11-03 09:00:00']]);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(['details', ['lead' => 'L1', 'child_name' => 'Youssef', 'age' => 8, 'wants' => 'Arabic', 'country' => 'fr', 'city' => 'Lyon', 'section' => 'fr', 'evidence' => '#Youssef', 'why' => 'قالت اسم ابنها وسنه']]);
    agentSweep();

    expect($this->claude->calls[0]['brief'])->toContain('SECTIONS: en = English, fr = Français');
    expect(agentResults()[0]['content'])->toStartWith('done')->toContain('عايز (Quran)');
    $lead = agentLeadRow($this->amal);
    expect($lead)->prospect_name->toBe('Youssef')->prospect_age->toBe(8)->interested_in->toBe('Quran')->department->toBe('fr')
        ->assignee_id->toBeNull(); // nobody of that section: its people take it from here
    expect(json_decode($lead->intake, true))->toBe(['city' => 'Lyon', 'country' => 'FR']);
    $line = agentRows('crm_lead_activities', ['lead_id' => $this->amal])->sole();
    expect($line)->body->toBe('اسم الطالب: Youssef · السن: 8 · البلد: FR · المدينة: Lyon · القسم: Français')->created_by->toBe(Inbox::SYSTEM_USER_ID);
    expect(json_decode($line->meta, true))->toMatchArray(['event' => 'AGENT_DETAILS', 'by' => 'AGENT', 'agent_action' => agentDid('DETAILS')->id, 'why' => 'قالت اسم ابنها وسنه'])
        ->evidence->toMatchArray(['who' => 'CUSTOMER', 'text' => 'Bonjour, mon fils Youssef a 8 ans, on habite à Lyon']);

    // Taken back in one press: everything it filled, nothing else.
    $row = collect(agentScreen()['log'])->firstWhere('kind', 'DETAILS');
    expect($row)->toMatchArray(['undoable' => true, 'status' => 'DONE'])->evidence->toMatchArray(['who' => 'CUSTOMER']);
    agentUndo($row['id'])->assertOk();
    $lead = agentLeadRow($this->amal);
    expect($lead)->prospect_name->toBeNull()->prospect_age->toBeNull()->interested_in->toBe('Quran')->department->toBe('en')->assignee_id->toBe((string) $this->mai->id);
    expect(json_decode($lead->intake ?? '{}', true))->toBe([]);
    expect(collect(agentScreen()['log'])->firstWhere('kind', 'DETAILS'))->toMatchArray(['undoable' => false, 'status' => 'UNDONE', 'undone_by' => 'Ahmed']);
    agentUndo($row['id'])->assertNotFound();
    $history = agentRows('crm_lead_activities', ['lead_id' => $this->amal])->map(fn (object $a): array => json_decode($a->meta, true));
    expect($history->firstWhere('event', 'AGENT_DETAILS')['undone'])->toBeTrue();
    expect($history->firstWhere('event', 'AGENT_UNDONE'))->not->toBeNull();

    // What was taken back is not done again on the same words.
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(['details', ['lead' => 'L1', 'child_name' => 'Youssef', 'evidence' => '#Youssef', 'why' => 'x']]);
    agentSweep('2026-11-03 14:05:00');
    expect(agentResults()[0])->toMatchArray(['isError' => true])->content->toContain('took back');
    expect(agentLeadRow($this->amal)->prospect_name)->toBeNull();
});

it('leaves the section a rep chose by hand, and refuses a detail that cannot be', function () {
    agentSet();
    agentSections(['en' => 'English', 'fr' => 'Français']);
    $this->patchJson("/api/crm/leads/{$this->amal}", ['department' => 'en'])->assertOk();
    agentChat($this->amal, [['in', 'Bonjour', '2026-11-03 09:00:00'], ['in', 'elle a 300 ans', '2026-11-03 09:01:00']]);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(
        ['details', ['lead' => 'L1', 'section' => 'fr', 'evidence' => '#Bonjour', 'why' => 'x']],
        ['details', ['lead' => 'L1', 'section' => 'de', 'evidence' => '#Bonjour', 'why' => 'x']],
        ['details', ['lead' => 'L1', 'age' => 300, 'evidence' => '#300', 'why' => 'x']],
        ['details', ['lead' => 'L1', 'country' => 'France', 'evidence' => '#Bonjour', 'why' => 'x']],
    );
    agentSweep();
    expect(collect(agentResults())->pluck('isError')->all())->toBe([true, true, true, true]);
    expect(agentResults()[0]['content'])->toContain('somebody chose it by hand');
    expect(agentLeadRow($this->amal)->department)->toBe('en');
});

it('does not change behind a person\'s back, until a newer message says otherwise', function () {
    agentSet();
    agentChat($this->amal, [['in', 'كلموني بكرة', '2026-11-03 09:00:00']]);
    // Mai moved her to Friday on the page after that message.
    agentMaiMoves($this->amal, '2026-11-06');
    $was = agentLeadRow($this->amal);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(
        ['plan', ['lead' => 'L1', 'due' => '2026-11-04T12:00', 'evidence' => '#بكرة', 'why' => 'x']],
        ['result', ['lead' => 'L1', 'result' => 'NO_REPLY', 'evidence' => '#بكرة', 'why' => 'x']],
    );
    agentSweep();
    expect(collect(agentResults())->pluck('isError')->all())->toBe([true, true]);
    expect(agentResults()[0]['content'])->toContain('Mai changed this lead by hand');
    expect(agentLeadRow($this->amal))->follow_up_at->toBe($was->follow_up_at)->work_version->toBe($was->work_version);

    // The team saying so on the group, after it, is newer.
    agentDb(function () {
        DB::table('crm_lead_activities')->where('lead_id', $this->amal)->update(['created_at' => '2026-11-03 13:00:00+00']);
    });
    agentTeamSays('أمل كلمتني وقالت بكرة الساعة ١٢', 'T-1');
    agentWill(['plan', ['lead' => 'L1', 'due' => '2026-11-04T12:00', 'evidence' => 'M1', 'why' => 'مي قالت']]);
    agentSweep('2026-11-03 13:11:00');
    expect(agentResults()[0]['isError'])->toBeFalse();
    expect(agentLeadRow($this->amal))->follow_up_at->toBe('2026-11-04')->follow_up_time->toStartWith('12:00');
});

it('closes a lead on a refusal in the customer\'s own words, and it opens again when they write', function () {
    agentSet();
    $dina = agentLead('Dina', '+201112220001', ['assignee_id' => $this->mai->id, 'status' => 'CONTACTED', 'payment_state' => 'PENDING', 'next_action' => 'PAYMENT']);
    $huda = agentLead('Huda', '+201112220002', ['assignee_id' => $this->mai->id, 'status' => 'TRIAL', 'next_action' => 'TRIAL']);
    agentDb(fn () => DB::table('trials')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'teacher_id' => $this->teacher, 'lead_id' => $huda, 'lead_name' => 'Huda', 'lead_whatsapp' => '+201112220002',
        'timezone' => 'Africa/Cairo', 'scheduled_at_utc' => '2026-11-05 15:00:00+00', 'duration_minutes' => 30, 'status' => 'SCHEDULED',
    ]));
    agentChat($this->amal, [['out', 'لو مش مهتمة قوليلنا', '2026-11-03 09:00:00'], ['in', 'شكرا، لقينا مدرسة تانية', '2026-11-03 09:10:00']]);
    foreach ([$dina => '0001', $huda => '0002'] as $id => $tail) {
        agentChat($id, [['in', "مش عايزة {$tail}", '2026-11-03 09:10:00']]);
    }
    agentWill(['lead_details', ['lead' => '@Amal']], ['lead_details', ['lead' => '@Dina']], ['lead_details', ['lead' => '@Huda']]);
    agentWill(
        ['close', ['lead' => '@Amal', 'reason' => 'لقت مدرسة تانية', 'evidence' => '#قوليلنا', 'why' => 'x']],
        ['close', ['lead' => '@Dina', 'reason' => 'مش عايزة', 'evidence' => '#0001', 'why' => 'x']],
        ['close', ['lead' => '@Huda', 'reason' => 'مش عايزة', 'evidence' => '#0002', 'why' => 'x']],
        ['close', ['lead' => '@Amal', 'reason' => 'مش عايزة', 'evidence' => '#0002', 'why' => 'x']],
        ['close', ['lead' => '@Amal', 'reason' => 'لقت مدرسة تانية', 'evidence' => '#مدرسة تانية', 'why' => 'قالت لقينا مدرسة تانية']],
    );
    agentSweep();
    $results = agentResults();
    expect(collect($results)->pluck('isError')->all())->toBe([true, true, true, true, false]);
    expect($results[0]['content'])->toContain('our own message');
    expect($results[1]['content'])->toContain('payment');
    expect($results[2]['content'])->toContain('trial booked');
    expect($results[3]['content'])->toContain("another customer's chat");
    expect(agentLeadRow($this->amal))->status->toBe('LOST')->lost_reason->toBe('لقت مدرسة تانية');
    expect(agentLeadRow($huda)->status)->toBe('TRIAL');
    expect($this->sent)->toBe([]);

    agentUndo(agentDid('CLOSE')->id)->assertOk();
    expect(agentLeadRow($this->amal))->status->toBe('NEW')->lost_reason->toBeNull()->next_action->toBe('REPLY');
});

it('takes back nothing that somebody has moved since', function () {
    agentSet();
    agentChat($this->amal, [['in', 'كلموني بكرة', '2026-11-03 09:00:00']]);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(['plan', ['lead' => 'L1', 'due' => '2026-11-04T12:00', 'evidence' => '#بكرة', 'why' => 'x']]);
    agentSweep();
    $action = agentDid('PLAN')->id;
    agentMaiMoves($this->amal, '2026-11-06');
    // The rep's own button, on the lead's history, is the same.
    Sanctum::actingAs($this->mai);
    $this->postJson("/api/crm/leads/{$this->amal}/agent/{$action}/undo")->assertStatus(409)->assertJsonPath('message', 'CRM_CHANGED_SINCE');
    agentUndo($action)->assertStatus(409);
    expect(agentLeadRow($this->amal)->follow_up_at)->toBe('2026-11-06');
    expect(agentDid('PLAN')->status)->toBe('DONE');
});

it('lets the rep take a change back from the lead\'s own history, in her sections only', function () {
    agentSet();
    agentChat($this->amal, [['in', 'كلموني بكرة', '2026-11-03 09:00:00']]);
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(['plan', ['lead' => 'L1', 'due' => '2026-11-04T12:00', 'evidence' => '#بكرة', 'why' => 'قالت بكرة']], ['note', ['lead' => 'L1', 'text' => 'بتفضل الصبح', 'why' => 'x']]);
    agentSweep();
    [$plan, $note] = [agentDid('PLAN')->id, agentDid('NOTE')->id];

    Sanctum::actingAs($this->mai);
    $shown = collect($this->getJson("/api/crm/leads/{$this->amal}")->assertOk()->json('activities'));
    expect($shown->pluck('meta.agent_action')->filter()->sort()->values()->all())->toBe(collect([$plan, $note])->sort()->values()->all());
    $this->postJson("/api/crm/leads/{$this->amal}/agent/{$plan}/undo")->assertOk();
    Sanctum::actingAs($this->mai);
    $this->postJson("/api/crm/leads/{$this->amal}/agent/{$note}/undo")->assertOk();
    expect(agentLeadRow($this->amal))->follow_up_at->toBeNull()->next_action->toBe('REPLY');
    expect(agentDid('PLAN'))->status->toBe('UNDONE')->decided_by->toBe((string) $this->mai->id);
    // Another lead's change is not reached through this one.
    $other = agentLead('Dina', '+201112220001');
    $this->postJson("/api/crm/leads/{$other}/agent/{$plan}/undo")->assertNotFound();
});

// ── a trial, booked by itself ────────────────────────────────────────────────

it('books a trial when the day, the hour, both clocks and the teacher are known, and says the hours itself', function () {
    agentSet();
    agentChat($this->amal, [
        ['in', 'نحن في باريس', '2026-11-03 09:00:00'], ['out', 'التجريبية مع مس نور الخميس ٦ بتوقيتكم؟', '2026-11-03 09:05:00'], ['in', 'تمام مناسب', '2026-11-03 09:10:00'],
    ]);
    agentWill(['lead_details', ['lead' => 'L1']], ['teachers', ['when' => '2026-11-05T18:00', 'clock' => 'Europe/Paris']]);
    $trial = ['lead' => 'L1', 'when' => '2026-11-05T18:00', 'clock' => 'Europe/Paris', 'customer_zone' => 'Europe/Paris', 'teacher' => 'T1', 'teacher_from' => '#مس نور', 'evidence' => '#مناسب', 'why' => 'وافقت على الخميس ٦'];
    agentWill(
        ['book_trial', ['teacher' => 'T9'] + $trial],
        ['book_trial', ['evidence' => '#مس نور'] + $trial],        // we offered; that is not her yes
        ['book_trial', ['customer_zone' => 'France'] + $trial],
        ['book_trial', ['teacher_from' => ''] + $trial],
        ['book_trial', ['when' => '2026-11-02T18:00'] + $trial],
        ['book_trial', $trial],
        ['book_trial', $trial],
    );
    agentWill(['say', ['text' => 'حجزت التجريبية لأمل: الخميس ٧ بتوقيتنا.', 'leads' => ['L1'], 'people' => [], 'why' => 'حجز جديد']]);
    agentSweep();

    expect($this->claude->calls[1]['results'][1]['content'])->toBe('[T1] Ms Noor · free');
    $results = $this->claude->calls[2]['results'];
    expect(collect($results)->pluck('isError')->all())->toBe([true, true, true, true, true, false, true]);
    expect($results[5]['content'])->toContain('الخميس 5 نوفمبر، 7:00 م بتوقيتنا (الخميس 5 نوفمبر، 6:00 م بتوقيت العميل) مع Ms Noor، 30 دقيقة');
    expect($results[6]['content'])->toContain('booked already');
    $row = agentRows('trials')->sole();
    expect($row)->status->toBe('SCHEDULED')->lead_id->toBe($this->amal)->teacher_id->toBe($this->teacher)->student_timezone->toBe('Europe/Paris')->duration_minutes->toBe(30);
    expect(CarbonImmutable::parse($row->scheduled_at_utc)->utc()->format('Y-m-d H:i'))->toBe('2026-11-05 17:00');
    expect(agentLeadRow($this->amal)->status)->toBe('TRIAL');
    expect($this->sent)->toHaveCount(1);
    expect(collect(agentScreen()['log'])->firstWhere('kind', 'TRIAL'))->toMatchArray(['status' => 'DONE', 'undoable' => true, 'reason' => 'وافقت على الخميس ٦']);

    agentUndo(agentDid('TRIAL')->id)->assertOk();
    expect(agentRows('trials')->sole()->status)->toBe('CANCELLED');
    expect(agentLeadRow($this->amal))->status->toBe('NEW')->next_action->toBe('REPLY');
});

it('does not book over a teacher\'s lesson, and moves the trial that is there instead of adding one', function () {
    agentSet();
    $student = agentDb(fn () => $this->createStudent($this->academy));
    agentDb(fn () => $this->createSession($this->academy, $student, $this->teacher, ['scheduled_at_utc' => '2026-11-05 15:00:00+00', 'duration_minutes' => 60, 'status' => 'SCHEDULED']));
    agentChat($this->amal, [['in', 'الخميس ٥ مناسب', '2026-11-03 09:00:00'], ['out', 'مع مس نور', '2026-11-03 09:05:00'], ['in', 'ولا الخميس ٧ أحسن', '2026-11-03 09:10:00']]);
    $trial = ['lead' => 'L1', 'clock' => 'Africa/Cairo', 'customer_zone' => 'Africa/Cairo', 'teacher' => 'T1', 'teacher_from' => '#نور', 'why' => 'x'];
    agentWill(['lead_details', ['lead' => 'L1']], ['teachers', ['when' => '2026-11-05T17:30']]);
    agentWill(
        ['book_trial', $trial + ['when' => '2026-11-05T17:30', 'evidence' => '#مناسب']],
        ['book_trial', $trial + ['when' => '2026-11-05T19:00', 'evidence' => '#أحسن']],
        ['book_trial', $trial + ['when' => '2026-11-05T19:15', 'evidence' => '#أحسن']],
    );
    agentSweep();
    expect($this->claude->calls[1]['results'][1]['content'])->toBe('[T1] Ms Noor · BUSY, teaching 17:00–18:00');
    $results = agentResults();
    expect(collect($results)->pluck('isError')->all())->toBe([true, false, false]);
    expect($results[0]['content'])->toContain('Ms Noor is not free then: BUSY, teaching 17:00–18:00')->toContain('Nothing was booked');
    // The second hour moved the first: one trial stands.
    $trials = agentRows('trials')->sortBy('scheduled_at_utc')->values();
    expect($trials->pluck('status')->all())->toBe(['CANCELLED', 'SCHEDULED']);

    // Taking the move back leaves the one before it standing.
    agentUndo(agentDid('TRIAL')->id)->assertOk();
    expect(agentRows('trials')->sortBy('scheduled_at_utc')->pluck('status')->values()->all())->toBe(['SCHEDULED', 'CANCELLED']);
    expect(agentLeadRow($this->amal)->status)->toBe('TRIAL');
});

it('suggests a trial with everything in it, and books it on a plain yes from the number the reps share', function () {
    agentSet();
    agentChat($this->amal, [['in', 'أي وقت بالليل يوم الخميس', '2026-11-03 09:00:00']]);
    agentWill(['teachers', []]);
    agentWill(
        ['propose', ['kind' => 'TRIAL', 'lead' => 'L1', 'text' => 'أحجز لأمل؟', 'when' => '2026-11-05T20:00', 'clock' => 'Africa/Cairo', 'why' => 'x']],
        ['propose', ['kind' => 'TRIAL', 'lead' => 'L1', 'text' => 'أحجز لأمل؟', 'when' => '2026-11-05T20:00', 'clock' => 'Africa/Cairo', 'customer_zone' => 'Asia/Riyadh', 'teacher' => 'T1', 'why' => 'مس نور فاضية']],
    );
    agentSweep();
    expect(collect(agentResults())->pluck('isError')->all())->toBe([true, false]);
    expect($this->sent[0]['text'])->toBe("أحجز لأمل؟\nالخميس 5 نوفمبر، 8:00 م بتوقيتنا (الخميس 5 نوفمبر، 9:00 م بتوقيت العميل) مع Ms Noor، 30 دقيقة");
    expect(agentRows('trials'))->toHaveCount(0);
    $proposal = agentDid('PROPOSE');
    expect(collect(agentScreen()['log'])->firstWhere('kind', 'PROPOSE'))->toMatchArray(['ready' => true, 'undoable' => false]);

    agentTeamSays('اه احجزي', 'T-1', phone: '201555000777', quoted: $proposal->wa_id);
    agentWill(['act_for', ['message' => 'M1', 'kind' => 'TRIAL', 'lead' => 'L1', 'proposal' => 'P1']]);
    agentSweep('2026-11-03 13:11:00');
    $calls = array_values(array_filter($this->claude->calls, fn (array $c): bool => str_contains($c['brief'], 'اه احجزي')));
    expect($calls[0]['brief'])->toContain('the shared sales number «السيلز», whoever is holding it now')->toContain('replying to your proposal P1');
    expect(agentResults()[0])->toMatchArray(['isError' => false])->content->toContain('on the word of «السيلز» (…0777)');
    expect(agentRows('trials')->sole())->status->toBe('SCHEDULED')->student_timezone->toBe('Asia/Riyadh');
    $row = collect(agentScreen()['log'])->firstWhere('kind', 'PROPOSE');
    expect($row)->toMatchArray(['status' => 'APPROVED', 'undoable' => true, 'approved_by' => '«السيلز» (…0777)']);
    agentUndo($row['id'])->assertOk();
    expect(agentRows('trials')->sole()->status)->toBe('CANCELLED');
});

it('books a suggested trial from the page too, unless the teacher was taken meanwhile', function () {
    agentSet();
    $dina = agentLead('Dina', '+201112220001', ['assignee_id' => $this->mai->id]);
    $ask = fn (string $lead): array => ['propose', ['kind' => 'TRIAL', 'lead' => $lead, 'text' => 'أحجز؟', 'when' => '2026-11-05T20:00', 'clock' => 'Africa/Cairo', 'teacher' => 'T1', 'why' => 'x']];
    agentWill(['teachers', []]);
    agentWill($ask('@Amal'), $ask('@Dina'));
    agentSweep();
    $asked = agentRows('crm_agent_actions', ['kind' => 'PROPOSE'])->keyBy(fn (object $a): string => json_decode($a->lead_ids, true)[0]);
    $this->postJson("/api/whatsapp-desks/agent/proposals/{$asked[$this->amal]->id}/decide", ['approve' => true])->assertOk();
    expect(agentRows('trials')->sole())->lead_id->toBe($this->amal);
    $this->postJson("/api/whatsapp-desks/agent/proposals/{$asked[$dina]->id}/decide", ['approve' => true])->assertStatus(422)->assertJsonPath('message', 'AGENT_TEACHER_BUSY');
    expect(agentRows('trials'))->toHaveCount(1);
    Carbon::setTestNow('2026-11-05 19:00:00');
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/whatsapp-desks/agent/proposals/{$asked[$dina]->id}/decide", ['approve' => true])->assertStatus(422)->assertJsonPath('message', 'AGENT_TRIAL_PAST');
});

// ── at once, and at the start of a shift ─────────────────────────────────────

it('looks at once at a conversation the reading flagged, at nothing else, and only once', function () {
    agentSet();
    $dina = agentLead('Dina', '+201112220001', ['assignee_id' => $this->mai->id]);
    agentChat($dina, [['in', 'عايزة أعرف المواعيد', '2026-11-03 12:30:00']]);
    $chat = agentChat($this->amal, [['in', 'سلام، قیمت چند است؟', '2026-11-03 12:40:00'], ['out', 'أهلا بحضرتك في الأكاديمية', '2026-11-03 12:45:00']]);
    agentSweep();
    $flag = fn (array $flags, string $at) => agentDb(fn () => DB::table('crm_chats')->where('id', $chat)->update(['flags' => json_encode($flags), 'flag_at' => $at]));
    $flag(['LANGUAGE' => ['at' => '2026-11-03T13:03:00+00:00', 'note' => 'بيكتب بالفارسي واتردله بالعربي', 'done' => false]], '2026-11-03 13:03:00+00');

    // A little rest between two looks, then this one alone.
    expect(agentSweep('2026-11-03 13:04:00')['agent'] ?? null)->toBeNull();
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(['say', ['text' => 'أمل بتكتب بالفارسي واتردلها بالعربي، محتاجة رد بلغتها.', 'leads' => ['L1'], 'people' => [], 'why' => 'لغة الرد']]);
    $before = count($this->claude->calls);
    expect(agentSweep('2026-11-03 13:07:00'))->toMatchArray(['agent' => 'FLAG']);
    $brief = $this->claude->calls[$before]['brief'];
    expect($brief)->toContain('CHECK THIS NOW: LANGUAGE (بيكتب بالفارسي واتردله بالعربي) · [L1] Amal')->toContain('ONLY ABOUT THESE CONVERSATIONS')->not->toContain('Dina');
    expect($this->sent)->toHaveCount(1);
    $row = agentRows('crm_chats', ['id' => $chat])->sole();
    expect($row->flag_at)->toBeNull();
    expect(json_decode($row->flags, true)['LANGUAGE']['done'])->toBeTrue();
    expect(agentSweep('2026-11-03 13:20:00')['agent'] ?? null)->toBeNull();

    // It stood in for no look at the desk: that comes on its own clock.
    expect(agentSweep('2026-11-03 13:32:00'))->toMatchArray(['agent' => 'PASS']);
    // At night nothing is flagged to anybody.
    $flag(['UNANSWERED' => ['at' => '2026-11-03T20:30:00+00:00', 'note' => 'x', 'done' => false]], '2026-11-03 20:30:00+00');
    expect(agentSweep('2026-11-03 20:40:00')['agent'] ?? null)->toBeNull();
});

it('keeps a flag nobody could look at while Claude was down', function () {
    agentSet();
    agentSweep();
    $chat = agentChat($this->amal, [['in', 'بكام؟', '2026-11-03 13:02:00'], ['out', 'أهلا', '2026-11-03 13:03:00']], [
        'flags' => json_encode(['UNANSWERED' => ['at' => '2026-11-03T13:04:00+00:00', 'note' => 'سألت عن السعر', 'done' => false]]), 'flag_at' => '2026-11-03 13:04:00+00',
    ]);
    $this->claude->turns[] = new AiUnavailable('overloaded');
    agentSweep('2026-11-03 13:08:00');
    expect(agentRows('crm_chats', ['id' => $chat])->sole()->flag_at)->not->toBeNull();
    expect(agentSweep('2026-11-03 13:20:00')['agent'] ?? null)->toBeNull(); // not again every few minutes
});

it('does not bring up a wait the automatic alert has just told the group about', function () {
    agentSet();
    $chat = agentChat($this->amal, [['in', 'حد يرد عليا', '2026-11-03 12:00:00']]);
    agentDb(fn () => DB::table('crm_chats')->where('id', $chat)->update(['alerted_at' => '2026-11-03 12:50:00+00', 'alerts' => 1]));
    agentWill(['say', ['text' => 'أمل مستنية رد.', 'leads' => ['L1'], 'people' => [], 'why' => 'x']]);
    agentSweep();
    expect($this->claude->calls[0]['brief'])->toContain('CUSTOMER WROTE 61m ago and has no answer (the group was alerted 11m ago)');
    expect(agentResults()[0])->toMatchArray(['isError' => true])->content->toContain('alerted about this wait automatically');
    expect($this->sent)->toBe([]);
});

it('answers whoever takes the number over in the morning, before the desk opens', function () {
    agentSet();
    agentSweep();
    agentTeamSays('استلمت', 'T-1', phone: '201555000777', at: '2026-11-04T06:15:00Z');
    agentWill(['say', ['text' => 'صباح الخير، مفيش حاجة مفتوحة من بالليل.', 'leads' => [], 'people' => [], 'reply_to' => 'M1', 'why' => 'بداية شيفت']]);
    expect(agentSweep('2026-11-04 06:16:00'))->toMatchArray(['agent' => 'REPLY']);
    expect($this->sent)->toHaveCount(1);
    // Nothing else starts a look at that hour.
    expect(agentSweep('2026-11-04 06:40:00')['agent'] ?? null)->toBeNull();
});

it('near the month\'s cap talks and changes nothing', function () {
    agentSet();
    agentChat($this->amal, [['in', 'كلموني بكرة', '2026-11-03 09:00:00']]);
    agentDb(fn () => DB::table('ai_settings')->upsert([['academy_id' => $this->academy, 'model' => 'claude-sonnet-5-6', 'monthly_cap_cents' => 100]], ['academy_id'], ['model', 'monthly_cap_cents']));
    agentDb(fn () => DB::table('ai_usage')->insert(['id' => (string) Str::uuid7(), 'academy_id' => $this->academy, 'feature' => 'sales_agent', 'model' => 'claude-sonnet-5-6', 'input_tokens' => 1, 'output_tokens' => 1, 'cost_micros' => 850_000, 'created_at' => '2026-11-03 12:00:00+00']));
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(
        ['plan', ['lead' => 'L1', 'due' => '2026-11-04T12:00', 'evidence' => '#بكرة', 'why' => 'x']],
        ['say', ['text' => 'أمل عايزة نكلمها بكرة.', 'leads' => ['L1'], 'people' => [], 'why' => 'x']],
    );
    agentSweep();
    expect($this->claude->calls[0]['brief'])->toContain('TALK ONLY');
    expect(collect(agentResults())->pluck('isError')->all())->toBe([true, false]);
    expect(agentLeadRow($this->amal)->follow_up_at)->toBeNull();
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
    expect($this->claude->calls[3]['results'][0])->toMatchArray(['isError' => false, 'content' => 'done, on the word of Mai']);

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

it('takes a yes to a closing from whoever writes on the group, and hands a lead over only as somebody on file may', function () {
    agentSet();
    // The reps answer from one shared number, which is nobody's account.
    agentTeamSays('اقفلوا أمل، مش عايزة', 'T-1', phone: '201999999999');
    agentWill(
        ['act_for', ['message' => 'M1', 'kind' => 'REASSIGN', 'lead' => 'L1', 'to' => 'U2']],
        ['act_for', ['message' => 'M7', 'kind' => 'LOST', 'lead' => 'L1']],
        ['act_for', ['message' => 'M1', 'kind' => 'LOST', 'lead' => 'L1', 'reason' => 'مش عايزة']],
    );
    agentSweep('2026-11-03 13:11:00');
    expect($this->claude->calls[0]['brief'])->toContain('on the group, not on file');
    expect(collect($this->claude->calls[1]['results'])->pluck('isError')->all())->toBe([true, true, false]);
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('person on file');
    expect(agentLeadRow($this->amal))->status->toBe('LOST')->lost_reason->toBe('مش عايزة')->assignee_id->toBe((string) $this->mai->id);
    $entry = agentRows('crm_lead_activities', ['lead_id' => $this->amal])->sole();
    expect($entry->created_by)->toBe(Inbox::SYSTEM_USER_ID);
    expect(json_decode($entry->meta, true))->toMatchArray(['by' => 'AGENT', 'approved_by' => 'Mai (…9999)']);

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

/** The desks never close; the daytime stays 10:00–22:00. */
function agentAllDay(): void
{
    test()->putJson('/api/whatsapp-desks/reading', [
        'reply_minutes' => 15, 'escalate_minutes' => 60, 'from' => '10:00', 'to' => '22:00', 'all_day' => true,
        'alerts' => false, 'report' => false, 'report_time' => '22:00',
    ])->assertOk()->assertJsonPath('reading.all_day', true);
}

it('works at any hour once the desks never close, and at night looks again only when something is new', function () {
    agentAllDay();
    agentSet(['every_minutes' => 30]);
    // 23:30 in Cairo.
    expect(agentSweep('2026-11-03 21:30:00'))->toMatchArray(['agent' => 'PASS']);
    expect($this->claude->calls)->toHaveCount(1);
    expect($this->claude->calls[0]['brief'])->toContain('never closes')->toContain('IT IS NIGHT NOW')->toContain('Routine reminders')->not->toContain('It is daytime now');

    // The hours go by, over midnight, with nothing new: no call to Claude.
    foreach (['22:05', '22:40', '23:15', '23:50'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->claude->calls)->toHaveCount(1);
    // Somebody new at two in the morning is looked at on the next look.
    agentLead('Basma', '+201112220003');
    agentSweep('2026-11-04 00:25:00');
    expect($this->claude->calls)->toHaveCount(2);
    expect(end($this->claude->calls)['brief'])->toContain('Basma');
    // With nothing new it still looks every three hours.
    agentSweep('2026-11-04 02:00:00');
    expect($this->claude->calls)->toHaveCount(2);
    agentSweep('2026-11-04 03:26:00');
    expect($this->claude->calls)->toHaveCount(3);

    // 10:01: the day's own work starts.
    agentSweep('2026-11-04 08:01:00');
    expect($this->claude->calls)->toHaveCount(4);
    expect(end($this->claude->calls)['brief'])->toContain('It is daytime now')->not->toContain('IT IS NIGHT NOW');
});

it('does not say again after midnight what it said just before it, and starts a new day\'s count', function () {
    agentAllDay();
    agentSet(['per_day' => 1]);
    agentWill(['say', ['text' => 'أمل مستنية رد', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']]);
    agentSweep('2026-11-03 21:45:00'); // 23:45 in Cairo
    expect($this->sent)->toHaveCount(1);

    // 00:15: half an hour later, on another date.
    $this->postJson('/api/whatsapp-desks/agent/run')->assertOk();
    agentWill(['say', ['text' => 'أمل مستنية رد', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']]);
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep('2026-11-03 22:15:00');
    expect(end($this->claude->calls)['brief'])->toContain('yesterday 23:45 SAY')->toContain('أمل مستنية رد');
    expect(agentResults()[0])->toMatchArray(['isError' => true])->and(agentResults()[0]['content'])->toContain('less than 45 minutes');
    expect($this->sent)->toHaveCount(1);

    // Yesterday's one message a day is spent; today's is not.
    $this->postJson('/api/whatsapp-desks/agent/run')->assertOk();
    agentWill(['say', ['text' => 'سؤال تاني', 'leads' => [], 'people' => [], 'why' => 'x']]);
    agentSweep('2026-11-03 22:20:00');
    expect($this->sent)->toHaveCount(2);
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

    agentWill(['note', ['lead' => 'L1', 'text' => 'مي كلمتها، هتدفع الخميس.', 'evidence' => 'M1', 'why' => 'رد مي']], ['plan', ['lead' => 'L1', 'due' => '2026-11-05T12:00', 'evidence' => 'M1', 'why' => 'الخميس']]);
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
