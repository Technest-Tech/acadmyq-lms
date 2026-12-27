<?php

declare(strict_types=1);

use App\Services\Ai\AcademyAssistant;
use App\Services\Ai\Claude;
use App\Services\Ai\PayerNames;
use App\Services\ModuleBilling;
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
 * What an owner really asks (Ahmed, 2026-12-27: «مين عليه فاتورة اشتراك مقدم ولسه مدفعش ومين دفع
 * آخر ٤ أسابيع»): the look-ups have to hand over when a bill was made and paid, what it is for and who
 * made it, and the packages and new customers by name. The clock is 15:00 in Cairo on 10 November.
 */
beforeEach(function () {
    Carbon::setTestNow('2026-11-10 13:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: ['name' => 'Noor Academy', 'timezone' => 'Africa/Cairo', 'plan_id' => DB::table('plans')->where('code', 'PRO')->value('id')]);
    $this->enterAcademyAsSuperAdmin($this->academy);
    app(ModuleBilling::class)->setDisabledFeatures($this->academy, 'MANAGEMENT', [], ['ai.assistant']);
    $this->clearTenantContext();
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-answers@test.local', 'full_name' => 'Ibrahim Owner']);
    $this->clearTenantContext();
    $this->claude = new ScriptedClaude;
    app()->instance(Claude::class, $this->claude);
    Sanctum::actingAs($this->owner);
});

afterEach(fn () => Carbon::setTestNow());

/** A bill typed at the desk under a name, for a customer who is not on file yet. */
function typedBill(string $payer, int $minor, string $currency, string $madeUtc, ?string $paidUtc = null, array $over = [], string $for = 'New subscription, 8 lessons'): string
{
    test()->asAcademy(test()->academy);
    $id = (string) Str::uuid();
    DB::table('invoices')->insert([
        'id' => $id, 'academy_id' => test()->academy, 'payer_name' => $payer, 'kind' => 'MANUAL', 'hand_made' => true,
        'period_year' => 2026, 'period_month' => 11, 'currency' => $currency, 'public_token' => Str::random(40),
        'status' => 'OPEN', 'subtotal_minor' => $minor, 'total_minor' => $minor,
        'amount_paid_minor' => $paidUtc !== null ? $minor : 0, 'paid_at' => $paidUtc !== null ? $paidUtc.'+00' : null, 'created_at' => $madeUtc.'+00',
    ]);
    DB::table('invoice_line_items')->insert(['id' => (string) Str::uuid(), 'academy_id' => test()->academy, 'invoice_id' => $id, 'description' => $for, 'amount_minor' => $minor, 'currency' => $currency]);
    // A line goes on an open bill only; it is closed or paid after.
    DB::table('invoices')->where('id', $id)->update($over + ['status' => $paidUtc !== null ? 'PAID' : 'CLOSED']);
    test()->clearTenantContext();

    return $id;
}

/** Ask, with Claude making this one look-up, and give back what it was handed. */
function answerLookup(string $tool, array $input = []): array
{
    $claude = test()->claude;
    $claude->calls = [];
    $claude->wants($tool, $input)->says('ok');
    test()->postJson('/api/assistant/ask', ['question' => 'سؤال'])->assertOk()->assertJsonPath('status', 'answered');

    return $claude->resultSeenOn(2);
}

it('tells who was sent an advance bill and has not paid, and who paid in the last weeks', function () {
    typedBill('الأخت مي', 1600, 'USD', '2026-11-05 10:00:00');
    typedBill('Emily Stone', 8000, 'GBP', '2026-11-08 10:00:00');
    // Paid at 23:30 UTC on the 8th: the 9th in Cairo.
    typedBill('Sara Ahmed', 3200, 'USD', '2026-11-08 09:00:00', '2026-11-08 23:30:00');
    typedBill('Old Payer', 9900, 'USD', '2026-09-01 09:00:00', '2026-09-02 09:00:00');
    typedBill('Cancelled One', 5000, 'USD', '2026-11-06 09:00:00', null, ['status' => 'VOID']);
    // A month's bill the system raised from lessons.
    [$auto] = $this->createInvoice($this->academy, $this->createGuardian($this->academy, ['full_name' => 'Khaled Parent']), ['period_month' => 11, 'total_minor' => 154000, 'subtotal_minor' => 154000]);
    DB::table('invoice_line_items')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'invoice_id' => $auto, 'description' => 'Lessons', 'amount_minor' => 154000, 'currency' => 'EGP']);
    $this->clearTenantContext();

    $d = answerLookup('bills', ['status' => 'unpaid', 'made_by' => 'staff'])['data'];
    expect($d['total'])->toBe(2)
        ->and(array_column($d['rows'], 'payer'))->toBe(['Emily Stone', 'الأخت مي'])
        ->and($d['rows'][1])->toMatchArray(['for' => 'New subscription, 8 lessons', 'made_by' => 'staff', 'made_on' => '2026-11-05', 'remaining' => '16.00', 'currency' => 'USD'])
        ->and($d['rows'][1])->not->toHaveKeys(['paid_on', 'may_have_paid_on_another_bill'])
        ->and(collect($d['totals_per_currency'])->pluck('remaining', 'currency')->all())->toBe(['GBP' => '80.00', 'USD' => '16.00']);

    $d = answerLookup('bills', ['status' => 'paid', 'paid_from' => '2026-10-13'])['data'];
    expect(array_column($d['rows'], 'payer'))->toBe(['Sara Ahmed'])->and($d['rows'][0]['paid_on'])->toBe('2026-11-09');
    // The day is the academy's day, at both ends.
    expect(answerLookup('bills', ['status' => 'paid', 'paid_from' => '2026-11-09', 'paid_to' => '2026-11-09'])['data']['total'])->toBe(1)
        ->and(answerLookup('bills', ['status' => 'paid', 'paid_from' => '2026-11-08', 'paid_to' => '2026-11-08'])['data']['total'])->toBe(0)
        ->and(answerLookup('bills', ['status' => 'all', 'made_to' => '2026-09-30'])['data']['rows'][0]['payer'])->toBe('Old Payer');

    $d = answerLookup('bills', ['status' => 'unpaid', 'made_by' => 'system'])['data'];
    expect(array_column($d['rows'], 'payer'))->toBe(['Khaled Parent'])->and($d['rows'][0]['made_by'])->toBe('system');

    // A cancelled bill can be listed; it is in nobody's total.
    $d = answerLookup('bills', ['status' => 'all', 'made_by' => 'staff'])['data'];
    expect($d['total'])->toBe(5)->and(collect($d['totals_per_currency'])->firstWhere('currency', 'USD'))->toMatchArray(['bills' => 3, 'total' => '147.00', 'paid' => '131.00', 'remaining' => '16.00']);

    expect(answerLookup('bills', ['status' => 'unpaid', 'paid_from' => '2026-11-01'])['data']['error'])->toBe('bad_input')
        ->and(answerLookup('bills', ['made_from' => 'yesterday'])['data']['error'])->toBe('bad_input');
});

