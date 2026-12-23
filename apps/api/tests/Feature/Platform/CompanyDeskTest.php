<?php

declare(strict_types=1);

use App\Services\ClientPurge;
use App\Services\CompanyDesk;
use App\Services\Whatsapp\PlatformWhatsApp;
use App\Support\AuthContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The company's own desk (`/api/admin/company`): people and salaries, spending, what a client costs to
 * run, tasks, what was put off, and the how-to notes. It is the platform's alone, every write answers
 * with the whole of it, and past months are never rewritten.
 */
beforeEach(function () {
    $this->clearTenantContext();
    $this->client = $this->createAcademy(overrides: ['name' => 'A client', 'subdomain' => 'a-client']);
    $this->owner = $this->makeUser($this->client, 'ACADEMY_OWNER', ['email' => 'owner@a-client.test']);
    $this->clearTenantContext();
    $this->admin = $this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-desk@test.local', 'full_name' => 'Desk Admin']);
    $this->today = CompanyDesk::today();
});

function deskMember(array $over = []): string
{
    return test()->postJson('/api/admin/company/members', $over + ['name' => 'Mona', 'role' => 'SUPPORT', 'salary_minor' => 700000])
        ->assertOk()->json('members.0.id');
}

it('belongs to the platform: a client can neither read it nor write it', function () {
    $this->getJson('/api/admin/company')->assertUnauthorized();
    Sanctum::actingAs($this->owner);

    $this->getJson('/api/admin/company')->assertForbidden();
    $this->getJson('/api/admin/company/rates')->assertForbidden();
    $this->postJson('/api/admin/company/expenses', [])->assertForbidden();
    $this->postJson('/api/admin/company/tasks', [])->assertForbidden();
    $this->putJson("/api/admin/company/client-costs/{$this->client}", ['monthly_minor' => 1])->assertForbidden();
    $this->putJson('/api/admin/company/marks', ['item' => 'ticket:1'])->assertForbidden();
});

it('hides what a client costs us from that client, even below the app', function () {
    Sanctum::actingAs($this->admin);
    $this->putJson("/api/admin/company/client-costs/{$this->client}", ['monthly_minor' => 25000])->assertOk();

    $this->asAcademy($this->client);
    expect(DB::table('company_client_costs')->count())->toBe(0);
});

it('keeps the people who work here, one name each', function () {
    Sanctum::actingAs($this->admin);
    $id = deskMember();

    $this->postJson('/api/admin/company/members', ['name' => ' mona ', 'role' => 'SALES', 'salary_minor' => 0])->assertJsonValidationErrors('name');
    $this->postJson('/api/admin/company/members', ['name' => 'X', 'role' => 'OWNER', 'salary_minor' => 0])->assertJsonValidationErrors('role');
    $this->patchJson("/api/admin/company/members/$id", ['name' => 'Mona', 'salary_minor' => 750000, 'active' => false])->assertOk()
        ->assertJsonPath('members.0.salary_minor', 750000)->assertJsonPath('members.0.active', false);
});

it('pays a salary once a month, at what it was then', function () {
    Sanctum::actingAs($this->admin);
    $id = deskMember();
    $month = $this->today->format('Y-m');

    $paid = $this->postJson("/api/admin/company/members/$id/salaries", ['month' => $month])->assertOk()->json('salaries.0');
    expect($paid)->toMatchArray(['member_id' => $id, 'month' => "$month-01", 'amount_minor' => 700000, 'paid_by_name' => 'Desk Admin']);
    $this->postJson("/api/admin/company/members/$id/salaries", ['month' => $month])->assertJsonValidationErrors('salary');
    $this->postJson("/api/admin/company/members/$id/salaries", ['month' => $this->today->addMonthsNoOverflow(1)->format('Y-m')])->assertJsonValidationErrors('month');

    // A raise does not touch what was already paid.
    $this->patchJson("/api/admin/company/members/$id", ['salary_minor' => 900000])->assertOk()->assertJsonPath('salaries.0.amount_minor', 700000);
    $this->deleteJson("/api/admin/company/salaries/{$paid['id']}")->assertOk()->assertJsonPath('salaries', []);

    $this->patchJson("/api/admin/company/members/$id", ['active' => false])->assertOk();
    $this->postJson("/api/admin/company/members/$id/salaries", ['month' => $month])->assertJsonValidationErrors('salary');
});

