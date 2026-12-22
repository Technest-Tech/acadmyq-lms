<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\Quizzes\QuizAttempts;
use App\Services\Lms\Quizzes\QuizFiles;
use App\Services\Lms\Quizzes\QuizMarks;
use App\Services\Lms\Quizzes\QuizReview;
use App\Services\Lms\Quizzes\QuizSettings;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * The trainer and the learners' papers (docs/lms/v1 V1-11): read one, mark what only a person can
 * mark, give one more try, take one back. `course.read` reads, `course.manage` changes.
 */
final class QuizAttemptController extends Controller
{
    use InteractsWithLms;

    /** The most attempts one file carries. */
    private const FILE_LIMIT = 10000;

    /** GET /api/courses/quizzes/{id}/attempts — every handed-in attempt, for the trainer's file. */
    public function index(string $id): JsonResponse
    {
        Gate::authorize('course.read');
        $academyId = $this->currentAcademyId();
        $this->quiz($academyId, $id);
        QuizAttempts::closeOverdue($academyId, quizId: $id);

        $attempts = DB::table('quiz_attempts as qa')
            ->join('learners as l', 'l.id', '=', 'qa.learner_id')
            ->where('qa.academy_id', $academyId)
            ->where('qa.quiz_id', $id)
            ->whereNotNull('qa.submitted_at')
            ->orderByDesc('qa.submitted_at')->orderByDesc('qa.id')
            ->limit(self::FILE_LIMIT + 1)
            ->get(['qa.id', 'qa.score', 'qa.passed', 'qa.grading', 'qa.started_at', 'qa.submitted_at', 'qa.expires_at', DB::raw('qa.paper is not null as has_paper'),
                'l.id as learner_id', 'l.full_name', 'l.email', 'l.phone']);

        return response()->json([
            'attempts' => $attempts->take(self::FILE_LIMIT)->map(fn (object $a): array => QuizReview::line($a) + [
                'learner_id' => (string) $a->learner_id,
                'learner_name' => (string) $a->full_name,
                'learner_email' => (string) $a->email,
                'learner_phone' => $a->phone,
                'started_at' => $this->iso($a->started_at),
            ])->values(),
            'truncated' => $attempts->count() > self::FILE_LIMIT,
        ]);
    }

    /** GET /api/courses/quizzes/waiting — the papers that wait for the trainer's marks, the oldest first. */
    public function waiting(): JsonResponse
    {
        Gate::authorize('course.read');

        return response()->json(QuizMarks::waiting($this->currentAcademyId()));
    }

    /** GET /api/courses/quizzes/attempts/{id} — one paper as it was marked, and where its learner stands. */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('course.read');
        $academyId = $this->currentAcademyId();

        return response()->json(['attempt' => $this->present($academyId, $this->attempt($academyId, $id))]);
    }

    /**
     * PUT /api/courses/quizzes/attempts/{id}/marks — the points and the words for every answer a person
     * marks. Sent again, it changes them.
     */
    public function mark(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'marks' => ['required', 'array', 'max:300'],
            'marks.*.question_id' => ['required', 'uuid', 'distinct'],
            'marks.*.points' => ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'marks.*.comment' => ['sometimes', 'nullable', 'string', 'max:2000'],
        ]);
        $this->attempt($academyId, $id);

        $result = QuizMarks::give($academyId, $id, $data['marks'], $this->ctx()->userId);
        $attempt = $this->attempt($academyId, $id);
        Audit::log('quiz_attempt.mark', 'quiz_attempt', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: ['score' => $result['before']],
            after: ['score' => $result['score'], 'passed' => $result['passed'], 'learner_id' => (string) $attempt->learner_id]);

        return response()->json(['attempt' => $this->present($academyId, $attempt)]);
    }

    /** GET /api/courses/quizzes/files/{id} — a file a learner handed in. */
    public function file(string $id): StreamedResponse
    {
        Gate::authorize('course.read');
        $file = QuizFiles::find($this->currentAcademyId(), $id);
        abort_if($file === null, 404, 'File not found.');

        return QuizFiles::stream($file);
    }

    /** @return array<string,mixed> a paper as the trainer reads it */
    private function present(string $academyId, object $attempt): array
    {
        $quiz = $this->quiz($academyId, (string) $attempt->quiz_id);
        $learner = DB::table('learners')->where('academy_id', $academyId)->where('id', $attempt->learner_id)
            ->first(['id', 'full_name', 'email']);

        return QuizReview::present($academyId, $attempt) + [
            'quiz_id' => (string) $quiz->id,
            // Another try is no use to them until the trainer moves the closing.
            'quiz_closed' => QuizAttempts::hasClosed($quiz),
            'learner' => ['id' => (string) $learner->id, 'name' => (string) $learner->full_name, 'email' => (string) $learner->email],
        ] + array_intersect_key(
            QuizAttempts::standing($academyId, (string) $learner->id, $quiz),
            array_flip(['attempts_used', 'attempts_left', 'max_attempts']),
        );
    }

    /** POST /api/courses/quizzes/{id}/learners/{learner}/extra-attempt — one more try, for them alone. */
    public function extra(string $id, string $learnerId): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $quiz = $this->quiz($academyId, $id);
        $learner = DB::table('learners')->where('academy_id', $academyId)->where('id', $learnerId)->first(['full_name']);
        abort_if($learner === null, 404, 'Learner not found.');
        if ($quiz->max_attempts === null) {
            throw ValidationException::withMessages(['quiz' => ['This quiz has no attempt limit.']]);
        }

        $standing = QuizAttempts::giveExtra($academyId, $learnerId, $quiz);
        Audit::log('quiz.extra_attempt', 'quiz', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['learner_id' => $learnerId, 'full_name' => (string) $learner->full_name, 'max_attempts' => $standing['max_attempts']]);

        return response()->json(array_intersect_key($standing, array_flip(['attempts_used', 'attempts_left', 'max_attempts'])));
    }

    /**
     * DELETE /api/courses/quizzes/attempts/{id} — the paper, its answers and its score are gone, and the
     * learner has that try again. A lesson it finished, and a certificate, stay with them.
     */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $attempt = $this->attempt($academyId, $id);
        $learner = DB::table('learners')->where('academy_id', $academyId)->where('id', $attempt->learner_id)->value('full_name');

        QuizFiles::removeAll($academyId, attemptId: $id);
        DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $id)->delete();
        Audit::log('quiz_attempt.delete', 'quiz_attempt', $id, $academyId, $this->ctx()->userId, $this->ctx()->role, before: [
            'full_name' => (string) $learner,
            'quiz_id' => (string) $attempt->quiz_id,
            'learner_id' => (string) $attempt->learner_id,
            'score' => $attempt->score !== null ? (int) $attempt->score : null,
            'passed' => (bool) $attempt->passed,
            'submitted_at' => $this->iso($attempt->submitted_at),
        ]);

        return response()->json(['ok' => true]);
    }

    /** A handed-in attempt of this academy, or 404. */
    private function attempt(string $academyId, string $id): object
    {
        $attempt = DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $id)
            ->whereNotNull('submitted_at')->first();
        abort_if($attempt === null, 404, 'Attempt not found.');

        return $attempt;
    }

    private function quiz(string $academyId, string $id): object
    {
        $quiz = DB::table('quizzes')->where('academy_id', $academyId)->where('id', $id)->first(QuizSettings::COLUMNS);
        abort_if($quiz === null, 404, 'Quiz not found.');

        return $quiz;
    }
}
