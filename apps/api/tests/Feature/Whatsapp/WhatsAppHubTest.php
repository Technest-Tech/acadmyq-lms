<?php

declare(strict_types=1);

use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\ModuleBilling;
use App\Services\Whatsapp\GroupAlerts;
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
 * The WhatsApp page of an academy with desks (`whatsapp.desks`): each desk's jobs as one switch
 * each, a wait limit of its own per desk, the one daily report, the list of what went out, and the
 * owner's word on a conversation that waits. Under test: a switch changes exactly what the engines
 * obey, and nothing here moves an academy that has not asked for it.
 * The clock starts at 15:00 in Cairo (13:00 UTC); the desks work 10:00–22:00.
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
    hubSwitch(true);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-hub@test.local', 'full_name' => 'Ahmed']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ms Noor', 'phone' => '+201000000077']);
    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'Um Yusuf', 'whatsapp_phone' => '+201001112223']);
    $this->yusuf = $this->createStudent($this->academy, $this->parent, ['full_name' => 'Yusuf']);

    $this->sent = [];    // every message handed to the gateway: token, to, text
    $this->created = []; // sessions the gateway was asked to make
    $token = fn (HttpRequest $r): string => str_replace('Bearer ', '', (string) ($r->header('Authorization')[0] ?? ''));
    Http::fake([
        'gateway.test/sessions' => function (HttpRequest $r) {
            $this->created = [...$this->created, $r->data()];
            $n = count($this->created);

            return Http::response(['sessionId' => 'hub-sess-'.$n, 'token' => ($r['send'] ?? false) ? 'tok-line-'.$n : null], 201);
        },
        'gateway.test/sessions/*/qr' => Http::response(['state' => 'qr', 'qr' => 'data:image/png;base64,QR'], 200),
        'gateway.test/sessions/*/status' => Http::response(['state' => 'connected', 'phoneJid' => '201555000111@s.whatsapp.net', 'lastConnectedAt' => '2026-11-01T08:00:00Z'], 200),
        'gateway.test/sessions/*' => Http::response(['ok' => true], 200),
        '*/api/status' => fn (HttpRequest $r) => Http::response([
            'status' => 'CONNECTED', 'queueDepth' => 0, 'sentToday' => $token($r) === 'tok-own' ? 8 : 38, 'dailyCap' => 200,
        ], 200),
        '*/api/groups' => Http::response(['groups' => [
            ['id' => '200-2@g.us', 'subject' => 'جروب الإشراف', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
            ['id' => '300-3@g.us', 'subject' => 'جروب المبيعات', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
            ['id' => '400-4@g.us', 'subject' => 'جروب المدفوعات', 'size' => 4, 'announce' => false, 'isAdmin' => true, 'canSend' => true],
        ]], 200),
        '*/api/messages/*' => Http::response(['state' => 'sent'], 200),
        '*/api/send-message' => function (HttpRequest $r) use ($token) {
            $this->sent = [...$this->sent, ['token' => $token($r), 'to' => (string) $r['to'], 'text' => (string) $r['text']]];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
    ]);
    Sanctum::actingAs($this->owner);
});

afterEach(fn () => Carbon::setTestNow());

function hubSwitch(bool $on, array $more = []): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    app(ModuleBilling::class)->setDisabledFeatures(test()->academy, 'WHATSAPP', [], $on ? ['whatsapp.desks', ...$more] : $more);
    test()->clearTenantContext();
}

function hubHook(string $event, array $data, string $sessionId): void
{
    test()->clearTenantContext();
    $body = json_encode(['event' => $event, 'academyId' => test()->academy, 'sessionId' => $sessionId, 'data' => $data]);
    test()->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
    ], $body)->assertOk();
    Sanctum::actingAs(test()->owner);
}

/** A desk's group, hearing what is given. */
function hubGroup(string $desk, string $jid, array $events = [], array $notices = []): string
{
    return test()->postJson("/api/whatsapp-desks/{$desk}/targets", ['type' => 'group', 'jid' => $jid, 'events' => $events, 'notices' => $notices])->assertCreated()->json('target.id');
}

