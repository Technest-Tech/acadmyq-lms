<?php

declare(strict_types=1);

use App\Services\Ai\AcademyAssistant;
use App\Services\Ai\AiBudget;
use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\ClaudeReply;
use App\Services\Ai\InternalApi;
use App\Services\ModuleBilling;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * المساعد الذكي (`ai.assistant`): a person asks about the academy in plain words and Claude answers
 * from the panel's own read endpoints, as that person. Claude itself is a scripted stand-in here
 * ({@see ScriptedClaude}): what is under test is everything around the model — who may ask, what a
 * look-up may hand over, the meter and the cap.
 */
final class ScriptedClaude implements Claude
{
    /** @var list<ClaudeReply|Throwable> */
    public array $script = [];

    /** @var list<array{model: string, system: string, messages: array, tools: array, effort: string}> */
    public array $calls = [];

    public function message(string $model, string $system, array $messages, array $tools, int $maxTokens, string $effort): ClaudeReply
    {
        $this->calls[] = compact('model', 'system', 'messages', 'tools', 'effort');
        $next = array_shift($this->script) ?? throw new RuntimeException('ScriptedClaude ran out of replies.');
        if ($next instanceof Throwable) {
            throw $next;
        }

        return $next;
    }

    /** The model asks for one look-up. */
    public function wants(string $tool, array $input = [], string $id = 'call_1'): self
    {
        $this->script[] = new ClaudeReply('tool_use', [['type' => 'tool_use', 'id' => $id, 'name' => $tool, 'input' => $input]], '', [['id' => $id, 'name' => $tool, 'input' => $input]], 1000, 100);

        return $this;
    }

    /** The model answers. */
    public function says(string $text, int $in = 2000, int $out = 300): self
    {
        $this->script[] = new ClaudeReply('end_turn', [['type' => 'text', 'text' => $text]], $text, [], $in, $out);

        return $this;
    }

    /** What the look-up handed back to the model on call number $n (1-based), decoded. */
    public function resultSeenOn(int $n): array
    {
        $last = end($this->calls[$n - 1]['messages']);

        return ['raw' => $last['content'][0]['content'], 'error' => $last['content'][0]['isError'], 'data' => json_decode($last['content'][0]['content'], true)];
    }

    /** @return list<string> the look-ups offered on the first call */
    public function offered(): array
    {
        return array_column($this->calls[0]['tools'], 'name');
    }
}

beforeEach(function () {
    Carbon::setTestNow('2026-11-10 13:00:00');
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: ['name' => 'Noor Academy', 'timezone' => 'Africa/Cairo']);
    aiSwitch($this->academy, true);

    $this->guardian = $this->createGuardian($this->academy, ['full_name' => 'Khaled Parent', 'whatsapp_phone' => '+201000000001']);
    $this->student = $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Yusuf Pupil']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Mona Teacher']);
    [$this->bill, $this->billToken] = $this->createInvoice($this->academy, $this->guardian, [
        'period_year' => 2026, 'period_month' => 11, 'status' => 'OPEN',
        'subtotal_minor' => 154000, 'total_minor' => 154000, 'amount_paid_minor' => 50000,
    ]);
    $this->asAcademy($this->academy);
    DB::table('invoice_line_items')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'invoice_id' => $this->bill,
        'description' => 'November lessons', 'amount_minor' => 154000, 'currency' => 'EGP', 'student_id' => $this->student,
    ]);
    $this->createSession($this->academy, $this->student, $this->teacher, ['scheduled_at_utc' => '2026-11-10 15:00:00+00', 'duration_minutes' => 30, 'status' => 'SCHEDULED']);

    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-ai@test.local', 'full_name' => 'Ibrahim Owner']);
    $this->desk = $this->makeUser($this->academy, 'CUSTOMER_SERVICE', ['email' => 'desk-ai@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-ai@test.local']);
    $this->clearTenantContext();

    $this->claude = new ScriptedClaude;
    app()->instance(Claude::class, $this->claude);
});

afterEach(fn () => Carbon::setTestNow());

function aiSwitch(string $academyId, bool $on): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    app(ModuleBilling::class)->setDisabledFeatures($academyId, 'MANAGEMENT', [], $on ? ['ai.assistant'] : []);
    test()->clearTenantContext();
}

