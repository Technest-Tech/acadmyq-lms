<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Lms\HlsTranscoder;
use App\Support\Lms\TranscodeClock;
use App\Support\LmsMedia;
use App\Support\Tenancy;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Filesystem\Filesystem;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\MaxAttemptsExceededException;
use Illuminate\Queue\SerializesModels;
use Illuminate\Queue\TimeoutExceededException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Throwable;

/**
 * HLS transcode worker (docs/lms/04 — VOD, phase 3b). One confirmed VIDEO upload, dispatched by
 * MediaController once the source object has landed and status is PROCESSING:
 *
 *   take the asset → download source → {@see HlsTranscoder} (ffmpeg → HLS ladder) → upload manifest
 *   + segments under lms/{academy}/{asset}/hls/ → READY + hls_manifest_key (or FAILED + error).
 *
 * SAFE TO DELIVER TWICE (docs/lms/14 R5). A queue delivers at least once: a worker dies and the job
 * is handed out again, a deploy restarts the worker, a confirm is repeated. So:
 *
 *   • A run first TAKES the asset (`processing_token` / `processing_claimed_at`), and only if nobody
 *     holds it or the hold is older than a job may live. A second delivery that finds a live hold
 *     does nothing at all — one worker per video.
 *   • A run writes its result only while it still holds the asset. A run that lost its hold neither
 *     marks READY nor deletes the source.
 *   • `size_bytes` is SET, never added to, so a repeated run cannot count storage twice; and each
 *     run clears the ladder a dead run left behind before writing its own.
 *   • The source is deleted in one place only: after this run's READY is committed. A failed run
 *     keeps it, which is what lets the trainer retry without uploading again.
 *
 * THE FINAL SIZE IS SETTLED AGAINST THE CAP (docs/lms/14 R6). The upload was admitted by its source's
 * size; the ladder is whatever ffmpeg made of it, and can be several times bigger. A finished ladder
 * that takes the academy past its cap is still written READY — the video the trainer uploaded
 * works, and the one sound copy is never thrown away over a number — but the overage is counted
 * (`size_bytes` is the ladder's real bytes), recorded (`lms_media.over_cap`), shown to the trainer
 * and to the Super Admin, and no further upload is admitted until there is room again.
 *
 * The clocks are ordered by {@see TranscodeClock}: ffmpeg gives up first (→ FAILED
 * with a reason), then the job's own limit, then the queue's hand-out-again window. The job rides
 * its own connection + queue for that window ({@see LmsMedia::transcodeConnection()}).
 *
 * No transaction is held while ffmpeg runs: taking the asset and writing the result are two short
 * tenant-scoped transactions (SUPER_ADMIN role, like PurgeExpiredRecordingsJob, so the RLS-scoped
 * row is reachable from a job that has no request).
 */
