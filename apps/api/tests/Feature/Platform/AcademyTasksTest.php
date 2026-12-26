<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/*
|--------------------------------------------------------------------------
| متابعة المهام — the office's shared follow-up list (/api/tasks)
|--------------------------------------------------------------------------
*/

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(overrides: ['timezone' => 'Africa/Cairo']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-tasks@test.local', 'full_name' => 'Mahmoud']);
    $this->supervisor = $this->makeUser($this->academy, 'SUPERVISOR', ['email' => 'sup-tasks@test.local', 'full_name' => 'Eman']);
});

it('keeps one list for management and supervision, and none for a teacher', function () {
    Sanctum::actingAs($this->supervisor);
    $this->postJson('/api/tasks', ['title' => '  Ask Ahmed about his times ', 'note' => 'He said he will check'])
        ->assertCreated()
        ->assertJson(['title' => 'Ask Ahmed about his times', 'note' => 'He said he will check', 'due_at' => null, 'created_by' => 'Eman', 'done_at' => null]);

    Sanctum::actingAs($this->owner);
    $list = $this->getJson('/api/tasks')->assertOk();
    expect($list->json('rows'))->toHaveCount(1)
        ->and($list->json('rows.0.created_by'))->toBe('Eman')
        ->and($list->json('counts'))->toBe(['waiting' => 1, 'later' => 0, 'done' => 0]);

    $teacher = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-tasks@test.local']);
    Sanctum::actingAs($teacher);
    $this->getJson('/api/tasks')->assertForbidden();
    $this->getJson('/api/tasks/summary')->assertForbidden();
    $this->postJson('/api/tasks', ['title' => 'x'])->assertForbidden();
});

it('puts a task away until its time, and counts only what waits now', function () {
    Sanctum::actingAs($this->supervisor);
    $id = $this->postJson('/api/tasks', ['title' => 'Call the parent'])->json('id');
    $this->postJson('/api/tasks', ['title' => 'Was due an hour ago', 'due_at' => now()->subHour()->toIso8601String()])->assertCreated();
    expect($this->getJson('/api/tasks/summary')->json('waiting'))->toBe(2);

    $later = now()->addDay()->startOfMinute();
    $moved = $this->patchJson("/api/tasks/{$id}", ['due_at' => $later->copy()->setTimezone('Africa/Cairo')->toIso8601String()])->assertOk();
    // The same instant comes back, whatever offset it was sent with.
    expect(strtotime($moved->json('due_at')))->toBe($later->getTimestamp())
        ->and($moved->json('title'))->toBe('Call the parent')
        ->and($this->getJson('/api/tasks/summary')->json('waiting'))->toBe(1)
        ->and($this->getJson('/api/tasks')->json('counts'))->toBe(['waiting' => 1, 'later' => 1, 'done' => 0])
        ->and($this->getJson('/api/tasks')->json('rows.*.title'))->toBe(['Was due an hour ago', 'Call the parent']);

    // Back to "now": no time at all.
    $this->patchJson("/api/tasks/{$id}", ['due_at' => null])->assertOk()->assertJson(['due_at' => null]);
    expect($this->getJson('/api/tasks/summary')->json('waiting'))->toBe(2);
});

it('keeps an open task whatever its age, until someone finishes it, and says who did', function () {
    Sanctum::actingAs($this->supervisor);
    $id = $this->postJson('/api/tasks', ['title' => 'Old one'])->json('id');
    $this->asAcademy($this->academy);
    DB::table('academy_tasks')->where('id', $id)->update(['created_at' => '2025-01-01 00:00:00+00']);
    expect($this->getJson('/api/tasks')->json('rows.0.title'))->toBe('Old one');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/tasks/{$id}/done")->assertOk()->assertJson(['done_by' => 'Mahmoud']);
    // Pressed again by someone else: the first one did it.
    Sanctum::actingAs($this->supervisor);
    $this->postJson("/api/tasks/{$id}/done")->assertOk()->assertJson(['done_by' => 'Mahmoud']);

    expect($this->getJson('/api/tasks')->json('rows'))->toBe([])
        ->and($this->getJson('/api/tasks?view=done')->json('rows.0.id'))->toBe($id)
        ->and($this->getJson('/api/tasks?view=done')->json('more'))->toBeFalse();

    $this->postJson("/api/tasks/{$id}/reopen")->assertOk()->assertJson(['done_at' => null, 'done_by' => null]);
    expect($this->getJson('/api/tasks/summary')->json('waiting'))->toBe(1);
});

it('changes the words, refuses an empty task, and removes one typed by mistake', function () {
    Sanctum::actingAs($this->supervisor);
    $this->postJson('/api/tasks', ['title' => '   '])->assertStatus(422);
    $id = $this->postJson('/api/tasks', ['title' => 'Cal', 'note' => 'x'])->json('id');
    $this->patchJson("/api/tasks/{$id}", ['title' => 'Call', 'note' => ''])->assertOk()->assertJson(['title' => 'Call', 'note' => null]);

    $this->deleteJson("/api/tasks/{$id}")->assertOk();
    expect($this->getJson('/api/tasks')->json('rows'))->toBe([]);
    $this->patchJson("/api/tasks/{$id}", ['title' => 'Again'])->assertNotFound();
    $this->asAcademy($this->academy);
    expect(DB::table('academy_tasks')->where('id', $id)->value('deleted_at'))->not->toBeNull();
});

it('never shows one academy the tasks of another', function () {
    Sanctum::actingAs($this->supervisor);
    $id = $this->postJson('/api/tasks', ['title' => 'Ours'])->json('id');

    $other = $this->createAcademy();
    Sanctum::actingAs($this->makeUser($other, 'ACADEMY_OWNER', ['email' => 'other-tasks@test.local']));
    expect($this->getJson('/api/tasks')->json('rows'))->toBe([]);
    $this->postJson("/api/tasks/{$id}/done")->assertNotFound();
    $this->deleteJson("/api/tasks/{$id}")->assertNotFound();
});
