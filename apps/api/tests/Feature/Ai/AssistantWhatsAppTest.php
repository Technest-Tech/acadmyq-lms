<?php

declare(strict_types=1);

use App\Services\Ai\AcademyAssistant;
use App\Services\Ai\Claude;
use App\Services\ModuleBilling;
use App\Services\Whatsapp\ChatLookups;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Support\ScriptedClaude;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The panel assistant asked about WhatsApp (Ahmed, 2026-12-27): who was answered late today, what
 * was said to so-and-so's parent. Read only, and the owner's alone: under test is who may ask, what
 * a look-up hands over, and that what cannot be seen is said rather than left to look like silence.
 * The clock is 15:00 in Cairo (13:00 UTC); the desks work 10:00–22:00.
 */
beforeEach(function () {
    Carbon::setTestNow('2026-11-03 13:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = askedAcademy('Noor Academy');
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-wa@test.local', 'full_name' => 'Ibrahim Owner']);
    $this->hana = $this->makeUser($this->academy, 'SUPERVISOR', ['email' => 'hana-wa@test.local', 'full_name' => 'Hana']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Ms Noor', 'phone' => '+201000000077']);
    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'أم يوسف', 'whatsapp_phone' => '+201001112223']);
    $this->yusuf = $this->createStudent($this->academy, $this->parent, ['full_name' => 'يوسف أحمد']);
    $this->clearTenantContext();
    $this->line = askedLine($this->academy, 'SUPERVISION', 'موبايل الإشراف', (string) $this->hana->id);
    $this->claude = new ScriptedClaude;
    app()->instance(Claude::class, $this->claude);
    Sanctum::actingAs($this->owner);
});

afterEach(fn () => Carbon::setTestNow());

/** An academy with the smart assistant and the WhatsApp desks. */
function askedAcademy(string $name, bool $desks = true): string
{
    $id = test()->createAcademy(overrides: ['name' => $name, 'timezone' => 'Africa/Cairo', 'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id')], modules: ['MANAGEMENT', 'WHATSAPP']);
    askedSwitch($id, $desks);

    return $id;
}

function askedSwitch(string $academy, bool $desks): void
{
    test()->enterAcademyAsSuperAdmin($academy);
    app(ModuleBilling::class)->setDisabledFeatures($academy, 'MANAGEMENT', [], ['ai.assistant']);
    app(ModuleBilling::class)->setDisabledFeatures($academy, 'WHATSAPP', [], $desks ? ['whatsapp.desks'] : []);
    test()->clearTenantContext();
}

function askedLine(string $academy, string $desk, string $name, ?string $userId = null, string $status = 'CONNECTED'): string
{
    $id = (string) Str::uuid();
    test()->asAcademy($academy);
    DB::table('crm_inbox_lines')->insert(['id' => $id, 'academy_id' => $academy, 'desk' => $desk, 'name' => $name, 'user_id' => $userId, 'status' => $status,
        'connected_at' => '2026-10-20 08:00:00+00', 'created_at' => '2026-10-20 08:00:00+00']);
    test()->clearTenantContext();

    return $id;
}

/**
 * A conversation as the inbox files it. @param list<array{0: string, 1: bool, 2: string}> $messages when (UTC), ours?, text
 */
function askedChat(string $academy, string $line, ?string $phone, ?string $knownAs, array $messages, array $over = []): string
{
    test()->asAcademy($academy);
    $id = (string) Str::uuid();
    $in = array_column(array_filter($messages, fn (array $m): bool => ! $m[1]), 0);
    $out = array_column(array_filter($messages, fn (array $m): bool => $m[1]), 0);
    $since = array_values(array_filter($in, fn (string $at): bool => $out === [] || $at > max($out)));
    DB::table('crm_chats')->insert($over + [
        'id' => $id, 'academy_id' => $academy, 'line_id' => $line, 'contact_key' => $phone ?? $id, 'contact_phone' => $phone, 'contact_name' => 'WhatsApp name', 'known_as' => $knownAs,
        'first_at' => $messages[0][0].'+00', 'last_at' => end($messages)[0].'+00', 'last_in_at' => $in !== [] ? max($in).'+00' : null, 'last_out_at' => $out !== [] ? max($out).'+00' : null,
        'waiting_since' => $since !== [] ? $since[0].'+00' : null, 'messages' => count($messages),
    ]);
    foreach ($messages as $i => [$at, $ours, $text]) {
        DB::table('crm_chat_messages')->insert(['academy_id' => $academy, 'chat_id' => $id, 'wa_id' => "{$id}-{$i}", 'from_me' => $ours, 'kind' => 'text', 'body' => $text, 'sent_at' => $at.'+00']);
    }
    test()->clearTenantContext();

    return $id;
}