/** A read-only number of a desk, linked before the test's day. @return array{0: string, 1: string} */
function hubRead(string $desk, string $name): array
{
    $id = test()->postJson('/api/whatsapp-desks/numbers', ['kind' => 'READ', 'name' => $name, 'desk' => $desk])->assertCreated()->json('id');
    test()->postJson("/api/whatsapp-desks/numbers/READ/{$id}/connect")->assertOk();
    $session = 'hub-sess-'.count(test()->created);
    hubHook('connection.update', ['lineId' => $id, 'state' => 'CONNECTED', 'phoneJid' => '20100000005'.count(test()->created).'@s.whatsapp.net'], $session);
    test()->enterAcademyAsSuperAdmin(test()->academy);
    DB::table('crm_inbox_lines')->where('id', $id)->update(['created_at' => '2026-11-01 00:00:00+00']);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return [$id, $session];
}

function hubSays(array $on, string $phone, string $text, string $id, string $at, bool $ours = false): void
{
    hubHook('chat.message', [
        'lineId' => $on[0], 'msgId' => $id, 'fromMe' => $ours, 'phone' => $phone, 'lid' => null, 'name' => $ours ? null : 'Parent '.substr($phone, -4),
        'kind' => 'text', 'text' => $text, 'sentAt' => $at,
    ], $on[1]);
}

function hubSweep(string $at): array
{
    Carbon::setTestNow($at);
    test()->clearTenantContext();
    $done = app(InboxAlerts::class)->sweep(CarbonImmutable::parse($at.'+00'));
    Sanctum::actingAs(test()->owner);

    return $done[test()->academy] ?? [];
}

function hubRows(string $table, array $where = []): Collection
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    $rows = DB::table($table)->where('academy_id', test()->academy)->where($where)->get();
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);

    return $rows;
}

function hubJob(string $desk, string $job, array $body): TestResponse
{
    return test()->putJson("/api/whatsapp-desks/{$desk}/jobs/{$job}", $body);
}

function hubInbox(array $values): void
{
    test()->enterAcademyAsSuperAdmin(test()->academy);
    DB::table('crm_settings')->upsert([['academy_id' => test()->academy, 'delays' => '{}', 'inbox' => json_encode($values)]], ['academy_id'], ['inbox']);
    test()->clearTenantContext();
    Sanctum::actingAs(test()->owner);
}

// ── who may open it ──────────────────────────────────────────────────────────

it('is the owner\'s page, and only where the desks are switched on', function () {
    $hub = $this->getJson('/api/whatsapp-desks/hub')->assertOk()->json();
    expect(array_keys($hub['jobs']))->toBe(['SALES', 'SUPERVISION', 'PAYMENTS'])
        ->and($hub['jobs']['SUPERVISION']['marks'])->toMatchArray(['on' => false, 'hears' => []])
        // A Quran academy is not offered the alerts only a centre has anything to say with.
        ->and($hub['jobs']['SUPERVISION']['marks']['choices'])->toBe(['SESSION_NOT_MARKED', 'REPORT_OVERDUE'])
        ->and($hub['jobs']['PAYMENTS']['bills']['on'])->toBeFalse()
        ->and($hub['daily'])->toMatchArray(['enabled' => false, 'time' => '21:00', 'target_id' => null])
        ->and($hub['timezone'])->toBe('Africa/Cairo')
        ->and($hub['log'])->toBe(['SALES' => [], 'SUPERVISION' => [], 'PAYMENTS' => []]);

    Sanctum::actingAs($this->makeUser($this->academy, 'SUPERVISOR', ['email' => 'sup-hub@test.local']));
    $this->getJson('/api/whatsapp-desks/hub')->assertForbidden();
    hubJob('SUPERVISION', 'marks', ['on' => true])->assertForbidden();

    hubSwitch(false);
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/whatsapp-desks/hub')->assertStatus(402);
    $this->putJson('/api/whatsapp-desks/daily', [])->assertStatus(402);
});

// ── jobs ─────────────────────────────────────────────────────────────────────

