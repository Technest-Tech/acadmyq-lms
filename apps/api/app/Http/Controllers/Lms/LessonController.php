<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Lessons (LMS module, entitled:lms) — the items inside a section. A lesson's `type` selects which
 * payload matters (docs/lms/04-CONTENT-VOD-AND-QUIZZES):
 *   - YOUTUBE       → youtube_video_id (parsed from the pasted URL)
 *   - TEXT          → body (markdown)
 *   - PDF           → attachment_path (a link for now; direct upload arrives with the media pipeline)
 *   - AUDIO         → media_asset_id (an uploaded file) OR attachment_path (an external link)
 *   - VIDEO_UPLOAD  → media_asset_id (an uploaded video, docs/lms/04)
 *   - QUIZ          → quiz_id (docs/lms/04 §quizzes) — an existing quiz, else one is auto-created for
 *                     the course so "add a quiz lesson" always yields something to build.
 *
 * Every OTHER type may carry optional questions too — the same `quiz_id`, attached through
 * questions() — answered under the lesson's content. So `quiz_id` is not a type payload column:
 * changing a lesson's type keeps its questions (a QUIZ lesson turned into a video keeps its quiz as
 * the video's questions, and back).
 *
 * `course.manage` gates everything; RLS scopes to the academy. An uploaded media_asset must be READY
 * and of the matching kind (VIDEO/AUDIO) and academy — a not-ready or cross-tenant id is a 422; a
 * quiz_id must belong to this course.
 */
final class LessonController extends Controller
{
    use InteractsWithLms;

    /** Types the authoring API accepts. */
    private const SUPPORTED_TYPES = ['YOUTUBE', 'TEXT', 'PDF', 'AUDIO', 'VIDEO_UPLOAD', 'QUIZ'];

    /** POST /api/courses/{course}/lessons — add a lesson to a section. */
    public function store(Request $request, string $courseId): JsonResponse
    {
        Gate::authorize('course.manage');

        $academyId = $this->currentAcademyId();
        $this->findCourse($courseId);

        $data = $request->validate($this->rules(creating: true));
        $this->assertSupportedType($data['type']);
        $this->assertSectionInCourse($courseId, $data['section_id']);

        $payload = $this->buildTypePayload($data['type'], $data, $courseId, $academyId);

        $lessonId = (string) Str::uuid();
        DB::table('lessons')->insert([
            'id' => $lessonId,
            'academy_id' => $academyId,
            'course_id' => $courseId,
            'section_id' => $data['section_id'],
            'title' => trim($data['title']),
            'type' => $data['type'],
            'position' => $this->nextPosition($data['section_id']),
            'is_preview' => (bool) ($data['is_preview'] ?? false),
            'duration_seconds' => $data['duration_seconds'] ?? null,
        ] + $payload);

        Audit::log('lesson.create', 'lesson', $lessonId, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['course_id' => $courseId, 'type' => $data['type'], 'title' => $data['title']]);

        return response()->json(['lessonId' => $lessonId], 201);
    }

    /** PATCH /api/courses/{course}/lessons/{id} — edit a lesson (title, preview, payload, or move section). */
    public function update(Request $request, string $courseId, string $id): JsonResponse
    {
        Gate::authorize('course.manage');

        $academyId = $this->currentAcademyId();
        $lesson = $this->findLesson($courseId, $id);

        $data = $request->validate($this->rules(creating: false));

        $update = [];
        if (array_key_exists('title', $data)) {
            $update['title'] = trim($data['title']);
        }
        if (array_key_exists('is_preview', $data)) {
            $update['is_preview'] = (bool) $data['is_preview'];
        }
        if (array_key_exists('duration_seconds', $data)) {
            $update['duration_seconds'] = $data['duration_seconds'];
        }
        if (array_key_exists('section_id', $data)) {
            $this->assertSectionInCourse($courseId, $data['section_id']);
            if ((string) $data['section_id'] !== (string) $lesson->section_id) {
                $update['section_id'] = $data['section_id'];
                $update['position'] = $this->nextPosition($data['section_id']);
            }
        }

        // Payload is only rebuilt when the caller sends type-specific fields (or a new type).
        $type = $data['type'] ?? (string) $lesson->type;
        if (isset($data['type']) || $this->touchesPayload($data)) {
            $this->assertSupportedType($type);
            $update['type'] = $type;
            $update += $this->buildTypePayload($type, $data, $courseId, $academyId, $lesson);
        }

        if ($update === []) {
            return response()->json(['ok' => true, 'changed' => []]);
        }

        DB::table('lessons')->where('id', $id)->update($update + ['updated_at' => now()]);

        Audit::log('lesson.update', 'lesson', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: array_keys($update), before: ['title' => $lesson->title]);

        return response()->json(['ok' => true, 'changed' => array_keys($update)]);
    }

