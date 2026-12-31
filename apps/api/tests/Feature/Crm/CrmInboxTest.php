<?php

declare(strict_types=1);

use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
use App\Services\Crm\AutoFollowUps;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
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
 * خطوط المبيعات (`crm_inbox`): a sales rep's own WhatsApp number, linked for reading only. The
 * gateway and Claude are stand-ins; what is under test is the books kept from the messages: who
 * becomes a lead, who is waiting and since when, what the staff group is told, and what Claude's
 * reading may and may not change. The clock starts at 11:00 in Cairo (08:00 UTC), a Friday.
 */
final class ReadingClaude implements Claude
{
    /** @var list<array<string, mixed>|Throwable> */
    public array $readings = [];

    /** @var list<array{model: string, system: string, prompt: string, effort: string}> */
    public array $calls = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        $this->calls[] = ['model' => $model, 'system' => $system, 'prompt' => (string) $messages[0]['content'], 'effort' => $effort];
        $next = array_shift($this->readings) ?? throw new RuntimeException('ReadingClaude ran out of readings.');
        if ($next instanceof Throwable) {
            throw $next;
        }

        return new ClaudeReply('tool_use', [], '', [['id' => 'call_1', 'name' => 'record_reading', 'input' => $next]], 1800, 120);
    }
}

beforeEach(function () {
    Carbon::setTestNow('2026-05-15 08:00:00');
    config()->set('services.whatsapp_gateway.webhook_secret', 'webhook-secret-for-tests');
    config()->set('services.whatsapp_gateway.base_url', 'http://gateway.test');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: [
        'default_currency' => 'EGP', 'timezone' => 'Africa/Cairo',
        'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id'),
    ]);
    inboxSwitch($this->academy, true);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-inbox@test.local']);

    $this->asAcademy($this->academy);
    $roleId = (string) Str::uuid();
    $role = 'CR_'.str_replace('-', '', $roleId);
    DB::table('academy_roles')->insert(['id' => $roleId, 'academy_id' => $this->academy, 'code' => $role, 'name' => 'Sales', 'is_active' => true]);
    foreach (['crm.read', 'crm.manage'] as $permission) {
        DB::table('academy_role_permissions')->insert([
            'academy_id' => $this->academy, 'role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('code', $permission)->value('id'),
        ]);
    }
    $this->french = $this->makeUser($this->academy, $role, ['email' => 'fr-inbox@test.local', 'full_name' => 'Mona French']);
    $this->english = $this->makeUser($this->academy, $role, ['email' => 'en-inbox@test.local', 'full_name' => 'Sara English']);
    $this->clearTenantContext();
    giveWhatsAppToken($this->academy, 'tok-inbox');

    // The gateway: pairing answers, and every message the academy's own number is asked to send.
    $this->sent = [];
    $this->gateway = [];
    Http::fake([
        '*/api/send-message' => function (HttpRequest $r) {
            $this->sent[] = ['to' => $r['to'], 'text' => $r['text']];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
        'gateway.test/sessions' => function (HttpRequest $r) {
            $this->gateway[] = ['create' => $r->data()];

            return Http::response(['sessionId' => 'line-sess-'.count($this->gateway), 'token' => null], 201);
        },
        'gateway.test/sessions/*/qr' => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR'], 200),
        'gateway.test/sessions/*/status' => Http::response(['state' => 'qr'], 200),
        'gateway.test/sessions/*' => function (HttpRequest $r) {
            $this->gateway[] = ['delete' => $r->url()];

            return Http::response(['ok' => true], 200);
        },
    ]);

    Sanctum::actingAs($this->owner);
    $this->putJson('/api/crm/workspace/team', [
        'departments' => [
            ['code' => 'fr', 'name' => 'القسم الفرنسي', 'members' => [$this->french->id], 'group_jid' => '111-1@g.us', 'group_name' => 'Sales FR'],
            ['code' => 'en', 'name' => 'القسم الإنجليزي', 'members' => [$this->english->id], 'group_jid' => '222-2@g.us', 'group_name' => 'Sales EN'],
        ],
        'reminders' => ['enabled' => false, 'times' => [], 'group_jid' => '999-9@g.us', 'group_name' => 'Sales all'],
    ])->assertOk();
    $this->line = $this->postJson('/api/crm/inbox/lines', ['name' => 'خط منى', 'department' => 'fr', 'user_id' => $this->french->id])->assertCreated()->json('id');
    $this->postJson("/api/crm/inbox/lines/{$this->line}/connect")->assertOk()->assertJsonPath('qr', 'data:image/png;base64,QR');
    inboxHook($this->academy, 'connection.update', ['lineId' => $this->line, 'state' => 'CONNECTED', 'phoneJid' => '201000000099:4@s.whatsapp.net'], 'line-sess-1');
    // The database stamps the line with the real day; the test's clock is in May. What was already
    // unanswered when a number was linked is not a wait, so the line is as old as the test's day.
    $this->asAcademy($this->academy);
    DB::table('crm_inbox_lines')->where('id', $this->line)->update(['created_at' => '2026-05-15 07:00:00+00']);
    $this->clearTenantContext();

    $this->claude = new ReadingClaude;
    app()->instance(Claude::class, $this->claude);
});

afterEach(fn () => Carbon::setTestNow());

function inboxSwitch(string $academyId, bool $on): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    app(ModuleBilling::class)->setDisabledFeatures($academyId, 'MANAGEMENT', [], $on ? ['crm_inbox'] : []);
    test()->clearTenantContext();
}

/** One signed webhook from the gateway. */
function inboxHook(string $academyId, string $event, array $data, string $sessionId = 'line-sess-1'): void
{
    test()->clearTenantContext();
    $body = json_encode(['event' => $event, 'academyId' => $academyId, 'sessionId' => $sessionId, 'data' => $data]);
    test()->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
    ], $body)->assertOk();
}

/**
 * A private message of the line, at an hour of the test's day (Cairo time). `$from` is 'in' for
 * the customer and 'out' for the rep. The server's clock moves to that minute.
 */
