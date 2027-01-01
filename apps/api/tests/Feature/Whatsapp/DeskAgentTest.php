<?php

declare(strict_types=1);

use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
use App\Services\Crm\InboxAlerts;
use App\Services\ModuleBilling;
use App\Services\Whatsapp\DeskAgentPrompt;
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
 * The supervision's and the payments desk's assistants (part of `whatsapp.desks`): Claude following
 * each team up by name on its own group. Claude here is a script of tool calls; what is under test
 * is everything around its judgement: what it is shown, that a dry run sends nothing, the limits it
 * cannot talk its way around, that it can change nothing, and that no phone number, price or salary
 * reaches it that the team's group should not hear.
 * The clock starts at 15:00 in Cairo (13:00 UTC); the desks work 10:00–22:00.
 */
final class TalkingClaude implements Claude
{
    /** @var list<list<array{0: string, 1: array<string, mixed>}>|Throwable> one entry per call */
    public array $turns = [];

    /** @var list<array{model: string, system: string, brief: string, results: list<array{content: string, isError: bool}>, tools: list<string>}> */
    public array $calls = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        if (($tools[0]['name'] ?? '') === 'for_assistant') {
            // The quick sorting of what the team typed: here everything is for the assistant.
            preg_match_all('/^\[(M\d+)\] /m', (string) $messages[0]['content'], $m);

            return new ClaudeReply('tool_use', [], '', [['id' => 'sort', 'name' => 'for_assistant', 'input' => ['messages' => $m[1]]]], 800, 40);
        }
        $last = end($messages)['content'];
        $this->calls[] = [
            'model' => $model, 'system' => $system, 'brief' => (string) $messages[0]['content'],
            'results' => is_array($last) ? array_map(fn (array $r): array => ['content' => (string) $r['content'], 'isError' => (bool) $r['isError']], $last) : [],
            'tools' => array_column($tools, 'name'),
        ];
        $next = array_shift($this->turns) ?? [['finish', ['summary' => 'لا جديد']]];
        if ($next instanceof Throwable) {
            throw $next;
        }
        $calls = [];
        foreach ($next as $i => [$name, $input]) {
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
    teamFeature(true);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-desk@test.local', 'full_name' => 'Ahmed']);
    $this->hana = $this->makeUser($this->academy, 'SUPERVISOR', ['email' => 'hana-desk@test.local', 'full_name' => 'Hana']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ms Noor', 'phone' => '+201000000077']);
    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'Um Yusuf', 'whatsapp_phone' => '+201001112223']);
    $this->yusuf = $this->createStudent($this->academy, $this->parent, ['full_name' => 'Yusuf']);
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('users')->where('id', $this->hana->id)->update(['phone' => '+201222222222']);
    // Hana answers for Yusuf.
    DB::table('supervisor_assignments')->insert(['academy_id' => $this->academy, 'entity_type' => 'student', 'entity_id' => $this->yusuf, 'user_id' => $this->hana->id]);
    // Nothing else speaks here: no sales reading, no waiting alerts, no day report.
    DB::table('crm_settings')->upsert([['academy_id' => $this->academy, 'delays' => '{}', 'inbox' => json_encode(['ai' => false, 'alerts' => false, 'report' => false])]], ['academy_id'], ['inbox']);
    $this->clearTenantContext();

    $this->sent = [];    // every message handed to the gateway: token, to, text
    $this->created = []; // sessions the gateway was asked to make
    $this->watched = []; // what each number was told to listen in: token → jids
    $token = fn (HttpRequest $r): string => str_replace('Bearer ', '', (string) ($r->header('Authorization')[0] ?? ''));
    Http::fake([
        'gateway.test/sessions' => function (HttpRequest $r) {
            $this->created = [...$this->created, $r->data()];

            return Http::response(['sessionId' => 'desk-sess-'.count($this->created), 'token' => 'tok-line-'.count($this->created)], 201);
        },
        'gateway.test/sessions/*/qr' => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR'], 200),
        'gateway.test/sessions/*/status' => Http::response(['state' => 'qr'], 200),
        'gateway.test/sessions/*' => Http::response(['ok' => true], 200),
        '*/api/status' => Http::response(['status' => 'CONNECTED', 'queueDepth' => 0, 'sentToday' => 0, 'dailyCap' => 500], 200),
        '*/api/groups' => Http::response(['groups' => [
            ['id' => '300-3@g.us', 'subject' => 'فريق الإشراف', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
            ['id' => '400-4@g.us', 'subject' => 'فريق المدفوعات', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
        ]], 200),
        '*/api/messages/*' => Http::response(['state' => 'sent'], 200),
        '*/api/watched-groups' => function (HttpRequest $r) use ($token) {
            $this->watched = [...$this->watched, [$token($r), $r['jids']]];

            return Http::response(['jids' => $r['jids']], 200);
        },
        '*/api/send-message' => function (HttpRequest $r) use ($token) {
            $this->sent = [...$this->sent, ['token' => $token($r), 'to' => (string) $r['to'], 'text' => (string) $r['text']]];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
    ]);
    $this->claude = new TalkingClaude;
    app()->instance(Claude::class, $this->claude);
    Sanctum::actingAs($this->owner);

    // The supervision's own phone, in Hana's hand, linked for reading only; and the team's group.
    [$this->line, $this->session] = teamReads('SUPERVISION', 'موبايل الإشراف', $this->hana->id);
    $this->groups = [
        'SUPERVISION' => $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '300-3@g.us', 'events' => [], 'notices' => []])->assertCreated()->json('target.id'),
        'PAYMENTS' => $this->postJson('/api/whatsapp-desks/PAYMENTS/targets', ['type' => 'group', 'jid' => '400-4@g.us', 'events' => [], 'notices' => []])->assertCreated()->json('target.id'),
    ];
});

afterEach(fn () => Carbon::setTestNow());

function teamFeature(bool $on): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    app(ModuleBilling::class)->setDisabledFeatures(test()->academy, 'WHATSAPP', [], $on ? ['whatsapp.desks'] : []);
    test()->clearTenantContext();
}

function teamHook(string $event, array $data, string $sessionId): void
{
    test()->clearTenantContext();
    $body = json_encode(['event' => $event, 'academyId' => test()->academy, 'sessionId' => $sessionId, 'data' => $data]);
    test()->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
    ], $body)->assertOk();
    Sanctum::actingAs(test()->owner);
}