function askedAsk(string $question = 'سؤال'): void
{
    test()->postJson('/api/assistant/ask', ['question' => $question])->assertOk()->assertJsonPath('status', 'answered');
}

/** Ask, with Claude making this one look-up, and give back what it was handed. */
function askedLookup(string $tool, array $input = []): array
{
    $claude = test()->claude;
    $claude->calls = [];
    $claude->wants($tool, $input)->says('ok');
    askedAsk();

    return $claude->resultSeenOn(2);
}

it('tells who was answered late today and who is still waiting, counted from the opening hour', function () {
    // Wrote at 11:00 Cairo, answered after 50 minutes.
    askedChat($this->academy, $this->line, '+201001112223', 'GUARDIAN', [['2026-11-03 09:00:00', false, 'فين ميعاد يوسف؟ كلموني 01001112223'], ['2026-11-03 09:50:00', true, 'الساعة ٥']]);
    // Wrote at 02:00 at night: starts waiting when the desk opens at 10:00, answered at 10:10.
    askedChat($this->academy, $this->line, '+201000000077', 'TEACHER', [['2026-11-03 00:00:00', false, 'مش هقدر النهارده'], ['2026-11-03 08:10:00', true, 'تمام']]);
    // Nobody we know, waiting since yesterday evening.
    askedChat($this->academy, $this->line, '+201555666777', null, [['2026-11-02 18:00:00', false, 'السلام عليكم']], ['contact_name' => '+201555666777']);
    // Settled as needing no answer, and a colleague: neither is a wait.
    askedChat($this->academy, $this->line, '+201001112224', null, [['2026-11-03 09:00:00', false, 'شكرا']], ['waiting_since' => null, 'settled_at' => '2026-11-03 09:00:00+00']);
    askedChat($this->academy, $this->line, '+201001112225', 'STAFF', [['2026-11-03 09:00:00', false, 'يا هنا']]);

    $seen = askedLookup('whatsapp_replies');
    expect($seen['error'])->toBeFalse();
    $d = $seen['data'];
    expect($d['day'])->toBe('2026-11-03')->and($d['late_total'])->toBe(2)->and($d['answered_in_time'])->toBe(1);
    expect($d['late'][0])->toMatchArray(['who' => 'the number ending 6777', 'answer' => 'STILL WAITING', 'whose_number' => 'Hana', 'desk' => 'SUPERVISION', 'wrote_at' => '2026-11-02 20:00', 'missed' => true]);
    expect($d['late'][1])->toMatchArray(['who' => 'أم يوسف', 'answer' => 'answered late', 'waited_minutes' => 50, 'wrote_at' => '2026-11-03 11:00', 'first_words' => 'فين ميعاد يوسف؟ كلموني […2223]']);
    expect($d['per_number'][0])->toMatchArray(['number' => 'موبايل الإشراف', 'used_by' => 'Hana']);
    expect($d['seen']['messages_kept_days'])->toBe(30)->and($d['seen']['note'])->toBeNull();
    expect($seen['raw'])->not->toContain('201001112223')->not->toContain('201555666777')->not->toContain('يا هنا');

    // Yesterday is told by yesterday's own messages; another desk has none.
    expect(askedLookup('whatsapp_replies', ['day' => '2026-11-02'])['data']['late'])->toHaveCount(1);
    expect(askedLookup('whatsapp_replies', ['desk' => 'PAYMENTS'])['data'])->toMatchArray(['late_total' => 0, 'per_number' => []]);
    expect(askedLookup('whatsapp_replies', ['day' => 'today'])['error'])->toBeTrue();
});

