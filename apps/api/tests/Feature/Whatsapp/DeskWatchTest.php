<?php

declare(strict_types=1);

use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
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
 * عين المدير (part of `whatsapp.desks`): the groups a read-only number is in are kept like its
 * private chats, and Claude reviews a desk's conversations and notes for the owner what he would
 * want to know. Claude here is a script of tool calls; what is under test is everything around
 * its judgement: what is stored, when a look happens, what it is shown, what a note becomes, who
 * is told, and the exact numbers that involve no judgement at all.
 * The clock starts at 15:00 in Cairo (13:00 UTC); the desk works 10:00–22:00.
 */
final class WatchingClaude implements Claude
{
    /** @var list<list<array{0: string, 1: array<string, mixed>}>|Throwable> one entry per call */
    public array $turns = [];

    /** @var list<array{model: string, brief: string, results: list<array{content: string, isError: bool}>, tools: list<string>}> */
    public array $calls = [];

    /** @var array<string, string> a conversation's name → the handle Claude was shown for it; a script says "@Um Yusuf" */
    public array $handles = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort, bool $longRun = false, bool $hourly = false): ClaudeReply
    {
        $last = end($messages)['content'];
        $brief = (string) $messages[0]['content'];
        $this->calls[] = [
            'model' => $model, 'brief' => $brief,
            'results' => is_array($last) ? array_map(fn (array $r): array => ['content' => (string) $r['content'], 'isError' => (bool) $r['isError']], $last) : [],
            'tools' => array_column($tools, 'name'),
        ];
        preg_match_all('/^\[(C\d+)\] (?:PRIVATE chat with |GROUP ")([^"·(]+?)(?:"| \(| ·)/mu', $brief, $m);
        $this->handles = array_combine(array_map('trim', $m[2]), $m[1]);
        $next = array_shift($this->turns) ?? [['finish', []]];
        if ($next instanceof Throwable) {
            throw $next;
        }
        $calls = [];
        foreach ($next as $i => [$name, $input]) {
            if (isset($input['conversation']) && str_starts_with((string) $input['conversation'], '@')) {
                $input['conversation'] = $this->handles[substr((string) $input['conversation'], 1)] ?? $input['conversation'];
            }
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
    watchFeature(true);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-watch@test.local', 'full_name' => 'Ahmed']);
    $this->hana = $this->makeUser($this->academy, 'SUPERVISOR', ['email' => 'hana-watch@test.local', 'full_name' => 'Hana']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ms Noor', 'phone' => '+201000000077']);
    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'Um Yusuf', 'whatsapp_phone' => '+201001112223']);
    $this->yusuf = $this->createStudent($this->academy, $this->parent, ['full_name' => 'Yusuf']);
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('users')->where('id', $this->hana->id)->update(['phone' => '+201222222222']);
    // Nothing else speaks here: no sales reading, no waiting alerts, no day report.
    DB::table('crm_settings')->upsert([['academy_id' => $this->academy, 'delays' => '{}', 'inbox' => json_encode(['ai' => false, 'alerts' => false, 'report' => false])]], ['academy_id'], ['inbox']);
    $this->clearTenantContext();

    $this->sent = [];    // every message handed to the gateway: token, to, text
    $this->created = []; // sessions the gateway was asked to make
    $token = fn (HttpRequest $r): string => str_replace('Bearer ', '', (string) ($r->header('Authorization')[0] ?? ''));
    Http::fake([
        'gateway.test/sessions' => function (HttpRequest $r) {
            $this->created = [...$this->created, $r->data()];

            return Http::response(['sessionId' => 'watch-sess-'.count($this->created), 'token' => null], 201);
        },
        'gateway.test/sessions/*/qr' => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR'], 200),
        'gateway.test/sessions/*/status' => Http::response(['state' => 'qr'], 200),
        'gateway.test/sessions/*' => Http::response(['ok' => true], 200),
        '*/api/status' => Http::response(['status' => 'CONNECTED', 'queueDepth' => 0, 'sentToday' => 0, 'dailyCap' => 500], 200),
        '*/api/groups' => Http::response(['groups' => [
            ['id' => '700-7@g.us', 'subject' => 'الإدارة', 'size' => 3, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
        ]], 200),
        '*/api/messages/*' => Http::response(['state' => 'sent'], 200),
        '*/api/send-message' => function (HttpRequest $r) use ($token) {
            $this->sent = [...$this->sent, ['token' => $token($r), 'to' => (string) $r['to'], 'text' => (string) $r['text']]];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
    ]);
    $this->claude = new WatchingClaude;
    app()->instance(Claude::class, $this->claude);
    Sanctum::actingAs($this->owner);

    // The supervision's own phone, in Hana's hand, linked for reading only.
    [$this->line, $this->session] = watchRead('SUPERVISION', 'موبايل الإشراف', $this->hana->id);
});

afterEach(fn () => Carbon::setTestNow());

function watchFeature(bool $on): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    app(ModuleBilling::class)->setDisabledFeatures(test()->academy, 'WHATSAPP', [], $on ? ['whatsapp.desks'] : []);
    test()->clearTenantContext();
}

function watchHook(string $event, array $data, string $sessionId): void
{
    test()->clearTenantContext();
    $body = json_encode(['event' => $event, 'academyId' => test()->academy, 'sessionId' => $sessionId, 'data' => $data]);
    test()->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
    ], $body)->assertOk();
    Sanctum::actingAs(test()->owner);
}

/** A read-only number of a desk, linked and connected. @return array{0: string, 1: string} */
function watchRead(string $desk, string $name, ?string $userId = null): array
{
    $id = test()->postJson('/api/whatsapp-desks/numbers', ['kind' => 'READ', 'name' => $name, 'desk' => $desk, 'user_id' => $userId])->assertCreated()->json('id');
    test()->postJson("/api/whatsapp-desks/numbers/READ/{$id}/connect")->assertOk();
    $session = 'watch-sess-'.count(test()->created);
    watchHook('connection.update', ['lineId' => $id, 'state' => 'CONNECTED', 'phoneJid' => '20100000005'.count(test()->created).'@s.whatsapp.net'], $session);
    // Linked before the test's day: the database's own clock is not the test's.
    test()->enterAcademyAsSuperAdmin(test()->academy);
    DB::table('crm_inbox_lines')->where('id', $id)->update(['created_at' => '2026-11-01 00:00:00+00']);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return [$id, $session];
}