it('switches a job on for the desk\'s group with its timings, and off again without touching what else the group hears', function () {
    // No group yet: there is nobody to tell.
    hubJob('SUPERVISION', 'marks', ['on' => true])->assertStatus(422);

    $group = hubGroup('SUPERVISION', '200-2@g.us', ['SESSION_STARTED']);
    $jobs = hubJob('SUPERVISION', 'marks', ['on' => true, 'not_marked_after_minutes' => 30, 'report_overdue_hours' => 6])->assertOk()->json('jobs.SUPERVISION.marks');
    expect($jobs)->toMatchArray(['on' => true, 'events' => ['SESSION_NOT_MARKED', 'REPORT_OVERDUE'], 'not_marked_after_minutes' => 30, 'report_overdue_hours' => 6, 'hears' => ['جروب الإشراف']]);
    $row = hubRows('whatsapp_groups', ['id' => $group])->sole();
    expect(json_decode($row->events, true))->toBe(['SESSION_STARTED', 'SESSION_NOT_MARKED', 'REPORT_OVERDUE'])
        // Switched on now: it tells of what happens from now, never of the past.
        ->and(json_decode($row->event_since, true)['SESSION_NOT_MARKED'])->toStartWith('2026-11-03T13:00:00');

    // It really is what the alerts engine obeys: a lesson nobody marked reaches the group.
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('sessions')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $this->yusuf, 'teacher_id' => $this->teacher,
        'occurrence_local_date' => '2026-11-03', 'scheduled_at_utc' => '2026-11-03 13:05:00+00', 'duration_minutes' => 30, 'status' => 'SCHEDULED',
    ]);
    $this->clearTenantContext();
    Carbon::setTestNow('2026-11-03 13:40:00');
    app(GroupAlerts::class)->runForAcademy($this->academy, CarbonImmutable::parse('2026-11-03 13:40:00+00'));
    Sanctum::actingAs($this->owner);
    expect(collect($this->sent)->where('to', '200-2@g.us'))->toHaveCount(1);
    expect($this->getJson('/api/whatsapp-desks/hub')->json('log.SUPERVISION.0'))->toMatchArray(['kind' => 'SESSION_NOT_MARKED', 'to' => 'جروب الإشراف', 'about' => 'Yusuf']);

    // One of the two only, then off: the lesson-start alert the owner ticked by hand stays.
    expect(hubJob('SUPERVISION', 'marks', ['on' => true, 'events' => ['REPORT_OVERDUE']])->assertOk()->json('jobs.SUPERVISION.marks.events'))->toBe(['REPORT_OVERDUE']);
    expect(hubJob('SUPERVISION', 'marks', ['on' => false])->assertOk()->json('jobs.SUPERVISION.marks.on'))->toBeFalse();
    expect(json_decode(hubRows('whatsapp_groups', ['id' => $group])->sole()->events, true))->toBe(['SESSION_STARTED']);

    hubJob('SUPERVISION', 'money', ['on' => true])->assertNotFound();
    hubJob('SUPERVISION', 'marks', ['on' => true, 'not_marked_after_minutes' => 0])->assertStatus(422);
});