    /** DELETE /api/courses/{course}/lessons/{id}. */
    public function destroy(string $courseId, string $id): JsonResponse
    {
        Gate::authorize('course.manage');

        $academyId = $this->currentAcademyId();
        $lesson = $this->findLesson($courseId, $id);

        DB::table('lessons')->where('id', $id)->delete();

        Audit::log('lesson.delete', 'lesson', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: ['title' => $lesson->title, 'type' => $lesson->type]);

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/courses/{course}/lessons/{id}/questions — give a lesson its (optional) questions.
     * Idempotent: returns the lesson's quiz if it has one, else creates an empty one and attaches it.
     * The builder calls this on the first save, so opening and cancelling leaves nothing behind.
     * Questions are removed by deleting the quiz (the FK sets lessons.quiz_id back to null).
     */
    public function questions(string $courseId, string $id): JsonResponse
    {
        Gate::authorize('course.manage');

        $academyId = $this->currentAcademyId();

        $quizId = DB::transaction(function () use ($courseId, $id, $academyId): string {
            $this->findCourse($courseId);
            $lesson = DB::table('lessons')->where('id', $id)->where('course_id', $courseId)
                ->lockForUpdate()->first(['id', 'title', 'quiz_id']);
            if ($lesson === null) {
                abort(404, 'Lesson not found.');
            }
            if ($lesson->quiz_id !== null) {
                return (string) $lesson->quiz_id;
            }

            $quizId = (string) Str::uuid();
            DB::table('quizzes')->insert([
                'id' => $quizId,
                'academy_id' => $academyId,
                'course_id' => $courseId,
                'title' => (string) $lesson->title,
                'pass_mark' => 60,
            ]);
            DB::table('lessons')->where('id', $id)->update(['quiz_id' => $quizId, 'updated_at' => now()]);

            Audit::log('lesson.questions_add', 'lesson', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['quiz_id' => $quizId]);

            return $quizId;
        });

        return response()->json(['quizId' => $quizId]);
    }

    /** POST /api/courses/{course}/lessons/reorder — persist a new order within a section. */
    public function reorder(Request $request, string $courseId): JsonResponse
    {
        Gate::authorize('course.manage');

        $academyId = $this->currentAcademyId();
        $this->findCourse($courseId);

        $data = $request->validate([
            'section_id' => ['required', 'uuid'],
            'ids' => ['required', 'array', 'min:1'],
            'ids.*' => ['uuid'],
        ]);
        $this->assertSectionInCourse($courseId, $data['section_id']);

        $valid = DB::table('lessons')
            ->where('course_id', $courseId)
            ->where('section_id', $data['section_id'])
            ->pluck('id')->map('strval')->all();

        foreach ($data['ids'] as $position => $id) {
            if (! in_array((string) $id, $valid, true)) {
                continue;
            }
            DB::table('lessons')->where('id', $id)->update(['position' => $position, 'updated_at' => now()]);
        }

        Audit::log('lesson.reorder', 'course', $courseId, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['section_id' => $data['section_id'], 'order' => $data['ids']]);

        return response()->json(['ok' => true]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** @return array<string, list<mixed>> */
    private function rules(bool $creating): array
    {
        $req = $creating ? 'required' : 'sometimes';

        return [
            'title' => [$req, 'string', 'max:255'],
            'type' => [$req, Rule::in(self::SUPPORTED_TYPES)],
            'section_id' => [$req, 'uuid'],
            'is_preview' => ['sometimes', 'boolean'],
            'duration_seconds' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:360000'],
            // type payloads (validated for presence by buildTypePayload):
            'youtube_url' => ['sometimes', 'nullable', 'string', 'max:1024'],
            'body' => ['sometimes', 'nullable', 'string', 'max:100000'],
            'url' => ['sometimes', 'nullable', 'string', 'max:2048', 'url'],
            'media_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'quiz_id' => ['sometimes', 'nullable', 'uuid'],
        ];
    }

    /** Does this payload carry any type-specific field (so update() should rebuild the payload)? */
    private function touchesPayload(array $data): bool
    {
        return array_key_exists('youtube_url', $data)
            || array_key_exists('body', $data)
            || array_key_exists('url', $data)
            || array_key_exists('media_asset_id', $data)
            || array_key_exists('quiz_id', $data);
    }

    private function assertSupportedType(string $type): void
    {
        if (! in_array($type, self::SUPPORTED_TYPES, true)) {
            throw ValidationException::withMessages(['type' => ["Unsupported lesson type: {$type}."]]);
        }
    }

    /** A quiz attached to a QUIZ lesson must belong to this course (RLS scopes it to the academy). */
    private function assertQuizInCourse(string $courseId, string $quizId): void
    {
        $ok = DB::table('quizzes')->where('id', $quizId)->where('course_id', $courseId)->exists();
        if (! $ok) {
            throw ValidationException::withMessages(['quiz_id' => ['That quiz is not part of this course.']]);
        }
    }

    /**
     * An uploaded media_asset must exist in THIS academy (RLS scopes the lookup — a cross-tenant id
     * just 404s to null here), be the matching kind, and have arrived.
     *
     * A VIDEO still being transcoded may be attached (docs/lms/14 R5): a long video takes far longer
     * than a trainer keeps a form open, and the lesson is what holds the reference to it. The learner
     * side already treats a lesson whose media is not READY as "still processing" and serves no
     * playback url for it. An upload that never arrived, or one that failed, is still refused.
     */
    private function assertMediaAsset(string $assetId, string $expectedKind): void
    {
        $asset = DB::table('media_assets')->where('id', $assetId)->first(['id', 'kind', 'status']);
        if ($asset === null) {
            throw ValidationException::withMessages(['media_asset_id' => ['That upload was not found.']]);
        }
        if ((string) $asset->kind !== $expectedKind) {
            throw ValidationException::withMessages(['media_asset_id' => ['That file is the wrong type for this lesson.']]);
        }
        $status = (string) $asset->status;
        if ($status === 'READY' || ($status === 'PROCESSING' && $expectedKind === 'VIDEO')) {
            return;
        }
        throw ValidationException::withMessages(['media_asset_id' => [match ($status) {
            'FAILED' => 'That upload could not be processed — retry it or upload the file again.',
            'PROCESSING' => 'The upload is still processing — try again once it is ready.',
            default => 'That upload did not finish — upload the file again.',
        }]]);
    }

    /**
     * The columns that carry a lesson's content for its type. All non-relevant payload columns are
     * NULLed so a type change from (say) YOUTUBE to TEXT doesn't leave a stale video id behind.
     *
     * @return array<string, mixed>
     */
    private function buildTypePayload(string $type, array $data, string $courseId, string $academyId, ?object $existing = null): array
    {
        // quiz_id is deliberately absent: any lesson may carry questions (see the class doc).
        $blank = [
            'youtube_video_id' => null,
            'body' => null,
            'attachment_path' => null,
            'media_asset_id' => null,
        ];

        switch ($type) {
            case 'YOUTUBE':
                $raw = $data['youtube_url'] ?? null;
                if ($raw === null && $existing !== null && $existing->type === 'YOUTUBE') {
                    return []; // nothing to change
                }
                $videoId = $raw !== null ? $this->parseYoutubeId((string) $raw) : null;
                if ($videoId === null) {
                    throw ValidationException::withMessages(['youtube_url' => ['Enter a valid YouTube link.']]);
                }

                return ['youtube_video_id' => $videoId] + $blank;

            case 'TEXT':
                $body = $data['body'] ?? ($existing?->type === 'TEXT' ? $existing->body : null);
                if ($body === null || trim((string) $body) === '') {
                    throw ValidationException::withMessages(['body' => ['Text lessons need some content.']]);
                }

                return ['body' => (string) $body] + $blank;

            case 'VIDEO_UPLOAD':
                $assetId = $data['media_asset_id'] ?? ($existing?->type === 'VIDEO_UPLOAD' ? $existing->media_asset_id : null);
                if ($assetId === null) {
                    throw ValidationException::withMessages(['media_asset_id' => ['Upload a video for this lesson.']]);
                }
                // Only (re)validate a NEWLY-attached asset — a title-only edit re-sends the same id.
                if (! ($existing?->type === 'VIDEO_UPLOAD' && (string) $existing->media_asset_id === (string) $assetId)) {
                    $this->assertMediaAsset((string) $assetId, 'VIDEO');
                }

                return ['media_asset_id' => (string) $assetId] + $blank;

            case 'AUDIO':
                // Uploaded audio (a media_asset) takes precedence; otherwise fall back to an external link.
                $assetId = $data['media_asset_id'] ?? null;
                if ($assetId !== null) {
                    if (! ($existing?->type === 'AUDIO' && (string) $existing->media_asset_id === (string) $assetId)) {
                        $this->assertMediaAsset((string) $assetId, 'AUDIO');
                    }

                    return ['media_asset_id' => (string) $assetId] + $blank;
                }
                // No new upload sent: keep the existing upload if there is one, else require a link.
                if ($existing?->type === 'AUDIO' && $existing->media_asset_id !== null && ! array_key_exists('url', $data)) {
                    return [];
                }
                $url = $data['url'] ?? ($existing?->type === 'AUDIO' ? $existing->attachment_path : null);
                if ($url === null || trim((string) $url) === '') {
                    throw ValidationException::withMessages(['url' => ['Upload an audio file or provide a link.']]);
                }

                return ['attachment_path' => (string) $url] + $blank;

            case 'PDF':
                $url = $data['url'] ?? ($existing?->type === 'PDF' ? $existing->attachment_path : null);
                if ($url === null || trim((string) $url) === '') {
                    throw ValidationException::withMessages(['url' => ['Provide a link to the file.']]);
                }

                return ['attachment_path' => (string) $url] + $blank;

            case 'QUIZ':
                // A lesson that already had questions keeps them as its quiz.
                $quizId = $data['quiz_id'] ?? $existing?->quiz_id;
                if ($quizId !== null) {
                    $this->assertQuizInCourse($courseId, (string) $quizId);

                    return ['quiz_id' => (string) $quizId] + $blank;
                }
                // "Add a quiz lesson" with no quiz yet → mint an empty quiz to build against.
                $quizId = (string) Str::uuid();
                DB::table('quizzes')->insert([
                    'id' => $quizId,
                    'academy_id' => $academyId,
                    'course_id' => $courseId,
                    'title' => trim((string) ($data['title'] ?? '')) ?: null,
                    'pass_mark' => 60,
                ]);

                return ['quiz_id' => $quizId] + $blank;
        }

        return $blank;
    }

    private function assertSectionInCourse(string $courseId, string $sectionId): void
    {
        $ok = DB::table('course_sections')->where('id', $sectionId)->where('course_id', $courseId)->exists();
        if (! $ok) {
            throw ValidationException::withMessages(['section_id' => ['That section is not part of this course.']]);
        }
    }

    private function findLesson(string $courseId, string $id): object
    {
        $this->findCourse($courseId);
        $lesson = DB::table('lessons')->where('id', $id)->where('course_id', $courseId)->first();
        if ($lesson === null) {
            abort(404, 'Lesson not found.');
        }

        return $lesson;
    }

    private function nextPosition(string $sectionId): int
    {
        return (int) DB::table('lessons')->where('section_id', $sectionId)->max('position') + 1;
    }
}
