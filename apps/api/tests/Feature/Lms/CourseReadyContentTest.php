<?php

declare(strict_types=1);

use App\Jobs\TranscodeMediaJob;
use App\Services\Lms\CourseSale;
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
 * A course is on offer only while it holds a lesson that can be opened right now
 * (docs/lms/v1/REVIEW-829cad4 §2).
 *
 * Since V1-05 a VIDEO_UPLOAD lesson may be saved while its video is still being transcoded, and a
 * transcode can end FAILED. "Has a lesson" and "has a lesson a learner can open" are therefore two
 * facts, and {@see CourseSale} sells on the second one. What these tests protect:
 *  - a course whose only lesson is a video that is processing or failed is not published, not sold,
 *    not joined for free, and its owner is told why;
 *  - the sale comes back by itself the moment a lesson is ready, and never went away for a course
 *    that has a ready lesson next to the broken video;
 *  - a learner who is already inside stays inside, and is told a failed video is unavailable rather
 *    than "still processing" for ever — without the failure reason or any storage key.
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
        'subdomain' => 'ready',
        'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
});

function readyHeaders(?string $token = null): array
{
    $h = ['X-Academy' => 'ready'];
    if ($token !== null) {
        $h['Authorization'] = "Bearer {$token}";
    }

    return $h;
}

function readyAsOwner(): void
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();
    Sanctum::actingAs(test()->owner);
}

/** An uploaded video that has arrived and is being transcoded (the job is held by Queue::fake). */
function readyProcessingVideo(): string
{
    $t = test();
    $assetId = $t->postJson('/api/courses/media/upload-url', [
        'filename' => 'lesson.mp4', 'content_type' => 'video/mp4', 'kind' => 'VIDEO', 'size_bytes' => 4096,
    ])->assertCreated()->json('mediaAssetId');
    Storage::disk('lms_media')->put("lms/{$t->academy}/{$assetId}/source.mp4", str_repeat('x', 4096));
    $t->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', 'PROCESSING');

    return $assetId;
}

/** Run the transcode job with a transcoder that works. */
function readyFinishVideo(string $assetId): void
{
    (new TranscodeMediaJob($assetId, test()->academy))->handle(new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            file_put_contents("{$outDir}/master.m3u8", "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv0.m3u8\n");
            file_put_contents("{$outDir}/v0.m3u8", "#EXTM3U\n#EXTINF:6.000,\nv0_000.ts\n#EXT-X-ENDLIST\n");
            file_put_contents("{$outDir}/v0_000.ts", 'FAKE-TS-BYTES');

            return new TranscodeResult('master.m3u8', 42);
        }
    });
}

/** Run the transcode job with a transcoder that throws: the asset ends FAILED with a reason. */
function readyFailVideo(string $assetId): void
{
    (new TranscodeMediaJob($assetId, test()->academy))->handle(new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            throw new RuntimeException('ffmpeg exploded on secret-bucket-path');
        }
    });
    readyAsOwner();
    test()->getJson("/api/courses/media/{$assetId}")->assertOk()->assertJsonPath('status', 'FAILED');
}

/**
 * A draft course whose lessons are the given kinds, in order: 'text' (ready at once) or 'video' (an
 * upload still processing).
 *
 * @param  list<string>  $lessons
 * @return array{id: string, slug: string, section: string, lessons: list<string>, assets: list<?string>}
 */
function readyCourse(array $attrs = [], array $lessons = ['video']): array
{
    readyAsOwner();
    $t = test();
    $id = $t->postJson('/api/courses', $attrs + ['title' => 'Course '.uniqid()])->assertCreated()->json('courseId');
    $sectionId = $t->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');

    $lessonIds = [];
    $assets = [];
    foreach ($lessons as $kind) {
        $asset = $kind === 'video' ? readyProcessingVideo() : null;
        $payload = $kind === 'video'
            ? ['type' => 'VIDEO_UPLOAD', 'title' => 'Lecture', 'media_asset_id' => $asset]
            : ['type' => 'TEXT', 'title' => 'Notes', 'body' => 'Body'];
        $lessonIds[] = (string) $t->postJson("/api/courses/{$id}/lessons", ['section_id' => $sectionId] + $payload)
            ->assertCreated()->json('lessonId');
        $assets[] = $asset;
    }

    return [
        'id' => $id,
        'slug' => $t->getJson("/api/courses/{$id}")->json('course.slug'),
        'section' => (string) $sectionId,
        'lessons' => $lessonIds,
        'assets' => $assets,
    ];
}

