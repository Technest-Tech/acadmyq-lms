<?php

declare(strict_types=1);

use App\Jobs\TranscodeMediaJob;
use App\Support\AuthContext;
use App\Support\Lms\FfmpegHlsTranscoder;
use App\Support\Lms\HlsTranscoder;
use App\Support\Lms\TranscodeClock;
use App\Support\Lms\TranscodeResult;
use App\Support\LmsMedia;
use App\Support\Tenancy;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Queue\TimeoutExceededException;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Symfony\Component\Process\Process;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * V1-05 — uploaded video processing that survives a long file, a restarted worker and a trainer who
 * leaves the page (docs/lms/14 R5, acceptance A09).
 *
 * Three things are pinned here:
 *   1. the clocks: ffmpeg < the job < the queue's hand-out-again window, on a queue of its own;
 *   2. the job is safe to deliver twice — one run at a time, one final state, storage counted once;
 *   3. the asset's state is always readable and a failed run can be retried from the kept source.
 *
 * Same harness as TranscodeMediaTest: a `local` media disk and a fake {@see HlsTranscoder}. Two tests
 * go further — one drives the real database queue (reserve, lose the worker, hand out again), one
 * runs the real ffmpeg on a generated clip with no audio track and is skipped where ffmpeg is absent.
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

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'vodsite']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
});

/** Reserve a VIDEO asset, land its source bytes and confirm it: the asset is PROCESSING, job held. */
function r5ProcessingVideo(string $academyId, int $size = 4096): string
{
    $t = test();
    $assetId = $t->postJson('/api/courses/media/upload-url', [
        'filename' => 'lesson.mp4', 'content_type' => 'video/mp4', 'kind' => 'VIDEO', 'size_bytes' => $size,
    ])->assertCreated()->json('mediaAssetId');
    Storage::disk('lms_media')->put(r5Source($academyId, $assetId), str_repeat('x', $size));
    $t->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', 'PROCESSING');

    return $assetId;
}

function r5Source(string $academyId, string $assetId): string
{
    return "lms/{$academyId}/{$assetId}/source.mp4";
}

/** A fake transcoder that writes a one-rung ladder; `$during` runs mid-transcode (a hook for races). */
function r5Transcoder(?Closure $during = null): HlsTranscoder
{
    return new class($during) implements HlsTranscoder
    {
        public int $calls = 0;

        public function __construct(private ?Closure $during) {}

        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            $this->calls++;
            file_put_contents("{$outDir}/master.m3u8", "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv0.m3u8\n");
            file_put_contents("{$outDir}/v0.m3u8", "#EXTM3U\n#EXTINF:6.000,\nv0_000.ts\n#EXT-X-ENDLIST\n");
            file_put_contents("{$outDir}/v0_000.ts", 'FAKE-TS-BYTES');
            if ($this->during !== null) {
                ($this->during)();
            }

            return new TranscodeResult('master.m3u8', 42);
        }
    };
}

/** A transcoder that must never run — proves a delivery was turned away before any work. */
function r5NeverTranscoder(): HlsTranscoder
{
    return new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            throw new LogicException('the transcoder ran on a delivery that should have been turned away');
        }
    };
}

/** Bytes of the three files the fake ladder writes — what a READY asset must weigh, once. */
function r5RenditionBytes(string $academyId, string $assetId): int
{
    $prefix = "lms/{$academyId}/{$assetId}/hls";

    return (int) collect(['master.m3u8', 'v0.m3u8', 'v0_000.ts'])
        ->sum(fn (string $f) => Storage::disk('lms_media')->size("{$prefix}/{$f}"));
}

/** Write to a media_assets row the way another worker would: under the academy's own context. */
function r5AsWorker(string $academyId, Closure $fn): mixed
{
    return Tenancy::withContext(
        new AuthContext('00000000-0000-0000-0000-000000000000', $academyId, 'SUPER_ADMIN', []),
        $fn,
    );
}