function aiRows(string $table, string $academyId): Collection
{
    test()->asAcademy($academyId);
    $rows = DB::table($table)->where('academy_id', $academyId)->orderBy('created_at')->orderBy('id')->get();
    test()->clearTenantContext();

    return $rows;
}

function aiSpend(string $academyId, int $micros): void
{
    test()->asAcademy($academyId);
    DB::table('ai_usage')->insert(['academy_id' => $academyId, 'feature' => 'assistant', 'model' => 'claude-haiku-5-5', 'cost_micros' => $micros]);
    test()->clearTenantContext();
}

function aiSettings(string $academyId, array $values): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    DB::table('ai_settings')->updateOrInsert(['academy_id' => $academyId], $values);
    test()->clearTenantContext();
}

// ── asking ─────────────────────────────────────────────────────────────────

it('answers a question from a look-up, as the person asking, and meters every call', function () {
    $this->claude->wants('bills', ['status' => 'unpaid'])->says('Khaled Parent still owes 1040.00 EGP.');
    Sanctum::actingAs($this->owner);

    $res = $this->postJson('/api/assistant/ask', ['question' => 'مين لسه مدفعش؟'])->assertOk()
        ->assertJsonPath('status', 'answered')
        ->assertJsonPath('answer', 'Khaled Parent still owes 1040.00 EGP.')
        ->assertJsonPath('standing.state', 'ok');

    // The look-up handed over the bill as the page shows it, in whole currency units.
    $seen = $this->claude->resultSeenOn(2);
    expect($seen['error'])->toBeFalse()
        ->and($seen['data']['total'])->toBe(1)
        ->and($seen['data']['rows'][0])->toMatchArray([
            'payer' => 'Khaled Parent', 'children' => ['Yusuf Pupil'], 'month' => '2026-11',
            'total' => '1540.00', 'paid' => '500.00', 'remaining' => '1040.00', 'currency' => 'EGP',
        ]);

    // The question carries the day and who is asking; the instructions never change.
    $first = $this->claude->calls[0];
    expect($first['messages'][0]['content'])->toContain('Noor Academy')->toContain('Tuesday 2026-11-10, 15:00 (Africa/Cairo)')->toContain('Ibrahim Owner')->toContain('مين لسه مدفعش؟')
        ->and($first['system'])->toBe(AcademyAssistant::instructions())
        ->and($first['model'])->toBe('claude-haiku-5-5');

    // Two calls to the model, two rows on the meter, one turn kept.
    $usage = aiRows('ai_usage', $this->academy);
    expect($usage)->toHaveCount(2)
        ->and((int) $usage[0]->cost_micros)->toBe(AiBudget::cost('claude-haiku-5-5', 1000, 100))
        ->and((string) $usage[0]->user_id)->toBe((string) $this->owner->id);
    $turn = aiRows('ai_assistant_turns', $this->academy)->sole();
    expect($turn->status)->toBe('ANSWERED')
        ->and(json_decode($turn->tools))->toBe(['bills'])
        ->and((int) $turn->cost_micros)->toBe((int) $usage->sum('cost_micros'))
        ->and((string) $turn->conversation_id)->toBe($res->json('conversation_id'));
});

it('never hands the model a payment link, a phone number or another academy\'s rows', function () {
    $other = $this->createAcademy(overrides: ['name' => 'Other Academy']);
    $otherGuardian = $this->createGuardian($other, ['full_name' => 'Stranger Parent']);
    $this->createStudent($other, $otherGuardian, ['full_name' => 'Stranger Pupil']);
    $this->createInvoice($other, $otherGuardian, ['total_minor' => 99900, 'subtotal_minor' => 99900]);
    $this->clearTenantContext();

    $this->claude->wants('bills', ['status' => 'all'], 'a')->wants('students', [], 'b')->wants('student_file', ['student_id' => $this->student], 'c')->says('ok');
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/assistant/ask', ['question' => 'everything'])->assertOk()->assertJsonPath('status', 'answered');

    $all = $this->claude->resultSeenOn(2)['raw'].$this->claude->resultSeenOn(3)['raw'].$this->claude->resultSeenOn(4)['raw'];
    expect($all)->toContain('Yusuf Pupil')
        ->not->toContain($this->billToken)
        ->not->toContain('+201000000001')
        ->not->toContain('Stranger')
        ->not->toContain('999.00');
});

