<?php

declare(strict_types=1);

use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Crm\LeadReminders;
use App\Services\ModuleBilling;
use App\Services\Whatsapp\GroupAlerts;
use App\Services\Whatsapp\WhatsAppSender;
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
 * أقسام الواتساب (`whatsapp.desks`): sales, supervision and payments with numbers of their own.
 * The gateway is a stand-in that remembers which number (token) each message left from: that is
 * what is under test — the right reminder, to the right place, from the right number — and that
 * an academy without the feature still sends everything from its one number.
 * The clock starts at 15:00 in Cairo (13:00 UTC).
 */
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
    deskSwitch($this->academy, true);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-desks@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Mona Teacher', 'phone' => '+201000000077']);
    $this->omar = $this->createStudent($this->academy, overrides: ['full_name' => 'Omar Pupil']);

    $this->down = [];      // tokens of numbers that are not connected
    $this->sent = [];      // every message handed to the gateway: token, to, text
    $this->asked = [];     // tokens asked about a message's state
    $this->created = [];   // sessions the gateway was asked to make
    $this->groupsOf = [
        'tok-own' => [['id' => '100-1@g.us', 'subject' => 'Office', 'size' => 5, 'announce' => false, 'isAdmin' => true, 'canSend' => true]],
        'tok-line-1' => [
            ['id' => '200-2@g.us', 'subject' => 'Supervision team', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
            ['id' => '300-3@g.us', 'subject' => 'Read only', 'size' => 9, 'announce' => true, 'isAdmin' => false, 'canSend' => false],
            ['id' => '400-4@g.us', 'subject' => 'Trial: Sara', 'size' => 3, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
        ],
    ];
    $token = fn (HttpRequest $r): string => str_replace('Bearer ', '', (string) ($r->header('Authorization')[0] ?? ''));
    Http::fake([
        'gateway.test/sessions' => function (HttpRequest $r) {
            $this->created[] = $r->data();
            $n = count($this->created);

            return Http::response(['sessionId' => 'desk-sess-'.$n, 'token' => ($r['send'] ?? false) ? 'tok-line-'.$n : null], 201);
        },
        'gateway.test/sessions/*/qr' => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR'], 200),
        'gateway.test/sessions/*/status' => Http::response(['state' => 'qr'], 200),
        'gateway.test/sessions/*' => Http::response(['ok' => true], 200),
        '*/api/status' => fn (HttpRequest $r) => Http::response([
            'status' => in_array($token($r), $this->down, true) ? 'DISCONNECTED' : 'CONNECTED', 'queueDepth' => 0, 'sentToday' => 0, 'dailyCap' => 500,
        ], 200),
        '*/api/groups' => fn (HttpRequest $r) => Http::response(['groups' => $this->groupsOf[$token($r)] ?? []], 200),
        '*/api/messages/*' => function (HttpRequest $r) use ($token) {
            $this->asked[] = $token($r);

            return Http::response(['state' => 'sent'], 200);
        },
        '*/api/send-message' => function (HttpRequest $r) use ($token) {
            $this->sent[] = ['token' => $token($r), 'to' => (string) $r['to'], 'text' => (string) $r['text']];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
    ]);
    Sanctum::actingAs($this->owner);
});

afterEach(fn () => Carbon::setTestNow());

function deskSwitch(string $academyId, bool $on, array $more = []): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    app(ModuleBilling::class)->setDisabledFeatures($academyId, 'WHATSAPP', [], $on ? ['whatsapp.desks', ...$more] : $more);
    test()->clearTenantContext();
}

/** One signed webhook from the gateway. */
function deskHook(string $academyId, string $event, array $data, string $sessionId): void
{
    test()->clearTenantContext();
    $body = json_encode(['event' => $event, 'academyId' => $academyId, 'sessionId' => $sessionId, 'data' => $data]);
    test()->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
    ], $body)->assertOk();
    Sanctum::actingAs(test()->owner);
}

/** A sending number, added, scanned and connected: its token is `tok-line-{n}`. */
function deskSender(string $name = 'رقم التذكيرات'): string
{
    $id = test()->postJson('/api/whatsapp-desks/numbers', ['kind' => 'SEND', 'name' => $name])->assertCreated()->json('id');
    test()->postJson("/api/whatsapp-desks/numbers/SEND/{$id}/connect")->assertOk()->assertJsonPath('qr', 'data:image/png;base64,QR');
    $session = 'desk-sess-'.count(test()->created);
    deskHook(test()->academy, 'connection.update', ['lineId' => $id, 'state' => 'CONNECTED', 'phoneJid' => '201555000'.count(test()->created).':3@s.whatsapp.net'], $session);

    return $id;
}