it('says when an unpaid bill may be a leftover of one that was paid', function () {
    typedBill('الأخت كوثر', 4800, 'USD', '2026-11-01 10:00:00');
    typedBill('كوثر', 4800, 'USD', '2026-11-02 10:00:00', '2026-11-03 10:00:00');
    typedBill('Mona', 2000, 'USD', '2026-11-01 10:00:00');
    typedBill('Mona Adel', 7500, 'USD', '2026-11-02 10:00:00', '2026-11-04 10:00:00'); // another price: any Mona
    typedBill('Jihan Omar', 3000, 'USD', '2026-11-05 10:00:00');
    typedBill('Jihan Omar', 3000, 'USD', '2026-10-01 10:00:00', '2026-10-02 10:00:00'); // paid before this one was made

    $rows = collect(answerLookup('bills', ['status' => 'unpaid', 'made_by' => 'staff'])['data']['rows'])->keyBy('payer');
    expect($rows['الأخت كوثر']['may_have_paid_on_another_bill'])->toMatchArray(['payer' => 'كوثر', 'paid_on' => '2026-11-03', 'total' => '48.00 USD'])
        ->and($rows['Mona'])->not->toHaveKey('may_have_paid_on_another_bill')
        ->and($rows['Jihan Omar'])->not->toHaveKey('may_have_paid_on_another_bill');
});

