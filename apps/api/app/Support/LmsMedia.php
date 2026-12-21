<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\URL;

/**
 * LMS uploaded-media plumbing (docs/lms/04). One place decides HOW media moves, so the dashboard
 * (upload) and the learner site (playback) agree:
 *
 *  - S3-backed disk  → a presigned PUT (upload) / GET (playback) straight to object storage.
 *  - `local` disk    → a Laravel *signed* URL to a proxied PUT / stream route (dev / CI / the test
 *                      fake, where there is no presign). Same client contract either way.
 *
 * Phase-3 v0 ships the source object as the playback object (progressive MP4/​audio behind the
 * enrollment check). The `media_assets` shape already carries `hls_manifest_key`, so a later HLS
 * transcode worker upgrades playback with no data change.
 *
 * Every media_assets read runs under the caller's tenant context (RLS scopes it to the academy).
 */
final class LmsMedia
{
    /** The configured media disk (s3-backed in prod, `local` in a storage-less dev box). */
    public static function disk(): string
    {
        return (string) config('lms.media.disk', 'local');
    }

    /** True when the disk can presign — i.e. the client uploads/plays straight from object storage. */
    public static function presignEnabled(): bool
    {
        return config('filesystems.disks.'.self::disk().'.driver') === 's3';
    }

    /**
     * The queue connection video transcodes ride (`transcode`; `sync` when the app's queue is sync).
     *
     * A connection that would hand a job out again BEFORE the job's own time limit is refused here,
     * whatever was configured: that is exactly the setting that puts a second worker on a transcode
     * the first is still running. `transcode` is the one whose window is built above that limit.
     */
    public static function transcodeConnection(): string
    {
        $name = (string) config('lms.media.transcode_connection', 'transcode');
        $retryAfter = config("queue.connections.{$name}.retry_after");

        return $retryAfter !== null && (int) $retryAfter <= self::transcodeJobTimeout() ? 'transcode' : $name;
    }

    /** The queue name on that connection — the one the transcode worker listens to. */
    public static function transcodeQueue(): string
    {
        return (string) config('lms.media.transcode_queue', 'transcode');
    }

    /** Seconds one transcode job may run before its worker kills it (above ffmpeg's own limit). */
    public static function transcodeJobTimeout(): int
    {
        return (int) config('lms.media.transcode_job_timeout_seconds', 9000);
    }

    /**
     * Seconds after which the transcode queue hands a reserved job out again — longer than any live
     * job can run. An asset untouched for this long while PROCESSING has no worker on it.
     */
    public static function transcodeWindow(): int
    {
        return max(
            (int) config('queue.connections.transcode.retry_after', 0),
            self::transcodeJobTimeout() + 1,
        );
    }

    /** Bytes an academy is allowed to store, or null when the plan sets no `maxStorageGb` cap. */
    public static function capBytes(string $academyId): ?int
    {
        $gb = Entitlement::limitFor($academyId, 'maxStorageGb');

        return $gb === null ? null : $gb * 1073741824;
    }

    /** Bytes the academy currently holds across all media_assets (RLS-scoped), optionally excluding one. */
    public static function usedBytes(?string $excludeAssetId = null): int
    {
        return (int) DB::table('media_assets')
            ->when($excludeAssetId !== null, fn ($q) => $q->where('id', '!=', $excludeAssetId))
            ->sum('size_bytes');
    }

    /**
     * Abort 402 (upgrade_required shape) when adding $addBytes would exceed the plan's storage cap.
     * A null cap means uncapped. `$excludeAssetId` lets the post-upload reconcile re-check against the
     * asset's ACTUAL size instead of double-counting its reserved (declared) size.
     */
    public static function assertWithinCap(string $academyId, int $addBytes, ?string $excludeAssetId = null): void
    {
        $cap = self::capBytes($academyId);
        if ($cap === null) {
            return;
        }
        $used = self::usedBytes($excludeAssetId);
        if ($used + $addBytes > $cap) {
            abort(response()->json([
                'code' => 'storage_limit_reached',
                'message' => "This plan's media storage is full — upgrade the plan to upload more.",
                'used_bytes' => $used,
                'limit_bytes' => $cap,
            ], 402));
        }
    }

    /** Object key for a fresh asset's source upload. Academy-scoped so RLS + the key agree. */
    public static function sourceKey(string $academyId, string $assetId, ?string $ext): string
    {
        return "lms/{$academyId}/{$assetId}/source".($ext !== null && $ext !== '' ? ".{$ext}" : '');
    }

