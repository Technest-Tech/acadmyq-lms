<?php

declare(strict_types=1);

use App\Support\Audit;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

// GET /admin/clients/{id}/activity — what the platform did to one client's account.

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->admin = $this->makeUser(null, 'SUPER_ADMIN', ['full_name' => 'Platform Admin']);
    $this->client = $this->createAcademy(overrides: ['name' => 'One Academy']);
    $this->other = $this->createAcademy(overrides: ['name' => 'Other Academy']);
    $this->owner = $this->makeUser($this->client, 'ACADEMY_OWNER');
    $this->clearTenantContext();
    $this->rows = fn (string $id, string $query = ''): array => $this->getJson("/api/admin/clients/{$id}/activity{$query}")->assertOk()->json('rows');
});

it('is closed to everyone but the platform', function () {
    Sanctum::actingAs($this->owner);

    $this->getJson("/api/admin/clients/{$this->client}/activity")->assertForbidden();
});

it('answers 404 for a client that does not exist', function () {
    Sanctum::actingAs($this->admin);

    $this->getJson('/api/admin/clients/00000000-0000-7000-8000-000000000404/activity')->assertNotFound();
});

it('lists what was done to this client, newest first, with who did it and why', function () {
    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/academies/{$this->client}/suspend", ['reason' => 'Asked to stop'])->assertOk();
    $this->postJson("/api/admin/academies/{$this->client}/reactivate")->assertOk();
    $this->postJson("/api/admin/academies/{$this->other}/suspend")->assertOk();

    $rows = ($this->rows)($this->client);

    expect(array_column($rows, 'action'))->toBe(['academy.reactivate', 'academy.suspend'])
        ->and($rows[1]['reason'])->toBe('Asked to stop')
        ->and($rows[0]['reason'])->toBeNull()
        ->and($rows[0]['actor'])->toBe('Platform Admin')
        ->and($rows[0]['created_at'])->toMatch('/[+-]\d{2}:\d{2}$/');
    expect(($this->rows)($this->client, '?limit=1'))->toHaveCount(1);
});

it('leaves out what the client did itself, and work done while inside the academy', function () {
    $this->enterAcademyAsSuperAdmin($this->client);
    Audit::log('academy.configure', 'academy', $this->client, $this->client, $this->owner->id, 'ACADEMY_OWNER');
    Audit::log('invoice.voided', 'invoice', null, $this->client, $this->admin->id, 'SUPER_ADMIN');
    $this->clearTenantContext();

    Sanctum::actingAs($this->admin);

    expect(($this->rows)($this->client))->toBe([]);
});

it('keeps why a client was deleted', function () {
    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->client}/trash", ['reason' => 'Opened twice'])->assertOk();

    expect(($this->rows)($this->client)[0])->toMatchArray(['action' => 'client.trashed', 'reason' => 'Opened twice']);
});
