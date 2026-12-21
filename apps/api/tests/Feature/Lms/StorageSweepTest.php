<?php

declare(strict_types=1);

use App\Console\Commands\SweepLmsStorage;
use App\Jobs\TranscodeMediaJob;
use App\Support\JobRuns;
use App\Support\Lms\HlsTranscoder;
use App\Support\Lms\TranscodeResult;
use App\Support\LmsMedia;
use App\Support\SystemHealth;
use App\Support\TenantContext;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Queue\TimeoutExceededException;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * V1-06 — `lms:storage-sweep`, the cleanup that deletes stored files (docs/lms/14 R6, A09).
 *
 * What it may remove, and only once older than its grace: a reservation whose link died, a FAILED
 * upload that never stored anything, a ladder left under a video that is not READY, a source left
 * behind a finished ladder, and a folder no row owns. What it must never remove: anything a live
 * row plays from, anything a lesson, cover, book file or article still points at, another feature's
 * files under the same prefix, and anything at all without `--force`.
 *
 * Every assertion on a removal reads the real rows and the real disk, under each academy's own
 * context — the command's output alone proves nothing under row-level security.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    Storage::fake('lms_media');
    config([
        'lms.media.disk' => 'lms_media',
        'filesystems.disks.lms_media.driver' => 'local',
        'lms.media.transcode' => true,
        'lms.media.upload_ttl_minutes' => 60,
        'lms.media.sweep_grace_hours' => 24,
        'lms.media.sweep_unused_days' => 7,
    ]);

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'name' => 'Course Co', 'subdomain' => 'vodsite',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
    $this->other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'name' => 'Second Co']);
    $this->otherOwner = $this->makeUser($this->other, 'ACADEMY_OWNER');
});

/** Run the command; returns [exit code, output]. */
function v6sSweep(array $options = []): array
{
    test()->clearTenantContext();
    $code = Artisan::call('lms:storage-sweep', $options);

    return [$code, Artisan::output()];
}

/** A media_assets row written straight in, as an earlier day left it. */
function v6sAsset(string $academyId, array $over = []): string
{
    $id = (string) ($over['id'] ?? Str::uuid());
    test()->asAcademy($academyId);
    DB::table('media_assets')->insert(array_merge([
        'id' => $id, 'academy_id' => $academyId, 'kind' => 'VIDEO', 'status' => 'READY',
        'original_filename' => 'lesson.mp4',
        'storage_key' => "lms/{$academyId}/{$id}/source.mp4",
        'playback_path' => "lms/{$academyId}/{$id}/source.mp4",
        'size_bytes' => 1000,
    ], $over));
    test()->clearTenantContext();

    return $id;
}

function v6sPut(string $key, string $body = 'BYTES'): string
{
    Storage::disk('lms_media')->put($key, $body);

    return $key;
}

function v6sExists(string $key): bool
{
    return Storage::disk('lms_media')->exists($key);
}

function v6sRow(string $academyId, string $assetId): ?object
{
    test()->asAcademy($academyId);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    test()->clearTenantContext();

    return $row;
}

/** Reserve an upload as the signed-in trainer; nothing is uploaded. */
function v6sReserve(int $bytes = 4096, string $kind = 'VIDEO'): string
{
    return test()->postJson('/api/courses/media/upload-url', [
        'filename' => $kind === 'VIDEO' ? 'lesson.mp4' : 'cover.jpg',
        'content_type' => $kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg',
        'kind' => $kind, 'size_bytes' => $bytes,
    ])->assertCreated()->json('mediaAssetId');
}

/** Reserve + land the source + confirm: a VIDEO in PROCESSING with its job held by Queue::fake. */
function v6sProcessingVideo(string $academyId): string
{
    $assetId = v6sReserve(4096);
    v6sPut("lms/{$academyId}/{$assetId}/source.mp4", str_repeat('x', 4096));
    test()->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', 'PROCESSING');

    return $assetId;
}

