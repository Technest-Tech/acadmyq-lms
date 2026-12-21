<?php

declare(strict_types=1);

use App\Jobs\TranscodeMediaJob;
use App\Support\Lms\HlsTranscoder;
use App\Support\Lms\TranscodeResult;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * A code is used up only for something it opens (docs/lms/v1/REVIEW-829cad4 §3).
 *
 * Redeeming used to count the use and write the enrolment first, and look at what the learner could
 * actually open afterwards — so a single-use code was spent on a course with no lesson left, or on
 * one moved back to draft. The rule these tests hold:
 *  - a code opens, now, the courses it covers that are published and hold a lesson that can be
 *    opened; with none of those it is refused and NOTHING changes — no use, no enrolment;
 *  - a code covering several courses enrols the learner in the ones that are open and stays theirs
 *    for the rest: entering it again later opens those, without counting a second use;
 *  - a learner who is already enrolled keeps what they have, and a code is not spent on a course
 *    they already hold.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    Storage::fake('lms_media');
    config([
        'lms.media.disk' => 'lms_media',
        'filesystems.disks.lms_media.driver' => 'local',
        'lms.media.transcode' => true,
    ]);
    Queue::fake();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS',
        'subdomain' => 'codes',
        'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
});

function codeHeaders(?string $token = null): array
{
    $h = ['X-Academy' => 'codes'];
    if ($token !== null) {
        $h['Authorization'] = "Bearer {$token}";
    }

    return $h;
}

function codeAsOwner(): void
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();
    Sanctum::actingAs(test()->owner);
}

/**
 * A codes-only paid course with one text lesson, published unless told otherwise.
 *
 * @return array{id: string, slug: string, section: string, lesson: string}
 */
function codeCourse(string $title, bool $publish = true): array
{
    codeAsOwner();
    $t = test();
    $id = $t->postJson('/api/courses', [
        'title' => $title, 'price_minor' => 50000, 'checkout_enabled' => false, 'code_enabled' => true,
    ])->assertCreated()->json('courseId');
    $sectionId = $t->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $lessonId = $t->postJson("/api/courses/{$id}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated()->json('lessonId');
    if ($publish) {
        $t->postJson("/api/courses/{$id}/publish", ['status' => 'PUBLISHED'])->assertOk();
    }

    return [
        'id' => $id,
        'slug' => $t->getJson("/api/courses/{$id}")->json('course.slug'),
        'section' => (string) $sectionId,
        'lesson' => (string) $lessonId,
    ];
}

/** @param  list<string>  $courseIds */
function codeIssue(array $courseIds, ?int $max = 1, array $extra = []): string
{
    codeAsOwner();

    return test()->postJson('/api/courses/codes/batch', [
        'course_ids' => $courseIds, 'count' => 1, 'max_redemptions' => $max,
    ] + $extra)->assertCreated()->json('codes.0.code');
}

function codeSetStatus(string $courseId, string $status): TestResponse
{
    codeAsOwner();

    return test()->postJson("/api/courses/{$courseId}/publish", ['status' => $status]);
}

function codeLearner(string $email = 'learner@example.com'): string
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();

    return test()->withHeaders(codeHeaders())->postJson('/api/learn/auth/register', [
        'full_name' => 'Learner', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
}

function codeRedeem(string $token, string $code): TestResponse
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();

    return test()->withHeaders(codeHeaders($token))->postJson('/api/learn/redeem', ['code' => $code]);
}

function codeContent(string $token, string $slug): TestResponse
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();

    return test()->withHeaders(codeHeaders($token))->getJson("/api/learn/courses/{$slug}/content");
}

/**
 * What a redemption may have written: the code's counter, its redemption rows, and enrolments.
 *
 * @return array{used: int, redemptions: int, enrollments: int}
 */
