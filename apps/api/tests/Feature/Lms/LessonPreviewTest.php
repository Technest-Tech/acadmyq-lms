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
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\TestCase;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The free preview lesson before signing in (docs/lms/14 R4, acceptance case A05).
 *
 * A lesson the trainer flags as a preview is advertised on the public course page with a "preview"
 * button, so a visitor with no account has to be able to play it. The full player
 * (`/learn/lessons/{id}/playback`) stays behind the learner's sign-in and enrolment; visitors get
 * their own narrow route, `/learn/courses/{slug}/lessons/{id}/preview`, which answers only for a
 * preview lesson of a published course on an open site, and only once its upload is READY.
 *
 * The media disk is a faked `local` disk, so delivery goes through the signed proxy routes.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    Storage::fake('lms_media');
    config([
        'lms.media.disk' => 'lms_media',
        'filesystems.disks.lms_media.driver' => 'local',
        'lms.media.transcode' => false,   // the MP4-source path; the HLS test switches it on
    ]);

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'samplesite']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    // A published course: one uploaded video flagged as the free preview, one that is not.
    Sanctum::actingAs($this->owner);
    $this->courseId = $this->postJson('/api/courses', ['title' => 'Sampled course'])->json('courseId');
    $this->sectionId = $this->postJson("/api/courses/{$this->courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->previewAsset = previewUploadedAsset($this->academy);
    $this->previewLesson = previewLessonIn($this->courseId, $this->sectionId, [
        'type' => 'VIDEO_UPLOAD', 'title' => 'Welcome (free)', 'media_asset_id' => $this->previewAsset, 'is_preview' => true,
    ]);
    $this->lockedLesson = previewLessonIn($this->courseId, $this->sectionId, [
        'type' => 'VIDEO_UPLOAD', 'title' => 'Paid lecture', 'media_asset_id' => previewUploadedAsset($this->academy),
    ]);
    $this->postJson("/api/courses/{$this->courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->slug = $this->getJson("/api/courses/{$this->courseId}")->json('course.slug');
    $this->code = $this->postJson('/api/courses/codes/batch', [
        'course_ids' => [$this->courseId], 'count' => 1, 'max_redemptions' => 1,
    ])->assertCreated()->json('codes.0.code');

    // Drop the staff user: everything below is a visitor or a learner on the public site.
    app()['auth']->forgetGuards();
});

/** Reserve → put bytes → confirm; returns the media_asset id (acts as the current Sanctum user). */
function previewUploadedAsset(string $academyId, string $kind = 'VIDEO', string $expect = 'READY'): string
{
    $t = test();
    $filename = $kind === 'VIDEO' ? 'lesson.mp4' : 'lesson.mp3';
    $assetId = $t->postJson('/api/courses/media/upload-url', [
        'filename' => $filename,
        'content_type' => $kind === 'VIDEO' ? 'video/mp4' : 'audio/mpeg',
        'kind' => $kind,
        'size_bytes' => 2048,
    ])->assertCreated()->json('mediaAssetId');

    $ext = pathinfo($filename, PATHINFO_EXTENSION);
    Storage::disk('lms_media')->put("lms/{$academyId}/{$assetId}/source.{$ext}", str_repeat('x', 2048));

    $t->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', $expect);

    return $assetId;
}

/** Add a lesson to a course as the current staff user; returns its id. */
function previewLessonIn(string $courseId, string $sectionId, array $lesson): string
{
    return test()->postJson("/api/courses/{$courseId}/lessons", ['section_id' => $sectionId] + $lesson)
        ->assertCreated()->json('lessonId');
}

/** The visitor's preview address for a lesson of a course. */
function previewUrl(string $slug, string $lessonId): string
{
    return "/api/learn/courses/{$slug}/lessons/{$lessonId}/preview";
}

/**
 * A request on the public site: as a visitor (no token) or as a learner. Headers set on the test
 * client accumulate and a resolved guard is remembered, so both are dropped first — otherwise a
 * "visitor" request made after a learner's would quietly still carry that learner's token.
 */
