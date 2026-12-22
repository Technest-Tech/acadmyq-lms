<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use App\Services\Lms\CourseCompletion;
use App\Services\Lms\LmsMail;
use App\Services\Lms\LmsWhatsApp;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * The marks a person gives (docs/lms/v1 V1-11, step 5), and the result of a paper once every answer on
 * it has one.
 *
 * A handed-in paper with an answer only a person can mark ({@see QuestionGrader::MANUAL}) is PENDING:
 * no score, no pass, and no other try until it is marked. The trainer may change their marks later. A
 * pass finishes the lesson; a mark lowered afterwards does not take the lesson or a certificate back.
 */
final class QuizMarks
{
    /** How many waiting papers the trainer's list shows; the count is always of all. */
    private const LISTED = 100;

    /** A paper that waits was handed in: say so to the trainer, once a day for each quiz. */
    public static function wait(string $academyId, object $attempt, Carbon $submitted): void
    {
        DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $attempt->id)
            ->update(['submitted_at' => $submitted, 'grading' => 'PENDING']);

        $clock = (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC');
        $told = DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('quiz_id', $attempt->quiz_id)->where('id', '!=', $attempt->id)
            ->whereNotNull('grading')
            ->where('submitted_at', '>=', now($clock)->startOfDay()->toIso8601String())
            ->exists();
        if (! $told) {
            $place = self::place($academyId, (string) $attempt->quiz_id);
            app(LmsMail::class)->owner($academyId, 'owner_paper_waiting', [
                'name' => (string) DB::table('learners')->where('academy_id', $academyId)->where('id', $attempt->learner_id)->value('full_name'),
                'item' => (string) ($place->title ?? $place->course_title),
            ], ['path' => '/lms/quizzes', 'facts' => [['course', (string) $place->course_title]]]);
        }
    }

    /**
     * Every answer has its points: write the result. A pass finishes its lesson, and may finish the
     * course.
     *
     * @param  array{pass_mark: int, questions: list<array<string,mixed>>}  $paper
     * @param  array<string,mixed>  $set  what else changes on the attempt
     * @return array{score: int, passed: bool, certificate: ?object}
     */
    public static function settle(string $academyId, object $attempt, array $paper, float $earned, array $set): array
    {
        $total = array_sum(array_column($paper['questions'], 'points'));
        $score = $total > 0 ? (int) round(100 * $earned / $total) : 0;
        $passed = $score >= $paper['pass_mark'];
        DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $attempt->id)
            ->update(['score' => $score, 'passed' => $passed] + $set);