it('gives each desk its own wait limit, and leaves the others on the shared one', function () {
    hubInbox(['ai' => false, 'report' => false, 'reply_minutes' => 15, 'escalate_minutes' => 60]);
    hubGroup('SUPERVISION', '200-2@g.us');
    hubGroup('PAYMENTS', '400-4@g.us', [], ['WAITING']);
    $sup = hubRead('SUPERVISION', 'موبايل الإشراف');
    $pay = hubRead('PAYMENTS', 'موبايل المدفوعات');

    $late = hubJob('SUPERVISION', 'late', ['on' => true, 'reply_minutes' => 5, 'escalate_minutes' => 20])->assertOk()->json('jobs');
    expect($late['SUPERVISION']['late'])->toMatchArray(['on' => true, 'reply_minutes' => 5, 'escalate_minutes' => 20, 'hears' => ['جروب الإشراف']])
        ->and($late['PAYMENTS']['late'])->toMatchArray(['on' => true, 'reply_minutes' => 15, 'escalate_minutes' => 60]);
    hubJob('SUPERVISION', 'late', ['on' => true, 'reply_minutes' => 30, 'escalate_minutes' => 10])->assertStatus(422);

    hubSays($sup, '201999999991', 'السلام عليكم', 'S1', '2026-11-03T13:00:00Z');
    hubSays($pay, '201999999992', 'السلام عليكم', 'P1', '2026-11-03T13:00:00Z');

    // Seven minutes on: past supervision's five, not yet payments' fifteen.
    hubSweep('2026-11-03 13:07:00');
    expect(array_column($this->sent, 'to'))->toBe(['200-2@g.us']);
    hubSweep('2026-11-03 13:16:00');
    expect(array_column($this->sent, 'to'))->toBe(['200-2@g.us', '400-4@g.us']);
    // Supervision's second and last word at twenty minutes; payments' is not until sixty.
    hubSweep('2026-11-03 13:21:00');
    expect(array_column($this->sent, 'to'))->toBe(['200-2@g.us', '400-4@g.us', '200-2@g.us']);

    // Off for one desk: its next wait is not announced, the other desk's still is.
    hubJob('PAYMENTS', 'late', ['on' => false])->assertOk()->assertJsonPath('jobs.PAYMENTS.late.on', false);
    hubSays($pay, '201999999993', 'حد موجود؟', 'P2', '2026-11-03T13:22:00Z');
    hubSays($sup, '201999999994', 'حد موجود؟', 'S2', '2026-11-03T13:22:00Z');
    $before = count($this->sent);
    hubSweep('2026-11-03 13:40:00');
    expect(array_unique(array_column(array_slice($this->sent, $before), 'to')))->toBe(['200-2@g.us']);

    expect(collect($this->getJson('/api/whatsapp-desks/hub')->json('log.SUPERVISION'))->pluck('kind')->unique()->values()->all())->toBe(['WAITING']);
});