/** A desk's read-only number, linked and connected. @return array{0: string, 1: string} */
function teamReads(string $desk, string $name, ?string $userId = null): array
{
    $id = test()->postJson('/api/whatsapp-desks/numbers', ['kind' => 'READ', 'name' => $name, 'desk' => $desk, 'user_id' => $userId])->assertCreated()->json('id');
    test()->postJson("/api/whatsapp-desks/numbers/READ/{$id}/connect")->assertOk();
    $session = 'desk-sess-'.count(test()->created);
    teamHook('connection.update', ['lineId' => $id, 'state' => 'CONNECTED', 'phoneJid' => '20100000005'.count(test()->created).'@s.whatsapp.net'], $session);
    // Linked before the test's day: the database's own clock is not the test's.
    test()->enterAcademyAsSuperAdmin(test()->academy);
    DB::table('crm_inbox_lines')->where('id', $id)->update(['created_at' => '2026-11-01 00:00:00+00']);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return [$id, $session];
}

/** A desk's own sending number, linked. @return array{0: string, 1: string} its id and its token */
function teamSends(string $name): array
{
    $id = test()->postJson('/api/whatsapp-desks/numbers', ['kind' => 'SEND', 'name' => $name])->assertCreated()->json('id');
    test()->postJson("/api/whatsapp-desks/numbers/SEND/{$id}/connect")->assertOk();
    $n = count(test()->created);
    teamHook('connection.update', ['lineId' => $id, 'state' => 'CONNECTED', 'phoneJid' => '2015550001'.$n.'@s.whatsapp.net'], 'desk-sess-'.$n);

    return [$id, 'tok-line-'.$n];
}

function teamAgent(string $desk = 'SUPERVISION', array $over = [], ?string $line = null): void
{
    test()->putJson("/api/whatsapp-desks/{$desk}", ['send_line_id' => $line, 'agent' => $over + [
        'enabled' => true, 'mode' => 'DRY', 'acts' => true, 'every_minutes' => 30, 'group_id' => test()->groups[$desk], 'per_day' => 25, 'per_person_daily' => 6,
    ]])->assertOk();
}

function teamClock(string $at): void
{
    if (CarbonImmutable::parse($at)->greaterThan(CarbonImmutable::now())) {
        Carbon::setTestNow(CarbonImmutable::parse($at)->utc()->format('Y-m-d H:i:s'));
    }
}

/** A private message on a read number: from the other side, or (`$ours`) answered from the phone. */
function teamChat(string $phone, string $text, string $id, string $at = '2026-11-03T12:00:00Z', bool $ours = false, ?array $on = null): void
{
    [$line, $session] = $on ?? [test()->line, test()->session];
    teamClock($at);
    teamHook('chat.message', ['lineId' => $line, 'msgId' => $id, 'fromMe' => $ours, 'phone' => $phone, 'lid' => null, 'name' => $ours ? null : 'Contact', 'kind' => 'text', 'text' => $text, 'sentAt' => $at], $session);
}

/** Written in a group the read-only number is in; `$phone` null: from the number itself. */
function teamGroup(?string $phone, string $text, string $id, string $at = '2026-11-03T12:50:00Z', string $group = '300-3@g.us', ?string $quoted = null): void
{
    teamClock($at);
    teamHook('group.message', ['lineId' => test()->line, 'msgId' => $id, 'group' => $group, 'groupName' => 'جروب', 'fromMe' => $phone === null, 'phone' => $phone,
        'name' => $phone === null ? null : 'Somebody', 'kind' => 'text', 'text' => $text, 'quoted' => $quoted, 'sentAt' => $at], test()->session);
}

/** What Claude does on its next call: a list of [tool, input]. */
function teamWill(array ...$calls): void
{
    $claude = test()->claude;
    $claude->turns[] = $calls;
}

/** @return array{0: string, 1: array<string, mixed>} */
function teamSay(string $text, array $about = [], array $people = [], array $over = []): array
{
    return ['say', $over + ['text' => $text, 'about' => $about, 'people' => $people, 'why' => 'من التعليمات']];
}

function teamSweep(string $at = '2026-11-03 13:01:00'): array
{
    Carbon::setTestNow($at);
    test()->clearTenantContext();
    $done = app(InboxAlerts::class)->sweep(CarbonImmutable::parse($at.'+00'));
    Sanctum::actingAs(test()->owner);

    return $done[test()->academy] ?? [];
}

function teamRows(string $table, array $where = []): Collection
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->orderBy($table === 'crm_agent_runs' ? 'started_at' : 'created_at')->orderBy('id')->get();
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $rows;
}

function teamScreen(string $desk = 'SUPERVISION'): array
{
    return collect(test()->getJson('/api/whatsapp-desks')->assertOk()->json('desks'))->firstWhere('desk', $desk)['agent'];
}

function teamLesson(string $at, string $status = 'SCHEDULED', ?string $student = null): string
{
    test()->asAcademy(test()->academy);
    $id = test()->createSession(test()->academy, $student ?? test()->yusuf, test()->teacher, ['scheduled_at_utc' => $at, 'duration_minutes' => 60, 'status' => $status]);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $id;
}

// ── supervision ──────────────────────────────────────────────────────────────

it('shows the supervision assistant who is waiting, what nobody marked and who keeps missing lessons, with who answers for each', function () {
    teamChat('+201001112223', 'السلام عليكم، كلموني على 01001112223 بخصوص الحصة', 'W-1', '2026-11-03T12:00:00Z');
    teamLesson('2026-11-02 14:00:00+00');            // yesterday 16:00 in Cairo, never marked
    teamLesson('2026-11-03 11:30:00+00');            // ended half an hour ago: not late yet
    teamLesson('2026-11-01 09:00:00+00', 'ABSENT_UNEXCUSED');
    teamLesson('2026-10-30 09:00:00+00', 'ABSENT_UNEXCUSED');
    $asked = teamLesson('2026-11-02 08:00:00+00');   // waits for a decision, so it is not "nobody marked it"
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('session_cancellation_requests')->insert(['academy_id' => $this->academy, 'session_id' => $asked, 'teacher_id' => $this->teacher, 'cancel_type' => 'teacher', 'reason' => 'ظرف طارئ', 'created_at' => '2026-11-03 09:00:00+00']);
    $this->clearTenantContext();
    teamAgent();
    teamWill(['finish', ['summary' => 'كله تمام']]);

    expect(teamSweep())->toMatchArray(['agent' => 'PASS', 'agent_desk' => 'SUPERVISION']);

    $brief = $this->claude->calls[0]['brief'];
    expect($brief)->toContain('DRY RUN')
        ->toContain('Hana · supervisor · answers on "موبايل الإشراف"')
        ->toContain('[C1] Um Yusuf · parent · on "موبايل الإشراف" of Hana · waiting 61m')
        ->toContain('[T1] teacher Ms Noor · 1 lesson(s) not marked: Yusuf Mon 11-02 16:00 (responsible: Hana (U')
        ->toContain('[R1] teacher Ms Noor asks to cancel (the teacher cannot come) the lesson of Yusuf Mon 11-02 10:00 · asked 4h ago · reason: "ظرف طارئ"')
        ->toContain('[S1] Yusuf (parent Um Yusuf) · missed the last 2 lessons in a row')
        ->toContain(DeskAgentPrompt::defaultInstructions('SUPERVISION'))
        ->not->toContain('01001112223')->not->toContain('201001112223');
    // Money is not this desk's business.
    expect($brief)->not->toContain('MONEY')->and($this->claude->calls[0]['tools'])
        ->toEqualCanonicalizing(['lessons', 'students', 'student_file', 'teachers', 'conversation', 'find_conversations', 'say', 'hand_over', 'needs_no_answer', 'finish']);
    expect($this->claude->calls[0]['system'])->toBe(DeskAgentPrompt::instructions('SUPERVISION'));
});