it('records what was spent, and stops a fixed cost without rewriting the months behind it', function () {
    Sanctum::actingAs($this->admin);
    $lastMonth = $this->today->startOfMonth()->subMonth();
    $fixed = ['title' => 'Tools', 'scope' => null, 'category' => 'FIXED', 'amount_minor' => 180000, 'spent_on' => $lastMonth->toDateString()];

    $id = $this->postJson('/api/admin/company/expenses', $fixed)->assertOk()->json('expenses.0.id');
    $this->postJson("/api/admin/company/expenses/$id/remove", ['month' => $this->today->format('Y-m')])->assertJsonValidationErrors('reason');
    $this->postJson("/api/admin/company/expenses/$id/remove", ['month' => $this->today->format('Y-m'), 'reason' => 'Cancelled it'])->assertOk()
        ->assertJsonPath('expenses.0.ended_on', $this->today->format('Y-m').'-01');
    // Removed in its own first month, there is nothing behind it to keep.
    $this->postJson("/api/admin/company/expenses/$id/remove", ['month' => $lastMonth->format('Y-m'), 'reason' => 'Typed twice'])->assertOk()->assertJsonPath('expenses', []);
    expect(PlatformWhatsApp::asPlatform(fn () => DB::table('company_expenses')->where('id', $id)->value('removed_reason')))->toBe('Typed twice');
});

it('takes a campaign with what it brought, and refuses more customers than leads', function () {
    Sanctum::actingAs($this->admin);
    $ad = ['title' => 'Ad', 'scope' => 'quran', 'category' => 'MARKETING', 'amount_minor' => 160000, 'spent_on' => $this->today->toDateString(), 'leads_count' => 20, 'customers_count' => 3];

    $this->postJson('/api/admin/company/expenses', ['customers_count' => 21] + $ad)->assertJsonValidationErrors('customers_count');
    $this->postJson('/api/admin/company/expenses', ['scope' => 'elsewhere'] + $ad)->assertJsonValidationErrors('scope');
    $this->postJson('/api/admin/company/expenses', $ad)->assertOk()->assertJsonPath('expenses.0.leads_count', 20);
    // The counts belong to campaigns only.
    $this->postJson('/api/admin/company/expenses', ['category' => 'VARIABLE'] + $ad)->assertOk()->assertJsonPath('expenses.0.leads_count', null);
});

it('knows what a client costs to run, or says it does not know', function () {
    Sanctum::actingAs($this->admin);
    $url = "/api/admin/company/client-costs/{$this->client}";

    $this->getJson('/api/admin/company')->assertOk()->assertJsonPath('client_costs', []);
    $this->putJson($url, ['monthly_minor' => 0])->assertOk()->assertJsonPath('client_costs.0.monthly_minor', 0);
    $this->putJson($url, ['monthly_minor' => null])->assertOk()->assertJsonPath('client_costs', []);
    $this->putJson('/api/admin/company/client-costs/'.Str::uuid(), ['monthly_minor' => 5])->assertNotFound();
});

it('keeps tasks written by hand, alone or one for each client', function () {
    Sanctum::actingAs($this->admin);
    $body = ['title' => 'Call them', 'scope' => 'quran', 'due_on' => $this->today->toDateString()];

    $task = $this->postJson('/api/admin/company/tasks', $body + ['client_ids' => [$this->client]])->assertOk()->json('tasks.0');
    expect($task)->toMatchArray(['client_id' => $this->client, 'client_name' => 'A client', 'done_at' => null, 'created_by_name' => 'Desk Admin']);
    $this->postJson('/api/admin/company/tasks', $body + ['client_ids' => [(string) Str::uuid()]])->assertNotFound();
    $this->patchJson("/api/admin/company/tasks/{$task['id']}", ['done' => true])->assertOk();
    expect($this->getJson('/api/admin/company')->json('tasks.0.done_at'))->not->toBeNull();
    $this->patchJson("/api/admin/company/tasks/{$task['id']}", ['done' => false])->assertOk()->assertJsonPath('tasks.0.done_at', null);

    // One written for next week can be brought back to today.
    $later = $this->postJson('/api/admin/company/tasks', ['title' => 'Later', 'scope' => null, 'due_on' => $this->today->addWeek()->toDateString()])->assertOk()->json('tasks.1.id');
    $this->putJson('/api/admin/company/marks', ['item' => "task:$later", 'put_off_to' => null])->assertOk();
    expect($this->getJson('/api/admin/company')->json('tasks.1.due_on'))->toBe($this->today->toDateString());
});