/** The review's choices on a desk. */
function watchSet(string $desk = 'SUPERVISION', array $over = []): void
{
    test()->putJson("/api/whatsapp-desks/{$desk}", ['send_line_id' => null, 'watch' => $over + ['enabled' => true, 'every_minutes' => 120]])->assertOk();
}

/** A message written later than the test's "now" moves the clock there: the app never files one in the future. */
function watchClock(string $at): void
{
    if (CarbonImmutable::parse($at)->greaterThan(CarbonImmutable::now())) {
        Carbon::setTestNow(CarbonImmutable::parse($at)->utc()->format('Y-m-d H:i:s'));
    }
}

/** A private message on a read number: from the other side, or (`$ours`) answered from the phone. */
function watchSays(string $phone, string $text, string $id, string $at = '2026-11-03T13:00:00Z', bool $ours = false, ?array $on = null, string $kind = 'text'): void
{
    [$line, $session] = $on ?? [test()->line, test()->session];
    watchClock($at);
    watchHook('chat.message', [
        'lineId' => $line, 'msgId' => $id, 'fromMe' => $ours, 'phone' => $phone, 'lid' => null, 'name' => $ours ? null : 'Parent '.substr($phone, -4),
        'kind' => $kind, 'text' => $text, 'sentAt' => $at,
    ], $session);
}

/** A message in a group a read number is in. `$phone` null: written from the number itself. */
function watchGroupSays(?string $phone, string $text, string $id, string $at = '2026-11-03T13:00:00Z', string $group = '900-9@g.us', ?string $name = 'حصة يوسف', ?array $on = null, ?string $quoted = null): void
{
    [$line, $session] = $on ?? [test()->line, test()->session];
    watchClock($at);
    watchHook('group.message', [
        'lineId' => $line, 'msgId' => $id, 'group' => $group, 'groupName' => $name, 'fromMe' => $phone === null,
        'phone' => $phone, 'name' => $phone === null ? null : 'عضو', 'kind' => 'text', 'text' => $text, 'quoted' => $quoted, 'sentAt' => $at,
    ], $session);
}

/** What Claude does on its next call: a list of [tool, input]. */
function watchWill(array ...$calls): void
{
    $claude = test()->claude;
    $claude->turns[] = $calls;
}

function watchNote(string $conversation, array $over = []): array
{
    return ['note', $over + [
        'conversation' => '@'.$conversation, 'kind' => 'NO_REPLY', 'severity' => 'MEDIUM',
        'title' => 'أم يوسف من غير رد', 'detail' => 'سألت ومحدش رد عليها.', 'evidence' => '11-03 15:00 PARENT: السلام عليكم', 'advice' => 'حد يرد عليها دلوقتي',
    ]];
}

function watchSweep(string $at = '2026-11-03 13:12:00'): array
{
    Carbon::setTestNow($at);
    test()->clearTenantContext();
    $done = app(InboxAlerts::class)->sweep(CarbonImmutable::parse($at.'+00'));
    Sanctum::actingAs(test()->owner);

    return $done[test()->academy] ?? [];
}

function watchRows(string $table, array $where = []): Collection
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->orderBy(match ($table) {
        'whatsapp_watch_runs' => 'started_at', 'whatsapp_group_messages' => 'sent_at', default => 'created_at',
    })->orderBy('id')->get();
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $rows;
}

function watchTarget(array $notices = ['WATCH'], string $desk = 'SUPERVISION'): string
{
    return test()->postJson("/api/whatsapp-desks/{$desk}/targets", ['type' => 'group', 'jid' => '700-7@g.us', 'events' => [], 'notices' => $notices])->assertCreated()->json('target.id');
}

// ── the groups of a read-only number ─────────────────────────────────────────

it('keeps what is written in a group a read-only number is in, and knows who is waiting there', function () {
    watchGroupSays('+201001112223', 'ممكن نأجل حصة النهاردة؟', 'G1', '2026-11-03T12:40:00Z');
    watchGroupSays('+201001112223', 'ممكن نأجل حصة النهاردة؟', 'G1', '2026-11-03T12:40:00Z'); // the gateway said it twice
    watchGroupSays('+201000000077', 'أنا متاحة بكرة ٥', 'G2', '2026-11-03T12:42:00Z');

    $chat = watchRows('whatsapp_group_chats')->sole();
    expect($chat)->toMatchArray(['jid' => '900-9@g.us', 'name' => 'حصة يوسف', 'line_id' => $this->line, 'messages' => 2])
        ->and(CarbonImmutable::parse($chat->waiting_since)->utc()->format('H:i'))->toBe('12:40');
    $messages = watchRows('whatsapp_group_messages');
    expect($messages->pluck('known_as')->all())->toBe(['GUARDIAN', 'TEACHER'])
        ->and($messages->pluck('from_phone')->all())->toBe(['+201001112223', '+201000000077']);

    // A teacher's word is not the desk's answer; the number's own is, and so is a staff member's.
    watchGroupSays(null, 'تمام، اتأجلت لبكرة ٥', 'G3', '2026-11-03T12:50:00Z', quoted: 'G1');
    expect(watchRows('whatsapp_group_chats')->sole()->waiting_since)->toBeNull();
    watchGroupSays('+201001112223', 'شكرا', 'G4', '2026-11-03T12:52:00Z');
    expect(watchRows('whatsapp_group_chats')->sole()->waiting_since)->not->toBeNull();
    watchGroupSays('+201222222222', 'العفو', 'G5', '2026-11-03T12:53:00Z');
    $chat = watchRows('whatsapp_group_chats')->sole();
    expect($chat->waiting_since)->toBeNull()->and($chat->messages)->toBe(5);
    expect(watchRows('whatsapp_group_messages')->firstWhere('wa_id', 'G3'))->toMatchArray(['from_me' => true, 'from_phone' => null, 'quoted_wa_id' => 'G1'])
        ->and(watchRows('whatsapp_group_messages')->firstWhere('wa_id', 'G5')->known_as)->toBe('STAFF');

    // A group is never a customer: no private chat and no lead come of it.
    expect(watchRows('crm_chats'))->toHaveCount(0)->and(watchRows('crm_leads'))->toHaveCount(0);

    // A message that arrives late takes its own place in time.
    watchGroupSays('+201001112223', 'السلام عليكم', 'G0', '2026-11-03T12:30:00Z');
    expect(CarbonImmutable::parse(watchRows('whatsapp_group_chats')->sole()->first_at)->utc()->format('H:i'))->toBe('12:30')
        ->and(watchRows('whatsapp_group_chats')->sole()->waiting_since)->toBeNull();
});