it('switches the late follow-ups from here and keeps the sales page\'s own group', function () {
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('crm_settings')->upsert([['academy_id' => $this->academy, 'delays' => '{}', 'reminders' => json_encode(['enabled' => false, 'times' => ['09:00'], 'group_jid' => '999-9@g.us', 'group_name' => 'Sales all'])]], ['academy_id'], ['reminders']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    $state = hubJob('SALES', 'followups', ['on' => true, 'times' => ['17:00', '12:00']])->assertOk()->json('jobs.SALES.followups');
    expect($state)->toMatchArray(['on' => true, 'times' => ['12:00', '17:00'], 'hears' => ['Sales all']]);
    expect(json_decode(hubRows('crm_settings')->sole()->reminders, true))->toEqual(['enabled' => true, 'times' => ['12:00', '17:00'], 'group_jid' => '999-9@g.us', 'group_name' => 'Sales all']);
    expect(hubJob('SALES', 'followups', ['on' => false])->assertOk()->json('jobs.SALES.followups'))->toMatchArray(['on' => false, 'times' => ['12:00', '17:00']]);
});

it('switches the reading of transfers and the monthly bill message', function () {
    $group = hubGroup('PAYMENTS', '400-4@g.us');
    expect(hubJob('PAYMENTS', 'claims', ['on' => true, 'mode' => 'ASK'])->assertOk()->json('jobs.PAYMENTS.claims'))->toMatchArray(['on' => true, 'mode' => 'ASK', 'hears' => ['جروب المدفوعات']]);
    expect(json_decode(hubRows('whatsapp_groups', ['id' => $group])->sole()->desk_events, true))->toBe(['WA_PAYMENTS']);
    // The mode stays when only the switch moves, and so does the desk's sending number.
    expect(hubJob('PAYMENTS', 'claims', ['on' => false])->assertOk()->json('jobs.PAYMENTS.claims'))->toMatchArray(['on' => false, 'mode' => 'ASK']);

    expect(hubJob('PAYMENTS', 'bills', ['on' => true])->assertOk()->json('jobs.PAYMENTS.bills.on'))->toBeTrue();
    $settings = hubRows('academy_automation_settings')->sole();
    // The academy's own number is still linked as it was.
    expect((bool) $settings->type1_billing_enabled)->toBeTrue()->and($settings->wa_session_id)->not->toBeNull()->and($settings->wasender_token)->not->toBeNull();

    $money = hubJob('PAYMENTS', 'money', ['on' => true, 'events' => ['PAYMENT_RECEIVED', 'PACKAGE_LOW'], 'payment_reminder_days' => 3])->assertOk()->json('jobs.PAYMENTS.money');
    expect($money)->toMatchArray(['on' => true, 'events' => ['PAYMENT_RECEIVED', 'PACKAGE_LOW'], 'payment_reminder_days' => 3]);
});

// ── the one daily report ─────────────────────────────────────────────────────

it('sends the whole day in one message at its hour, once, in place of each desk\'s own report', function () {
    hubInbox(['ai' => false, 'alerts' => false, 'report' => true, 'report_time' => '18:00']);
    $group = hubGroup('SUPERVISION', '200-2@g.us', [], ['DAILY_REPORT', 'WATCH']);
    $sup = hubRead('SUPERVISION', 'موبايل الإشراف');
    hubSays($sup, '201999999991', 'السلام عليكم', 'S1', '2026-11-03T12:00:00Z');
    hubSays($sup, '201999999991', 'وعليكم السلام', 'S2', '2026-11-03T12:10:00Z', ours: true);
    hubSays($sup, '201999999995', 'ممكن رابط الحصة؟', 'S3', '2026-11-03T12:30:00Z');

    $this->enterAcademyAsSuperAdmin($this->academy);
    foreach ([['11:00', 'ATTENDED'], ['11:30', 'ABSENT_UNEXCUSED'], ['12:00', 'SCHEDULED'], ['20:00', 'SCHEDULED']] as [$at, $status]) {
        DB::table('sessions')->insert([
            'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $this->yusuf, 'teacher_id' => $this->teacher,
            'occurrence_local_date' => '2026-11-03', 'scheduled_at_utc' => "2026-11-03 {$at}:00+00", 'duration_minutes' => 30, 'status' => $status,
        ]);
    }
    $bill = fn (array $over): array => $over + [
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $this->yusuf,
        'period_year' => 2026, 'period_month' => 10, 'status' => 'CLOSED', 'total_minor' => 45000, 'amount_paid_minor' => 0, 'currency' => 'EGP',
        'closed_at' => '2026-11-01 00:00:00+00', 'public_token' => Str::random(24),
    ];
    $paid = $bill(['period_month' => 9]);
    DB::table('invoices')->insert([$paid, $bill([])]);
    DB::table('invoices')->where('id', $paid['id'])->update(['amount_paid_minor' => 45000, 'status' => 'PAID']);
    // The database stamps the payment with the real day; the test's day is in November.
    DB::table('invoice_payment_events')->where('invoice_id', $paid['id'])->update(['occurred_at' => '2026-11-03 12:00:00+00']);
    DB::table('whatsapp_findings')->insert([
        'id' => (string) Str::uuid7(), 'academy_id' => $this->academy, 'desk' => 'SUPERVISION', 'source' => 'CHAT', 'kind' => 'COMPLAINT', 'severity' => 'HIGH', 'status' => 'OPEN',
        'chat_id' => (string) Str::uuid(), 'title' => 'شكوى لم يُرَدّ عليها', 'evidence' => '…', 'contact' => 'والد عمر', 'day' => '2026-11-03', 'notified_at' => '2026-11-03 12:00:00+00',
    ]);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    $this->putJson('/api/whatsapp-desks/daily', ['enabled' => true, 'time' => '18:00', 'target_id' => null, 'phone' => null, 'parts' => ['lessons']])->assertStatus(422);
    $this->putJson('/api/whatsapp-desks/daily', ['enabled' => true, 'time' => '18:00', 'target_id' => (string) Str::uuid(), 'phone' => null, 'parts' => ['lessons']])->assertStatus(422);
    $daily = ['enabled' => true, 'time' => '18:00', 'target_id' => $group, 'phone' => null, 'parts' => ['lessons', 'money', 'replies', 'notes']];
    $this->putJson('/api/whatsapp-desks/daily', $daily)->assertOk()->assertJsonPath('daily', $daily);

    // Before its hour (17:59 in Cairo): nothing.
    expect(hubSweep('2026-11-03 15:59:00'))->toBe([]);
    expect($this->sent)->toBe([]);

    hubSweep('2026-11-03 16:02:00');
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-own', 'to' => '200-2@g.us']);
    expect($this->sent[0]['text'])
        ->toContain('تقرير اليوم')
        ->toContain('*الحصص (4)*')->toContain('حضر 1')->toContain('غياب 1')->toContain('انتهت ولم تُسجَّل 1')->toContain('لم تبدأ بعد 1')->toContain('Yusuf مع Ms Noor')
        ->toContain('دُفع اليوم: 450 EGP (على 1 فاتورة)')->toContain('متأخر: 450 EGP (على 1 فاتورة)')
        ->toContain('موبايل الإشراف: رُدّ على 1 من 2، المتوسط 10 د، ينتظرون الآن 1')
        ->toContain('ملاحظات المراجعة (1 مفتوحة، 1 اليوم)')->toContain('الإشراف: شكوى لم يُرَدّ عليها (مهمة)')
        // Neither the desk's own day report nor the review's digest went out beside it.
        ->not->toContain('تقرير واتساب');

    // Once a day, whatever the sweeps.
    hubSweep('2026-11-03 16:03:00');
    hubSweep('2026-11-03 16:40:00');
    expect($this->sent)->toHaveCount(1);
    $log = $this->getJson('/api/whatsapp-desks/hub')->json('log.SUPERVISION');
    expect($log[0])->toMatchArray(['kind' => 'DAILY', 'to' => 'جروب الإشراف', 'status' => 'SENT']);
    // The important note that went out on its own earlier is in the list too.
    expect(collect($log)->firstWhere('kind', 'WATCH'))->toMatchArray(['to' => 'جروب الإشراف', 'about' => 'شكوى لم يُرَدّ عليها', 'at' => '2026-11-03T12:00:00Z']);

    // The sales page saving its own choices does not lose the report.
    $this->enterAcademyAsSuperAdmin($this->academy);
    $settings = Inbox::settings($this->academy);
    Inbox::saveSettings($this->academy, ['keep_days' => 45] + $settings);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/whatsapp-desks/hub')->assertOk()->assertJsonPath('daily', $daily);
});

it('writes the report to a number typed for it, from whichever number is linked, and stays silent when switched off', function () {
    hubInbox(['ai' => false, 'alerts' => false, 'report' => true, 'report_time' => '18:00']);
    hubGroup('SUPERVISION', '200-2@g.us', [], ['DAILY_REPORT']);
    hubRead('SUPERVISION', 'موبايل الإشراف');
    $this->putJson('/api/whatsapp-desks/daily', ['enabled' => true, 'time' => '18:00', 'target_id' => null, 'phone' => '+201111111111', 'parts' => ['lessons', 'money']])->assertOk();

    hubSweep('2026-11-03 16:01:00');
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0])->toMatchArray(['token' => 'tok-own', 'to' => '201111111111@s.whatsapp.net']);
    expect($this->sent[0]['text'])->toContain('لا توجد حصص اليوم.')->toContain('لم تُسجَّل مدفوعات اليوم.')->not->toContain('سرعة الرد');

    // Switched off, the next day is silent: and the old per-desk report does not come back by itself.
    $this->putJson('/api/whatsapp-desks/daily', ['enabled' => false, 'time' => '18:00', 'target_id' => null, 'phone' => '+201111111111', 'parts' => ['lessons']])->assertOk();
    hubSweep('2026-11-04 16:01:00');
    expect($this->sent)->toHaveCount(1);
});