it('finds the conversation with a child\'s parent by the child\'s name, however it is spelled, and reads it', function () {
    $chat = askedChat($this->academy, $this->line, '+201001112223', 'GUARDIAN', [
        ['2026-11-01 10:00:00', false, 'يوسف تعبان النهارده'], ['2026-11-01 10:05:00', true, 'سلامته، هنأجل الحصة'],
        ['2026-11-03 09:00:00', false, 'ادفع من هنا؟ https://pay.example.com/i/secret-token'],
    ]);
    askedChat($this->academy, $this->line, '+201555666777', null, [['2026-11-03 09:00:00', false, 'حد تاني']], ['contact_name' => 'سارة']);

    $found = askedLookup('whatsapp_conversations', ['name' => 'يوسف احمد'])['data'];
    expect($found['found'])->toBe(1)->and($found['conversations'][0])->toMatchArray([
        'conversation_id' => $chat, 'with' => 'أم يوسف', 'who_they_are' => 'parent', 'kind' => 'private chat', 'whose_number' => 'Hana', 'waiting_for_an_answer_since' => '2026-11-03 11:00',
    ]);
    expect(askedLookup('whatsapp_conversations', ['name' => '2223'])['data']['found'])->toBe(1);
    expect(askedLookup('whatsapp_conversations', ['words' => 'هناجل'])['data']['conversations'][0]['matching_line'])->toBe('سلامته، هنأجل الحصة');
    expect(askedLookup('whatsapp_conversations', ['day' => '2026-11-02'])['data']['found'])->toBe(0);

    $read = askedLookup('whatsapp_messages', ['conversation_id' => $chat]);
    expect($read['data']['messages'])->toHaveCount(3)
        ->and($read['data']['messages'][1])->toBe(['at' => '2026-11-01 12:05', 'who' => 'US (Hana)', 'text' => 'سلامته، هنأجل الحصة'])
        ->and($read['data']['messages'][2]['text'])->toBe('ادفع من هنا؟ [link]');
    expect($read['raw'])->not->toContain('secret-token')->not->toContain('201001112223');
    expect(askedLookup('whatsapp_messages', ['conversation_id' => $chat, 'from' => '2026-11-01'])['data']['messages'])->toHaveCount(2);
    expect(askedLookup('whatsapp_messages', ['conversation_id' => (string) Str::uuid()])['error'])->toBeTrue();
    expect(askedLookup('whatsapp_messages', ['conversation_id' => 'C1'])['error'])->toBeTrue();
});

it('reads a group: who wrote by the academy\'s own records, and found by a member\'s child', function () {
    $this->asAcademy($this->academy);
    $group = (string) Str::uuid();
    DB::table('whatsapp_group_chats')->insert(['id' => $group, 'academy_id' => $this->academy, 'line_id' => $this->line, 'jid' => '900-9@g.us', 'name' => 'حصة القرآن',
        'first_at' => '2026-11-03 09:00:00+00', 'last_at' => '2026-11-03 09:20:00+00', 'waiting_since' => '2026-11-03 09:20:00+00', 'messages' => 4]);
    foreach ([['+201001112223', 'GUARDIAN', '09:00', 'السلام عليكم'], ['+201000000077', 'TEACHER', '09:05', 'وعليكم السلام'], [null, null, '09:10', 'أهلا بيكم'], ['+201999999999', null, '09:20', 'الحصة امتى؟']] as $i => [$phone, $known, $at, $text]) {
        DB::table('whatsapp_group_messages')->insert(['academy_id' => $this->academy, 'chat_id' => $group, 'wa_id' => "g{$i}", 'from_me' => $phone === null, 'from_phone' => $phone,
            'from_name' => $phone === null ? null : 'Nick', 'known_as' => $known, 'body' => $text, 'sent_at' => "2026-11-03 {$at}:00+00"]);
    }
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    expect(askedLookup('whatsapp_conversations', ['name' => 'يوسف'])['data']['conversations'][0])->toMatchArray(['conversation_id' => $group, 'with' => 'حصة القرآن', 'kind' => 'group']);
    expect(array_column(askedLookup('whatsapp_messages', ['conversation_id' => $group])['data']['messages'], 'who'))
        ->toBe(['PARENT أم يوسف', 'TEACHER Ms Noor', 'US (Hana)', 'MEMBER Nick']);
    $late = askedLookup('whatsapp_replies')['data']['late'];
    expect($late)->toHaveCount(1)->and($late[0])->toMatchArray(['who' => 'حصة القرآن', 'where' => 'group', 'answer' => 'STILL WAITING', 'waited_minutes' => 220]);
});

