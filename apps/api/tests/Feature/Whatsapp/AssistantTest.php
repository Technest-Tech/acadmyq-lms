<?php

declare(strict_types=1);

use App\Services\ModuleBilling;
use App\Services\Whatsapp\Assistant;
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
 * مساعد واتساب (`whatsapp.assistant`): the academy makes one group from the panel; its number posts
 * the day's summary there at the chosen hours and answers what is typed in it. The gateway is
 * faked; the clock is frozen at 13:00 UTC (15:00 in Cairo).
 */
beforeEach(function () {
    Carbon::setTestNow('2026-11-03 13:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: ['timezone' => 'Africa/Cairo'], modules: ['MANAGEMENT', 'WHATSAPP']);
    giveWhatsAppToken($this->academy, 'tok-A');
    assistantSwitch($this->academy, true);

    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Mona Teacher']);
    $this->omar = $this->createStudent($this->academy, overrides: ['full_name' => 'Omar Pupil']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-asst@test.local']);
    $this->clearTenantContext();

    $this->sent = [];
    $this->watched = null;
    $this->made = null;
    $this->sendStatus = 200;
    Http::fake([
        '*/api/groups' => function (HttpRequest $r) {
            $this->made = $r->data();

            return Http::response(['group' => ['id' => '999-9@g.us', 'subject' => $r['subject'], 'size' => 2, 'inviteLink' => 'https://chat.whatsapp.com/ABC']], 200);
        },
        '*/api/watched-groups' => function (HttpRequest $r) {
            $this->watched = $r['jids'];

            return Http::response(['jids' => $r['jids']], 200);
        },
        '*/api/send-message' => function (HttpRequest $r) {
            if ($this->sendStatus !== 200) {
                return Http::response(['error' => 'not_connected'], $this->sendStatus);
            }
            $this->sent[] = ['to' => $r['to'], 'text' => $r['text']];

            return Http::response(['data' => ['msgId' => 'wamid.'.count($this->sent)]], 200);
        },
    ]);
});

afterEach(fn () => Carbon::setTestNow());

function assistantSwitch(string $academyId, bool $on): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    app(ModuleBilling::class)->setDisabledFeatures($academyId, 'WHATSAPP', [], $on ? ['whatsapp.assistant'] : []);
    test()->clearTenantContext();
}

function assistantIn(string $academyId, callable $fn): mixed
{
    test()->enterAcademyAsSuperAdmin($academyId);
    $result = $fn();
    test()->clearTenantContext();

    return $result;
}

/** Link a group straight in the table (the route has its own test). */
function assistantGroup(string $academyId, array $over = []): void
{
    assistantIn($academyId, fn () => DB::table('whatsapp_assistants')->insert($over + [
        'academy_id' => $academyId, 'group_jid' => '999-9@g.us', 'group_name' => 'Daily', 'digest_times' => json_encode(['15:00']),
    ]));
}

function assistantLesson($test, string $utc, string $status = 'SCHEDULED'): void
{
    assistantIn($test->academy, fn () => DB::table('sessions')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $test->academy, 'student_id' => $test->omar, 'teacher_id' => $test->teacher,
        'scheduled_at_utc' => $utc, 'duration_minutes' => 30, 'status' => $status,
    ]));
}

function assistantTrial($test, string $utc, string $status, string $name): void
{
    assistantIn($test->academy, fn () => DB::table('trials')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $test->academy, 'lead_name' => $name, 'lead_whatsapp' => '+201000000009', 'teacher_id' => $test->teacher,
        'timezone' => 'Africa/Cairo', 'scheduled_at_utc' => $utc, 'duration_minutes' => 30, 'status' => $status,
    ]));
}

function assistantAsk($test, string $text, string $msgId = 'm1', array $over = []): int
{
    return assistantIn($test->academy, fn () => app(Assistant::class)->handleInbound($test->academy, $over + [
        'msgId' => $msgId, 'group' => '999-9@g.us', 'text' => $text, 'from' => '201000000001', 'name' => 'Ahmed',
        'sentAt' => CarbonImmutable::now()->toIso8601String(),
    ]));
}