final class TranscodeMediaJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    private const WORK_PREFIX = 'lms-transcode-';

    /**
     * One automatic retry, and only for a delivery whose worker died before it could report. A
     * transcode that fails on its own (bad file, ffmpeg error) marks the asset FAILED and returns
     * normally, so the expensive pass is never repeated behind the trainer's back.
     */
    public int $tries = 2;

    /** Seconds the worker lets this job run; above ffmpeg's limit, below the queue's retry_after. */
    public int $timeout = 9000;

    /** Running out of time is final (→ failed()), not something to queue again for hours. */
    public bool $failOnTimeout = true;

    /**
     * Identifies this DISPATCH across its deliveries, so failed() can recognise its own hold. Not
     * readonly and defaulted: a job queued by the previous release carries no such field, and must
     * still unserialize and run.
     */
    private string $dispatchId = '';

    public function __construct(
        private readonly string $assetId,
        private readonly string $academyId,
    ) {
        $this->timeout = LmsMedia::transcodeJobTimeout();
        $this->dispatchId = (string) Str::uuid();
        $this->onConnection(LmsMedia::transcodeConnection());
        $this->onQueue(LmsMedia::transcodeQueue());
    }

    public function handle(HlsTranscoder $transcoder): void
    {
        $run = $this->dispatchKey().':'.Str::uuid();

        $asset = $this->inTenant(fn (): ?object => $this->take($run));
        if ($asset === null) {
            return; // not PROCESSING any more, or another worker is on it
        }

        try {
            $this->work($transcoder, $run, $asset);
        } catch (Throwable $e) {
            // Thrown past the run's own failure handling: the database or the disk itself is in
            // trouble. Let go of the asset first — otherwise the queue's retry of this very job is
            // turned away by this run's own fresh hold, is deleted as done, and the video sits in
            // PROCESSING with nobody on it and nothing in failed_jobs.
            $this->letGo($run);

            throw $e;
        }
    }

    /** The run itself, holding the asset as $run: transcode, store the ladder, write READY. */
    private function work(HlsTranscoder $transcoder, string $run, object $asset): void
    {
        $disk = Storage::disk(LmsMedia::disk());
        $prefix = "lms/{$this->academyId}/{$this->assetId}/hls";
        $this->sweepDeadWorkDirs();
        $work = $this->makeWorkDir();

        try {
            // Whatever a run that died left under the ladder prefix is not part of this result.
            $disk->deleteDirectory($prefix);

            $source = $work.'/source';
            $this->download($disk, (string) $asset->storage_key, $source);

            $outDir = $work.'/out';
            @mkdir($outDir, 0775, true);
            $result = $transcoder->transcode($source, $outDir);

            $bytes = $this->upload($disk, $outDir, $prefix);
        } catch (Throwable $e) {
            $this->giveUp($disk, $prefix, $run, $e);

            return;
        } finally {
            $this->cleanup($work);
        }

        $finished = $this->inTenant(fn (): int => DB::table('media_assets')
            ->where('id', $this->assetId)
            ->where('status', 'PROCESSING')
            ->where('processing_token', $run)
            ->update([
                'status' => 'READY',
                'hls_manifest_key' => "{$prefix}/{$result->manifestName}",
                'playback_path' => "{$prefix}/{$result->manifestName}",
                'duration_seconds' => $result->durationSeconds,
                'size_bytes' => $bytes,          // renditions only — the source is dropped below
                'error' => null,
                'processing_token' => null,
                'processing_claimed_at' => null,
                'updated_at' => now(),
            ]));

        if ($finished !== 1) {
            // Another run took the asset over while this one worked. Its result stands, not ours —
            // and the source is its to delete.
            Log::warning('lms transcode: finished without holding the asset; result discarded', ['asset' => $this->assetId]);

            return;
        }

        // The source object was only needed to transcode; drop it so the cap counts renditions once.
        // The media disk does not throw: a refused delete comes back as false. Either way the source
        // that stays behind is found and removed by `lms:storage-sweep`.
        try {
            if ($disk->delete((string) $asset->storage_key) === false) {
                Log::warning('lms transcode: source cleanup failed', ['asset' => $this->assetId, 'academy' => $this->academyId]);
            }
        } catch (Throwable $e) {
            Log::warning('lms transcode: source cleanup failed', ['asset' => $this->assetId, 'error' => $e->getMessage()]);
        }

        $this->reportOverage($bytes, (int) ($asset->size_bytes ?? 0));
    }

    /**
     * The ladder is settled: if it weighs more than the source that was admitted and the academy is
     * now past its cap, put that on the record. Never throws — the video is READY and stays READY.
     */
    private function reportOverage(int $ladderBytes, int $sourceBytes): void
    {
        if ($ladderBytes <= $sourceBytes) {
            return; // this settlement took no extra room, whatever the academy's total is
        }

        try {
            $usage = $this->inTenant(function () use ($ladderBytes, $sourceBytes): array {
                $usage = LmsMedia::usage($this->academyId);
                if ($usage['over_bytes'] > 0) {
                    Audit::log('lms_media.over_cap', 'media_asset', $this->assetId, $this->academyId, self::SYSTEM_USER_ID, 'SUPER_ADMIN', after: [
                        'source_bytes' => $sourceBytes,
                        'ladder_bytes' => $ladderBytes,
                        'used_bytes' => $usage['used_bytes'],
                        'limit_bytes' => $usage['limit_bytes'],
                        'over_bytes' => $usage['over_bytes'],
                    ]);
                }

                return $usage;
            });

            if ($usage['over_bytes'] > 0) {
                Log::warning('lms transcode: the finished ladder put the academy over its storage cap', [
                    'asset' => $this->assetId, 'academy' => $this->academyId,
                    'source_bytes' => $sourceBytes, 'ladder_bytes' => $ladderBytes, 'over_bytes' => $usage['over_bytes'],
                ]);
            }
        } catch (Throwable $e) {
            Log::warning('lms transcode: could not settle the final size against the cap', ['asset' => $this->assetId, 'error' => $e->getMessage()]);
        }
    }

    /**
     * The queue gave up on this job: it ran out of time, or its worker died on every attempt. The
     * asset must not stay PROCESSING for ever — but only if nobody else is working on it: a duplicate
     * job that fails must not fail the video another worker is busy with.
     */
    public function failed(?Throwable $e): void
    {
        $reason = match (true) {
            $e instanceof TimeoutExceededException => 'Processing timed out before the video was finished.',
            $e instanceof MaxAttemptsExceededException => 'Processing was interrupted more than once before it finished.',
            default => mb_substr((string) $e?->getMessage(), 0, 500) ?: 'Processing failed.',
        };

        $marked = $this->inTenant(fn (): int => DB::table('media_assets')
            ->where('id', $this->assetId)
            ->where('status', 'PROCESSING')
            ->where(fn ($q) => $q
                ->whereNull('processing_token')
                ->orWhere('processing_token', 'like', $this->dispatchKey().':%')
                ->orWhere('processing_claimed_at', '<=', now()->subSeconds($this->timeout)))
            ->update($this->failedColumns($reason)));

        if ($marked === 1) {
            Log::error('lms transcode failed', ['asset' => $this->assetId, 'error' => $reason]);
        }
    }

    /**
     * Take the asset for this run, atomically: one UPDATE that matches only while the row is
     * PROCESSING and unheld (or held by a run older than a job may live). Two deliveries racing here
     * are settled by the row lock — the second one's WHERE no longer matches.
     */
    private function take(string $run): ?object
    {
        $now = now();
        $taken = DB::table('media_assets')
            ->where('id', $this->assetId)
            ->where('status', 'PROCESSING')
            ->where(fn ($q) => $q
                ->whereNull('processing_token')
                ->orWhere('processing_claimed_at', '<=', $now->copy()->subSeconds($this->timeout)))
            ->update(['processing_token' => $run, 'processing_claimed_at' => $now, 'updated_at' => $now]);

        if ($taken !== 1) {
            return null;
        }

        return DB::table('media_assets')->where('id', $this->assetId)->first(['id', 'storage_key', 'size_bytes']);
    }

    /** Give the asset back, still PROCESSING, for the next delivery to take. Never throws. */
    private function letGo(string $run): void
    {
        try {
            $this->inTenant(fn (): int => DB::table('media_assets')
                ->where('id', $this->assetId)
                ->where('status', 'PROCESSING')
                ->where('processing_token', $run)
                ->update(['processing_token' => null, 'processing_claimed_at' => null]));
        } catch (Throwable $e) {
            // Still held, then: the hold expires with the job's own time limit and is taken over.
            Log::warning('lms transcode: could not release the asset', ['asset' => $this->assetId, 'error' => $e->getMessage()]);
        }
    }

    /** A run that could not finish: FAILED with the reason, the source kept, the part-built ladder removed. */
    private function giveUp(Filesystem $disk, string $prefix, string $run, Throwable $e): void
    {
        $held = $this->inTenant(fn (): int => DB::table('media_assets')
            ->where('id', $this->assetId)
            ->where('status', 'PROCESSING')
            ->where('processing_token', $run)
            ->update($this->failedColumns(mb_substr($e->getMessage(), 0, 500))));

        if ($held !== 1) {
            return; // the asset is someone else's now (or already settled); leave it and its files alone
        }

        Log::error('lms transcode failed', ['asset' => $this->assetId, 'error' => $e->getMessage()]);

        try {
            $disk->deleteDirectory($prefix);
        } catch (Throwable $cleanup) {
            Log::warning('lms transcode: ladder cleanup failed', ['asset' => $this->assetId, 'error' => $cleanup->getMessage()]);
        }
    }

    private function dispatchKey(): string
    {
        return $this->dispatchId !== '' ? $this->dispatchId : ($this->dispatchId = (string) Str::uuid());
    }

    /** @return array<string, mixed> */
    private function failedColumns(string $reason): array
    {
        return [
            'status' => 'FAILED',
            'error' => $reason,
            'processing_token' => null,
            'processing_claimed_at' => null,
            'updated_at' => now(),
        ];
    }

    /**
     * @template T
     *
     * @param  callable():T  $fn
     * @return T
     */
    private function inTenant(callable $fn): mixed
    {
        return Tenancy::withContext(new AuthContext(self::SYSTEM_USER_ID, $this->academyId, 'SUPER_ADMIN', []), $fn);
    }

    /** Stream the source object from the media disk to a local temp file (memory-safe for big files). */
    private function download(Filesystem $disk, string $key, string $dest): void
    {
        $in = $disk->readStream($key);
        if ($in === null) {
            throw new \RuntimeException('Source object is unreadable.');
        }
        $out = fopen($dest, 'wb');
        try {
            stream_copy_to_stream($in, $out);
        } finally {
            fclose($out);
            fclose($in);
        }
    }

    /** Upload every file the transcoder wrote under $localDir to $prefix; return the total bytes stored. */
    private function upload(Filesystem $disk, string $localDir, string $prefix): int
    {
        $bytes = 0;
        foreach (scandir($localDir) ?: [] as $name) {
            $path = $localDir.'/'.$name;
            if ($name === '.' || $name === '..' || ! is_file($path)) {
                continue;
            }
            $stream = fopen($path, 'rb');
            try {
                // The media disk is configured not to throw: a refused write comes back as false, and
                // a ladder with a missing segment must never be reported READY.
                if ($disk->put("{$prefix}/{$name}", $stream) === false) {
                    throw new \RuntimeException("Could not store {$name} in media storage.");
                }
            } finally {
                fclose($stream);
            }
            $bytes += (int) filesize($path);
        }

        return $bytes;
    }

    private function workRoot(): string
    {
        $configured = trim((string) config('lms.media.transcode_tmp', ''));

        return rtrim($configured !== '' ? $configured : sys_get_temp_dir(), '/');
    }

    private function makeWorkDir(): string
    {
        $dir = $this->workRoot().'/'.self::WORK_PREFIX.$this->assetId.'-'.uniqid();
        @mkdir($dir, 0775, true);

        return $dir;
    }

    /**
     * A worker that is killed never reaches its `finally`, so its scratch folder — a whole source
     * video plus a ladder — stays on disk. Any such folder older than the hand-out window belongs to
     * a run that cannot still be alive; remove it before this run needs the space.
     */
    private function sweepDeadWorkDirs(): void
    {
        $deadBefore = time() - LmsMedia::transcodeWindow();
        foreach (glob($this->workRoot().'/'.self::WORK_PREFIX.'*', GLOB_ONLYDIR) ?: [] as $dir) {
            $mtime = @filemtime($dir);
            if ($mtime !== false && $mtime < $deadBefore) {
                $this->cleanup($dir);
            }
        }
    }

    private function cleanup(string $dir): void
    {
        if (! is_dir($dir)) {
            return;
        }
        foreach (scandir($dir) ?: [] as $name) {
            if ($name === '.' || $name === '..') {
                continue;
            }
            $path = $dir.'/'.$name;
            is_dir($path) ? $this->cleanup($path) : @unlink($path);
        }
        @rmdir($dir);
    }
}
