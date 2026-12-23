<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\Quizzes\QuestionGrader;
use App\Services\Lms\Quizzes\QuizAttempts;
use App\Services\Lms\Quizzes\QuizDraws;
use App\Services\Lms\Quizzes\QuizFiles;
use App\Services\Lms\Quizzes\QuizPaper;
use App\Services\Lms\Quizzes\QuizQuestions;
use App\Services\Lms\Quizzes\QuizReview;
use App\Services\Lms\Quizzes\QuizSettings;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;

/**
 * Quiz authoring — the builder side of phase 4 (docs/lms/04 §quizzes, LMS module, entitled:lms).
 * A quiz belongs to a course and is attached to a QUIZ lesson via `lessons.quiz_id`. Its questions are
 * sent as a whole list and saved in place ({@see QuizQuestions}). `course.manage` writes, `course.read`
 * reads; RLS scopes every row to the academy.
 *
 * Correct-answer flags (`quiz_options.is_correct`) ARE returned here (staff builder) but NEVER by the
 * learner endpoints — grading is server-side only.
 */
final class QuizController extends Controller
{
    use InteractsWithLms;

    /** Most recent attempts returned by results(); the summary counts are always over the full set. */
    private const RESULTS_LIMIT = 200;

    /**
     * GET /api/courses/quizzes — every quiz in the academy, across all courses, with the counts the
     * listing needs (questions, attempts, pass rate). Cross-course by design: a quiz is otherwise
     * only reachable through the lesson it hangs off, which gives staff no overview.
     */
    public function index(): JsonResponse
    {
        Gate::authorize('course.read');
        $academyId = $this->currentAcademyId();

        QuizAttempts::closeOverdue($academyId);

        // Scalar subqueries rather than joins: `lessons.quiz_id` is not unique, so a join would
        // duplicate a quiz row per attached lesson and inflate every aggregate with it.
        $quizzes = DB::table('quizzes as q')
            ->join('courses as c', 'c.id', '=', 'q.course_id')
            ->where('q.academy_id', $academyId)
            ->whereNull('c.deleted_at')
            ->orderBy('c.title')
            ->orderBy('q.created_at')
            ->get([
                'q.id', 'q.kind', 'q.title', 'q.pass_mark', 'q.max_attempts', 'q.created_at',
                'c.id as course_id', 'c.title as course_title', 'c.status as course_status',
                DB::raw('(select count(*) from quiz_questions qq where qq.quiz_id = q.id and qq.archived_at is null) as question_count'),
                DB::raw('(select coalesce(sum(qq.points), 0) from quiz_questions qq where qq.quiz_id = q.id and qq.archived_at is null) as total_points'),
                DB::raw('(select l.id from lessons l where l.quiz_id = q.id order by l.created_at limit 1) as lesson_id'),
                DB::raw('(select l.title from lessons l where l.quiz_id = q.id order by l.created_at limit 1) as lesson_title'),
                DB::raw('(select l.type from lessons l where l.quiz_id = q.id order by l.created_at limit 1) as lesson_type'),
                DB::raw('(select count(*) from quiz_attempts qa where qa.quiz_id = q.id and qa.submitted_at is not null) as attempt_count'),
                DB::raw("(select count(*) from quiz_attempts qa where qa.quiz_id = q.id and qa.grading = 'PENDING') as waiting_count"),
                DB::raw('(select count(distinct qa.learner_id) from quiz_attempts qa where qa.quiz_id = q.id and qa.submitted_at is not null) as learner_count'),
                DB::raw('(select count(*) from quiz_attempts qa where qa.quiz_id = q.id and qa.passed is true) as passed_count'),
                DB::raw('(select avg(qa.score) from quiz_attempts qa where qa.quiz_id = q.id and qa.submitted_at is not null) as avg_score'),
            ]);
        // What each would take from the bank today, beside its own questions.
        $drawn = QuizDraws::expected($quizzes->pluck('id')->map('strval')->all());
        $quizzes = $quizzes
            ->map(fn (object $q): array => [
                'id' => (string) $q->id,
                'kind' => (string) $q->kind,
                'title' => $q->title,
                'pass_mark' => (int) $q->pass_mark,
                'max_attempts' => $q->max_attempts !== null ? (int) $q->max_attempts : null,
                'created_at' => $this->iso($q->created_at),
                'course_id' => (string) $q->course_id,
                'course_title' => (string) $q->course_title,
                'course_status' => (string) $q->course_status,
                // Null when the quiz is not attached to any lesson — it exists but no learner can reach it.
                'lesson_id' => $q->lesson_id !== null ? (string) $q->lesson_id : null,
                'lesson_title' => $q->lesson_title,
                // QUIZ for a lesson that IS the quiz; anything else carries it as optional questions.
                'lesson_type' => $q->lesson_type,
                'question_count' => (int) $q->question_count + ($drawn[(string) $q->id] ?? 0),
                // Of them, the ones each paper draws for itself.
                'drawn_count' => $drawn[(string) $q->id] ?? 0,
                // Of its own questions: what a drawn one is worth is known when it is drawn.
                'total_points' => (int) $q->total_points,
                'attempt_count' => (int) $q->attempt_count,
                // Of them, the ones the trainer has still to mark: they have neither passed nor failed.
                'waiting_count' => (int) $q->waiting_count,
                'learner_count' => (int) $q->learner_count,
                'passed_count' => (int) $q->passed_count,
                'avg_score' => $q->avg_score !== null ? (int) round((float) $q->avg_score) : null,
            ]);

        return response()->json(['quizzes' => $quizzes]);
    }