it('leaves a person\'s own groups alone: a group is kept once it shows it is the academy\'s', function () {
    // Her family's group: nobody the academy knows ever writes in it, a colleague included.
    watchGroupSays('+201555000999', 'العشا عندنا النهاردة', 'F1', '2026-11-03T12:00:00Z', '111-1@g.us', 'العيلة');
    watchGroupSays(null, 'تمام جاية', 'F2', '2026-11-03T12:01:00Z', '111-1@g.us', 'العيلة');
    watchGroupSays('+201222222222', 'وأنا كمان', 'F3', '2026-11-03T12:02:00Z', '111-1@g.us', 'العيلة');
    expect(watchRows('whatsapp_group_chats'))->toHaveCount(0)->and(watchRows('whatsapp_group_messages'))->toHaveCount(0);

    // A lesson's group: kept from the teacher's first word on, the unknown member's words included.
    watchGroupSays('+201555000999', 'مين هنا؟', 'L1', '2026-11-03T12:10:00Z', '222-2@g.us', 'حصة سارة');
    watchGroupSays('+201000000077', 'أنا المعلمة', 'L2', '2026-11-03T12:11:00Z', '222-2@g.us', 'حصة سارة');
    watchGroupSays('+201555000999', 'أهلا', 'L3', '2026-11-03T12:12:00Z', '222-2@g.us', 'حصة سارة');
    expect(watchRows('whatsapp_group_messages')->pluck('wa_id')->all())->toBe(['L2', 'L3']);

    // A group the academy registered as one of its own is kept from its first message.
    watchTarget();
    watchGroupSays('+201555000999', 'صباح الخير', 'T1', '2026-11-03T12:20:00Z', '700-7@g.us', 'الإدارة');
    expect(watchRows('whatsapp_group_chats')->pluck('jid')->sort()->values()->all())->toBe(['222-2@g.us', '700-7@g.us']);
});

it('keeps nothing of a group for an academy without the feature, or from a number it does not know', function () {
    watchGroupSays('+201001112223', 'x', 'G1', on: ['00000000-0000-4000-8000-000000000001', $this->session]);
    watchHook('group.message', ['lineId' => $this->line, 'msgId' => 'G2', 'group' => '201001112223@s.whatsapp.net', 'fromMe' => false, 'phone' => '+201001112223', 'kind' => 'text', 'text' => 'x', 'sentAt' => '2026-11-03T13:00:00Z'], $this->session);
    watchFeature(false);
    watchGroupSays('+201001112223', 'x', 'G3');
    watchFeature(true);

    expect(watchRows('whatsapp_group_chats'))->toHaveCount(0);
});

// ── the review ───────────────────────────────────────────────────────────────

it('reviews a desk\'s quiet conversations, compares with the system, and files a note with its evidence', function () {
    watchSet();
    watchSays('+201001112223', 'حصة يوسف النهاردة اتلغت، المعلمة اعتذرت', 'P1', '2026-11-03T12:30:00Z');
    watchSays('+201001112223', 'تمام يا فندم', 'P2', '2026-11-03T12:35:00Z', ours: true);
    watchGroupSays('+201000000077', 'هتأخر ١٠ دقايق', 'G1', '2026-11-03T12:50:00Z');

    watchWill(['lessons', ['from' => '2026-11-03']]);
    watchWill(watchNote('Um Yusuf', [
        'kind' => 'MISMATCH', 'severity' => 'HIGH', 'title' => 'حصة يوسف اتلغت على الواتساب ومش متسجلة',
        'detail' => 'ولية الأمر قالت الحصة اتلغت، والسيستم لسه مسجلها عادي.', 'evidence' => '11-03 14:30 PARENT: حصة يوسف النهاردة اتلغت، المعلمة اعتذرت',
        'advice' => 'سجلوا الحصة ملغية',
    ]), ['finish', []]);

    expect(watchSweep())->toMatchArray(['watch' => 'SUPERVISION']);

    // What it was shown: both conversations, whose number, the owner's list, and the look-ups.
    $first = $this->claude->calls[0];
    expect($first['brief'])
        ->toContain('DESK: SUPERVISION')
        ->toContain('PRIVATE chat with Um Yusuf (GUARDIAN, +201001112223) · on the number "موبايل الإشراف" of Hana')
        ->toContain('11-03 14:30 PARENT: حصة يوسف النهاردة اتلغت')
        ->toContain('11-03 14:35 US (Hana): تمام يا فندم')
        ->toContain('GROUP "حصة يوسف"')
        ->toContain('TEACHER Ms Noor: هتأخر ١٠ دقايق')
        ->toContain('STILL WAITING for an answer since 11-03 14:50')
        ->toContain('اتقال في الواتساب إن حصة اتلغت')
        ->and($first['tools'])->toContain('note', 'finish', 'lessons', 'bills', 'students');
    // The look-up ran as the owner, on the real records.
    expect($this->claude->calls[1]['results'][0]['isError'])->toBeFalse()
        ->and($this->claude->calls)->toHaveCount(2);

    $finding = watchRows('whatsapp_findings')->sole();
    expect($finding)->toMatchArray([
        'desk' => 'SUPERVISION', 'source' => 'CHAT', 'kind' => 'MISMATCH', 'severity' => 'HIGH', 'status' => 'OPEN',
        'title' => 'حصة يوسف اتلغت على الواتساب ومش متسجلة', 'contact' => 'Um Yusuf', 'line_id' => $this->line, 'user_id' => $this->hana->id,
        'day' => '2026-11-03', 'advice' => 'سجلوا الحصة ملغية',
    ]);
    $run = watchRows('whatsapp_watch_runs')->sole();
    expect($run)->toMatchArray(['desk' => 'SUPERVISION', 'trigger' => 'PASS', 'status' => 'OK', 'chats' => 2, 'findings' => 1, 'steps' => 2]);
    expect(watchRows('ai_usage')->pluck('feature')->unique()->all())->toBe(['wa_watch']);

    // Read once: with nothing new there is nothing to look at on the following minutes.
    watchSweep('2026-11-03 13:13:00');
    watchSweep('2026-11-03 13:45:00');
    expect($this->claude->calls)->toHaveCount(2);
    // Two hours on, only the group comes back: the teacher there is still waiting, past the limit.
    watchSweep('2026-11-03 15:30:00');
    expect($this->claude->calls)->toHaveCount(3)
        ->and($this->claude->calls[2]['brief'])->toContain('GROUP "حصة يوسف"')->not->toContain('PRIVATE chat with');
    // And it touched nothing: no message left, no lead, nothing changed in the conversation.
    expect($this->sent)->toBe([]);
});