function previewAs(?string $token = null, string $sub = 'samplesite'): TestCase
{
    app()['auth']->forgetGuards();

    return test()->flushHeaders()->withHeaders(
        ['X-Academy' => $sub] + ($token !== null ? ['Authorization' => "Bearer {$token}"] : [])
    );
}

/** Register a learner on the site; returns their bearer token. */
function previewLearnerToken(string $email = 'visitor@example.com', string $sub = 'samplesite'): string
{
    return previewAs(null, $sub)->postJson('/api/learn/auth/register', [
        'full_name' => 'Vee', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
}

/** A signed URL as a path the test client can request. */
function previewPathOf(string $url): string
{
    return str_replace(config('app.url'), '', $url);
}

/** The first absolute-URL line of a rewritten HLS playlist. */
function previewFirstUrlLine(string $manifest): string
{
    foreach (preg_split('/\r\n|\r|\n/', $manifest) ?: [] as $line) {
        if (str_starts_with(trim($line), 'http')) {
            return trim($line);
        }
    }

    return '';
}

// ── the visitor plays the preview ────────────────────────────────────────────
it('plays the preview lesson for a visitor who has no account (MP4 source, transcoding off)', function () {
    // The public course page is where the preview button lives: the lesson is advertised there.
    previewAs()->getJson("/api/learn/courses/{$this->slug}")
        ->assertOk()
        ->assertJsonPath('sections.0.lessons.0.is_preview', true)
        ->assertJsonPath('sections.0.lessons.0.media_status', 'READY');

    $play = previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))->assertOk();

    // Only what the player needs: no storage key, no asset id.
    expect(array_keys($play->json()))->toEqualCanonicalizing(['kind', 'protocol', 'url']);
    expect($play->json('kind'))->toBe('VIDEO');
    expect($play->json('protocol'))->toBe('progressive');
    expect($play->json('url'))->toContain('/lms/media/stream')->toContain('signature=')->toContain('expires=');

    // The signed URL serves the bytes, and stops working once its signature is altered.
    $this->get(previewPathOf($play->json('url')))->assertOk();
    $this->get(previewPathOf($play->json('url')).'0')->assertForbidden();
});

it('plays a transcoded preview as HLS, every playlist and segment behind its own signed url', function () {
    config(['lms.media.transcode' => true]);
    Queue::fake();
    Sanctum::actingAs($this->owner);

    // A confirmed upload goes PROCESSING; the worker turns it into an HLS ladder and marks it READY.
    $assetId = previewUploadedAsset($this->academy, 'VIDEO', 'PROCESSING');
    (new TranscodeMediaJob($assetId, $this->academy))->handle(new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            file_put_contents("{$outDir}/master.m3u8",
                "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nv0.m3u8\n");
            file_put_contents("{$outDir}/v0.m3u8",
                "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:6.000,\nv0_000.ts\n#EXT-X-ENDLIST\n");
            file_put_contents("{$outDir}/v0_000.ts", 'FAKE-TS-BYTES');

            return new TranscodeResult('master.m3u8', 8);
        }
    });
    $lessonId = previewLessonIn($this->courseId, $this->sectionId, [
        'type' => 'VIDEO_UPLOAD', 'title' => 'Trailer', 'media_asset_id' => $assetId, 'is_preview' => true,
    ]);
    app()['auth']->forgetGuards();

    $play = previewAs()->getJson(previewUrl($this->slug, $lessonId))->assertOk();
    expect($play->json('protocol'))->toBe('hls');
    expect($play->json('kind'))->toBe('VIDEO');
    expect($play->json('url'))->toContain('/lms/media/hls');

    $master = $this->get(previewPathOf($play->json('url')))
        ->assertOk()->assertHeader('Content-Type', 'application/vnd.apple.mpegurl')->getContent();
    $variantUrl = previewFirstUrlLine($master);
    expect($variantUrl)->toContain('/lms/media/hls');

    $segmentUrl = previewFirstUrlLine($this->get(previewPathOf($variantUrl))->assertOk()->getContent());
    expect($segmentUrl)->toContain('/lms/media/stream');
    $this->get(previewPathOf($segmentUrl))->assertOk();
});

