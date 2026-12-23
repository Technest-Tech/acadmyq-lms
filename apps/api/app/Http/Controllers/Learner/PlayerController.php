<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\BuildsCourseOutline;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Services\Lms\CourseCompletion;
use App\Services\Lms\Quizzes\QuizAttempts;
use App\Support\Lms\CertificateSettings;
use App\Support\Lms\Refusal;
use App\Support\Lms\WatchSettings;
use App\Support\LmsMedia;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * The enrolled-learner course player (docs/lms/04). Requires an ACTIVE enrollment (via a redeemed
 * code) for the course — that is the gate the whole LMS turns on. Serves every lesson's content and
 * the learner's progress, and records the resume point + completion as they watch. Reuses the
 * section→lesson outline (BuildsCourseOutline, content included here).
 */
final class PlayerController extends Controller
{
    use BuildsCourseOutline, InteractsWithLearner;

    /** GET /api/learn/courses/{slug}/content — the full player payload for an enrolled learner. */
    public function content(string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();

        // Enrolled learners keep access to a PUBLISHED or later-ARCHIVED course (never a draft).
        $course = DB::table('courses')
            ->where('slug', $slug)
            ->whereIn('status', ['PUBLISHED', 'ARCHIVED'])
            ->whereNull('deleted_at')
            ->first(['id', 'title', 'slug', 'subtitle', 'description', 'cover_image_path', 'status']);
        if ($course === null) {
            Refusal::because('course_not_found', 'Course not found.', 404);
        }

        $this->assertEnrolled((string) $course->id);
        QuizAttempts::closeOverdue($academyId, (string) $this->learner()->getKey());

        $progress = DB::table('lesson_progress')
            ->where('learner_id', $this->learner()->getKey())
            ->where('course_id', $course->id)
            ->get(['lesson_id', 'status', 'position_seconds', 'completed_at'])
            ->keyBy('lesson_id')
            ->map(fn (object $p): array => [
                'status' => (string) $p->status,
                'position_seconds' => (int) $p->position_seconds,
                'completed_at' => $this->iso($p->completed_at),
            ]);

        return response()->json([
            'course' => [
                'id' => (string) $course->id,
                'title' => (string) $course->title,
                'slug' => (string) $course->slug,
                'subtitle' => $course->subtitle,
                'description' => $course->description,
                'cover_image_path' => LmsMedia::coverUrl($course->cover_image_path),
                // Archived since: it still plays here, and has no sales page to go back to.
                'on_site' => (string) $course->status === 'PUBLISHED',
            ],
            'sections' => $this->outline((string) $course->id, includeContent: true),
            'progress' => $progress,
            'name_on_video' => $this->nameOnVideo($academyId),
            'certificate' => $this->certificateState($academyId, (string) $course->id),
        ]);
    }

    /**
     * What this course gives when it is finished: the certificate already earned, or what it takes. A
     * course that gives none says so, and the player promises nothing.
     *
     * @return array{serial: ?string, offered: bool, min_quiz_average: ?int, quiz_average: ?int}
     */
    private function certificateState(string $academyId, string $courseId): array
    {
        $learnerId = (string) $this->learner()->getKey();
        $terms = CourseCompletion::terms($academyId, $learnerId, $courseId);
        $certificate = CourseCompletion::certificate($academyId, $learnerId, $courseId);

        return [
            'serial' => $certificate !== null ? (string) $certificate->serial : null,
            'offered' => $terms['offered'],
            'min_quiz_average' => $terms['needed'],
            'quiz_average' => $terms['average'],
        ];
    }

    /**
     * Who is watching, for the player to draw over the video: null unless the trainer turned it on.
     *
     * @return array{name: string, contact: string}|null
     */
    private function nameOnVideo(string $academyId): ?array
    {
        if (! WatchSettings::of($academyId)['name_on_video']) {
            return null;
        }
        $learner = $this->learner();
        $phone = trim((string) $learner->phone);

        return ['name' => (string) $learner->full_name, 'contact' => $phone !== '' ? $phone : (string) $learner->email];
    }

    /**
     * GET /api/learn/lessons/{id}/playback — a short-lived signed URL for an uploaded lesson's media
     * (VIDEO_UPLOAD / uploaded AUDIO, docs/lms/04). Gated by the same enrollment check as the player
     * (a free-preview lesson is playable un-enrolled). The raw storage key never leaves the server.
     */
    public function playback(string $lessonId): JsonResponse
    {
        $this->currentAcademyId();

        $lesson = DB::table('lessons')->where('id', $lessonId)
            ->first(['id', 'course_id', 'type', 'is_preview', 'media_asset_id']);
        if ($lesson === null) {
            Refusal::because('lesson_not_found', 'Lesson not found.', 404);
        }
        // A free preview is open to any signed-in learner only while its course is on the site. On a
        // draft, archived or deleted course it is a lesson like any other: enrolment decides.
        $openPreview = (bool) $lesson->is_preview && DB::table('courses')
            ->where('id', $lesson->course_id)
            ->where('status', 'PUBLISHED')
            ->whereNull('deleted_at')
            ->exists();
        if (! $openPreview) {
            $this->assertEnrolled((string) $lesson->course_id);
        }
        if (! in_array((string) $lesson->type, ['VIDEO_UPLOAD', 'AUDIO'], true) || $lesson->media_asset_id === null) {
            Refusal::because('lesson_not_found', 'This lesson has no playable media.', 404);
        }

        $asset = DB::table('media_assets')
            ->where('id', $lesson->media_asset_id)
            ->first(['id', 'kind', 'status', 'playback_path', 'storage_key', 'hls_manifest_key']);
        // Not playable yet, and the two reasons are told apart: "still processing" is only true
        // while it is — a video that failed stays failed until the trainer retries it, and a
        // learner told to "check back shortly" would wait for ever. Only the stable code and a
        // plain sentence go out: never the failure reason, never a storage key.
        if ($asset === null || (string) $asset->status !== 'READY') {
            $failed = $asset !== null && (string) $asset->status === 'FAILED';
            abort(response()->json($failed
                ? ['code' => 'media_failed', 'message' => 'This video is not available right now.']
                : ['code' => 'media_processing', 'message' => 'This lesson is still processing.'], 409));
        }

        // A transcoded video plays via hls.js (protocol=hls); audio and a progressive-MP4 v0 video
        // are a plain <audio>/<video> source (protocol=progressive). The client picks the player.
        return response()->json([
            'kind' => (string) $asset->kind,
            'protocol' => $asset->hls_manifest_key !== null ? 'hls' : 'progressive',
            'url' => LmsMedia::playbackUrl($asset),
        ]);
    }