function deskRows(string $table, array $where = []): Collection
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->get();
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $rows;
}

function deskSweep(string $at): void
{
    Carbon::setTestNow($at);
    test()->clearTenantContext();
    app(GroupAlerts::class)->runForAcademy(test()->academy, CarbonImmutable::parse($at.'+00'));
    Sanctum::actingAs(test()->owner);
}

function deskLesson(string $startsAt): string
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $id = (string) Str::uuid();
    DB::table('sessions')->insert([
        'id' => $id, 'academy_id' => test()->academy, 'student_id' => test()->omar, 'teacher_id' => test()->teacher,
        'occurrence_local_date' => substr($startsAt, 0, 10), 'scheduled_at_utc' => $startsAt, 'duration_minutes' => 60, 'status' => 'SCHEDULED',
    ]);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $id;
}

function deskTrial(string $startsAt, array $overrides = []): string
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $id = (string) Str::uuid();
    DB::table('trials')->insert($overrides + [
        'id' => $id, 'academy_id' => test()->academy, 'teacher_id' => test()->teacher,
        'lead_name' => 'Sara Prospect', 'lead_whatsapp' => '+201000000009', 'timezone' => 'Africa/Cairo',
        'scheduled_at_utc' => $startsAt, 'duration_minutes' => 30, 'status' => 'SCHEDULED',
    ]);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $id;
}

function deskSend(string $type, array $meta = []): array
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $res = app(WhatsAppSender::class)->sendOrLink(test()->academy, '+201234500000', 'مرحبا', ['automation_type' => $type] + $meta);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $res;
}

// ── the switch ───────────────────────────────────────────────────────────────

it('answers 402 until the feature is switched on, and keeps the screen to the owner', function () {
    $this->getJson('/api/whatsapp-desks')->assertOk()->assertJsonCount(3, 'desks')->assertJsonPath('own.linked', true);

    $supervisor = $this->makeUser($this->academy, 'SUPERVISOR', ['email' => 'sup-desks@test.local']);
    Sanctum::actingAs($supervisor);
    $this->getJson('/api/whatsapp-desks')->assertForbidden();

    deskSwitch($this->academy, false);
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/whatsapp-desks')->assertStatus(402);
});

// ── numbers ──────────────────────────────────────────────────────────────────

it('links a sending number as a line that sends, and keeps the academy\'s own number untouched', function () {
    $line = deskSender('رقم المدفوعات');

    expect($this->created[0])->toMatchArray(['academyId' => $this->academy, 'lineId' => $line, 'send' => true]);
    $row = deskRows('whatsapp_send_lines')->sole();
    expect($row)->status->toBe('CONNECTED')->phone->toBe('+2015550001')->wa_session_id->toBe('desk-sess-1');
    expect($row->token)->not->toBeNull()->not->toBe('tok-line-1'); // stored encrypted
    // The academy's own connection row was not written to by the line's events.
    expect(deskRows('academy_automation_settings')->sole()->wasender_session_status)->toBe('connected');

    $this->getJson('/api/whatsapp-desks')->assertOk()
        ->assertJsonPath('numbers.0.kind', 'SEND')->assertJsonPath('numbers.0.status', 'CONNECTED');
});

it('sends a desk\'s private messages from its own number, and everything else from the academy\'s', function () {
    $line = deskSender();
    $this->putJson('/api/whatsapp-desks/PAYMENTS', ['send_line_id' => $line])->assertOk();

    deskSend('TYPE1_BILLING');
    deskSend('MANUAL', ['ref_type' => 'invoice']);
    deskSend('TYPE2_LESSON');
    deskSend('MANUAL');
    deskSend('API');

    expect(array_column($this->sent, 'token'))->toBe(['tok-line-1', 'tok-line-1', 'tok-own', 'tok-own', 'tok-own']);
});