// ── 1. the clocks ─────────────────────────────────────────────────────────────
it('keeps ffmpeg inside the job, and the job inside the window before the queue hands it out again', function () {
    $ffmpeg = (int) config('lms.media.transcode_timeout_seconds');
    $job = (int) config('lms.media.transcode_job_timeout_seconds');
    $retryAfter = (int) config('queue.connections.transcode.retry_after');

    expect($job - $ffmpeg)->toBeGreaterThanOrEqual(TranscodeClock::MIN_MARGIN)
        ->and($retryAfter - $job)->toBeGreaterThanOrEqual(TranscodeClock::MIN_MARGIN);

    // The job carries the same clock it was configured with, and one retry for a worker that died.
    $queued = new TranscodeMediaJob('00000000-0000-0000-0000-000000000001', $this->academy);
    expect($queued->timeout)->toBe($job)
        ->and($queued->tries)->toBe(2)
        ->and($queued->failOnTimeout)->toBeTrue();

    // The ordinary queue is untouched: same driver, same table, same short window, its own queue name.
    expect(config('queue.connections.database.retry_after'))->toBe(900)
        ->and(config('queue.connections.database.queue'))->toBe('default')
        ->and(config('queue.connections.transcode.driver'))->toBe('database')
        ->and(config('queue.connections.transcode.queue'))->toBe('transcode');
});

it('will not queue a transcode on a connection that hands jobs out again before the job can finish', function () {
    // The ordinary connection gives a job back after 900 seconds; a transcode may run for hours.
    config(['lms.media.transcode_connection' => 'database']);
    expect(LmsMedia::transcodeConnection())->toBe('transcode')
        ->and((new TranscodeMediaJob('00000000-0000-0000-0000-000000000001', $this->academy))->connection)->toBe('transcode');

    // Inline (tests, a one-off local check) has no such window and stays allowed.
    config(['lms.media.transcode_connection' => 'sync']);
    expect(LmsMedia::transcodeConnection())->toBe('sync');
});

it('pulls crossed clock settings back into order instead of trusting them', function () {
    // A job window set BELOW ffmpeg's, and a hand-out window below both.
    $clock = TranscodeClock::resolve(ffmpeg: 7200, job: 3600, retryAfter: 900);

    expect($clock['ffmpeg'])->toBe(7200)
        ->and($clock['job'])->toBe(7200 + TranscodeClock::MIN_MARGIN)
        ->and($clock['retry_after'])->toBe(7200 + 2 * TranscodeClock::MIN_MARGIN);

    // Unset values fall to the defaults, which are ordered with the wider margins.
    $defaults = TranscodeClock::resolve(null, null, null);
    expect($defaults)->toBe(['ffmpeg' => 7200, 'job' => 9000, 'retry_after' => 9600]);

    // A longer ffmpeg window alone drags the other two along.
    $long = TranscodeClock::resolve('14400', '', null);
    expect($long)->toBe(['ffmpeg' => 14400, 'job' => 16200, 'retry_after' => 16800]);
});

it('ships a worker unit whose clocks match the job, and leaves the ordinary worker as it was', function () {
    $dir = base_path('../../deploy/systemd');
    $unit = (string) file_get_contents("{$dir}/acadmyq-transcode.service");

    preg_match('/^ExecStart=(.+)$/m', $unit, $exec);
    preg_match('/--timeout=(\d+)/', $exec[1] ?? '', $timeout);
    preg_match('/^TimeoutStopSec=(\d+)$/m', $unit, $stop);

    $defaults = TranscodeClock::resolve(null, null, null);
    expect($exec[1] ?? '')->toContain('queue:work transcode')->toContain('--queue=transcode')
        ->and((int) ($timeout[1] ?? 0))->toBe($defaults['job'])
        // A restart waits for the running transcode: longer than the job may take.
        ->and((int) ($stop[1] ?? 0))->toBeGreaterThan($defaults['job'])
        // Only the worker is asked to stop; ffmpeg is left to finish the file it is on.
        ->and($unit)->toContain('KillMode=mixed');

    $ordinary = (string) file_get_contents("{$dir}/acadmyq-queue.service");
    expect($ordinary)->toContain('ExecStart=/usr/bin/php8.2 artisan queue:work --sleep=3 --tries=3 --max-time=3600');
});

it('queues a confirmed video on the transcode queue, once, however often the confirm is repeated', function () {
    config(['lms.media.transcode_connection' => 'transcode']);
    Sanctum::actingAs($this->owner);
    Queue::fake();

    $assetId = r5ProcessingVideo($this->academy);
    Queue::assertPushed(TranscodeMediaJob::class, fn (TranscodeMediaJob $job): bool => $job->connection === 'transcode' && $job->queue === 'transcode');

    // A browser that lost the answer asks again: same state back, no second job.
    $this->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', 'PROCESSING');
    Queue::assertPushed(TranscodeMediaJob::class, 1);
});