it('sends nothing in a dry run, and logs what it would have said, to whom, about what and why', function () {
    teamChat('+201001112223', 'فين ميعاد الحصة؟', 'W-1', '2026-11-03T12:00:00Z');
    teamAgent();
    teamWill(['conversation', ['chat' => 'C1']], teamSay('يا هنا، أم يوسف مستنية رد من ساعة على ميعاد الحصة', ['C1'], ['U2']));
    teamWill(['finish', ['summary' => 'نبهت هنا على رسالة أم يوسف']]);
    teamSweep();

    expect($this->sent)->toBe([]);
    // The academy's own number listens in the team's group, so the log shows what it would answer.
    expect(collect($this->watched)->unique()->values()->all())->toBe([['tok-own', ['300-3@g.us']]]);
    expect($this->claude->calls[1]['results'][0]['content'])->toContain('Um Yusuf: فين ميعاد الحصة؟');
    expect($this->claude->calls[1]['results'][1])->toBe(['content' => 'ok (dry run: logged, not sent)', 'isError' => false]);
    $row = teamRows('crm_agent_actions')->sole();
    expect($row)->desk->toBe('SUPERVISION')->kind->toBe('SAY')->status->toBe('DRY')->wa_id->toBeNull();
    expect(teamRows('ai_usage')->pluck('feature')->unique()->all())->toBe(['supervision_agent']);

    $screen = teamScreen();
    expect($screen)->toMatchArray(['enabled' => true, 'mode' => 'DRY', 'acts' => false, 'blocked' => null]);
    expect($screen['last_run'])->toMatchArray(['status' => 'OK', 'mode' => 'DRY', 'summary' => 'نبهت هنا على رسالة أم يوسف']);
    expect($screen['log'][0])->toMatchArray([
        'status' => 'DRY', 'text' => 'يا هنا، أم يوسف مستنية رد من ساعة على ميعاد الحصة', 'reason' => 'من التعليمات',
        'people' => ['Hana'], 'about' => [['kind' => 'CHAT', 'name' => 'Um Yusuf']], 'leads' => [],
    ]);
    // Each desk's log is its own.
    expect(teamScreen('SALES')['log'])->toBe([])->and(teamScreen('PAYMENTS')['log'])->toBe([]);
});

it('hears its team in a dry run through a read-only number in the group, and shows what it would answer', function () {
    teamAgent();
    teamGroup('+201222222222', 'خلصت مع أم يوسف خلاص', 'G-1');           // Hana, on file
    teamGroup(null, 'والطالب التاني هكلمه بكرة', 'G-2', '2026-11-03T12:51:00Z'); // typed on Hana's own phone
    teamGroup('+201999999999', 'مين يعرف رقم أم يوسف؟', 'G-3', '2026-11-03T12:52:00Z'); // nobody we know
    teamGroup('+201001112223', 'رسالة في جروب حصة', 'G-4', '2026-11-03T12:53:00Z', '900-9@g.us'); // not the team's group

    $heard = teamRows('crm_agent_heard');
    expect($heard->pluck('wa_id')->all())->toBe(['G-1', 'G-2', 'G-3'])
        ->and($heard->pluck('desk')->unique()->all())->toBe(['SUPERVISION'])
        ->and($heard->pluck('user_id')->all())->toBe([(string) $this->hana->id, (string) $this->hana->id, null]);

    teamWill(teamSay('تمام يا هنا، تسلمي', [], ['U2'], ['reply_to' => 'M1']), ['finish', ['summary' => 'رديت على هنا']]);
    teamSweep();
    expect($this->claude->calls[0]['brief'])->toContain('[M1] 14:50 Hana (U2): "خلصت مع أم يوسف خلاص"')
        ->toContain('[M2] 14:51 Hana (U2)')->toContain('[M3] 14:52 Somebody (NOT a team member on file)');
    expect($this->sent)->toBe([]);
    expect(teamScreen()['log'][0]['answers'])->toBe('خلصت مع أم يوسف خلاص');
    expect(teamRows('crm_agent_heard')->whereNull('handled_at'))->toHaveCount(0);

    // Nobody on the group is waiting for a dry run: what they type keeps until its next look.
    teamGroup('+201222222222', 'وكمان واحدة', 'G-5', '2026-11-03T13:05:00Z');
    expect(teamSweep('2026-11-03 13:07:00'))->not->toHaveKey('agent');
    expect(teamSweep('2026-11-03 13:32:00'))->toMatchArray(['agent' => 'PASS']);
});

it('talks from the desk\'s own number once it is live, hears the group there, and answers at once', function () {
    [$send, $token] = teamSends('رقم الإشراف');
    teamChat('+201001112223', 'فين ميعاد الحصة؟', 'W-1', '2026-11-03T12:00:00Z');
    teamAgent('SUPERVISION', ['mode' => 'LIVE'], $send);
    expect(end($this->watched))->toBe([$token, ['300-3@g.us']]);
    teamWill(teamSay('يا هنا، أم يوسف مستنية رد', ['C1'], ['U2']), ['finish', ['summary' => '-']]);
    teamSweep();
    expect($this->sent)->toBe([['token' => $token, 'to' => '300-3@g.us', 'text' => 'يا هنا، أم يوسف مستنية رد']]);
    expect(teamRows('crm_agent_actions')->sole())->status->toBe('DONE')->wa_id->toBe('wamid.1');

    // Hana answers it on the group: heard on the desk's number, answered on the next minute.
    Carbon::setTestNow('2026-11-03 13:03:00');
    teamHook('message.inbound', ['lineId' => $send, 'msgId' => 'T-1', 'group' => '300-3@g.us', 'text' => 'رديت عليها', 'from' => '201222222222', 'name' => 'Hana', 'quoted' => 'wamid.1', 'sentAt' => '2026-11-03T13:03:00Z'], 'x');
    // The same words seen by the read-only number in the group are not heard twice.
    teamGroup('+201222222222', 'رديت عليها', 'T-1', '2026-11-03T13:03:00Z');
    teamWill(teamSay('تمام', [], [], ['reply_to' => 'M1']), ['finish', ['summary' => '-']]);
    expect(teamSweep('2026-11-03 13:04:00'))->toMatchArray(['agent' => 'REPLY', 'agent_desk' => 'SUPERVISION']);
    expect(end($this->claude->calls)['brief'])->toContain('Hana (U2) (replying to your message: "يا هنا، أم يوسف مستنية رد"): "رديت عليها"');
    expect($this->sent)->toHaveCount(2);
    // It is in the desk's own list of what left it.
    $log = $this->getJson('/api/whatsapp-desks/hub')->assertOk()->json('log');
    expect(collect($log['SUPERVISION'])->where('kind', 'ASSISTANT'))->toHaveCount(2)->and($log['SALES'])->toBe([]);
});

