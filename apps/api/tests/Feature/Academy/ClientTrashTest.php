<?php

declare(strict_types=1);

use App\Jobs\RollSessionWindowJob;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

// POST /admin/clients/{id}/trash + /restore — the delete that can be undone: the client leaves the
// lists and is closed, every row stays, and restoring puts it back where it stood.

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->admin = $this->makeUser(null, 'SUPER_ADMIN', ['full_name' => 'Platform Admin']);

    $this->gone = $this->createAcademy(overrides: ['name' => 'Gone Academy']);
    $this->bystander = $this->createAcademy(overrides: ['name' => 'Bystander Academy']);
    $this->owner = $this->makeUser($this->gone, 'ACADEMY_OWNER');
    $guardian = $this->createGuardian($this->gone);
    $this->student = $this->createStudent($this->gone, $guardian);
    $this->clearTenantContext();

    /** The academies row, read as the platform. */
    $this->row = function (string $id): object {
        $this->asSuperAdmin();
        $row = DB::table('academies')->where('id', $id)->first();
        $this->clearTenantContext();

        return $row;
    };
    /** Names in a clients list. */
    $this->names = fn (string $query = ''): array => collect(
        $this->getJson('/api/admin/clients'.$query)->assertOk()->json('clients')
    )->pluck('name')->all();
});

it('is closed to everyone but the platform', function () {
    Sanctum::actingAs($this->owner);

    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertForbidden();
    $this->postJson("/api/admin/clients/{$this->gone}/restore")->assertForbidden();
});

it('takes the client out of the lists and keeps every row', function () {
    Sanctum::actingAs($this->admin);
    $before = $this->getJson('/api/admin/dashboard')->assertOk()->json('stats');

    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertOk();

    expect(($this->names)())->toContain('Bystander Academy')->not->toContain('Gone Academy');
    $this->getJson('/api/admin/clients')->assertJsonPath('deleted_count', 1);

    // It is listed under the deleted clients, with when and who.
    $deleted = $this->getJson('/api/admin/clients?deleted=1')->assertOk()->json('clients');
    expect($deleted)->toHaveCount(1)
        ->and($deleted[0]['name'])->toBe('Gone Academy')
        ->and($deleted[0]['deleted_at'])->not->toBeNull()
        ->and($deleted[0]['deleted_by_name'])->toBe('Platform Admin')
        ->and($deleted[0]['status_before_delete'])->toBe('ACTIVE')
        ->and($deleted[0]['student_count'])->toBe(1);

    // The other platform lists and the overview's numbers forget it too.
    expect(collect($this->getJson('/api/admin/academies')->assertOk()->json('academies'))->pluck('name')->all())
        ->toContain('Bystander Academy')->not->toContain('Gone Academy');
    $after = $this->getJson('/api/admin/dashboard')->assertOk()->json('stats');
    expect($after['academies']['total'])->toBe($before['academies']['total'] - 1)
        ->and($after['academies']['active'])->toBe($before['academies']['active'] - 1)
        ->and($after['academies']['suspended'])->toBe($before['academies']['suspended'])
        ->and($after['people']['students'])->toBe($before['people']['students'] - 1);

    // Nothing was removed.
    $this->enterAcademyAsSuperAdmin($this->gone);
    expect(DB::table('students')->where('id', $this->student)->exists())->toBeTrue()
        ->and(DB::table('users')->where('id', $this->owner->id)->exists())->toBeTrue();
    $this->clearTenantContext();

    $audit = fn () => DB::table('audit_log')->where('action', 'client.trashed')->where('entity_id', $this->gone)->exists();
    $this->enterAcademyAsSuperAdmin($this->gone);
    expect($audit())->toBeTrue();
    $this->clearTenantContext();
});