it('waits for a conversation to go quiet, for the desk\'s hours, and for the desk\'s own pace', function () {
    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-03T13:05:00Z');
    // Off: nothing is ever asked.
    watchSweep('2026-11-03 13:30:00');
    expect($this->claude->calls)->toHaveCount(0);

    watchSet();
    watchSays('+201001112223', 'حد موجود؟', 'P2', '2026-11-03T13:38:00Z');
    watchSweep('2026-11-03 13:40:00'); // written two minutes ago: still going
    expect($this->claude->calls)->toHaveCount(0);
    watchSweep('2026-11-03 13:49:00');
    expect($this->claude->calls)->toHaveCount(1);

    // The next look waits the desk's two hours, even with something new and quiet.
    watchSays('+201001112223', 'طيب شكرا', 'P3', '2026-11-03T13:55:00Z');
    watchSweep('2026-11-03 14:30:00');
    expect($this->claude->calls)->toHaveCount(1);
    watchSweep('2026-11-03 15:49:00');
    expect($this->claude->calls)->toHaveCount(2)
        ->and($this->claude->calls[1]['brief'])->toContain('(read before) 11-03 15:38 PARENT: حد موجود؟')->toContain('11-03 15:55 PARENT: طيب شكرا');

    // Outside working hours nothing is looked at by itself (22:30 in Cairo)…
    watchSays('+201001112223', 'مساء الخير', 'P4', '2026-11-03T20:10:00Z');
    watchSweep('2026-11-03 20:30:00');
    expect($this->claude->calls)->toHaveCount(2);
    // …but the owner can ask for a look whenever he likes.
    $this->postJson('/api/whatsapp-desks/SUPERVISION/watch/run')->assertOk();
    expect(collect($this->getJson('/api/whatsapp-desks')->json('desks'))->firstWhere('desk', 'SUPERVISION')['watch']['run_requested'])->toBeTrue();
    watchSweep('2026-11-03 20:31:00');
    expect($this->claude->calls)->toHaveCount(3)
        ->and(watchRows('whatsapp_watch_runs')->last())->toMatchArray(['trigger' => 'MANUAL', 'status' => 'OK', 'chats' => 1]);
    expect(collect($this->getJson('/api/whatsapp-desks')->json('desks'))->firstWhere('desk', 'SUPERVISION')['watch']['run_requested'])->toBeFalse();

    // Once the desks never close, half past midnight is an hour like any other.
    $this->putJson('/api/whatsapp-desks/reading', [
        'reply_minutes' => 15, 'escalate_minutes' => 60, 'from' => '10:00', 'to' => '22:00', 'all_day' => true, 'alerts' => false, 'report' => false, 'report_time' => '22:00',
    ])->assertOk();
    watchSays('+201001112223', 'حد صاحي؟', 'P5', '2026-11-03T22:15:00Z');
    watchSweep('2026-11-03 22:32:00');
    expect($this->claude->calls)->toHaveCount(4)
        ->and(end($this->claude->calls)['brief'])->toContain('never closes')->toContain('at night too')->not->toContain('Working hours 10:00');
});

it('starts from the last day and a half, and leaves the team\'s own chats and other desks alone', function () {
    watchSays('+201001112223', 'رسالة قديمة', 'OLD', '2026-11-01T10:00:00Z');
    watchSays('+201222222222', 'هانا بتكلم نفسها', 'STAFF1', '2026-11-03T12:00:00Z'); // a colleague, not a customer
    $sales = watchRead('SALES', 'موبايل المبيعات');
    watchSays('+201555555555', 'عايز أعرف الأسعار', 'S1', '2026-11-03T12:10:00Z', on: $sales);
    watchSays('+201009998887', 'ابني غاب امبارح', 'P1', '2026-11-03T12:20:00Z');
    watchSet();

    watchSweep();
    expect($this->claude->calls)->toHaveCount(1);
    $brief = $this->claude->calls[0]['brief'];
    expect($brief)->toContain('ابني غاب امبارح')->not->toContain('رسالة قديمة')->not->toContain('هانا بتكلم نفسها')->not->toContain('عايز أعرف الأسعار');
    expect(watchRows('whatsapp_watch_runs')->sole()->chats)->toBe(1);
});

it('shows a conversation once more when somebody in it was left waiting past the limit, and only once', function () {
    watchSet('SUPERVISION', ['every_minutes' => 60]);
    watchSays('+201001112223', 'ممكن أغير ميعاد الحصة؟', 'P1', '2026-11-03T13:00:00Z');
    watchSweep('2026-11-03 13:12:00'); // twelve minutes: too early to call it a miss
    expect($this->claude->calls)->toHaveCount(1);

    watchWill(watchNote('Um Yusuf'), ['finish', []]);
    watchSweep('2026-11-03 14:12:00'); // past the hour's limit, nothing new written
    expect($this->claude->calls)->toHaveCount(2)
        ->and($this->claude->calls[1]['brief'])->toContain('STILL WAITING for an answer since 11-03 15:00 (72m)')->toContain('nothing new was written')
        ->and(watchRows('whatsapp_findings')->sole()->kind)->toBe('NO_REPLY');

    watchSweep('2026-11-03 15:12:00');
    watchSweep('2026-11-03 16:12:00');
    expect($this->claude->calls)->toHaveCount(2);
});