it('reads one person\'s name however it was typed, and does not take a shared first name for proof', function () {
    expect(PayerNames::mayBeSame('أستاذة أية', 'ايه', false, false))->toBeTrue()
        ->and(PayerNames::mayBeSame('م/ إيلان', 'ايـلان', false, false))->toBeTrue()
        ->and(PayerNames::mayBeSame('Mustafa Abdul', 'mustafa abdul karim', false, true))->toBeTrue()
        ->and(PayerNames::mayBeSame('Mustafa Abdul', 'mustafa abdul karim', false, false))->toBeFalse()
        ->and(PayerNames::mayBeSame('مها', 'مها أحمد', false, true))->toBeFalse()
        ->and(PayerNames::mayBeSame('مها', 'مها أحمد', true, true))->toBeTrue()
        ->and(PayerNames::mayBeSame('سارة علي', 'سارة عمر', true, true))->toBeFalse()
        ->and(PayerNames::mayBeSame('', 'مها', true, true))->toBeFalse()
        // Nothing but a title is still a name of its own.
        ->and(PayerNames::mayBeSame('أم', 'أم أحمد', true, true))->toBeFalse();
});

it('counts every page of a long list, and says when there were more than it could read', function () {
    foreach (range(1, 120) as $i) {
        typedBill("Payer {$i}", 1000, 'USD', '2026-11-05 10:00:00');
    }
    $d = answerLookup('bills', ['made_by' => 'staff'])['data'];
    expect($d['total'])->toBe(120)->and($d['rows'])->toHaveCount(100)
        ->and($d['totals_per_currency'][0])->toMatchArray(['bills' => 120, 'remaining' => '1200.00'])
        ->and($d['note'])->toContain('Only the first 100 of 120')->not->toContain('NOT complete');
});

it('lists the packages by name: who has to pay, and whose hours are nearly gone', function () {
    $guardian = $this->createGuardian($this->academy, ['full_name' => 'Khaled Parent', 'whatsapp_phone' => '+201000000001']);
    $token = Str::random(40);
    $make = function (string $student, int $consumed, int $paid) use ($guardian, $token): void {
        [$bill] = $this->createInvoice($this->academy, $guardian, ['kind' => 'MANUAL', 'period_month' => 11, 'status' => $paid > 0 ? 'PAID' : 'CLOSED', 'total_minor' => 30000, 'subtotal_minor' => 30000, 'amount_paid_minor' => $paid, 'public_token' => substr($student, 0, 3).$token]);
        DB::table('lesson_packages')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'student_id' => $this->createStudent($this->academy, $guardian, ['full_name' => $student]),
            'label' => '8 hours', 'minutes_total' => 480, 'minutes_consumed' => $consumed, 'price_minor' => 30000, 'currency' => 'EGP', 'hourly_rate_minor' => 3750,
            'status' => 'ACTIVE', 'sequence_no' => 1, 'starts_on' => '2026-11-01', 'invoice_id' => $bill]);
    };
    $make('Yusuf Owes', 60, 0);
    $make('Laila Paid', 450, 30000);
    $this->clearTenantContext();

    $seen = answerLookup('packages');
    expect($seen['data']['total'])->toBe(1)
        ->and($seen['data']['rows'][0])->toMatchArray(['student' => 'Yusuf Owes', 'parent' => 'Khaled Parent', 'package' => '8 hours #1', 'status' => 'running', 'still_owed' => '300.00 EGP', 'owed_for' => 'a new subscription'])
        ->and($seen['data']['still_owed_per_currency'])->toBe([['currency' => 'EGP', 'amount' => '300.00']])
        ->and($seen['raw'])->not->toContain($token)->not->toContain('201000000001');
    $d = answerLookup('packages', ['show' => 'nearly_used_up'])['data'];
    expect($d['total'])->toBe(1)->and($d['rows'][0])->toMatchArray(['student' => 'Laila Paid', 'hours_left' => 0.5])->and($d['rows'][0])->not->toHaveKey('still_owed');
    expect(answerLookup('packages', ['show' => 'running', 'search' => 'yusuf'])['data']['total'])->toBe(1);
});