function inboxSay(string $phone, string $from, string $at, string $text, array $extra = []): void
{
    static $n = 0;
    $sentAt = CarbonImmutable::parse('2026-05-15 '.$at, 'Africa/Cairo');
    if (! ($extra['late'] ?? false)) {
        Carbon::setTestNow($sentAt->utc()->toDateTimeString());
    }
    inboxHook(test()->academy, 'chat.message', [
        'lineId' => $extra['line'] ?? test()->line, 'msgId' => $extra['id'] ?? 'MSG-'.(++$n), 'fromMe' => $from === 'out',
        'phone' => ltrim($phone, '+'), 'lid' => $extra['lid'] ?? null, 'name' => $from === 'in' ? ($extra['name'] ?? 'أم يوسف') : null,
        'kind' => $extra['kind'] ?? 'text', 'text' => $text, 'sentAt' => $sentAt->utc()->toIso8601ZuluString(),
    ]);
}

function inboxRows(string $table, array $where = []): Collection
{
    test()->asAcademy(test()->academy);
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->orderBy('created_at')->get();
    test()->clearTenantContext();

    return $rows;
}

function inboxSweep(string $at, string $day = '2026-05-15'): array
{
    test()->clearTenantContext();
    $now = CarbonImmutable::parse($day.' '.$at, 'Africa/Cairo')->utc();
    Carbon::setTestNow($now->toDateTimeString());

    return app(InboxAlerts::class)->sweep($now)[test()->academy] ?? [];
}

function inboxSettings(array $values): void
{
    Sanctum::actingAs(test()->owner);
    test()->putJson('/api/crm/inbox/settings', $values + [
        'reply_minutes' => 15, 'escalate_minutes' => 60, 'from' => '10:00', 'to' => '22:00', 'alerts' => true,
        'auto_lead' => true, 'ai' => false, 'report' => false, 'report_time' => '22:00', 'keep_days' => 30,
    ])->assertOk();
}

// ── from a message to a lead ─────────────────────────────────────────────────

it('opens a lead for a number nobody knows, and follows the conversation: answered, then waiting again', function () {
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم، عايزة أعرف أسعار التحفيظ');

    $lead = inboxRows('crm_leads')->sole();
    expect($lead)->full_name->toBe('أم يوسف')->whatsapp_phone->toBe('+201055550001')->source->toBe('WHATSAPP')
        ->department->toBe('fr')->assignee_id->toBe($this->french->id)->status->toBe('NEW')->next_action->toBe('REPLY');
    $chat = inboxRows('crm_chats')->sole();
    expect($chat)->lead_id->toBe($lead->id)->messages->toBe(1);
    expect(CarbonImmutable::parse($chat->waiting_since)->utc()->format('H:i'))->toBe('08:00');

    // The same message delivered twice is one message.
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم، عايزة أعرف أسعار التحفيظ', ['id' => 'MSG-1']);
    expect(inboxRows('crm_chat_messages'))->toHaveCount(1);

    Sanctum::actingAs($this->owner);
    $home = $this->getJson('/api/crm/inbox')->assertOk()->json();
    expect($home['lines'][0])->toMatchArray(['name' => 'خط منى', 'status' => 'CONNECTED', 'phone' => '+201000000099', 'waiting' => 1, 'today' => 1]);
    expect($home['waiting'][0])->toMatchArray(['name' => 'أم يوسف', 'lead_id' => $lead->id, 'line_name' => 'خط منى']);

    // The rep answers from her phone: the wait ends, the contact is on the lead, the next look is tomorrow.
    inboxSay('+201055550001', 'out', '11:05', 'وعليكم السلام، الشهر ب 800 جنيه');
    expect(inboxRows('crm_chats')->sole()->waiting_since)->toBeNull();
    $lead = inboxRows('crm_leads')->sole();
    expect($lead)->status->toBe('CONTACTED')->next_action->toBe('CONTACT')->follow_up_at->toBe('2026-05-16');
    $contact = json_decode((string) inboxRows('crm_lead_activities', ['type' => 'FOLLOW_UP_SET'])->last()->meta, true);
    expect($contact)->toMatchArray(['event' => 'CONTACT', 'result' => 'CONTACTED', 'via' => 'whatsapp']);
    $this->getJson('/api/crm/inbox')->assertJsonPath('waiting', []);

    // She writes back: at the top of the queue again, with no second lead.
    inboxSay('+201055550001', 'in', '11:20', 'طيب والتجريبي بكام؟');
    expect(inboxRows('crm_leads')->sole())->next_action->toBe('REPLY')->follow_up_at->toBe('2026-05-15')->status->toBe('CONTACTED');
    expect(inboxRows('crm_chats')->sole()->waiting_since)->not->toBeNull();

    $shown = $this->getJson("/api/crm/leads/{$lead->id}/chats")->assertOk()->json('chats.0');
    expect($shown['line_name'])->toBe('خط منى');
    expect(array_column($shown['messages'], 'from_me'))->toBe([false, true, false]);
    expect($shown['messages'][1]['body'])->toBe('وعليكم السلام، الشهر ب 800 جنيه');
});