it('refuses a note that names no conversation of the look, has no evidence, or repeats today\'s', function () {
    watchSet('SUPERVISION', ['every_minutes' => 60]);
    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-03T13:00:00Z');
    watchWill(
        watchNote('Um Yusuf', ['conversation' => 'C9']),
        watchNote('Um Yusuf', ['evidence' => ' ']),
        watchNote('Um Yusuf', ['severity' => 'URGENT']),
        watchNote('Um Yusuf'),
        watchNote('Um Yusuf', ['title' => 'نفس الملاحظة تاني']),
    );
    watchSweep();

    $results = $this->claude->calls[1]['results'];
    expect(array_column($results, 'isError'))->toBe([true, true, true, false, true])
        ->and($results[4]['content'])->toContain('already noted today');
    expect(watchRows('whatsapp_findings'))->toHaveCount(1)
        ->and(watchRows('whatsapp_watch_runs')->sole()->findings)->toBe(1);

    // The next look of the same conversation is told what was already noted.
    watchSays('+201001112223', 'حد يرد', 'P2', '2026-11-03T14:20:00Z');
    watchSweep('2026-11-03 14:31:00');
    expect(end($this->claude->calls)['brief'])->toContain('already noted today: NO_REPLY — أم يوسف من غير رد');
});

it('leaves the conversations unread when Claude cannot be reached, and asks nothing once the month\'s money is spent', function () {
    watchSet();
    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-03T13:00:00Z');
    $this->claude->turns[] = new AiUnavailable('down');
    watchSweep();
    expect(watchRows('whatsapp_watch_runs')->sole())->toMatchArray(['status' => 'UNAVAILABLE', 'chats' => 0])
        ->and(watchRows('crm_chats')->sole()->watched_upto)->toBeNull();

    watchSweep('2026-11-03 13:13:00'); // not every minute
    expect($this->claude->calls)->toHaveCount(1);
    watchSweep('2026-11-03 13:28:00'); // again after a rest, and the same conversation is still there
    expect($this->claude->calls)->toHaveCount(2)
        ->and(watchRows('crm_chats')->sole()->watched_upto)->not->toBeNull();

    // The cap is spent: a look is written down as not had, and Claude is not called.
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('ai_usage')->insert(['academy_id' => $this->academy, 'feature' => 'assistant', 'model' => 'claude-haiku-5-5', 'cost_micros' => 9_000_000]);
    $this->clearTenantContext();
    watchSays('+201001112223', 'حد موجود؟', 'P2', '2026-11-03T15:00:00Z');
    watchSweep('2026-11-03 15:30:00');
    expect($this->claude->calls)->toHaveCount(2)
        ->and(watchRows('whatsapp_watch_runs')->last())->toMatchArray(['status' => 'UNAVAILABLE', 'model' => null]);
});

it('asks the review on its own model when one is set, and on the saving one near the cap', function () {
    config()->set('ai.feature_models.wa_watch', 'claude-sonnet-5-6');
    watchSet('SUPERVISION', ['every_minutes' => 60]);
    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-03T13:00:00Z');
    watchSweep();
    expect($this->claude->calls[0]['model'])->toBe('claude-sonnet-5-6')
        ->and(watchRows('whatsapp_watch_runs')->sole()->model)->toBe('claude-sonnet-5-6');

    // An unknown model name is not sent to Anthropic: the academy's own answers.
    config()->set('ai.feature_models.wa_watch', 'claude-made-up');
    watchSays('+201001112223', 'حد موجود؟', 'P2', '2026-11-03T14:10:00Z');
    watchSweep('2026-11-03 14:21:00');
    expect($this->claude->calls[1]['model'])->toBe('claude-haiku-5-5');
});

it('looks at one desk a minute, the one that waited longest first', function () {
    $pay = watchRead('PAYMENTS', 'موبايل المدفوعات');
    watchSet();
    watchSet('PAYMENTS');
    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-03T12:30:00Z');
    watchSays('+201001112223', 'حولت الاشتراك', 'M1', '2026-11-03T12:31:00Z', on: $pay);

    watchSweep('2026-11-03 13:12:00');
    watchSweep('2026-11-03 13:13:00');
    expect(watchRows('whatsapp_watch_runs')->pluck('desk')->sort()->values()->all())->toBe(['PAYMENTS', 'SUPERVISION'])
        ->and($this->claude->calls[0]['brief'])->not->toBe($this->claude->calls[1]['brief'])
        ->and(collect($this->claude->calls)->pluck('brief')->first(fn (string $b): bool => str_contains($b, 'DESK: PAYMENTS')))
        ->toContain('ولي أمر قال إنه حوّل')->toContain('حولت الاشتراك');
});

// ── telling the owner ────────────────────────────────────────────────────────

it('tells the destinations that hear the review of an important note at once, and of the day at the report\'s hour', function () {
    watchSet('SUPERVISION', ['every_minutes' => 60]);
    watchTarget();
    $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'person', 'phone' => '+201090000001', 'name' => 'Ahmed', 'events' => [], 'notices' => ['WAITING']])->assertCreated();
    watchSays('+201001112223', 'أنا زعلانة جدا من التأخير', 'P1', '2026-11-03T13:00:00Z');
    watchSays('+201009998887', 'ممكن ميعاد تاني؟', 'P2', '2026-11-03T13:01:00Z');
    watchWill(
        watchNote('Um Yusuf', ['kind' => 'COMPLAINT', 'severity' => 'HIGH', 'title' => 'أم يوسف زعلانة من التأخير', 'detail' => 'اشتكت من تأخير المعلمة.', 'advice' => 'كلموها النهاردة']),
        watchNote('Parent 8887', ['title' => 'طلب ميعاد من غير رد']),
        ['finish', []],
    );
    $done = watchSweep();

    // The important one, now, to the group that hears the review, and to nobody else.
    expect($done)->toMatchArray(['watch' => 'SUPERVISION', 'watch_told' => 1])
        ->and($this->sent)->toHaveCount(1)
        ->and($this->sent[0])->toMatchArray(['token' => 'tok-own', 'to' => '700-7@g.us'])
        ->and($this->sent[0]['text'])->toContain('ملاحظة مهمة: الإشراف')->toContain('أم يوسف زعلانة من التأخير')
        ->toContain('المحادثة: *Um Yusuf*')->toContain('الموظفة: Hana')->toContain('*المطلوب:* كلموها النهاردة');
    watchSweep('2026-11-03 13:13:00');
    expect($this->sent)->toHaveCount(1);

    // The day's notes at the report's hour (22:00 in Cairo), once.
    watchSweep('2026-11-03 19:59:00');
    expect($this->sent)->toHaveCount(1);
    watchSweep('2026-11-03 20:00:00');
    watchSweep('2026-11-03 20:01:00');
    expect($this->sent)->toHaveCount(2)
        ->and($this->sent[1]['text'])->toContain('مراجعة اليوم: الإشراف')->toContain('2 ملاحظة')->toContain('*مهمة (1)*')
        ->toContain('1. أم يوسف زعلانة من التأخير · Hana')->toContain('2. طلب ميعاد من غير رد · Hana')->toContain('واتساب ← اليوم');
});