it('goes live on the academy\'s own number when the desk has none of its own, each desk on its own group', function () {
    teamAgent('SUPERVISION', ['mode' => 'LIVE']);
    teamAgent('PAYMENTS', ['mode' => 'LIVE']);
    expect(teamScreen()['blocked'])->toBeNull()->and(teamScreen('PAYMENTS')['blocked'])->toBeNull();
    expect(end($this->watched))->toBe(['tok-own', ['300-3@g.us', '400-4@g.us']]);

    teamWill(teamSay('حصص امبارح لسه مش متسجلة', [], ['U2']), ['finish', ['summary' => '-']]);
    teamWill(teamSay('في تحويل مستني مراجعة', [], []), ['finish', ['summary' => '-']]);
    teamSweep('2026-11-03 13:01:00');
    teamSweep('2026-11-03 13:02:00');
    expect(collect($this->sent)->pluck('token')->unique()->values()->all())->toBe(['tok-own']);
    expect(collect($this->sent)->pluck('to')->sort()->values()->all())->toBe(['300-3@g.us', '400-4@g.us']);

    // What is typed on that number goes to the desk whose group it is, and to nobody from another group.
    foreach (['O-1' => '300-3@g.us', 'O-2' => '400-4@g.us', 'O-3' => '900-9@g.us'] as $id => $group) {
        teamHook('message.inbound', ['msgId' => $id, 'group' => $group, 'text' => 'خلصت', 'from' => '201222222222', 'name' => 'Hana', 'sentAt' => '2026-11-03T13:02:00Z'], '');
    }
    expect(teamRows('crm_agent_heard')->pluck('desk', 'wa_id')->all())->toBe(['O-1' => 'SUPERVISION', 'O-2' => 'PAYMENTS']);

    // Given a number of its own, supervision moves there; payments stays where it was.
    [$send, $token] = teamSends('رقم الإشراف');
    $this->watched = [];
    teamAgent('SUPERVISION', ['mode' => 'LIVE'], $send);
    expect($this->watched)->toBe([['tok-own', ['400-4@g.us']], [$token, ['300-3@g.us']]]);
});

it('will not go live with no linked number at all, or without a group', function () {
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('academy_automation_settings')->where('academy_id', $this->academy)->update(['wasender_session_status' => 'LOGGED_OUT']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    foreach (['SUPERVISION', 'PAYMENTS'] as $desk) {
        teamAgent($desk, ['mode' => 'LIVE']);
        expect(teamScreen($desk)['blocked'])->toBe('NO_NUMBER');
        $this->postJson("/api/whatsapp-desks/{$desk}/agent/run")->assertStatus(422);
    }
    expect($this->watched)->toBe([]);
    teamHook('message.inbound', ['msgId' => 'O-1', 'group' => '300-3@g.us', 'text' => 'كلمتها', 'from' => '201222222222', 'name' => 'Hana', 'sentAt' => '2026-11-03T13:00:00Z'], '');
    expect(teamRows('crm_agent_heard'))->toHaveCount(0);
    [$send] = teamSends('رقم الإشراف');
    teamAgent('SUPERVISION', ['mode' => 'LIVE', 'group_id' => null], $send);
    expect(teamScreen()['blocked'])->toBe('NO_GROUP');
    teamSweep();
    expect($this->claude->calls)->toBe([])->and($this->sent)->toBe([]);

    // Another desk's group is not a choice.
    $this->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => null, 'agent' => [
        'enabled' => true, 'mode' => 'DRY', 'acts' => true, 'every_minutes' => 30, 'group_id' => $this->groups['PAYMENTS'], 'per_day' => 25, 'per_person_daily' => 6,
    ]])->assertStatus(422);
});

it('tells one number shared by two desks to listen in both their groups', function () {
    [$send, $token] = teamSends('رقم المكتب');
    teamAgent('SUPERVISION', ['mode' => 'LIVE'], $send);
    teamAgent('PAYMENTS', ['mode' => 'LIVE'], $send);
    expect(end($this->watched))->toBe([$token, ['300-3@g.us', '400-4@g.us']]);
    // One of them stops: the other is still heard.
    teamAgent('SUPERVISION', ['enabled' => false, 'mode' => 'LIVE'], $send);
    expect(end($this->watched))->toBe([$token, ['400-4@g.us']]);
});

it('keeps its limits whatever the model says: the same thing, the same person, the day, and numbers on the group', function () {
    teamChat('+201001112223', 'فين ميعاد الحصة؟', 'W-1', '2026-11-03T12:00:00Z');
    teamLesson('2026-11-02 14:00:00+00');
    teamAgent('SUPERVISION', ['per_day' => 3, 'per_person_daily' => 2]);
    teamWill(
        teamSay('أول رسالة', ['T1'], ['U2']),
        teamSay('نفس الموضوع تاني', ['T1'], ['U2']),       // the same teacher's lessons, minutes later
        teamSay('كلموها على 01001112223', ['C1'], ['U2']), // a phone number on the group
        teamSay('حاجة تانية', ['C1'], ['U2']),
        teamSay('تالت رسالة لنفس الشخص', [], ['U2']),      // two a day each
        teamSay('للكل', [], []),
        teamSay('رابع رسالة', [], []),                      // three a day in all
        teamSay('حد مش موجود', ['C9'], []),
        ['mark_paid', ['invoice' => 'x']],
    );
    teamWill(['finish', ['summary' => '-']]);
    teamSweep();
    $results = $this->claude->calls[1]['results'];
    expect(array_column($results, 'isError'))->toBe([false, true, true, false, true, false, true, true, true]);
    expect($results[1]['content'])->toContain('Ms Noor')->toContain('180 minutes');
    expect($results[2]['content'])->toContain('No phone numbers');
    expect($results[8]['content'])->toBe('There is no such tool.');
    expect(teamRows('crm_agent_actions')->pluck('text')->all())->toBe(['أول رسالة', 'حاجة تانية', 'للكل']);

    // Three days later it is told how often it already said it.
    teamWill(['finish', ['summary' => '-']]);
    teamSweep('2026-11-05 13:00:00');
    expect(end($this->claude->calls)['brief'])->toContain('you brought it up 1× in the last 7 days, last 47h ago');
});

