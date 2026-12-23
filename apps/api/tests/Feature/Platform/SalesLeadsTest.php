<?php

declare(strict_types=1);

use App\Demo\QuranDemo;
use App\Demo\TrialIdentity;
use App\Services\ModuleBilling;
use Carbon\CarbonImmutable;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesSchedules;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

/**
 * Super Admin → Sales (`/api/admin/sales/leads`). What is pinned here:
 *   - the pipeline is the platform's alone: an academy owner gets 403;
 *   - a lead is added, staged, given a follow-up date and a timeline, and counted;
 *   - "open trial" builds a demo academy under the lead's own name and address, on a trial,
 *     with a login that works — and touches no other academy;
 *   - "delete trial" removes exactly that academy, and refuses one that became a paying client.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->neighbour = $this->createAcademy(overrides: ['name' => 'A paying client', 'subdomain' => 'paying-client']);
    $this->neighbourOwner = $this->makeUser($this->neighbour, 'ACADEMY_OWNER', ['email' => 'owner@paying-client.test']);
    $this->createSession($this->neighbour, $this->createStudent($this->neighbour), $this->createTeacher($this->neighbour));
    $this->clearTenantContext();

    $this->admin = $this->makeUser(null, 'SUPER_ADMIN', ['email' => 'sa-sales@test.local', 'full_name' => 'Sales Admin']);
});

function salesLead(array $body = []): array
{
    return test()->postJson('/api/admin/sales/leads', $body + ['name' => 'Omar', 'phone' => '+20 100 123 4567'])
        ->assertCreated()->json('lead');
}

it('belongs to the platform: an academy owner cannot read or write it', function () {
    Sanctum::actingAs($this->neighbourOwner);

    $this->getJson('/api/admin/sales/leads')->assertForbidden();
    $this->postJson('/api/admin/sales/leads', ['name' => 'X'])->assertForbidden();
});

it('adds a lead, stages it, and keeps a timeline and the counts', function () {
    Sanctum::actingAs($this->admin);

    $lead = salesLead(['academy_name' => 'نور الهدى', 'kind' => 'QURAN', 'students_count' => 200, 'source' => 'INSTAGRAM_AD']);
    expect($lead['phone'])->toBe('+201001234567')
        ->and($lead['stage'])->toBe('NEW')
        ->and($lead['trial'])->toBeNull()
        ->and($lead['follow_up_due'])->toBeFalse();

    // A follow-up dated today is due; closing the lead makes the same date quiet.
    $today = now('Africa/Cairo')->toDateString();
    $patched = $this->patchJson("/api/admin/sales/leads/{$lead['id']}", ['stage' => 'QUOTED', 'offer' => '1500 / month', 'follow_up_on' => $today])
        ->assertOk()->json();
    expect($patched['lead']['stage'])->toBe('QUOTED')
        ->and($patched['lead']['follow_up_due'])->toBeTrue()
        ->and($patched['counts'])->toMatchArray(['NEW' => 0, 'QUOTED' => 1, 'total' => 1, 'due' => 1]);

    $this->postJson("/api/admin/sales/leads/{$lead['id']}/events", ['kind' => 'CONTACT', 'body' => 'Called, wants a demo'])
        ->assertCreated()
        ->assertJsonPath('event.kind', 'CONTACT')
        ->assertJsonPath('event.actor_name', 'Sales Admin');

    $shown = $this->getJson("/api/admin/sales/leads/{$lead['id']}")->assertOk()->json();
    expect($shown['lead']['last_contact_at'])->not->toBeNull()
        ->and(array_column($shown['events'], 'kind'))->toBe(['CONTACT', 'STAGE', 'STAGE'])
        ->and($shown['events'][1]['body'])->toBe('NEW → QUOTED');

    salesLead(['name' => 'Second', 'phone' => null, 'handle' => '@second']);
    $this->getJson('/api/admin/sales/leads?filter[due]=1')->assertOk()->assertJsonPath('total', 1)->assertJsonPath('rows.0.id', $lead['id']);
    $this->getJson('/api/admin/sales/leads?search=second')->assertOk()->assertJsonPath('total', 1);

    $this->patchJson("/api/admin/sales/leads/{$lead['id']}", ['stage' => 'LOST', 'lost_reason' => 'Too expensive'])
        ->assertOk()->assertJsonPath('lead.follow_up_due', false)->assertJsonPath('counts.due', 0);

    $this->patchJson("/api/admin/sales/leads/{$lead['id']}", ['phone' => 'not a number'])->assertStatus(422);
    $this->deleteJson("/api/admin/sales/leads/{$lead['id']}")->assertNoContent();
    $this->getJson("/api/admin/sales/leads/{$lead['id']}")->assertNotFound();
});

it('opens a trial account under the lead\'s own name, and deletes exactly that account', function () {
    Sanctum::actingAs($this->admin);
    $lead = salesLead(['kind' => 'QURAN']);

    $this->asSuperAdmin();
    $academiesBefore = DB::table('academies')->count();
    $this->clearTenantContext();

    // The queue is sync under test, so the build has finished by the time this answers.
    $this->postJson("/api/admin/sales/leads/{$lead['id']}/trial", ['kind' => 'quran', 'academy_name' => 'أكاديمية الفرقان'])
        ->assertStatus(202);
    $this->clearTenantContext();
    Sanctum::actingAs($this->admin);

    $trial = $this->getJson("/api/admin/sales/leads/{$lead['id']}")->assertOk()->assertJsonPath('lead.stage', 'TRIAL')->json('lead.trial');
    expect($trial['status'])->toBe('READY', (string) ($trial['error'] ?? ''))
        ->and($trial['academy_name'])->toBe('أكاديمية الفرقان')
        ->and($trial['email'])->toMatch('/^owner@try-[a-z0-9]{6}\.demo$/')
        ->and($trial['password'])->toStartWith('Try-')
        ->and($trial['url'])->toEndWith('/login')
        ->and($trial['expires_at'])->not->toBeNull()
        // Nobody has signed in yet, whatever the demo's own history says.
        ->and($trial['last_login_at'])->toBeNull();

    $academyId = $trial['academy_id'];
    $this->enterAcademyAsSuperAdmin($academyId);
    $academy = DB::table('academies')->where('id', $academyId)->first();
    $sub = app(ModuleBilling::class)->current($academyId, 'MANAGEMENT');
    $owner = DB::table('users')->where('academy_id', $academyId)->where('email', $trial['email'])->first();
    $emails = DB::table('users')->where('academy_id', $academyId)->pluck('email');
    $students = DB::table('students')->where('academy_id', $academyId)->count();
    $this->clearTenantContext();

    expect($academy->name)->toBe('أكاديمية الفرقان')
        ->and($academy->subdomain)->toStartWith('try-')
        ->and((bool) $sub->is_trial)->toBeTrue()
        ->and(CarbonImmutable::parse($sub->trial_end)->isFuture())->toBeTrue()
        ->and(Hash::check($trial['password'], $owner->password))->toBeTrue()
        ->and($emails->every(fn (string $e): bool => str_ends_with($e, '@'.$academy->subdomain.'.demo')))->toBeTrue()
        ->and($students)->toBeGreaterThan(10);

    // A second trial for the same lead, and deleting the lead under its trial, are both refused.
    $this->postJson("/api/admin/sales/leads/{$lead['id']}/trial", ['kind' => 'quran', 'academy_name' => 'Again'])->assertStatus(422);
    $this->deleteJson("/api/admin/sales/leads/{$lead['id']}")->assertStatus(422);

    $this->deleteJson("/api/admin/sales/leads/{$lead['id']}/trial")->assertOk()->assertJsonPath('lead.trial', null);
    $this->clearTenantContext();

    $this->asSuperAdmin();
    expect(DB::table('academies')->where('id', $academyId)->exists())->toBeFalse()
        ->and(DB::table('academies')->count())->toBe($academiesBefore)
        ->and(DB::table('academies')->where('id', $this->neighbour)->exists())->toBeTrue();
    $this->clearTenantContext();
});

it('never builds on, or deletes, an academy that is not a lead\'s trial', function () {
    // No lead has reserved the neighbour: the builder refuses before a single statement.
    expect(fn () => new QuranDemo($this->neighbour, CarbonImmutable::now(), 1, new TrialIdentity('X', 'try-zzzzzz', 'Try-zzzzzzzz')))
        ->toThrow(InvalidArgumentException::class);

    // A lead whose trial was activated into a paying client keeps its account.
    Sanctum::actingAs($this->admin);
    $lead = salesLead();
    $this->postJson("/api/admin/sales/leads/{$lead['id']}/trial", ['kind' => 'centre', 'academy_name' => 'Bright Centre'])->assertStatus(202);
    $this->clearTenantContext();
    Sanctum::actingAs($this->admin);
    $academyId = $this->getJson("/api/admin/sales/leads/{$lead['id']}")->json('lead.trial.academy_id');
    expect($academyId)->not->toBeNull();

    $this->enterAcademyAsSuperAdmin($academyId);
    app(ModuleBilling::class)->activate($academyId, 'MANAGEMENT');
    $this->clearTenantContext();

    $this->deleteJson("/api/admin/sales/leads/{$lead['id']}/trial")->assertStatus(422);
    $this->clearTenantContext();
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('id', $academyId)->exists())->toBeTrue();
    $this->clearTenantContext();
});

it('imports a list of leads once: a second run adds nothing', function () {
    $file = tempnam(sys_get_temp_dir(), 'leads');
    file_put_contents($file, json_encode([
        ['name' => '+20 10 1111111', 'phone' => '+20 10 1111111', 'kind' => 'QURAN', 'stage' => 'QUOTED', 'offer' => '500', 'follow_up_on' => '2026-12-05', 'students_count' => 15],
        ['name' => '@someone', 'handle' => '@someone', 'note' => 'From Instagram', 'source' => 'INSTAGRAM_AD'],
        ['name' => 'معهد', 'academy_name' => 'معهد'],
    ], JSON_UNESCAPED_UNICODE));

    $this->artisan('sales:import-leads', ['file' => $file])->expectsOutputToContain('Added 3 lead(s)')->assertSuccessful();
    $this->artisan('sales:import-leads', ['file' => $file])->expectsOutputToContain('Added 0 lead(s); skipped 3')->assertSuccessful();
    $this->artisan('sales:import-leads', ['file' => $file.'.missing'])->assertFailed();
    $this->clearTenantContext();

    Sanctum::actingAs($this->admin);
    $this->getJson('/api/admin/sales/leads?sort=name')->assertOk()
        ->assertJsonPath('total', 3)
        ->assertJsonPath('counts.QUOTED', 1)
        ->assertJsonPath('rows.0.phone', '+20101111111')
        ->assertJsonPath('rows.0.students_count', 15);
});