it('tells a sales section\'s own group of its own notes only, the main group of the rest, and a person of them all', function () {
    [$en, $fr] = [watchRead('SALES', 'Sales EN'), watchRead('SALES', 'Sales FR')];
    $this->enterAcademyAsSuperAdmin($this->academy);
    $now = now()->toIso8601String();
    $main = (string) Str::uuid();
    $row = ['academy_id' => $this->academy, 'desk' => 'SALES', 'language' => 'ar', 'events' => '[]', 'event_since' => '{}', 'desk_events' => '["WATCH"]', 'settings' => '{}', 'is_active' => true, 'created_at' => $now, 'updated_at' => $now];
    DB::table('whatsapp_groups')->insert([
        $row + ['id' => $main, 'jid' => '801-1@g.us', 'name' => 'Main', 'kind' => 'STAFF'],
        $row + ['id' => (string) Str::uuid(), 'jid' => '802-2@g.us', 'name' => 'FR', 'kind' => 'STAFF'],
        $row + ['id' => (string) Str::uuid(), 'jid' => '201090000001@s.whatsapp.net', 'name' => 'Ahmed', 'kind' => 'DIRECT'],
    ]);
    DB::table('whatsapp_desks')->upsert([['academy_id' => $this->academy, 'desk' => 'SALES', 'options' => json_encode([
        'agent' => ['enabled' => true, 'mode' => 'DRY', 'group_id' => $main], 'watch' => ['enabled' => true, 'every_minutes' => 120],
    ])]], ['academy_id', 'desk'], ['options']);
    DB::table('crm_settings')->where('academy_id', $this->academy)->update(['departments' => json_encode([
        ['code' => 'en', 'name' => 'English', 'members' => []],
        ['code' => 'fr', 'name' => 'French', 'members' => [], 'group_jid' => '802-2@g.us', 'group_name' => 'FR'],
    ])]);
    DB::table('crm_inbox_lines')->where('id', $en[0])->update(['department' => 'en']);
    DB::table('crm_inbox_lines')->where('id', $fr[0])->update(['department' => 'fr']);
    $chat = function (string $line, string $phone, ?string $section) use ($now): string {
        $lead = $section === null ? null : (string) Str::uuid();
        if ($lead !== null) {
            DB::table('crm_leads')->insert(['id' => $lead, 'academy_id' => $this->academy, 'full_name' => 'Lead '.$section, 'department' => $section, 'created_at' => $now, 'updated_at' => $now]);
        }
        $id = (string) Str::uuid();
        DB::table('crm_chats')->insert(['id' => $id, 'academy_id' => $this->academy, 'line_id' => $line, 'contact_key' => $phone, 'contact_phone' => $phone, 'lead_id' => $lead, 'first_at' => $now, 'last_at' => $now]);

        return $id;
    };
    $note = fn (string $line, string $chat, string $title, string $severity): bool => DB::table('whatsapp_findings')->insert([
        'academy_id' => $this->academy, 'desk' => 'SALES', 'source' => 'CHAT', 'chat_id' => $chat, 'line_id' => $line, 'kind' => 'NO_REPLY',
        'severity' => $severity, 'title' => $title, 'day' => '2026-11-03', 'created_at' => $now,
    ]);
    $note($en[0], $chat($en[0], '+201005550001', 'en'), 'note-en', 'HIGH');
    $note($fr[0], $chat($fr[0], '+201005550002', null), 'note-fr-number', 'HIGH');
    // The lead's own section wins over the number it wrote on.
    $note($en[0], $chat($en[0], '+201005550003', 'fr'), 'note-fr-lead', 'MEDIUM');
    $this->clearTenantContext();

    $heard = fn (string $to): string => collect($this->sent)->where('to', $to)->pluck('text')->implode("\n");
    watchSweep('2026-11-03 13:12:00');
    expect($heard('801-1@g.us'))->toContain('note-en')->not->toContain('note-fr')
        ->and($heard('802-2@g.us'))->toContain('note-fr-number')->not->toContain('note-en');

    $this->sent = [];
    watchSweep('2026-11-03 20:00:00');
    $day = fn (string $to): string => (string) collect($this->sent)->where('to', $to)->pluck('text')->first(fn (string $t): bool => str_contains($t, 'مراجعة اليوم'));
    expect($day('801-1@g.us'))->toContain('1 ملاحظة')->toContain('note-en')->not->toContain('note-fr')
        ->and($day('802-2@g.us'))->toContain('2 ملاحظة')->toContain('note-fr-number')->toContain('note-fr-lead')->not->toContain('note-en')
        ->and($day('201090000001@s.whatsapp.net').$day('+201090000001'))->toContain('3 ملاحظة');
});

it('sends no day summary when there is nothing to say, and leaves out what the owner called wrong', function () {
    watchSet('SUPERVISION', ['every_minutes' => 60]);
    watchTarget();
    watchSweep('2026-11-03 20:00:00');
    expect($this->sent)->toBe([]);

    Carbon::setTestNow('2026-11-04 13:00:00');
    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-04T13:00:00Z');
    watchWill(watchNote('Um Yusuf'), ['finish', []]);
    watchSweep('2026-11-04 13:12:00');
    $id = watchRows('whatsapp_findings')->sole()->id;
    $this->postJson("/api/whatsapp-desks/findings/{$id}/decide", ['status' => 'WRONG'])->assertOk();
    watchSweep('2026-11-04 20:00:00');
    expect($this->sent)->toBe([]);
});

