<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Services\Lms\Quizzes\QuizAttempts;
use App\Services\Lms\Quizzes\QuizFiles;
use App\Services\Lms\Quizzes\QuizSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * The learner's side of a quiz (docs/lms/04 §quizzes, docs/lms/v1 V1-11). Serves both a QUIZ lesson
 * and the optional questions under any other lesson (same `lessons.quiz_id`), to a learner with an
 * ACTIVE enrolment. What an attempt is, and every rule about it, is {@see QuizAttempts}; the right
 * answers never leave the server from here.
 */
final class QuizController extends Controller
{
    use InteractsWithLearner;

    /** GET /api/learn/lessons/{id}/quiz — where the learner stands, and the paper they have open if any. */
    public function show(string $lessonId): JsonResponse
    {
        return response()->json(QuizAttempts::state(...$this->sitting($lessonId)));
    }

    /** POST /api/learn/lessons/{id}/quiz/start — open a paper, or go on with the open one. */
    public function start(string $lessonId): JsonResponse
    {
        return response()->json(['attempt' => QuizAttempts::start(...$this->sitting($lessonId))]);
    }

    /** PUT /api/learn/lessons/{id}/quiz/answers — keep what has been answered so far. */
    public function save(Request $request, string $lessonId): JsonResponse
    {
        $sitting = $this->sitting($lessonId);
        $data = $this->answers($request);
        QuizAttempts::save(...$sitting, ...$data);

        return response()->json(['ok' => true]);
    }

    /** POST /api/learn/lessons/{id}/quiz/submit — hand the paper in and get its mark. */
    public function submit(Request $request, string $lessonId): JsonResponse
    {
        $sitting = $this->sitting($lessonId);

        return response()->json(QuizAttempts::submit(...$sitting, ...$this->answers($request)));
    }

    /** GET /api/learn/lessons/{id}/quiz/attempts/{attempt} — one of their papers, with its right answers. */
    public function review(string $lessonId, string $attemptId): JsonResponse
    {
        return response()->json(['attempt' => QuizAttempts::review(...$this->sitting($lessonId), attemptId: $attemptId)]);
    }

    /** POST /api/learn/lessons/{id}/quiz/files — one file more for the answer to a question of the open paper. */
    public function addFile(Request $request, string $lessonId): JsonResponse
    {
        $sitting = $this->sitting($lessonId);
        $data = $request->validate([
            'attempt_id' => ['required', 'uuid'],
            'question_id' => ['required', 'uuid'],
        ]);
        // What is wrong with the file itself is said by QuizFiles, with a code the page can word.
        $file = $request->file('file');

        return response()->json(['file' => QuizAttempts::addFile(
            ...$sitting,
            attemptId: $data['attempt_id'],
            questionId: $data['question_id'],
            file: is_array($file) ? null : $file,
        )], 201);
    }

    /** GET /api/learn/lessons/{id}/quiz/files/{file} — one of their own files. */
    public function file(string $lessonId, string $fileId): StreamedResponse
    {
        return QuizFiles::stream(QuizAttempts::file(...$this->sitting($lessonId), fileId: $fileId));
    }

    /** DELETE /api/learn/lessons/{id}/quiz/files/{file} — take it out of the open paper. */
    public function removeFile(string $lessonId, string $fileId): JsonResponse
    {
        QuizAttempts::removeFile(...$this->sitting($lessonId), fileId: $fileId);

        return response()->json(['ok' => true]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** @return array{0: ?string, 1: list<array<string,mixed>>} the attempt, and answers to its questions */
    private function answers(Request $request): array
    {
        $data = $request->validate([
            // Missing from a page older than attempts: it is told to open the quiz again.
            'attempt_id' => ['sometimes', 'nullable', 'uuid'],
            'answers' => ['present', 'array', 'max:500'],
            'answers.*.question_id' => ['required', 'uuid'],
            'answers.*.selected_option_ids' => ['sometimes', 'array', 'max:50'],
            'answers.*.selected_option_ids.*' => ['uuid'],
            // Its shape is its question's: what does not fit is dropped (QuestionGrader::clean).
            'answers.*.response' => ['sometimes', 'nullable'],
        ]);

        return [$data['attempt_id'] ?? null, $data['answers']];
    }

    /**
     * Who is sitting what: the academy, the learner and the quiz of this lesson. 404 if the lesson has
     * no quiz, 403 if they are not enrolled in its course.
     *
     * @return array{0: string, 1: string, 2: object}
     */
    private function sitting(string $lessonId): array
    {
        $academyId = $this->currentAcademyId();
        $learnerId = (string) $this->learner()->getKey();
        $lesson = DB::table('lessons')->where('academy_id', $academyId)->where('id', $lessonId)
            ->first(['id', 'course_id', 'quiz_id']);
        if ($lesson === null || $lesson->quiz_id === null) {
            abort(404, 'Quiz not found.');
        }
        $this->assertEnrolled((string) $lesson->course_id);

        $quiz = DB::table('quizzes')->where('academy_id', $academyId)->where('id', $lesson->quiz_id)->first(QuizSettings::COLUMNS);
        if ($quiz === null) {
            abort(404, 'Quiz not found.');
        }

        return [$academyId, $learnerId, $quiz];
    }
}