it('knows a parent, a teacher and an old lead by their number, and waits for a stranger to answer before opening a lead', function () {
    $this->createGuardian($this->academy, ['full_name' => 'Khaled Parent', 'whatsapp_phone' => '+201055550010']);
    $this->createTeacher($this->academy, ['full_name' => 'Mona Teacher', 'phone' => '+201055550011']);
    Sanctum::actingAs($this->owner);
    $old = $this->postJson('/api/crm/leads', ['full_name' => 'Old Lead', 'whatsapp_phone' => '+201055550012', 'source' => 'FACEBOOK', 'department' => 'en'])->assertCreated()->json('leadId');

    inboxSay('+201055550010', 'in', '11:00', 'ابني هيغيب بكرة', ['name' => 'Khaled']);
    inboxSay('+201055550011', 'in', '11:01', 'الحصة اتلغت', ['name' => 'Mona']);
    inboxSay('+201055550012', 'in', '11:02', 'لسه مهتم', ['name' => 'Old']);
    // The rep writes first to a number nobody knows: not a lead until they answer.
    inboxSay('+201055550013', 'out', '11:03', 'أهلا، حضرتك سألت عن الكورس؟');
    // Her own notes to herself are nobody's conversation.
    inboxSay('+201000000099', 'out', '11:04', 'note to self');

    $chats = inboxRows('crm_chats')->keyBy('contact_phone');
    expect($chats)->toHaveCount(4);
    expect($chats['+201055550010'])->known_as->toBe('GUARDIAN')->lead_id->toBeNull();
    expect($chats['+201055550011'])->known_as->toBe('TEACHER')->lead_id->toBeNull();
    expect($chats['+201055550012'])->lead_id->toBe($old);
    expect($chats['+201055550013'])->lead_id->toBeNull()->known_as->toBeNull();
    expect(inboxRows('crm_leads'))->toHaveCount(1);
    // The old lead keeps its own section; it is back as "answer now".
    expect(inboxRows('crm_leads')->sole())->department->toBe('en')->next_action->toBe('REPLY');

    inboxSay('+201055550013', 'in', '11:10', 'أيوه', ['name' => 'Stranger']);
    expect(inboxRows('crm_leads'))->toHaveCount(2);

    // With "open leads by themselves" off, a stranger is only a conversation.
    inboxSettings(['auto_lead' => false]);
    inboxSay('+201055550014', 'in', '11:12', 'السلام عليكم', ['name' => 'Another']);
    expect(inboxRows('crm_leads'))->toHaveCount(2);
});

it('works out the wait from the messages\' own times, and files a person seen under two ids as one', function () {
    inboxSay('+201055550001', 'in', '11:00', 'السعر كام؟');
    inboxSay('+201055550001', 'out', '11:02', '800');
    // Delivered late: sent before the answer, so nobody is waiting.
    inboxSay('+201055550001', 'in', '10:58', 'السلام عليكم', ['late' => true]);
    $chat = inboxRows('crm_chats')->sole();
    expect($chat->waiting_since)->toBeNull();
    expect($chat->messages)->toBe(3);
    expect(inboxRows('crm_leads')->sole()->next_action)->toBe('CONTACT');

    // WhatsApp first shows a person by an id with no number, then by both.
    inboxSay('', 'in', '11:30', 'مرحبا', ['lid' => '99887766', 'name' => 'Hidden']);
    expect(inboxRows('crm_chats'))->toHaveCount(2);
    expect(inboxRows('crm_leads'))->toHaveCount(1); // no number, no lead yet
    inboxSay('+201055550002', 'in', '11:31', 'عايز أسأل', ['lid' => '99887766', 'name' => 'Hidden']);
    $chats = inboxRows('crm_chats');
    expect($chats)->toHaveCount(2);
    expect($chats->firstWhere('contact_lid', '99887766'))->contact_phone->toBe('+201055550002')->messages->toBe(2)->lead_id->not->toBeNull();
});

// ── telling the group ────────────────────────────────────────────────────────

it('tells the section\'s group once when a customer has waited too long, once more, and then stops', function () {
    inboxSettings([]);
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم');

    expect(inboxSweep('11:14'))->toBe([]);
    expect(inboxSweep('11:15'))->toMatchArray(['alerts' => 1]);
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['to'])->toBe('111-1@g.us');
    expect($this->sent[0]['text'])->toContain('عملاء كتبوا ومستنيين رد (1)', 'أم يوسف', '15 دقيقة', 'خط منى', '/crm');
    expect($this->sent[0]['text'])->not->toContain('201055550001')->toContain('«السلام عليكم»');
    expect(inboxSweep('11:16'))->toBe([]);
    expect(inboxSweep('11:59'))->toBe([]);

    expect(inboxSweep('12:00'))->toMatchArray(['alerts' => 1]);
    expect($this->sent[1]['text'])->toContain('لسه محدش رد عليهم (1)', 'ساعة');
    expect(inboxSweep('13:30'))->toBe([]);
    expect($this->sent)->toHaveCount(2);
    expect(inboxRows('crm_reminder_log')->pluck('status')->all())->toBe(['SENT', 'SENT']);

    // Answered; the next wait starts its own count.
    inboxSay('+201055550001', 'out', '13:40', 'وعليكم السلام');
    inboxSay('+201055550001', 'in', '13:45', 'عايزة تجريبي');
    expect(inboxSweep('13:50'))->toBe([]);
    expect(inboxSweep('14:00'))->toMatchArray(['alerts' => 1]);
    expect($this->sent)->toHaveCount(3);
});

it('quotes the last thing the customer wrote under their name, short, and says what it was when it was not words', function () {
    inboxSettings([]);
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم');
    inboxSay('+201055550001', 'in', '11:01', "ممكن أعرف\nالمواعيد؟ ".str_repeat('كلام ', 60));
    inboxSay('+201055550002', 'in', '11:01', '', ['kind' => 'audio', 'name' => 'أبو علي']);
    expect(inboxSweep('11:20'))->toMatchArray(['alerts' => 1]);
    expect($this->sent[0]['text'])->toContain('«ممكن أعرف المواعيد؟ كلام', '…»', '«رسالة صوتية»')->not->toContain('السلام عليكم');
    expect(max(array_map(mb_strlen(...), explode("\n", $this->sent[0]['text']))))->toBeLessThan(160);
});

it('counts a wait on working hours only, and leaves parents in but colleagues out', function () {
    inboxSettings([]);
    $this->createTeacher($this->academy, ['full_name' => 'Mona Teacher', 'phone' => '+201055550011']);
    $this->createGuardian($this->academy, ['full_name' => 'Khaled Parent', 'whatsapp_phone' => '+201055550010']);

    // 23:30: the desk is closed.
    inboxSay('+201055550001', 'in', '23:30', 'السلام عليكم');
    expect(inboxSweep('23:50'))->toBe([]);
    // Next morning: the wait counts from 10:00.
    expect(inboxSweep('10:10', '2026-05-16'))->toBe([]);
    expect(inboxSweep('10:15', '2026-05-16'))->toMatchArray(['alerts' => 1]);
    expect($this->sent)->toHaveCount(1);

    Carbon::setTestNow('2026-05-15 08:00:00');
    inboxSay('+201055550011', 'in', '11:00', 'الحصة اتلغت', ['name' => 'Mona']);
    inboxSay('+201055550010', 'in', '11:00', 'ابني هيغيب', ['name' => 'Khaled']);
    $this->sent = [];
    inboxSweep('12:00', '2026-05-16');
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['text'])->toContain('Khaled')->not->toContain('Mona');
});