it('keeps a finished video READY when its confirm arrives again after the source was dropped', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();

    $assetId = r5ProcessingVideo($this->academy);
    (new TranscodeMediaJob($assetId, $this->academy))->handle(r5Transcoder());
    expect(Storage::disk('lms_media')->exists(r5Source($this->academy, $assetId)))->toBeFalse();

    $this->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', 'READY');
    $this->getJson("/api/courses/media/{$assetId}")->assertOk()
        ->assertJsonPath('status', 'READY')->assertJsonPath('error', null);
});

// ── 2. safe to deliver twice ──────────────────────────────────────────────────
it('turns away a second delivery while another worker is still on the same video', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $assetId = r5ProcessingVideo($this->academy);

    // Worker A is mid-transcode when a duplicate of the job reaches worker B.
    $second = r5Transcoder();
    $ranInside = false;
    $first = r5Transcoder(function () use ($assetId, $second, &$ranInside) {
        (new TranscodeMediaJob($assetId, $this->academy))->handle($second);
        $ranInside = true;
    });
    (new TranscodeMediaJob($assetId, $this->academy))->handle($first);

    expect($ranInside)->toBeTrue()->and($first->calls)->toBe(1)->and($second->calls)->toBe(0);

    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($row->status)->toBe('READY')
        ->and((int) $row->size_bytes)->toBe(r5RenditionBytes($this->academy, $assetId))
        ->and(LmsMedia::usedBytes())->toBe(r5RenditionBytes($this->academy, $assetId));
});

it('picks a video up again after its worker died, and ends READY with the storage counted once', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $assetId = r5ProcessingVideo($this->academy, 5000);

    // The worker died mid-run: the asset is still PROCESSING, held by a run that will never finish,
    // with half a ladder already in storage.
    $prefix = "lms/{$this->academy}/{$assetId}/hls";
    Storage::disk('lms_media')->put("{$prefix}/v7_999.ts", 'HALF-WRITTEN');
    r5AsWorker($this->academy, fn () => DB::table('media_assets')->where('id', $assetId)->update([
        'processing_token' => 'dead-dispatch:dead-run', 'processing_claimed_at' => now(),
    ]));

    // Inside the job's own window nobody else may touch it — the first worker could still be alive.
    $job = new TranscodeMediaJob($assetId, $this->academy);
    unserialize(serialize($job))->handle(r5NeverTranscoder());
    $this->asAcademy($this->academy);
    expect(DB::table('media_assets')->where('id', $assetId)->value('status'))->toBe('PROCESSING');

    // Past it, the queue hands the job out again and this delivery takes over.
    $this->travel((int) config('queue.connections.transcode.retry_after') + 1)->seconds();
    unserialize(serialize($job))->handle(r5Transcoder());

    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($row->status)->toBe('READY')
        ->and($row->error)->toBeNull()
        ->and($row->processing_token)->toBeNull()
        ->and((int) $row->size_bytes)->toBe(r5RenditionBytes($this->academy, $assetId))
        ->and(LmsMedia::usedBytes())->toBe(r5RenditionBytes($this->academy, $assetId))
        ->and(Storage::disk('lms_media')->exists("{$prefix}/v7_999.ts"))->toBeFalse()
        ->and(Storage::disk('lms_media')->exists(r5Source($this->academy, $assetId)))->toBeFalse();

    // And a third delivery of the same job finds nothing left to do.
    unserialize(serialize($job))->handle(r5NeverTranscoder());
    $this->asAcademy($this->academy);
    expect(DB::table('media_assets')->where('id', $assetId)->value('status'))->toBe('READY');
});

it('does not finish a video, or drop its source, from a run that lost its hold on it', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $assetId = r5ProcessingVideo($this->academy);

    // While this run transcodes, the asset is taken over (as after a window that ran out).
    $takenOver = r5Transcoder(fn () => r5AsWorker($this->academy, fn () => DB::table('media_assets')
        ->where('id', $assetId)->update(['processing_token' => 'other-dispatch:other-run', 'processing_claimed_at' => now()])));
    (new TranscodeMediaJob($assetId, $this->academy))->handle($takenOver);

    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($row->status)->toBe('PROCESSING')
        ->and($row->processing_token)->toBe('other-dispatch:other-run')
        ->and($row->hls_manifest_key)->toBeNull()
        ->and(Storage::disk('lms_media')->exists(r5Source($this->academy, $assetId)))->toBeTrue();
});