function codeLedger(string $code): array
{
    $t = test();
    $t->asAcademy($t->academy);
    $row = DB::table('access_codes')->where('code', $code)->first(['id', 'redemptions_count']);

    return [
        'used' => (int) $row->redemptions_count,
        'redemptions' => DB::table('code_redemptions')->where('code_id', $row->id)->count(),
        'enrollments' => DB::table('enrollments')->count(),
    ];
}

const CODE_UNTOUCHED = ['used' => 0, 'redemptions' => 0, 'enrollments' => 0];

// ── nothing to open: refused, and nothing changes ────────────────────────────

it('does not spend a code on a course whose last lesson was deleted', function () {
    $course = codeCourse('Empty');
    $code = codeIssue([$course['id']]);
    $this->deleteJson("/api/courses/{$course['id']}/lessons/{$course['lesson']}")->assertOk();

    $token = codeLearner();
    codeRedeem($token, $code)
        ->assertStatus(422)
        ->assertJsonPath('code', 'code_course_unavailable');
    expect(codeLedger($code))->toBe(CODE_UNTOUCHED);
    codeContent($token, $course['slug'])->assertStatus(403);

    // A lesson comes back: the same code, still unused, now opens the course.
    codeAsOwner();
    $this->postJson("/api/courses/{$course['id']}/lessons", [
        'section_id' => $course['section'], 'type' => 'TEXT', 'title' => 'Again', 'body' => 'Body',
    ])->assertCreated();
    codeRedeem($token, $code)->assertOk()
        ->assertJsonPath('already_redeemed', false)
        ->assertJsonPath('courses.0.slug', $course['slug'])
        ->assertJsonPath('pending_count', 0);
    expect(codeLedger($code))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1]);
    codeContent($token, $course['slug'])->assertOk();
});

it('does not spend a code on a course moved back to draft, and honours it once the course is published again', function () {
    $course = codeCourse('Paused');
    $code = codeIssue([$course['id']]);
    codeSetStatus($course['id'], 'DRAFT')->assertOk();

    $token = codeLearner();
    codeRedeem($token, $code)
        ->assertStatus(422)
        ->assertJsonPath('code', 'code_course_unavailable');
    expect(codeLedger($code))->toBe(CODE_UNTOUCHED);

    codeSetStatus($course['id'], 'PUBLISHED')->assertOk();
    codeRedeem($token, $code)->assertOk()->assertJsonPath('courses.0.slug', $course['slug']);
    expect(codeLedger($code))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1]);
    codeContent($token, $course['slug'])->assertOk();
});

it('does not spend a code on an archived course', function () {
    $course = codeCourse('Retired');
    $code = codeIssue([$course['id']]);
    codeSetStatus($course['id'], 'ARCHIVED')->assertOk();

    $token = codeLearner();
    codeRedeem($token, $code)
        ->assertStatus(422)
        ->assertJsonPath('code', 'code_course_unavailable');
    expect(codeLedger($code))->toBe(CODE_UNTOUCHED);
    // An archived course stays open to its learners; this one never became one.
    codeContent($token, $course['slug'])->assertStatus(403);
});

it('does not spend a code on a course whose only lesson is a video that cannot be played yet', function () {
    $course = codeCourse('Video');
    $code = codeIssue([$course['id']]);

    // The course is left with one lesson: an uploaded video still being processed.
    $assetId = $this->postJson('/api/courses/media/upload-url', [
        'filename' => 'lesson.mp4', 'content_type' => 'video/mp4', 'kind' => 'VIDEO', 'size_bytes' => 4096,
    ])->assertCreated()->json('mediaAssetId');
    Storage::disk('lms_media')->put("lms/{$this->academy}/{$assetId}/source.mp4", str_repeat('x', 4096));
    $this->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', 'PROCESSING');
    $this->postJson("/api/courses/{$course['id']}/lessons", [
        'section_id' => $course['section'], 'type' => 'VIDEO_UPLOAD', 'title' => 'Lecture', 'media_asset_id' => $assetId,
    ])->assertCreated();
    $this->deleteJson("/api/courses/{$course['id']}/lessons/{$course['lesson']}")->assertOk();

    $token = codeLearner();
    codeRedeem($token, $code)->assertStatus(422)->assertJsonPath('code', 'code_course_unavailable');
    expect(codeLedger($code))->toBe(CODE_UNTOUCHED);

    // The video finishes: nothing else changes, and the code works.
    (new TranscodeMediaJob($assetId, $this->academy))->handle(new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            file_put_contents("{$outDir}/master.m3u8", "#EXTM3U\n");

            return new TranscodeResult('master.m3u8', 42);
        }
    });
    codeRedeem($token, $code)->assertOk()->assertJsonPath('courses.0.slug', $course['slug']);
    expect(codeLedger($code)['used'])->toBe(1);
});

