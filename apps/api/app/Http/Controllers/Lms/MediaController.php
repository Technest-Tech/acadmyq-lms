<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Jobs\TranscodeMediaJob;
use App\Support\Audit;
use App\Support\LmsMedia;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Uploaded lesson media — the VOD authoring side (docs/lms/04, LMS module, entitled:lms + course.manage).
 *
 *   1. POST /courses/media/upload-url  → reserve a media_asset (PENDING), enforce the storage cap,
 *      hand back where to PUT the file (presigned S3, or a signed proxy route on a local disk).
 *   2. client PUTs the file straight to that url (never through PHP on S3).
 *   3. POST /courses/media/{id}/uploaded → confirm the object landed, reconcile its real size against
 *      the cap, and flip it to READY. Phase-3 v0 serves the source object directly (no transcode);
 *      the HLS worker (phase 3b) will insert a PROCESSING step here without touching this contract.
 *   4. GET /courses/media/{id} → poll status for the upload/transcode progress UI. The asset's
 *      state lives here, not in the browser: a trainer who closed the page reads it again on return.
 *   5. POST /courses/media/{id}/retry → transcode a FAILED (or abandoned) video again from the
 *      source that is still stored — no second upload.
 *
 * RLS scopes every media_assets row to the academy, so a cross-tenant id simply 404s.
 */
final class MediaController extends Controller
{
    use InteractsWithLms;

    /**
     * kind → the MIME prefixes the browser must declare (loose; the cap + gate are the teeth).
     *
     * DOCUMENT is the digital-products kind (docs/lms/11) and is the one that needs a LIST: "a book"
     * is a PDF, an EPUB, a Word file or a zip of all three, and those share no single prefix the way
     * video/audio/image do.
     *
     * @var array<string, list<string>>
     */
    private const KIND_MIME = [
        'VIDEO' => ['video/'],
        'AUDIO' => ['audio/'],
        'IMAGE' => ['image/'],
        'DOCUMENT' => [
            'application/pdf', 'application/epub', 'application/x-mobipocket',
            'application/msword', 'application/vnd.', 'application/zip',
            'application/x-zip', 'application/octet-stream', 'text/',
        ],
    ];

    /** POST /api/courses/media/upload-url — reserve an asset + return the upload target. */
    public function createUpload(Request $request): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();

        $data = $request->validate([
            'filename' => ['required', 'string', 'max:255'],
            'content_type' => ['required', 'string', 'max:255'],
            'kind' => ['required', Rule::in(array_keys(self::KIND_MIME))],
            'size_bytes' => ['required', 'integer', 'min:1', 'max:'.(int) config('lms.media.max_upload_bytes')],
        ]);

        $accepted = self::KIND_MIME[$data['kind']];
        $contentType = strtolower($data['content_type']);
        $matches = array_filter($accepted, fn (string $p): bool => str_starts_with($contentType, $p));
        if ($matches === []) {
            throw ValidationException::withMessages([
                'content_type' => ["A {$data['kind']} upload needs a ".implode(' / ', $accepted).' file.'],
            ]);
        }

        // Reserve space up front (fail before handing out an upload url).
        LmsMedia::assertWithinCap($academyId, (int) $data['size_bytes']);

        $assetId = (string) Str::uuid();
        $key = LmsMedia::sourceKey($academyId, $assetId, $this->extensionOf($data['filename']));

        DB::table('media_assets')->insert([
            'id' => $assetId,
            'academy_id' => $academyId,
            'kind' => $data['kind'],
            'original_filename' => $data['filename'],
            'storage_key' => $key,
            'size_bytes' => (int) $data['size_bytes'],
            'status' => 'PENDING',
            'created_by' => $this->ctx()->userId,
        ]);

        $target = LmsMedia::uploadTarget($key, $data['content_type']);

        Audit::log('lms_media.reserve', 'media_asset', $assetId, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['kind' => $data['kind'], 'filename' => $data['filename'], 'size_bytes' => (int) $data['size_bytes']]);