/**
 * A PUBLISHED course left with one lesson — an uploaded video that is still processing. Publishing
 * such a course is refused, so it is reached the way a live course reaches it: published with a text
 * lesson beside the video, and the text lesson deleted afterwards.
 *
 * @return array{id: string, slug: string, section: string, lesson: string, asset: string}
 */
function readyLiveVideoOnlyCourse(array $attrs = []): array
{
    $course = readyCourse($attrs, ['text', 'video']);
    $t = test();
    $t->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $t->deleteJson("/api/courses/{$course['id']}/lessons/{$course['lessons'][0]}")->assertOk();

    return [
        'id' => $course['id'],
        'slug' => $course['slug'],
        'section' => $course['section'],
        'lesson' => $course['lessons'][1],
        'asset' => (string) $course['assets'][1],
    ];
}

function readyInstapay(): void
{
    readyAsOwner();
    test()->putJson('/api/courses/payment-methods', [
        'methods' => [[
            'type' => 'INSTAPAY',
            'account_number' => 'owner@instapay',
            'account_name' => 'Ready Academy',
            'is_active' => true,
        ]],
    ])->assertOk();
}

function readyLearner(string $email = 'buyer@example.com'): string
{
    app()['auth']->forgetGuards();

    return test()->withHeaders(readyHeaders())->postJson('/api/learn/auth/register', [
        'full_name' => 'Buyer', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
}

function readyPublic(string $slug): TestResponse
{
    app()['auth']->forgetGuards();

    return test()->withHeaders(readyHeaders())->getJson("/api/learn/courses/{$slug}");
}

function readyOrder(string $token, string $slug): TestResponse
{
    app()['auth']->forgetGuards();

    return test()->withHeaders(readyHeaders($token))
        ->postJson("/api/learn/courses/{$slug}/orders", ['accept_terms' => true]);
}

// ── a paid course ────────────────────────────────────────────────────────────

it('does not offer a paid course while its only lesson is a video still being processed', function () {
    readyInstapay();
    $course = readyLiveVideoOnlyCourse(['price_minor' => 75000, 'code_enabled' => false]);

    // The owner sees it is live but not selling, and which of the reasons applies.
    $this->getJson("/api/courses/{$course['id']}")->assertOk()
        ->assertJsonPath('course.status', 'PUBLISHED')
        ->assertJsonPath('sections.0.lessons.0.media_status', 'PROCESSING')
        ->assertJsonPath('course.available', false)
        ->assertJsonPath('course.sale_blocker', 'NO_READY_LESSON');
    $this->getJson('/api/courses')->assertOk()
        ->assertJsonPath('rows.0.lesson_count', 1)
        ->assertJsonPath('rows.0.sale_blocker', 'NO_READY_LESSON');
    // An edit reports the same state back.
    $this->patchJson("/api/courses/{$course['id']}", ['subtitle' => 'Soon'])->assertOk()
        ->assertJsonPath('sale.available', false)
        ->assertJsonPath('sale.sale_blocker', 'NO_READY_LESSON');

    // The site keeps the page and the lesson in its outline, and stops selling it.
    readyPublic($course['slug'])->assertOk()
        ->assertJsonPath('sections.0.lessons.0.title', 'Lecture')
        ->assertJsonPath('course.available', false);
    $this->withHeaders(readyHeaders())->getJson('/api/learn/courses')->assertOk()
        ->assertJsonPath('courses.0.lesson_count', 1)
        ->assertJsonPath('courses.0.available', false);
    $this->withHeaders(readyHeaders())->getJson('/api/learn/site')->assertOk()
        ->assertJsonPath('commerce.checkout', false);

    readyOrder(readyLearner(), $course['slug'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_not_on_sale');
    $this->asAcademy($this->academy);
    expect(DB::table('course_orders')->count())->toBe(0);
});

it('puts the course back on sale by itself once the video is ready', function () {
    readyInstapay();
    $course = readyLiveVideoOnlyCourse(['price_minor' => 75000, 'code_enabled' => false]);
    $buyer = readyLearner();
    readyOrder($buyer, $course['slug'])->assertStatus(422);

    readyFinishVideo($course['asset']);

    // Nobody republished or edited anything.
    readyPublic($course['slug'])->assertOk()->assertJsonPath('course.available', true);
    $this->withHeaders(readyHeaders())->getJson('/api/learn/courses')
        ->assertJsonPath('courses.0.available', true);
    $this->withHeaders(readyHeaders())->getJson('/api/learn/site')
        ->assertJsonPath('commerce.checkout', true);
    readyOrder($buyer, $course['slug'])->assertCreated();

    readyAsOwner();
    $this->getJson("/api/courses/{$course['id']}")
        ->assertJsonPath('course.available', true)
        ->assertJsonPath('course.sale_blocker', null);
});

it('keeps the course off sale after the video fails, and sells again when a retry succeeds', function () {
    readyInstapay();
    $course = readyLiveVideoOnlyCourse(['price_minor' => 75000, 'code_enabled' => false]);
    readyFailVideo($course['asset']);

    $this->getJson("/api/courses/{$course['id']}")
        ->assertJsonPath('course.status', 'PUBLISHED')
        ->assertJsonPath('sections.0.lessons.0.media_status', 'FAILED')
        ->assertJsonPath('course.sale_blocker', 'NO_READY_LESSON');
    readyPublic($course['slug'])->assertOk()->assertJsonPath('course.available', false);
    $this->withHeaders(readyHeaders())->getJson('/api/learn/courses')
        ->assertJsonPath('courses.0.available', false);
    $buyer = readyLearner();
    readyOrder($buyer, $course['slug'])->assertStatus(422)->assertJsonPath('code', 'course_not_on_sale');

    // The trainer retries from the kept source; this time the transcode works.
    readyAsOwner();
    $this->postJson("/api/courses/media/{$course['asset']}/retry")->assertOk()->assertJsonPath('status', 'PROCESSING');
    readyPublic($course['slug'])->assertJsonPath('course.available', false);
    readyFinishVideo($course['asset']);

    readyPublic($course['slug'])->assertJsonPath('course.available', true);
    readyOrder($buyer, $course['slug'])->assertCreated();
});

it('keeps a course on sale when a ready lesson sits next to a failed video', function () {
    readyInstapay();
    $course = readyCourse(['price_minor' => 75000, 'code_enabled' => false], ['text', 'video']);
    $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
    readyFailVideo((string) $course['assets'][1]);

    $this->getJson("/api/courses/{$course['id']}")
        ->assertJsonPath('course.available', true)
        ->assertJsonPath('course.sale_blocker', null);
    readyPublic($course['slug'])->assertOk()->assertJsonPath('course.available', true);
    $this->withHeaders(readyHeaders())->getJson('/api/learn/courses')
        ->assertJsonPath('courses.0.lesson_count', 2)
        ->assertJsonPath('courses.0.available', true);
    readyOrder(readyLearner(), $course['slug'])->assertCreated();
});

// ── publishing ───────────────────────────────────────────────────────────────

it('refuses to publish a course whose only lesson cannot be opened yet, and publishes it once it can', function () {
    $course = readyCourse(['price_minor' => 0], ['video']);

    // Saving the lesson on a processing video still works (V1-05); going live with it does not.
    $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_content_not_ready');
    $this->getJson("/api/courses/{$course['id']}")
        ->assertJsonPath('course.status', 'DRAFT')
        ->assertJsonPath('course.sale_blocker', 'NO_READY_LESSON');
    readyPublic($course['slug'])->assertNotFound();

    // The Super Admin is held to the same rule.
    app()['auth']->forgetGuards();
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->postJson("/api/admin/lms/academies/{$this->academy}/courses/{$course['id']}/status", [
        'status' => 'PUBLISHED',
    ])->assertStatus(422)->assertJsonPath('code', 'course_content_not_ready');

    // A failed video is no better than a processing one.
    readyFailVideo((string) $course['assets'][0]);
    $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_content_not_ready');

    $this->postJson("/api/courses/media/{$course['assets'][0]}/retry")->assertOk();
    readyFinishVideo((string) $course['assets'][0]);
    readyAsOwner();
    $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
    readyPublic($course['slug'])->assertOk()->assertJsonPath('course.available', true);
});

it('still tells an empty course apart from one whose content is not ready', function () {
    $empty = readyCourse(['price_minor' => 0], []);

    $this->postJson("/api/courses/{$empty['id']}/publish", ['status' => 'PUBLISHED'])
        ->assertStatus(422)
        ->assertJsonValidationErrors('status');
    $this->getJson("/api/courses/{$empty['id']}")
        ->assertJsonPath('course.sale_blocker', 'NO_LESSONS');
});

it('counts every kind of lesson that needs no upload, and an uploaded file once it is ready', function () {
    readyAsOwner();
    $audio = $this->postJson('/api/courses/media/upload-url', [
        'filename' => 'a.mp3', 'content_type' => 'audio/mpeg', 'kind' => 'AUDIO', 'size_bytes' => 2048,
    ])->assertCreated()->json('mediaAssetId');
    Storage::disk('lms_media')->put("lms/{$this->academy}/{$audio}/source.mp3", str_repeat('x', 2048));
    $this->postJson("/api/courses/media/{$audio}/uploaded")->assertOk()->assertJsonPath('status', 'READY');

    $kinds = [
        'text' => ['type' => 'TEXT', 'body' => 'Body'],
        'youtube' => ['type' => 'YOUTUBE', 'youtube_url' => 'https://youtu.be/dQw4w9WgXcQ'],
        'pdf' => ['type' => 'PDF', 'url' => 'https://example.com/book.pdf'],
        'linked audio' => ['type' => 'AUDIO', 'url' => 'https://example.com/talk.mp3'],
        'uploaded audio' => ['type' => 'AUDIO', 'media_asset_id' => $audio],
        'quiz' => ['type' => 'QUIZ'],
    ];
    foreach ($kinds as $name => $payload) {
        $course = readyCourse(['price_minor' => 0, 'title' => "Course {$name}"], []);
        $lesson = $this->postJson("/api/courses/{$course['id']}/lessons", [
            'section_id' => $course['section'], 'title' => $name,
        ] + $payload)->assertCreated()->json('lessonId');
        if ($name === 'quiz') {
            // An empty quiz has nothing to open yet: it counts from its first question.
            $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])
                ->assertStatus(422)->assertJsonPath('code', 'course_content_not_ready');
            $quiz = $this->postJson("/api/courses/{$course['id']}/lessons/{$lesson}/questions")->json('quizId');
            $this->putJson("/api/courses/{$course['id']}/quizzes/{$quiz}", ['questions' => [
                ['prompt' => '1+1?', 'type' => 'SINGLE', 'options' => [['text' => '2', 'is_correct' => true], ['text' => '3']]],
            ]])->assertOk();
        }

        $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
        $this->getJson("/api/courses/{$course['id']}")->assertJsonPath('course.sale_blocker', null);
    }

    $catalogue = $this->withHeaders(readyHeaders())->getJson('/api/learn/courses')->assertOk()->json('courses');
    expect($catalogue)->toHaveCount(count($kinds))
        ->and(collect($catalogue)->pluck('available')->unique()->all())->toBe([true]);
});

it('answers the catalogue for many courses without a query per course', function () {
    $count = function (): int {
        app()['auth']->forgetGuards();
        DB::flushQueryLog();
        DB::enableQueryLog();
        $this->withHeaders(readyHeaders())->getJson('/api/learn/courses')->assertOk();
        $queries = count(DB::getQueryLog());
        DB::disableQueryLog();

        return $queries;
    };

    $text = readyCourse(['price_minor' => 0], ['text']);
    $this->postJson("/api/courses/{$text['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $one = $count();

    $video = readyLiveVideoOnlyCourse(['price_minor' => 0]);
    $mixed = readyCourse(['price_minor' => 0], ['video', 'text']);
    $this->postJson("/api/courses/{$mixed['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $three = $count();

    expect($three)->toBe($one);

    $bySlug = collect($this->withHeaders(readyHeaders())->getJson('/api/learn/courses')->json('courses'))
        ->pluck('available', 'slug')->all();
    // Compared by slug, not by position: courses published in the same second have no fixed order.
    expect($bySlug)->toEqual([
        $mixed['slug'] => true,
        $video['slug'] => false,
        $text['slug'] => true,
    ]);
});

// ── a free course ────────────────────────────────────────────────────────────

it('does not let anyone join a free course whose only lesson cannot be opened', function () {
    $course = readyLiveVideoOnlyCourse(['price_minor' => 0]);

    readyPublic($course['slug'])->assertOk()->assertJsonPath('course.available', false);
    // The home page does not offer it as "start with a free course" either.
    $this->withHeaders(readyHeaders())->getJson('/api/learn/site')->assertOk()
        ->assertJsonPath('commerce.free', false)
        ->assertJsonPath('commerce.free_course', null);

    $token = readyLearner();
    $this->withHeaders(readyHeaders($token))
        ->postJson("/api/learn/courses/{$course['slug']}/enroll")
        ->assertStatus(422)
        ->assertJsonPath('code', 'course_not_on_sale');
    $this->asAcademy($this->academy);
    expect(DB::table('enrollments')->count())->toBe(0);

    readyFinishVideo($course['asset']);
    app()['auth']->forgetGuards();
    $this->withHeaders(readyHeaders())->getJson('/api/learn/site')
        ->assertJsonPath('commerce.free_course.slug', $course['slug']);
    $this->withHeaders(readyHeaders($token))
        ->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();
});

// ── the learner who is already inside ────────────────────────────────────────

it('keeps an enrolled learner inside, and tells them a failed video is unavailable rather than processing', function () {
    $course = readyCourse(['price_minor' => 0], ['text', 'video']);
    $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $videoLesson = $course['lessons'][1];
    $asset = (string) $course['assets'][1];

    $token = readyLearner();
    $inside = fn () => $this->withHeaders(readyHeaders($token));
    $inside()->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk();

    // The text lesson goes; the course is now a single video that is still processing.
    readyAsOwner();
    $this->deleteJson("/api/courses/{$course['id']}/lessons/{$course['lessons'][0]}")->assertOk();
    app()['auth']->forgetGuards();

    $inside()->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk()
        ->assertJsonPath('sections.0.lessons.0.media_status', 'PROCESSING');
    $inside()->postJson("/api/learn/courses/{$course['slug']}/enroll")->assertOk()
        ->assertJsonPath('already_enrolled', true);
    $inside()->getJson("/api/learn/lessons/{$videoLesson}/playback")
        ->assertStatus(409)
        ->assertJsonPath('code', 'media_processing');

    readyFailVideo($asset);
    app()['auth']->forgetGuards();
    $this->flushHeaders();

    $content = $inside()->getJson("/api/learn/courses/{$course['slug']}/content")->assertOk()
        ->assertJsonPath('sections.0.lessons.0.media_status', 'FAILED');
    $playback = $inside()->getJson("/api/learn/lessons/{$videoLesson}/playback")
        ->assertStatus(409)
        ->assertJsonPath('code', 'media_failed');

    // The learner is told it is unavailable — never why, and never where the file lives.
    foreach ([$content->getContent(), $playback->getContent()] as $body) {
        expect($body)->not->toContain('ffmpeg')
            ->not->toContain('secret-bucket-path')
            ->not->toContain('source.mp4')
            ->not->toContain("lms/{$this->academy}");
    }
});

it('tells a visitor that a failed preview is unavailable, not still processing', function () {
    $course = readyCourse(['price_minor' => 0], ['text', 'video']);
    $this->patchJson("/api/courses/{$course['id']}/lessons/{$course['lessons'][1]}", ['is_preview' => true])->assertOk();
    $this->postJson("/api/courses/{$course['id']}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $preview = "/api/learn/courses/{$course['slug']}/lessons/{$course['lessons'][1]}/preview";

    app()['auth']->forgetGuards();
    $this->withHeaders(readyHeaders())->getJson($preview)
        ->assertStatus(409)->assertJsonPath('code', 'preview_not_ready');

    readyFailVideo((string) $course['assets'][1]);
    app()['auth']->forgetGuards();
    $this->flushHeaders();
    $failed = $this->withHeaders(readyHeaders())->getJson($preview)
        ->assertStatus(409)->assertJsonPath('code', 'preview_failed');
    expect($failed->getContent())->not->toContain('ffmpeg')->not->toContain('secret-bucket-path');
});