// ── a code that covers several courses ───────────────────────────────────────

it('opens the courses that are ready and keeps the code for the rest, without counting it twice', function () {
    $ready = codeCourse('Ready now');
    $later = codeCourse('Coming later', publish: false);
    $code = codeIssue([$ready['id'], $later['id']]);

    $token = codeLearner();
    $first = codeRedeem($token, $code)->assertOk()
        ->assertJsonPath('already_redeemed', false)
        ->assertJsonPath('pending_count', 1);
    expect(collect($first->json('courses'))->pluck('slug')->all())->toBe([$ready['slug']])
        // A course that is not on the site yet is counted, never named.
        ->and($first->getContent())->not->toContain('Coming later');
    expect(codeLedger($code))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1]);
    codeContent($token, $ready['slug'])->assertOk();

    // The second course opens. The learner enters the same code: it is theirs, so it is not
    // counted again, and the course that was waiting is added.
    codeSetStatus($later['id'], 'PUBLISHED')->assertOk();
    $second = codeRedeem($token, $code)->assertOk()
        ->assertJsonPath('already_redeemed', true)
        ->assertJsonPath('pending_count', 0);
    expect(collect($second->json('courses'))->pluck('slug')->sort()->values()->all())
        ->toBe(collect([$ready['slug'], $later['slug']])->sort()->values()->all());
    expect(codeLedger($code))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 2]);
    codeContent($token, $later['slug'])->assertOk();

    // It was a single-use code and it is spent: nobody else gets in on it.
    codeRedeem(codeLearner('second@example.com'), $code)->assertStatus(422)
        ->assertJsonValidationErrors('code');
    expect(codeLedger($code))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 2]);
});

it('lets the learner who redeemed in time collect the rest after the code expired, and nobody new', function () {
    $ready = codeCourse('Ready now');
    $later = codeCourse('Coming later', publish: false);
    $code = codeIssue([$ready['id'], $later['id']], max: null, extra: ['expires_at' => now()->addDay()->toIso8601String()]);

    $token = codeLearner();
    codeRedeem($token, $code)->assertOk()->assertJsonPath('pending_count', 1);

    $this->travel(2)->days();
    codeSetStatus($later['id'], 'PUBLISHED')->assertOk();

    codeRedeem(codeLearner('late@example.com'), $code)->assertStatus(422)->assertJsonValidationErrors('code');
    codeRedeem($token, $code)->assertOk()->assertJsonPath('already_redeemed', true);
    codeContent($token, $later['slug'])->assertOk();
    expect(codeLedger($code))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 2]);
});

it('refuses a code when none of its several courses can be opened, and changes nothing', function () {
    $draft = codeCourse('Draft', publish: false);
    $archived = codeCourse('Archived');
    $empty = codeCourse('Empty');
    $code = codeIssue([$draft['id'], $archived['id'], $empty['id']]);
    codeSetStatus($archived['id'], 'ARCHIVED')->assertOk();
    $this->deleteJson("/api/courses/{$empty['id']}/lessons/{$empty['lesson']}")->assertOk();

    codeRedeem(codeLearner(), $code)->assertStatus(422)->assertJsonPath('code', 'code_course_unavailable');
    expect(codeLedger($code))->toBe(CODE_UNTOUCHED);
});