it('says when nothing can be seen, so silence is not read as an answer', function () {
    $this->asAcademy($this->academy);
    DB::table('crm_inbox_lines')->where('id', $this->line)->update(['status' => 'LOGGED_OUT']);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    expect(askedLookup('whatsapp_replies')['data']['seen']['note'])->toContain('Not linked right now')->toContain('موبايل الإشراف');

    $this->asAcademy($this->academy);
    DB::table('crm_inbox_lines')->where('id', $this->line)->update(['deleted_at' => now()]);
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    expect(askedLookup('whatsapp_replies')['data']['seen'])->toMatchArray(['numbers' => []])->note->toContain('No WhatsApp number is linked');
    expect(askedLookup('whatsapp_conversations', ['name' => 'يوسف'])['data']['seen']['note'])->toContain('No WhatsApp number is linked');
});

it('hands over the review\'s notes: what is open, or one day\'s, never the ones called wrong', function () {
    $chat = askedChat($this->academy, $this->line, '+201001112223', 'GUARDIAN', [['2026-11-03 09:00:00', false, 'سؤال']]);
    $this->asAcademy($this->academy);
    foreach ([['NO_REPLY', 'OPEN', '2026-11-03', 'أم يوسف من غير رد'], ['COMPLAINT', 'DONE', '2026-11-03', 'شكوى اتحلت'], ['TONE', 'WRONG', '2026-11-03', 'ملاحظة غلط'], ['LATE_REPLY', 'OPEN', '2026-11-01', 'رد متأخر']] as [$kind, $status, $day, $title]) {
        DB::table('whatsapp_findings')->insert(['academy_id' => $this->academy, 'desk' => 'SUPERVISION', 'source' => 'CHAT', 'chat_id' => $chat, 'line_id' => $this->line, 'user_id' => $this->hana->id,
            'kind' => $kind, 'severity' => 'MEDIUM', 'title' => $title, 'contact' => 'أم يوسف', 'day' => $day, 'status' => $status]);
    }
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);
    expect(array_column(askedLookup('whatsapp_notes')['data']['notes'], 'title'))->toEqualCanonicalizing(['أم يوسف من غير رد', 'رد متأخر']);
    $day = askedLookup('whatsapp_notes', ['day' => '2026-11-03'])['data'];
    expect(array_column($day['notes'], 'title'))->toEqualCanonicalizing(['أم يوسف من غير رد', 'شكوى اتحلت']);
    expect($day['note'])->toContain('switched off');
});

it('is the owner\'s alone: not the team\'s, not another academy\'s', function () {
    askedChat($this->academy, $this->line, '+201001112223', 'GUARDIAN', [['2026-11-03 09:00:00', false, 'سر']]);
    $this->claude->says('ok');
    askedAsk();
    expect($this->claude->offered())->toContain(...ChatLookups::NAMES)
        ->and($this->claude->calls[0]['system'])->toBe(AcademyAssistant::instructions(true))->toStartWith(AcademyAssistant::instructions());

    // A supervisor given the settings and the assistant still does not reach it.
    $this->enterAcademyAsSuperAdmin($this->academy);
    $roleId = (string) Str::uuid();
    $role = 'CR_'.str_replace('-', '', $roleId);
    DB::table('academy_roles')->insert(['id' => $roleId, 'academy_id' => $this->academy, 'code' => $role, 'name' => 'Office', 'is_active' => true]);
    foreach (['settings.manage', 'assistant.use', 'student.read', 'session.read'] as $permission) {
        DB::table('academy_role_permissions')->insert(['academy_id' => $this->academy, 'role_id' => $roleId, 'permission_id' => DB::table('permissions')->where('code', $permission)->value('id')]);
    }
    $this->clearTenantContext();
    Sanctum::actingAs($this->makeUser($this->academy, $role, ['email' => 'office-wa@test.local']));
    $seen = askedLookup('whatsapp_replies');
    expect($seen['error'])->toBeTrue()->and($seen['data']['error'])->toBe('not_allowed');
    expect($this->claude->offered())->toContain('students')->not->toContain(...ChatLookups::NAMES);
    expect($this->claude->calls[0]['system'])->toBe(AcademyAssistant::instructions());

    // Another academy with the feature sees its own numbers only.
    $other = askedAcademy('Other Academy');
    $stranger = $this->makeUser($other, 'ACADEMY_OWNER', ['email' => 'other-wa@test.local']);
    $this->clearTenantContext();
    Sanctum::actingAs($stranger);
    expect(askedLookup('whatsapp_conversations')['data'])->toMatchArray(['found' => 0]);
    $chat = $this->asAcademy($this->academy) ?? DB::table('crm_chats')->where('academy_id', $this->academy)->value('id');
    $this->clearTenantContext();
    Sanctum::actingAs($stranger);
    expect(askedLookup('whatsapp_messages', ['conversation_id' => (string) $chat])['error'])->toBeTrue();
});