it('falls back to the academy\'s number while the desk\'s number is not linked, and after the feature is switched off', function () {
    $line = deskSender();
    $this->putJson('/api/whatsapp-desks/PAYMENTS', ['send_line_id' => $line])->assertOk();

    deskHook($this->academy, 'connection.update', ['lineId' => $line, 'state' => 'LOGGED_OUT', 'reasonCode' => 401], 'desk-sess-1');
    deskSend('TYPE1_BILLING');
    expect($this->sent[0]['token'])->toBe('tok-own');

    deskHook($this->academy, 'connection.update', ['lineId' => $line, 'state' => 'CONNECTED', 'phoneJid' => '2015550001@s.whatsapp.net'], 'desk-sess-1');
    deskSend('TYPE1_BILLING');
    expect($this->sent[1]['token'])->toBe('tok-line-1');

    deskSwitch($this->academy, false);
    deskSend('TYPE1_BILLING');
    expect($this->sent[2]['token'])->toBe('tok-own');
});

it('ignores a replaced session\'s late word about a sending number', function () {
    $line = deskSender();
    deskHook($this->academy, 'connection.update', ['lineId' => $line, 'state' => 'LOGGED_OUT'], 'an-older-session');

    expect(deskRows('whatsapp_send_lines')->sole()->status)->toBe('CONNECTED');
});

it('removes a sending number: its desks go back to the academy\'s own', function () {
    $line = deskSender();
    $this->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => $line])->assertOk();
    $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '200-2@g.us', 'events' => ['SESSION_NOT_MARKED'], 'notices' => []])->assertCreated();

    $this->deleteJson("/api/whatsapp-desks/numbers/SEND/{$line}")->assertOk();

    expect(deskRows('whatsapp_desks')->sole()->send_line_id)->toBeNull();
    expect(deskRows('whatsapp_groups')->sole()->send_line_id)->toBeNull();
    $this->getJson('/api/whatsapp-desks')->assertOk()->assertJsonCount(0, 'numbers');
});

// ── destinations and staff alerts ────────────────────────────────────────────

it('posts a desk\'s alert into its group from the desk\'s number, and asks that number what became of it', function () {
    $line = deskSender();
    $this->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => $line])->assertOk();
    $this->getJson("/api/whatsapp-desks/groups?sender={$line}")->assertOk()->assertJsonCount(3, 'groups');

    // A group the number cannot post in, or is not in, is refused.
    $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '300-3@g.us', 'events' => [], 'notices' => []])->assertStatus(422)->assertJsonPath('code', 'ADMINS_ONLY');
    $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '100-1@g.us', 'events' => [], 'notices' => []])->assertStatus(422)->assertJsonPath('code', 'NOT_A_MEMBER');

    $target = $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', [
        'type' => 'group', 'jid' => '200-2@g.us', 'label' => 'مشرفين',
        // PAYMENT_RECEIVED is not a supervision alert: it is dropped.
        'events' => ['SESSION_NOT_MARKED', 'PAYMENT_RECEIVED'], 'notices' => ['WAITING', 'FOLLOWUPS'],
        'settings' => ['not_marked_after_minutes' => 10],
    ])->assertCreated()->json('target');
    expect($target)->toMatchArray(['type' => 'group', 'name' => 'Supervision team', 'events' => ['SESSION_NOT_MARKED'], 'notices' => ['WAITING']]);

    deskLesson('2026-11-03 13:01:00+00');
    deskSweep('2026-11-03 13:15:00');

    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-line-1', 'to' => '200-2@g.us']);
    $alert = deskRows('whatsapp_group_alerts')->sole();
    expect($alert)->status->toBe('QUEUED')->send_line_id->toBe($line);

    // Four minutes on with no delivery report: the desk's number is the one asked, never the academy's.
    deskSweep('2026-11-03 13:19:00');
    expect($this->asked)->toBe(['tok-line-1']);
    expect(deskRows('whatsapp_group_alerts')->sole()->status)->toBe('SENT');
});

it('writes to a person privately, and holds one number\'s messages back without stopping the other\'s', function () {
    $line = deskSender();
    $this->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => $line])->assertOk();
    $person = $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', [
        'type' => 'person', 'phone' => '+201111111111', 'name' => 'ابتهال', 'events' => ['SESSION_NOT_MARKED'], 'notices' => [],
    ])->assertCreated()->json('target');
    expect($person)->toMatchArray(['type' => 'person', 'phone' => '+201111111111', 'name' => 'ابتهال']);
    // The payments desk still sends from the academy's own number, into its own group.
    $this->postJson('/api/whatsapp-desks/PAYMENTS/targets', ['type' => 'group', 'jid' => '100-1@g.us', 'events' => ['PAYMENT_OVERDUE'], 'notices' => []])->assertCreated();
    // The same number twice is refused.
    $this->postJson('/api/whatsapp-desks/PAYMENTS/targets', ['type' => 'person', 'phone' => '+201111111111', 'events' => [], 'notices' => []])->assertStatus(422);

    deskLesson('2026-11-03 13:01:00+00');
    $this->down = ['tok-line-1'];
    deskSweep('2026-11-03 13:20:00');
    expect($this->sent)->toBe([]);
    expect(deskRows('whatsapp_group_alerts')->sole()->status)->toBe('PENDING');

    $this->down = [];
    deskSweep('2026-11-03 13:21:00');
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-line-1', 'to' => '201111111111@s.whatsapp.net']);
});