// ── what waits for the owner ─────────────────────────────────────────────────

it('lets the owner read a waiting conversation, say it is answered, and take that back', function () {
    $sup = hubRead('SUPERVISION', 'موبايل الإشراف');
    hubSays($sup, '201999999991', 'ممكن رابط الحصة؟', 'S1', '2026-11-03T12:30:00Z');
    $chat = hubRows('crm_chats')->sole();
    expect($chat->waiting_since)->not->toBeNull();

    $this->getJson("/api/whatsapp-desks/chats/{$chat->id}")->assertOk()->assertJsonPath('messages.0.body', 'ممكن رابط الحصة؟')->assertJsonPath('messages.0.from_me', false);
    $before = $this->postJson("/api/whatsapp-desks/chats/{$chat->id}/settle")->assertOk()->json('before');
    expect($before)->toBeNull()->and(hubRows('crm_chats')->sole()->waiting_since)->toBeNull();
    expect(collect($this->getJson('/api/whatsapp-desks')->json('desks'))->firstWhere('desk', 'SUPERVISION')['waiting'])->toBe([]);

    $this->postJson("/api/whatsapp-desks/chats/{$chat->id}/reopen", ['before' => $before])->assertOk();
    expect(CarbonImmutable::parse(hubRows('crm_chats')->sole()->waiting_since)->utc()->format('H:i'))->toBe('12:30');

    $this->getJson('/api/whatsapp-desks/chats/'.Str::uuid())->assertNotFound();
});