it('plays an uploaded audio preview for a visitor', function () {
    Sanctum::actingAs($this->owner);
    $lessonId = previewLessonIn($this->courseId, $this->sectionId, [
        'type' => 'AUDIO', 'title' => 'Recitation sample', 'is_preview' => true,
        'media_asset_id' => previewUploadedAsset($this->academy, 'AUDIO'),
    ]);
    app()['auth']->forgetGuards();

    previewAs()->getJson(previewUrl($this->slug, $lessonId))
        ->assertOk()
        ->assertJsonPath('kind', 'AUDIO')
        ->assertJsonPath('protocol', 'progressive');
});

// ── what the preview route refuses ───────────────────────────────────────────
it('stops issuing playback as soon as the preview flag is removed', function () {
    previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))->assertOk();

    Sanctum::actingAs($this->owner);
    $this->patchJson("/api/courses/{$this->courseId}/lessons/{$this->previewLesson}", ['is_preview' => false])->assertOk();
    app()['auth']->forgetGuards();

    previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))
        ->assertForbidden()
        ->assertJsonPath('code', 'not_a_preview')
        ->assertJsonMissingPath('url');

    // Not through the player either: a learner who has not enrolled is refused there as well.
    $token = previewLearnerToken();
    previewAs($token)->getJson("/api/learn/lessons/{$this->previewLesson}/playback")
        ->assertForbidden();
});

it('never issues a lesson that is not a preview, to a visitor or to a learner who has not enrolled', function () {
    // Visitor, on the preview route and on the player.
    previewAs()->getJson(previewUrl($this->slug, $this->lockedLesson))
        ->assertForbidden()
        ->assertJsonPath('code', 'not_a_preview')
        ->assertJsonMissingPath('url');
    previewAs()->getJson("/api/learn/lessons/{$this->lockedLesson}/playback")
        ->assertUnauthorized();

    // Signed in but not enrolled: both doors stay shut.
    $token = previewLearnerToken();
    previewAs($token)->getJson(previewUrl($this->slug, $this->lockedLesson))
        ->assertForbidden()
        ->assertJsonMissingPath('url');
    previewAs($token)->getJson("/api/learn/lessons/{$this->lockedLesson}/playback")
        ->assertForbidden();
});

it("does not find another academy's lesson through this academy's site", function () {
    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'othersite']);
    Sanctum::actingAs($this->makeUser($other, 'ACADEMY_OWNER'));
    $otherCourse = $this->postJson('/api/courses', ['title' => 'Their course'])->json('courseId');
    $otherSection = $this->postJson("/api/courses/{$otherCourse}/sections", ['title' => 'S'])->json('sectionId');
    $otherLesson = previewLessonIn($otherCourse, $otherSection, [
        'type' => 'VIDEO_UPLOAD', 'title' => 'Their preview', 'is_preview' => true,
        'media_asset_id' => previewUploadedAsset($other),
    ]);
    $this->postJson("/api/courses/{$otherCourse}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $otherSlug = $this->getJson("/api/courses/{$otherCourse}")->json('course.slug');
    app()['auth']->forgetGuards();

    // It is a real, playable preview on its own site…
    previewAs(null, 'othersite')->getJson(previewUrl($otherSlug, $otherLesson))->assertOk();

    // …and does not exist on ours, whichever course address it is asked under.
    previewAs()->getJson(previewUrl($otherSlug, $otherLesson))
        ->assertNotFound()->assertJsonMissingPath('url');
    previewAs()->getJson(previewUrl($this->slug, $otherLesson))
        ->assertNotFound()->assertJsonMissingPath('url');
    // Nor is ours reachable from theirs.
    previewAs(null, 'othersite')->getJson(previewUrl($this->slug, $this->previewLesson))
        ->assertNotFound()->assertJsonMissingPath('url');
});