it('reads the system with the owner\'s login cut down to the desk: no price, no bill, no salary, nothing of WhatsApp beyond its desk', function () {
    [$sales, $salesSession] = teamReads('SALES', 'موبايل المبيعات');
    teamChat('+201555666777', 'عايز أعرف السعر', 'S-1', '2026-11-03T12:10:00Z', on: [$sales, $salesSession]);
    $this->asAcademy($this->academy);
    DB::table('students')->where('id', $this->yusuf)->update(['notes' => 'هادي']);
    $this->clearTenantContext();
    teamAgent();
    teamWill(['students', ['search' => 'Yusuf']], ['student_file', ['student_id' => $this->yusuf]], ['bills', []], ['salaries', []], ['whatsapp_replies', []], ['find_conversations', ['name' => 'Contact']]);
    teamSweep();
    $results = $this->claude->calls[1]['results'];
    expect($results[0]['isError'])->toBeFalse()->and($results[0]['content'])->toContain('Um Yusuf')->not->toContain('price');
    expect($results[1]['isError'])->toBeFalse()->and($results[1]['content'])->not->toContain('price');
    expect(array_column(array_slice($results, 2, 3), 'isError'))->toBe([true, true, true]);
    expect($results[5]['content'])->toBe('No conversation on this desk\'s numbers matches.');
    // And the look left the academy's context as it was.
    $this->getJson('/api/whatsapp-desks')->assertOk();
});

// ── payments ─────────────────────────────────────────────────────────────────

it('shows the payments assistant the transfers to check and the families with money late, and nothing about lessons', function () {
    [$line, $session] = teamReads('PAYMENTS', 'موبايل المدفوعات', $this->hana->id);
    teamChat('+201001112223', 'هدفع يوم الخميس إن شاء الله', 'P-1', '2026-11-01T12:00:00Z', on: [$line, $session]);
    teamChat('+201001112223', 'تمام', 'P-2', '2026-11-01T12:05:00Z', true, [$line, $session]);
    $this->asAcademy($this->academy);
    // October's lessons, still owed after the month ended; and a bill of this month, which is not late.
    $this->createInvoice($this->academy, $this->parent, ['period_year' => 2026, 'period_month' => 10, 'status' => 'CLOSED', 'subtotal_minor' => 90000, 'total_minor' => 90000, 'amount_paid_minor' => 40000]);
    $this->createInvoice($this->academy, $this->parent, ['period_year' => 2026, 'period_month' => 11, 'status' => 'OPEN', 'subtotal_minor' => 77700, 'total_minor' => 77700]);
    // An old debt: the owner's to decide on, not the group's.
    $old = $this->createGuardian($this->academy, ['full_name' => 'Old Debt']);
    $this->createInvoice($this->academy, $old, ['period_year' => 2026, 'period_month' => 3, 'status' => 'CLOSED', 'subtotal_minor' => 50000, 'total_minor' => 50000]);
    DB::table('whatsapp_payment_claims')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'desk' => 'PAYMENTS', 'line_id' => $line, 'guardian_id' => $this->parent,
        'contact_name' => 'x', 'contact_phone' => '+201001112223', 'status' => 'REVIEW', 'reason' => 'AMOUNT_MISMATCH', 'amount_minor' => 45000, 'currency' => 'EGP',
        'first_at' => '2026-11-03 10:00:00+00', 'last_at' => '2026-11-03 10:00:00+00']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    teamAgent('PAYMENTS');
    teamWill(['bills', ['search' => 'Um Yusuf']], ['salaries', []], teamSay('يا هنا، أم يوسف وعدت تدفع الخميس وعليها ٥٠٠ جنيه من أكتوبر', ['F1', 'W1'], ['U2']));
    teamWill(['finish', ['summary' => 'فكرت هنا بأم يوسف']]);

    expect(teamSweep())->toMatchArray(['agent' => 'PASS', 'agent_desk' => 'PAYMENTS']);
    $brief = $this->claude->calls[0]['brief'];
    expect($brief)->toContain('[W1] Um Yusuf reported a transfer of 450 EGP on "موبايل المدفوعات" 3h ago')->toContain('المبلغ لا يطابق أي فاتورة مفتوحة')
        ->toContain('[F1] Um Yusuf · bill 2026-10 500 EGP, late 2d · chat C1, last written by us 2d ago')
        ->toContain('1 bills or packages have been late for more than 90 days')
        ->not->toContain('777')->not->toContain('Old Debt')->not->toContain('LESSONS NOT MARKED')->not->toContain('201001112223');
    expect($this->claude->calls[0]['tools'])->toEqualCanonicalizing(['lessons', 'bills', 'students', 'student_file', 'conversation', 'find_conversations', 'say', 'hand_over', 'needs_no_answer', 'finish']);
    $results = $this->claude->calls[1]['results'];
    expect(array_column($results, 'isError'))->toBe([false, true, false]);
    expect($results[0]['content'])->toContain('500.00');

    expect($this->sent)->toBe([]);
    expect(teamScreen('PAYMENTS')['log'][0]['about'])->toBe([['kind' => 'PAYER', 'name' => 'Um Yusuf'], ['kind' => 'CLAIM', 'name' => 'Um Yusuf']]);
    // It talks, and nothing else: the bill, the transfer and the receipts are as they were.
    expect(teamRows('invoices')->sum('amount_paid_minor'))->toBe(40000);
    expect(teamRows('whatsapp_payment_claims')->sole()->status)->toBe('REVIEW');
    expect(teamRows('receipts'))->toHaveCount(0);
});