it('offers a person only the look-ups their own capabilities reach', function () {
    // The front desk enrols and books; it never sees the money: no bills, no salaries.
    $this->claude->wants('bills', ['status' => 'unpaid'])->says('You do not have permission to see the bills.');
    Sanctum::actingAs($this->desk);

    $this->postJson('/api/assistant/ask', ['question' => 'who has not paid?'])->assertOk()->assertJsonPath('status', 'answered');

    expect($this->claude->offered())->toContain('lessons', 'students', 'teachers')
        ->not->toContain('bills')->not->toContain('bills_summary')->not->toContain('salaries');

    // And a model that asks for one anyway is told no, with no data.
    $seen = $this->claude->resultSeenOn(2);
    expect($seen['error'])->toBeTrue()
        ->and($seen['data']['error'])->toBe('not_allowed')
        ->and($seen['raw'])->not->toContain('Khaled');
});

it('runs every look-up the owner is offered against the real pages', function () {
    Sanctum::actingAs($this->owner);
    $inputs = [
        'lessons' => ['from' => '2026-11-10', 'to' => '2026-11-11', 'student_id' => $this->student],
        'student_file' => ['student_id' => $this->student],
        'bills' => ['status' => 'all', 'month' => '2026-11'],
        'bills_summary' => ['month' => '2026-11'],
        'students' => ['search' => 'Yusuf', 'status' => 'REGULAR', 'teacher_id' => $this->teacher],
        'teacher_performance' => ['month' => '2026-11'],
        'trials' => ['date' => '2026-11-10'],
        'salaries' => ['month' => '2026-11'],
    ];

    $this->claude->says('warm-up');
    $this->postJson('/api/assistant/ask', ['question' => 'hello'])->assertOk();
    $offered = $this->claude->offered();
    expect($offered)->toBe(['lessons', 'unmarked_lessons', 'bills', 'bills_summary', 'students', 'student_file', 'teachers', 'teacher_performance', 'trials', 'packages_summary', 'salaries']);

    foreach ($offered as $i => $tool) {
        $this->claude->calls = [];
        $this->claude->wants($tool, $inputs[$tool] ?? [])->says('ok');
        $this->postJson('/api/assistant/ask', ['question' => "try {$tool}"])->assertOk()->assertJsonPath('status', 'answered');
        $seen = $this->claude->resultSeenOn(2);
        expect($seen['error'])->toBeFalse("{$tool} failed: {$seen['raw']}");
    }

    // The day's lesson, on the academy's clock (15:00 UTC is 17:00 in Cairo).
    $this->claude->calls = [];
    $this->claude->wants('lessons', ['from' => '2026-11-10'])->says('ok');
    $this->postJson('/api/assistant/ask', ['question' => 'today'])->assertOk();
    expect($this->claude->resultSeenOn(2)['data']['rows'][0])->toMatchArray([
        'date' => '2026-11-10', 'time' => '17:00', 'kind' => 'private', 'student' => 'Yusuf Pupil', 'teacher' => 'Mona Teacher', 'status' => 'SCHEDULED',
    ]);
});

it('tells the model what was wrong with a look-up instead of failing the question', function () {
    $this->claude->wants('lessons', ['from' => '2026-11-01', 'to' => '2027-03-01'], 'a')->wants('lessons', ['from' => 'tomorrow'], 'b')->says('ok');
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/assistant/ask', ['question' => 'lessons'])->assertOk()->assertJsonPath('status', 'answered');

    expect($this->claude->resultSeenOn(2)['data']['error'])->toBe('bad_input')
        ->and($this->claude->resultSeenOn(3)['data']['error'])->toBe('bad_input');
});

