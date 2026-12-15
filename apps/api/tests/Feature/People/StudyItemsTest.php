<?php

declare(strict_types=1);

use App\Support\LmsMedia;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesSchedules;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, CreatesSchedules::class);

/**
 * الواجبات والمواد — homework and study material (`study_items`). Pinned here:
 *   - a teacher gives their OWN student a homework or a material (a file or a link), and records
 *     how the homework went; another teacher's student is out of reach;
 *   - the parent reads both on their page, opens the file through their own link, and never sees
 *     another family's;
 *   - what is given to a group reaches every child sitting in it;
 *   - a removed item is gone from both sides.
 */
beforeEach(function () {
    Carbon::setTestNow('2026-06-17 09:00:00');
    Storage::fake(LmsMedia::disk());
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(overrides: ['name' => 'Nour Academy', 'timezone' => 'Africa/Cairo']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'owner-study@test.local']);
    $this->teacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-study@test.local']);
    $this->teacher = $this->createTeacher($this->academy, ['full_name' => 'Miss Mona', 'user_id' => $this->teacherUser->getKey()]);
    $this->otherTeacherUser = $this->makeUser($this->academy, 'TEACHER', ['email' => 'teacher-study-2@test.local']);
    $this->otherTeacher = $this->createTeacher($this->academy, ['full_name' => 'Mr Omar', 'user_id' => $this->otherTeacherUser->getKey()]);

    $this->parent = $this->createGuardian($this->academy, ['full_name' => 'Umm Adam']);
    $this->adam = $this->createStudent($this->academy, $this->parent, ['full_name' => 'Adam']);
    $this->sara = $this->createStudent($this->academy, $this->parent, ['full_name' => 'Sara']);
    $this->otherParent = $this->createGuardian($this->academy, ['full_name' => 'Other Family']);
    $this->dina = $this->createStudent($this->academy, $this->otherParent, ['full_name' => 'Dina']);

    // Miss Mona teaches Adam; Mr Omar teaches Dina. Nobody teaches Sara privately.
    $this->assignTeacher($this->academy, $this->adam, $this->teacher);
    $this->assignTeacher($this->academy, $this->dina, $this->otherTeacher);
    $this->clearTenantContext();
});

afterEach(fn () => Carbon::setTestNow());

function studyNoContext(): void
{
    foreach (['app.current_academy_id', 'app.current_role', 'app.current_user_id'] as $guc) {
        DB::statement('select set_config(?, \'\', true)', [$guc]);
    }
}

function studyToken($test, string $guardianId): string
{
    Sanctum::actingAs($test->owner);
    $url = $test->postJson("/api/guardians/{$guardianId}/portal")->assertOk()->json('url');
    studyNoContext();

    return substr((string) $url, strrpos((string) $url, '/p/') + 3);
}

function studyPage($test, string $token)
{
    studyNoContext();

    return $test->getJson("/api/p/{$token}");
}

it('lets a teacher give their student homework and record how it went, and the parent reads it', function () {
    Sanctum::actingAs($this->teacherUser);

    $id = $this->postJson('/api/study-items', [
        'kind' => 'HOMEWORK',
        'student_id' => $this->adam,
        'title' => 'Memorise Al-Mulk 1–10',
        'body' => 'Recite twice a day.',
        'due_on' => '2026-06-20',
    ])->assertCreated()->assertJsonPath('status', 'ASSIGNED')->assertJsonPath('teacher_name', 'Miss Mona')->json('id');

    $this->getJson("/api/study-items?student_id={$this->adam}")->assertOk()
        ->assertJsonPath('can_write', true)
        ->assertJsonCount(1, 'items')
        ->assertJsonPath('items.0.title', 'Memorise Al-Mulk 1–10');

    $token = studyToken($this, $this->parent);
    $page = studyPage($this, $token)->assertOk();
    $page->assertJsonCount(1, 'homework')
        ->assertJsonPath('homework.0.child_id', $this->adam)
        ->assertJsonPath('homework.0.title', 'Memorise Al-Mulk 1–10')
        ->assertJsonPath('homework.0.due_on', '2026-06-20')
        ->assertJsonPath('homework.0.status', 'ASSIGNED')
        ->assertJsonPath('homework.0.teacher', 'Miss Mona')
        ->assertJsonPath('materials', []);

    Sanctum::actingAs($this->teacherUser);
    $this->patchJson("/api/study-items/{$id}", ['status' => 'DONE'])->assertOk()->assertJsonPath('status', 'DONE');
    studyPage($this, $token)->assertOk()->assertJsonPath('homework.0.status', 'DONE');

    // Removed: gone from the teacher's list and from the parent's page.
    Sanctum::actingAs($this->teacherUser);
    $this->deleteJson("/api/study-items/{$id}")->assertOk();
    $this->getJson("/api/study-items?student_id={$this->adam}")->assertOk()->assertJsonCount(0, 'items');
    studyPage($this, $token)->assertOk()->assertJsonPath('homework', []);
});

it('keeps a teacher to their own students', function () {
    Sanctum::actingAs($this->teacherUser);

    $this->postJson('/api/study-items', ['kind' => 'HOMEWORK', 'student_id' => $this->dina, 'title' => 'Not mine'])->assertForbidden();
    $this->getJson("/api/study-items?student_id={$this->dina}")->assertForbidden();

    // The owner gives Dina one; Miss Mona can neither change nor remove it.
    Sanctum::actingAs($this->owner);
    $id = $this->postJson('/api/study-items', ['kind' => 'HOMEWORK', 'student_id' => $this->dina, 'title' => 'From the office'])
        ->assertCreated()->json('id');
    Sanctum::actingAs($this->teacherUser);
    $this->patchJson("/api/study-items/{$id}", ['status' => 'DONE'])->assertForbidden();
    $this->deleteJson("/api/study-items/{$id}")->assertForbidden();
});