// ── the owner's screen ───────────────────────────────────────────────────────

it('gives each desk its own review, with a ready list of what to note that the owner can rewrite', function () {
    $desk = fn (string $code): array => collect($this->getJson('/api/whatsapp-desks')->assertOk()->json('desks'))->firstWhere('desk', $code);
    expect($desk('SUPERVISION')['watch'])->toMatchArray(['enabled' => false, 'every_minutes' => 120, 'every_choices' => [60, 120, 240], 'run_requested' => false, 'last_run' => null])
        ->and($desk('SUPERVISION')['watch']['instructions'])->toContain('حصة اتلغت')->toBe($desk('SUPERVISION')['watch']['default_instructions'])
        ->and($desk('PAYMENTS')['watch']['instructions'])->toContain('الفاتورة في السيستم لسه مفتوحة')
        ->and($desk('SALES')['watch']['instructions'])->toContain('طلب تجريبية')
        ->and($desk('SUPERVISION')['notices'])->toContain('WATCH');

    $this->postJson('/api/whatsapp-desks/SUPERVISION/watch/run')->assertStatus(422)->assertJsonPath('message', 'WATCH_OFF');
    watchSet('SUPERVISION', ['every_minutes' => 240, 'instructions' => 'ركز على شكاوى أولياء الأمور بس']);
    expect($desk('SUPERVISION')['watch'])->toMatchArray(['enabled' => true, 'every_minutes' => 240, 'instructions' => 'ركز على شكاوى أولياء الأمور بس']);
    // A save that does not carry the text keeps it; the other desks are untouched.
    watchSet('SUPERVISION', ['every_minutes' => 60]);
    expect($desk('SUPERVISION')['watch'])->toMatchArray(['every_minutes' => 60, 'instructions' => 'ركز على شكاوى أولياء الأمور بس'])
        ->and($desk('PAYMENTS')['watch']['enabled'])->toBeFalse();
    $this->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => null, 'watch' => ['enabled' => true, 'every_minutes' => 45]])->assertStatus(422);

    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-03T13:00:00Z');
    watchSweep();
    expect($this->claude->calls[0]['brief'])->toContain('ركز على شكاوى أولياء الأمور بس')->not->toContain('حصة اتلغت')
        ->and($desk('SUPERVISION')['watch']['last_run'])->toMatchArray(['status' => 'OK', 'chats' => 1, 'findings' => 0]);
});

it('shows the owner the notes with their evidence, takes his word on each, and learns from the wrong ones', function () {
    watchSet('SUPERVISION', ['every_minutes' => 60]);
    watchSays('+201001112223', 'السلام عليكم', 'P1', '2026-11-03T13:00:00Z');
    watchSays('+201009998887', 'ممكن ميعاد تاني؟', 'P2', '2026-11-03T13:01:00Z');
    watchWill(
        watchNote('Um Yusuf', ['severity' => 'LOW', 'kind' => 'TONE', 'title' => 'رد ناشف على أم يوسف']),
        watchNote('Parent 8887', ['severity' => 'HIGH', 'title' => 'طلب ميعاد من غير رد']),
        ['finish', []],
    );
    watchSweep();

    $page = $this->getJson('/api/whatsapp-desks/watch')->assertOk()->json();
    expect($page)->toMatchArray(['day' => '2026-11-03', 'today' => '2026-11-03', 'on' => ['SUPERVISION'], 'open_total' => 2, 'closed' => []])
        ->and(array_column($page['open'], 'title'))->toBe(['طلب ميعاد من غير رد', 'رد ناشف على أم يوسف']) // the important one first
        ->and($page['open'][1])->toMatchArray([
            'desk' => 'SUPERVISION', 'source' => 'CHAT', 'kind' => 'TONE', 'severity' => 'LOW', 'status' => 'OPEN', 'contact' => 'Um Yusuf',
            'user_name' => 'Hana', 'line_name' => 'موبايل الإشراف', 'evidence' => '11-03 15:00 PARENT: السلام عليكم', 'day' => '2026-11-03',
        ]);

    [$high, $low] = [$page['open'][0]['id'], $page['open'][1]['id']];
    $this->postJson("/api/whatsapp-desks/findings/{$high}/decide", ['status' => 'DONE'])->assertOk();
    $this->postJson("/api/whatsapp-desks/findings/{$low}/decide", ['status' => 'WRONG'])->assertOk();
    $this->postJson("/api/whatsapp-desks/findings/{$low}/decide", ['status' => 'MAYBE'])->assertStatus(422);
    $page = $this->getJson('/api/whatsapp-desks/watch')->json();
    expect($page['open'])->toBe([])->and($page['open_total'])->toBe(0)
        ->and(collect($page['closed'])->pluck('status', 'title')->all())->toBe(['رد ناشف على أم يوسف' => 'WRONG', 'طلب ميعاد من غير رد' => 'DONE']);
    expect(watchRows('whatsapp_findings', ['id' => $low])->sole())->toMatchArray(['status' => 'WRONG', 'decided_by' => $this->owner->id]);

    // He can change his mind.
    $this->postJson("/api/whatsapp-desks/findings/{$high}/decide", ['status' => 'OPEN'])->assertOk();
    expect($this->getJson('/api/whatsapp-desks/watch')->json('open.0'))->toMatchArray(['id' => $high, 'status' => 'OPEN', 'decided_at' => null]);

    // The next look is told what he called wrong.
    watchSays('+201001112223', 'شكرا', 'P3', '2026-11-03T14:20:00Z');
    watchSweep('2026-11-03 14:31:00');
    expect(end($this->claude->calls)['brief'])->toContain('NOTES OF YOURS THE OWNER MARKED AS WRONG')->toContain('- TONE: رد ناشف على أم يوسف');
});