it('tells the group at any hour when the desks never close, and the sales page\'s own save keeps that', function () {
    $this->enterAcademyAsSuperAdmin($this->academy);
    Inbox::saveSettings($this->academy, ['all_day' => true]);
    $this->clearTenantContext();
    inboxSettings([]); // says nothing of it

    inboxSay('+201055550001', 'in', '23:30', 'السلام عليكم');
    expect(inboxSweep('23:40'))->toBe([]);
    expect(inboxSweep('23:45'))->toMatchArray(['alerts' => 1]);
    // An hour's wait, on the other side of midnight.
    expect(inboxSweep('00:31', '2026-05-16'))->toMatchArray(['alerts' => 1]);
    expect(inboxSweep('03:00', '2026-05-16'))->toBe([]);
    expect($this->sent)->toHaveCount(2);
});

it('sends the day in a few lines at the desk\'s hour, once to each group', function () {
    inboxSettings(['report' => true, 'report_time' => '21:00', 'alerts' => false]);
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم');
    inboxSay('+201055550001', 'out', '11:05', 'وعليكم السلام');
    inboxSay('+201055550002', 'in', '18:00', 'عايز أسأل', ['name' => 'أبو علي']);

    expect(inboxSweep('20:59'))->toBe([]);
    expect(inboxSweep('21:00'))->toMatchArray(['report' => 2]);
    expect(inboxSweep('21:01'))->toBe([]);

    $byGroup = collect($this->sent)->keyBy('to');
    expect($byGroup->keys()->all())->toEqualCanonicalizing(['111-1@g.us', '999-9@g.us']);
    expect($byGroup['111-1@g.us']['text'])->toContain('تقرير واتساب المبيعات · القسم الفرنسي', 'محادثات النهارده: 2', 'ليدز جديدة من الواتساب: 2', 'لسه مستنيين رد (1)', 'أبو علي');
    expect($byGroup['111-1@g.us']['text'])->not->toContain('أم يوسف');
});

// ── Claude's reading ─────────────────────────────────────────────────────────

it('has Claude read a quiet conversation: the reading goes on the card, a closing word ends the wait, a named day sets the follow-up', function () {
    inboxSettings(['ai' => true]);
    inboxSay('+201055550001', 'in', '11:00', 'كام سعر الشهر؟');
    inboxSay('+201055550001', 'out', '11:02', 'الشهر ب 800 جنيه');
    inboxSay('+201055550001', 'in', '11:03', 'تمام شكرا، هرد عليكم يوم السبت');
    $this->claude->readings[] = [
        'summary' => 'بتسأل عن سعر الشهر واتقالها 800. هترد السبت.', 'stage' => 'WILL_REPLY', 'awaiting_reply' => false,
        'next_step' => 'تتابع معاها السبت', 'next_date' => '2026-05-16',
    ];

    // Still being written in: not read yet.
    expect(inboxSweep('11:10'))->toBe([]);
    expect(inboxSweep('11:13'))->toMatchArray(['read' => 1, 'alerts' => 0]);

    $call = $this->claude->calls[0];
    expect($call)->model->toBe('claude-haiku-5-5')->effort->toBe('low');
    expect($call['prompt'])->toContain('CUSTOMER: كام سعر الشهر؟', 'ACADEMY: الشهر ب 800 جنيه', '[2026-05-15 11:03]', 'Friday 2026-05-15');
    // The model gets the words, never who said them.
    expect($call['prompt'].$call['system'])->not->toContain('201055550001')->not->toContain('أم يوسف');

    $chat = inboxRows('crm_chats')->sole();
    expect($chat)->stage->toBe('WILL_REPLY')->next_on->toBe('2026-05-16')->awaiting_reply->toBeFalse()->waiting_since->toBeNull();
    $lead = inboxRows('crm_leads')->sole();
    expect($lead)->next_action->toBe('CONTACT')->follow_up_at->toBe('2026-05-16')->follow_up_time->toStartWith('10:00');
    $activities = inboxRows('crm_lead_activities');
    expect($activities->firstWhere('type', 'NOTE')->body)->toContain('قراءة واتساب', 'هترد السبت');
    expect(json_decode((string) $activities->where('type', 'FOLLOW_UP_SET')->last()->meta, true))->toMatchArray(['event' => 'CONTACT', 'result' => 'LATER']);
    expect(inboxRows('ai_usage')->sole())->feature->toBe('crm_inbox')->model->toBe('claude-haiku-5-5');

    // Nobody is waiting and nothing new was said: no alert, no second reading.
    expect(inboxSweep('11:30'))->toBe([]);
    expect($this->sent)->toBe([]);
    expect($this->claude->calls)->toHaveCount(1);

    Sanctum::actingAs($this->french);
    $this->getJson("/api/crm/leads/{$lead->id}/chats")->assertOk()
        ->assertJsonPath('chats.0.summary', 'بتسأل عن سعر الشهر واتقالها 800. هترد السبت.')
        ->assertJsonPath('chats.0.reading_current', true);
});

