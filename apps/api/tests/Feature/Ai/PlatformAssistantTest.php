<?php

declare(strict_types=1);

use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\InternalApi;
use App\Services\Ai\PlatformAssistant;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Support\ScriptedClaude;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * المساعد in the Super Admin's panel: he asks about the company and Claude answers from his own
 * pages, read only. Claude is a scripted stand-in: what is tested is who may ask, what a look-up
 * hands over, the record and the cap.
 */
beforeEach(function () {
    Carbon::setTestNow('2026-11-10 13:00:00');
    $this->academy = $this->createAcademy(overrides: ['name' => 'Noor Academy']);
    $this->guardian = $this->createGuardian($this->academy, ['full_name' => 'Khaled Parent', 'whatsapp_phone' => '+201000000001']);
    $this->createStudent($this->academy, $this->guardian, ['full_name' => 'Yusuf Pupil']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-pa@test.local']);
    $this->admin = $this->makeUser(null, 'SUPER_ADMIN', ['email' => 'admin-pa@test.local']);
    $this->clearTenantContext();

    $this->claude = new ScriptedClaude;
    app()->instance(Claude::class, $this->claude);
});

afterEach(fn () => Carbon::setTestNow());

function platformTurns(): Collection
{
    test()->asSuperAdmin();
    $rows = DB::table('platform_ai_turns')->orderBy('created_at')->orderBy('id')->get();
    test()->clearTenantContext();

    return $rows;
}

it('answers the Super Admin from his own pages, and keeps the turn with what it cost', function () {
    $this->claude->wants('clients', ['search' => 'noor'])->says('**Noor Academy** is active.');
    Sanctum::actingAs($this->admin);

    $res = $this->postJson('/api/admin/assistant/ask', ['question' => 'ايه أخبار Noor؟'])->assertOk()
        ->assertJsonPath('status', 'answered')->assertJsonPath('answer', 'Noor Academy is active.');

    $seen = $this->claude->resultSeenOn(2);
    expect($seen['error'])->toBeFalse()
        ->and($seen['data']['matching'])->toBe(1)
        ->and($seen['data']['rows'][0]['name'])->toBe('Noor Academy')
        ->and($this->claude->calls[0]['system'])->toBe(PlatformAssistant::instructions())
        ->and($this->claude->calls[0]['messages'][0]['content'])->toContain('2026-11-10 15:00')->toContain('ايه أخبار Noor؟');

    $turn = platformTurns()->sole();
    expect($turn->status)->toBe('ANSWERED')
        ->and(json_decode($turn->tools))->toBe(['clients'])
        ->and((int) $turn->cost_micros)->toBeGreaterThan(0)
        ->and((string) $turn->conversation_id)->toBe($res->json('conversation_id'));
});

it('runs every look-up it offers, and none hands over a phone, an email, an id or a client\'s own people', function () {
    Sanctum::actingAs($this->admin);
    $this->claude->says('warm-up');
    $this->postJson('/api/admin/assistant/ask', ['question' => 'hello'])->assertOk();
    $offered = $this->claude->offered();
    expect($offered)->toBe(['clients', 'dues', 'payments', 'attention', 'support', 'sales_leads', 'company', 'ai_usage']);

    foreach ($offered as $tool) {
        $this->claude->calls = [];
        $this->claude->wants($tool)->says('ok');
        $this->postJson('/api/admin/assistant/ask', ['question' => "try {$tool}"])->assertOk()->assertJsonPath('status', 'answered');
        $seen = $this->claude->resultSeenOn(2);
        expect($seen['error'])->toBeFalse("{$tool} failed: {$seen['raw']}")
            ->and($seen['raw'])->not->toContain('+201000000001')->not->toContain('Yusuf')->not->toContain('@test.local')->not->toContain($this->academy);
    }
});

it('reminds the model of the conversation', function () {
    $this->claude->says('One client.')->says('It is Noor Academy.');
    Sanctum::actingAs($this->admin);
    $id = $this->postJson('/api/admin/assistant/ask', ['question' => 'How many clients?'])->json('conversation_id');
    $this->postJson('/api/admin/assistant/ask', ['question' => 'Which one?', 'conversation_id' => $id])->assertOk()->assertJsonPath('conversation_id', $id);

    expect($this->claude->calls[1]['messages'])->toHaveCount(3)
        ->and($this->claude->calls[1]['messages'][1])->toBe(['role' => 'assistant', 'content' => 'One client.']);
});

it('is closed to an academy, whose own assistant can never read an admin page', function () {
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/admin/assistant/ask', ['question' => 'who owes you?'])->assertForbidden();
    expect($this->claude->calls)->toBe([]);

    Route::get('/api/_probe', fn () => response()->json([
        app(InternalApi::class)->platform('/admin/clients')['status'],
        app(InternalApi::class)->get('/admin/clients')['status'],
    ]))->middleware(['api', 'auth:sanctum', 'tenant.context']);
    $this->getJson('/api/_probe')->assertOk()->assertExactJson([403, 404]);
});

it('keeps its record out of every academy\'s reach', function () {
    $this->claude->says('ok');
    Sanctum::actingAs($this->admin);
    $this->postJson('/api/admin/assistant/ask', ['question' => 'private'])->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('platform_ai_turns')->count())->toBe(0);
    expect(fn () => DB::transaction(fn () => DB::table('platform_ai_turns')->insert([
        'user_id' => $this->owner->id, 'conversation_id' => $this->academy, 'question' => 'x', 'status' => 'FAILED', 'model' => 'm',
    ])))->toThrow(QueryException::class);
});

it('stops at the month\'s cap without calling the model', function () {
    config(['ai.platform.monthly_cap_cents' => 1]);
    $this->claude->says('dear', 200_000, 1000);
    Sanctum::actingAs($this->admin);
    $this->postJson('/api/admin/assistant/ask', ['question' => 'one'])->assertJsonPath('status', 'answered');
    $this->postJson('/api/admin/assistant/ask', ['question' => 'two'])->assertOk()->assertJsonPath('status', 'capped')->assertJsonPath('answer', null);
    expect($this->claude->calls)->toHaveCount(1);
});

it('says so when Claude cannot be reached', function () {
    $this->claude->script[] = new AiUnavailable('overloaded');
    Sanctum::actingAs($this->admin);
    $this->postJson('/api/admin/assistant/ask', ['question' => 'anything'])->assertOk()->assertJsonPath('status', 'failed')->assertJsonPath('answer', null);
    expect(platformTurns()->sole()->status)->toBe('FAILED');
});