    /**
     * GET /api/courses/quizzes/{id}/results — how learners actually did (docs/lms/04 §quizzes).
     * Course-agnostic (the listing is cross-course); RLS scopes the quiz to the academy. Returns the
     * quiz meta, summary stats over ALL submitted attempts, the most recent attempts, and a
     * per-question correct-rate so a consistently-failed question stands out.
     */
    public function results(string $id): JsonResponse
    {
        Gate::authorize('course.read');
        $academyId = $this->currentAcademyId();

        $quiz = DB::table('quizzes as q')
            ->join('courses as c', 'c.id', '=', 'q.course_id')
            ->where('q.academy_id', $academyId)
            ->where('q.id', $id)
            ->first([
                'q.id', 'q.kind', 'q.title', 'q.pass_mark', 'q.max_attempts', 'q.course_id', 'c.title as course_title',
                DB::raw('(select l.title from lessons l where l.quiz_id = q.id order by l.created_at limit 1) as lesson_title'),
                DB::raw('(select l.type from lessons l where l.quiz_id = q.id order by l.created_at limit 1) as lesson_type'),
            ]);
        if ($quiz === null) {
            abort(404, 'Quiz not found.');
        }

        QuizAttempts::closeOverdue($academyId, quizId: $id);

        // Unsubmitted rows are attempts in progress — they carry no score and would skew every stat.
        $summary = DB::table('quiz_attempts')
            ->where('academy_id', $academyId)
            ->where('quiz_id', $id)
            ->whereNotNull('submitted_at')
            ->first([
                DB::raw('count(*) as attempts'),
                DB::raw("count(*) filter (where grading = 'PENDING') as waiting"),
                DB::raw('count(distinct learner_id) as learners'),
                DB::raw('count(*) filter (where passed is true) as passed'),
                DB::raw('count(distinct learner_id) filter (where passed is true) as passed_learners'),
                DB::raw('avg(score) as avg_score'),
                DB::raw('max(score) as best_score'),
                DB::raw('min(score) as worst_score'),
            ]);

        $attempts = DB::table('quiz_attempts as qa')
            ->join('learners as l', 'l.id', '=', 'qa.learner_id')
            ->where('qa.academy_id', $academyId)
            ->where('qa.quiz_id', $id)
            ->whereNotNull('qa.submitted_at')
            ->orderByDesc('qa.submitted_at')->orderByDesc('qa.id')
            ->limit(self::RESULTS_LIMIT)
            ->get([
                'qa.id', 'qa.score', 'qa.passed', 'qa.grading', 'qa.started_at', 'qa.submitted_at', 'qa.expires_at',
                'l.id as learner_id', 'l.full_name', 'l.email', DB::raw('qa.paper is not null as has_paper'),
            ])
            ->map(fn (object $a): array => QuizReview::line($a) + [
                'learner_id' => (string) $a->learner_id,
                'learner_name' => (string) $a->full_name,
                'learner_email' => (string) $a->email,
                'started_at' => $this->iso($a->started_at),
            ]);

        $attemptCount = (int) ($summary->attempts ?? 0);

        return response()->json([
            'quiz' => [
                'id' => (string) $quiz->id,
                'kind' => (string) $quiz->kind,
                'title' => $quiz->title,
                'pass_mark' => (int) $quiz->pass_mark,
                'max_attempts' => $quiz->max_attempts !== null ? (int) $quiz->max_attempts : null,
                'course_id' => (string) $quiz->course_id,
                'course_title' => (string) $quiz->course_title,
                'lesson_title' => $quiz->lesson_title,
                'lesson_type' => $quiz->lesson_type,
            ],
            'summary' => [
                'attempts' => $attemptCount,
                'waiting' => (int) ($summary->waiting ?? 0),
                'learners' => (int) ($summary->learners ?? 0),
                'passed' => (int) ($summary->passed ?? 0),
                'passed_learners' => (int) ($summary->passed_learners ?? 0),
                'avg_score' => $summary?->avg_score !== null ? (int) round((float) $summary->avg_score) : null,
                'best_score' => $summary?->best_score !== null ? (int) $summary->best_score : null,
                'worst_score' => $summary?->worst_score !== null ? (int) $summary->worst_score : null,
            ],
            'attempts' => $attempts,
            // The listing is capped; say so rather than let staff read a truncated list as the whole set.
            'attempts_truncated' => $attemptCount > self::RESULTS_LIMIT,
            'questions' => $this->questionStats($academyId, $id),
        ]);
    }