it('never lets a reading overwrite a day the rep chose, hold an alert back when it fails, or run past the month\'s allowance', function () {
    inboxSettings(['ai' => true]);
    inboxSay('+201055550001', 'in', '11:00', 'كام السعر؟');
    inboxSay('+201055550001', 'out', '11:02', '800');
    $lead = inboxRows('crm_leads')->sole();
    // The rep sets her own follow-up by hand.
    Sanctum::actingAs($this->french);
    $this->postJson("/api/crm/leads/{$lead->id}/follow-up", ['version' => $lead->work_version, 'result' => 'LATER', 'next_action' => 'CONTACT', 'due' => '2026-05-20T12:00'])->assertOk();
    inboxSay('+201055550001', 'in', '11:03', 'هكلمكم بكرة');
    // A customer's word puts the lead back as "answer now"; the rep answers and picks her day again.
    inboxSay('+201055550001', 'out', '11:04', 'تمام');
    $lead = inboxRows('crm_leads')->sole();
    $this->postJson("/api/crm/leads/{$lead->id}/follow-up", ['version' => $lead->work_version, 'result' => 'LATER', 'next_action' => 'CONTACT', 'due' => '2026-05-20T12:00'])->assertOk();

    $this->claude->readings[] = ['summary' => 'هتكلمهم بكرة.', 'stage' => 'WILL_REPLY', 'awaiting_reply' => false, 'next_step' => 'تتابع بكرة', 'next_date' => '2026-05-16'];
    expect(inboxSweep('11:20'))->toMatchArray(['read' => 1]);
    expect(inboxRows('crm_chats')->sole()->next_on)->toBe('2026-05-16');
    expect(inboxRows('crm_leads')->sole()->follow_up_at)->toBe('2026-05-20');

    // Claude cannot be reached: the customer who waits is still announced.
    inboxSay('+201055550002', 'in', '12:00', 'السلام عليكم', ['name' => 'أبو علي']);
    $this->claude->readings[] = new AiUnavailable('overloaded');
    expect(inboxSweep('12:15'))->toMatchArray(['read' => 0, 'alerts' => 1]);
    expect($this->sent[0]['text'])->toContain('أبو علي');

    // The month's allowance is spent: nothing is sent to the model at all.
    $this->asAcademy($this->academy);
    DB::table('ai_usage')->insert(['academy_id' => $this->academy, 'feature' => 'assistant', 'model' => 'claude-haiku-5-5', 'cost_micros' => 3_000_000]);
    $this->clearTenantContext();
    $calls = count($this->claude->calls);
    inboxSweep('12:30');
    expect($this->claude->calls)->toHaveCount($calls);
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/crm/inbox')->assertOk()->assertJsonPath('ai_paused', true);
});

it('asks once more when what came back is no reading, and lets it be after that', function () {
    inboxSettings(['ai' => true, 'alerts' => false]);
    inboxSay('+201055550001', 'in', '11:00', 'كام السعر؟');
    $good = ['summary' => 'بتسأل عن السعر.', 'stage' => 'INQUIRY', 'awaiting_reply' => true, 'next_step' => 'يرد عليها', 'next_date' => '', 'check' => 'NONE', 'check_note' => ''];
    $this->claude->readings = [['summary' => ''], $good];
    expect(inboxSweep('11:10'))->toMatchArray(['read' => 1]);
    expect(array_column($this->claude->calls, 'effort'))->toBe(['low', 'medium']);
    expect(inboxRows('crm_chats')->sole()->summary)->toBe('بتسأل عن السعر.');

    inboxSay('+201055550001', 'in', '11:20', 'حد موجود؟');
    $this->claude->readings = [['summary' => ''], ['stage' => 'x']];
    inboxSweep('11:30');
    inboxSweep('11:40');
    expect($this->claude->calls)->toHaveCount(4);
});

it('flags an answer in the wrong language, a question left hanging and a trial nobody booked, each once a day', function () {
    inboxSettings(['ai' => true, 'alerts' => false]);
    $reading = fn (array $over): array => $over + ['summary' => 'x', 'stage' => 'INQUIRY', 'awaiting_reply' => false, 'next_step' => '', 'next_date' => '', 'check' => 'NONE', 'check_note' => ''];
    $flags = fn (): array => json_decode(inboxRows('crm_chats')->sole()->flags, true);

    // Nobody has answered at all: that is the waiting alert's business.
    inboxSay('+201055550001', 'in', '11:00', 'سلام، قیمت چند است؟');
    $this->claude->readings[] = $reading(['awaiting_reply' => true, 'check' => 'UNANSWERED', 'check_note' => 'محدش رد']);
    inboxSweep('11:10');
    expect($flags())->toBe([]);

    inboxSay('+201055550001', 'out', '11:12', 'أهلا بحضرتك في الأكاديمية');
    $this->claude->readings[] = $reading(['awaiting_reply' => true, 'check' => 'LANGUAGE', 'check_note' => 'بيكتب بالفارسي واتردله بالعربي']);
    inboxSweep('11:22');
    expect($flags()['LANGUAGE'])->toMatchArray(['note' => 'بيكتب بالفارسي واتردله بالعربي', 'done' => false]);
    expect(inboxRows('crm_chats')->sole()->flag_at)->not->toBeNull();

    // Put right before anybody looked: nothing is left to look at.
    inboxSay('+201055550001', 'out', '11:25', 'سلام، قیمت ۲۰ دلار است');
    $this->claude->readings[] = $reading([]);
    inboxSweep('11:35');
    expect($flags())->toBe([]);
    expect(inboxRows('crm_chats')->sole()->flag_at)->toBeNull();

    // A trial agreed and not in the system. It is the records that say so, whatever the reading checked.
    inboxSay('+201055550001', 'in', '11:40', 'فردا ساعت ۵ خوب است');
    inboxSay('+201055550001', 'out', '11:41', 'باشه');
    $this->claude->readings[] = $reading(['stage' => 'TRIAL_AGREED']);
    inboxSweep('11:51');
    expect(array_keys($flags()))->toBe(['NO_BOOKING']);

    // Looked at already: the same thing is not raised again today, and is tomorrow.
    $seen = json_encode(['NO_BOOKING' => ['done' => true] + $flags()['NO_BOOKING']]);
    $this->asAcademy($this->academy);
    DB::table('crm_chats')->where('academy_id', $this->academy)->update(['flags' => $seen, 'flag_at' => null]);
    $this->clearTenantContext();
    inboxSay('+201055550001', 'out', '12:00', 'منتظرينك');
    $this->claude->readings[] = $reading(['stage' => 'TRIAL_AGREED']);
    inboxSweep('12:10');
    expect(inboxRows('crm_chats')->sole()->flag_at)->toBeNull();
    inboxSay('+201055550001', 'out', '12:20', 'منتظرينك');
    $this->claude->readings[] = $reading(['stage' => 'TRIAL_AGREED']);
    inboxSweep('12:30', '2026-05-16');
    expect(inboxRows('crm_chats')->sole()->flag_at)->not->toBeNull();
});