it('lists a package that is due beside the bills, once a day has passed, and not one the office set aside', function () {
    $this->asAcademy($this->academy);
    $package = fn (array $over): string => tap((string) Str::uuid(), fn (string $id) => DB::table('lesson_packages')->insert($over + [
        'id' => $id, 'academy_id' => $this->academy, 'student_id' => $this->yusuf, 'label' => 'p', 'minutes_total' => 480, 'minutes_consumed' => 480, 'price_minor' => 80000, 'currency' => 'EGP',
        'hourly_rate_minor' => 10000, 'bill_timing' => 'ON_COMPLETION', 'status' => 'COMPLETED', 'sequence_no' => 1, 'starts_on' => '2026-10-01', 'closed_at' => '2026-10-30 10:00:00+00',
    ]));
    $package([]);
    $package(['sequence_no' => 2, 'due_set_aside_at' => '2026-11-01 00:00:00+00']);
    $package(['sequence_no' => 3, 'closed_at' => '2026-11-03 09:00:00+00']); // finished today
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    teamAgent('PAYMENTS');
    teamSweep();
    $line = collect(explode("\n", $this->claude->calls[0]['brief']))->first(fn (string $l): bool => str_starts_with($l, '- [F1]'));
    expect($line)->toContain('Um Yusuf · package of Yusuf (not billed yet), late 4d')->and(substr_count($line, 'package of'))->toBe(1);
});

// ── when it looks, and what stops it ─────────────────────────────────────────

it('looks at one desk a minute, asks nothing when nothing changed, and nothing outside working hours', function () {
    teamAgent();
    teamAgent('PAYMENTS');
    expect(teamSweep('2026-11-03 13:01:00'))->toHaveKey('agent_desk');
    expect(teamSweep('2026-11-03 13:02:00'))->toHaveKey('agent_desk');
    expect(teamRows('crm_agent_runs')->pluck('desk')->sort()->values()->all())->toBe(['PAYMENTS', 'SUPERVISION']);
    expect($this->claude->calls)->toHaveCount(2);
    expect(teamSweep('2026-11-03 13:03:00'))->not->toHaveKey('agent');
    // Half an hour on, the same picture: a look, and no call to Claude.
    teamSweep('2026-11-03 13:33:00');
    expect($this->claude->calls)->toHaveCount(2)->and(teamRows('crm_agent_runs'))->toHaveCount(3);
    // 23:30 in Cairo.
    teamSweep('2026-11-03 21:30:00');
    expect($this->claude->calls)->toHaveCount(2);
    // Asked for by the owner: at any hour.
    $this->postJson('/api/whatsapp-desks/PAYMENTS/agent/run')->assertOk();
    expect(teamSweep('2026-11-03 21:31:00'))->toMatchArray(['agent' => 'MANUAL', 'agent_desk' => 'PAYMENTS']);
});

it('works at any hour when the desks never close, and remembers after midnight what it said before it', function () {
    teamLesson('2026-11-02 14:00:00+00');
    $this->putJson('/api/whatsapp-desks/reading', [
        'reply_minutes' => 15, 'escalate_minutes' => 60, 'from' => '10:00', 'to' => '22:00', 'all_day' => true, 'alerts' => false, 'report' => false, 'report_time' => '22:00',
    ])->assertOk();
    teamAgent('SUPERVISION', ['per_day' => 1]);
    teamWill(teamSay('حصص مش متسجلة', ['T1'], ['U2']));
    expect(teamSweep('2026-11-03 21:30:00'))->toMatchArray(['agent' => 'PASS']); // 23:30 in Cairo
    expect($this->claude->calls[0]['brief'])->toContain('IT IS NIGHT NOW');

    $this->postJson('/api/whatsapp-desks/SUPERVISION/agent/run')->assertOk();
    teamWill(teamSay('حصص مش متسجلة', ['T1'], ['U2']), teamSay('حاجة جديدة', [], []));
    teamWill(['finish', ['summary' => '-']]);
    teamSweep('2026-11-03 22:20:00'); // 00:20
    $last = end($this->claude->calls);
    expect($last['brief'])->toContain('yesterday 23:30');
    // The same thing is held back by its own gap; the new day's count starts again.
    expect(array_column($last['results'], 'isError'))->toBe([true, false]);
    expect($last['results'][0]['content'])->toContain('180 minutes');
});

it('stops at the month\'s cap and rests when Claude cannot be reached, and keeps the team\'s words for later', function () {
    teamAgent();
    teamGroup('+201222222222', 'خلصت', 'G-1');
    $this->claude->turns[] = new AiUnavailable('unreachable');
    teamSweep('2026-11-03 13:01:00');
    expect(teamRows('crm_agent_runs')->sole()->status)->toBe('UNAVAILABLE');
    expect(teamRows('crm_agent_heard')->sole()->handled_at)->toBeNull();

    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('ai_usage')->insert(['academy_id' => $this->academy, 'feature' => 'assistant', 'model' => 'claude-haiku-5-5', 'cost_micros' => 3_000_000]);
    $this->clearTenantContext();
    $asked = count($this->claude->calls);
    teamSweep('2026-11-03 13:35:00');
    expect($this->claude->calls)->toHaveCount($asked);
    expect(teamRows('crm_agent_runs')->last()->status)->toBe('UNAVAILABLE');
});

// ── «مش محتاجة رد» ────────────────────────────────────────────────────────────

/** The desk's coded alert «رسائل مستنية رد» goes to its team group, after 15 minutes and again after an hour. */
function teamAlerts(string $desk = 'SUPERVISION'): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    DB::table('crm_settings')->where('academy_id', test()->academy)->update(['inbox' => json_encode(['ai' => false, 'alerts' => true, 'report' => false])]);
    DB::table('whatsapp_groups')->where('id', test()->groups[$desk])->update(['desk_events' => json_encode(['WAITING'])]);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);
}

/** The parent asks, the supervision phone answers, and the parent closes with a prayer at 13:05. */
function teamClosing(string $last = 'آمين يارب، جزاكم الله خيرا'): void
{
    teamChat('+201001112223', 'الحصة بكرة الساعة كام لو سمحت', 'W-1', '2026-11-03T13:02:00Z');
    teamChat('+201001112223', 'الحصة بكرة 5 م إن شاء الله، ربنا يبارك في يوسف', 'W-2', '2026-11-03T13:03:00Z', ours: true);
    teamChat('+201001112223', $last, 'W-3', '2026-11-03T13:05:00Z');
}

function teamAlertsSent(): array
{
    return collect(test()->sent)->filter(fn (array $m): bool => str_contains($m['text'], 'رسائل مستنية رد'))->values()->all();
}