it('makes the group from the panel, links it, listens in it and posts the menu', function () {
    Sanctum::actingAs($this->owner);

    $res = $this->postJson('/api/whatsapp-assistant/group', ['name' => 'ملخص الريان', 'members' => ['+20 100 123 4567', '00201112223334']])->assertCreated();

    expect($this->made)->toBe(['subject' => 'ملخص الريان', 'participants' => ['201001234567', '201112223334']]);
    expect($this->watched)->toBe(['999-9@g.us']);
    expect($res->json('assistant.group_name'))->toBe('ملخص الريان');
    expect($res->json('assistant.invite_link'))->toBe('https://chat.whatsapp.com/ABC');
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['to'])->toBe('999-9@g.us');
    expect($this->sent[0]['text'])->toContain('1️⃣ جدول حصص اليوم');

    // One group per academy.
    $this->postJson('/api/whatsapp-assistant/group', ['name' => 'Again', 'members' => ['201001234567']])->assertStatus(409);
});

it('refuses a number without its country code and makes nothing', function () {
    Sanctum::actingAs($this->owner);

    $this->postJson('/api/whatsapp-assistant/group', ['name' => 'G', 'members' => ['01001234567']])->assertStatus(422)->assertJsonPath('error', 'bad_number');
    expect($this->made)->toBeNull();
});

it('is closed to a client the switch is off for', function () {
    assistantSwitch($this->academy, false);
    Sanctum::actingAs($this->owner);

    $this->getJson('/api/whatsapp-assistant')->assertStatus(402);
});

it('posts the day summary once at its hour, with lessons and trials counted on the academy day', function () {
    assistantGroup($this->academy);
    assistantLesson($this, '2026-11-03 08:00:00+00', 'ATTENDED');
    assistantLesson($this, '2026-11-03 09:00:00+00', 'ABSENT_EXCUSED');
    assistantLesson($this, '2026-11-03 10:00:00+00');            // over, no outcome
    assistantLesson($this, '2026-11-03 18:00:00+00');            // still to come
    assistantLesson($this, '2026-11-03 23:30:00+00', 'ATTENDED'); // 01:30 Cairo on the 4th: tomorrow
    assistantTrial($this, '2026-11-03 11:00:00+00', 'COMPLETED', 'Lead One');
    assistantTrial($this, '2026-11-03 19:00:00+00', 'SCHEDULED', 'Lead Two');

    $assistant = app(Assistant::class);
    expect($assistant->runDue())->toBe([$this->academy => 2]);
    expect($assistant->runDue())->toBe([]);                       // the same hour again: nothing

    // The day's calendar for whoever arranges it: lessons first, then trials, each with who and when,
    // on the 12-hour clock.
    expect($this->sent)->toHaveCount(2);
    expect($this->sent[0]['text'])->toContain('📅 *جدول حصص اليوم*')->toContain('4 حصة')
        ->toContain('✅ حضر 1  ❌ غياب 1  🚫 ملغاة 0  🔁 مؤجلة 0  ⏳ لم تُسجَّل 2')
        ->toContain("⏰ *10:00 ص*  ✅ حضر\n👤 Omar Pupil   🎓 Mona Teacher")
        ->toContain('⏰ *11:00 ص*  ❌ غياب بعذر')
        ->toContain("⏰ *12:00 م*\n👤 Omar Pupil   🎓 Mona Teacher")
        ->toContain('⏰ *8:00 م*')
        ->not->toContain('1:30');
    expect($this->sent[1]['text'])->toContain('🎯 *حصص التجريبي اليوم*')->toContain('2 حصة')
        ->toContain("⏰ *1:00 م*  ✅ تمت\n👤 Lead One   🎓 Mona Teacher")->toContain("⏰ *9:00 م*\n👤 Lead Two");
});

it('sends nothing before the hour, and nothing once the hour is long past', function () {
    assistantGroup($this->academy, ['digest_times' => json_encode(['15:30', '13:00'])]);

    expect(app(Assistant::class)->runDue())->toBe([]);
    expect($this->sent)->toBe([]);
});

it('tries a summary again when the number was off at its hour', function () {
    assistantGroup($this->academy);
    $this->sendStatus = 409;
    expect(app(Assistant::class)->runDue())->toBe([]);

    $this->sendStatus = 200;
    Carbon::setTestNow('2026-11-03 13:10:00');
    expect(app(Assistant::class)->runDue())->toBe([$this->academy => 2]);
});

it('stops the summaries when the switch goes off for the client', function () {
    assistantGroup($this->academy);
    assistantSwitch($this->academy, false);

    expect(app(Assistant::class)->runDue())->toBe([]);
    expect($this->sent)->toBe([]);
});