it('shows a Super Admin inside an academy that academy\'s conversations only, though the database shows them all', function () {
    askedChat($this->academy, $this->line, '+201001112223', 'GUARDIAN', [['2026-11-03 09:00:00', false, 'فين الحصة؟']]);
    $other = askedAcademy('Other Academy');
    $theirs = askedChat($other, askedLine($other, 'SUPERVISION', 'رقم التانيين'), '+201555666777', null, [['2026-11-03 09:00:00', false, 'كلام التانيين']], ['contact_name' => 'سارة']);
    $admin = $this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-wa@test.local']);
    $this->clearTenantContext();
    Sanctum::actingAs($admin);
    $this->withHeader('Origin', 'http://localhost:3000')->withSession(['entered_academy_id' => $this->academy]);

    $late = askedLookup('whatsapp_replies');
    expect(array_column($late['data']['late'], 'who'))->toBe(['أم يوسف'])->and(array_column($late['data']['per_number'], 'number'))->toBe(['موبايل الإشراف']);
    expect(askedLookup('whatsapp_conversations')['data'])->toMatchArray(['found' => 1])
        ->and(askedLookup('whatsapp_conversations', ['name' => 'سارة'])['data']['found'])->toBe(0);
    expect(askedLookup('whatsapp_messages', ['conversation_id' => $theirs])['error'])->toBeTrue();
});

it('changes nothing for an academy without the desks: the same look-ups, the same instructions', function () {
    askedSwitch($this->academy, false);
    Sanctum::actingAs($this->owner);
    $this->claude->says('ok');
    askedAsk();
    expect($this->claude->offered())->not->toContain(...ChatLookups::NAMES);
    expect($this->claude->calls[0]['system'])->toBe(AcademyAssistant::instructions());
});