    /** POST /api/learn/lessons/{id}/progress — save the resume point / completion for one lesson. */
    public function progress(Request $request, string $lessonId): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $learner = $this->learner();

        $lesson = DB::table('lessons')->where('id', $lessonId)->first(['id', 'course_id', 'type', 'quiz_id']);
        if ($lesson === null) {
            Refusal::because('lesson_not_found', 'Lesson not found.', 404);
        }
        $this->assertEnrolled((string) $lesson->course_id);

        $data = $request->validate([
            'position_seconds' => ['sometimes', 'integer', 'min:0', 'max:360000'],
            'completed' => ['sometimes', 'boolean'],
        ]);

        $existing = DB::table('lesson_progress')
            ->where('learner_id', $learner->getKey())
            ->where('lesson_id', $lessonId)
            ->first(['status', 'position_seconds']);

        $done = $existing?->status === 'COMPLETED';
        // Passing it is what finishes a quiz lesson. What was finished stays finished, and a page cannot
        // say either thing for the learner.
        if ((string) $lesson->type === 'QUIZ' && array_key_exists('completed', $data)) {
            if ($data['completed'] && ! $done && ($lesson->quiz_id === null
                || ! QuizAttempts::hasPassed($academyId, (string) $learner->getKey(), (string) $lesson->quiz_id))) {
                Refusal::because('quiz_not_passed', 'Pass this quiz to finish the lesson.');
            }
            $data['completed'] = $data['completed'] || $done;
        }

        $completed = (bool) ($data['completed'] ?? $done);
        $position = $data['position_seconds'] ?? (int) ($existing->position_seconds ?? 0);

        DB::table('lesson_progress')->updateOrInsert(
            ['learner_id' => $learner->getKey(), 'lesson_id' => $lessonId],
            [
                'academy_id' => $academyId,
                'course_id' => $lesson->course_id,
                'status' => $completed ? 'COMPLETED' : 'IN_PROGRESS',
                'position_seconds' => $position,
                'completed_at' => $completed ? now() : null,
                'updated_at' => now(),
            ],
        );

        // Completing the final lesson (of any type) may finish the course → issue the certificate.
        $certificate = $completed
            ? CourseCompletion::issueCertificate($academyId, (string) $learner->getKey(), (string) $lesson->course_id)
            : null;

        return response()->json([
            'ok' => true,
            'certificate' => $certificate !== null ? ['serial' => (string) $certificate->serial] : null,
        ]);
    }

    /**
     * GET /api/learn/courses/{slug}/certificate: the learner's certificate for a course they study,
     * ready to draw. One they earned while the course gave none, or while it asked for a higher
     * average, is issued here, when they come for it.
     */
    public function certificate(string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $learner = $this->learner();
        $learnerId = (string) $learner->getKey();

        $course = DB::table('courses')->where('slug', $slug)->whereNull('deleted_at')
            ->first(['id', 'title']);
        if ($course === null) {
            Refusal::because('course_not_found', 'Course not found.', 404);
        }
        $courseId = (string) $course->id;
        $this->assertEnrolled($courseId);
        QuizAttempts::closeOverdue($academyId, $learnerId);

        $certificate = CourseCompletion::certificate($academyId, $learnerId, $courseId)
            ?? CourseCompletion::issueCertificate($academyId, $learnerId, $courseId);
        if ($certificate === null) {
            $this->refuseCertificate($academyId, $learnerId, $courseId);
        }

        $print = CertificateSettings::print($academyId, CertificateSettings::forCourse($academyId, $courseId), (string) $course->title);

        return response()->json([
            'serial' => (string) $certificate->serial,
            'issued_at' => $this->iso($certificate->issued_at),
            'course_title' => (string) $course->title,
            'learner_name' => (string) $learner->full_name,
        ] + CertificateSettings::drawn($print));
    }

    private function refuseCertificate(string $academyId, string $learnerId, string $courseId): never
    {
        $terms = CourseCompletion::terms($academyId, $learnerId, $courseId);
        if (! $terms['offered']) {
            Refusal::because('certificate_not_offered', 'This course gives no certificate.', 404);
        }
        if (CourseCompletion::finished($academyId, $learnerId, $courseId)) {
            Refusal::because('certificate_average_low', 'The quiz average is below what the certificate takes.', 404,
                ['needed' => $terms['needed'], 'average' => $terms['average']]);
        }
        Refusal::because('certificate_not_earned', 'No certificate yet: finish every lesson to earn it.', 404);
    }
}