it('reads a request by its number or its name, and ignores talk', function (string $text, ?string $command) {
    expect(Assistant::command($text))->toBe($command);
})->with([
    ['1', 'summary'], ['٢', 'trials'], [' 3 ', 'statuses'], ['4', 'unmarked'], ['0', 'menu'], ['قائمة', 'menu'],
    ['ابعتلي ملخص حصص اليوم', 'summary'], ['ابعتلي حصص اليوم التجريبي', 'trials'], ['ابعتلي حاله كل حصه', 'statuses'],
    ['ملخص التجريبي', 'trials'], ['جدول اليوم', 'summary'], ['ابعت حصص اليوم', 'summary'], ['الحصص اللي لم تُسجَّل', 'unmarked'],
    ['صباح الخير يا جماعة', null], ['12', null], ['تمام', null], ['', null],
]);

it('answers a request typed in its group with the list asked for, once', function () {
    assistantGroup($this->academy);
    assistantLesson($this, '2026-11-03 08:00:00+00', 'ATTENDED');
    assistantLesson($this, '2026-11-03 18:00:00+00');

    expect(assistantAsk($this, 'ابعتلي حاله كل حصه'))->toBe(1);
    expect(assistantAsk($this, 'ابعتلي حاله كل حصه'))->toBe(0); // the webhook delivered twice

    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['to'])->toBe('999-9@g.us');
    expect($this->sent[0]['text'])->toContain("⏰ *10:00 ص*  ✅ حضر\n👤 Omar Pupil   🎓 Mona Teacher")->toContain('⏰ *8:00 م*  ⏳ لم تبدأ');

    $row = assistantIn($this->academy, fn () => DB::table('whatsapp_assistant_messages')->where('kind', 'REPLY')->first());
    expect($row->command)->toBe('statuses')->and($row->asked_by_name)->toBe('Ahmed')->and($row->status)->toBe('SENT');
});

it('stays silent for talk, another group, an old message, and answers switched off', function () {
    assistantGroup($this->academy);

    expect(assistantAsk($this, 'صباح الخير'))->toBe(0);
    expect(assistantAsk($this, '1', 'm2', ['group' => '111-1@g.us']))->toBe(0);
    expect(assistantAsk($this, '1', 'm3', ['sentAt' => CarbonImmutable::now()->subMinutes(20)->toIso8601String()]))->toBe(0);

    assistantIn($this->academy, fn () => DB::table('whatsapp_assistants')->update(['replies_enabled' => false]));
    expect(assistantAsk($this, '1', 'm4'))->toBe(0);
    expect($this->sent)->toBe([]);
});

it('answers the same request once within a few seconds and stops at the hourly limit', function () {
    assistantGroup($this->academy);

    expect(assistantAsk($this, '1', 'a1'))->toBe(2); // the day's lessons, then its trials
    expect(assistantAsk($this, '1', 'a2'))->toBe(0);

    assistantIn($this->academy, function () {
        for ($i = 0; $i < Assistant::REPLIES_PER_HOUR; $i++) {
            DB::table('whatsapp_assistant_messages')->insert(['academy_id' => $this->academy, 'kind' => 'REPLY', 'command' => 'menu', 'body' => 'x', 'dedupe_key' => 'in:old'.$i, 'created_at' => CarbonImmutable::now()->subMinutes(10)->format('Y-m-d H:i:s.uP')]);
        }
    });
    expect(assistantAsk($this, '2', 'a3'))->toBe(0);
});

it('answers through the gateway webhook', function () {
    assistantGroup($this->academy);
    config(['services.whatsapp_gateway.webhook_secret' => 'whsec']);
    $body = json_encode(['event' => 'message.inbound', 'sessionId' => 's', 'academyId' => $this->academy, 'data' => [
        'msgId' => 'w1', 'group' => '999-9@g.us', 'text' => '0', 'from' => '201000000001', 'name' => 'Ahmed', 'sentAt' => CarbonImmutable::now()->toIso8601String(),
    ]]);

    $this->call('POST', '/api/internal/wa/webhook', [], [], [], [
        'CONTENT_TYPE' => 'application/json', 'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'whsec'),
    ], $body)->assertOk();

    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['text'])->toContain('مساعد الأكاديمية');
});