it('reminds the model of the conversation, and keeps one person\'s conversations from another', function () {
    $this->claude->says('Eleven lessons tomorrow.')->says('Three of them are with Mona.');
    Sanctum::actingAs($this->owner);

    $conversation = $this->postJson('/api/assistant/ask', ['question' => 'How many lessons tomorrow?'])->assertOk()->json('conversation_id');
    $this->postJson('/api/assistant/ask', ['question' => 'And with Mona?', 'conversation_id' => $conversation])->assertOk()
        ->assertJsonPath('conversation_id', $conversation);

    $second = $this->claude->calls[1]['messages'];
    expect($second)->toHaveCount(3)
        ->and($second[0])->toBe(['role' => 'user', 'content' => 'How many lessons tomorrow?'])
        ->and($second[1])->toBe(['role' => 'assistant', 'content' => 'Eleven lessons tomorrow.'])
        ->and($second[2]['content'])->toContain('And with Mona?');

    $this->getJson('/api/assistant')->assertOk()
        ->assertJsonPath('conversations.0.id', $conversation)
        ->assertJsonPath('conversations.0.questions', 2)
        ->assertJsonPath('conversations.0.title', 'How many lessons tomorrow?');
    $this->getJson("/api/assistant/conversations/{$conversation}")->assertOk()->assertJsonCount(2, 'turns');

    // The front desk cannot read it, and a question "in" it starts from nothing.
    $this->app['auth']->forgetGuards();
    Sanctum::actingAs($this->desk);
    $this->getJson("/api/assistant/conversations/{$conversation}")->assertNotFound();
    $this->getJson('/api/assistant')->assertOk()->assertJsonCount(0, 'conversations');
    $this->claude->says('hi');
    $this->postJson('/api/assistant/ask', ['question' => 'peek', 'conversation_id' => $conversation])->assertOk();
    expect($this->claude->calls[2]['messages'])->toHaveCount(1);
});

// ── who may ask ────────────────────────────────────────────────────────────

it('is closed to an academy that was not switched on, and to a role without assistant.use', function () {
    Sanctum::actingAs($this->teacherUser);
    $this->postJson('/api/assistant/ask', ['question' => 'anything'])->assertForbidden();

    aiSwitch($this->academy, false);
    $this->app['auth']->forgetGuards();
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/assistant/ask', ['question' => 'anything'])->assertStatus(402);
    $this->getJson('/api/assistant')->assertStatus(402);

    expect($this->claude->calls)->toBe([]);
});

// ── the meter and the cap ──────────────────────────────────────────────────

it('prices a call from the model\'s price list, in millionths of a dollar', function () {
    // Haiku: $0.10 in, $0.50 out per million; a cached read costs a tenth, a cache write 1.25x.
    expect(AiBudget::cost('claude-haiku-5-5', 10_000, 0))->toBe(1_000)
        ->and(AiBudget::cost('claude-haiku-5-5', 0, 10_000))->toBe(5_000)
        ->and(AiBudget::cost('claude-haiku-5-5', 0, 0, 10_000, 0))->toBe(100)
        ->and(AiBudget::cost('claude-haiku-5-5', 0, 0, 0, 10_000))->toBe(1_250)
        // Past 100K tokens of prompt Haiku is on its long-prompt prices ($0.50 / $2.50).
        ->and(AiBudget::cost('claude-haiku-5-5', 200_000, 1000))->toBe(102_500)
        ->and(AiBudget::cost('claude-opus-5-6', 1_000_000, 1_000_000))->toBe(24_000_000)
        // A model missing from the list is charged at the dearest one.
        ->and(AiBudget::cost('claude-unknown', 1_000_000, 0))->toBe(4_000_000);
});

it('stops answering once the month\'s cap is spent, without calling the model', function () {
    aiSettings($this->academy, ['model' => 'claude-haiku-5-5', 'monthly_cap_cents' => 200, 'on_cap' => 'downgrade']);
    aiSpend($this->academy, 2_000_000); // $2.00 of a $2.00 cap
    Sanctum::actingAs($this->owner);

    $this->postJson('/api/assistant/ask', ['question' => 'anything'])->assertOk()
        ->assertJsonPath('status', 'capped')
        ->assertJsonPath('error', 'cap_reached')
        ->assertJsonPath('answer', null)
        ->assertJsonPath('standing', ['state' => 'capped', 'used_percent' => 100]);

    expect($this->claude->calls)->toBe([])
        ->and(aiRows('ai_assistant_turns', $this->academy))->toHaveCount(0);
});

it('counts only this month toward the cap', function () {
    aiSettings($this->academy, ['model' => 'claude-haiku-5-5', 'monthly_cap_cents' => 200, 'on_cap' => 'downgrade']);
    $this->asAcademy($this->academy);
    DB::table('ai_usage')->insert(['academy_id' => $this->academy, 'feature' => 'assistant', 'model' => 'claude-haiku-5-5', 'cost_micros' => 2_000_000, 'created_at' => '2026-10-31 23:59:00+00']);
    $this->clearTenantContext();

    $this->claude->says('fresh month');
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/assistant/ask', ['question' => 'anything'])->assertOk()->assertJsonPath('status', 'answered')->assertJsonPath('standing.used_percent', 0);
});