function v6sTranscoder(?Closure $during = null): HlsTranscoder
{
    return new class($during) implements HlsTranscoder
    {
        public function __construct(private ?Closure $during) {}

        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            file_put_contents("{$outDir}/master.m3u8", "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv0.m3u8\n");
            file_put_contents("{$outDir}/v0.m3u8", "#EXTM3U\n#EXTINF:6.000,\nv0_000.ts\n#EXT-X-ENDLIST\n");
            file_put_contents("{$outDir}/v0_000.ts", 'FAKE-TS-BYTES');
            if ($this->during !== null) {
                ($this->during)();
            }

            return new TranscodeResult('master.m3u8', 6);
        }
    };
}

// ── reservations ──────────────────────────────────────────────────────────────
it('only previews by default: it lists what it would remove and removes nothing', function () {
    Sanctum::actingAs($this->owner);
    $abandoned = v6sReserve();
    $late = v6sPut("lms/{$this->academy}/{$abandoned}/source.mp4");
    $this->travel(3)->days();

    [$code, $out] = v6sSweep();

    expect($code)->toBe(0)
        ->and($out)->toContain('DRY RUN')->toContain('expired_reservation')->toContain($abandoned)->toContain($late)
        ->and(v6sRow($this->academy, $abandoned))->not->toBeNull()
        ->and(v6sExists($late))->toBeTrue();
});

it('removes lapsed reservations in every academy, with the file that arrived too late, and leaves a recent one', function () {
    Log::spy();
    Sanctum::actingAs($this->owner);
    $abandoned = v6sReserve();
    $withFile = v6sReserve();
    $late = v6sPut("lms/{$this->academy}/{$withFile}/source.mp4");
    Sanctum::actingAs($this->otherOwner);
    $elsewhere = v6sReserve();

    $this->travel(3)->days();
    // Reserved two hours ago by the clock the command reads: dead link, but inside the grace.
    $recent = v6sAsset($this->academy, ['status' => 'PENDING', 'created_at' => now()->subHours(2)->toIso8601String()]);

    [$code, $out] = v6sSweep(['--force' => true]);

    expect($code)->toBe(0)->and($out)->not->toContain('DRY RUN')
        ->and(v6sRow($this->academy, $abandoned))->toBeNull()
        ->and(v6sRow($this->academy, $withFile))->toBeNull()
        ->and(v6sExists($late))->toBeFalse()
        ->and(v6sRow($this->other, $elsewhere))->toBeNull()
        ->and(v6sRow($this->academy, $recent))->not->toBeNull();

    // Every removal is on the record: the row in the academy's audit log, the file in the app log.
    $this->enterAcademyAsSuperAdmin($this->academy);
    expect(DB::table('audit_log')->where('action', 'lms_media.swept')->pluck('entity_id')->all())
        ->toEqualCanonicalizing([$abandoned, $withFile]);
    Log::shouldHaveReceived('info')->withArgs(fn (string $message, array $context = []): bool => str_contains($message, 'lms storage sweep')
        && ($context['academy'] ?? null) === $this->academy && ($context['key'] ?? null) === $late)->once();
});

it('leaves a lapsed reservation alone while a file under it is still fresh', function () {
    Sanctum::actingAs($this->owner);
    $assetId = v6sReserve();
    $this->travel(3)->days();
    // The upload has only just landed (a very slow connection): a confirm may be on its way.
    $key = v6sPut("lms/{$this->academy}/{$assetId}/source.mp4");
    touch(Storage::disk('lms_media')->path($key), now()->subMinutes(5)->getTimestamp());

    v6sSweep(['--force' => true]);

    expect(v6sRow($this->academy, $assetId))->not->toBeNull()->and(v6sExists($key))->toBeTrue();
});

it('removes a FAILED upload that never stored anything, and keeps a failed video whose source is there', function () {
    Sanctum::actingAs($this->owner);
    $never = v6sReserve();
    $this->postJson("/api/courses/media/{$never}/uploaded")->assertStatus(422);

    Queue::fake();
    $failed = v6sProcessingVideo($this->academy);
    (new TranscodeMediaJob($failed, $this->academy))->handle(new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            throw new RuntimeException('bad file');
        }
    });
    // It is the video of a lesson: the trainer can still press "process again".
    $courseId = $this->postJson('/api/courses', ['title' => 'C'])->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'S'])->json('sectionId');
    $this->asAcademy($this->academy);
    DB::table('lessons')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'course_id' => $courseId, 'section_id' => $sectionId,
        'type' => 'VIDEO_UPLOAD', 'title' => 'L', 'media_asset_id' => $failed,
    ]);

    $this->travel(3)->days();
    v6sSweep(['--force' => true]);

    expect(v6sRow($this->academy, $never))->toBeNull()
        ->and(v6sRow($this->academy, $failed)?->status)->toBe('FAILED')
        ->and(v6sExists("lms/{$this->academy}/{$failed}/source.mp4"))->toBeTrue();
});