it('only plays a preview under the course it belongs to', function () {
    Sanctum::actingAs($this->owner);
    $second = $this->postJson('/api/courses', ['title' => 'Second course'])->json('courseId');
    $secondSection = $this->postJson("/api/courses/{$second}/sections", ['title' => 'S'])->json('sectionId');
    previewLessonIn($second, $secondSection, ['type' => 'TEXT', 'title' => 'Notes', 'body' => 'Hello']);
    $this->postJson("/api/courses/{$second}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $secondSlug = $this->getJson("/api/courses/{$second}")->json('course.slug');
    app()['auth']->forgetGuards();

    previewAs()->getJson(previewUrl($secondSlug, $this->previewLesson))
        ->assertNotFound()->assertJsonPath('code', 'preview_not_found');
    previewAs()->getJson(previewUrl('no-such-course', $this->previewLesson))
        ->assertNotFound();
    previewAs()->getJson(previewUrl($this->slug, '00000000-0000-4000-8000-000000000000'))
        ->assertNotFound();
    // A malformed id is a 404 from the router, never a database error.
    previewAs()->getJson(previewUrl($this->slug, 'not-a-lesson'))->assertNotFound();
});

it('refuses the preview of a course that is not published', function (string $state) {
    Sanctum::actingAs($this->owner);
    if ($state === 'DELETED') {
        $this->deleteJson("/api/courses/{$this->courseId}")->assertOk();
    } else {
        $this->postJson("/api/courses/{$this->courseId}/publish", ['status' => $state])->assertOk();
    }
    app()['auth']->forgetGuards();

    previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))
        ->assertNotFound()
        ->assertJsonPath('code', 'preview_not_found')
        ->assertJsonMissingPath('url');
})->with(['DRAFT', 'ARCHIVED', 'DELETED']);

it('says the preview is not ready while its upload is not READY, instead of a broken url', function (string $status, string $code) {
    $this->asAcademy($this->academy);
    DB::table('media_assets')->where('id', $this->previewAsset)->update(['status' => $status]);

    previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))
        ->assertStatus(409)
        ->assertJsonPath('code', $code)
        ->assertJsonMissingPath('url');
})->with([
    ['UPLOADING', 'preview_not_ready'],
    ['PROCESSING', 'preview_not_ready'],
    // A failed upload is not "still processing": it gets its own answer (CourseReadyContentTest).
    ['FAILED', 'preview_failed'],
]);

it('has nothing to issue for a preview lesson whose content already travels with the course page', function () {
    Sanctum::actingAs($this->owner);
    $text = previewLessonIn($this->courseId, $this->sectionId, [
        'type' => 'TEXT', 'title' => 'Read me first', 'body' => 'Sample chapter', 'is_preview' => true,
    ]);
    $youtube = previewLessonIn($this->courseId, $this->sectionId, [
        'type' => 'YOUTUBE', 'title' => 'Trailer', 'youtube_url' => 'https://youtu.be/dQw4w9WgXcQ', 'is_preview' => true,
    ]);
    app()['auth']->forgetGuards();

    // Text / YouTube / linked PDF and audio previews are delivered inside the public outline…
    $lessons = collect(previewAs()->getJson("/api/learn/courses/{$this->slug}")
        ->assertOk()->json('sections.0.lessons'))->keyBy('id');
    expect($lessons[$text]['body'])->toBe('Sample chapter');
    expect($lessons[$youtube]['youtube_video_id'])->toBe('dQw4w9WgXcQ');
    // …while a lesson that is not a preview carries no content there.
    expect($lessons[$this->lockedLesson])->not->toHaveKey('has_media');

    // …so the playback route has no file for them.
    previewAs()->getJson(previewUrl($this->slug, $text))
        ->assertNotFound()->assertJsonPath('code', 'preview_no_media');
    previewAs()->getJson(previewUrl($this->slug, $youtube))
        ->assertNotFound()->assertJsonPath('code', 'preview_no_media');
});

it('is not served from a site that is closed', function () {
    $this->asSuperAdmin();
    DB::table('academies')->where('id', $this->academy)->update(['status' => 'SUSPENDED']);

    previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))->assertNotFound();
    // No handle at all is no site at all.
    $this->getJson(previewUrl($this->slug, $this->previewLesson))->assertNotFound();
});

it('limits how often one address can ask for preview playback', function () {
    foreach (range(1, 60) as $i) {
        previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))->assertOk();
    }

    previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))->assertStatus(429);
    // The rest of the public site is not caught by the preview's ceiling.
    previewAs()->getJson("/api/learn/courses/{$this->slug}")->assertOk();
});