it('stores a material’s file, shows it to the parent and serves it only through that family’s link', function () {
    Sanctum::actingAs($this->teacherUser);

    // A material is a file or a link — neither is nothing to study from.
    $this->postJson('/api/study-items', ['kind' => 'MATERIAL', 'student_id' => $this->adam, 'title' => 'Empty'])
        ->assertStatus(422)->assertJsonValidationErrors('file');

    $res = $this->post('/api/study-items', [
        'kind' => 'MATERIAL',
        'student_id' => $this->adam,
        'title' => 'Tajweed rules sheet',
        'link_url' => 'https://example.org/tajweed',
        'file' => UploadedFile::fake()->create('rules.pdf', 120, 'application/pdf'),
    ], ['Accept' => 'application/json'])->assertCreated();
    $id = $res->json('id');
    expect($res->json('file.name'))->toBe('rules.pdf');
    expect($res->json('file.url'))->toBeString()->not->toBe('');

    $this->asAcademy($this->academy);
    $key = (string) DB::table('study_items')->where('id', $id)->value('file_key');
    expect($key)->toStartWith("lms/{$this->academy}/study/{$id}/");
    Storage::disk(LmsMedia::disk())->assertExists($key);
    $this->clearTenantContext();

    $token = studyToken($this, $this->parent);
    $page = studyPage($this, $token)->assertOk();
    $page->assertJsonCount(1, 'materials')
        ->assertJsonPath('materials.0.title', 'Tajweed rules sheet')
        ->assertJsonPath('materials.0.link_url', 'https://example.org/tajweed')
        ->assertJsonPath('materials.0.file.name', 'rules.pdf');
    // Where the file lives is never on the page: the page's own route signs it on the click.
    expect($page->getContent())->not->toContain($key);

    studyNoContext();
    $this->get("/api/p/{$token}/files/{$id}")->assertRedirect();

    // Another family's link opens neither the page's item nor its file.
    $otherToken = studyToken($this, $this->otherParent);
    studyPage($this, $otherToken)->assertOk()->assertJsonPath('materials', []);
    studyNoContext();
    $this->get("/api/p/{$otherToken}/files/{$id}")->assertNotFound();
    studyNoContext();
    $this->get('/api/p/nosuchlink22/files/'.$id)->assertNotFound();

    // Removing the material removes its file.
    Sanctum::actingAs($this->teacherUser);
    $this->deleteJson("/api/study-items/{$id}")->assertOk();
    Storage::disk(LmsMedia::disk())->assertMissing($key);
    studyNoContext();
    $this->get("/api/p/{$token}/files/{$id}")->assertNotFound();
});

it('gives a group’s homework and material to every child sitting in the group', function () {
    $this->asAcademy($this->academy);
    $groupId = (string) Str::uuid();
    DB::table('class_groups')->insert(['id' => $groupId, 'academy_id' => $this->academy, 'name' => 'Tajweed Juniors',
        'teacher_id' => $this->teacher, 'timezone' => 'Africa/Cairo', 'start_date' => '2026-05-01']);
    foreach ([$this->sara, $this->dina] as $member) {
        DB::table('class_group_members')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy,
            'group_id' => $groupId, 'student_id' => $member, 'joined_on' => '2026-06-01']);
    }
    $this->clearTenantContext();

    // Mr Omar does not run this group.
    Sanctum::actingAs($this->otherTeacherUser);
    $this->postJson('/api/study-items', ['kind' => 'HOMEWORK', 'group_id' => $groupId, 'title' => 'Not my group'])->assertForbidden();

    Sanctum::actingAs($this->teacherUser);
    $homework = $this->postJson('/api/study-items', ['kind' => 'HOMEWORK', 'group_id' => $groupId, 'title' => 'Revise page 4', 'due_on' => '2026-06-21'])
        ->assertCreated()->json('id');
    $this->postJson('/api/study-items', ['kind' => 'MATERIAL', 'group_id' => $groupId, 'title' => 'Class video', 'link_url' => 'https://example.org/v'])
        ->assertCreated();
    $this->getJson("/api/study-items?group_id={$groupId}")->assertOk()->assertJsonCount(2, 'items');
    // A group's homework has no single child's result.
    $this->patchJson("/api/study-items/{$homework}", ['status' => 'DONE'])->assertOk()->assertJsonPath('status', 'ASSIGNED');
    // Sara sits in Miss Mona's group, so her own file is within Miss Mona's reach too.
    $this->getJson("/api/study-items?student_id={$this->sara}")->assertOk()->assertJsonCount(2, 'items')
        ->assertJsonPath('items.0.group_name', 'Tajweed Juniors');

    $page = studyPage($this, studyToken($this, $this->parent))->assertOk();
    $page->assertJsonCount(1, 'homework')
        ->assertJsonPath('homework.0.child_id', $this->sara)
        ->assertJsonPath('homework.0.group_name', 'Tajweed Juniors')
        ->assertJsonPath('homework.0.status', 'ASSIGNED')
        ->assertJsonCount(1, 'materials')
        ->assertJsonPath('materials.0.title', 'Class video');

    studyPage($this, studyToken($this, $this->otherParent))->assertOk()
        ->assertJsonPath('homework.0.child_id', $this->dina);
});
