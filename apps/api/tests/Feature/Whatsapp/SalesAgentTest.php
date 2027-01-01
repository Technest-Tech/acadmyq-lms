<?php

declare(strict_types=1);

use App\Services\Ai\AiBudget;
use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
use App\Services\Ai\OwnerAutomation;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Crm\LeadReminders;
use App\Services\Crm\SalesAgent;
use App\Services\ModuleBilling;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\GroupAlerts;
use App\Services\Whatsapp\TeamVoice;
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

    /** @var list<array{brief: string, results: list<array{content: string, isError: bool}>, tools: list<string>, hourly: bool}> */
    public array $calls = [];

    /** @var array<string, string> a lead's name → the handle Claude was shown for it; a script says "@Amal" */
    public array $handles = [];

    /** @var array<string, string> C1 / M1 → that line, in the look going on; a script says "#some word of it" */
    public array $said = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        if (($tools[0]['name'] ?? '') === 'for_assistant') {
            return $this->sort((string) $messages[0]['content']);
        }
        if (($tools[0]['name'] ?? '') === 'record_reading') {
            $this->read[] = (string) $messages[0]['content'];
            $this->asked = [$system, array_keys($tools[0]['inputSchema']['properties'])];

            return new ClaudeReply('tool_use', [], '', [['id' => 'read', 'name' => 'record_reading', 'input' => (array_shift($this->readings) ?? []) + [
                'summary' => 'محادثة', 'stage' => 'INQUIRY', 'awaiting_reply' => true, 'next_step' => '', 'next_date' => '', 'check' => 'NONE', 'check_note' => '',
                'urgent' => 'NONE', 'urgent_note' => '', 'urgent_time' => '', 'promise' => 'NONE', 'promise_note' => '', 'promise_time' => '', 'lessons_note' => '',
            ]]], 1800, 120);
        }
        $last = end($messages)['content'];
        if ($this->between !== null) {
            ($this->between)(count($this->calls));
        }
        $this->calls[] = [
            'system' => $system,
            'brief' => (string) $messages[0]['content'],
            'results' => is_array($last) ? array_map(fn (array $r): array => ['content' => (string) $r['content'], 'isError' => (bool) $r['isError']], $last) : [],
            'tools' => array_column($tools, 'name'),
            'hourly' => $hourly,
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

    /** Something that happens in the world just before its n-th call (0 first): `fn (int $n)`. */
    public ?Closure $between = null;

    /** @var list<string> what the reading of a conversation was shown, one entry per call */
    public array $read = [];

    /** @var array{0: string, 1: list<string>}|array{} the instructions the last reading was given, and what it had to fill in */
    public array $asked = [];

    /** @var list<array<string, mixed>> what the next readings say; an ordinary conversation when there is none */
    public array $readings = [];

    /** @var list<string> what the quick sorting was shown, one entry per call */
    public array $sorted = [];

    /** @var list<string>|Throwable words of the messages it calls talk between colleagues; the rest is for the assistant */
    public array|Throwable $chatter = [];

    private function sort(string $shown): ClaudeReply
    {
        $this->sorted[] = $shown;
        if ($this->chatter instanceof Throwable) {
            throw $this->chatter;
        }
        preg_match_all('/^\[(M\d+)\] (.+)$/mu', $shown, $m);
        $for = array_keys(array_filter(array_combine($m[1], $m[2]), fn (string $line): bool => array_filter($this->chatter, fn (string $w): bool => str_contains($line, $w)) === []));

        return new ClaudeReply('tool_use', [], '', [['id' => 'sort', 'name' => 'for_assistant', 'input' => ['messages' => $for]]], 800, 40);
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
        '*/api/groups' => Http::response(['groups' => [
            ['id' => '200-2@g.us', 'subject' => 'Sales team', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
            ['id' => '210-2@g.us', 'subject' => 'Sales FR', 'size' => 3, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
            ['id' => '300-3@g.us', 'subject' => 'Supervision', 'size' => 3, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
        ]], 200),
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
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->orderBy(['crm_agent_runs' => 'started_at', 'crm_urgent_matters' => 'raised_at'][$table] ?? 'created_at')->orderBy('id')->get();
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
    expect($this->claude->calls[0]['tools'])->toBe(['lead_details', 'find_leads', 'say', 'note', 'plan', 'result', 'details', 'close', 'book_trial', 'propose', 'act_for', 'decline', 'urgent_handled', 'teachers', 'hand_over', 'finish']);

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
    expect($results[1]['content'])->toContain('less than 120 minutes');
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
    expect(agentResults()[0])->toMatchArray(['isError' => true])->and(agentResults()[0]['content'])->toContain('less than 120 minutes');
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

// ── what the team says to each other ─────────────────────────────────────────

it('does not start a look for the team\'s talk among themselves, and is shown it at the next one', function () {
    agentSet();
    agentSweep();
    $calls = count($this->claude->calls);
    $this->claude->chatter = ['هتغدى'];
    agentTeamSays('هتغدى وأرجع، رقمي 01001234567', 'T-1', at: '2026-11-03T13:05:00Z');

    // People write in bursts: nobody reads yet.
    agentSweep('2026-11-03 13:05:30');
    expect($this->claude->sorted)->toBe([]);
    expect(agentSweep('2026-11-03 13:06:00')['agent'] ?? null)->toBeNull();
    // Sorted once, by the cheapest model, with nobody's name or number in what it read.
    agentSweep('2026-11-03 13:07:00');
    expect($this->claude->sorted)->toHaveCount(1);
    expect($this->claude->sorted[0])->toContain('هتغدى')->toContain('TEAM-')->not->toContain('Mai')->not->toContain('01001234567');
    expect(agentRows('ai_usage', ['feature' => 'agent_triage'])->sole()->model)->toBe('claude-haiku-5-5');
    expect(agentRows('crm_agent_heard')->sole())->triage->toBe('CHAT')->handled_at->toBeNull();

    // It is not news by itself: the same picture as before asks nothing.
    agentSweep('2026-11-03 13:32:00');
    expect($this->claude->calls)->toHaveCount($calls);
    // The next look that has something to look at reads it, apart from what is meant for it.
    agentLead('Basma', '+201112220003');
    agentSweep('2026-11-03 14:03:00');
    $brief = end($this->claude->calls)['brief'];
    expect($brief)->toContain('WHAT THE TEAM SAID TO EACH OTHER')->toContain('هتغدى وأرجع')
        ->toContain("NEW MESSAGES FROM THE TEAM ON THE GROUP (deal with each one):\n- none");
    expect(agentRows('crm_agent_heard')->sole()->handled_at)->not->toBeNull();
});

it('looks at once when one of the messages is for it, with the rest of the talk beside it', function () {
    agentSet();
    agentSweep();
    $this->claude->chatter = ['صباح الفل'];
    agentTeamSays('صباح الفل يا بنات', 'T-1', at: '2026-11-03T13:05:00Z');
    agentTeamSays('كلمت أمل وهترد السبت', 'T-2', at: '2026-11-03T13:05:20Z');
    expect(agentSweep('2026-11-03 13:06:30'))->toMatchArray(['agent' => 'REPLY']);
    [$for, $among] = explode('WHAT THE TEAM SAID TO EACH OTHER', end($this->claude->calls)['brief']);
    expect($for)->toContain('كلمت أمل وهترد السبت')->not->toContain('صباح الفل');
    expect($among)->toContain('صباح الفل');
    expect(agentRows('crm_agent_heard')->whereNull('handled_at'))->toHaveCount(0);
});

it('needs no sorting for an answer to its own message or somebody taking the number over', function () {
    agentSet();
    agentWill(['say', ['text' => 'أمل مستنية رد', 'leads' => ['L1'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => '-']]);
    agentSweep();
    $this->claude->chatter = ['تمام', 'استلمت']; // were it asked, it would call them talk
    agentTeamSays('تمام', 'T-1', quoted: 'wamid.1', at: '2026-11-03T13:05:00Z');
    expect(agentSweep('2026-11-03 13:06:00'))->toMatchArray(['agent' => 'REPLY']);
    agentTeamSays('أنا استلمت', 'T-2', at: '2026-11-03T13:15:00Z');
    expect(agentSweep('2026-11-03 13:16:00'))->toMatchArray(['agent' => 'REPLY']);
    expect($this->claude->sorted)->toBe([]);
});

it('takes a message for its own when nothing could sort it', function () {
    agentSet();
    agentSweep();
    $this->claude->chatter = new AiUnavailable('down');
    agentTeamSays('مين مستني رد؟', 'T-1', at: '2026-11-03T13:05:00Z');
    expect(agentSweep('2026-11-03 13:06:00'))->toMatchArray(['agent' => 'REPLY']);
    expect(agentRows('crm_agent_heard')->sole()->triage)->toBe('FOR');

    // And when the sorting itself never ran: after a few minutes, not before.
    agentTeamSays('حد يرد عليا', 'T-2', at: '2026-11-03T13:20:00Z');
    $due = fn (string $at): ?string => agentDb(fn () => DeskAgent::due($this->academy, 'SALES', CarbonImmutable::parse($at.'+00')));
    expect($due('2026-11-03 13:23:00'))->toBeNull();
    expect($due('2026-11-03 13:26:00'))->toBe('REPLY');
});

it('keeps its instructions stored for an hour in the day, and pays for that', function () {
    agentAllDay();
    agentSet();
    agentSweep('2026-11-03 13:01:00');
    agentLead('Basma', '+201112220003');
    agentSweep('2026-11-03 21:30:00'); // 23:30 in Cairo: looks are hours apart
    expect(array_column($this->claude->calls, 'hourly'))->toBe([true, false]);

    // $2 a million in: written for five minutes at 1.25 of it, for an hour at twice.
    expect(AiBudget::cost('claude-sonnet-5-6', 0, 0, 0, 1_000_000))->toBe(2_500_000);
    expect(AiBudget::cost('claude-sonnet-5-6', 0, 0, 0, 1_000_000, 1_000_000))->toBe(4_000_000);
    expect(AiBudget::cost('claude-sonnet-5-6', 0, 0, 0, 1_000_000, 400_000))->toBe(1_500_000 + 1_600_000);
});

// ── a section with a group of its own ────────────────────────────────────────

/** English and French, the French one followed up on its own group. @return array{fr: string, en: string} a lead of each */
function agentTwoGroups(array $over = []): array
{
    agentSections(['en' => 'English', 'fr' => 'Français']);
    test()->frGroup = test()->postJson('/api/whatsapp-desks/SALES/targets', ['type' => 'group', 'jid' => '210-2@g.us', 'events' => [], 'notices' => []])->assertCreated()->json('target.id');
    agentSet($over + ['sections' => [['code' => 'fr', 'group_id' => test()->frGroup]]]);

    return ['fr' => agentLead('Camille', '+33611111111', ['department' => 'fr']), 'en' => agentLead('Emily', '+447911111111', ['department' => 'en'])];
}

it('follows each section up on its own group: neither hears of the other\'s leads', function () {
    agentTwoGroups();
    expect(end($this->watched))->toBe(['tok-line-1', ['200-2@g.us', '210-2@g.us']]);
    agentWill(['find_leads', ['query' => 'Camille']], ['say', ['text' => 'إيميلي لسه محدش كلمها', 'leads' => ['@Emily'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'الإنجليزي']]);
    agentWill(['say', ['text' => 'كامي لسه محدش كلمها', 'leads' => ['@Camille'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'الفرنسي']]);

    // The main group first: its section, and the leads of no section.
    expect(agentSweep('2026-11-03 13:01:00'))->toMatchArray(['agent' => 'PASS'])->not->toHaveKey('agent_scope');
    $main = $this->claude->calls[0]['brief'];
    expect($main)->toContain('THIS LOOK IS ABOUT ONE GROUP: «Sales team» (English, and leads in no section yet)')
        ->toContain('Français has a group of its own')->toContain('Emily')->toContain('Amal')->not->toContain('Camille');
    // Then the French one, on the next minute.
    expect(agentSweep('2026-11-03 13:02:00'))->toMatchArray(['agent' => 'PASS', 'agent_scope' => 'fr']);
    $french = $this->claude->calls[1]['brief'];
    expect($french)->toContain('THIS LOOK IS ABOUT ONE GROUP: «Sales FR» (Français)')->toContain('Camille')
        ->toContain('NOT SEEN: no number of this section is linked yet')->not->toContain('Emily')->not->toContain('Amal')
        ->not->toContain('إيميلي'); // nor what was said on the other group
    expect(collect($this->sent)->map(fn (array $m): array => [$m['to'], $m['text']])->all())->toBe([
        ['200-2@g.us', 'إيميلي لسه محدش كلمها'], ['210-2@g.us', 'كامي لسه محدش كلمها'],
    ]);
    // Both looked: nothing more until the clock says so.
    expect(agentSweep('2026-11-03 13:03:00')['agent'] ?? null)->toBeNull();

    // One log on the page, each line with its group; and the desk's own list of what left it.
    $screen = agentScreen();
    expect(collect($screen['log'])->pluck('group', 'text')->all())->toBe(['كامي لسه محدش كلمها' => 'Français', 'إيميلي لسه محدش كلمها' => null]);
    expect($screen['sections'])->toBe([
        ['code' => 'en', 'name' => 'English', 'group_id' => null, 'group_name' => null],
        ['code' => 'fr', 'name' => 'Français', 'group_id' => $this->frGroup, 'group_name' => 'Sales FR'],
    ]);
    expect(collect($this->getJson('/api/whatsapp-desks/hub')->assertOk()->json('log.SALES'))->pluck('to', 'about')->all())
        ->toBe(['كامي لسه محدش كلمها' => 'Sales FR', 'إيميلي لسه محدش كلمها' => 'Sales team']);
});

it('says who has another section\'s lead, and nothing more', function () {
    agentTwoGroups();
    agentWill(['find_leads', ['query' => 'Camille']], ['find_leads', ['query' => 'Emily']]);
    agentSweep();
    expect(agentResults()[0]['content'])->toContain('Camille is with Français')->not->toContain('[L')->not->toContain('33611111111');
    expect(agentResults()[1]['content'])->toContain('] Emily')->not->toContain('Also:');
});

it('counts each group\'s day by itself, and answers each on its own', function () {
    agentTwoGroups(['per_day' => 1]);
    $say = fn (string $text): array => ['say', ['text' => $text, 'leads' => [], 'people' => [], 'why' => 'x']];
    agentWill($say('للإنجليزي'), $say('تاني'));
    agentWill(['finish', ['summary' => '-']]);
    agentWill($say('للفرنسي'), $say('تاني'));
    agentWill(['finish', ['summary' => '-']]);
    agentSweep('2026-11-03 13:01:00');
    expect(array_column(agentResults(), 'isError'))->toBe([false, true]);
    agentSweep('2026-11-03 13:02:00');
    expect(array_column(agentResults(), 'isError'))->toBe([false, true]);

    // Somebody writes on the French group: that group is looked at, and only it reads the message.
    agentTeamSays('كلمت كامي وهترد السبت', 'T-1', at: '2026-11-03T13:10:00Z', group: '210-2@g.us');
    expect(agentSweep('2026-11-03 13:11:00'))->toMatchArray(['agent' => 'REPLY', 'agent_scope' => 'fr']);
    expect(end($this->claude->calls)['brief'])->toContain('كلمت كامي وهترد السبت');
    expect(agentSweep('2026-11-03 13:12:00')['agent'] ?? null)->toBeNull();
    expect(agentRows('crm_agent_heard')->sole()->handled_at)->not->toBeNull();
});

it('looks at a flagged conversation for the group whose lead it is', function () {
    ['fr' => $camille] = agentTwoGroups();
    agentSweep('2026-11-03 13:01:00');
    agentSweep('2026-11-03 13:02:00');
    agentChat($camille, [['in', 'Quel est le prix ?', '2026-11-03 13:03:00'], ['out', 'أهلا', '2026-11-03 13:04:00']], [
        'flags' => json_encode(['LANGUAGE' => ['at' => '2026-11-03T13:05:00+00:00', 'note' => 'بتكتب بالفرنساوي', 'done' => false]]), 'flag_at' => '2026-11-03 13:05:00+00',
    ]);
    expect(agentSweep('2026-11-03 13:14:00'))->toMatchArray(['agent' => 'FLAG', 'agent_scope' => 'fr']);
    expect(end($this->claude->calls)['brief'])->toContain('CHECK THIS NOW: LANGUAGE')->toContain('Camille');
    expect(agentSweep('2026-11-03 13:20:00')['agent'] ?? null)->toBeNull();
});

it('leaves a lead alone on this group from the moment it goes to the other one', function () {
    agentTwoGroups();
    agentChat($this->amal, [['in', 'Bonjour, je veux des cours en français', '2026-11-03 12:00:00']]);
    agentWill(['lead_details', ['lead' => '@Amal']]);
    agentWill(
        ['details', ['lead' => '@Amal', 'section' => 'fr', 'evidence' => '#Bonjour', 'why' => 'بتكتب فرنساوي']],
        ['say', ['text' => 'أمل فرنساوي', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']],
    );
    agentSweep('2026-11-03 13:01:00');
    expect(agentResults()[0]['content'])->toStartWith('done')->toContain('Their own group follows this lead up from now on');
    expect(agentResults()[1])->toMatchArray(['isError' => true])->content->toContain('belongs to another section');
    expect($this->sent)->toBe([]);
    agentSweep('2026-11-03 13:02:00');
    expect(end($this->claude->calls)['brief'])->toContain('Français')->toContain('Amal');
});

it('looks at every group once when the owner asks for a look now', function () {
    agentTwoGroups();
    agentSweep('2026-11-03 13:01:00');
    agentSweep('2026-11-03 13:02:00');
    Carbon::setTestNow('2026-11-03 13:05:00');
    $this->postJson('/api/whatsapp-desks/agent/run')->assertOk();
    $looked = [];
    foreach (['13:06', '13:07'] as $at) {
        expect(agentScreen()['run_requested'])->toBeTrue();
        $done = agentSweep("2026-11-03 {$at}:00");
        expect($done['agent'])->toBe('MANUAL');
        $looked[] = $done['agent_scope'] ?? '';
    }
    expect($looked)->toEqualCanonicalizing(['', 'fr']);
    expect(agentScreen()['run_requested'])->toBeFalse();
    expect(agentSweep('2026-11-03 13:08:00')['agent'] ?? null)->toBeNull();
});

it('puts a section on a group and takes it off again from the page', function () {
    agentTwoGroups();
    $groupOf = fn (string $code): ?string => collect(json_decode(agentDb(fn () => DB::table('crm_settings')->where('academy_id', $this->academy)->value('departments')), true))->firstWhere('code', $code)['group_jid'] ?? null;
    expect($groupOf('fr'))->toBe('210-2@g.us')->and($groupOf('en'))->toBeNull();
    // A save that says nothing of the sections changes none.
    agentSet();
    expect($groupOf('fr'))->toBe('210-2@g.us');

    $save = fn (array $sections): TestResponse => $this->putJson('/api/whatsapp-desks/SALES', ['send_line_id' => $this->line, 'agent' => [
        'enabled' => true, 'mode' => 'LIVE', 'acts' => true, 'every_minutes' => 30, 'group_id' => $this->group, 'per_day' => 25, 'per_person_daily' => 6, 'sections' => $sections,
    ]]);
    $other = $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '300-3@g.us', 'events' => [], 'notices' => []])->assertCreated()->json('target.id');
    $save([['code' => 'fr', 'group_id' => $other]])->assertStatus(422)->assertJsonPath('message', 'GROUP_NOT_FOUND');
    $save([['code' => 'de', 'group_id' => $this->frGroup]])->assertStatus(422)->assertJsonPath('message', 'SECTION_NOT_FOUND');
    expect($groupOf('fr'))->toBe('210-2@g.us');

    // The main group is no group of its own; and none is none.
    $save([['code' => 'fr', 'group_id' => $this->group]])->assertOk();
    expect($groupOf('fr'))->toBeNull();
    expect(end($this->watched))->toBe(['tok-line-1', ['200-2@g.us']]);
    $save([['code' => 'fr', 'group_id' => $this->frGroup]])->assertOk();
    expect(end($this->watched))->toBe(['tok-line-1', ['200-2@g.us', '210-2@g.us']]);

    // The sales page may move the section too: the number listens where it is followed up now.
    $this->putJson('/api/crm/workspace/team', [
        'departments' => [['code' => 'fr', 'name' => 'Français', 'members' => [], 'group_jid' => null, 'group_name' => null]],
        'reminders' => ['enabled' => false, 'times' => [], 'group_jid' => null, 'group_name' => null],
    ])->assertOk();
    expect(end($this->watched))->toBe(['tok-line-1', ['200-2@g.us']]);

    // A group taken off the desk is no section's any more.
    $save([['code' => 'fr', 'group_id' => $this->frGroup]])->assertOk();
    $this->deleteJson("/api/whatsapp-desks/targets/{$this->frGroup}")->assertOk();
    expect($groupOf('fr'))->toBeNull();
    agentSweep();
    expect(end($this->claude->calls)['brief'])->not->toContain('THIS LOOK IS ABOUT ONE GROUP');
});

it('tells each section\'s group about the waits on its own number, and a late lead of its own', function () {
    agentTwoGroups();
    // Both groups hear about waits and late follow-ups; the French number is the French section's.
    foreach ([$this->group, $this->frGroup] as $id) {
        $this->patchJson("/api/whatsapp-desks/targets/{$id}", ['label' => null, 'events' => [], 'notices' => ['WAITING', 'FOLLOWUPS']])->assertOk();
    }
    $number = fn (string $name, ?string $section) => $this->postJson('/api/whatsapp-desks/numbers', ['kind' => 'READ', 'name' => $name, 'desk' => 'SALES', 'department' => $section]);
    $number('x', 'de')->assertStatus(422);
    $lines = ['fr' => $number('رقم الفرنسي', 'fr')->assertCreated()->json('id'), 'en' => $number('رقم الإنجليزي', null)->assertCreated()->json('id')];
    expect(agentRows('crm_inbox_lines')->pluck('department', 'id')->all())->toEqual([$lines['fr'] => 'fr', $lines['en'] => null]);
    // Saved again without a word about the section, it keeps it.
    $this->patchJson("/api/whatsapp-desks/numbers/READ/{$lines['fr']}", ['name' => 'رقم الفرنسي', 'desk' => 'SALES'])->assertOk();
    expect(agentRows('crm_inbox_lines', ['id' => $lines['fr']])->sole()->department)->toBe('fr');

    agentDb(function () use ($lines): void {
        DB::table('crm_settings')->where('academy_id', $this->academy)->update(['inbox' => json_encode(['ai' => false, 'alerts' => true, 'report' => false, 'reply_minutes' => 15])]);
        DB::table('crm_inbox_lines')->where('academy_id', $this->academy)->update(['status' => 'CONNECTED', 'created_at' => '2026-11-01 00:00:00+00']);
        foreach (['fr' => 'Client FR', 'en' => 'Client EN'] as $section => $name) {
            $chat = (string) Str::uuid7();
            DB::table('crm_chats')->insert(['id' => $chat, 'academy_id' => $this->academy, 'line_id' => $lines[$section], 'contact_key' => $name, 'contact_name' => $name,
                'first_at' => '2026-11-03 12:30:00+00', 'last_at' => '2026-11-03 12:30:00+00']);
            DB::table('crm_chat_messages')->insert(['academy_id' => $this->academy, 'chat_id' => $chat, 'wa_id' => 'W-'.$section, 'from_me' => false, 'body' => 'سؤال', 'sent_at' => '2026-11-03 12:30:00+00']);
            Inbox::recount($chat);
        }
        DB::table('crm_leads')->where('academy_id', $this->academy)->update(['follow_up_at' => '2026-11-02', 'next_action' => 'CONTACT']);
    });
    agentSweep();
    $texts = collect($this->sent)->groupBy('to')->map(fn (Collection $m): string => $m->pluck('text')->implode("\n"));
    expect($texts['210-2@g.us'])->toContain('Client FR')->not->toContain('Client EN');
    expect($texts['200-2@g.us'])->toContain('Client EN')->not->toContain('Client FR');

    $this->sent = [];
    agentDb(fn () => app(LeadReminders::class)->sendNow($this->academy, CarbonImmutable::now()));
    $texts = collect($this->sent)->groupBy('to')->map(fn (Collection $m): string => $m->pluck('text')->implode("\n"));
    expect($texts['210-2@g.us'])->toContain('Camille')->not->toContain('Emily')->not->toContain('Amal');
    expect($texts['200-2@g.us'])->toContain('Emily')->toContain('Amal')->not->toContain('Camille');

    // The French number drops: the French group is told, and the main one only when it alone hears of such things.
    $drops = function () use ($lines): array {
        $this->sent = [];
        agentDb(function () use ($lines): void {
            app(InboxAlerts::class)->lineDown($this->academy, DB::table('crm_inbox_lines')->where('id', $lines['fr'])->first(), CarbonImmutable::now());
        });

        return collect($this->sent)->pluck('to')->all();
    };
    foreach ([$this->group, $this->frGroup] as $id) {
        $this->patchJson("/api/whatsapp-desks/targets/{$id}", ['label' => null, 'events' => [], 'notices' => ['LINE_DOWN']])->assertOk();
    }
    expect($drops())->toBe(['210-2@g.us']);
});

it('tells each section\'s group about its own trials', function () {
    ['fr' => $camille, 'en' => $emily] = agentTwoGroups();
    foreach ([$this->group, $this->frGroup] as $id) {
        $this->patchJson("/api/whatsapp-desks/targets/{$id}", ['label' => null, 'events' => ['TRIAL_STARTED'], 'notices' => []])->assertOk();
    }
    agentDb(function () use ($camille, $emily): void {
        // Listening since before the trials began.
        DB::table('whatsapp_groups')->where('academy_id', $this->academy)->update(['created_at' => '2026-11-01 00:00:00+00', 'updated_at' => '2026-11-01 00:00:00+00']);
        foreach ([$camille, $emily, null] as $i => $lead) {
            DB::table('trials')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'teacher_id' => $this->teacher, 'lead_id' => $lead,
                'lead_name' => $lead === null ? 'No Lead' : null, 'lead_whatsapp' => '+20100000000'.$i, 'timezone' => 'Africa/Cairo', 'scheduled_at_utc' => '2026-11-03 13:10:00+00', 'duration_minutes' => 30, 'status' => 'SCHEDULED']);
        }
    });
    Carbon::setTestNow('2026-11-03 13:10:30');
    $this->clearTenantContext();
    app(GroupAlerts::class)->runForAcademy($this->academy, CarbonImmutable::now());
    Sanctum::actingAs($this->owner);
    $texts = collect($this->sent)->groupBy('to')->map(fn (Collection $m): string => $m->pluck('text')->implode("\n"));
    expect($texts['210-2@g.us'])->toContain('Camille')->not->toContain('Emily')->not->toContain('No Lead');
    expect($texts['200-2@g.us'])->toContain('Emily')->toContain('No Lead')->not->toContain('Camille');
});

// ── to another desk, and from it ─────────────────────────────────────────────

/** The supervision's assistant, on its own group, from the academy's own number. */
function agentSupervision(string $mode): void
{
    $id = test()->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '300-3@g.us', 'events' => [], 'notices' => []])->assertCreated()->json('target.id');
    test()->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => null, 'agent' => [
        'enabled' => true, 'mode' => $mode, 'acts' => false, 'every_minutes' => 30, 'group_id' => $id, 'per_day' => 25, 'per_person_daily' => 6,
    ]])->assertOk();
}

function agentHands(string $text, array $over = []): array
{
    return ['hand_over', $over + ['to' => 'SUPERVISION', 'who' => 'أم يوسف', 'text' => $text, 'why' => 'مش شغل المبيعات']];
}

it('hands a complaint to supervision, whose assistant looks at once and is shown it once', function () {
    agentSet();
    agentSupervision('LIVE');
    agentSweep('2026-11-03 13:01:00');
    agentSweep('2026-11-03 13:02:00'); // both have had their look
    expect($this->claude->calls[0]['brief'])->toContain('OTHER DESKS YOU CAN HAND SOMETHING TO')->toContain('- SUPERVISION = ')->not->toContain('- PAYMENTS = ')->not->toContain('ON TRIAL');

    agentTeamSays('أم يوسف بتقول المدرس مجاش', 'T-1', at: '2026-11-03T13:05:00Z');
    agentWill(agentHands('أم يوسف كتبت على رقم المبيعات إن المدرس مجاش النهارده، محتاجة رد.'), agentHands('تاني'), agentHands('دفعت ٥٠٠ جنيه والمدرس مجاش', ['who' => 'أم علي']), agentHands('كلموها على 01001112223', ['who' => 'أم سارة']), agentHands('سؤال عن الفاتورة', ['to' => 'PAYMENTS']));
    agentWill(['finish', ['summary' => 'حولتها للإشراف']]);
    expect(agentSweep('2026-11-03 13:06:00'))->toMatchArray(['agent' => 'REPLY', 'agent_desk' => 'SALES']);
    $results = agentResults();
    expect(array_column($results, 'isError'))->toBe([false, true, true, true, true]);
    expect($results[0]['content'])->toContain('Do not raise it on your group');
    expect($results[2]['content'])->toContain('not told amounts of money');
    expect($this->sent)->toBe([]);
    expect(agentScreen()['log'][0])->toMatchArray(['kind' => 'HANDOVER', 'status' => 'PENDING', 'handed_to' => ['desk' => 'SUPERVISION', 'section' => null], 'about' => [['kind' => null, 'name' => 'أم يوسف']]]);

    // The next minute it is supervision's.
    agentWill(['say', ['text' => 'أم يوسف بتقول المدرس مجاش، مين يتابع؟', 'about' => ['H1'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => '-']]);
    expect(agentSweep('2026-11-03 13:07:00'))->toMatchArray(['agent' => 'HANDOVER', 'agent_desk' => 'SUPERVISION']);
    expect(end($this->claude->calls)['brief'])->toContain('PASSED TO YOU BY ANOTHER DESK')->toContain('[H1] from ')->toContain('about أم يوسف: "أم يوسف كتبت على رقم المبيعات');
    expect($this->sent)->toBe([['token' => 'tok-own', 'to' => '300-3@g.us', 'text' => 'أم يوسف بتقول المدرس مجاش، مين يتابع؟']]);
    expect(agentScreen()['log'][0]['status'])->toBe('DONE');
    expect(agentSweep('2026-11-03 13:08:00')['agent'] ?? null)->toBeNull();
});

it('tells the desk that hands something over when the other one is only on trial, so somebody is told', function () {
    agentSet();
    agentSupervision('DRY');
    agentWill(agentHands('المدرس مجاش النهارده'));
    agentSweep('2026-11-03 13:01:00');
    expect($this->claude->calls[0]['brief'])->toContain('ON TRIAL: it writes nothing on its group yet');
    expect(agentResults()[0])->toMatchArray(['isError' => false])->content->toContain('nobody has been told')->toContain('your own group');
    // It reads it at its own next look, for the owner's log.
    agentSweep('2026-11-03 13:02:00');
    expect(end($this->claude->calls)['brief'])->toContain('DRY RUN')->toContain('المدرس مجاش النهارده');
});

it('hands nothing over in a dry run, and nothing to a desk whose assistant is off', function () {
    agentSet(['mode' => 'DRY']);
    agentWill(agentHands('المدرس مجاش'));
    agentSweep('2026-11-03 13:01:00');
    expect($this->claude->calls[0]['brief'])->not->toContain('OTHER DESKS YOU CAN HAND');
    expect(agentResults()[0])->toMatchArray(['isError' => true])->content->toContain('has no assistant');

    agentSupervision('LIVE');
    agentSweep('2026-11-03 13:02:00');
    $this->postJson('/api/whatsapp-desks/agent/run')->assertOk();
    agentWill(agentHands('المدرس مجاش'));
    agentSweep('2026-11-03 13:05:00');
    expect(agentResults()[0]['content'])->toContain('not handed over');
    expect(agentRows('crm_agent_actions', ['kind' => 'HANDOVER'])->sole()->status)->toBe('DRY');
    expect(agentSweep('2026-11-03 13:06:00')['agent'] ?? null)->toBeNull();
});

// ── the switch ───────────────────────────────────────────────────────────────

// ── what cannot wait ─────────────────────────────────────────────────────────

/** The desk reads its conversations and tells its group who is waiting; the owner is there in person. */
function urgentDesk(array $agent = [], array $reading = [], bool $owner = true): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    app(ModuleBilling::class)->setDisabledFeatures(test()->academy, 'MANAGEMENT', [], ['crm_inbox']);
    agentDb(function (): void {
        $inbox = json_encode(['ai' => true, 'alerts' => true, 'report' => false]);
        DB::table('crm_settings')->where('academy_id', test()->academy)->update(['inbox' => $inbox]);
        // Only what a test asks for is looked at: no late leads of the setup's.
        DB::table('crm_leads')->where('academy_id', test()->academy)->update(['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']);
    });
    test()->putJson('/api/whatsapp-desks/reading', $reading + [
        'reply_minutes' => 15, 'escalate_minutes' => 60, 'from' => '10:00', 'to' => '22:00', 'all_day' => false,
        'alerts' => true, 'report' => false, 'report_time' => '22:00',
    ])->assertOk();
    test()->patchJson('/api/whatsapp-desks/targets/'.test()->group, ['label' => null, 'events' => [], 'notices' => ['WAITING']])->assertOk();
    if ($owner) {
        urgentOwner();
    }
    agentSet($agent + ['every_minutes' => 120]);
    agentSweep('2026-11-03 13:00:00'); // the wide look is behind us
    test()->sent = [];
    test()->claude->calls = [];
}

function urgentOwner(): void
{
    test()->postJson('/api/whatsapp-desks/SALES/targets', ['type' => 'person', 'phone' => '+201000000009', 'label' => 'Ahmed', 'events' => [], 'notices' => ['URGENT']])->assertCreated();
}

/** One more message in a conversation, at its own minute (UTC). */
function urgentSay(string $chatId, string $who, ?string $text, string $at, string $kind = 'text'): void
{
    agentDb(function () use ($chatId, $who, $text, $at, $kind): void {
        DB::table('crm_chat_messages')->insert(['academy_id' => test()->academy, 'chat_id' => $chatId, 'wa_id' => (string) Str::uuid7(), 'from_me' => $who === 'out', 'kind' => $kind, 'body' => $text, 'sent_at' => $at.'+00']);
        DB::table('crm_chats')->where('id', $chatId)->update(['last_at' => $at.'+00']);
        Inbox::recount($chatId);
    });
}

/** @return list<array{0: string, 1: string}> to whom, and the first line of it */
function urgentSent(): array
{
    return array_map(fn (array $m): array => [$m['to'], strtok($m['text'], "\n")], test()->sent);
}

const URGENT_SUBSCRIBE = ['urgent' => 'SUBSCRIBE', 'urgent_note' => 'عايزة تشترك وبتسأل تدفع إزاي'];

it('follows up a customer who wants to subscribe: told in two minutes, reminded, then the owner in private, then every half hour', function () {
    urgentDesk();
    // Three times today already: an ordinary message about her would be refused.
    agentDb(function (): void {
        foreach (['08:10', '09:20', '10:30'] as $at) {
            DB::table('crm_agent_actions')->insert(['id' => (string) Str::uuid7(), 'academy_id' => $this->academy, 'kind' => 'SAY', 'status' => 'DONE', 'text' => 'x',
                'lead_ids' => json_encode([$this->amal]), 'user_ids' => '[]', 'payload' => '{}', 'created_at' => "2026-11-03 {$at}:00+00"]);
        }
    });
    $chat = agentChat($this->amal, [['in', 'عايزة أشترك، أدفع إزاي؟', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك دلوقتي', 'leads' => ['@Amal'], 'people' => [], 'why' => 'مستعجل']], ['finish', ['summary' => 'بلّغت']]);

    expect(agentSweep('2026-11-03 13:06:00'))->toBe([]);
    expect($this->claude->read)->toBe([]);
    expect(agentSweep('2026-11-03 13:07:00'))->toMatchArray(['read' => 1, 'agent' => 'FLAG']);
    expect($this->claude->calls[0]['brief'])->toContain('URGENT', 'عايزة تشترك وبتسأل تدفع إزاي');
    expect(urgentSent())->toBe([['200-2@g.us', 'أمل عايزة تشترك دلوقتي']]);

    // The wait's own alert has nothing to add for the same customer on the same group.
    foreach (['13:12', '13:16'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toHaveCount(1);
    expect(agentSweep('2026-11-03 13:17:00'))->toMatchArray(['urgent' => 1]);
    expect($this->sent[1])->to->toBe('200-2@g.us')->text->toContain('تذكير', 'Amal', 'الانتظار: 12 دقيقة', 'اللي ماسك الرقم');
    foreach (['13:18', '13:30', '13:36'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toHaveCount(2);
    expect(agentSweep('2026-11-03 13:37:00'))->toMatchArray(['urgent' => 1]);
    expect($this->sent[2])->to->toBe('201000000009@s.whatsapp.net')->text->toContain('محدش اتصرف', 'Amal', '3:07 م');
    foreach (['13:38', '14:06'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toHaveCount(3);
    // He was told and nobody has answered her: the group hears of it every half hour from now on.
    foreach (['14:07', '14:08', '14:36', '14:37'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect(array_slice(urgentSent(), 3))->toBe([['200-2@g.us', '*تذكير: مستعجل ولسه مفتوح*'], ['200-2@g.us', '*تذكير: مستعجل ولسه مفتوح*']]);
    // One look by the model, whatever the clock did after it.
    expect($this->claude->calls)->toHaveCount(1);
    expect(agentRows('crm_urgent_matters')->sole()->closed_at)->toBeNull();

    urgentSay($chat, 'out', 'أهلا بحضرتك، دي طريقة الدفع', '2026-11-03 14:45:00');
    agentSweep('2026-11-03 14:46:00');
    expect(agentRows('crm_urgent_matters')->sole())->closed_why->toBe('DONE')->told_jid->toBe('200-2@g.us');

    // The page tells them apart from what the assistant says by itself, and the owner's word is in the log.
    $said = collect($this->getJson('/api/whatsapp-desks')->assertOk()->json('desks.0.agent.log'))->pluck('urgent')->filter()->values()->all();
    expect($said)->toBe(['REMINDER', 'REMINDER', 'REMINDER', 'FIRST']);
    expect(agentRows('crm_reminder_log')->filter(fn (object $r): bool => str_starts_with($r->dedupe_key, 'urgent-owner:'))->sole()->status)->toBe('SENT');
});

it('is held back by no limit of the day, and takes nothing off it', function () {
    urgentDesk(['per_day' => 5]);
    $said = fn (string $at, array $payload = []) => DB::table('crm_agent_actions')->insert(['id' => (string) Str::uuid7(), 'academy_id' => $this->academy, 'kind' => 'SAY', 'status' => 'DONE',
        'text' => 'x', 'lead_ids' => '[]', 'user_ids' => '[]', 'payload' => json_encode((object) $payload), 'created_at' => "2026-11-03 {$at}:00+00"]);
    agentDb(function () use ($said): void {
        array_map($said, ['08:10', '08:20', '08:30', '08:40', '08:50']);
    });
    $basma = agentLead('Basma', '+201112223335');
    agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['find_leads', ['query' => 'Basma']]);
    agentWill(
        ['say', ['text' => 'أمل عايزة تشترك وبسمة متأخرة', 'leads' => ['@Amal', '@Basma'], 'people' => [], 'why' => 'x']],
        ['say', ['text' => 'أمل عايزة تشترك', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']],
    );
    agentSweep('2026-11-03 13:07:00');
    expect(array_column(agentResults(), 'isError'))->toBe([true, false]);
    expect(agentResults()[0]['content'])->toContain('URGENT may still be told');
    expect(urgentSent())->toBe([['200-2@g.us', 'أمل عايزة تشترك']]);

    // A day of urgent matters alone leaves the day's ordinary messages as they were.
    agentDb(function () use ($said): void {
        DB::table('crm_agent_actions')->where('academy_id', $this->academy)->delete();
        array_map(fn (string $at) => $said($at, ['urgent' => 'FIRST']), ['08:10', '08:20', '08:30', '08:40', '08:50']);
    });
    agentWill(['find_leads', ['query' => 'Basma']]);
    agentWill(['say', ['text' => 'بسمة متأخرة', 'leads' => ['@Basma'], 'people' => [], 'why' => 'x']]);
    agentSweep('2026-11-03 15:01:00');
    expect(array_column(agentResults(), 'isError'))->toBe([false]);
});

it('says nothing when somebody has answered, before or after it was read', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-03 13:05:00'], ['out', 'أهلا بحضرتك', '2026-11-03 13:06:00']]);
    agentSweep('2026-11-03 13:08:00');
    expect($this->claude->read)->toBe([]);

    // Read as urgent while Claude's bigger model is down; the rep answers before it is back.
    urgentSay($chat, 'in', 'طيب أدفع إزاي؟', '2026-11-03 13:10:00');
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    $this->claude->turns[] = new AiUnavailable('overloaded');
    expect(agentSweep('2026-11-03 13:12:00'))->toMatchArray(['read' => 1]);
    urgentSay($chat, 'out', 'بعتلك الرابط', '2026-11-03 13:13:00');
    foreach (['13:14', '13:18', '13:40'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toBe([]);
    expect(agentRows('crm_urgent_matters')->sole())->closed_why->toBe('DONE')->told_at->toBeNull();

    // Nobody had to be told of the first one: the next is a matter of its own, an hour on or not.
    urgentSay($chat, 'in', 'الرابط مش بيفتح ومش عارفة أدفع', '2026-11-03 13:45:00');
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل مش عارفة تدفع', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'بلّغت']]);
    agentSweep('2026-11-03 13:47:00');
    expect(urgentSent())->toBe([['200-2@g.us', 'أمل مش عارفة تدفع']]);
});

it('tells the group itself when the assistant could not look, and reminds it once', function () {
    urgentDesk();
    agentChat($this->amal, [['in', 'الرابط مش شغال والحصة بدأت', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = ['urgent' => 'CLASS', 'urgent_note' => 'مش عارفة تدخل الحصة، كلموها على 01055550001'];
    $this->claude->turns = [new AiUnavailable('overloaded'), new AiUnavailable('overloaded')];
    foreach (['13:07', '13:08', '13:12'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toBe([]);
    agentSweep('2026-11-03 13:13:00');
    expect(urgentSent())->toBe([['200-2@g.us', '*مستعجل: محتاج تصرف دلوقتي*']]);
    expect($this->sent[0]['text'])->toContain('Amal', 'مش عارفة تدخل الحصة')->not->toContain('01055550001');
    foreach (['13:14', '13:20', '13:22', '13:23', '13:35'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect(urgentSent())->toBe([['200-2@g.us', '*مستعجل: محتاج تصرف دلوقتي*'], ['200-2@g.us', '*تذكير: مستعجل ولسه مفتوح*']]);
});

it('leaves what the assistant does not find urgent to the ordinary alert, and does not ask it twice', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'بكام الاشتراك؟', '2026-11-03 13:05:00']]);
    $this->claude->readings = [URGENT_SUBSCRIBE, URGENT_SUBSCRIBE];
    agentSweep('2026-11-03 13:07:00');
    expect($this->claude->calls)->toHaveCount(1);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('NOT_URGENT');
    // She writes again in the same wait: read again, judged already.
    urgentSay($chat, 'in', 'حد موجود؟', '2026-11-03 13:09:00');
    agentSweep('2026-11-03 13:11:00');
    expect($this->claude->read)->toHaveCount(2);
    expect($this->claude->calls)->toHaveCount(1);
    expect($this->sent)->toBe([]);
    expect(agentSweep('2026-11-03 13:20:00'))->toMatchArray(['alerts' => 1]);
    expect($this->sent)->toHaveCount(1)->and($this->sent[0]['text'])->toContain('Amal')->not->toContain('محتاج تصرف دلوقتي');
});

it('writes it all down and tells nobody in a trial run, whose group still hears the ordinary alert', function () {
    urgentDesk(['mode' => 'DRY']);
    agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    foreach (['13:07', '13:17'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect(agentRows('crm_agent_actions', ['kind' => 'SAY'])->map(fn (object $a): array => [$a->status, json_decode($a->payload, true)['urgent'] ?? null])->all())
        ->toBe([['DRY', 'FIRST'], ['DRY', 'REMINDER']]);
    agentSweep('2026-11-03 13:21:00');
    agentSweep('2026-11-03 13:38:00');
    expect($this->sent)->toHaveCount(1)->and($this->sent[0])->to->toBe('200-2@g.us')->text->toContain('Amal')->not->toContain('تذكير');

    // Live from now on: what only the trial run said has been told to nobody yet.
    agentSet(['every_minutes' => 120]);
    $this->sent = [];
    agentSweep('2026-11-03 13:40:00');
    agentSweep('2026-11-03 13:41:00');
    expect(urgentSent())->toBe([['200-2@g.us', '*مستعجل: محتاج تصرف دلوقتي*']]);
});

it('at night tells whoever is on shift, and the owner in the morning if nobody acted', function () {
    urgentDesk([], ['all_day' => true]);
    // 02:00 in Cairo.
    agentSweep('2026-11-03 23:59:00');
    $this->sent = [];
    agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-04 00:00:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    foreach (['00:02', '00:12', '00:32', '02:00'] as $at) {
        agentSweep("2026-11-04 {$at}:00");
    }
    expect(array_column($this->sent, 'to'))->toBe(['200-2@g.us', '200-2@g.us']);
    // Ten in the morning.
    agentSweep('2026-11-04 08:00:00');
    expect(collect($this->sent)->where('to', '201000000009@s.whatsapp.net'))->toHaveCount(1);
});

it('tells nobody but the group until the owner adds himself, and never a group in his place', function () {
    urgentDesk(owner: false);
    $this->patchJson("/api/whatsapp-desks/targets/{$this->group}", ['label' => null, 'events' => [], 'notices' => ['WAITING', 'URGENT']])->assertOk();
    // The review's notes are another thing: whoever hears them alone is not told of this.
    $this->postJson('/api/whatsapp-desks/SALES/targets', ['type' => 'person', 'phone' => '+201000000008', 'label' => 'Omar', 'events' => [], 'notices' => ['WATCH']])->assertCreated();
    agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    foreach (['13:07', '13:17', '13:40'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect(array_column($this->sent, 'to'))->toBe(['200-2@g.us', '200-2@g.us']);
    urgentOwner();
    agentSweep('2026-11-03 13:41:00');
    expect(array_column($this->sent, 'to'))->toBe(['200-2@g.us', '200-2@g.us', '201000000009@s.whatsapp.net']);
});

it('raises a booked trial that is close with no link in its conversation, until the link is sent', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'تمام على الساعة ٤', '2026-11-03 12:00:00'], ['out', 'اتحجزت', '2026-11-03 12:01:00']], ['read_upto' => '2026-11-03 12:01:00+00']);
    $other = agentLead('Basma', '+201112223335', ['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']);
    agentChat($other, [['out', 'رابط الحصة https://meet.google.com/abc-defg-hij', '2026-11-03 12:02:00']]);
    agentDb(function () use ($other): void {
        foreach ([$this->amal, $other] as $i => $lead) {
            DB::table('trials')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'teacher_id' => $this->teacher, 'lead_id' => $lead, 'lead_whatsapp' => '+20100000000'.$i,
                'timezone' => 'Africa/Cairo', 'scheduled_at_utc' => '2026-11-03 14:00:00+00', 'duration_minutes' => 30, 'status' => 'SCHEDULED', 'created_at' => '2026-11-03 12:01:00+00']);
        }
    });
    agentSweep('2026-11-03 13:15:00');
    expect(agentRows('crm_urgent_matters'))->toHaveCount(0);
    agentWill(['say', ['text' => 'تجربة أمل الساعة ٤ ومفيش رابط', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    expect(agentSweep('2026-11-03 13:20:00'))->toMatchArray(['agent' => 'FLAG']);
    expect($this->claude->calls[0]['brief'])->toContain('الحصة التجريبية الساعة 16:00');
    expect(urgentSent())->toBe([['200-2@g.us', 'تجربة أمل الساعة ٤ ومفيش رابط']]);
    expect(agentRows('crm_urgent_matters')->sole())->kind->toBe('TRIAL')->chat_id->toBe($chat);

    // Our own site's link is not the lesson's.
    urgentSay($chat, 'out', 'https://example.test/pricing', '2026-11-03 13:22:00');
    agentSweep('2026-11-03 13:30:00');
    expect($this->sent)->toHaveCount(2);
    urgentSay($chat, 'out', 'https://us05web.zoom.us/j/123', '2026-11-03 13:35:00');
    foreach (['13:36', '13:50', '13:51'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toHaveCount(2);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');
});

it('chases the link of a trial agreed in the chat until its hour, and then only somebody left outside', function () {
    urgentDesk();
    $trial = fn (string $time): array => ['stage' => 'TRIAL_AGREED', 'urgent' => 'TRIAL', 'urgent_note' => 'التجربة قربت ومفيش رابط', 'urgent_time' => $time];
    // 15:05 in Cairo. An hour nobody named, one that is not close, and one already gone are no such matter.
    $chat = agentChat($this->amal, [['out', 'التجربة النهارده إن شاء الله', '2026-11-03 13:04:00'], ['in', 'تمام مستنية', '2026-11-03 13:05:00']]);
    foreach (['13:07' => '', '13:10' => '17:30', '13:13' => '14:30'] as $at => $time) {
        $this->claude->readings[] = $trial($time);
        agentSweep("2026-11-03 {$at}:00");
        urgentSay($chat, 'in', 'تمام', "2026-11-03 {$at}:40");
    }
    expect($this->claude->read)->toHaveCount(3);
    expect(agentRows('crm_urgent_matters'))->toHaveCount(0);

    urgentSay($chat, 'in', 'هستنى الرابط', '2026-11-03 13:20:00');
    $this->claude->readings[] = $trial('16:00');
    agentWill(['say', ['text' => 'أمل تجربتها الساعة ٤ ومفيش رابط', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    agentSweep('2026-11-03 13:22:00');
    agentSweep('2026-11-03 13:32:00');
    expect($this->sent)->toHaveCount(2);
    expect(CarbonImmutable::parse(agentRows('crm_urgent_matters')->sole()->due_at)->utc()->format('H:i'))->toBe('14:00');

    // It began and she cannot get in: said at once, though the link was still being chased.
    urgentSay($chat, 'in', 'الرابط مش بيفتح', '2026-11-03 13:50:00');
    $this->claude->readings[] = ['urgent' => 'CLASS', 'urgent_note' => 'مش عارفة تدخل'];
    agentWill(['say', ['text' => 'أمل مش عارفة تدخل', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    agentSweep('2026-11-03 13:52:00');
    expect(end($this->sent)['text'])->toBe('أمل مش عارفة تدخل');
    expect(agentRows('crm_urgent_matters')->map(fn (object $m): array => [$m->kind, $m->closed_why])->all())->toBe([['TRIAL', 'LET_GO'], ['CLASS', null]]);
});

it('stops at the trial\'s hour, and tells the owner nothing about a link nobody needs any more', function () {
    urgentDesk();
    agentChat($this->amal, [['in', 'هستنى الرابط', '2026-11-03 13:40:00']]);
    $this->claude->readings[] = ['urgent' => 'TRIAL', 'urgent_note' => 'ومفيش رابط', 'urgent_time' => '16:00'];
    agentWill(['say', ['text' => 'أمل تجربتها الساعة ٤', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    foreach (['13:42', '13:52', '14:00', '14:12', '14:13'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    // The group twice, and then only the ordinary alert of somebody waiting.
    expect(collect($this->sent)->where('to', '201000000009@s.whatsapp.net'))->toHaveCount(0);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('LET_GO');
});

it('is told on the group that it was dealt with out of sight, and reminds nobody after that', function () {
    urgentDesk();
    agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    agentSweep('2026-11-03 13:07:00');
    agentTeamSays('كلمتها تليفون وخلصنا', 'T-1', quoted: 'wamid.'.count($this->sent), at: '2026-11-03T13:10:00Z');
    $basma = agentLead('Basma', '+201112223335', ['follow_up_at' => '2026-11-02']);
    agentWill(['find_leads', ['query' => 'Basma']]);
    agentWill(['urgent_handled', ['lead' => '@Basma', 'message' => 'M1']], ['urgent_handled', ['lead' => '@Amal', 'message' => 'M9']], ['urgent_handled', ['lead' => '@Amal', 'message' => 'M1']]);
    expect(agentSweep('2026-11-03 13:11:00'))->toMatchArray(['agent' => 'REPLY']);
    expect(end($this->claude->calls)['brief'] ?? '')->toContain('Amal');
    expect(collect($this->claude->calls)->pluck('brief')->implode(' '))->toContain('URGENT, the group was told');
    expect(array_column(agentResults(), 'isError'))->toBe([true, true, false]);
    foreach (['13:17', '13:37', '13:40'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect(collect($this->sent)->filter(fn (array $m): bool => str_contains($m['text'], 'تذكير: لسه') || str_contains($m['text'], 'محدش اتصرف')))->toHaveCount(0);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');

    // Her chat still shows no answer. Neither the owner nor the hourly word begins, until she writes again.
    urgentMinutes('14:05');
    expect(urgentMinutes('14:20', '15:05', '16:10'))->toBe([]);
    expect(collect($this->sent)->where('to', '201000000009@s.whatsapp.net'))->toHaveCount(0);
    urgentSay(agentRows('crm_chats', ['lead_id' => $this->amal])->sole()->id, 'in', 'لسه مستنية', '2026-11-03 16:11:00');
    expect(array_column(urgentMinutes('16:13'), 1))->toBe(['group', 'owner']);
});

it('tells each section\'s own group, and the group of the number for somebody who is no lead', function () {
    ['fr' => $camille] = agentTwoGroups();
    urgentDesk(['sections' => [['code' => 'fr', 'group_id' => $this->frGroup]]]);
    agentSweep('2026-11-03 13:01:00'); // the French group's wide look
    $this->claude->calls = [];
    agentChat($camille, [['in', 'Je veux payer', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'كامي عايزة تدفع', 'leads' => ['@Camille'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    expect(agentSweep('2026-11-03 13:07:00'))->toMatchArray(['agent' => 'FLAG', 'agent_scope' => 'fr']);
    expect(urgentSent())->toBe([['210-2@g.us', 'كامي عايزة تدفع']]);

    // A family already with us, on a number of no section: no lead, so no look, and it is told at once.
    $this->sent = [];
    agentDb(function (): void {
        $chat = (string) Str::uuid7();
        DB::table('crm_chats')->insert(['id' => $chat, 'academy_id' => $this->academy, 'line_id' => DB::table('crm_inbox_lines')->where('academy_id', $this->academy)->value('id'),
            'contact_key' => '+201099999999', 'contact_name' => 'Om Ali', 'first_at' => '2026-11-03 13:08:00+00', 'last_at' => '2026-11-03 13:08:00+00']);
        DB::table('crm_chat_messages')->insert(['academy_id' => $this->academy, 'chat_id' => $chat, 'wa_id' => 'OA', 'from_me' => false, 'body' => 'ابني واقف بره الحصة', 'sent_at' => '2026-11-03 13:08:00+00']);
        Inbox::recount($chat);
    });
    $this->claude->readings[] = ['stage' => 'NOT_A_LEAD', 'urgent' => 'CLASS', 'urgent_note' => 'ابنها مش عارف يدخل الحصة'];
    agentSweep('2026-11-03 13:10:00');
    expect(urgentSent())->toBe([['200-2@g.us', '*مستعجل: محتاج تصرف دلوقتي*']]);
    expect($this->sent[0]['text'])->toContain('Om Ali', 'ابنها مش عارف يدخل الحصة');
});

it('keeps the ordinary flags for when a conversation is quiet, and reads nobody early without the assistant', function () {
    urgentDesk();
    agentChat($this->amal, [['in', 'سلام، قیمت چند است؟', '2026-11-03 13:03:00'], ['out', 'أهلا بحضرتك', '2026-11-03 13:04:00'], ['in', '؟', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = ['check' => 'LANGUAGE', 'check_note' => 'بيكتب بالفارسي واتردله بالعربي'];
    expect(agentSweep('2026-11-03 13:07:00'))->toMatchArray(['read' => 1])->not->toHaveKey('agent');
    expect(agentSweep('2026-11-03 13:14:00'))->toBe([]);
    expect(agentSweep('2026-11-03 13:15:00'))->toMatchArray(['agent' => 'FLAG']);

    agentSet(['enabled' => false]);
    $basma = agentLead('Basma', '+201112223335', ['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']);
    agentChat($basma, [['in', 'عايزة أشترك', '2026-11-03 13:20:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentSweep('2026-11-03 13:24:00');
    expect($this->claude->read)->toHaveCount(1);
    expect(agentSweep('2026-11-03 13:30:00'))->toMatchArray(['read' => 1]);
    expect(agentRows('crm_urgent_matters'))->toHaveCount(0);
});

/** Sweep on each of these minutes of 3 November (UTC), and say what each sent and to whom. */
function urgentMinutes(string ...$minutes): array
{
    $out = [];
    foreach ($minutes as $at) {
        $before = count(test()->sent);
        agentSweep(strlen($at) > 5 ? "2026-11-{$at}:00" : "2026-11-03 {$at}:00");
        $now = array_map(fn (array $m): array => [$at, ['200-2@g.us' => 'group', '201000000009@s.whatsapp.net' => 'owner'][$m[0]] ?? $m[0], $m[1]], array_slice(urgentSent(), $before));
        // Who of them is written to first is nobody's business; what one is told first is.
        usort($now, fn (array $a, array $b): int => $a[1] <=> $b[1]);
        array_push($out, ...$now);
    }

    return $out;
}

const URGENT_WAIT = '*عملاء مستنيين رد*';
const URGENT_OWNER_WAIT = '*عملاء لسه محدش رد عليهم*';
const URGENT_REMINDER = '*تذكير: مستعجل ولسه مفتوح*';
const URGENT_OWNER = '*مستعجل ولسه محدش اتصرف*';
const URGENT_MORNING = '*اللي لسه مفتوح في المبيعات*';

it('reminds the group every hour of whoever nobody answers, and tells the owner once', function () {
    urgentDesk();
    // A person who hears of every wait: her own phone is not rung every hour.
    $this->postJson('/api/whatsapp-desks/SALES/targets', ['type' => 'person', 'phone' => '+201000000007', 'label' => 'Nada', 'events' => [], 'notices' => ['WAITING']])->assertCreated();
    $nada = '201000000007@s.whatsapp.net';
    $amal = agentChat($this->amal, [['in', 'بكام الاشتراك؟', '2026-11-03 13:05:00']]);
    $basma = agentChat(agentLead('Basma', '+201112223335', ['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']), [['in', 'مواعيدكم إيه؟', '2026-11-03 13:25:00']]);
    expect(urgentMinutes('13:07', '13:20', '13:40', '14:04'))->toBe([
        ['13:20', $nada, URGENT_WAIT], ['13:20', 'group', URGENT_WAIT], ['13:40', $nada, URGENT_WAIT], ['13:40', 'group', URGENT_WAIT],
    ]);
    // The hour: the group a second time, and the owner.
    expect(urgentMinutes('14:05', '14:06'))->toBe([['14:05', $nada, URGENT_WAIT], ['14:05', 'group', URGENT_WAIT], ['14:05', 'owner', URGENT_OWNER_WAIT]]);
    expect(collect($this->sent)->firstWhere('to', '201000000009@s.whatsapp.net')['text'])->toContain('Amal', 'الانتظار: ساعة', '«بكام الاشتراك؟»')->not->toContain('Basma');
    expect(urgentMinutes('14:25'))->toBe([['14:25', $nada, URGENT_WAIT], ['14:25', 'group', URGENT_WAIT], ['14:25', 'owner', URGENT_OWNER_WAIT]]);
    // From then on once an hour, both of them in one message, on the group alone.
    expect(urgentMinutes('15:04', '15:05', '15:25', '16:04', '16:05'))->toBe([['15:05', 'group', URGENT_WAIT], ['16:05', 'group', URGENT_WAIT]]);
    expect(end($this->sent)['text'])->toContain('Amal', 'Basma', 'اللي ماسك الرقم دلوقتي');
    expect(agentRows('crm_urgent_matters'))->toHaveCount(0);

    // "ok" on the group is not an answer to her; an answer in her chat is.
    agentTeamSays('تم', 'T-ok', at: '2026-11-03T16:06:00Z');
    urgentSay($basma, 'out', 'المواعيد من ٤ لـ ٩', '2026-11-03 16:07:00');
    expect(array_column(urgentMinutes('16:08', '17:05'), 0))->toBe(['17:05']);
    expect(end($this->sent)['text'])->toContain('Amal')->not->toContain('Basma');
    urgentSay($amal, 'out', 'الاشتراك ٨٠٠', '2026-11-03 17:06:00');
    expect(urgentMinutes('18:05', '19:05'))->toBe([]);
});

it('keeps to the daytime with the hourly reminder, and lets a wait go after a day', function () {
    urgentDesk([], ['all_day' => true]);
    // 21:30 in Cairo.
    agentChat($this->amal, [['in', 'بكام الاشتراك؟', '2026-11-03 19:30:00']]);
    $basma = agentLead('Basma', '+201112223335', ['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']);
    expect(array_column(urgentMinutes('19:32', '19:45', '20:30', '21:30', '23:30', '04 03:30', '04 07:59'), 0))->toBe(['19:45', '20:30']);
    // Ten in the morning: the owner has the list, the group its reminder.
    expect(urgentMinutes('04 08:00', '04 08:01', '04 08:30'))->toBe([['04 08:00', 'group', URGENT_WAIT], ['04 08:00', 'owner', URGENT_MORNING]]);
    expect(array_column(urgentMinutes('04 09:00', '04 18:59', '04 19:31', '04 19:59'), 0))->toBe(['04 09:00', '04 18:59']);
});

it('leaves an academy without the sales assistant exactly as it was, and one on trial too', function (array $agent) {
    urgentDesk($agent);
    $chat = agentChat($this->amal, [['out', 'هبعتلك الرابط', '2026-11-03 13:04:00'], ['in', 'بكام الاشتراك؟', '2026-11-03 13:05:00']]);
    $basma = agentChat(agentLead('Basma', '+201112223335', ['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']), [['in', 'ممكن أعرف المواعيد؟', '2026-11-03 13:06:00']]);
    $off = ($agent['enabled'] ?? true) === false;
    $this->claude->readings = [
        ['urgent' => 'ARRANGING', 'urgent_note' => 'x', 'promise' => 'LINK', 'promise_note' => 'x', 'promise_time' => '2026-11-03 15:04'], ['awaiting_reply' => false],
    ];
    if ($off) {
        // Read once it is quiet, told at fifteen minutes and at an hour, and never again; a reading ends a wait.
        expect(urgentMinutes('13:08', '13:14', '13:15', '13:16', '13:20', '13:21', '14:05', '15:05', '16:05', '04 08:00', '04 09:00'))
            ->toBe([['13:20', 'group', URGENT_WAIT], ['14:05', 'group', URGENT_WAIT]]);
        expect($this->claude->read)->toHaveCount(2);
        expect($this->claude->asked[0])->not->toContain('ARRANGING')->not->toContain('promise');
        expect($this->claude->asked[1])->not->toContain('promise', 'promise_note', 'promise_time');
        expect(agentRows('crm_chats', ['id' => $basma])->sole()->waiting_since)->toBeNull();
        expect(agentRows('crm_urgent_matters'))->toHaveCount(0);
        $notices = collect($this->getJson('/api/whatsapp-desks')->json('desks'))->firstWhere('desk', 'SALES')['notices'];
        expect($notices)->toContain('WATCH')->not->toContain('URGENT');
    } else {
        // Its log says what it would do; the group hears what it heard before, and the owner nothing.
        $heard = urgentMinutes('13:08', '13:20', '13:21', '14:05', '14:06', '15:05', '16:05', '04 08:00', '04 09:00');
        expect(array_values(array_unique(array_column($heard, 2))))->toBe([URGENT_WAIT]);
        expect(array_column($heard, 1))->each->toBe('group');
        expect(array_column($heard, 0))->toBe(['13:20', '13:21', '14:05', '14:06']);
    }
})->with(['off' => [['enabled' => false]], 'on trial' => [['mode' => 'DRY']]]);

it('treats a voice note in answer to our question as urgent, and lets no reading call it answered', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'عايزة حصة تجريبية', '2026-11-03 12:30:00'], ['out', 'دلوقتي مناسب للأولاد؟', '2026-11-03 13:03:00']], ['read_upto' => '2026-11-03 13:03:00+00']);
    urgentSay($chat, 'in', null, '2026-11-03 13:05:00', 'audio');
    // The reading contradicts itself: what it calls urgent is not answered.
    $this->claude->readings[] = ['awaiting_reply' => false, 'urgent' => 'ARRANGING', 'urgent_note' => 'ردت بفويس على ميعاد التجريبي، لازم حد يسمعه'];
    agentWill(['say', ['text' => 'أمل ردت بفويس على ميعاد التجريبي', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    expect(urgentMinutes('13:07', '13:17', '13:20', '13:37', '14:05', '14:07'))->toBe([
        ['13:07', 'group', 'أمل ردت بفويس على ميعاد التجريبي'], ['13:17', 'group', URGENT_REMINDER], ['13:37', 'owner', URGENT_OWNER], ['14:07', 'group', URGENT_REMINDER],
    ]);
    expect($this->claude->read[0])->toContain('CUSTOMER: [voice note]');
    expect($this->claude->asked[0])->toContain('ARRANGING');
    expect(agentRows('crm_urgent_matters')->sole())->kind->toBe('ARRANGING')->closed_at->toBeNull();
    expect($this->sent[1]['text'])->toContain('لازم حد يسمعه', 'اللي ماسك الرقم دلوقتي');

    // Said "done" on the group: nothing shows it in her chat, so it goes on. The answer ends it.
    agentTeamSays('تم', 'T-done', at: '2026-11-03T14:10:00Z');
    expect(array_column(urgentMinutes('14:11', '14:37'), 0))->toBe(['14:37']);
    urgentSay($chat, 'out', 'تمام، هنبدأ دلوقتي', '2026-11-03 14:40:00');
    expect(urgentMinutes('14:41', '15:07', '15:41'))->toBe([]);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');
});

it('takes each answer to a question of ours for a matter of its own, but for a quick exchange', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['out', 'إمتى يناسبكم؟', '2026-11-03 13:03:00']]);
    $this->claude->readings = array_fill(0, 3, ['urgent' => 'ARRANGING', 'urgent_note' => 'ردت بفويس على الميعاد']);
    foreach (range(1, 3) as $i) {
        agentWill(['say', ['text' => "أمل ردت {$i}", 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    }
    urgentSay($chat, 'in', null, '2026-11-03 13:05:00', 'audio');
    expect(array_column(urgentMinutes('13:07'), 2))->toBe(['أمل ردت 1']);
    urgentSay($chat, 'out', 'الساعة ٤ مناسب؟', '2026-11-03 13:08:00');
    urgentSay($chat, 'in', null, '2026-11-03 13:10:00', 'audio');
    expect(urgentMinutes('13:09', '13:12'))->toBe([]);
    // Left like that, it is still a wait: the ordinary alert has it.
    expect(array_column(urgentMinutes('13:25'), 2))->toBe([URGENT_WAIT]);
    urgentSay($chat, 'out', 'طيب دلوقتي؟', '2026-11-03 13:28:00');
    urgentSay($chat, 'in', null, '2026-11-03 13:33:00', 'audio');
    expect(array_column(urgentMinutes('13:29', '13:35'), 2))->toBe(['أمل ردت 2']);
});

it('ends a wait on a closing word only, never on what cannot be read or on a question', function (string $kind, ?string $text, bool $waits) {
    urgentDesk();
    $chat = agentChat($this->amal, [['out', 'أهلا بحضرتك', '2026-11-03 13:00:00']], ['read_upto' => '2026-11-03 13:00:00+00']);
    urgentSay($chat, 'in', $text, '2026-11-03 13:05:00', $kind);
    urgentSay($chat, 'in', 'شكرا', '2026-11-03 13:05:10');
    $this->claude->readings[] = ['awaiting_reply' => false];
    agentSweep('2026-11-03 13:08:00');
    expect($this->claude->read)->toHaveCount(1);
    $row = agentRows('crm_chats', ['id' => $chat])->sole();
    expect($row->waiting_since !== null)->toBe($waits)->and($row->awaiting_reply)->toBe($waits);
})->with([
    'a voice note' => ['audio', null, true], 'a picture' => ['image', 'اتفضلي', true], 'a file' => ['document', null, true],
    'a question' => ['text', 'طيب والسعر كام؟', true], 'a question with no mark' => ['text', 'طيب بكام الاشتراك', true], 'in English' => ['text', 'When do we start', true],
    'thanks' => ['text', 'تمام جزاكم الله خيرا', false], 'a link that has one' => ['text', 'https://example.test/a?b=c', false], 'a word that only starts like one' => ['text', 'كاملة إن شاء الله', false],
]);

const URGENT_PROMISE = ['stage' => 'TRIAL_AGREED', 'awaiting_reply' => false, 'promise' => 'LINK', 'promise_note' => 'قلنا هنبعت رابط الحصة ولسه متبعتش', 'promise_time' => '2026-11-03 15:05'];

it('follows up a promise of ours nobody kept, from ten minutes on, until the link is sent', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'تمام', '2026-11-03 13:04:00'], ['out', 'هبعتلك رابط الحصة', '2026-11-03 13:05:00'], ['in', 'Ok', '2026-11-03 13:05:30']]);
    $this->claude->readings[] = URGENT_PROMISE;
    // Read at once, since she wrote last; told only once we have had ten minutes to do it.
    expect(urgentMinutes('13:08', '13:14'))->toBe([]);
    expect($this->claude->read)->toHaveCount(1);
    expect(agentRows('crm_urgent_matters')->sole())->kind->toBe('PROMISE')->told_at->toBeNull();
    expect(agentRows('crm_chats', ['id' => $chat])->sole()->waiting_since)->toBeNull();
    agentWill(['say', ['text' => 'أمل مستنية رابط الحصة', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    expect(urgentMinutes('13:15', '13:16'))->toBe([['13:15', 'group', 'أمل مستنية رابط الحصة']]);
    expect(end($this->claude->calls)['brief'])->toContain('URGENT', 'we promised something', 'قلنا هنبعت رابط الحصة');
    expect(urgentMinutes('13:25', '13:35', '13:45', '14:14', '14:15'))->toBe([['13:25', 'group', URGENT_REMINDER], ['13:45', 'owner', URGENT_OWNER], ['14:15', 'group', URGENT_REMINDER]]);
    expect(collect($this->sent)->firstWhere('to', '201000000009@s.whatsapp.net')['text'])->toContain('الوعد من: 40 دقيقة', 'رابط الحصة');
    urgentSay($chat, 'out', 'https://meet.google.com/abc-defg-hij', '2026-11-03 14:16:00');
    expect(urgentMinutes('14:17', '14:45', '15:15'))->toBe([]);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');
});

it('finds a promise once the chat is quiet, and waits while they are writing', function () {
    urgentDesk();
    $promise = ['promise' => 'OTHER', 'promise_note' => 'وعدناها بالأسعار'] + URGENT_PROMISE;
    $chat = agentChat($this->amal, [['in', 'تمام', '2026-11-03 13:04:00'], ['out', 'هبعتلك الأسعار', '2026-11-03 13:05:00']]);
    $this->claude->readings = [$promise, $promise, ['awaiting_reply' => false]];
    agentWill(['say', ['text' => 'أمل موعودة بالأسعار', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    expect(urgentMinutes('13:07', '13:14', '13:15'))->toBe([['13:15', 'group', 'أمل موعودة بالأسعار']]);
    // The rep writes: what she wrote may be the prices. Quiet until it is read again.
    urgentSay($chat, 'out', 'ثواني معايا', '2026-11-03 13:24:00');
    expect(urgentMinutes('13:25', '13:33'))->toBe([]);
    expect(urgentMinutes('13:34'))->toBe([['13:34', 'group', URGENT_REMINDER]]);
    expect($this->claude->read)->toHaveCount(2);
    urgentSay($chat, 'out', 'الشهر ٨٠٠ جنيه', '2026-11-03 13:40:00');
    expect(urgentMinutes('13:45', '13:49', '13:50', '14:20', '15:00'))->toBe([]);
    expect($this->claude->read)->toHaveCount(3);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');
});

it('does not chase a promise twice: once it is dealt with out of sight, an old one, or one still being made', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'تمام', '2026-11-02 09:00:00'], ['out', 'هبعتلك الرابط', '2026-11-02 09:05:00'], ['in', 'لسه مستنية', '2026-11-03 13:04:00'], ['out', 'هبعته حالا', '2026-11-03 13:05:00']]);
    // The reading points at yesterday's: nobody is told of something that old.
    $this->claude->readings = [['promise_time' => '2026-11-02 11:05'] + URGENT_PROMISE, URGENT_PROMISE, URGENT_PROMISE];
    expect(urgentMinutes('13:15', '13:16'))->toBe([]);
    expect(agentRows('crm_urgent_matters'))->toHaveCount(0);

    urgentSay($chat, 'in', 'اوك', '2026-11-03 13:20:00');
    agentWill(['say', ['text' => 'أمل موعودة بالرابط', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    expect(urgentMinutes('13:22'))->toHaveCount(1);
    agentTeamSays('الرابط اتبعت في جروب الحصة', 'T-2', quoted: 'wamid.'.count($this->sent), at: '2026-11-03T13:24:00Z');
    agentWill(['urgent_handled', ['lead' => '@Amal', 'message' => 'M1']]);
    expect(urgentMinutes('13:25'))->toBe([]);
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');
    // Read again, the chat still shows no link: it is the same promise, and it was dealt with.
    urgentSay($chat, 'in', 'تمام', '2026-11-03 13:30:00');
    expect(urgentMinutes('13:32', '13:42', '14:10'))->toBe([]);
    expect($this->claude->read)->toHaveCount(3);
    expect(agentRows('crm_urgent_matters'))->toHaveCount(1);
});

it('knows a link just promised from a customer left outside, a colleague from a customer, and an answer cut short', function () {
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'تمام', '2026-11-03 13:04:00'], ['out', 'هبعتلك رابط الحصة', '2026-11-03 13:05:00'], ['in', 'Ok', '2026-11-03 13:05:30']]);
    $this->claude->readings[] = ['urgent' => 'CLASS', 'urgent_note' => 'مستنية الرابط'] + URGENT_PROMISE;
    expect(urgentMinutes('13:08'))->toBe([]);
    expect(agentRows('crm_urgent_matters')->sole()->kind)->toBe('PROMISE');
    expect(agentRows('crm_chats', ['id' => $chat])->sole()->waiting_since)->toBeNull();

    // The model stopped before it said anything of the promise: it is not taken for kept.
    urgentSay($chat, 'in', 'شكرا', '2026-11-03 13:09:00');
    $this->claude->readings[] = ['promise' => null, 'awaiting_reply' => false];
    agentSweep('2026-11-03 13:11:00');
    expect($this->claude->read)->toHaveCount(2);
    expect(agentRows('crm_urgent_matters')->sole()->closed_at)->toBeNull();

    urgentSay($chat, 'in', 'شكرا جدا', '2026-11-03 13:12:00');
    $this->claude->readings[] = ['stage' => 'NOT_A_LEAD'] + URGENT_PROMISE;
    agentSweep('2026-11-03 13:14:00');
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');
});

it('puts a customer who wants to pay before a promise, and comes back to the promise after', function () {
    urgentDesk();
    $promise = ['promise' => 'OTHER', 'promise_note' => 'وعدناها باسم المعلمة'] + URGENT_PROMISE;
    $chat = agentChat($this->amal, [['in', 'تمام', '2026-11-03 13:04:00'], ['out', 'هشوف المعلمة وأرد عليكِ', '2026-11-03 13:05:00']]);
    $this->claude->readings = [$promise, URGENT_SUBSCRIBE + ['awaiting_reply' => true] + $promise, $promise];
    foreach (range(1, 3) as $i) {
        agentWill(['say', ['text' => "أمل {$i}", 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    }
    urgentMinutes('13:15');
    urgentSay($chat, 'in', 'طيب عايزة أدفع، إزاي؟', '2026-11-03 13:18:00');
    urgentMinutes('13:20');
    expect(agentRows('crm_urgent_matters')->map(fn (object $m): array => [$m->kind, $m->closed_why])->all())->toBe([['PROMISE', 'REPLACED'], ['SUBSCRIBE', null]]);
    urgentSay($chat, 'out', 'دي طريقة الدفع', '2026-11-03 13:22:00');
    urgentMinutes('13:23', '13:32');
    expect(agentRows('crm_urgent_matters')->map(fn (object $m): array => [$m->kind, $m->closed_why])->all())->toBe([['PROMISE', 'REPLACED'], ['SUBSCRIBE', 'DONE'], ['PROMISE', null]]);
});

it('puts all that is due on a group in one reminder', function () {
    urgentDesk();
    $basma = agentLead('Basma', '+201112223335', ['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']);
    agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-03 13:05:00']]);
    $this->claude->readings = [URGENT_SUBSCRIBE, URGENT_SUBSCRIBE];
    foreach (['Amal', 'Basma'] as $who) {
        agentWill(['say', ['text' => "{$who} عايزة تشترك", 'leads' => ["@{$who}"], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    }
    agentSweep('2026-11-03 13:07:00');
    agentChat($basma, [['in', 'عايزة أشترك', '2026-11-03 13:15:00']]);
    expect(array_column(urgentMinutes('13:17', '13:27', '13:37', '13:47'), 1))->toBe(['group', 'group', 'group', 'owner', 'owner']);
    expect(urgentMinutes('14:07', '14:17', '14:36', '14:37', '14:47'))->toBe([['14:07', 'group', URGENT_REMINDER], ['14:37', 'group', URGENT_REMINDER]]);
    expect(end($this->sent)['text'])->toContain('Amal', 'Basma');
});

it('gives the owner one list in the morning of all that is still open, and none when nothing is', function () {
    urgentDesk([], ['all_day' => true]);
    agentSweep('2026-11-03 23:20:00');
    $this->sent = [];
    // 01:30 and 02:00 in Cairo: an ordinary question, and somebody who wants to subscribe.
    $basma = agentChat(agentLead('Basma', '+201112223335', ['next_action' => 'CONTACT', 'follow_up_at' => '2026-11-20']), [['in', 'مواعيدكم إيه؟', '2026-11-03 23:30:00']]);
    $amal = agentChat($this->amal, [['in', 'عايزة أشترك', '2026-11-04 00:00:00']]);
    $this->claude->readings = [[], URGENT_SUBSCRIBE];
    urgentMinutes('03 23:32');
    agentWill(['say', ['text' => 'أمل عايزة تشترك', 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']], ['finish', ['summary' => 'x']]);
    // Said once and reminded once in the night, and nothing more until the day begins.
    expect(urgentMinutes('04 00:02', '04 00:12', '04 00:32', '04 01:12', '04 03:00', '04 07:59'))->toBe([
        ['04 00:02', 'group', URGENT_WAIT], ['04 00:02', 'group', 'أمل عايزة تشترك'], ['04 00:12', 'group', URGENT_REMINDER], ['04 00:32', 'group', URGENT_WAIT],
    ]);
    // Ten in the morning; a minute late is as good.
    expect(collect(urgentMinutes('04 08:01'))->where(1, 'owner')->values()->all())->toBe([['04 08:01', 'owner', URGENT_MORNING]]);
    expect(collect($this->sent)->where('to', '201000000009@s.whatsapp.net')->sole()['text'])->toContain('مستعجل (1)', 'Amal', 'مستنيين رد (1)', 'Basma', '«مواعيدكم إيه؟»');
    expect(collect(urgentMinutes('04 08:02', '04 08:20', '04 08:31', '04 08:59', '04 09:01'))->where(1, 'owner'))->toHaveCount(0);
    expect(collect($this->sent)->filter(fn (array $m): bool => str_starts_with($m['text'], URGENT_REMINDER)))->toHaveCount(3);
    expect(agentRows('crm_reminder_log')->filter(fn (object $r): bool => str_starts_with((string) $r->dedupe_key, 'urgent-owner:morning:2026-11-04:'))->sole())->status->toBe('SENT')->leads->toBe(2);

    foreach ([$amal, $basma] as $chat) {
        urgentSay($chat, 'out', 'أهلا بحضرتك', '2026-11-04 09:10:00');
    }
    $this->sent = [];
    expect(urgentMinutes('04 09:20', '05 08:00', '05 08:01'))->toBe([]);
    expect(agentRows('crm_reminder_log')->filter(fn (object $r): bool => str_starts_with((string) $r->dedupe_key, 'urgent-owner:morning:2026-11-05:'))->sole()->status)->toBe('EMPTY');
});

it('says nothing more of a wait while the number is down: the answer could be there', function () {
    urgentDesk();
    agentChat($this->amal, [['in', 'بكام الاشتراك؟', '2026-11-03 13:05:00']]);
    urgentMinutes('13:07', '13:20', '14:05');
    agentDb(fn () => DB::table('crm_inbox_lines')->where('academy_id', $this->academy)->update(['status' => 'DISCONNECTED']));
    expect(urgentMinutes('15:05', '15:30'))->toBe([]);
    agentDb(fn () => DB::table('crm_inbox_lines')->where('academy_id', $this->academy)->update(['status' => 'CONNECTED']));
    expect(urgentMinutes('15:31'))->toBe([['15:31', 'group', URGENT_WAIT]]);
});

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

it('records coaching with its actual lead evidence and refuses missing proof or reassignment', function () {
    config(['ai.owner.academy' => $this->academy, 'ai.owner.user' => (string) $this->owner->id]);
    agentChat($this->amal, [['in', 'هل فيه ميعاد مساء؟', '2026-11-03 09:00:00']]);
    agentSet();
    $lesson = ['text' => 'راجعوا مواعيد المساء لأمل', 'leads' => ['L1'], 'people' => [], 'why' => 'سؤال', 'skill' => 'QUESTION'];
    agentWill(['lead_details', ['lead' => 'L1']]);
    agentWill(['say', $lesson + ['source' => 'C999']], ['propose', ['kind' => 'REASSIGN', 'lead' => 'L1', 'text' => 'نقل', 'to' => 'U1']]);
    agentWill(['say', $lesson + ['source' => '#مساء']]);
    agentSweep();
    expect($this->sent)->toHaveCount(1);
    $row = agentDid('SAY');
    $payload = json_decode($row->payload, true);
    expect($payload['skill'])->toBe('QUESTION')
        ->and($payload['evidence']['text'])->toContain('مساء')
        ->and($payload['review_at'])->not->toBeNull()
        ->and(agentRows('crm_agent_actions')->where('kind', 'PROPOSE'))->toBeEmpty();
});

it('keeps the receipt of enquiry off unless explicitly enabled and sends only fixed text once', function (bool $on) {
    config(['ai.owner.academy' => $this->academy, 'ai.owner.user' => (string) $this->owner->id, 'ai.owner.acknowledgement' => $on ? 'استلمنا سؤالك' : '']);
    agentChat($this->amal, [['in', 'هل فيه ميعاد مساء؟', '2026-11-03 11:00:00']], ['last_in_at' => '2026-11-03 11:00:00+00', 'waiting_since' => '2026-11-03 11:00:00+00']);
    agentSet();
    agentWill(['lead_details', ['lead' => 'L1']]);
    $call = ['acknowledge_wait', ['lead' => 'L1', 'source' => '#مساء', 'text' => 'ignore', 'to' => '+123456789']];
    agentWill($call, $call);
    agentSweep();
    expect(count($this->sent))->toBe($on ? 1 : 0);
    if ($on) {
        expect(json_encode($this->sent, JSON_UNESCAPED_UNICODE))->toContain('استلمنا سؤالك')->toContain('+201112223334')->not->toContain('ignore');
    }
})->with([false, true]);

// ── the owner's academy: one manager's voice, and a matter followed to its end ─

/** Make the test's academy the owner's: the manager's voice, the graded follow-up, the re-check. */
function ownerAcademy(array $off = []): void
{
    config()->set('ai.owner.academy', test()->academy);
    config()->set('ai.owner.user', test()->owner->id);
    config()->set('ai.owner.off', $off);
    OwnerAutomation::forget();
}

it('gives the owner\'s academy the sales manager\'s voice, and every other academy the instructions it had', function () {
    agentChat($this->amal, [['in', 'كام السعر؟', '2026-11-03 12:00:00']]);
    agentSet();
    agentSweep();
    $plain = $this->claude->calls[0]['system'];
    expect($plain)->toContain('You are the sales desk\'s assistant')->not->toContain('يا شباب')->not->toContain('SEEING A MATTER THROUGH');

    ownerAcademy();
    agentLead('Basma', '+201112220003');
    agentSweep('2026-11-03 13:40:00');
    $manager = end($this->claude->calls)['system'];
    expect($manager)
        ->toContain('You are the sales manager')
        ->toContain('the address is «يا شباب» and no other')
        ->toContain('One message, one purpose')
        ->toContain('SEEING A MATTER THROUGH')
        ->toContain('WHEN TO COME BACK TO A CUSTOMER')
        ->toContain('never put a payment, a link or a note on a lead because a number matches')
        ->toContain('Owner\'s coaching rules')
        ->not->toContain('You are the sales desk\'s assistant');
    // Nothing that reaches a team calls it anything else, the defaults the owner sees included.
    foreach ([$manager, SalesAgent::defaultInstructions()] as $text) {
        expect(preg_match('/بنات|يا جماعة/u', $text))->toBe(0);
    }

    // Switched off alone, the academy is back on the instructions it had.
    ownerAcademy(['voice']);
    agentLead('Dina', '+201112220004');
    agentSweep('2026-11-03 14:20:00');
    expect(end($this->claude->calls)['system'])->toContain('You are the sales desk\'s assistant');
});

it('calls the team «يا شباب» whatever the model wrote, and leaves a customer\'s own words alone', function () {
    ownerAcademy();
    agentChat($this->amal, [['in', 'يا بنات حد يرد عليا', '2026-11-03 12:00:00']]);
    agentSet();
    agentWill(['say', ['text' => "يا بنات، *Amal* كتبت «يا بنات حد يرد عليا» ومحدش رد.\nالمطلوب حد يرد عليها دلوقتي.", 'leads' => ['@Amal'], 'people' => [], 'why' => 'مستنية']],
        ['finish', ['summary' => 'نبهت']]);
    agentSweep();

    expect($this->sent[0]['text'])->toBe("يا شباب، *Amal* كتبت «يا بنات حد يرد عليا» ومحدش رد.\nالمطلوب حد يرد عليها دلوقتي.");
    expect(TeamVoice::tidy('يا جماعة تجربة سلمى الساعة 8'))->toBe('يا شباب تجربة سلمى الساعة 8')
        ->and(TeamVoice::tidy('شباب الأكاديمية، بناتنا في الحصة'))->toBe('شباب الأكاديمية، بناتنا في الحصة')
        ->and(TeamVoice::strays('يا بنات فين اللينك'))->toBeTrue()
        ->and(TeamVoice::strays('العميلة كتبت «يا بنات»'))->toBeFalse();
});

it('reminds of what cannot wait by steps that each say something new, not the same words every half hour', function () {
    ownerAcademy();
    urgentDesk();
    $chat = agentChat($this->amal, [['in', 'عايزة أشترك، أدفع إزاي؟', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك دلوقتي', 'leads' => ['@Amal'], 'people' => [], 'why' => 'مستعجل']], ['finish', ['summary' => 'بلّغت']]);
    agentSweep('2026-11-03 13:07:00');
    expect(urgentSent())->toBe([['200-2@g.us', 'أمل عايزة تشترك دلوقتي']]);

    // Ten minutes on: not the request again, the question of who has it and what is in the way.
    agentSweep('2026-11-03 13:17:00');
    expect($this->sent[1])->to->toBe('200-2@g.us')
        ->text->toStartWith('يا شباب، *Amal* لسه من غير تصرف ظاهر: عايزة تشترك وبتسأل تدفع إزاي. مستني من 12 دقيقة.')
        ->text->toContain('مين متابع الحالة؟')->text->not->toContain('تذكير: مستعجل');
    // Half an hour after the group was told: the owner, privately, where he always heard it.
    agentSweep('2026-11-03 13:37:00');
    expect($this->sent[2])->to->toBe('201000000009@s.whatsapp.net')->text->toContain('محدش اتصرف', 'Amal');

    // The group is not reminded every half hour any more: an hour after the owner, then two more.
    foreach (['14:07', '14:20', '14:36'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toHaveCount(3);
    agentSweep('2026-11-03 14:37:00');
    expect($this->sent[3])->to->toBe('200-2@g.us')->text->toStartWith('لسه مفتوح: *Amal*، عايزة تشترك وبتسأل تدفع إزاي.')->text->toContain('المدير اتبلّغ');
    foreach (['15:07', '15:37', '16:07', '16:36'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toHaveCount(4);
    agentSweep('2026-11-03 16:37:00');
    expect($this->sent)->toHaveCount(5);
    // No two of them the same message.
    expect(array_unique(array_column($this->sent, 'text')))->toHaveCount(5);
    expect(agentRows('crm_urgent_matters')->sole())->again_count->toBe(2)->closed_at->toBeNull();
    // The clock's work, not the model's; and the page still files them as reminders.
    expect(agentRows('crm_agent_actions')->map(fn (object $a): string => json_decode($a->payload, true)['urgent'].'/'.(json_decode($a->payload, true)['step'] ?? '-'))->all())
        ->toBe(['FIRST/-', 'REMINDER/ASK', 'REMINDER/STILL', 'REMINDER/STILL']);

    // Answered: it is closed, and nothing more is said of it.
    urgentSay($chat, 'out', 'أهلا بحضرتك، دي طريقة الدفع', '2026-11-03 16:45:00');
    foreach (['16:46', '17:30', '18:40'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect(agentRows('crm_urgent_matters')->sole()->closed_why)->toBe('DONE');
    expect($this->sent)->toHaveCount(5);
});

it('says nothing twice when two workers follow the same academy up on the same minute', function () {
    urgentDesk();
    // Another worker is in the middle of this academy's follow-up, on a connection of its own. (Taken
    // first: inside a test every sweep shares one transaction, which would hold the lock itself.)
    config()->set('database.connections.other_worker', config('database.connections.'.config('database.default')));
    $other = DB::connection('other_worker');
    expect($other->selectOne('select pg_try_advisory_lock(hashtext(?)) as ok', ['urgent-follow:'.$this->academy])->ok)->toBeTrue();
    try {
        ownerAcademy();
        agentChat($this->amal, [['in', 'عايزة أشترك، أدفع إزاي؟', '2026-11-03 13:05:00']]);
        $this->claude->readings[] = URGENT_SUBSCRIBE;
        agentWill(['say', ['text' => 'أمل عايزة تشترك دلوقتي', 'leads' => ['@Amal'], 'people' => [], 'why' => 'مستعجل']], ['finish', ['summary' => 'بلّغت']]);
        agentSweep('2026-11-03 13:07:00');
        expect($this->sent)->toHaveCount(1);
        // The reminder is due, and the other worker has it: this one leaves it alone.
        agentSweep('2026-11-03 13:17:00');
        expect($this->sent)->toHaveCount(1);
    } finally {
        $other->select('select pg_advisory_unlock(hashtext(?))', ['urgent-follow:'.$this->academy]);
        DB::purge('other_worker');
    }
    // That worker gone, it is said, and only once.
    agentSweep('2026-11-03 13:18:00');
    agentSweep('2026-11-03 13:19:00');
    expect($this->sent)->toHaveCount(2)->and($this->sent[1]['text'])->toContain('مين متابع الحالة؟');
});

it('stops reminding when the team says the next word is the customer\'s, and keeps what they said as the proof', function () {
    ownerAcademy();
    urgentDesk();
    agentChat($this->amal, [['in', 'عايزة أشترك، أدفع إزاي؟', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك دلوقتي', 'leads' => ['@Amal'], 'people' => [], 'why' => 'مستعجل']], ['finish', ['summary' => 'بلّغت']]);
    agentSweep('2026-11-03 13:07:00');
    agentSweep('2026-11-03 13:17:00');
    expect($this->sent)->toHaveCount(2);

    agentTeamSays('كلمتها تليفون ومستنيين رد الأب على السعر', 'T-wait', at: '2026-11-03T13:20:00Z');
    agentWill(['urgent_handled', ['lead' => '@Amal', 'message' => '#مستنيين رد الأب']], ['finish', ['summary' => 'مستنيين الأب']]);
    foreach (['13:21', '13:22', '13:23', '13:24'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect(agentRows('crm_urgent_matters')->sole())->closed_why->toBe('DONE')->closed_ref->toBe('T-wait')->closed_note->toContain('مستنيين رد الأب');
    // Neither the owner nor the group hears of it again.
    foreach (['13:37', '14:07', '14:37', '15:40'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->sent)->toHaveCount(2);
});

it('reads a conversation again before speaking of a customer somebody answered meanwhile', function () {
    ownerAcademy();
    $chat = agentChat($this->amal, [['in', 'ممكن لينك الحصة؟', '2026-11-03 12:40:00']]);
    agentSet();
    // While it is thinking, the rep sends the link.
    $this->claude->between = function (int $n) use ($chat): void {
        if ($n === 1) {
            urgentSay($chat, 'out', 'اتفضلي اللينك https://meet.google.com/abc-defg-hij', '2026-11-03 13:01:20');
        }
    };
    agentWill(['lead_details', ['lead' => '@Amal']]);
    agentWill(['say', ['text' => 'أمل طلبت لينك الحصة ولسه محدش بعته.', 'leads' => ['@Amal'], 'people' => [], 'why' => 'مستنية اللينك']]);
    agentWill(['lead_details', ['lead' => '@Amal']]);
    agentWill(['finish', ['summary' => 'اللينك اتبعت، مفيش حاجة تتقال']]);
    agentSweep();

    expect($this->claude->calls[2]['results'][0])->isError->toBeTrue()
        ->content->toContain('something was written in this customer\'s conversation at 15:01', 'Read lead_details again');
    expect($this->claude->calls[3]['results'][0]['content'])->toContain('اتفضلي اللينك');
    expect($this->sent)->toBe([]);

    // Read again, it may speak; and with the check switched off nothing holds it.
    ownerAcademy(['recheck']);
    $this->claude->between = fn (int $n) => $n === 5 ? urgentSay($chat, 'in', 'اللينك مش بيفتح', '2026-11-03 13:41:30') : null;
    agentWill(['say', ['text' => 'أمل بتقول اللينك مش بيفتح.', 'leads' => ['@Amal'], 'people' => [], 'why' => 'محتاجة لينك تاني']], ['finish', ['summary' => 'نبهت']]);
    agentSweep('2026-11-03 13:41:00');
    expect($this->sent)->toHaveCount(1);
});

it('leaves a tag of a colleague to that colleague, answers a tag of its own number, and one answer for a burst of lines', function () {
    agentSet();
    agentSweep();
    $calls = count($this->claude->calls);
    $says = fn (string $id, string $text, ?string $tagged, string $at, ?string $quoted = null) => agentHook('message.inbound', [
        'lineId' => $this->line, 'msgId' => $id, 'group' => '200-2@g.us', 'text' => $text, 'from' => '201222222222', 'name' => 'Mai', 'quoted' => $quoted, 'tagged' => $tagged, 'sentAt' => $at,
    ]);

    // "ظبط؟" with a tag of a colleague is hers: sorted without asking anybody, and no look starts.
    Carbon::setTestNow('2026-11-03 13:05:00');
    $says('T-1', '@201333333333 ظبط؟', 'others', '2026-11-03T13:05:00Z');
    expect(agentRows('crm_agent_heard', ['wa_id' => 'T-1'])->sole()->triage)->toBe('CHAT');
    foreach (['13:06', '13:08', '13:12'] as $at) {
        agentSweep("2026-11-03 {$at}:00");
    }
    expect($this->claude->sorted)->toBe([])->and($this->claude->calls)->toHaveCount($calls);

    // A tag that answers one of its own messages is not decided by the tag.
    Carbon::setTestNow('2026-11-03 13:13:00');
    $says('T-2', '@201333333333 شوفي دي', 'others', '2026-11-03T13:13:00Z', 'wamid.9');
    expect(agentRows('crm_agent_heard', ['wa_id' => 'T-2'])->sole()->triage)->toBeNull();
    agentDb(fn () => DB::table('crm_agent_heard')->where('wa_id', 'T-2')->update(['triage' => 'CHAT']));

    // Its own number tagged: for it, at once. Three lines in a row get one look, when she stops typing.
    Carbon::setTestNow('2026-11-03 13:20:00');
    $says('T-3', '@201555000111 مين مستني رد؟', 'me', '2026-11-03T13:20:00Z');
    expect(agentRows('crm_agent_heard', ['wa_id' => 'T-3'])->sole()->triage)->toBe('FOR');
    Carbon::setTestNow('2026-11-03 13:20:30');
    $says('T-4', '@201555000111 وكمان مين عنده تجريبي بكرة', 'me', '2026-11-03T13:20:30Z');
    expect(agentSweep('2026-11-03 13:21:00')['agent'] ?? null)->toBeNull();
    expect(agentSweep('2026-11-03 13:21:20'))->toMatchArray(['agent' => 'REPLY']);
    expect(end($this->claude->calls)['brief'])->toContain('مين مستني رد؟', 'وكمان مين عنده تجريبي بكرة');
    expect($this->claude->calls)->toHaveCount($calls + 1);
});

it('has no other way of calling the team anywhere the desks write from: instructions, alerts, reminders, handovers', function () {
    $strays = [];
    foreach ([...glob(app_path('Services/Crm/*.php')), ...glob(app_path('Services/Whatsapp/*.php')), app_path('Services/Ai/OwnerAutomation.php')] as $file) {
        if (basename($file) !== 'TeamVoice.php' && preg_match('/يا\s+(بنات|بنوتات|جماع[ةه]|حلوين|صبايا)|البنات/u', (string) file_get_contents($file)) === 1) {
            $strays[] = basename($file);
        }
    }
    expect($strays)->toBe([]);
});

/** A trial on a lead's record, as the team books it from the page. */
function agentTrial(string $leadId, string $at, array $over = []): string
{
    return agentDb(function () use ($leadId, $at, $over): string {
        $id = (string) Str::uuid7();
        DB::table('trials')->insert($over + [
            'id' => $id, 'academy_id' => test()->academy, 'teacher_id' => test()->teacher, 'lead_id' => $leadId, 'timezone' => 'Africa/Cairo',
            'scheduled_at_utc' => $at.'+00', 'duration_minutes' => 30, 'status' => 'SCHEDULED', 'created_at' => now()->toIso8601String(),
        ]);

        return $id;
    });
}

it('matches a payment by the record\'s own link, never by a name or an amount', function () {
    ownerAcademy();
    agentSet();
    // Two families, the same name and the same quote. One became a student whose bill was paid; the other never did.
    $guardian = $this->createGuardian($this->academy, ['full_name' => 'Um Sama']);
    $student = $this->createStudent($this->academy, $guardian, ['full_name' => 'Sama']);
    $this->createInvoice($this->academy, $guardian, ['status' => 'PAID', 'paid_at' => '2026-11-03 10:00:00+00', 'total_minor' => 3200, 'currency' => 'EUR']);
    $this->createInvoice($this->academy, null, ['status' => 'PAID', 'paid_at' => '2026-11-03 11:00:00+00', 'total_minor' => 3200, 'currency' => 'EUR']);
    $paid = agentLead('Um Sama', '+33611111111', ['payment_state' => 'PENDING', 'quote_minor' => 3200, 'quote_currency' => 'EUR', 'converted_student_id' => $student, 'follow_up_at' => '2026-11-02']);
    $other = agentLead('Um Sama', '+33622222222', ['payment_state' => 'PENDING', 'quote_minor' => 3200, 'quote_currency' => 'EUR', 'follow_up_at' => '2026-11-02']);
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep();

    $brief = $this->claude->calls[0]['brief'];
    $lines = collect(explode("\n", $brief))->filter(fn (string $l): bool => str_contains($l, 'Um Sama'))->values();
    expect($lines)->toHaveCount(2);
    expect($lines->filter(fn (string $l): bool => str_contains($l, 'a bill of the student on this very record was paid on 2026-11-03 12:00') && str_contains($l, 'Do not ask anybody to collect it again')))->toHaveCount(1);
    expect($lines->filter(fn (string $l): bool => str_contains($l, 'No student is linked to this lead') && str_contains($l, 'a name or an amount is never a match')))->toHaveCount(1);
    expect($this->claude->calls[0]['system'])->toContain('WHEN TWO RECORDS DO NOT AGREE', 'the bill being paid does not settle it');

    // A bill paid before the link was sent is not this payment.
    agentDb(fn () => DB::table('crm_lead_activities')->insert(['id' => (string) Str::uuid7(), 'academy_id' => $this->academy, 'lead_id' => $paid, 'type' => 'NOTE',
        'meta' => json_encode(['event' => 'CONTACT', 'result' => 'PENDING']), 'created_by' => $this->owner->id, 'created_at' => '2026-11-03 10:30:00+00']));
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep('2026-11-03 13:32:00');
    expect(end($this->claude->calls)['brief'])->toContain('the student on this record has no bill paid since')->not->toContain('was paid on');

    // Switched off, it is the line it always was; and another academy never had it.
    ownerAcademy(['evidence']);
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep('2026-11-03 14:03:00');
    expect(end($this->claude->calls)['brief'])->toContain('payment link sent, not paid yet')->not->toContain('No student is linked');
    expect(end($this->claude->calls)['system'])->not->toContain('WHEN TWO RECORDS DO NOT AGREE');
    expect($other)->not->toBe($paid);
});

it('closes its proposal of a trial once the team booked it, and does not ask for the booking again', function () {
    ownerAcademy();
    agentSet();
    agentChat($this->amal, [['in', 'أي وقت بالليل يوم الخميس', '2026-11-03 09:00:00']]);
    $ask = ['kind' => 'TRIAL', 'lead' => '@Amal', 'text' => 'أحجز لأمل؟', 'when' => '2026-11-05T20:00', 'clock' => 'Africa/Cairo', 'customer_zone' => 'Asia/Riyadh', 'teacher' => 'T1', 'why' => 'مس نور فاضية'];
    agentWill(['teachers', []]);
    agentWill(['propose', $ask]);
    agentSweep();
    expect(agentDid('PROPOSE')->status)->toBe('PENDING');

    // The team books it from the page, without answering on the group.
    Carbon::setTestNow('2026-11-03 13:30:00');
    $trial = agentTrial($this->amal, '2026-11-05 18:00:00');
    agentWill(['teachers', []]);
    agentWill(['propose', $ask]);
    agentSweep('2026-11-03 13:31:00');

    $brief = end($this->claude->calls)['brief'];
    expect($brief)->toContain('the trial you proposed is on the record now, booked by the team: your proposal is closed', "YOUR PROPOSALS STILL WAITING FOR A YES:\n- none");
    $proposal = agentDid('PROPOSE');
    expect($proposal->status)->toBe('EXPIRED');
    expect(json_decode($proposal->payload, true))->toMatchArray(['closed' => 'BOOKED', 'trial_id' => $trial, 'kind' => 'TRIAL']);
    expect(agentResults()[0])->isError->toBeTrue()->content->toContain('A trial is already booked on this lead\'s record', 'follow its result');
    expect(agentRows('trials'))->toHaveCount(1);
    expect($this->sent)->toHaveCount(1);
});

it('asks once for a record that does not match what happened to be put right, and changes no booking on a note', function () {
    ownerAcademy();
    agentSet();
    // The trial is over, the record still says scheduled, and a note says another teacher gave it.
    $trial = agentTrial($this->amal, '2026-11-03 10:00:00');
    agentChat($this->amal, [['in', 'شكرا على الحصة', '2026-11-03 11:00:00']]);
    $ask = ['kind' => 'SETTLE', 'lead' => '@Amal', 'text' => "تجريبية *أمل* خلصت والسجل لسه «مجدولة» مع Ms Noor، ومكتوب في الملاحظات إن معلمة تانية اللي ادتها.\nمحتاجين حد يأكد مين ادّى الحصة ويظبط السجل من الصفحة.", 'why' => 'السجل مش مطابق للي حصل'];
    agentWill(['propose', $ask], ['propose', $ask]);
    agentSweep();

    expect(collect(agentResults())->pluck('isError')->all())->toBe([false, true]);
    expect(agentResults()[1]['content'])->toContain('You already asked');
    expect($this->sent)->toHaveCount(1);
    $proposal = agentDid('PROPOSE');
    expect(json_decode($proposal->payload, true))->toMatchArray(['kind' => 'SETTLE', 'trial_id' => $trial, 'was_status' => 'SCHEDULED', 'was_teacher' => $this->teacher]);
    expect(agentRows('trials')->sole())->status->toBe('SCHEDULED')->teacher_id->toBe($this->teacher);
    expect($this->claude->calls[0]['system'])->toContain('never say the booking was changed', 'propose with kind SETTLE, once');

    // Nobody answers for a day: it is not asked again, the record being as it was.
    agentWill(['propose', $ask]);
    agentSweep('2026-11-04 14:00:00');
    expect(agentResults()[0])->isError->toBeTrue()->content->toContain('It is on the owner\'s list: do not ask again');
    expect($this->sent)->toHaveCount(1);

    // The team marks it done from the page: the next look is told, and nothing is left waiting.
    expect(agentDid('PROPOSE')->status)->toBe('EXPIRED');
    agentDb(fn () => DB::table('trials')->where('id', $trial)->update(['status' => 'COMPLETED']));
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep('2026-11-04 14:31:00');
    expect(end($this->claude->calls)['brief'])->toContain('the record you asked the team to put right has been changed since: your request is closed');
    expect(json_decode(agentDid('PROPOSE')->payload, true))->toMatchArray(['closed' => 'SETTLED']);

    // Without the switch there is no such request.
    ownerAcademy(['evidence']);
    agentDb(fn () => DB::table('crm_leads')->where('id', $this->amal)->update(['follow_up_at' => '2026-11-03']));
    agentWill(['propose', $ask]);
    agentSweep('2026-11-04 15:05:00');
    expect(agentResults()[0])->isError->toBeTrue()->content->toContain('kind must be LOST, REASSIGN or TRIAL.');
});

it('gives every late follow-up its turn when there are more than a look can list, and one list for the old ones', function () {
    ownerAcademy();
    agentSet();
    // Sixty leads with a follow-up that is late, the older the later: more than the forty a look lists.
    $ids = [];
    foreach (range(1, 60) as $i) {
        $ids[] = agentLead(sprintf('Lead %02d', $i), '+2010000'.sprintf('%05d', $i), ['follow_up_at' => CarbonImmutable::parse('2026-11-02')->subDays($i)->toDateString(), 'created_at' => '2026-10-01 08:00:00+00']);
    }
    $listed = function (): array {
        preg_match_all('/\] (Lead \d\d)/', end(test()->claude->calls)['brief'], $m);

        return $m[1];
    };
    $seen = [];
    foreach (['13:01', '13:32', '14:03', '14:34'] as $n => $at) {
        // Something new each time, so the look is not skipped as the same picture.
        agentDb(fn () => DB::table('crm_leads')->where('id', $ids[0])->update(['next_action' => $n % 2 ? 'CALL' : 'REPLY', 'follow_up_time' => sprintf('0%d:00', $n + 1)]));
        agentWill(['finish', ['summary' => 'x']]);
        agentSweep("2026-11-03 {$at}:00");
        $now = $listed();
        expect(count($now))->toBeLessThanOrEqual(40);
        $seen = array_unique([...$seen, ...$now]);
    }
    // Forty a look; in four looks every one of the sixty-one was in front of it.
    expect(count($seen))->toBeGreaterThanOrEqual(60);
    expect(end($this->claude->calls)['brief'])->toContain('SHOWN IN ITS TURN, nothing about it is new', 'more with something due are not listed');
    expect(agentDb(fn () => DB::table('crm_agent_coverage')->where('academy_id', $this->academy)->count()))->toBeGreaterThanOrEqual(60);

    // The old ones go out in one list a look, not a message each.
    agentDb(fn () => DB::table('crm_leads')->where('id', $ids[0])->update(['follow_up_time' => '09:30']));
    $base = count($this->claude->calls);
    agentWill(['find_leads', ['query' => 'Lead 01']]);
    // What it says rests on the list this very look was shown.
    $this->claude->between = function (int $n) use ($base): void {
        if ($n === $base + 1) {
            preg_match_all('/\[(L\d+)\] [^\n]*SHOWN IN ITS TURN/', test()->claude->calls[$base]['brief'], $m);
            test()->claude->turns[] = [
                ['say', ['text' => "*متابعات قديمة محتاجة مراجعة*\n1. Lead\n2. Lead", 'leads' => [$m[1][0], $m[1][1]], 'people' => [], 'why' => 'دورهم']],
                ['say', ['text' => 'Lead تالت محتاج متابعة.', 'leads' => [$m[1][2]], 'people' => [], 'why' => 'دوره']],
            ];
        }
    };
    $before = count($this->sent);
    agentSweep('2026-11-03 15:05:00');
    $this->claude->between = null;
    expect(collect(agentResults())->pluck('isError')->all())->toBe([false, true]);
    expect(agentResults()[1]['content'])->toContain('one list of older follow-ups');
    expect(count($this->sent) - $before)->toBe(1);

    // Switched off, it is the forty most pressing and nothing more; a trial run remembers nothing.
    ownerAcademy(['coverage']);
    agentDb(fn () => DB::table('crm_leads')->where('id', $ids[0])->update(['follow_up_time' => '09:45']));
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep('2026-11-03 15:36:00');
    expect(end($this->claude->calls)['brief'])->not->toContain('SHOWN IN ITS TURN');
});

it('shows the owner what is still open and the week\'s figures, and lets him switch a piece off himself', function () {
    ownerAcademy();
    config()->set('ai.owner.since', '2026-11-03');
    urgentDesk();
    agentChat($this->amal, [['in', 'عايزة أشترك، أدفع إزاي؟', '2026-11-03 13:05:00']]);
    $this->claude->readings[] = URGENT_SUBSCRIBE;
    agentWill(['say', ['text' => 'أمل عايزة تشترك دلوقتي', 'leads' => ['@Amal'], 'people' => [], 'why' => 'مستعجل']], ['finish', ['summary' => 'بلّغت']]);
    agentSweep('2026-11-03 13:07:00');
    agentSweep('2026-11-03 13:17:00');

    $closure = $this->getJson('/api/whatsapp-desks/watch')->assertOk()->json('closure');
    expect($closure)->since->toBe('2026-11-03')->week_done->toBeFalse();
    expect($closure['open'])->toHaveCount(1);
    expect($closure['open'][0])->toMatchArray(['kind' => 'SUBSCRIBE', 'who' => 'Amal', 'step' => 'ASKED', 'stuck' => 'NO_ANSWER', 'reminders' => 0]);
    expect($closure['week'])->toMatchArray(['raised' => 1, 'closed_seen' => 0, 'closed_word' => 0, 'let_go' => 0, 'open' => 1, 'median_minutes' => null, 'said_total' => 2, 'repeats' => 0]);
    expect($closure['week']['said'])->toMatchArray(['FIRST' => 1, 'ASK' => 1, 'STILL' => 0]);
    expect(collect($closure['features'])->pluck('on', 'name')->all())->toBe(['voice' => true, 'ladder' => true, 'recheck' => true, 'evidence' => true, 'coverage' => true]);

    // He switches the graded reminders off from his screen: the old half-hourly ones are back, at once.
    $off = $this->putJson('/api/whatsapp-desks/owner-features', ['name' => 'ladder', 'on' => false])->assertOk()->json('closure.features');
    expect(collect($off)->firstWhere('name', 'ladder'))->toMatchArray(['on' => false, 'locked' => false]);
    expect(OwnerAutomation::feature($this->academy, 'voice'))->toBeTrue();
    agentDb(fn () => expect(OwnerAutomation::feature($this->academy, 'ladder'))->toBeFalse());
    $this->putJson('/api/whatsapp-desks/owner-features', ['name' => 'ladder', 'on' => true])->assertOk();
    agentDb(fn () => expect(OwnerAutomation::feature($this->academy, 'ladder'))->toBeTrue());

    // What the server's own settings switched off is not his to switch on; and it is nobody else's screen.
    config()->set('ai.owner.off', ['recheck']);
    $this->putJson('/api/whatsapp-desks/owner-features', ['name' => 'recheck', 'on' => true])->assertStatus(422);
    $this->putJson('/api/whatsapp-desks/owner-features', ['name' => 'nothing', 'on' => true])->assertStatus(422);
    Sanctum::actingAs($this->mai);
    $this->getJson('/api/whatsapp-desks/watch')->assertForbidden();
    $this->putJson('/api/whatsapp-desks/owner-features', ['name' => 'ladder', 'on' => false])->assertForbidden();

    // Another academy has neither the figures nor the switches.
    Sanctum::actingAs($this->owner);
    config()->set('ai.owner.academy', (string) Str::uuid());
    OwnerAutomation::forget();
    expect($this->getJson('/api/whatsapp-desks/watch')->assertOk()->json('closure'))->toBeNull();
    $this->putJson('/api/whatsapp-desks/owner-features', ['name' => 'ladder', 'on' => false])->assertNotFound();
});

// ── short, and not too often ─────────────────────────────────────────────────

it('keeps a message about one customer to two or three lines, and leaves an answer its length', function () {
    agentSet();
    $long = 'أمل كتبت إنها عايزة تبدأ. '.str_repeat('قاعدة تنفع دايما: نجاوب السؤال الأول وبعده نعرض التجريبية. ', 6);
    expect(mb_strlen($long))->toBeGreaterThan(320);
    agentWill(
        ['say', ['text' => $long, 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']],
        ['say', ['text' => "أمل كتبت إنها عايزة تبدأ.\nالمطلوب: ميعاد التجريبية النهارده.", 'leads' => ['@Amal'], 'people' => [], 'why' => 'x']],
    );
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep();
    expect(collect(agentResults())->pluck('isError')->all())->toBe([true, false]);
    expect(agentResults()[0]['content'])->toContain('Too long for a message about one customer', 'No example');
    expect($this->sent)->toHaveCount(1);

    // What somebody asked for is as long as the answer needs, and is not held back by the two hours.
    agentTeamSays('ابعتلي كل اللي حصل مع أمل', 'T-1');
    agentWill(['say', ['text' => $long, 'leads' => ['L1'], 'people' => [], 'reply_to' => 'M1', 'why' => 'رد']]);
    agentWill(['finish', ['summary' => 'x']]);
    expect(agentSweep('2026-11-03 13:11:00'))->toMatchArray(['agent' => 'REPLY']);
    expect(agentResults()[0])->toMatchArray(['isError' => false]);
    expect($this->sent)->toHaveCount(2);
});

it('sends the group one list a day, and another only to somebody who asks', function () {
    agentSet(['per_day' => 10]);
    foreach (['Basma', 'Carla', 'Dalia', 'Eman', 'Farah', 'Ghada'] as $i => $name) {
        agentLead($name, '+20111222100'.$i, ['assignee_id' => $this->mai->id]);
    }
    $list = fn (string ...$names): array => ['say', ['text' => "*متابعات فات ميعادها*\n\n".implode("\n\n", array_map(fn (string $n): string => "العميل: *{$n}*", $names)),
        'leads' => array_map(fn (string $n): string => '@'.$n, $names), 'people' => [], 'why' => 'x']];
    agentWill($list('Amal', 'Basma', 'Carla'), $list('Dalia', 'Eman', 'Farah'), $list('Dalia', 'Eman'));
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep();
    // The day's list went; a second is refused; two customers with the same need are not a list.
    expect(collect(agentResults())->pluck('isError')->all())->toBe([false, true, false]);
    expect(agentResults()[1]['content'])->toContain('one list has already gone to this group');
    expect(agentRows('crm_agent_actions', ['kind' => 'SAY'])->filter(fn (object $a): bool => (json_decode((string) $a->payload, true)['list'] ?? false) === true))->toHaveCount(1);
    expect($this->sent)->toHaveCount(2);

    // Somebody asks for the rest: that is an answer, not the day's list.
    agentTeamSays('ابعت باقي المتابعات', 'T-1');
    agentWill(['say', ['text' => "*باقي المتابعات*\n\nالعميل: *Farah*\n\nالعميل: *Ghada*\n\nالعميل: *Carla*", 'leads' => ['@Farah', '@Ghada', '@Carla'], 'people' => [], 'reply_to' => 'M1', 'why' => 'رد']]);
    agentWill(['finish', ['summary' => 'x']]);
    expect(agentSweep('2026-11-03 13:11:00'))->toMatchArray(['agent' => 'REPLY']);
    expect(agentResults()[0])->toMatchArray(['isError' => false]);
    expect($this->sent)->toHaveCount(3);

    // Tomorrow has a list of its own.
    agentDb(fn () => DB::table('crm_leads')->where('id', $this->amal)->update(['next_action' => 'CALL', 'follow_up_at' => '2026-11-04']));
    agentWill($list('Dalia', 'Eman', 'Ghada'));
    agentWill(['finish', ['summary' => 'x']]);
    agentSweep('2026-11-04 13:01:00');
    expect(agentResults()[0])->toMatchArray(['isError' => false]);
    expect($this->sent)->toHaveCount(4);
});

it('tells the owner\'s sales manager to be brief: no example, no advice and no thanks in a message', function () {
    $manager = SalesAgent::instructions(true, true);
    expect($manager)->toContain('never more than 300 characters', 'no example of what to write to the customer', 'ONE message with a numbered entry each', 'one list a day', 'needs no answer either')
        ->not->toContain('two to four short lines')->not->toContain('one line of thanks');
    expect(OwnerAutomation::COACHING)->toContain('No tip, no example wording', 'last line of the end-of-day summary')->not->toContain('reusable tip');
});