it('moves a client on a dearer model to the cheapest one near its cap, unless told to stop instead', function () {
    aiSettings($this->academy, ['model' => 'claude-opus-5-6', 'monthly_cap_cents' => 1000, 'on_cap' => 'downgrade']);
    Sanctum::actingAs($this->owner);

    $this->claude->says('on its own model');
    $this->postJson('/api/assistant/ask', ['question' => 'one'])->assertOk()->assertJsonPath('standing.state', 'ok');
    expect($this->claude->calls[0]['model'])->toBe('claude-opus-5-6');

    aiSpend($this->academy, 8_000_000); // 80% of $10
    $this->claude->says('on the cheapest');
    $this->postJson('/api/assistant/ask', ['question' => 'two'])->assertOk()->assertJsonPath('status', 'answered')->assertJsonPath('standing.state', 'saving');
    expect($this->claude->calls[1]['model'])->toBe('claude-haiku-5-5');

    aiSettings($this->academy, ['on_cap' => 'stop']);
    $this->claude->says('still its own');
    $this->postJson('/api/assistant/ask', ['question' => 'three'])->assertOk()->assertJsonPath('standing.state', 'ok');
    expect($this->claude->calls[2]['model'])->toBe('claude-opus-5-6');
});

it('limits how many questions one person asks in an hour', function () {
    config(['ai.assistant.per_user_hourly' => 2]);
    $this->claude->says('1')->says('2');
    Sanctum::actingAs($this->owner);

    $this->postJson('/api/assistant/ask', ['question' => 'one'])->assertOk()->assertJsonPath('status', 'answered');
    $this->postJson('/api/assistant/ask', ['question' => 'two'])->assertOk()->assertJsonPath('status', 'answered');
    $this->postJson('/api/assistant/ask', ['question' => 'three'])->assertOk()->assertJsonPath('status', 'rate_limited');
    expect($this->claude->calls)->toHaveCount(2);
});

// ── when the model lets us down ────────────────────────────────────────────

it('keeps what was spent and says why when Claude cannot be reached', function () {
    $this->claude->wants('teachers');
    $this->claude->script[] = new AiUnavailable('overloaded');
    Sanctum::actingAs($this->owner);

    $this->postJson('/api/assistant/ask', ['question' => 'teachers?'])->assertOk()
        ->assertJsonPath('status', 'failed')->assertJsonPath('error', 'overloaded')->assertJsonPath('answer', null);

    expect(aiRows('ai_usage', $this->academy))->toHaveCount(1)
        ->and(aiRows('ai_assistant_turns', $this->academy)->sole()->status)->toBe('FAILED');
});

it('gives up on a question that keeps asking for look-ups, and on a refusal', function () {
    config(['ai.assistant.max_steps' => 2]);
    $this->claude->wants('teachers', [], 'a')->wants('teachers', [], 'b');
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/assistant/ask', ['question' => 'loop'])->assertOk()->assertJsonPath('status', 'failed')->assertJsonPath('error', 'too_many_steps');

    $this->claude->script[] = new ClaudeReply('refusal', [], '', [], 50, 0);
    $this->postJson('/api/assistant/ask', ['question' => 'refused'])->assertOk()->assertJsonPath('status', 'refused');
    expect(aiRows('ai_assistant_turns', $this->academy)->pluck('status')->all())->toBe(['FAILED', 'REFUSED']);
});

it('strips the bold marks a model adds to a plain-text answer', function () {
    $this->claude->says('There are **8 lessons** not marked.');
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/assistant/ask', ['question' => 'unmarked?'])->assertOk()->assertJsonPath('answer', 'There are 8 lessons not marked.');
});

// ── the door the look-ups go through ───────────────────────────────────────

it('reads only the signed-in panel\'s GET routes', function () {
    $this->claude->says('ok');
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/assistant/ask', ['question' => 'prime the context'])->assertOk();

    // Called the way a look-up calls it: inside a request, as the owner.
    Route::get('/api/_probe', function () {
        $api = app(InternalApi::class);

        return response()->json([
            'teachers' => $api->get('/teachers')['status'],
            'admin' => $api->get('/admin/clients')['status'],
            'public' => $api->get('/health')['status'],
            'missing' => $api->get('/no-such-page')['status'],
            'post_only' => $api->get('/assistant/ask')['status'],
            'not_in_plan' => $api->get('/courses')['status'],
        ]);
    })->middleware(['api', 'auth:sanctum', 'tenant.context']);

    $this->getJson('/api/_probe')->assertOk()->assertExactJson([
        'teachers' => 200, 'admin' => 404, 'public' => 404, 'missing' => 404, 'post_only' => 404, 'not_in_plan' => 402,
    ]);
});