it('passes what an existing family says about their lessons to the supervision\'s assistant, and nothing of a new customer\'s', function () {
    inboxSettings(['ai' => true, 'alerts' => false]);
    $reading = fn (array $over): array => $over + ['summary' => 'x', 'stage' => 'NOT_A_LEAD', 'awaiting_reply' => true, 'next_step' => '', 'next_date' => '', 'check' => 'NONE', 'check_note' => '', 'lessons_note' => 'بتقول المدرس مجاش النهارده وكانت دافعة 500 جنيه، كلموها على 01055550001'];
    // No supervision assistant: the reading is as it always was.
    inboxSay('+201055550001', 'in', '11:00', 'المدرس مجاش النهارده');
    $this->claude->readings[] = $reading([]);
    inboxSweep('11:10');
    expect(inboxRows('crm_agent_actions'))->toHaveCount(0);

    $this->createModuleSubscription($this->academy, 'WHATSAPP');
    $this->enterAcademyAsSuperAdmin($this->academy);
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'WHATSAPP', [], ['whatsapp.desks']);
    DB::table('whatsapp_desks')->upsert([['academy_id' => $this->academy, 'desk' => 'SUPERVISION', 'options' => json_encode(['agent' => ['enabled' => true, 'mode' => 'DRY']])]], ['academy_id', 'desk'], ['options']);
    $this->clearTenantContext();
    inboxSay('+201055550001', 'in', '11:20', 'ومحدش رد عليا');
    $this->claude->readings[] = $reading([]);
    // A new customer is the sales desk's, whatever the note says.
    inboxSay('+201055550002', 'in', '11:21', 'كام السعر؟');
    $this->claude->readings[] = $reading(['stage' => 'INQUIRY']);
    inboxSweep('11:32');
    $passed = inboxRows('crm_agent_actions')->sole();
    expect($passed)->kind->toBe('HANDOVER')->desk->toBe('SALES')->status->toBeIn(['PENDING', 'DONE'])->run_id->toBeNull();
    expect($passed->text)->toContain('المدرس مجاش النهارده')->not->toContain('500')->not->toContain('01055550001');
    expect(json_decode($passed->payload, true))->toMatchArray(['to' => 'SUPERVISION']);
});

it('opens a lead for a customer whose number WhatsApp hides once the conversation reads as a sale, and adds the number when it shows', function () {
    inboxSettings(['ai' => true, 'alerts' => false]);
    $reading = ['summary' => 'بيسأل عن السعر.', 'stage' => 'INQUIRY', 'awaiting_reply' => true, 'next_step' => 'يرد عليه', 'next_date' => '', 'check' => 'NONE', 'check_note' => ''];
    inboxSay('', 'in', '11:00', 'مساء الخير، الفاتورة اتدفعت', ['lid' => '11223344', 'name' => 'Supplier']);
    $this->claude->readings[] = ['stage' => 'NOT_A_LEAD'] + $reading;
    inboxSweep('11:10');
    expect(inboxRows('crm_leads'))->toHaveCount(0);

    inboxSay('', 'in', '11:20', 'السعر كام؟', ['lid' => '99887766', 'name' => 'Hidden']);
    $this->claude->readings[] = $reading;
    inboxSweep('11:30');
    $lead = inboxRows('crm_leads')->sole();
    expect($lead)->full_name->toBe('Hidden')->whatsapp_phone->toBeNull()->department->toBe('fr')->source->toBe('WHATSAPP');
    expect(inboxRows('crm_chats')->firstWhere('contact_lid', '99887766')->lead_id)->toBe($lead->id);

    // The number shows with a later message: the same lead gets it, no second one is opened.
    inboxSay('+201055550002', 'in', '11:40', 'حد موجود؟', ['lid' => '99887766', 'name' => 'Hidden']);
    expect(inboxRows('crm_leads')->sole())->id->toBe($lead->id)->whatsapp_phone->toBe('+201055550002');
});

// ── the lines themselves ─────────────────────────────────────────────────────

it('lets only a manager link a number, as a second session the gateway only reads', function () {
    // beforeEach linked the line: the gateway was asked for a session tied to it.
    expect($this->gateway[0]['create'])->toBe(['academyId' => $this->academy, 'lineId' => $this->line]);
    // The academy's own number is untouched by a line's events.
    expect(inboxRows('academy_automation_settings')->sole()->wasender_session_status)->toBe('connected');

    Sanctum::actingAs($this->french);
    $this->postJson('/api/crm/inbox/lines', ['name' => 'Mine'])->assertForbidden();
    $this->postJson("/api/crm/inbox/lines/{$this->line}/connect")->assertForbidden();
    $this->deleteJson("/api/crm/inbox/lines/{$this->line}")->assertForbidden();
    $this->putJson('/api/crm/inbox/settings', [])->assertForbidden();

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/crm/inbox/lines', ['name' => 'Bad', 'department' => 'nope'])->assertUnprocessable();
    $this->patchJson("/api/crm/inbox/lines/{$this->line}", ['name' => 'خط الفرنسي', 'department' => 'fr', 'user_id' => null])->assertOk();
    $this->getJson('/api/crm/inbox')->assertOk()->assertJsonPath('lines.0.name', 'خط الفرنسي')->assertJsonPath('manager', true);
});

it('tells the group when a linked number drops, and listens only to the line\'s current session', function () {
    // A replaced session's late goodbye says nothing about the line.
    inboxHook($this->academy, 'connection.update', ['lineId' => $this->line, 'state' => 'LOGGED_OUT'], 'old-session');
    expect(inboxRows('crm_inbox_lines')->sole()->status)->toBe('CONNECTED');
    expect($this->sent)->toBe([]);

    inboxHook($this->academy, 'connection.update', ['lineId' => $this->line, 'state' => 'DISCONNECTED', 'downMinutes' => 12]);
    expect(inboxRows('crm_inbox_lines')->sole()->status)->toBe('DISCONNECTED');
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['to'])->toBe('111-1@g.us');
    expect($this->sent[0]['text'])->toContain('خط منى', 'اتفصل');
    expect(inboxRows('academy_automation_settings')->sole()->wasender_session_status)->toBe('connected');
});