it('keeps a group the Super Admin linked on the academy\'s own number', function () {
    deskSender();
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('whatsapp_groups')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'jid' => '100-1@g.us', 'name' => 'Office', 'kind' => 'STAFF',
        'events' => json_encode(['SESSION_NOT_MARKED']), 'event_since' => json_encode(['SESSION_NOT_MARKED' => '2026-11-03T12:00:00+00:00']),
    ]);
    $this->clearTenantContext();

    deskLesson('2026-11-03 13:01:00+00');
    deskSweep('2026-11-03 13:20:00');

    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-own', 'to' => '100-1@g.us']);
    expect(deskRows('whatsapp_group_alerts')->sole()->send_line_id)->toBeNull();
});

it('edits what a destination hears without replaying the past, tests it, and removes it', function () {
    $line = deskSender();
    $this->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => $line])->assertOk();
    $id = $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '200-2@g.us', 'events' => ['SESSION_NOT_MARKED'], 'notices' => []])->assertCreated()->json('target.id');

    Carbon::setTestNow('2026-11-03 14:00:00');
    $this->patchJson("/api/whatsapp-desks/targets/{$id}", ['events' => ['SESSION_NOT_MARKED', 'REPORT_OVERDUE'], 'notices' => ['LINE_DOWN'], 'is_active' => true])
        ->assertOk()->assertJsonPath('target.events', ['SESSION_NOT_MARKED', 'REPORT_OVERDUE'])->assertJsonPath('target.notices', ['LINE_DOWN']);
    $since = json_decode((string) deskRows('whatsapp_groups')->sole()->event_since, true);
    expect(substr($since['SESSION_NOT_MARKED'], 11, 2))->toBe('13')->and(substr($since['REPORT_OVERDUE'], 11, 2))->toBe('14');

    $this->postJson("/api/whatsapp-desks/targets/{$id}/test")->assertOk();
    expect($this->sent[0])->toMatchArray(['token' => 'tok-line-1', 'to' => '200-2@g.us']);

    $this->deleteJson("/api/whatsapp-desks/targets/{$id}")->assertOk();
    expect(deskRows('whatsapp_groups'))->toHaveCount(0);
});

// ── the sales desk: trial lessons ────────────────────────────────────────────

it('reminds the family and the teacher of a trial lesson privately, from the sales desk\'s number', function () {
    $line = deskSender('رقم المبيعات');
    $this->putJson('/api/whatsapp-desks/SALES', [
        'send_line_id' => $line,
        'trial' => ['enabled' => true, 'lead_minutes' => 30, 'at_start' => true, 'parent' => true, 'teacher' => true],
    ])->assertOk();
    deskTrial('2026-11-03 13:20:00+00');

    deskSweep('2026-11-03 13:00:00');

    expect($this->sent)->toHaveCount(2);
    expect(array_column($this->sent, 'token'))->toBe(['tok-line-1', 'tok-line-1']);
    expect(collect($this->sent)->pluck('to')->sort()->values()->all())->toBe(['+201000000009', '+201000000077']);

    // At its start, once more; and nothing twice.
    deskSweep('2026-11-03 13:20:00');
    deskSweep('2026-11-03 13:21:00');
    expect($this->sent)->toHaveCount(4);
});

it('announces a trial in its own WhatsApp group instead, when it has one', function () {
    $line = deskSender('رقم المبيعات');
    $this->putJson('/api/whatsapp-desks/SALES', [
        'send_line_id' => $line,
        'trial' => ['enabled' => true, 'lead_minutes' => 30, 'at_start' => false, 'parent' => true, 'teacher' => true],
    ])->assertOk();
    $trial = deskTrial('2026-11-03 13:20:00+00');

    $this->getJson('/api/whatsapp-desks/trials')->assertOk()->assertJsonPath('trials.0.student', 'Sara Prospect')->assertJsonPath('trials.0.group_jid', null);
    $this->putJson("/api/whatsapp-desks/trials/{$trial}/group", ['jid' => '100-1@g.us'])->assertStatus(422); // the sales number is not in it
    $this->putJson("/api/whatsapp-desks/trials/{$trial}/group", ['jid' => '400-4@g.us'])->assertOk();
    $this->getJson('/api/whatsapp-desks/trials')->assertOk()->assertJsonPath('trials.0.group_name', 'Trial: Sara');

    deskSweep('2026-11-03 13:00:00');

    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-line-1', 'to' => '400-4@g.us']);
});