it('lists the new customers with their stage in words and the last note, without their numbers', function () {
    $this->putJson('/api/crm/workspace/team', [
        'departments' => [['code' => 'en', 'name' => 'القسم الإنجليزي', 'members' => []], ['code' => 'fr', 'name' => 'القسم الفرنسي', 'members' => []]],
        'reminders' => ['enabled' => false, 'times' => ['10:00'], 'group_jid' => null, 'group_name' => null],
    ])->assertOk();
    $lead = fn (string $name, string $phone, string $section): string => $this->postJson('/api/crm/leads', ['full_name' => $name, 'whatsapp_phone' => $phone, 'source' => 'WHATSAPP', 'department' => $section, 'interested_in' => 'Quran'])->assertCreated()->json('leadId');
    $emily = $lead('Emily', '+447911111234', 'en');
    $lead('Amélie', '+33611111111', 'fr');
    $this->asAcademy($this->academy);
    DB::table('crm_leads')->where('academy_id', $this->academy)->update(['created_at' => '2026-11-10 08:00:00+00']);
    $this->clearTenantContext();
    $this->postJson("/api/crm/leads/{$emily}/notes", ['body' => 'Sent her https://pay.example.com/i/abc and will call +447911111234'])->assertSuccessful();

    $seen = answerLookup('leads', ['section' => 'القسم الإنجليزي']);
    expect($seen['error'])->toBeFalse()->and($seen['data']['total'])->toBe(1)
        ->and($seen['data']['rows'][0])->toMatchArray(['name' => 'Emily', 'phone_ends' => '1234', 'stage' => 'new', 'section' => 'القسم الإنجليزي', 'came_on' => '2026-11-10', 'wants' => 'Quran'])
        ->and($seen['data']['rows'][0]['last_note'])->toContain('[link]')->toContain('[…1234]')
        ->and($seen['raw'])->not->toContain('447911111234')->not->toContain('pay.example.com')->not->toContain('Amélie');

    $d = answerLookup('leads')['data'];
    expect($d['count_by_stage'])->toMatchArray(['new' => 2, 'lost' => 0])->and($d['sections'])->toBe(['القسم الإنجليزي', 'القسم الفرنسي']);
    expect(answerLookup('leads', ['stage' => 'lost'])['data']['total'])->toBe(0)
        ->and(answerLookup('leads', ['section' => 'nowhere'])['data']['error'])->toBe('bad_input')
        ->and(answerLookup('leads', ['stage' => 'LOST'])['data']['error'])->toBe('bad_input');
});

it('ends a long search in an answer: the last look-ups come with a word to answer now', function () {
    config(['ai.assistant.max_steps' => 3]);
    $this->claude->wants('teachers', [], 'a')->wants('teachers', [], 'b')->says('This is what I found.');
    $this->postJson('/api/assistant/ask', ['question' => 'first'])->assertOk()->assertJsonPath('status', 'answered');

    $told = fn (int $call): bool => str_contains((string) json_encode(end($this->claude->calls[$call - 1]['messages'])), 'Answer now with what you have seen');
    expect($told(2))->toBeFalse()->and($told(3))->toBeTrue();

    // And at once, when looking has already taken too long.
    config(['ai.assistant.max_steps' => 10, 'ai.assistant.look_seconds' => 0]);
    $this->claude->calls = [];
    $this->claude->wants('teachers')->says('ok');
    $this->postJson('/api/assistant/ask', ['question' => 'second'])->assertOk()->assertJsonPath('status', 'answered');
    expect($told(2))->toBeTrue();
});

it('tells the model to answer money questions from the bills and to lead with what it found', function () {
    expect(AcademyAssistant::instructions())->toContain('Never open with what you cannot do')->not->toContain('takes three look-ups')
        ->and(AcademyAssistant::instructions(true))->toContain('takes three look-ups');
});