// ── the refusals that were already right ─────────────────────────────────────

it('still refuses an expired, a switched-off and a fully used code, each without changing anything', function () {
    $course = codeCourse('Open');

    $expired = codeIssue([$course['id']], extra: ['expires_at' => now()->addDay()->toIso8601String()]);
    $off = codeIssue([$course['id']]);
    $spent = codeIssue([$course['id']]);
    $offId = collect($this->getJson('/api/courses/codes')->json('codes'))->firstWhere('code', $off)['id'];
    $this->patchJson("/api/courses/codes/{$offId}", ['is_active' => false])->assertOk();

    $first = codeLearner('first@example.com');
    codeRedeem($first, $spent)->assertOk();
    $this->travel(2)->days();

    $token = codeLearner();
    codeRedeem($token, $expired)->assertStatus(422)->assertJsonValidationErrors('code');
    codeRedeem($token, $off)->assertStatus(422)->assertJsonValidationErrors('code');
    codeRedeem($token, $spent)->assertStatus(422)->assertJsonValidationErrors('code');
    codeRedeem($token, 'NO-SUCH-CODE')->assertStatus(422)->assertJsonValidationErrors('code');

    expect(codeLedger($expired))->toBe(['used' => 0, 'redemptions' => 0, 'enrollments' => 1])
        ->and(codeLedger($off))->toBe(['used' => 0, 'redemptions' => 0, 'enrollments' => 1])
        ->and(codeLedger($spent))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1]);
    codeContent($token, $course['slug'])->assertStatus(403);
});

// ── the learner who is already enrolled ──────────────────────────────────────

it('leaves an enrolled learner exactly as they were when the course later closes', function () {
    $course = codeCourse('Mine');
    $code = codeIssue([$course['id']]);
    $token = codeLearner();
    codeRedeem($token, $code)->assertOk();

    $this->asAcademy($this->academy);
    $before = (array) DB::table('enrollments')->first();
    $this->travel(1)->hours();

    // Archived: off the site, and still theirs to watch.
    codeSetStatus($course['id'], 'ARCHIVED')->assertOk();
    codeContent($token, $course['slug'])->assertOk();
    // Entering the code again is harmless: no error, no second use, the enrolment untouched.
    codeRedeem($token, $code)->assertOk()->assertJsonPath('already_redeemed', true);

    // Back to draft, then the last lesson gone: the enrolment is still theirs.
    codeSetStatus($course['id'], 'DRAFT')->assertOk();
    codeRedeem($token, $code)->assertOk()->assertJsonPath('already_redeemed', true);
    codeAsOwner();
    $this->deleteJson("/api/courses/{$course['id']}/lessons/{$course['lesson']}")->assertOk();
    codeRedeem($token, $code)->assertOk()->assertJsonPath('already_redeemed', true);

    expect(codeLedger($code))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1]);
    $this->asAcademy($this->academy);
    expect((array) DB::table('enrollments')->first())->toBe($before);
});

it('does not spend a code on a course the learner already holds', function () {
    $course = codeCourse('Held');
    $mine = codeIssue([$course['id']]);
    $spare = codeIssue([$course['id']]);
    $token = codeLearner();
    codeRedeem($token, $mine)->assertOk();
    $this->asAcademy($this->academy);
    $before = (array) DB::table('enrollments')->first();
    $this->travel(1)->hours();

    codeRedeem($token, $spare)->assertOk()
        ->assertJsonPath('already_redeemed', false)
        ->assertJsonPath('already_enrolled', true)
        ->assertJsonPath('courses.0.slug', $course['slug']);

    // The spare code is still whole, for whoever it was meant for.
    expect(codeLedger($spare))->toBe(['used' => 0, 'redemptions' => 0, 'enrollments' => 1]);
    $this->asAcademy($this->academy);
    expect((array) DB::table('enrollments')->first())->toBe($before);
    codeRedeem(codeLearner('friend@example.com'), $spare)->assertOk()->assertJsonPath('already_enrolled', false);
    expect(codeLedger($spare))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 2]);
});