it('hands a reserved job out again only after its window, on its own queue, and finishes it once', function () {
    config(['lms.media.transcode_connection' => 'transcode']);
    $transcoder = r5Transcoder();
    app()->instance(HlsTranscoder::class, $transcoder);
    Sanctum::actingAs($this->owner);

    $assetId = r5ProcessingVideo($this->academy);
    expect(DB::table('jobs')->where('queue', 'transcode')->count())->toBe(1)
        ->and(DB::table('jobs')->where('queue', '!=', 'transcode')->count())->toBe(0);

    // The ordinary worker never sees it.
    Artisan::call('queue:work', ['connection' => 'database', '--once' => true, '--sleep' => 0]);
    expect($transcoder->calls)->toBe(0);

    // The transcode worker reserves it, claims the asset, and is killed.
    $reserved = Queue::connection('transcode')->pop('transcode');
    expect($reserved)->not->toBeNull();
    r5AsWorker($this->academy, fn () => DB::table('media_assets')->where('id', $assetId)->update([
        'processing_token' => 'killed:run', 'processing_claimed_at' => now(),
    ]));

    // A long transcode is NOT handed to a second worker while the first may still be running: well
    // past the ordinary queue's 900 seconds, and up to the job's own limit, the job stays reserved.
    $this->travel((int) config('lms.media.transcode_job_timeout_seconds'))->seconds();
    Artisan::call('queue:work', ['connection' => 'transcode', '--queue' => 'transcode', '--once' => true, '--sleep' => 0]);
    expect($transcoder->calls)->toBe(0);

    // After the window the same job is delivered again and completes.
    $window = (int) config('queue.connections.transcode.retry_after') - (int) config('lms.media.transcode_job_timeout_seconds');
    $this->travel($window + 1)->seconds();
    Artisan::call('queue:work', ['connection' => 'transcode', '--queue' => 'transcode', '--once' => true, '--sleep' => 0]);

    $this->asAcademy($this->academy);
    expect($transcoder->calls)->toBe(1)
        ->and(DB::table('media_assets')->where('id', $assetId)->value('status'))->toBe('READY')
        ->and(DB::table('jobs')->count())->toBe(0)
        ->and(LmsMedia::usedBytes())->toBe(r5RenditionBytes($this->academy, $assetId));
});

it('ends FAILED with a reason when the worker dies on every attempt, and the trainer can retry', function () {
    config(['lms.media.transcode_connection' => 'transcode']);
    $transcoder = r5Transcoder();
    app()->instance(HlsTranscoder::class, $transcoder);
    Sanctum::actingAs($this->owner);
    $assetId = r5ProcessingVideo($this->academy);
    $retryAfter = (int) config('queue.connections.transcode.retry_after');

    // Two deliveries, two dead workers.
    foreach ([1, 2] as $attempt) {
        expect(Queue::connection('transcode')->pop('transcode'))->not->toBeNull();
        r5AsWorker($this->academy, fn () => DB::table('media_assets')->where('id', $assetId)->update([
            'processing_token' => "killed:run-{$attempt}", 'processing_claimed_at' => now(),
        ]));
        $this->travel($retryAfter + 1)->seconds();
    }

    // The third hand-out is over the job's attempts: the queue gives up and the asset must not be
    // left PROCESSING for ever.
    Artisan::call('queue:work', ['connection' => 'transcode', '--queue' => 'transcode', '--once' => true, '--sleep' => 0]);
    expect($transcoder->calls)->toBe(0)->and(DB::table('jobs')->count())->toBe(0);

    $status = $this->getJson("/api/courses/media/{$assetId}")->assertOk()->assertJsonPath('status', 'FAILED');
    expect($status->json('error'))->not->toBeEmpty()
        ->and($status->json('can_retry'))->toBeTrue()
        ->and(Storage::disk('lms_media')->exists(r5Source($this->academy, $assetId)))->toBeTrue();

    // The source is still there, so nothing is uploaded again.
    $this->postJson("/api/courses/media/{$assetId}/retry")->assertOk()->assertJsonPath('status', 'PROCESSING');
    Artisan::call('queue:work', ['connection' => 'transcode', '--queue' => 'transcode', '--once' => true, '--sleep' => 0]);

    $this->getJson("/api/courses/media/{$assetId}")->assertOk()
        ->assertJsonPath('status', 'READY')->assertJsonPath('error', null)->assertJsonPath('can_retry', false);
    expect($transcoder->calls)->toBe(1);
});