it('sends no trial reminder while the desk has them off', function () {
    deskTrial('2026-11-03 13:20:00+00');
    deskSweep('2026-11-03 13:00:00');

    expect($this->sent)->toBe([]);
    expect(deskRows('whatsapp_group_alerts'))->toHaveCount(0);
});

// ── read-only numbers of supervision and payments ────────────────────────────

it('reads a supervision number without opening a lead, and tells the desk who is waiting', function () {
    $line = deskSender('رقم الإشراف');
    $this->putJson('/api/whatsapp-desks/SUPERVISION', ['send_line_id' => $line])->assertOk();
    $this->postJson('/api/whatsapp-desks/SUPERVISION/targets', ['type' => 'group', 'jid' => '200-2@g.us', 'events' => [], 'notices' => ['WAITING']])->assertCreated();

    $read = $this->postJson('/api/whatsapp-desks/numbers', ['kind' => 'READ', 'name' => 'موبايل الإشراف', 'desk' => 'SUPERVISION'])->assertCreated()->json('id');
    $this->postJson("/api/whatsapp-desks/numbers/READ/{$read}/connect")->assertOk();
    expect($this->created[1])->toMatchArray(['lineId' => $read])->not->toHaveKey('send');
    deskHook($this->academy, 'connection.update', ['lineId' => $read, 'state' => 'CONNECTED', 'phoneJid' => '201000000055@s.whatsapp.net'], 'desk-sess-2');
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('crm_inbox_lines')->where('id', $read)->update(['created_at' => '2026-11-03 12:00:00+00']);
    $this->clearTenantContext();

    // A stranger and the academy's own teacher both write; nobody answers.
    foreach ([['201999999999', 'ولي أمر'], ['201000000077', 'Mona']] as $i => [$phone, $name]) {
        deskHook($this->academy, 'chat.message', [
            'lineId' => $read, 'msgId' => 'SUP-'.$i, 'fromMe' => false, 'phone' => $phone, 'lid' => null, 'name' => $name,
            'kind' => 'text', 'text' => 'السلام عليكم', 'sentAt' => '2026-11-03T13:00:00Z',
        ], 'desk-sess-2');
    }
    expect(deskRows('crm_leads'))->toHaveCount(0);
    expect(deskRows('crm_chats')->pluck('known_as')->sort()->values()->all())->toBe([null, 'TEACHER']);

    Carbon::setTestNow('2026-11-03 13:20:00');
    $this->clearTenantContext();
    app(InboxAlerts::class)->sweep(CarbonImmutable::parse('2026-11-03 13:20:00+00'));
    Sanctum::actingAs($this->owner);

    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-line-1', 'to' => '200-2@g.us']);
    expect($this->sent[0]['text'])->toContain('*رسائل مستنية رد*')->toContain('الإشراف')->toContain('ولي أمر')->toContain('Mona');

    $home = $this->getJson('/api/whatsapp-desks')->assertOk()->json();
    expect(collect($home['numbers'])->firstWhere('kind', 'READ'))->toMatchArray(['desk' => 'SUPERVISION', 'status' => 'CONNECTED', 'waiting' => 2]);
    expect(collect($home['desks'])->firstWhere('desk', 'SUPERVISION')['waiting'])->toHaveCount(2);
});