it('counts a day on each read-only number exactly, with no judgement in it', function () {
    $pay = watchRead('PAYMENTS', 'موبايل المدفوعات');
    // Um Yusuf asks twice in a row (one wait), is answered after 20 minutes; asks again, after 5.
    watchSays('+201001112223', 'السلام عليكم', 'A1', '2026-11-03T10:00:00Z');
    watchSays('+201001112223', 'حد موجود؟', 'A2', '2026-11-03T10:05:00Z');
    watchSays('+201001112223', 'وعليكم السلام', 'A3', '2026-11-03T10:20:00Z', ours: true);
    watchSays('+201001112223', 'عايزة أغير الميعاد', 'A4', '2026-11-03T11:00:00Z');
    watchSays('+201001112223', 'حاضر', 'A5', '2026-11-03T11:05:00Z', ours: true);
    // Somebody else is still waiting, and so is a group; yesterday's is not today's.
    watchSays('+201009998887', 'ممكن ميعاد؟', 'B1', '2026-11-03T12:00:00Z');
    watchGroupSays('+201001112223', 'الحصة امتى؟', 'G1', '2026-11-03T12:30:00Z');
    watchSays('+201007776665', 'امبارح', 'C1', '2026-11-02T12:00:00Z');
    watchSays('+201007776665', 'رد امبارح', 'C2', '2026-11-02T12:10:00Z', ours: true);

    $numbers = collect($this->getJson('/api/whatsapp-desks/watch')->assertOk()->json('numbers'))->keyBy('line_id');
    expect($numbers[$this->line])->toMatchArray([
        'name' => 'موبايل الإشراف', 'desk' => 'SUPERVISION', 'user_name' => 'Hana',
        'asks' => 3, 'answered' => 2, 'avg_minutes' => 13, 'worst_minutes' => 20, 'waiting_now' => 1, 'groups_waiting' => 1, 'notes' => 0,
    ])->and($numbers[$pay[0]])->toMatchArray(['desk' => 'PAYMENTS', 'asks' => 0, 'answered' => 0, 'avg_minutes' => null, 'waiting_now' => 0]);

    $yesterday = collect($this->getJson('/api/whatsapp-desks/watch?day=2026-11-02')->assertOk()->json('numbers'))->keyBy('line_id');
    expect($yesterday[$this->line])->toMatchArray(['asks' => 1, 'answered' => 1, 'avg_minutes' => 10, 'worst_minutes' => 10]);
    // A day that has not come is today.
    expect($this->getJson('/api/whatsapp-desks/watch?day=2026-12-01')->json('day'))->toBe('2026-11-03');
});

it('is the owner\'s screen only', function () {
    watchSet();
    Sanctum::actingAs($this->hana);
    $this->getJson('/api/whatsapp-desks/watch')->assertForbidden();
    $this->postJson('/api/whatsapp-desks/SUPERVISION/watch/run')->assertForbidden();
    $this->postJson('/api/whatsapp-desks/findings/00000000-0000-4000-8000-000000000001/decide', ['status' => 'DONE'])->assertForbidden();

    Sanctum::actingAs($this->owner);
    $this->postJson('/api/whatsapp-desks/findings/00000000-0000-4000-8000-000000000001/decide', ['status' => 'DONE'])->assertNotFound();
    watchFeature(false);
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/whatsapp-desks/watch')->assertStatus(402);
});

// ── the owner's academy: "nobody answered" is checked before it is filed ─────

function watchOwnerAcademy(array $off = []): void
{
    config()->set('ai.owner.academy', test()->academy);
    config()->set('ai.owner.user', test()->owner->id);
    config()->set('ai.owner.off', $off);
}

it('does not file "nobody answered" on a question the teacher answered in the group, a greeting before the answer or not', function () {
    watchOwnerAcademy();
    watchSet();
    watchGroupSays('+201001112223', 'هو الحفظ برواية قالون؟', 'G1', '2026-11-03T12:34:31Z');
    watchGroupSays('+201000000077', 'وعليكم السلام', 'G2', '2026-11-03T12:34:35Z');
    watchGroupSays('+201000000077', 'نعم رواية قالون', 'G3', '2026-11-03T12:34:39Z');
    // The office itself wrote nothing, so the group still counts as waiting for it.
    expect(watchRows('whatsapp_group_chats')->sole()->waiting_since)->not->toBeNull();

    watchWill(watchNote('حصة يوسف', ['title' => 'سؤال عن قالون من غير رد']));
    watchWill(['finish', []]);
    watchSweep();

    $result = $this->claude->calls[1]['results'][0];
    expect($result['isError'])->toBeTrue()
        ->and($result['content'])->toContain('14:34:35 TEACHER: وعليكم السلام', '14:34:39 TEACHER: نعم رواية قالون', 'still_open');
    expect(watchRows('whatsapp_findings'))->toHaveCount(0);
});

it('still files it when the question is really open: nobody wrote after it, or what was written does not answer it', function () {
    watchOwnerAcademy();
    watchSet();
    // Nobody of ours wrote after the question: filed at once.
    watchSays('+201001112223', 'هو الحفظ برواية قالون؟', 'P1', '2026-11-03T12:34:31Z');
    // In the group only a greeting came back: refused once, and filed when it says the lines do not answer.
    watchGroupSays('+201001112223', 'ممكن نغير ميعاد الحصة؟', 'G1', '2026-11-03T12:40:00Z');
    watchGroupSays('+201000000077', 'وعليكم السلام', 'G2', '2026-11-03T12:41:00Z');

    watchWill(watchNote('Um Yusuf', ['title' => 'سؤال قالون من غير رد']), watchNote('حصة يوسف', ['title' => 'تغيير الميعاد من غير رد']));
    watchWill(watchNote('حصة يوسف', ['title' => 'تغيير الميعاد من غير رد', 'still_open' => true]), ['finish', []]);
    watchSweep();

    expect(array_column($this->claude->calls[1]['results'], 'isError'))->toBe([false, true]);
    expect(watchRows('whatsapp_findings')->pluck('title')->all())->toBe(['سؤال قالون من غير رد', 'تغيير الميعاد من غير رد']);
});

it('files it unchecked for any other academy, and for the owner\'s with the check switched off', function () {
    watchOwnerAcademy(['recheck']);
    watchSet();
    watchGroupSays('+201001112223', 'هو الحفظ برواية قالون؟', 'G1', '2026-11-03T12:34:31Z');
    watchGroupSays('+201000000077', 'نعم رواية قالون', 'G3', '2026-11-03T12:34:39Z');
    watchWill(watchNote('حصة يوسف'), ['finish', []]);
    watchSweep();
    expect(watchRows('whatsapp_findings'))->toHaveCount(1);
});