it('takes a closing word off the waiting list once live, before the team is told somebody is waiting, and the owner can put it back', function () {
    teamAlerts();
    teamAgent('SUPERVISION', ['mode' => 'LIVE']);
    teamSweep('2026-11-03 13:01:00');
    teamClosing();

    // Seven minutes in: too early to read it, and far too early to tell anybody.
    expect(teamSweep('2026-11-03 13:12:00'))->not->toHaveKey('agent');
    // Ten minutes in, five before the alert: it is read, although the half-hourly look is not due.
    teamWill(['conversation', ['chat' => 'C1']]);
    teamWill(['needs_no_answer', ['chat' => 'C1', 'why' => 'قالت آمين بعد ما اترد عليها']]);
    teamWill(['finish', ['summary' => 'قفلت رسالة أم يوسف: ختام']]);
    expect(teamSweep('2026-11-03 13:16:00'))->toMatchArray(['agent' => 'PASS', 'agent_desk' => 'SUPERVISION']);
    expect(end($this->claude->calls)['results'][0])->toMatchArray(['isError' => false])
        ->and(end($this->claude->calls)['results'][0]['content'])->toContain('the wait is ended');
    expect(teamRows('crm_chats')->sole()->waiting_since)->toBeNull();

    // Nobody is told, at a quarter of an hour or at an hour.
    teamSweep('2026-11-03 13:21:00');
    teamSweep('2026-11-03 14:10:00');
    expect(teamAlertsSent())->toBe([]);

    $row = collect(teamScreen()['log'])->firstWhere('kind', 'NO_ANSWER');
    expect($row)->toMatchArray(['status' => 'DONE', 'text' => 'آمين يارب، جزاكم الله خيرا', 'reason' => 'قالت آمين بعد ما اترد عليها', 'undoable' => true])
        ->and($row['about'])->toBe([['kind' => 'CHAT', 'name' => 'Um Yusuf']]);

    // The owner reads it differently: it waits again since she wrote, and the team is told.
    $this->postJson("/api/whatsapp-desks/agent/actions/{$row['id']}/undo")->assertOk();
    expect(teamRows('crm_chats')->sole()->waiting_since)->not->toBeNull();
    expect(collect(teamScreen()['log'])->firstWhere('kind', 'NO_ANSWER'))->toMatchArray(['status' => 'UNDONE', 'undoable' => false]);
    $this->postJson("/api/whatsapp-desks/agent/actions/{$row['id']}/undo")->assertNotFound();
    teamSweep('2026-11-03 14:12:00');
    expect(teamAlertsSent())->toHaveCount(1)->and(teamAlertsSent()[0]['text'])->toContain('آمين يارب، جزاكم الله خيرا');
});

it('starts a new wait when the same person writes again, and does not put back a wait that has moved on', function () {
    teamAlerts();
    teamAgent('SUPERVISION', ['mode' => 'LIVE']);
    teamSweep('2026-11-03 13:01:00');
    teamClosing();
    teamWill(['needs_no_answer', ['chat' => 'C1', 'why' => 'ختام']], ['finish', ['summary' => '-']]);
    teamSweep('2026-11-03 13:16:00');
    $id = teamRows('crm_agent_actions', ['kind' => 'NO_ANSWER'])->sole()->id;

    teamChat('+201001112223', 'معلش سؤال كمان: ينفع نغير الميعاد؟', 'W-4', '2026-11-03T13:40:00Z');
    expect(teamRows('crm_chats')->sole()->waiting_since)->not->toBeNull();
    $this->postJson("/api/whatsapp-desks/agent/actions/{$id}/undo")->assertStatus(409);

    // The question is read, left waiting, and announced at its quarter of an hour.
    teamWill(['finish', ['summary' => 'سؤال حقيقي، سبته مستني']]);
    expect(teamSweep('2026-11-03 13:51:00'))->toMatchArray(['agent' => 'PASS']);
    expect(teamAlertsSent())->toBe([]);
    teamSweep('2026-11-03 13:56:00');
    expect(teamAlertsSent())->toHaveCount(1);
});

it('holds the first alert for its look half an hour at most, so an assistant that cannot look hides nobody', function () {
    teamAlerts();
    teamAgent('SUPERVISION', ['mode' => 'LIVE']);
    teamSweep('2026-11-03 13:01:00');
    teamChat('+201001112223', 'ينفع نأجل حصة بكرة؟', 'W-1', '2026-11-03T13:05:00Z');

    $this->claude->turns[] = new AiUnavailable('unreachable');
    teamSweep('2026-11-03 13:16:00');
    expect(teamRows('crm_agent_runs')->last()->status)->toBe('UNAVAILABLE');
    $this->claude->turns[] = new AiUnavailable('unreachable');
    teamSweep('2026-11-03 13:22:00');
    expect(teamAlertsSent())->toBe([]);

    $this->claude->turns[] = new AiUnavailable('unreachable');
    teamSweep('2026-11-03 13:36:00');
    expect(teamAlertsSent())->toHaveCount(1);
});

it('changes nothing in a dry run: the closing is logged once, the wait goes on, and the alert goes as it always did', function () {
    teamAlerts();
    teamAgent();
    teamSweep('2026-11-03 13:01:00');
    teamClosing();

    // No early look in a dry run, and the alert at its quarter of an hour.
    expect(teamSweep('2026-11-03 13:16:00'))->not->toHaveKey('agent');
    teamSweep('2026-11-03 13:21:00');
    expect(teamAlertsSent())->toHaveCount(1);

    foreach (['2026-11-03 13:32:00', '2026-11-03 14:03:00'] as $at) {
        teamWill(['needs_no_answer', ['chat' => 'C1', 'why' => 'ختام']]);
        teamWill(['finish', ['summary' => '-']]);
        teamSweep($at);
    }
    expect(end($this->claude->calls)['results'][0]['content'])->toContain('dry run');
    expect(teamRows('crm_chats')->sole()->waiting_since)->not->toBeNull();
    expect(teamRows('crm_agent_actions', ['kind' => 'NO_ANSWER']))->toHaveCount(1)
        ->and(collect(teamScreen()['log'])->firstWhere('kind', 'NO_ANSWER'))->toMatchArray(['status' => 'DRY', 'undoable' => false]);
});

