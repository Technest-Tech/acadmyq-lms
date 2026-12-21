<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Support\LmsMedia;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

/**
 * The free preview lesson, for a visitor who has not signed in (docs/lms/14 R4).
 *
 * A trainer flags a lesson as a preview so that a stranger can watch it before buying, and the
 * public course page shows a "preview" button for it. Text, YouTube and linked PDF/audio previews
 * already travel inside the public outline (BuildsCourseOutline). An UPLOADED video or audio does
 * not: its file is private, and the only route that mints a playback URL is the enrolled player,
 * behind the learner's sign-in. This is the visitor's door to that one file, and nothing else.
 *
 * It answers only when every one of these holds, and it is deliberately a separate route rather
 * than a looser PlayerController — the player's sign-in and enrolment checks are not touched:
 *
 *  - the course site is open (`resolve.academy` + `site.open`, on the whole `/learn` prefix);
 *  - the course named in the address is PUBLISHED and not deleted;
 *  - the lesson belongs to THAT course and is flagged as a preview right now;
 *  - its upload is READY (a refusal says whether it is still processing or has failed).
 *
 * It reads and never writes: no learner is involved, so no progress is recorded. The storage key
 * stays on the server; the visitor gets the same short-lived signed URL the player hands out.
 */
final class PreviewController extends Controller
{
    use InteractsWithLearner;

    /** GET /api/learn/courses/{slug}/lessons/{id}/preview — signed playback for a preview lesson. */
    public function playback(string $slug, string $lessonId): JsonResponse
    {
        $this->currentAcademyId();

        // One read ties the lesson to the published course in the address. RLS has already narrowed
        // both tables to this site's academy, so another client's lesson id is simply not there.
        $lesson = DB::table('lessons as l')
            ->join('courses as c', 'c.id', '=', 'l.course_id')
            ->where('c.slug', $slug)
            ->where('c.status', 'PUBLISHED')
            ->whereNull('c.deleted_at')
            ->where('l.id', $lessonId)
            ->first(['l.id', 'l.type', 'l.is_preview', 'l.media_asset_id']);
        if ($lesson === null) {
            $this->refuse(404, 'preview_not_found', 'Preview not found.');
        }

        // The lesson's title and its preview flag are already public in the course outline, so
        // saying "not a preview" tells a visitor nothing new — and lets the page explain itself
        // when the trainer withdrew the preview while it was open.
        if (! (bool) $lesson->is_preview) {
            $this->refuse(403, 'not_a_preview', 'This lesson is not a free preview.');
        }

        if (! in_array((string) $lesson->type, ['VIDEO_UPLOAD', 'AUDIO'], true) || $lesson->media_asset_id === null) {
            $this->refuse(404, 'preview_no_media', 'This lesson has no playable media.');
        }

        $asset = DB::table('media_assets')
            ->where('id', $lesson->media_asset_id)
            ->first(['id', 'kind', 'status', 'playback_path', 'storage_key', 'hls_manifest_key']);
        // A failed upload is not "still processing": it stays failed until the trainer retries it.
        if ($asset !== null && (string) $asset->status === 'FAILED') {
            $this->refuse(409, 'preview_failed', 'This preview is not available right now.');
        }
        if ($asset === null || (string) $asset->status !== 'READY') {
            $this->refuse(409, 'preview_not_ready', 'This preview is still processing.');
        }

        // Same contract as the player: HLS for a transcoded video, the source object otherwise.
        return response()->json([
            'kind' => (string) $asset->kind,
            'protocol' => $asset->hls_manifest_key !== null ? 'hls' : 'progressive',
            'url' => LmsMedia::playbackUrl($asset),
        ]);
    }

    /** A refusal the site can translate: `code` is the stable part, `message` is for logs and curl. */
    private function refuse(int $status, string $code, string $message): never
    {
        abort(response()->json(['code' => $code, 'message' => $message], $status));
    }
}