// ── leftover files ────────────────────────────────────────────────────────────
it('removes the part-built ladder a final failure left behind, and keeps the source for the retry', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();

    // The queue killed the job mid-run: the asset is FAILED by failed(), nobody cleaned the ladder.
    $assetId = v6sProcessingVideo($this->academy);
    $job = new TranscodeMediaJob($assetId, $this->academy);
    $job->handle(v6sTranscoder(function () use ($job) {
        unserialize(serialize($job))->failed(new TimeoutExceededException('TranscodeMediaJob has timed out.'));
    }));
    $prefix = "lms/{$this->academy}/{$assetId}/hls";
    expect(v6sRow($this->academy, $assetId)->status)->toBe('FAILED')
        ->and(Storage::disk('lms_media')->allFiles($prefix))->not->toBe([]);

    // Too fresh to judge: a run that lost its hold may still be writing.
    v6sSweep(['--force' => true]);
    expect(Storage::disk('lms_media')->allFiles($prefix))->not->toBe([]);

    $this->travel(3)->days();
    [, $out] = v6sSweep(['--force' => true]);

    expect($out)->toContain('stray_ladder')
        ->and(Storage::disk('lms_media')->allFiles($prefix))->toBe([])
        ->and(v6sExists("lms/{$this->academy}/{$assetId}/source.mp4"))->toBeTrue();
    Sanctum::actingAs($this->owner);
    $this->getJson("/api/courses/media/{$assetId}")->assertOk()
        ->assertJsonPath('status', 'FAILED')->assertJsonPath('can_retry', true);
});

it('never touches the ladder or the source of a video that is being processed or is READY', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();

    $processing = v6sProcessingVideo($this->academy);
    $half = v6sPut("lms/{$this->academy}/{$processing}/hls/v0_000.ts", 'HALF');

    $ready = v6sProcessingVideo($this->academy);
    (new TranscodeMediaJob($ready, $this->academy))->handle(v6sTranscoder());
    $ladder = Storage::disk('lms_media')->allFiles("lms/{$this->academy}/{$ready}/hls");

    // A READY file with no ladder (audio, or transcode off) plays from its source.
    $audio = v6sAsset($this->academy, ['kind' => 'AUDIO']);
    $audioKey = v6sPut("lms/{$this->academy}/{$audio}/source.mp4");

    $this->travel(30)->days();
    v6sSweep(['--force' => true]);

    expect(v6sExists($half))->toBeTrue()
        ->and(v6sExists("lms/{$this->academy}/{$processing}/source.mp4"))->toBeTrue()
        ->and(Storage::disk('lms_media')->allFiles("lms/{$this->academy}/{$ready}/hls"))->toBe($ladder)
        ->and(v6sExists($audioKey))->toBeTrue()
        ->and(v6sRow($this->academy, $processing)->status)->toBe('PROCESSING')
        ->and(v6sRow($this->academy, $ready)->status)->toBe('READY');
});

it('removes a source left behind a finished ladder, but only when the ladder is really there', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();

    // READY, yet the source is still stored: its delete failed after the job finished.
    $assetId = v6sProcessingVideo($this->academy);
    (new TranscodeMediaJob($assetId, $this->academy))->handle(v6sTranscoder());
    $source = v6sPut("lms/{$this->academy}/{$assetId}/source.mp4", str_repeat('x', 4096));
    $sizeBefore = (int) v6sRow($this->academy, $assetId)->size_bytes;

    // Same shape, but the manifest is missing: the source may be the only sound copy.
    $broken = v6sProcessingVideo($this->academy);
    (new TranscodeMediaJob($broken, $this->academy))->handle(v6sTranscoder());
    $brokenSource = v6sPut("lms/{$this->academy}/{$broken}/source.mp4", str_repeat('x', 4096));
    Storage::disk('lms_media')->delete((string) v6sRow($this->academy, $broken)->hls_manifest_key);

    $this->travel(3)->days();
    [, $out] = v6sSweep(['--force' => true]);

    $row = v6sRow($this->academy, $assetId);
    expect($out)->toContain('leftover_source')
        ->and(v6sExists($source))->toBeFalse()
        ->and($row->status)->toBe('READY')
        ->and((int) $row->size_bytes)->toBe($sizeBefore)
        ->and(v6sExists((string) $row->hls_manifest_key))->toBeTrue()
        ->and(v6sExists($brokenSource))->toBeTrue();
});