// ── 3. failure, and retrying from the kept source ─────────────────────────────
it('keeps the source and clears the half-built ladder when the transcoder throws', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $assetId = r5ProcessingVideo($this->academy, 5000);

    $boom = new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            throw new RuntimeException('ffmpeg exploded');
        }
    };
    // An earlier run had already put part of a ladder in storage.
    $prefix = "lms/{$this->academy}/{$assetId}/hls";
    Storage::disk('lms_media')->put("{$prefix}/v0_000.ts", 'STALE');
    (new TranscodeMediaJob($assetId, $this->academy))->handle($boom);

    $this->getJson("/api/courses/media/{$assetId}")->assertOk()
        ->assertJsonPath('status', 'FAILED')->assertJsonPath('can_retry', true)->assertJsonPath('size_bytes', 5000);
    expect(Storage::disk('lms_media')->exists(r5Source($this->academy, $assetId)))->toBeTrue()
        ->and(Storage::disk('lms_media')->allFiles($prefix))->toBe([]);

    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($row->error)->toContain('ffmpeg exploded')->and($row->processing_token)->toBeNull();

    // Retry: PROCESSING again, one new job, and this time it completes.
    $this->postJson("/api/courses/media/{$assetId}/retry")->assertOk()->assertJsonPath('status', 'PROCESSING');
    Queue::assertPushed(TranscodeMediaJob::class, 2);
    (new TranscodeMediaJob($assetId, $this->academy))->handle(r5Transcoder());

    $this->getJson("/api/courses/media/{$assetId}")->assertOk()->assertJsonPath('status', 'READY');
    $this->asAcademy($this->academy);
    expect(LmsMedia::usedBytes())->toBe(r5RenditionBytes($this->academy, $assetId));
});

it('refuses a retry when there is nothing to retry from, and changes nothing', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();

    // A READY asset is not waiting for anything.
    $ready = r5ProcessingVideo($this->academy);
    (new TranscodeMediaJob($ready, $this->academy))->handle(r5Transcoder());
    $this->postJson("/api/courses/media/{$ready}/retry")->assertStatus(422);
    $this->getJson("/api/courses/media/{$ready}")->assertJsonPath('status', 'READY');

    // A video that is processing normally is left alone.
    $busy = r5ProcessingVideo($this->academy);
    $this->getJson("/api/courses/media/{$busy}")->assertJsonPath('can_retry', false);
    $this->postJson("/api/courses/media/{$busy}/retry")->assertStatus(422);

    // A FAILED asset whose source is gone: a clear answer, and it stays FAILED.
    $gone = r5ProcessingVideo($this->academy);
    (new TranscodeMediaJob($gone, $this->academy))->handle(new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            throw new RuntimeException('bad file');
        }
    });
    Storage::disk('lms_media')->delete(r5Source($this->academy, $gone));
    $this->getJson("/api/courses/media/{$gone}")->assertJsonPath('status', 'FAILED')->assertJsonPath('can_retry', false);
    $this->postJson("/api/courses/media/{$gone}/retry")->assertStatus(422)->assertJsonValidationErrors('upload');
    $this->getJson("/api/courses/media/{$gone}")->assertJsonPath('status', 'FAILED');

    Queue::assertPushed(TranscodeMediaJob::class, 3); // the three confirms, no retry
});

it('lets the trainer restart a video that has sat in processing past the whole window', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $assetId = r5ProcessingVideo($this->academy);

    // Its job is gone (queue cleared, or a worker lost twice with nobody to report it).
    $this->travel((int) config('queue.connections.transcode.retry_after') + 1)->seconds();
    $this->getJson("/api/courses/media/{$assetId}")->assertJsonPath('status', 'PROCESSING')->assertJsonPath('can_retry', true);

    $this->postJson("/api/courses/media/{$assetId}/retry")->assertOk()->assertJsonPath('status', 'PROCESSING');
    Queue::assertPushed(TranscodeMediaJob::class, 2);
    $this->getJson("/api/courses/media/{$assetId}")->assertJsonPath('can_retry', false);
});