it('puts an item off with a reason, hands it over, and keeps the one when the other changes', function () {
    Sanctum::actingAs($this->admin);
    $member = deskMember();
    $item = 'ticket:'.Str::uuid();
    $friday = $this->today->addDays(3)->toDateString();

    $this->putJson('/api/admin/company/marks', ['item' => $item, 'put_off_to' => $friday])->assertJsonValidationErrors('reason');
    $this->putJson('/api/admin/company/marks', ['item' => $item, 'put_off_to' => $this->today->toDateString(), 'reason' => 'x'])->assertJsonValidationErrors('put_off_to');
    $this->putJson('/api/admin/company/marks', ['item' => 'drop table'])->assertJsonValidationErrors('item');
    $this->putJson('/api/admin/company/marks', ['item' => $item, 'member_id' => (string) Str::uuid()])->assertJsonValidationErrors('member_id');

    $this->putJson('/api/admin/company/marks', ['item' => $item, 'put_off_to' => $friday, 'reason' => 'Waiting for their file'])->assertOk();
    $this->putJson('/api/admin/company/marks', ['item' => $item, 'member_id' => $member])->assertOk()
        ->assertJsonPath('marks', [['item' => $item, 'put_off_to' => $friday, 'reason' => 'Waiting for their file', 'member_id' => $member]]);
    $this->putJson('/api/admin/company/marks', ['item' => $item, 'put_off_to' => null])->assertOk()
        ->assertJsonPath('marks', [['item' => $item, 'put_off_to' => null, 'reason' => null, 'member_id' => $member]]);
});

it('keeps the how-to notes, and the switch between working alone and as a team', function () {
    Sanctum::actingAs($this->admin);
    $id = $this->postJson('/api/admin/company/guides', ['title' => 'Link a number', 'body' => 'Open the client.'])->assertOk()->json('guides.0.id');
    $this->putJson("/api/admin/company/guides/$id", ['title' => 'Link a number', 'body' => 'Open the client, then services.'])->assertOk()
        ->assertJsonPath('guides.0.body', 'Open the client, then services.');
    $this->deleteJson("/api/admin/company/guides/$id")->assertOk()->assertJsonPath('guides', []);

    $this->getJson('/api/admin/company')->assertJsonPath('team_mode', false);
    $this->patchJson('/api/admin/settings', ['settings' => [CompanyDesk::TEAM_MODE => true]])->assertOk();
    $this->getJson('/api/admin/company')->assertJsonPath('team_mode', true);
});

it('offers the trial length the owner chose, and the system\'s own until a sensible one is', function () {
    Sanctum::actingAs($this->admin);
    $this->getJson('/api/admin/company')->assertJsonPath('trial_days', config('billing.trial_days'))->assertJsonPath('task_alerts', true);

    $this->patchJson('/api/admin/settings', ['settings' => [CompanyDesk::TRIAL_DAYS => 12, CompanyDesk::TASK_ALERTS => false]])->assertOk();
    $this->getJson('/api/admin/company')->assertJsonPath('trial_days', 12)->assertJsonPath('task_alerts', false);

    $this->patchJson('/api/admin/settings', ['settings' => [CompanyDesk::TRIAL_DAYS => 0]])->assertOk();
    $this->getJson('/api/admin/company')->assertJsonPath('trial_days', config('billing.trial_days'));
});

it('lets a client with a cost and a task be deleted, and takes both with it', function () {
    Sanctum::actingAs($this->admin);
    $this->putJson("/api/admin/company/client-costs/{$this->client}", ['monthly_minor' => 25000])->assertOk();
    $this->postJson('/api/admin/company/tasks', ['title' => 'Call them', 'scope' => null, 'due_on' => $this->today->toDateString(), 'client_ids' => [$this->client]])->assertOk();

    app(ClientPurge::class)->purge($this->client, new AuthContext($this->admin->id, null, 'SUPER_ADMIN', []));

    $this->getJson('/api/admin/company')->assertOk()->assertJsonPath('client_costs', [])->assertJsonPath('tasks', []);
});

it('reads what a foreign payment is worth in pounds today, and says so when nobody can tell', function () {
    Cache::flush();
    $up = true;
    // One fake with a switch: a second Http::fake in a test would be ignored.
    Http::fake(function () use (&$up) {
        return $up
            ? Http::response(['result' => 'success', 'time_last_update_unix' => 1_790_000_000, 'base_code' => 'EGP', 'rates' => ['EGP' => 1, 'USD' => 0.02]])
            : Http::response('down', 500);
    });
    Sanctum::actingAs($this->admin);

    $body = $this->getJson('/api/admin/company/rates')->assertOk()->assertJsonPath('home', 'EGP')->json();
    expect((float) collect($body['rates'])->firstWhere('currency', 'USD')['to_home'])->toBe(50.0);

    Cache::flush();
    $up = false;
    $this->getJson('/api/admin/company/rates')->assertOk()->assertJson(['available' => false, 'rates' => []]);
});