it('saves the hours, sends a summary on demand and unlinks', function () {
    assistantGroup($this->academy);
    Sanctum::actingAs($this->owner);

    $this->putJson('/api/whatsapp-assistant', ['digest_times' => ['21:00', '08:00', '08:00'], 'digest_trials' => false])
        ->assertOk()->assertJsonPath('assistant.digest_times', ['08:00', '21:00'])->assertJsonPath('assistant.digest_trials', false);
    $this->putJson('/api/whatsapp-assistant', ['digest_times' => ['25:00']])->assertStatus(422);

    $this->postJson('/api/whatsapp-assistant/send-now')->assertOk();
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['text'])->toContain('حصص اليوم')->not->toContain('تجريبي');

    $this->deleteJson('/api/whatsapp-assistant')->assertOk()->assertJsonPath('assistant', null);
    expect($this->watched)->toBe([]);
});

it('keeps one academy out of another one\'s assistant', function () {
    assistantGroup($this->academy);
    $other = $this->createAcademy(overrides: ['timezone' => 'Africa/Cairo'], modules: ['MANAGEMENT', 'WHATSAPP']);
    assistantSwitch($other, true);
    $otherOwner = $this->makeUser($other, 'ACADEMY_OWNER', ['email' => 'owner-asst2@test.local']);
    $this->clearTenantContext();
    Sanctum::actingAs($otherOwner);

    $this->getJson('/api/whatsapp-assistant')->assertOk()->assertJsonPath('assistant', null);
    $this->postJson('/api/whatsapp-assistant/send-now')->assertNotFound();
});

it('sends the bare calendar to one private number at its hour, and reads nothing typed', function () {
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/whatsapp-assistant/number', ['phone' => '01001234567'])->assertStatus(422)->assertJsonPath('error', 'bad_number');
    $this->postJson('/api/whatsapp-assistant/number', ['phone' => '+20 100 123 4567'])->assertCreated()
        ->assertJsonPath('assistant.mode', 'NUMBER')->assertJsonPath('assistant.recipient_phone', '201001234567');
    expect($this->sent)->toBe([]);          // linking a number sends nothing
    expect($this->watched)->toBe([]);       // and listens nowhere
    $this->putJson('/api/whatsapp-assistant', ['digest_times' => ['15:00'], 'digest_show_status' => false, 'digest_trials' => false])
        ->assertOk()->assertJsonPath('assistant.digest_show_status', false);
    $this->postJson('/api/whatsapp-assistant/group', ['name' => 'G', 'members' => ['201001234567']])->assertStatus(409);

    assistantLesson($this, '2026-11-03 08:00:00+00', 'ATTENDED');
    assistantLesson($this, '2026-11-03 18:00:00+00');

    expect(app(Assistant::class)->runDue())->toBe([$this->academy => 1]);
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['to'])->toBe('+201001234567');
    expect($this->sent[0]['text'])->toContain("⏰ *10:00 ص*\n👤 Omar Pupil   🎓 Mona Teacher")->toContain('⏰ *8:00 م*')
        ->not->toContain('حضر')->not->toContain('✅');

    // A private chat is never read, even if the gateway passed something on.
    expect(assistantAsk($this, '1', 'p1', ['group' => '']))->toBe(0);
});

it('writes the day in the short layout: a block per hour, a teacher and student line per lesson', function () {
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/whatsapp-assistant/group', ['name' => 'G', 'members' => ['201001234567']])->assertCreated();
    $this->sent = [];
    $this->putJson('/api/whatsapp-assistant', ['digest_times' => ['15:00'], 'digest_compact' => true, 'digest_trials' => false, 'replies_enabled' => false])
        ->assertOk()->assertJsonPath('assistant.digest_compact', true);
    expect($this->watched)->toBe([]);

    assistantLesson($this, '2026-11-03 08:00:00+00', 'ATTENDED');
    assistantLesson($this, '2026-11-03 08:00:00+00');
    assistantLesson($this, '2026-11-03 18:30:00+00');

    expect(app(Assistant::class)->runDue())->toBe([$this->academy => 1]);
    expect($this->sent)->toHaveCount(1);
    expect($this->sent[0]['text'])->toBe(implode("\n", [
        '(10:00)', '[Mona Teacher],Omar Pupil', '[Mona Teacher],Omar Pupil', '------------------------',
        '(8:30)', '[Mona Teacher],Omar Pupil', '------------------------',
    ]));

    // Answers are off: what is typed in the group is not read.
    expect(assistantAsk($this, '1', 'c1'))->toBe(0);
});
