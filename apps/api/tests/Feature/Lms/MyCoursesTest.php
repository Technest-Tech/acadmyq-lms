<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * GET /api/learn/my-courses — what the learner's library lists: every course they can open, an
 * archived one included, and their codes that still wait on a course.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'subdomain' => 'shelf', 'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
});

function shelfAsOwner(): void
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();
    Sanctum::actingAs(test()->owner);
}

/** @return array{id: string, slug: string, lesson: string} */
function shelfCourse(string $title, bool $publish = true): array
{
    shelfAsOwner();
    $t = test();
    $id = $t->postJson('/api/courses', [
        'title' => $title, 'price_minor' => 50000, 'checkout_enabled' => false, 'code_enabled' => true,
    ])->assertCreated()->json('courseId');
    $section = $t->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $lesson = $t->postJson("/api/courses/{$id}/lessons", [
        'section_id' => $section, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated()->json('lessonId');
    if ($publish) {
        shelfStatus($id, 'PUBLISHED');
    }

    return ['id' => $id, 'slug' => (string) $t->getJson("/api/courses/{$id}")->json('course.slug'), 'lesson' => (string) $lesson];
}

function shelfStatus(string $courseId, string $status): void
{
    shelfAsOwner();
    test()->postJson("/api/courses/{$courseId}/publish", ['status' => $status])->assertOk();
}

/** @param  list<string>  $courseIds */
function shelfCode(array $courseIds): string
{
    shelfAsOwner();

    return test()->postJson('/api/courses/codes/batch', [
        'course_ids' => $courseIds, 'count' => 1, 'max_redemptions' => 5,
    ])->assertCreated()->json('codes.0.code');
}

function shelfAs(?string $token, string $method, string $path, array $body = []): TestResponse
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();
    $headers = ['X-Academy' => 'shelf'] + ($token === null ? [] : ['Authorization' => "Bearer {$token}"]);

    return test()->withHeaders($headers)->json($method, $path, $body);
}

function shelfLearner(string $email = 'learner@example.com'): string
{
    return shelfAs(null, 'POST', '/api/learn/auth/register', [
        'full_name' => 'Learner', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
}

it('is only for someone who is signed in', function () {
    shelfAs(null, 'GET', '/api/learn/my-courses')->assertStatus(401);
});

it('keeps a course the trainer archived, and leaves out one whose access was taken away', function () {
    $kept = shelfCourse('Kept');
    $gone = shelfCourse('Gone');
    $token = shelfLearner();
    shelfAs($token, 'POST', '/api/learn/redeem', ['code' => shelfCode([$kept['id'], $gone['id']])])->assertOk();
    shelfStatus($kept['id'], 'ARCHIVED');
    $this->asAcademy($this->academy);
    DB::table('enrollments')->where('course_id', $gone['id'])->update(['status' => 'REVOKED']);
    $this->clearTenantContext();

    // It is off the catalogue, and still opens in the player.
    shelfAs($token, 'GET', '/api/learn/courses')->assertOk()->assertJsonMissing(['slug' => $kept['slug']]);
    shelfAs($token, 'GET', "/api/learn/courses/{$kept['slug']}/content")->assertOk()
        ->assertJsonPath('course.on_site', false);

    shelfAs($token, 'GET', '/api/learn/my-courses')->assertOk()
        ->assertJsonCount(1, 'courses')
        ->assertJsonPath('courses.0.slug', $kept['slug'])
        ->assertJsonPath('courses.0.on_site', false)
        ->assertJsonPath('courses.0.lesson_count', 1)
        ->assertJsonPath('courses.0.certificate_issued_at', null)
        ->assertJsonPath('waiting_codes', []);
});

it('lists the course studied last first, and a certificate only once it is issued', function () {
    $first = shelfCourse('First');
    $second = shelfCourse('Second');
    $token = shelfLearner();
    shelfAs($token, 'POST', '/api/learn/redeem', ['code' => shelfCode([$first['id'], $second['id']])])->assertOk();

    shelfAs($token, 'POST', "/api/learn/lessons/{$second['lesson']}/progress", ['position_seconds' => 1])->assertOk();
    shelfAs($token, 'GET', '/api/learn/my-courses')->assertOk()
        ->assertJsonPath('courses.0.slug', $second['slug'])
        ->assertJsonPath('courses.0.certificate_issued_at', null)
        ->assertJsonPath('courses.1.last_studied_at', null);

    shelfAs($token, 'POST', "/api/learn/lessons/{$second['lesson']}/progress", ['completed' => true])->assertOk();
    expect(shelfAs($token, 'GET', '/api/learn/my-courses')->json('courses.0.certificate_issued_at'))->not->toBeNull();
});

it('counts what a used code still waits on without naming it, then says it has opened', function () {
    $open = shelfCourse('Open');
    $later = shelfCourse('Secret title', publish: false);
    $code = shelfCode([$open['id'], $later['id']]);
    $token = shelfLearner();
    shelfAs($token, 'POST', '/api/learn/redeem', ['code' => $code])->assertOk()->assertJsonPath('pending_count', 1);

    $answer = shelfAs($token, 'GET', '/api/learn/my-courses')->assertOk()
        ->assertJsonPath('waiting_codes', [['code' => $code, 'pending_count' => 1, 'ready_count' => 0]]);
    expect($answer->getContent())->not->toContain('Secret title');

    shelfStatus($later['id'], 'PUBLISHED');
    shelfAs($token, 'GET', '/api/learn/my-courses')
        ->assertJsonPath('waiting_codes', [['code' => $code, 'pending_count' => 0, 'ready_count' => 1]]);

    // What it says is true: the same code opens it, and then nothing is waited for.
    shelfAs($token, 'POST', '/api/learn/redeem', ['code' => $code])->assertOk();
    shelfAs($token, 'GET', '/api/learn/my-courses')->assertJsonCount(2, 'courses')->assertJsonPath('waiting_codes', []);
});

it('does not promise anything a code would refuse', function () {
    $open = shelfCourse('Open');
    $later = shelfCourse('Later', publish: false);
    $removed = shelfCourse('Removed');
    $code = shelfCode([$open['id'], $later['id'], $removed['id']]);
    $token = shelfLearner();
    shelfAs($token, 'POST', '/api/learn/redeem', ['code' => $code])->assertOk();

    // Access taken away does not come back by typing an old code.
    $this->asAcademy($this->academy);
    DB::table('enrollments')->where('course_id', $removed['id'])->update(['status' => 'REVOKED']);
    $this->clearTenantContext();
    shelfAs($token, 'GET', '/api/learn/my-courses')
        ->assertJsonPath('waiting_codes.0.ready_count', 0)->assertJsonPath('waiting_codes.0.pending_count', 1);

    // The course stopped taking codes.
    shelfAsOwner();
    $this->asAcademy($this->academy);
    DB::table('courses')->where('id', $later['id'])->update(['code_enabled' => false]);
    $this->clearTenantContext();
    shelfAs($token, 'GET', '/api/learn/my-courses')->assertJsonPath('waiting_codes', []);
});

it('shows a learner nothing of another learner', function () {
    $open = shelfCourse('Open');
    $later = shelfCourse('Later', publish: false);
    shelfAs(shelfLearner('one@example.com'), 'POST', '/api/learn/redeem', ['code' => shelfCode([$open['id'], $later['id']])])->assertOk();

    shelfAs(shelfLearner('two@example.com'), 'GET', '/api/learn/my-courses')->assertOk()
        ->assertExactJson(['courses' => [], 'waiting_codes' => []]);
});