it('does not offer a retry for a video whose job is still waiting its turn in the queue', function () {
    config(['lms.media.transcode_connection' => 'transcode']);
    Sanctum::actingAs($this->owner);
    $assetId = r5ProcessingVideo($this->academy);
    expect(DB::table('jobs')->where('queue', LmsMedia::transcodeQueue())->count())->toBe(1);

    // One worker, several long lectures: this one has sat untouched past the whole window, but
    // its job is in line, not lost. Offering "start again" would only queue a duplicate.
    $this->travel((int) config('queue.connections.transcode.retry_after') + 1)->seconds();
    $this->getJson("/api/courses/media/{$assetId}")->assertJsonPath('status', 'PROCESSING')->assertJsonPath('can_retry', false);
    $this->postJson("/api/courses/media/{$assetId}/retry")->assertStatus(422);
    expect(DB::table('jobs')->where('queue', LmsMedia::transcodeQueue())->count())->toBe(1);

    // The job really is gone (queue cleared): now the trainer may start it again.
    DB::table('jobs')->delete();
    $this->getJson("/api/courses/media/{$assetId}")->assertJsonPath('can_retry', true);
});

it('lets go of a video when a run throws past its own failure handling, so the retry can take it', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $assetId = r5ProcessingVideo($this->academy);

    // The transcode itself works; the final write is what fails (a duration no int column holds).
    $broken = new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            file_put_contents("{$outDir}/master.m3u8", "#EXTM3U\n");

            return new TranscodeResult('master.m3u8', PHP_INT_MAX);
        }
    };
    $job = new TranscodeMediaJob($assetId, $this->academy);
    expect(fn () => $job->handle($broken))->toThrow(QueryException::class);

    // Still PROCESSING, the source kept — and nobody holding it, so the next delivery is not
    // turned away by the dead run's own claim.
    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($row->status)->toBe('PROCESSING')->and($row->processing_token)->toBeNull();
    Storage::disk('lms_media')->assertExists(r5Source($this->academy, $assetId));

    $retry = r5Transcoder();
    $job->handle($retry);
    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($retry->calls)->toBe(1)->and($row->status)->toBe('READY')
        ->and((int) $row->size_bytes)->toBe(r5RenditionBytes($this->academy, $assetId));
});

it('marks the asset FAILED when the job runs out of time, but not while another run still holds it', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();

    // The queue kills a job that outran its limit and calls failed() on it mid-run.
    $assetId = r5ProcessingVideo($this->academy);
    $job = new TranscodeMediaJob($assetId, $this->academy);
    $job->handle(r5Transcoder(function () use ($job) {
        unserialize(serialize($job))->failed(new TimeoutExceededException('TranscodeMediaJob has timed out.'));
        throw new RuntimeException('killed');
    }));

    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($row->status)->toBe('FAILED')
        ->and($row->error)->toContain('timed out')
        ->and(Storage::disk('lms_media')->exists(r5Source($this->academy, $assetId)))->toBeTrue();

    // A duplicate job that fails must not fail the asset another worker is busy with.
    $other = r5ProcessingVideo($this->academy);
    r5AsWorker($this->academy, fn () => DB::table('media_assets')->where('id', $other)->update([
        'processing_token' => 'live-dispatch:live-run', 'processing_claimed_at' => now(),
    ]));
    (new TranscodeMediaJob($other, $this->academy))->failed(new RuntimeException('duplicate gave up'));

    $this->asAcademy($this->academy);
    expect(DB::table('media_assets')->where('id', $other)->value('status'))->toBe('PROCESSING');
});

// ── 4. the trainer leaves and comes back ──────────────────────────────────────
it('answers a status poll for another academy\'s asset as not found', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $assetId = r5ProcessingVideo($this->academy);

    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'othersite']);
    Sanctum::actingAs($this->makeUser($other, 'ACADEMY_OWNER'));

    $this->getJson("/api/courses/media/{$assetId}")->assertNotFound();
    $this->postJson("/api/courses/media/{$assetId}/retry")->assertNotFound();
    $this->postJson("/api/courses/media/{$assetId}/uploaded")->assertNotFound();
});