        return [
            'score' => $score,
            'passed' => $passed,
            'certificate' => $passed
                ? CourseCompletion::quizPassed($academyId, (string) $attempt->learner_id, (string) $attempt->quiz_id)
                : null,
        ];
    }

    /**
     * The trainer's marks for one paper: every answer they have to mark, and nothing else.
     *
     * @param  list<array{question_id: string, points: int|float|string, comment?: ?string}>  $marks
     * @return array{before: ?int, score: int, passed: bool} `before` is the score it had
     */
    public static function give(string $academyId, string $attemptId, array $marks, ?string $userId): array
    {
        $attempt = DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $attemptId)->lockForUpdate()->first();
        $paper = $attempt?->paper === null ? null : json_decode((string) $attempt->paper, true, 512, JSON_THROW_ON_ERROR);
        if ($paper === null || $attempt->grading === null) {
            throw ValidationException::withMessages(['marks' => ['There is nothing to mark on this paper.']]);
        }

        $due = self::due($academyId, $attemptId, $paper);
        $given = [];
        foreach ($marks as $i => $mark) {
            $question = $due[strtolower($mark['question_id'])] ?? null;
            if ($question === null) {
                throw ValidationException::withMessages(["marks.{$i}.question_id" => ['That question is not one to mark.']]);
            }
            if ((float) $mark['points'] > $question['points']) {
                throw ValidationException::withMessages(["marks.{$i}.points" => ["This question is worth {$question['points']}."]]);
            }
            $given[$question['id']] = [
                'points_earned' => round((float) $mark['points'], 2),
                'is_correct' => (float) $mark['points'] >= $question['points'],
                'comment' => trim((string) ($mark['comment'] ?? '')) ?: null,
            ];
        }
        if (array_diff_key($due, $given) !== []) {
            throw ValidationException::withMessages(['marks' => ['Every answer needs a mark.']]);
        }

        foreach ($given as $questionId => $mark) {
            DB::table('quiz_answers')->where('academy_id', $academyId)
                ->where('attempt_id', $attemptId)->where('question_id', $questionId)->update($mark);
        }
        $earned = (float) DB::table('quiz_answers')->where('academy_id', $academyId)->where('attempt_id', $attemptId)
            ->whereIn('question_id', array_column($paper['questions'], 'id'))->sum('points_earned');
        $result = self::settle($academyId, $attempt, $paper, $earned, ['grading' => 'DONE', 'graded_at' => now(), 'graded_by' => $userId]);

        $before = $attempt->score === null ? null : (int) $attempt->score;
        if ($before !== $result['score']) {
            self::tellLearner($academyId, $attempt, $paper, $result['score']);
        }

        return ['before' => $before, 'score' => $result['score'], 'passed' => $result['passed']];
    }

    /**
     * The papers that wait for marks, the oldest first.
     *
     * @return array{count: int, papers: list<array<string,mixed>>}
     */
    public static function waiting(string $academyId): array
    {
        QuizAttempts::closeOverdue($academyId);

        return [
            'count' => self::pending($academyId)->count(),
            'papers' => self::pending($academyId)
                ->join('learners as l', 'l.id', '=', 'qa.learner_id')
                ->orderBy('qa.submitted_at')->orderBy('qa.id')
                ->limit(self::LISTED)
                ->get([
                    'qa.id', 'qa.score', 'qa.passed', 'qa.grading', 'qa.submitted_at', 'qa.expires_at', DB::raw('true as has_paper'),
                    'l.id as learner_id', 'l.full_name', 'q.id as quiz_id', 'q.title', 'q.kind', 'c.title as course_title',
                    DB::raw('(select ls.title from lessons ls where ls.quiz_id = q.id order by ls.created_at limit 1) as lesson_title'),
                    DB::raw('(select count(*) from quiz_answers an where an.attempt_id = qa.id and an.points_earned is null) as to_mark'),
                ])
                ->map(fn (object $a): array => QuizReview::line($a) + [
                    'learner_id' => (string) $a->learner_id,
                    'learner_name' => (string) $a->full_name,
                    'quiz_id' => (string) $a->quiz_id,
                    'quiz_title' => $a->title,
                    'kind' => (string) $a->kind,
                    'lesson_title' => $a->lesson_title,
                    'course_title' => (string) $a->course_title,
                    'to_mark' => (int) $a->to_mark,
                ])->all(),
        ];
    }

    public static function waitingCount(string $academyId): int
    {
        QuizAttempts::closeOverdue($academyId);

        return self::pending($academyId)->count();
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** The papers that wait, of the courses that are still there. */
    private static function pending(string $academyId): Builder
    {
        return DB::table('quiz_attempts as qa')
            ->join('quizzes as q', 'q.id', '=', 'qa.quiz_id')
            ->join('courses as c', 'c.id', '=', 'q.course_id')
            ->where('qa.academy_id', $academyId)
            ->where('qa.grading', 'PENDING')
            ->whereNull('c.deleted_at');
    }

    /**
     * The questions of this paper a person has to mark: of their types, and answered.
     *
     * @param  array{questions: list<array<string,mixed>>}  $paper
     * @return array<string, array<string,mixed>> by id
     */
    private static function due(string $academyId, string $attemptId, array $paper): array
    {
        $written = DB::table('quiz_answers')->where('academy_id', $academyId)->where('attempt_id', $attemptId)
            ->whereNotNull('response')->pluck('question_id')->flip()->all();
        $answered = $written + QuizFiles::of($academyId, $attemptId);

        return array_filter(
            array_column($paper['questions'], null, 'id'),
            fn (array $q): bool => QuestionGrader::isManual($q['type']) && isset($answered[$q['id']]),
        );
    }

    /** @param array{pass_mark: int} $paper */
    private static function tellLearner(string $academyId, object $attempt, array $paper, int $score): void
    {
        $learner = DB::table('learners')->where('academy_id', $academyId)->where('id', $attempt->learner_id)->first(['id', 'full_name', 'email', 'phone']);
        $place = self::place($academyId, (string) $attempt->quiz_id);
        $vars = ['name' => (string) $learner->full_name, 'item' => (string) ($place->title ?? $place->course_title)];
        $opts = [
            'path' => "/watch/{$place->slug}".($place->lesson_id === null ? '' : "?lesson={$place->lesson_id}"),
            'facts' => [['score', "{$score}%"], ['pass_mark', "{$paper['pass_mark']}%"]],
        ];
        app(LmsMail::class)->learner($academyId, (string) $learner->email, 'quiz_graded', $vars, $opts);
        app(LmsWhatsApp::class)->learner($academyId, (string) $learner->id, $learner->phone, 'quiz_graded', $vars, $opts);
    }

    /** What a message calls this quiz, and where it is: `{title, lesson_id, course_title, slug}`. */
    private static function place(string $academyId, string $quizId): object
    {
        $quiz = DB::table('quizzes as q')->join('courses as c', 'c.id', '=', 'q.course_id')
            ->where('q.academy_id', $academyId)->where('q.id', $quizId)
            ->first(['q.title', 'c.title as course_title', 'c.slug']);
        $lesson = DB::table('lessons')->where('academy_id', $academyId)->where('quiz_id', $quizId)->orderBy('created_at')->first(['id', 'title']);

        return (object) [
            'title' => $quiz->title ?? $lesson?->title,
            'lesson_id' => $lesson?->id,
            'course_title' => $quiz->course_title,
            'slug' => $quiz->slug,
        ];
    }
}