it('puts a payment set aside by mistake back in the list', function () {
    $this->enterAcademyAsSuperAdmin($this->academy);
    $id = (string) Str::uuid7();
    DB::table('whatsapp_payment_claims')->insert([
        'id' => $id, 'academy_id' => $this->academy, 'desk' => 'PAYMENTS', 'status' => 'REVIEW', 'reason' => 'UNKNOWN_PAYER',
        'contact_phone' => '+201999999991', 'amount_minor' => 60000, 'currency' => 'EGP', 'method' => 'WALLET', 'first_at' => '2026-11-03 12:00:00+00', 'last_at' => '2026-11-03 12:00:00+00',
    ]);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/whatsapp-desks/claims/{$id}/reopen")->assertNotFound(); // still waiting: nothing to take back
    $this->postJson("/api/whatsapp-desks/claims/{$id}/dismiss", ['done' => false])->assertOk();
    expect(hubRows('whatsapp_payment_claims')->sole()->status)->toBe('DISMISSED');
    $this->postJson("/api/whatsapp-desks/claims/{$id}/reopen")->assertOk();
    expect(hubRows('whatsapp_payment_claims')->sole())->toMatchArray(['status' => 'REVIEW', 'resolved_at' => null, 'resolved_by' => null]);
});

// ── the numbers ──────────────────────────────────────────────────────────────

it('asks the gateway what each sending number has sent today', function () {
    $line = $this->postJson('/api/whatsapp-desks/numbers', ['kind' => 'SEND', 'name' => 'رقم التذكيرات'])->assertCreated()->json('id');
    $this->postJson("/api/whatsapp-desks/numbers/SEND/{$line}/connect")->assertOk();
    hubHook('connection.update', ['lineId' => $line, 'state' => 'CONNECTED', 'phoneJid' => '201555000222:3@s.whatsapp.net'], 'hub-sess-1');

    $load = $this->getJson('/api/whatsapp-desks/load')->assertOk()->json();
    expect($load['own'])->toMatchArray(['state' => 'connected', 'last_connected_at' => '2026-11-01T08:00:00Z', 'load' => ['sent_today' => 8, 'daily_cap' => 200]])
        ->and($load['lines'][$line])->toBe(['sent_today' => 38, 'daily_cap' => 200]);

    // A number that dropped says since when.
    hubHook('connection.update', ['lineId' => $line, 'state' => 'DISCONNECTED'], 'hub-sess-1');
    $number = collect($this->getJson('/api/whatsapp-desks')->json('numbers'))->firstWhere('id', $line);
    expect($number['status'])->toBe('DISCONNECTED')->and($number['down_since'])->not->toBeNull();
    expect($this->getJson('/api/whatsapp-desks/load')->json('lines'))->toBe([]);
});