    /**
     * Where the client should PUT the file, and how. S3 → a presigned PUT (+ required headers);
     * local → a signed proxy route (no headers). The client sends the raw file body either way.
     *
     * @return array{url: string, method: string, headers: array<string,string>}
     */
    public static function uploadTarget(string $key, string $contentType): array
    {
        $ttl = Carbon::now()->addMinutes((int) config('lms.media.upload_ttl_minutes', 60));

        if (self::presignEnabled()) {
            $signed = Storage::disk(self::disk())->temporaryUploadUrl($key, $ttl);

            return [
                'url' => $signed['url'],
                'method' => 'PUT',
                'headers' => self::browserSafeHeaders($signed['headers'] ?? []),
            ];
        }

        return [
            'url' => URL::temporarySignedRoute('lms.media.raw', $ttl, ['k' => $key]),
            'method' => 'PUT',
            'headers' => [],
        ];
    }

    /**
     * A short-lived URL an enrolled learner's player loads. Caller has already gated it. A transcoded
     * asset (phase 3b) plays via its HLS manifest; anything else (uploaded audio, or a progressive-MP4
     * v0 video) plays its source object directly. `??` tolerates callers that didn't select
     * hls_manifest_key.
     */
    public static function playbackUrl(object $asset): string
    {
        $hls = (string) ($asset->hls_manifest_key ?? '');
        if ($hls !== '') {
            return self::manifestUrl($hls);
        }

        return self::objectUrl((string) ($asset->playback_path ?? '') ?: (string) $asset->storage_key);
    }

    /**
     * Drop the headers a browser refuses to let script set. S3 presigning hands back `Host` (and can
     * hand back `Content-Length`); XHR/fetch throw "Refused to set unsafe header" on those and the
     * upload dies before it starts. Removing them is safe — the signature covers `host` via
     * SignedHeaders and the browser sends exactly the value the signature was computed over.
     *
     * @param  array<string,string>  $headers
     * @return array<string,string>
     */
    private static function browserSafeHeaders(array $headers): array
    {
        $forbidden = ['host', 'content-length', 'connection', 'origin', 'referer', 'user-agent'];

        return array_filter(
            $headers,
            static fn (string $name): bool => ! in_array(strtolower($name), $forbidden, true),
            ARRAY_FILTER_USE_KEY,
        );
    }

    /**
     * Resolve a stored `courses.cover_image_path` into something an <img> can load. The column holds
     * one of two things, and both must keep working:
     *
     *   - an `lms/…` storage key (an uploaded cover) → a short-lived signed/presigned URL;
     *   - a plain http(s) URL (pasted, or seeded) → returned untouched.
     *
     * The cover is rendered on the PUBLIC course site, so this is deliberately not enrollment-gated —
     * a catalog thumbnail is public by definition. Pages are server-rendered per request, so each
     * render mints a fresh URL well inside the playback TTL.
     */
    public static function coverUrl(?string $path): ?string
    {
        $path = $path !== null ? trim($path) : '';
        if ($path === '') {
            return null;
        }

        return str_starts_with($path, 'lms/') ? self::objectUrl($path) : $path;
    }

    /**
     * A signed URL to the HLS manifest route. BOTH disk drivers go through our API here: an .m3u8's
     * segment URIs must be rewritten to signed URLs server-side (a signed URL's own query string can't
     * be resolved relatively by hls.js), so the manifest — small — is served by PHP either way.
     */
    public static function manifestUrl(string $key): string
    {
        return URL::temporarySignedRoute('lms.media.hls', self::playbackTtl(), ['k' => $key]);
    }

    /**
     * A signed URL that serves one media object's raw bytes — a presigned GET straight from object
     * storage (S3), or a signed proxy route (local disk). Backs progressive audio/video AND each HLS
     * segment, so big segment traffic never streams through PHP on S3.
     */
    public static function objectUrl(string $key): string
    {
        if (self::presignEnabled()) {
            return Storage::disk(self::disk())->temporaryUrl($key, self::playbackTtl());
        }

        return URL::temporarySignedRoute('lms.media.stream', self::playbackTtl(), ['k' => $key]);
    }

    private static function playbackTtl(): Carbon
    {
        return Carbon::now()->addMinutes((int) config('lms.media.playback_ttl_minutes', 240));
    }
}