it('tells who was asked for money in a chat and whether it came, from the bill behind the link', function () {
    $sales = askedLine($this->academy, 'SALES', 'السيلز', (string) $this->hana->id);
    $this->asAcademy($this->academy);
    $lead = fn (string $name, array $over = []): string => tap((string) Str::uuid(), fn (string $id) => DB::table('crm_leads')->insert($over + [
        'id' => $id, 'academy_id' => $this->academy, 'full_name' => $name, 'whatsapp_phone' => '+4479'.random_int(10000000, 99999999), 'source' => 'WHATSAPP', 'status' => 'CONTACTED', 'created_by' => $this->owner->id, 'next_action' => 'CONTACT',
    ]));
    $emily = $lead('Emily', ['status' => 'TRIAL', 'payment_state' => 'PENDING']);
    $sara = $lead('Sara');
    $nora = $lead('Nora');
    DB::table('trials')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'teacher_id' => $this->teacher, 'lead_id' => $emily, 'lead_name' => 'Emily', 'lead_whatsapp' => '+447911111234',
        'timezone' => 'Europe/London', 'scheduled_at_utc' => '2026-11-01 15:00:00+00', 'status' => 'COMPLETED']);
    $bill = fn (string $payer, string $code, bool $paid) => DB::table('invoices')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'payer_name' => $payer, 'kind' => 'MANUAL', 'hand_made' => true,
        'period_year' => 2026, 'period_month' => 11, 'currency' => 'GBP', 'public_token' => $code, 'status' => $paid ? 'PAID' : 'CLOSED', 'subtotal_minor' => 8000, 'total_minor' => 8000,
        'amount_paid_minor' => $paid ? 8000 : 0, 'paid_at' => $paid ? '2026-11-02 20:00:00+00' : null]);
    $bill('Emily S', 'abcdefghjk23', false);
    $bill('Sara K', 'mnpqrstuvw45', true);
    $this->clearTenantContext();

    askedChat($this->academy, $sales, '+447911111234', null, [['2026-11-01 09:00:00', false, 'Hello'], ['2026-11-02 10:00:00', true, 'Here is your bill https://noor.example.com/i/abcdefghjk23'], ['2026-11-02 11:00:00', false, 'I have sent it']], ['lead_id' => $emily]);
    askedChat($this->academy, $sales, '+447911115555', null, [['2026-11-02 10:00:00', true, 'https://noor.example.com/i/mnpqrstuvw45']], ['lead_id' => $sara]);
    askedChat($this->academy, $sales, '+33611116666', null, [['2026-11-03 08:00:00', true, 'IBAN FR76 3000 6000 0112 3456 7890 189, virement svp']], ['lead_id' => $nora]);
    // A price alone, a customer's own link, and a teacher: nobody was asked for money there.
    askedChat($this->academy, $sales, '+447911117777', null, [['2026-11-02 10:00:00', true, 'The price is 80 pounds'], ['2026-11-02 10:05:00', false, 'https://noor.example.com/i/abcdefghjk23']]);
    askedChat($this->academy, $this->line, '+201000000077', 'TEACHER', [['2026-11-02 10:00:00', true, 'ابعت رقم الحساب']]);

    $seen = askedLookup('whatsapp_payment_requests');
    expect($seen['error'])->toBeFalse();
    $d = $seen['data'];
    expect(array_column($d['people'], 'who'))->toBe(['Emily', 'Nora', 'Sara'])
        ->and($d['count_by_payment'])->toBe(['not paid' => 1, 'not known from the chat' => 1, 'paid' => 1])
        ->and($d['people'][0])->toMatchArray([
            'payment' => 'not paid', 'sent' => 'a bill link', 'first_sent_at' => '2026-11-02 12:00', 'customer_says_paid_at' => '2026-11-02 13:00', 'crm_stage' => 'waiting for payment',
            'bills' => [['payer' => 'Emily S', 'total' => '80.00 GBP', 'remaining' => '80.00 GBP']], 'trial' => ['on' => '2026-11-01 17:00', 'status' => 'COMPLETED', 'asked_to_pay_after_it' => true],
        ])
        ->and($d['people'][1]['sent'])->toBe('payment details')
        ->and($d['people'][2]['bills'][0]['paid_on'])->toBe('2026-11-02')
        ->and($d['seen']['numbers'])->not->toBeEmpty()
        ->and($seen['raw'])->not->toContain('abcdefghjk23')->not->toContain('mnpqrstuvw45')->not->toContain('7911111234')->not->toContain('3456 7890');

    expect(askedLookup('whatsapp_payment_requests', ['from' => '2026-11-03'])['data']['total'])->toBe(1)
        ->and(askedLookup('whatsapp_payment_requests', ['to' => '2026-11-01'])['data']['total'])->toBe(0)
        ->and(askedLookup('whatsapp_payment_requests', ['desk' => 'SUPERVISION'])['data']['total'])->toBe(0)
        ->and(askedLookup('whatsapp_payment_requests', ['from' => 'monday'])['data']['error'])->toBe('bad_input');
});

it('knows a family by its one payment page, and calls it paid when nothing is left on it', function () {
    $this->asAcademy($this->academy);
    DB::table('guardians')->where('id', $this->parent)->update(['pay_token' => 'familycde234']);
    $this->clearTenantContext();
    [$bill] = $this->createInvoice($this->academy, $this->parent, ['status' => 'CLOSED', 'total_minor' => 50000, 'subtotal_minor' => 50000, 'period_month' => 10]);
    askedChat($this->academy, $this->line, '+201001112223', 'GUARDIAN', [['2026-11-02 10:00:00', true, 'https://noor.example.com/f/familycde234']]);

    $row = askedLookup('whatsapp_payment_requests')['data']['people'][0];
    expect($row)->toMatchArray(['who' => 'أم يوسف', 'payment' => 'not paid'])->and($row['bills'][0]['remaining'])->toBe('500.00 EGP');

    $this->asAcademy($this->academy);
    DB::table('invoices')->where('id', $bill)->update(['status' => 'PAID', 'amount_paid_minor' => 50000, 'paid_at' => '2026-11-03 09:00:00+00']);
    $this->clearTenantContext();
    expect(askedLookup('whatsapp_payment_requests')['data']['people'][0]['payment'])->toBe('paid');
});