// ── a visitor's preview leaves no trace on anyone's progress ─────────────────
it('writes no learner progress when a visitor plays the preview', function () {
    // An enrolled learner with a saved position on the preview lesson.
    $token = previewLearnerToken('enrolled@example.com');
    previewAs($token)->postJson('/api/learn/redeem', ['code' => $this->code])->assertOk();
    previewAs($token)
        ->postJson("/api/learn/lessons/{$this->previewLesson}/progress", ['position_seconds' => 42])->assertOk();
    app()['auth']->forgetGuards();

    $this->asAcademy($this->academy);
    $before = DB::table('lesson_progress')->orderBy('lesson_id')->get()->map(fn ($r) => (array) $r)->all();
    expect($before)->toHaveCount(1);

    // A visitor plays the preview, and tries to save progress with no account.
    previewAs()->getJson(previewUrl($this->slug, $this->previewLesson))->assertOk();
    previewAs()
        ->postJson("/api/learn/lessons/{$this->previewLesson}/progress", ['position_seconds' => 99, 'completed' => true])
        ->assertUnauthorized();
    // So does a learner who signed in but never enrolled: the preview route itself records nothing.
    $other = previewLearnerToken('browsing@example.com');
    previewAs($other)->getJson(previewUrl($this->slug, $this->previewLesson))->assertOk();
    previewAs($other)
        ->postJson("/api/learn/lessons/{$this->previewLesson}/progress", ['position_seconds' => 99])
        ->assertForbidden();

    $this->asAcademy($this->academy);
    $after = DB::table('lesson_progress')->orderBy('lesson_id')->get()->map(fn ($r) => (array) $r)->all();
    expect($after)->toEqual($before);
    expect(DB::table('enrollments')->count())->toBe(1);
});

// ── the full player is untouched ─────────────────────────────────────────────
it('does not let the player hand a preview to a learner who has not enrolled once the course leaves the site', function (string $state) {
    // The player's preview exemption is for a course people can see. Signed in but not enrolled,
    // a learner who kept the lesson's id must not play it from a draft, archived or deleted course.
    $token = previewLearnerToken();
    previewAs($token)->getJson("/api/learn/lessons/{$this->previewLesson}/playback")->assertOk();

    Sanctum::actingAs($this->owner);
    if ($state === 'DELETED') {
        $this->deleteJson("/api/courses/{$this->courseId}")->assertOk();
    } else {
        $this->postJson("/api/courses/{$this->courseId}/publish", ['status' => $state])->assertOk();
    }
    app()['auth']->forgetGuards();

    previewAs($token)->getJson("/api/learn/lessons/{$this->previewLesson}/playback")
        ->assertForbidden()
        ->assertJsonMissingPath('url');
})->with(['DRAFT', 'ARCHIVED', 'DELETED']);

it('keeps the full player behind sign-in and enrolment, and working for an enrolled learner', function () {
    // A visitor is still turned away from the player, preview lesson or not.
    previewAs()->getJson("/api/learn/lessons/{$this->previewLesson}/playback")->assertUnauthorized();
    previewAs()->getJson("/api/learn/courses/{$this->slug}/content")->assertUnauthorized();

    $token = previewLearnerToken();
    previewAs($token)->getJson("/api/learn/courses/{$this->slug}/content")->assertForbidden();
    previewAs($token)->getJson("/api/learn/lessons/{$this->lockedLesson}/playback")->assertForbidden();

    previewAs($token)->postJson('/api/learn/redeem', ['code' => $this->code])->assertOk();

    previewAs($token)->getJson("/api/learn/courses/{$this->slug}/content")->assertOk();
    $play = previewAs($token)->getJson("/api/learn/lessons/{$this->lockedLesson}/playback")->assertOk();
    expect($play->json('url'))->toContain('/lms/media/stream');
    $this->get(previewPathOf($play->json('url')))->assertOk();
    previewAs($token)->getJson("/api/learn/lessons/{$this->previewLesson}/playback")->assertOk();
    previewAs($token)
        ->postJson("/api/learn/lessons/{$this->lockedLesson}/progress", ['position_seconds' => 12])->assertOk();
});