it('ends a wait on its own reading only for a short closing: a question, a picture or a group stays unless the team says so', function () {
    teamAgent('SUPERVISION', ['mode' => 'LIVE']);
    teamChat('+201001112223', 'تمام، بس ينفع نغير ميعاد الحصة؟', 'W-1', '2026-11-03T12:00:00Z');
    teamHook('chat.message', ['lineId' => $this->line, 'msgId' => 'W-2', 'fromMe' => false, 'phone' => '+201000000077', 'lid' => null, 'name' => 'Noor', 'kind' => 'image', 'text' => '', 'sentAt' => '2026-11-03T12:10:00Z'], $this->session);
    teamGroup('+201001112223', 'شكرا', 'L-1', '2026-11-03T12:20:00Z', '900-9@g.us');
    // Live, it hears its group on the number it talks from: somebody we do not know, then Hana.
    teamClock('2026-11-03T12:51:00Z');
    teamHook('message.inbound', ['msgId' => 'G-1', 'group' => '300-3@g.us', 'text' => 'دي مش محتاجة رد', 'from' => '201999999999', 'name' => 'Somebody', 'sentAt' => '2026-11-03T12:50:00Z'], '');
    teamHook('message.inbound', ['msgId' => 'G-2', 'group' => '300-3@g.us', 'text' => 'رسالة أم يوسف مش محتاجة رد، كلمتها', 'from' => '201222222222', 'name' => 'Hana', 'sentAt' => '2026-11-03T12:51:00Z'], '');

    teamWill(
        ['needs_no_answer', ['chat' => 'C1', 'why' => 'ختام']],
        ['needs_no_answer', ['chat' => 'C2', 'why' => 'ختام']],
        ['needs_no_answer', ['chat' => 'C3', 'why' => 'ختام']],
        ['needs_no_answer', ['chat' => 'C9', 'why' => 'ختام']],
        ['needs_no_answer', ['chat' => 'C1', 'said_by' => 'M7', 'why' => 'قالوا كده']],
        ['needs_no_answer', ['chat' => 'C2', 'said_by' => 'M1', 'why' => 'اتقال على الجروب إنها مش محتاجة رد']],
        ['needs_no_answer', ['chat' => 'C1', 'said_by' => 'M2', 'why' => 'هنا قالت إنها كلمتها']],
    );
    teamWill(['finish', ['summary' => '-']]);
    teamSweep('2026-11-03 13:01:00');

    $brief = $this->claude->calls[0]['brief'];
    expect($brief)->toContain('[C1] Um Yusuf')->toContain('[C2] Ms Noor · teacher')->toContain('[C3] ')
        ->toContain('[M1] 14:50 Somebody (NOT a team member on file)')->toContain('[M2] 14:51 Hana (U2)');
    $results = $this->claude->calls[1]['results'];
    expect(array_column($results, 'isError'))->toBe([true, true, true, true, true, false, false]);
    expect($results[0]['content'])->toContain('more than a closing word')
        ->and($results[1]['content'])->toContain('a picture, a voice note or a file')
        ->and($results[2]['content'])->toContain('Only a private conversation')
        ->and($results[3]['content'])->toContain('There is no conversation C9')
        ->and($results[4]['content'])->toContain('There is no team message M7');
    // A word on the team's own group ends the wait it names, a picture's too, whoever typed it there.
    expect(teamRows('crm_chats')->pluck('waiting_since')->filter()->all())->toBe([]);
    $log = collect(teamScreen()['log'])->where('kind', 'NO_ANSWER')->sortBy('id')->values();
    expect($log)->toHaveCount(2)
        ->and($log[0])->toMatchArray(['answers' => 'دي مش محتاجة رد', 'people' => [], 'text' => null])
        ->and($log[1])->toMatchArray(['answers' => 'رسالة أم يوسف مش محتاجة رد، كلمتها', 'people' => ['Hana']]);
});

it('shows which of the desk\'s alerts a team member is answering, and knows a word typed on the desk\'s own phone', function () {
    teamAgent();
    [$second, $session] = teamReads('SUPERVISION', 'موبايل المناوبة');
    // The desk's alert as the read-only number in the group saw it, then two answers to it.
    teamGroup('+201555000111', "*رسائل مستنية رد*\nالإشراف · رقم موبايل الإشراف\n\n1. الاسم: *Um Yusuf*\nآخر رسالة: «آمين يارب»\nالتفاصيل: https://x.test/whatsapp", 'ALERT-1', '2026-11-03T12:45:00Z');
    teamGroup('+201222222222', 'دي مش محتاجة رد، قالت آمين وقفلت', 'G-1', '2026-11-03T12:50:00Z', quoted: 'ALERT-1');
    teamClock('2026-11-03T12:52:00Z');
    teamHook('group.message', ['lineId' => $second, 'msgId' => 'G-2', 'group' => '300-3@g.us', 'groupName' => 'جروب', 'fromMe' => true, 'phone' => null,
        'name' => null, 'kind' => 'text', 'text' => 'مش محتاج رد خلاص', 'quoted' => 'ALERT-1', 'sentAt' => '2026-11-03T12:52:00Z'], $session);

    teamWill(['finish', ['summary' => '-']]);
    teamSweep();
    $brief = $this->claude->calls[0]['brief'];
    expect($brief)->toContain('Hana (U2) (replying to this message on the group: "*رسائل مستنية رد* الإشراف · رقم موبايل الإشراف 1. الاسم: *Um Yusuf* آخر رسالة: «آمين يارب»')
        ->toContain('the team, on the desk\'s own number "موبايل المناوبة" (replying to this message on the group:')
        ->not->toContain('x.test');
    expect($this->claude->calls[0]['system'])->toContain('WHEN NOBODY IS OWED AN ANSWER');
    expect(DeskAgentPrompt::defaultInstructions('SUPERVISION'))->toContain('مش محتاجة رد')
        ->and(DeskAgentPrompt::defaultInstructions('PAYMENTS'))->toContain('مش محتاجة رد');
});

it('is asked on its own model when one is set', function () {
    config()->set('ai.feature_models.payments_agent', 'claude-sonnet-5-6');
    teamAgent('PAYMENTS');
    teamSweep();
    expect($this->claude->calls[0]['model'])->toBe('claude-sonnet-5-6');
    expect(teamRows('ai_usage')->pluck('feature')->unique()->all())->toBe(['payments_agent']);
});

it('is off until switched on, is the owner\'s to switch, and stops with the feature', function () {
    teamSweep();
    expect($this->claude->calls)->toBe([]);
    expect(teamScreen())->toMatchArray(['enabled' => false, 'mode' => 'DRY']);
    $this->postJson('/api/whatsapp-desks/SUPERVISION/agent/run')->assertStatus(422);
    // The owner's own words replace the ready ones, and an empty box brings them back.
    teamAgent('SUPERVISION', ['instructions' => 'قول صباح الخير بس']);
    expect(teamScreen()['instructions'])->toBe('قول صباح الخير بس');
    teamAgent('SUPERVISION', ['instructions' => '']);
    expect(teamScreen()['instructions'])->toBe(DeskAgentPrompt::defaultInstructions('SUPERVISION'));

    Sanctum::actingAs($this->hana);
    $this->getJson('/api/whatsapp-desks')->assertForbidden();
    $this->postJson('/api/whatsapp-desks/SUPERVISION/agent/run')->assertForbidden();

    teamFeature(false);
    Sanctum::actingAs($this->owner);
    teamGroup('+201222222222', 'رسالة', 'G-1');
    teamSweep('2026-11-03 13:40:00');
    expect($this->claude->calls)->toBe([])->and(teamRows('crm_agent_heard'))->toHaveCount(0);
});