it('saves a lesson on a video that is still processing, and reports its state with the course', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();
    $courseId = $this->postJson('/api/courses', ['title' => 'Long video course'])->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'S1'])->json('sectionId');

    $assetId = r5ProcessingVideo($this->academy);
    $lessonId = $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'VIDEO_UPLOAD', 'title' => 'Lecture', 'media_asset_id' => $assetId,
        'is_preview' => true,
    ])->assertCreated()->json('lessonId');

    // Reopening the editor finds the asset through the lesson, with where it stands.
    $this->getJson("/api/courses/{$courseId}")->assertOk()
        ->assertJsonPath('sections.0.lessons.0.media_asset_id', $assetId)
        ->assertJsonPath('sections.0.lessons.0.media_status', 'PROCESSING');

    // A learner is told it is not ready rather than handed a broken player. The course goes live
    // on a lesson that can be opened: a video still processing is not enough to publish on
    // (CourseReadyContentTest).
    $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Notes', 'body' => 'Body',
    ])->assertCreated();
    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    app()['auth']->forgetGuards();
    $learner = ['X-Academy' => 'vodsite'];
    $token = $this->withHeaders($learner)->postJson('/api/learn/auth/register', [
        'full_name' => 'Vee', 'email' => 'vee@example.com', 'password' => 'password123',
    ])->json('token');
    $this->withHeaders($learner + ['Authorization' => "Bearer {$token}"])
        ->getJson("/api/learn/lessons/{$lessonId}/playback")->assertStatus(409)
        ->assertJsonPath('code', 'media_processing');

    app()['auth']->forgetGuards();
    $this->flushHeaders();
    Sanctum::actingAs($this->owner);
    (new TranscodeMediaJob($assetId, $this->academy))->handle(r5Transcoder());
    $this->getJson("/api/courses/{$courseId}")->assertOk()
        ->assertJsonPath('sections.0.lessons.0.media_status', 'READY');

    // An upload that never arrived, or one that failed, still cannot be attached.
    $pending = $this->postJson('/api/courses/media/upload-url', [
        'filename' => 'p.mp4', 'content_type' => 'video/mp4', 'kind' => 'VIDEO', 'size_bytes' => 100,
    ])->json('mediaAssetId');
    $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'VIDEO_UPLOAD', 'title' => 'Pending', 'media_asset_id' => $pending,
    ])->assertStatus(422)->assertJsonValidationErrors('media_asset_id');

    $failed = r5ProcessingVideo($this->academy);
    (new TranscodeMediaJob($failed, $this->academy))->handle(new class implements HlsTranscoder
    {
        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            throw new RuntimeException('bad file');
        }
    });
    $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'VIDEO_UPLOAD', 'title' => 'Failed', 'media_asset_id' => $failed,
    ])->assertStatus(422)->assertJsonValidationErrors('media_asset_id');
});

it('refuses an upload on an expired link, and says so when the trainer confirms anyway', function () {
    Sanctum::actingAs($this->owner);
    Queue::fake();

    $res = $this->postJson('/api/courses/media/upload-url', [
        'filename' => 'late.mp4', 'content_type' => 'video/mp4', 'kind' => 'VIDEO', 'size_bytes' => 2048,
    ])->assertCreated();
    $assetId = $res->json('mediaAssetId');
    $path = str_replace(config('app.url'), '', (string) $res->json('upload.url'));

    $this->travel((int) config('lms.media.upload_ttl_minutes') + 1)->minutes();
    $this->call('PUT', $path, [], [], [], ['CONTENT_TYPE' => 'video/mp4'], str_repeat('x', 2048))->assertStatus(403);
    expect(Storage::disk('lms_media')->exists(r5Source($this->academy, $assetId)))->toBeFalse();

    $confirm = $this->postJson("/api/courses/media/{$assetId}/uploaded")->assertStatus(422)->assertJsonValidationErrors('upload');
    expect($confirm->json('errors.upload.0'))->toContain('upload it again');

    $this->getJson("/api/courses/media/{$assetId}")->assertOk()
        ->assertJsonPath('status', 'FAILED')->assertJsonPath('can_retry', false);
    Queue::assertNothingPushed();
});

// ── 5. the real ffmpeg, on a clip with no audio track ─────────────────────────
it('builds a playable ladder from a real video that has no audio track', function () {
    $work = sys_get_temp_dir().'/lms-r5-noaudio-'.uniqid();
    mkdir($work.'/out', 0775, true);

    try {
        (new Process([
            'ffmpeg', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
            '-t', '2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-an', "{$work}/silent.mp4",
        ]))->mustRun();

        $result = (new FfmpegHlsTranscoder)->transcode("{$work}/silent.mp4", "{$work}/out");

        $master = (string) file_get_contents("{$work}/out/{$result->manifestName}");
        expect($result->durationSeconds)->toBe(2)
            ->and($master)->toContain('v0.m3u8')
            ->and($master)->not->toContain('mp4a')          // no audio rendition was invented
            ->and(glob("{$work}/out/v0_*.ts"))->not->toBeEmpty();
    } finally {
        array_map('unlink', array_merge(glob("{$work}/out/*") ?: [], glob("{$work}/*.mp4") ?: []));
        @rmdir("{$work}/out");
        @rmdir($work);
    }
})->skip(fn () => ! r5HasFfmpeg(), 'ffmpeg / ffprobe are not installed on this machine');