it('removes a folder no row owns once it is old, and leaves what it does not recognise', function () {
    $ghost = (string) Str::uuid();
    $orphanSource = v6sPut("lms/{$this->academy}/{$ghost}/source.mp4");
    $orphanSegment = v6sPut("lms/{$this->academy}/{$ghost}/hls/v0_000.ts");

    // Another feature's files under the same prefix, a name that is not an asset, a client that
    // does not exist: none of these is this command's to judge.
    $study = v6sPut("lms/{$this->academy}/study/".Str::uuid().'/homework.pdf');
    $odd = v6sPut("lms/{$this->academy}/exports/report.csv");
    $loose = v6sPut("lms/{$this->academy}/notes.txt");
    $stranger = v6sPut('lms/'.Str::uuid().'/'.Str::uuid().'/source.mp4');
    $help = v6sPut('help/intro/video.mp4');

    $this->travel(3)->days();
    $freshGhost = (string) Str::uuid();
    $fresh = v6sPut("lms/{$this->academy}/{$freshGhost}/source.mp4");
    touch(Storage::disk('lms_media')->path($fresh), now()->subHour()->getTimestamp());

    [, $out] = v6sSweep(['--force' => true]);

    expect(v6sExists($orphanSource))->toBeFalse()
        ->and(v6sExists($orphanSegment))->toBeFalse()
        ->and(v6sExists($fresh))->toBeTrue()
        ->and(v6sExists($study))->toBeTrue()
        ->and(v6sExists($odd))->toBeTrue()
        ->and(v6sExists($loose))->toBeTrue()
        ->and(v6sExists($stranger))->toBeTrue()
        ->and(v6sExists($help))->toBeTrue()
        ->and($out)->toContain('orphan_files')->toContain('unknown_path');
});

// ── assets nothing points at ──────────────────────────────────────────────────
it('reports a file nothing points at and leaves it, unless asked to remove unused files', function () {
    $unused = v6sAsset($this->academy);
    $key = v6sPut("lms/{$this->academy}/{$unused}/source.mp4");
    $this->travel(8)->days();

    [, $out] = v6sSweep(['--force' => true]);
    expect($out)->toContain('unused_asset')->toContain($unused)
        ->and(v6sRow($this->academy, $unused))->not->toBeNull()
        ->and(v6sExists($key))->toBeTrue();

    // Asked for, but previewed first.
    [, $preview] = v6sSweep(['--unused' => true]);
    expect($preview)->toContain('DRY RUN')->and(v6sRow($this->academy, $unused))->not->toBeNull();

    v6sSweep(['--unused' => true, '--force' => true]);
    expect(v6sRow($this->academy, $unused))->toBeNull()->and(v6sExists($key))->toBeFalse();

    // And the space is the academy's again.
    $this->asAcademy($this->academy);
    expect(LmsMedia::usedBytes())->toBe(0);
});