it('forgets a line\'s messages when it is removed, and keeps the leads', function () {
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم');
    Sanctum::actingAs($this->owner);
    $this->deleteJson("/api/crm/inbox/lines/{$this->line}")->assertOk();

    expect(collect($this->gateway)->pluck('delete')->filter()->first())->toContain('/sessions/line-sess-1');
    expect(inboxRows('crm_chat_messages'))->toHaveCount(0);
    expect(inboxRows('crm_leads'))->toHaveCount(1);
    $this->getJson('/api/crm/inbox')->assertOk()->assertJsonPath('lines', [])->assertJsonPath('waiting', []);
    // A message that still arrives for the removed line is dropped.
    inboxSay('+201055550002', 'in', '11:10', 'مرحبا');
    expect(inboxRows('crm_leads'))->toHaveCount(1);
});

it('shows a rep the lines of her own sections only, and lets her say no answer is needed', function () {
    inboxSay('+201055550001', 'in', '11:00', 'شكرا');
    $chat = inboxRows('crm_chats')->sole();

    Sanctum::actingAs($this->english);
    $this->getJson('/api/crm/inbox')->assertOk()->assertJsonPath('lines', [])->assertJsonPath('waiting', [])->assertJsonPath('manager', false);
    $this->getJson("/api/crm/inbox/chats/{$chat->id}")->assertNotFound();
    $this->postJson("/api/crm/inbox/chats/{$chat->id}/settle")->assertNotFound();
    $this->getJson("/api/crm/leads/{$chat->lead_id}/chats")->assertNotFound();

    Sanctum::actingAs($this->french);
    $this->getJson('/api/crm/inbox')->assertOk()->assertJsonCount(1, 'waiting');
    $this->postJson("/api/crm/inbox/chats/{$chat->id}/settle")->assertOk();
    $this->getJson('/api/crm/inbox')->assertOk()->assertJsonPath('waiting', []);
    expect(inboxRows('crm_leads')->sole())->next_action->toBe('CONTACT')->follow_up_at->toBe('2026-05-16');
    // What she writes next is a new wait, counted from that message.
    inboxSay('+201055550001', 'in', '11:30', 'عندي سؤال');
    expect(CarbonImmutable::parse(inboxRows('crm_chats')->sole()->waiting_since)->utc()->format('H:i'))->toBe('08:30');
});

it('is closed, and deaf, for an academy that was not switched on', function () {
    inboxSwitch($this->academy, false);
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/crm/inbox')->assertStatus(402);
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم');
    expect(inboxRows('crm_chats'))->toHaveCount(0);
    expect(inboxRows('crm_leads'))->toHaveCount(0);
    expect(inboxSweep('12:00'))->toBe([]);
});

// ── the customers the desk forgot ────────────────────────────────────────────

/** One pass of the automatic follow-up at an hour of a day (Cairo time); returns what it wrote, the oldest first. */
function autoSweep(string $day, string $at): Collection
{
    $now = CarbonImmutable::parse($day.' '.$at, 'Africa/Cairo')->utc();
    Carbon::setTestNow($now->toDateTimeString());
    test()->asAcademy(test()->academy);
    AutoFollowUps::sweep(test()->academy, $now);
    $rows = DB::table('crm_auto_followups')->where('academy_id', test()->academy)->orderBy('created_at')->orderBy('id')->get();
    test()->clearTenantContext();

    return $rows;
}

function autoOn(array $more = []): void
{
    test()->asAcademy(test()->academy);
    AutoFollowUps::save(test()->academy, ['enabled' => true] + $more);
    test()->clearTenantContext();
}

it('lists a customer nobody answered for a day, in the language they wrote in, and sends nothing', function () {
    autoOn(['names' => ['ar' => 'أكاديمية النور']]);
    inboxSay('+201055550001', 'in', '11:00', 'السلام عليكم، عايزة أعرف أسعار التحفيظ');
    inboxSay('+33612345678', 'in', '11:01', 'Bonjour, je voudrais des cours pour ma fille de 8 ans', ['name' => 'Nadia']);
    inboxSay('+447911123456', 'in', '11:02', 'Hello, how much are the classes for my son?', ['name' => 'Sarah']);
    $sentBefore = count($this->sent);

    // Not yet a day.
    expect(autoSweep('2026-05-15', '18:00'))->toHaveCount(0);

    $rows = autoSweep('2026-05-16', '13:00');
    expect($rows)->toHaveCount(3);
    expect($rows->pluck('kind')->unique()->all())->toBe(['UNANSWERED']);
    expect($rows->pluck('status')->unique()->all())->toBe(['DRY']);
    expect($rows->pluck('lang')->sort()->values()->all())->toBe(['ar', 'en', 'fr']);
    expect($rows->firstWhere('lang', 'ar')->body)->toContain('أكاديمية النور')->toContain('السلام عليكم');
    expect($rows->firstWhere('lang', 'fr')->body)->toContain('Assalamou alaykoum');
    expect($rows->firstWhere('lang', 'en')->body)->toContain('Sorry for the late reply');
    expect(count($this->sent))->toBe($sentBefore);

    // The same day again: nobody is listed twice.
    expect(autoSweep('2026-05-16', '15:00'))->toHaveCount(3);
});

it('follows a customer who went silent twice at most, three days apart, and then leaves them', function () {
    autoOn();
    inboxSay('+201055550002', 'in', '11:00', 'عايز أعرف تفاصيل الحفظ');
    inboxSay('+201055550002', 'out', '11:05', 'أهلا بيك، الحصة التجريبية مجانية');
    $this->asAcademy($this->academy);
    DB::table('crm_leads')->where('academy_id', $this->academy)->update(['follow_up_at' => null, 'follow_up_time' => null]);
    $this->clearTenantContext();

    expect(autoSweep('2026-05-16', '13:00'))->toHaveCount(0);

    $rows = autoSweep('2026-05-17', '13:00');
    expect($rows)->toHaveCount(1);
    expect($rows[0])->kind->toBe('SILENT')->step->toBe(1)->lang->toBe('ar');
    expect($rows[0]->body)->toContain('للحصة التجريبية المجانية');

    expect(autoSweep('2026-05-19', '13:00'))->toHaveCount(1);

    $rows = autoSweep('2026-05-21', '13:00');
    expect($rows)->toHaveCount(2);
    expect($rows[1])->kind->toBe('SILENT')->step->toBe(2);
    expect($rows[1]->body)->toContain('آخر متابعة');

    expect(autoSweep('2026-05-26', '13:00'))->toHaveCount(2);
});