it('takes what a phone records: ten-bit HDR, held upright, and a small upright clip', function () {
    $work = sys_get_temp_dir().'/lms-r5-phone-'.uniqid();
    mkdir($work.'/out', 0775, true);
    mkdir($work.'/small', 0775, true);

    try {
        // An iPhone's default: HEVC, ten bits, filmed 1920x1080 with a flag that says "turn me".
        (new Process([
            'ffmpeg', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30',
            '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:v', 'libx265', '-preset', 'ultrafast',
            '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-c:a', 'aac', "{$work}/flat.mov",
        ]))->mustRun();
        (new Process([
            'ffmpeg', '-nostdin', '-y', '-loglevel', 'error', '-display_rotation', '90', '-i', "{$work}/flat.mov",
            '-c', 'copy', "{$work}/phone.mov",
        ]))->mustRun();
        // What WhatsApp makes of one: small, upright, no flag.
        (new Process([
            'ffmpeg', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=478x850:rate=30',
            '-t', '1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', "{$work}/small.mov",
        ]))->mustRun();

        (new FfmpegHlsTranscoder)->transcode("{$work}/phone.mov", "{$work}/out");
        $master = (string) file_get_contents("{$work}/out/master.m3u8");
        expect($master)->toContain('RESOLUTION=360x640')->toContain('RESOLUTION=720x1280')->toContain('mp4a');
        $probe = new Process(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt', '-of', 'csv=p=0', "{$work}/out/v1_000.ts"]);
        $probe->mustRun();
        expect($probe->getOutput())->toContain('h264')->toContain('yuv420p')->not->toContain('10le');

        (new FfmpegHlsTranscoder)->transcode("{$work}/small.mov", "{$work}/small");
        expect((string) file_get_contents("{$work}/small/master.m3u8"))->toContain('RESOLUTION=360x640')->not->toContain('v1.m3u8');
    } finally {
        array_map('unlink', array_merge(glob("{$work}/out/*") ?: [], glob("{$work}/small/*") ?: [], glob("{$work}/*.mov") ?: []));
        array_map(fn (string $d) => @rmdir($d), ["{$work}/out", "{$work}/small", $work]);
    }
})->skip(fn () => ! r5HasFfmpeg(), 'ffmpeg / ffprobe are not installed on this machine');

it('gives a plain reason for a file that has no video in it, and for ffmpeg running out of time', function () {
    $work = sys_get_temp_dir().'/lms-r5-edge-'.uniqid();
    mkdir($work.'/out', 0775, true);

    try {
        (new Process([
            'ffmpeg', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440',
            '-t', '2', '-c:a', 'aac', "{$work}/sound-only.mp4",
        ]))->mustRun();
        expect(fn () => (new FfmpegHlsTranscoder)->transcode("{$work}/sound-only.mp4", "{$work}/out"))
            ->toThrow(RuntimeException::class, 'no video track');

        // ffmpeg is cut off at its own limit and says so — before the job or the worker would be.
        (new Process([
            'ffmpeg', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30',
            '-t', '60', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-an', "{$work}/long.mp4",
        ]))->mustRun();
        config(['lms.media.transcode_timeout_seconds' => 1]);
        expect(fn () => (new FfmpegHlsTranscoder)->transcode("{$work}/long.mp4", "{$work}/out"))
            ->toThrow(RuntimeException::class, 'did not finish within the 1 seconds');
    } finally {
        array_map('unlink', array_merge(glob("{$work}/out/*") ?: [], glob("{$work}/*.mp4") ?: []));
        @rmdir("{$work}/out");
        @rmdir($work);
    }
})->skip(fn () => ! r5HasFfmpeg(), 'ffmpeg / ffprobe are not installed on this machine');

function r5HasFfmpeg(): bool
{
    foreach (['ffmpeg', 'ffprobe'] as $bin) {
        $probe = new Process([$bin, '-version']);
        try {
            $probe->run();
        } catch (Throwable) {
            return false;
        }
        if (! $probe->isSuccessful()) {
            return false;
        }
    }

    return true;
}