it('never removes a file that a lesson, a cover, a book or an article still points at', function () {
    Sanctum::actingAs($this->owner);
    $courseId = $this->postJson('/api/courses', ['title' => 'Kept'])->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'S'])->json('sectionId');

    $make = function (string $kind = 'VIDEO', string $ext = 'mp4'): string {
        $id = (string) Str::uuid();
        v6sAsset($this->academy, [
            'id' => $id, 'kind' => $kind,
            'storage_key' => "lms/{$this->academy}/{$id}/source.{$ext}",
            'playback_path' => "lms/{$this->academy}/{$id}/source.{$ext}",
        ]);
        v6sPut("lms/{$this->academy}/{$id}/source.{$ext}");

        return $id;
    };

    // One video shared by two lessons; one of the lessons is deleted later.
    $shared = $make();
    $lessons = [];
    foreach (['First', 'Second'] as $title) {
        $lessons[] = $this->postJson("/api/courses/{$courseId}/lessons", [
            'section_id' => $sectionId, 'type' => 'VIDEO_UPLOAD', 'title' => $title, 'media_asset_id' => $shared,
        ])->assertCreated()->json('lessonId');
    }

    $courseCover = $make('IMAGE', 'jpg');
    $this->patchJson("/api/courses/{$courseId}", ['cover_media_asset_id' => $courseCover])->assertOk();

    $bookFile = $make('DOCUMENT', 'pdf');
    $bookCover = $make('IMAGE', 'jpg');
    $postCover = $make('IMAGE', 'jpg');
    $postImage = $make('IMAGE', 'jpg');
    $this->asAcademy($this->academy);
    $productId = (string) Str::uuid();
    DB::table('digital_products')->insert([
        'id' => $productId, 'academy_id' => $this->academy, 'title' => 'Book', 'slug' => 'book',
        'cover_image_path' => "lms/{$this->academy}/{$bookCover}/source.jpg",
    ]);
    DB::table('digital_product_files')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'product_id' => $productId,
        'title' => 'The book', 'media_asset_id' => $bookFile,
    ]);
    DB::table('blog_posts')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'title' => 'Post', 'slug' => 'post',
        'cover_image_path' => "lms/{$this->academy}/{$postCover}/source.jpg",
        'content_html' => '<p>Look</p><img data-media-id="'.$postImage.'" alt="">',
    ]);
    $this->clearTenantContext();

    $unused = $make();

    $this->deleteJson("/api/courses/{$courseId}/lessons/{$lessons[0]}")->assertSuccessful();
    $this->travel(30)->days();
    [, $out] = v6sSweep(['--unused' => true, '--force' => true]);

    foreach ([$shared => 'mp4', $courseCover => 'jpg', $bookFile => 'pdf', $bookCover => 'jpg', $postCover => 'jpg', $postImage => 'jpg'] as $id => $ext) {
        expect(v6sRow($this->academy, $id))->not->toBeNull("{$id} is still pointed at")
            ->and(v6sExists("lms/{$this->academy}/{$id}/source.{$ext}"))->toBeTrue()
            ->and($out)->not->toContain($id);
    }
    expect(v6sRow($this->academy, $unused))->toBeNull();

    // The second lesson still plays the shared video.
    Sanctum::actingAs($this->owner);
    $lesson = collect($this->getJson("/api/courses/{$courseId}")->assertOk()->json('sections.0.lessons'))->firstWhere('id', $lessons[1]);
    expect($lesson['media_asset_id'])->toBe($shared)->and($lesson['media_status'])->toBe('READY');
});

// ── bounds, scope, schedule ───────────────────────────────────────────────────
it('stops at its limit and says there is more', function () {
    Sanctum::actingAs($this->owner);
    $ids = [v6sReserve(), v6sReserve(), v6sReserve()];
    $this->travel(3)->days();

    [, $out] = v6sSweep(['--force' => true, '--limit' => 2]);

    $left = collect($ids)->filter(fn (string $id) => v6sRow($this->academy, $id) !== null);
    expect($left)->toHaveCount(1)->and($out)->toContain('limit');

    v6sSweep(['--force' => true, '--limit' => 2]);
    expect(v6sRow($this->academy, $left->first()))->toBeNull();
});