it('sets how long somebody may wait and the working hours, and leaves the sales page\'s own choices alone', function () {
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('crm_settings')->upsert([['academy_id' => $this->academy, 'delays' => '{}', 'inbox' => json_encode(['ai' => false, 'keep_days' => 45])]], ['academy_id'], ['inbox']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    $body = ['reply_minutes' => 20, 'escalate_minutes' => 90, 'from' => '09:00', 'to' => '21:00', 'alerts' => true, 'report' => false, 'report_time' => '21:30'];
    $saved = $this->putJson('/api/whatsapp-desks/reading', $body)->assertOk()->json('reading');
    expect($saved)->toEqual($body + ['all_day' => false]);
    $this->getJson('/api/whatsapp-desks')->assertOk()->assertJsonPath('reading.reply_minutes', 20)->assertJsonPath('reading.report', false);

    $this->enterAcademyAsSuperAdmin($this->academy);
    $all = Inbox::settings($this->academy);
    $this->clearTenantContext();
    expect($all)->toMatchArray(['reply_minutes' => 20, 'to' => '21:00', 'ai' => false, 'keep_days' => 45, 'auto_lead' => true]);

    $this->putJson('/api/whatsapp-desks/reading', ['escalate_minutes' => 10] + $body)->assertStatus(422);

    // The desks never close: the hours stay as the daytime, and a save that does not speak of it keeps it.
    $this->putJson('/api/whatsapp-desks/reading', ['all_day' => true] + $body)->assertOk()->assertJsonPath('reading.all_day', true)->assertJsonPath('reading.from', '09:00');
    $this->putJson('/api/whatsapp-desks/reading', $body)->assertOk()->assertJsonPath('reading.all_day', true);
    $this->putJson('/api/whatsapp-desks/reading', ['all_day' => 'yes please'] + $body)->assertStatus(422);
    $this->putJson('/api/whatsapp-desks/reading', ['all_day' => false] + $body)->assertOk()->assertJsonPath('reading.all_day', false);
});

// ── the sales desk: late follow-ups ──────────────────────────────────────────

it('tells a rep privately about her own late leads, and the desk\'s group about all of them', function () {
    deskSwitch($this->academy, true);
    $line = deskSender('رقم المبيعات');
    $this->putJson('/api/whatsapp-desks/SALES', ['send_line_id' => $line])->assertOk();
    $mai = $this->makeUser($this->academy, 'CUSTOMER_SERVICE', ['email' => 'mai-desks@test.local', 'full_name' => 'Mai']);
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('users')->where('id', $mai->id)->update(['phone' => '+201222222222']);
    $this->clearTenantContext();

    $this->postJson('/api/whatsapp-desks/SALES/targets', ['type' => 'group', 'jid' => '200-2@g.us', 'events' => [], 'notices' => ['FOLLOWUPS']])->assertCreated();
    $this->postJson('/api/whatsapp-desks/SALES/targets', ['type' => 'person', 'user_id' => $mai->id, 'events' => [], 'notices' => ['FOLLOWUPS']])
        ->assertCreated()->assertJsonPath('target.phone', '+201222222222')->assertJsonPath('target.name', 'Mai');

    $this->enterAcademyAsSuperAdmin($this->academy);
    foreach ([['ليد مي', $mai->id], ['ليد تاني', null]] as [$name, $assignee]) {
        DB::table('crm_leads')->insert([
            'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'full_name' => $name, 'whatsapp_phone' => '+2010'.random_int(10000000, 99999999),
            'source' => 'WHATSAPP', 'status' => 'NEW', 'assignee_id' => $assignee, 'follow_up_at' => '2026-11-02', 'next_action' => 'CONTACT',
        ]);
    }
    $out = app(LeadReminders::class)->sendNow($this->academy, CarbonImmutable::now());
    $this->clearTenantContext();

    expect($out['sent'])->toBe(2);
    $byTo = collect($this->sent)->keyBy('to');
    expect($byTo['200-2@g.us'])->token->toBe('tok-line-1');
    expect($byTo['200-2@g.us']['text'])->toContain('ليد مي')->toContain('ليد تاني');
    expect($byTo['201222222222@s.whatsapp.net']['text'])->toContain('ليد مي')->not->toContain('ليد تاني');
});

// ── everybody else ───────────────────────────────────────────────────────────

it('changes nothing for an academy without the feature', function () {
    deskSwitch($this->academy, false);
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('whatsapp_groups')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'jid' => '100-1@g.us', 'name' => 'Office', 'kind' => 'STAFF',
        'events' => json_encode(['SESSION_NOT_MARKED']), 'event_since' => json_encode(['SESSION_NOT_MARKED' => '2026-11-03T12:00:00+00:00']),
    ]);
    $this->clearTenantContext();
    deskTrial('2026-11-03 13:20:00+00');
    deskLesson('2026-11-03 13:01:00+00');

    deskSweep('2026-11-03 13:20:00');
    deskSend('TYPE1_BILLING');

    expect(array_column($this->sent, 'token'))->toBe(['tok-own', 'tok-own']);
    expect($this->sent[0]['to'])->toBe('100-1@g.us');
    expect(deskRows('whatsapp_group_alerts')->sole()->send_line_id)->toBeNull();
});