        return response()->json(['mediaAssetId' => $assetId, 'upload' => $target], 201);
    }

    /** POST /api/courses/media/{id}/uploaded — confirm the object landed and mark it READY. */
    public function markUploaded(string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $asset = $this->findAsset($id);

        // A repeated confirm — a browser that never got the first answer — reports where the asset
        // stands and changes nothing. No second job is queued, and a READY video whose source was
        // dropped after transcoding is not mistaken for an upload that never arrived.
        if (in_array((string) $asset->status, ['PROCESSING', 'READY'], true)) {
            return response()->json([
                'status' => (string) $asset->status,
                'size_bytes' => (int) $asset->size_bytes,
            ]);
        }

        $disk = Storage::disk(LmsMedia::disk());
        if (! $disk->exists((string) $asset->storage_key)) {
            DB::table('media_assets')->where('id', $id)->update([
                'status' => 'FAILED',
                'error' => 'Upload not found in storage.',
                // Nothing is stored, so nothing is counted: the size it declared was a reservation.
                'size_bytes' => 0,
                'updated_at' => now(),
            ]);
            throw ValidationException::withMessages(['upload' => [
                'We could not find the uploaded file. The upload did not finish or its link expired — please upload it again.',
            ]]);
        }

        $size = (int) $disk->size((string) $asset->storage_key);
        // Re-check the cap against the ACTUAL size (excluding this asset's reserved size). This is
        // also what answers a confirm that arrives after the upload link died: a lapsed reservation
        // holds no room any more (LmsMedia::usedBytes), so the file is admitted only if it still
        // fits. Refused, it stays a lapsed reservation — uncounted, and removed with its file by
        // `lms:storage-sweep` once its grace has passed.
        LmsMedia::assertWithinCap($academyId, $size, excludeAssetId: $id);

        return response()->json($this->settle($asset, $academyId, $size));
    }

    /**
     * POST /api/courses/media/{id}/retry — transcode a video again from its stored source.
     *
     * For a FAILED video, or one that has sat in PROCESSING longer than any job can live (its job
     * was lost). Nothing is uploaded again. Both refusals are decided before anything is written.
     */
    public function retry(string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $asset = $this->findAsset($id);

        if (! $this->awaitsRetry($asset)) {
            throw ValidationException::withMessages(['media' => ['This file is not waiting for a retry.']]);
        }

        $disk = Storage::disk(LmsMedia::disk());
        if (! $disk->exists((string) $asset->storage_key)) {
            throw ValidationException::withMessages(['upload' => [
                'The original file is no longer stored — please upload it again.',
            ]]);
        }

        Audit::log('lms_media.retry', 'media_asset', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: ['status' => (string) $asset->status, 'error' => $asset->error]);

        // The source's bytes are already stored and counted; a retry adds none, so no cap check.
        return response()->json($this->settle($asset, $academyId, (int) $disk->size((string) $asset->storage_key)));
    }

    /** GET /api/courses/media/{id} — poll one asset's status (upload/transcode progress). */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('course.read');
        $this->currentAcademyId();

        return response()->json($this->presentAsset($this->findAsset($id)));
    }

    // ── internals ────────────────────────────────────────────────────────────

    /**
     * The source object is in storage: decide what happens to it. A VIDEO transcodes to HLS on the
     * queue when that is enabled (phase 3b); everything else (uploaded audio, or transcode off = the
     * v0 / storage-less dev box) serves the source object directly.
     *
     * Queuing is the LAST thing done here: on a `sync` queue the job runs inline and re-scopes the
     * connection to its own context, so nothing of this request may follow it.
     *
     * @return array{status: string, size_bytes: int}
     */
    private function settle(object $asset, string $academyId, int $size): array
    {
        $id = (string) $asset->id;

        if ((string) $asset->kind === 'VIDEO' && config('lms.media.transcode')) {
            $this->written(DB::table('media_assets')->where('id', $id)->update([
                'status' => 'PROCESSING',
                'size_bytes' => $size,
                'error' => null,
                // Nobody holds it yet: the job takes it when a worker picks it up.
                'processing_token' => null,
                'processing_claimed_at' => null,
                'updated_at' => now(),
            ]));

            Audit::log('lms_media.processing', 'media_asset', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['size_bytes' => $size]);

            TranscodeMediaJob::dispatch($id, $academyId);

            return ['status' => 'PROCESSING', 'size_bytes' => $size];
        }

        $this->written(DB::table('media_assets')->where('id', $id)->update([
            'status' => 'READY',            // no transcode — the source object is the playback object
            'size_bytes' => $size,
            'playback_path' => $asset->storage_key,
            'error' => null,
            'updated_at' => now(),
        ]));

        Audit::log('lms_media.ready', 'media_asset', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['size_bytes' => $size]);

        return ['status' => 'READY', 'size_bytes' => $size];
    }

    /**
     * The row was read a moment ago and is written by id. If it is gone in between — the cleanup
     * removed a reservation that lapsed long ago — the answer is "not found", never a READY that
     * describes a row and a file which no longer exist.
     */
    private function written(int $rows): void
    {
        if ($rows !== 1) {
            abort(404, 'Media not found.');
        }
    }

    /**
     * Is this a video whose processing can be started again? FAILED, or PROCESSING with nothing
     * having touched the row for longer than the queue's whole hand-out window — no live job can be
     * that quiet, so its job is gone. A video being processed normally is never offered a retry,
     * and neither is one whose job is still waiting its turn behind other long videos.
     */
    private function awaitsRetry(object $asset): bool
    {
        if ((string) $asset->kind !== 'VIDEO' || $asset->storage_key === null || $asset->hls_manifest_key !== null) {
            return false;
        }
        if ((string) $asset->status === 'FAILED') {
            return true;
        }

        return (string) $asset->status === 'PROCESSING'
            && DB::table('media_assets')
                ->where('id', $asset->id)
                ->where('updated_at', '<=', now()->subSeconds(LmsMedia::transcodeWindow()))
                ->exists()
            && ! $this->stillQueued((string) $asset->id);
    }

    /**
     * Is a transcode job for this asset still in the queue's table? One worker takes one video at a
     * time, so several long uploads wait in line for hours with their rows untouched: quiet, but
     * not lost. Only the database queue can be asked; on any other driver this answers no and the
     * quiet-row rule alone decides, as before.
     */
    private function stillQueued(string $assetId): bool
    {
        $connection = (array) config('queue.connections.'.LmsMedia::transcodeConnection(), []);
        if (($connection['driver'] ?? null) !== 'database') {
            return false;
        }

        return DB::connection($connection['connection'] ?? null)
            ->table((string) ($connection['table'] ?? 'jobs'))
            ->where('queue', LmsMedia::transcodeQueue())
            ->where('payload', 'like', '%'.$assetId.'%')
            ->exists();
    }

    /** RLS-scoped asset lookup, or 404 (a cross-tenant id never leaks). */
    private function findAsset(string $id): object
    {
        $asset = DB::table('media_assets')->where('id', $id)->first();
        if ($asset === null) {
            abort(404, 'Media not found.');
        }

        return $asset;
    }

    /** @return array<string,mixed> */
    private function presentAsset(object $a): array
    {
        return [
            'id' => (string) $a->id,
            'kind' => (string) $a->kind,
            'status' => (string) $a->status,
            'size_bytes' => $a->size_bytes !== null ? (int) $a->size_bytes : null,
            'duration_seconds' => $a->duration_seconds !== null ? (int) $a->duration_seconds : null,
            'original_filename' => $a->original_filename,
            'error' => $a->error,
            // True when processing can be started again without uploading: see retry().
            'can_retry' => $this->awaitsRetry($a) && Storage::disk(LmsMedia::disk())->exists((string) $a->storage_key),
        ];
    }

    /** Lower-cased, alnum-only file extension (≤10 chars), or null. */
    private function extensionOf(string $filename): ?string
    {
        $ext = strtolower((string) pathinfo($filename, PATHINFO_EXTENSION));
        $ext = preg_replace('/[^a-z0-9]/', '', $ext) ?? '';

        return $ext === '' ? null : substr($ext, 0, 10);
    }
}