it('carries on from the academy a bounded run stopped in, on the run after', function () {
    // Every academy in the order the command walks them, and the one just before ours.
    TenantContext::apply(userId: '00000000-0000-0000-0000-000000000000', academyId: null, role: 'SUPER_ADMIN', local: false);
    $order = DB::table('academies')->orderBy('id')->pluck('id')->map(fn ($id) => strtolower((string) $id))->values();
    TenantContext::clear();
    $at = $order->search(strtolower($this->academy));
    $before = $order[($at - 1 + $order->count()) % $order->count()];

    Sanctum::actingAs($this->owner);
    $ids = [v6sReserve(), v6sReserve(), v6sReserve()];
    $this->travel(3)->days();

    // The last run finished with the academy before ours; this one begins with ours and stops inside it.
    Cache::put('lms.storage_sweep.resume_after', $before, now()->addDay());
    [, $out] = v6sSweep(['--force' => true, '--limit' => 2]);

    expect($out)->toContain('Stopped early')
        ->and(Cache::get('lms.storage_sweep.resume_after'))->toBe($before)
        ->and(collect($ids)->filter(fn (string $id) => v6sRow($this->academy, $id) !== null))->toHaveCount(1);

    // The next run starts with our academy again, finishes the list, and forgets where it was.
    [, $out] = v6sSweep(['--force' => true, '--limit' => 2]);
    expect($out)->not->toContain('Stopped early')
        ->and(Cache::get('lms.storage_sweep.resume_after'))->toBeNull()
        ->and(collect($ids)->filter(fn (string $id) => v6sRow($this->academy, $id) !== null))->toHaveCount(0);
});

it('can be pointed at one academy', function () {
    Sanctum::actingAs($this->owner);
    $mine = v6sReserve();
    Sanctum::actingAs($this->otherOwner);
    $theirs = v6sReserve();
    $this->travel(3)->days();

    v6sSweep(['--force' => true, '--academy' => $this->academy]);

    expect(v6sRow($this->academy, $mine))->toBeNull()->and(v6sRow($this->other, $theirs))->not->toBeNull();
});

it('never judges anything younger than the upload link, the transcode window or the configured grace', function () {
    config(['lms.media.sweep_grace_hours' => 0]);
    expect(LmsMedia::sweepGraceSeconds())->toBe(max(2 * LmsMedia::reservationSeconds(), LmsMedia::transcodeWindow()));

    config(['lms.media.sweep_grace_hours' => 24]);
    expect(LmsMedia::sweepGraceSeconds())->toBe(86400);

    config(['lms.media.upload_ttl_minutes' => 24 * 60]);
    expect(LmsMedia::sweepGraceSeconds())->toBe(2 * 86400);
});

it('deletes nothing on the nightly run until the server switches deleting on', function () {
    Sanctum::actingAs($this->owner);
    $abandoned = v6sReserve();
    $late = v6sPut("lms/{$this->academy}/{$abandoned}/source.mp4");
    $this->travel(3)->days();

    // A fresh deploy: the schedule runs, and it is a preview.
    expect(config('lms.media.sweep_delete'))->toBeFalse();
    [$code, $out] = v6sSweep(['--nightly' => true]);
    expect($code)->toBe(0)->and($out)->toContain('DRY RUN')->toContain($abandoned)
        ->and(v6sRow($this->academy, $abandoned))->not->toBeNull()
        ->and(v6sExists($late))->toBeTrue();

    config(['lms.media.sweep_delete' => true]);
    [$code, $out] = v6sSweep(['--nightly' => true]);
    expect($code)->toBe(0)->and($out)->not->toContain('DRY RUN')
        ->and(v6sRow($this->academy, $abandoned))->toBeNull()
        ->and(v6sExists($late))->toBeFalse();
});

it('runs every night as the nightly run, and the health page can see it', function () {
    $event = collect(app(Schedule::class)->events())->first(fn ($e) => $e->description === 'lms-storage-sweep');
    expect($event)->not->toBeNull()
        ->and($event->command)->toContain('lms:storage-sweep')->toContain('--nightly')
        ->and($event->command)->not->toContain('--force')->not->toContain('--unused')
        ->and($event->expression)->toBe('10 4 * * *')
        ->and(SystemHealth::JOB_CLASSES['lms-storage-sweep'] ?? null)->toBe(SweepLmsStorage::class);

    // Listed on Super Admin → System health, with its last finish read from where the schedule stamps it.
    JobRuns::publishSchedule(app(Schedule::class));
    JobRuns::ok(SweepLmsStorage::class);
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->clearTenantContext();
    $task = collect($this->getJson('/api/admin/system/health')->assertOk()->json('tasks'))->firstWhere('name', 'lms-storage-sweep');
    expect($task)->not->toBeNull()
        ->and($task['job'])->toBe('SweepLmsStorage')
        ->and($task['last_ok_at'])->not->toBeNull();
});