    /** POST /api/courses/{course}/quizzes — create an (empty) quiz for the course. */
    public function store(Request $request, string $courseId): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $this->findCourse($courseId);

        $data = $request->validate(QuizSettings::rules());

        $quizId = (string) Str::uuid();
        DB::table('quizzes')->insert([
            'id' => $quizId,
            'academy_id' => $academyId,
            'course_id' => $courseId,
        ] + QuizSettings::columns($academyId, $data) + ['pass_mark' => 60]);

        Audit::log('quiz.create', 'quiz', $quizId, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['course_id' => $courseId]);

        return response()->json(['quizId' => $quizId], 201);
    }

    /** GET /api/courses/{course}/quizzes/{id} — the full builder payload (questions + options w/ answers). */
    public function show(string $courseId, string $id): JsonResponse
    {
        Gate::authorize('course.read');
        $this->currentAcademyId();
        $quiz = $this->findQuiz($courseId, $id);

        return response()->json($this->present($quiz));
    }

    /**
     * PUT /api/courses/{course}/quizzes/{id} — save the quiz meta, and its questions when they are sent
     * ({@see QuizQuestions}: what learners already answered is never touched).
     */
    public function update(Request $request, string $courseId, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $quiz = $this->findQuiz($courseId, $id);

        $data = $request->validate(QuizSettings::rules() + QuizQuestions::rules() + QuizDraws::rules());
        if (array_key_exists('questions', $data)) {
            QuizQuestions::check($academyId, $data['questions']);
        }
        if (array_key_exists('draws', $data)) {
            QuizDraws::check($academyId, $data['draws']);
        }

        $meta = QuizSettings::columns($academyId, $data, $quiz);

        DB::transaction(function () use ($academyId, $courseId, $id, $meta, $data): void {
            if ($meta !== []) {
                DB::table('quizzes')->where('id', $id)->update($meta + ['updated_at' => now()]);
            }
            if (array_key_exists('closes_at', $meta)) {
                QuizAttempts::moveClosing($academyId, $this->findQuiz($courseId, $id));
            }

            if (array_key_exists('questions', $data)) {
                QuizQuestions::save($academyId, $id, $data['questions']);
            }
            if (array_key_exists('draws', $data)) {
                QuizDraws::save($academyId, $id, $data['draws']);
            }
        });

        Audit::log('quiz.update', 'quiz', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: array_keys($meta) + (array_key_exists('questions', $data) ? ['questions' => count($data['questions'])] : [])
                + (array_key_exists('draws', $data) ? ['draws' => count($data['draws'])] : []));

        return response()->json(['ok' => true]);
    }

    /** DELETE /api/courses/{course}/quizzes/{id} — remove the quiz (the QUIZ lesson's FK is set null). */
    public function destroy(string $courseId, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $this->findQuiz($courseId, $id);

        QuizFiles::removeAll($academyId, quizId: $id);
        DB::table('quizzes')->where('id', $id)->delete();

        Audit::log('quiz.delete', 'quiz', $id, $academyId, $this->ctx()->userId, $this->ctx()->role);

        return response()->json(['ok' => true]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /**
     * How often each question the quiz asks now was answered right, over the handed-in papers that had
     * it. It reads the mark each answer was given at the time, so these rates agree with the scores
     * beside them whatever was changed in the quiz since. An answer a person marks counts once it is
     * marked, and its rate is how much of the points it earned: nine of ten is not "wrong".
     *
     * @return list<array<string,mixed>>
     */
    private function questionStats(string $academyId, string $quizId): array
    {
        $marks = DB::table('quiz_answers as qan')
            ->join('quiz_attempts as qa', 'qa.id', '=', 'qan.attempt_id')
            ->where('qan.academy_id', $academyId)
            ->where('qa.academy_id', $academyId)
            ->where('qa.quiz_id', $quizId)
            ->whereNotNull('qa.submitted_at')
            ->groupBy('qan.question_id')
            ->selectRaw('qan.question_id, count(*) as asked, count(qan.is_correct) as attempts, count(*) filter (where qan.is_correct) as correct, sum(qan.points_earned) as earned')
            ->get()
            ->keyBy('question_id');

        // The questions papers of this quiz drew from the bank, after its own: they were asked too.
        $own = QuizPaper::questions($academyId, $quizId);
        $drawn = QuizPaper::read($academyId, DB::table('quiz_questions')->whereNull('quiz_id')
            ->whereIn('id', $marks->keys()->all())->orderBy('created_at')->orderBy('id'));

        $ownIds = array_flip(array_column($own, 'id'));

        return array_map(function (array $q) use ($marks, $ownIds): array {
            $attempts = (int) ($marks[$q['id']]->attempts ?? 0);
            $correct = (int) ($marks[$q['id']]->correct ?? 0);
            $part = QuestionGrader::isManual($q['type'])
                ? min(1, (float) ($marks[$q['id']]->earned ?? 0) / max(1, $attempts * $q['points']))
                : $correct / max(1, $attempts);

            return [
                'id' => $q['id'],
                'prompt' => $q['prompt'],
                'type' => $q['type'],
                'points' => $q['points'],
                'correct_count' => $correct,
                'attempts' => $attempts,
                // On how many papers it was, marked or not.
                'asked' => (int) ($marks[$q['id']]->asked ?? 0),
                'correct_rate' => $attempts > 0 ? (int) round(100 * $part) : null,
                // Not on every paper by design: "asked on fewer papers" is no news about it.
                'drawn' => ! isset($ownIds[$q['id']]),
            ];
        }, [...$own, ...$drawn]);
    }

    /** Load a quiz in this course (RLS scopes it) or 404. */
    private function findQuiz(string $courseId, string $id): object
    {
        $this->findCourse($courseId);
        $quiz = DB::table('quizzes')->where('academy_id', $this->currentAcademyId())
            ->where('id', $id)->where('course_id', $courseId)->first();
        if ($quiz === null) {
            abort(404, 'Quiz not found.');
        }

        return $quiz;
    }

    /** The builder's payload: every question, right answers included, and what it draws from the bank. @return array<string,mixed> */
    private function present(object $quiz): array
    {
        $academyId = $this->currentAcademyId();

        return [
            'quiz' => QuizSettings::present($academyId, $quiz),
            'questions' => QuizQuestions::forEditor(QuizPaper::questions($academyId, (string) $quiz->id)),
            'draws' => QuizDraws::of($academyId, (string) $quiz->id),
        ];
    }
}