it('closes the client: nobody signs in, and no nightly job lists it', function () {
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/auth/me')->assertOk();

    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertOk();
    $this->clearTenantContext();

    // An already-open session dies on its next request, the way a suspension ends it.
    Sanctum::actingAs($this->owner);
    $this->getJson('/api/auth/me')->assertForbidden();
    $this->clearTenantContext();

    // Every scheduled job lists academies by status; a deleted one is on none of those lists.
    expect((($this->row)($this->gone))->status)->toBe('SUSPENDED');
    $targets = (function (): array {
        return $this->targetAcademyIds();
    })->call(new RollSessionWindowJob);
    $this->clearTenantContext();
    expect($targets)->toContain($this->bystander)->not->toContain($this->gone);
});

it('restores the client to where it stood', function () {
    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertOk();

    $this->postJson("/api/admin/clients/{$this->gone}/restore")->assertOk()->assertJsonPath('status', 'ACTIVE');

    expect(($this->names)())->toContain('Gone Academy');
    $this->getJson('/api/admin/clients?deleted=1')->assertJsonCount(0, 'clients');
    $row = ($this->row)($this->gone);
    expect($row->status)->toBe('ACTIVE')
        ->and($row->deleted_at)->toBeNull()
        ->and($row->deleted_by)->toBeNull()
        ->and($row->status_before_delete)->toBeNull();

    Sanctum::actingAs($this->owner);
    $this->getJson('/api/auth/me')->assertOk();
});

it('restores a client that was on trial, or suspended, as that', function (string $status) {
    $this->asSuperAdmin();
    DB::table('academies')->where('id', $this->gone)->update([
        'status' => $status,
        'suspended_at' => $status === 'SUSPENDED' ? now() : null,
        'suspended_reason' => $status === 'SUSPENDED' ? 'Unpaid' : null,
    ]);
    $this->clearTenantContext();

    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertOk();
    $this->postJson("/api/admin/clients/{$this->gone}/restore")->assertOk()->assertJsonPath('status', $status);

    $row = ($this->row)($this->gone);
    expect($row->status)->toBe($status)
        ->and($row->suspended_reason)->toBe($status === 'SUSPENDED' ? 'Unpaid' : null);
})->with(['TRIAL', 'SUSPENDED']);

it('stays closed while deleted whatever writes its status, and comes back on that status', function () {
    $this->asSuperAdmin();
    DB::table('academies')->where('id', $this->gone)->update(['status' => 'TRIAL']);
    $this->clearTenantContext();

    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertOk();

    // The switch on the client page refuses…
    $this->postJson("/api/admin/academies/{$this->gone}/reactivate")->assertStatus(409);
    $this->postJson("/api/admin/academies/{$this->gone}/suspend")->assertStatus(409);

    // …and a billing engine that activates it (a payment landed) does not open it.
    $this->enterAcademyAsSuperAdmin($this->gone);
    DB::table('academies')->where('id', $this->gone)->update(['status' => 'ACTIVE', 'suspended_at' => null]);
    $this->clearTenantContext();
    $row = ($this->row)($this->gone);
    expect($row->status)->toBe('SUSPENDED')->and($row->status_before_delete)->toBe('ACTIVE');

    $this->postJson("/api/admin/clients/{$this->gone}/restore")->assertOk()->assertJsonPath('status', 'ACTIVE');
});

it('refuses to delete twice, or to restore a client that is not deleted', function () {
    Sanctum::actingAs($this->admin);

    $this->postJson("/api/admin/clients/{$this->gone}/restore")->assertStatus(409);
    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertOk();
    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertStatus(409);
});

it('shows a deleted client on its own page, and still wipes it for good', function () {
    Sanctum::actingAs($this->admin);
    $this->postJson("/api/admin/clients/{$this->gone}/trash")->assertOk();

    $client = $this->getJson("/api/admin/clients/{$this->gone}")->assertOk()->json('client');
    expect($client['deleted_at'])->not->toBeNull()
        ->and($client['deleted_by_name'])->toBe('Platform Admin');

    $this->deleteJson("/api/admin/clients/{$this->gone}", ['confirm_name' => 'Gone Academy'])->assertOk();
    $this->getJson('/api/admin/clients?deleted=1')->assertJsonCount(0, 'clients')->assertJsonPath('deleted_count', 0);
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('id', $this->gone)->exists())->toBeFalse();
});