// ── Super Admin: a client's model and cap ──────────────────────────────────

it('lets a Super Admin set a client\'s model and cap, and nobody else', function () {
    $admin = $this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-ai@test.local']);
    $this->clearTenantContext();
    aiSpend($this->academy, 1_500_000);

    Sanctum::actingAs($admin);
    $this->getJson("/api/admin/clients/{$this->academy}/ai")->assertOk()
        ->assertJsonPath('enabled', true)
        ->assertJsonPath('settings.model', 'claude-haiku-5-5')
        ->assertJsonPath('settings.cap_cents', 300)
        ->assertJsonPath('settings.is_default', true)
        ->assertJsonPath('month.spent_micros', 1_500_000)
        ->assertJsonPath('month.cap_micros', 3_000_000)
        ->assertJsonCount(3, 'models');

    $this->putJson("/api/admin/clients/{$this->academy}/ai", ['model' => 'claude-sonnet-5-6', 'monthly_cap_cents' => 1500, 'on_cap' => 'stop'])->assertOk()
        ->assertJsonPath('settings.model', 'claude-sonnet-5-6')
        ->assertJsonPath('settings.cap_cents', 1500)
        ->assertJsonPath('settings.on_cap', 'stop')
        ->assertJsonPath('settings.is_default', false);
    $this->putJson("/api/admin/clients/{$this->academy}/ai", ['model' => 'gpt-4', 'monthly_cap_cents' => 100, 'on_cap' => 'stop'])->assertStatus(422);

    $this->getJson('/api/admin/ai/usage')->assertOk()
        ->assertJsonPath('total_micros', 1_500_000)
        ->assertJsonPath('clients.0.name', 'Noor Academy')
        ->assertJsonPath('clients.0.cost_micros', 1_500_000);

    $this->enterAcademyAsSuperAdmin($this->academy);
    expect(DB::table('audit_log')->where('action', 'ai.settings_changed')->where('entity_id', $this->academy)->count())->toBe(1);
    $this->clearTenantContext();

    // The academy's owner reads neither the money nor the switch.
    $this->app['auth']->forgetGuards();
    Sanctum::actingAs($this->owner);
    $this->getJson("/api/admin/clients/{$this->academy}/ai")->assertForbidden();
    $this->putJson("/api/admin/clients/{$this->academy}/ai", ['model' => 'claude-opus-5-6', 'monthly_cap_cents' => 99999, 'on_cap' => 'stop'])->assertForbidden();
    $this->getJson('/api/admin/ai/usage')->assertForbidden();
});

it('keeps an academy from writing its own model and cap, even straight in the database', function () {
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('ai_settings')->insert(['academy_id' => $this->academy, 'model' => 'claude-haiku-5-5', 'monthly_cap_cents' => 100, 'on_cap' => 'stop']);

    // The owner's own session: the row is theirs to read and nobody's to change.
    $this->asAcademy($this->academy, 'ACADEMY_OWNER', $this->owner->id);
    expect(DB::table('ai_settings')->where('academy_id', $this->academy)->value('monthly_cap_cents'))->toBe(100)
        ->and(DB::table('ai_settings')->where('academy_id', $this->academy)->update(['monthly_cap_cents' => 99999, 'model' => 'claude-opus-5-6']))->toBe(0)
        // Deleting the row would put the client back on the default cap: also refused.
        ->and(DB::table('ai_settings')->where('academy_id', $this->academy)->delete())->toBe(0);

    $other = $this->createAcademy();
    $this->asAcademy($other, 'ACADEMY_OWNER');
    expect(fn () => DB::transaction(fn () => DB::table('ai_settings')->insert(['academy_id' => $other, 'model' => 'claude-opus-5-6', 'monthly_cap_cents' => 99999, 'on_cap' => 'stop'])))
        ->toThrow(QueryException::class)
        // And one academy never sees another's row.
        ->and(DB::table('ai_settings')->count())->toBe(0);

    $this->enterAcademyAsSuperAdmin($this->academy);
    expect(DB::table('ai_settings')->where('academy_id', $this->academy)->value('monthly_cap_cents'))->toBe(100);
    $this->clearTenantContext();
});