it('leaves alone whoever is not its to write to', function () {
    autoOn();
    // Not interested; lost; a colleague's number; a customer asleep; one with a day somebody set.
    inboxSay('+201055550003', 'in', '11:00', 'مش مهتم شكرا', ['name' => 'Refused']);
    inboxSay('+201055550004', 'in', '11:01', 'عايز أشترك', ['name' => 'Lost']);
    inboxSay('+201055550005', 'in', '11:02', 'عايز أشترك', ['name' => 'Colleague']);
    inboxSay('+12125550006', 'in', '11:03', 'I want to join', ['name' => 'Asleep']);
    inboxSay('+201055550007', 'in', '11:04', 'عايز أعرف الأسعار', ['name' => 'Planned']);
    inboxSay('+201055550007', 'out', '11:06', 'هبعتلك التفاصيل');
    $this->asAcademy($this->academy);
    DB::table('crm_chats')->where('academy_id', $this->academy)->where('contact_phone', '+201055550003')->update(['stage' => 'NOT_INTERESTED']);
    DB::table('crm_leads')->where('academy_id', $this->academy)->where('whatsapp_phone', '+201055550004')->update(['status' => 'LOST', 'lost_reason' => 'PRICE']);
    DB::table('users')->where('id', $this->english->id)->update(['phone' => '+201055550005']);
    DB::table('crm_leads')->where('academy_id', $this->academy)->where('whatsapp_phone', '+201055550007')->update(['follow_up_at' => '2026-05-30']);
    $this->clearTenantContext();

    // 13:00 in Cairo is 06:00 in New York: not the customer's daytime.
    expect(autoSweep('2026-05-18', '13:00'))->toHaveCount(0);

    // Switched off, nothing is even listed.
    $this->asAcademy($this->academy);
    AutoFollowUps::save($this->academy, ['enabled' => false]);
    $this->clearTenantContext();
    expect(autoSweep('2026-05-18', '19:00'))->toHaveCount(0);

    autoOn();
    $rows = autoSweep('2026-05-18', '19:00');
    expect($rows)->toHaveCount(1);
    expect($rows[0])->kind->toBe('UNANSWERED')->lang->toBe('en');
});

it('writes to a lead that came from a form and never wrote, from its section\'s number, a few a day', function () {
    autoOn(['cap' => 2]);
    $this->asAcademy($this->academy);
    $lead = fn (string $name, string $phone, string $section, ?string $lang, string $status = 'NEW'): array => [
        'id' => (string) Str::uuid7(), 'academy_id' => $this->academy, 'full_name' => $name, 'whatsapp_phone' => $phone, 'source' => 'WEBSITE',
        'status' => $status, 'department' => $section, 'intake' => json_encode(array_filter(['lang' => $lang, 'country' => 'FR'])),
        'created_at' => '2026-05-15 06:00:00+00', 'updated_at' => '2026-05-15 06:00:00+00',
    ];
    DB::table('crm_leads')->insert([
        $lead('Form One', '+33611110001', 'fr', 'fr'),
        $lead('Form Two', '+33611110002', 'fr', 'ar'),
        $lead('Form Three', '+33611110003', 'fr', null),
        // A section with no linked number: nobody to write from.
        $lead('Form English', '+33611110004', 'en', 'en'),
    ]);
    $this->clearTenantContext();

    $rows = autoSweep('2026-05-15', '13:00');
    expect($rows)->toHaveCount(2);
    expect($rows->pluck('kind')->unique()->all())->toBe(['FORM']);
    expect($rows->pluck('line_id')->unique()->all())->toBe([$this->line]);
    expect($rows->pluck('chat_id')->filter()->all())->toBe([]);

    // The day's two are used up; the third waits for tomorrow, and the English one for a number.
    expect(autoSweep('2026-05-15', '16:00'))->toHaveCount(2);
    $rows = autoSweep('2026-05-16', '13:00');
    expect($rows)->toHaveCount(3);
    expect($rows->pluck('lang')->sort()->values()->all())->toBe(['ar', 'fr', 'fr']);
    expect(inboxRows('crm_auto_followups')->pluck('lead_id')->unique())->toHaveCount(3);
});

it('shows the owner the list and lets him switch the trial run on and off', function () {
    $this->createModuleSubscription($this->academy, 'WHATSAPP', ['currency' => 'EGP']);
    test()->enterAcademyAsSuperAdmin($this->academy);
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'WHATSAPP', [], ['whatsapp.desks']);
    test()->clearTenantContext();
    Sanctum::actingAs($this->owner);

    $this->getJson('/api/whatsapp-desks/auto-followups')->assertOk()->assertJsonPath('enabled', false)->assertJsonPath('mode', 'DRY')->assertJsonPath('rows', []);
    $this->putJson('/api/whatsapp-desks/auto-followups', ['enabled' => true, 'cap' => 7])->assertOk()->assertJsonPath('enabled', true)->assertJsonPath('cap', 7);

    inboxSay('+201055550009', 'in', '11:00', 'السلام عليكم، عايزة أسجل بنتي', ['name' => 'أم سلمى']);
    autoSweep('2026-05-16', '13:00');

    Sanctum::actingAs($this->owner);
    $page = $this->getJson('/api/whatsapp-desks/auto-followups')->assertOk()->json();
    expect($page['rows'])->toHaveCount(1);
    expect($page['rows'][0])->toMatchArray(['who' => 'أم سلمى', 'kind' => 'UNANSWERED', 'lang' => 'ar', 'status' => 'DRY', 'step' => 1]);
    expect($page['week'])->toMatchArray(['total' => 1, 'by_kind' => ['UNANSWERED' => 1], 'by_lang' => ['ar' => 1]]);

    Sanctum::actingAs($this->french);
    $this->getJson('/api/whatsapp-desks/auto-followups')->assertForbidden();
});