it('does not hand access back when a learner whose access was removed enters their old code again', function () {
    $course = codeCourse('Removed');
    $code = codeIssue([$course['id']], max: null);
    $token = codeLearner();
    codeRedeem($token, $code)->assertOk();

    $this->asAcademy($this->academy);
    DB::table('enrollments')->update(['status' => 'REVOKED']);

    codeRedeem($token, $code)->assertOk()
        ->assertJsonPath('already_redeemed', true)
        ->assertJsonPath('courses', []);
    codeContent($token, $course['slug'])->assertStatus(403);

    // A different code is a new grant, and restores it — as a new purchase would.
    $fresh = codeIssue([$course['id']]);
    codeRedeem($token, $fresh)->assertOk()->assertJsonPath('courses.0.slug', $course['slug']);
    codeContent($token, $course['slug'])->assertOk();
    expect(codeLedger($fresh))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1]);
});

it('does not hand access back through a first code after a second code gave the course and it was removed again', function () {
    $course = codeCourse('Removed twice');
    $first = codeIssue([$course['id']]);
    $second = codeIssue([$course['id']]);
    $token = codeLearner();

    $revoke = function (): void {
        $this->asAcademy($this->academy);
        DB::table('enrollments')->where('academy_id', $this->academy)->update(['status' => 'REVOKED']);
    };

    codeRedeem($token, $first)->assertOk();
    $revoke();
    // A code the learner has not used is a new grant.
    codeRedeem($token, $second)->assertOk()->assertJsonPath('courses.0.slug', $course['slug']);
    codeContent($token, $course['slug'])->assertOk();
    $revoke();

    // Both codes were used by this learner, and the access each gave was taken away.
    foreach ([$first, $second] as $code) {
        codeRedeem($token, $code)->assertOk()
            ->assertJsonPath('already_redeemed', true)
            ->assertJsonPath('courses', []);
        codeContent($token, $course['slug'])->assertStatus(403);
    }
    expect(codeLedger($first))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1])
        ->and(codeLedger($second))->toBe(['used' => 1, 'redemptions' => 1, 'enrollments' => 1]);
});

it('opens a waiting course of a used code only for a learner who never held that course', function () {
    $ready = codeCourse('Ready now');
    $later = codeCourse('Coming later', publish: false);
    $bundle = codeIssue([$ready['id'], $later['id']], max: null);

    // Two learners use the bundle while the second course is still a draft.
    $never = codeLearner('never@example.com');
    $lost = codeLearner('lost@example.com');
    codeRedeem($never, $bundle)->assertOk()->assertJsonPath('pending_count', 1);
    codeRedeem($lost, $bundle)->assertOk()->assertJsonPath('pending_count', 1);

    // The course opens. One of them gets in with another code, and the office removes that access.
    codeSetStatus($later['id'], 'PUBLISHED')->assertOk();
    $single = codeIssue([$later['id']]);
    codeRedeem($lost, $single)->assertOk()->assertJsonPath('courses.0.slug', $later['slug']);
    $this->asAcademy($this->academy);
    DB::table('enrollments')->where('academy_id', $this->academy)
        ->where('course_id', $later['id'])->update(['status' => 'REVOKED']);

    // The bundle the learner already used does not undo the removal…
    $again = codeRedeem($lost, $bundle)->assertOk()
        ->assertJsonPath('already_redeemed', true)
        ->assertJsonPath('pending_count', 0);
    expect(collect($again->json('courses'))->pluck('slug')->all())->toBe([$ready['slug']]);
    codeContent($lost, $later['slug'])->assertStatus(403);

    // …and still opens the waiting course for the learner who never had it, at no second use.
    codeRedeem($never, $bundle)->assertOk()->assertJsonPath('already_redeemed', true);
    codeContent($never, $later['slug'])->assertOk();
    expect(codeLedger($bundle)['used'])->toBe(2);
});
