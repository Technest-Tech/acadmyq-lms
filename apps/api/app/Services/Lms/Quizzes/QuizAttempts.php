<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use App\Services\Lms\CourseCompletion;
use App\Support\Lms\Refusal;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * One learner sitting one quiz (docs/lms/v1 V1-11).
 *
 * start → answers are kept as they are given → submit. An attempt is a `quiz_attempts` row from the
 * moment it is opened, with its own paper ({@see QuizPaper}); it is open while `submitted_at` is null,
 * and only a handed-in one counts against the limit. There is one open attempt per learner and quiz:
 * another device goes on with the same one.
 *
 * Everything here runs inside the request's transaction. {@see lock()} makes one learner's requests on
 * one quiz wait for each other, so a count that decides something is never read beside a write.
 */
final class QuizAttempts
{
    /** How many of a learner's own attempts their page lists. */
    private const HISTORY = 20;

    /**
     * Where this learner stands with the quiz, and the paper they have open.
     *
     * @param  object  $quiz  a row with {@see QuizSettings::COLUMNS}
     * @return array{quiz: array<string,mixed>, attempt: ?array<string,mixed>, attempts: list<array<string,mixed>>}
     */
    public static function state(string $academyId, string $learnerId, object $quiz): array
    {
        $open = self::open($academyId, $learnerId, (string) $quiz->id);
        $count = QuizPaper::questionCounts([(string) $quiz->id])[(string) $quiz->id] ?? 0;
        $standing = self::standing($academyId, $learnerId, $quiz);

        return [
            'quiz' => [
                'id' => (string) $quiz->id,
                'title' => $quiz->title,
                'pass_mark' => (int) $quiz->pass_mark,
                'question_count' => $count,
            ] + $standing + [
                'can_start' => $open !== null || ($count > 0 && $standing['attempts_left'] !== 0),
                'can_review' => $open === null && self::canReview($quiz, $standing),
            ],
            'attempt' => $open === null ? null : self::present($academyId, $open),
            'attempts' => self::history($academyId, $learnerId, (string) $quiz->id),
        ];
    }

    /**
     * Open a paper, or the one that is already open.
     *
     * @return array<string,mixed> the attempt as the learner is shown it
     */
    public static function start(string $academyId, string $learnerId, object $quiz): array
    {
        self::lock($learnerId, (string) $quiz->id);

        $open = self::open($academyId, $learnerId, (string) $quiz->id);
        if ($open !== null) {
            return self::present($academyId, $open);
        }
        if (self::standing($academyId, $learnerId, $quiz)['attempts_left'] === 0) {
            Refusal::because('quiz_attempts_used', 'You have used all your attempts for this quiz.');
        }

        $paper = QuizPaper::write($academyId, $quiz);
        if ($paper['questions'] === []) {
            Refusal::because('quiz_empty', 'This quiz has no questions yet.');
        }

        // In the order they are made, so two attempts handed in within a second still have a newer one.
        $id = (string) Str::uuid7();
        DB::table('quiz_attempts')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'learner_id' => $learnerId,
            'quiz_id' => $quiz->id,
            'paper' => json_encode($paper, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
        ]);

        return self::present($academyId, DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $id)->first());
    }

    /**
     * Keep what the learner has answered so far.
     *
     * @param  list<array{question_id: string, selected_option_ids?: list<string>}>  $answers
     */
    public static function save(string $academyId, string $learnerId, object $quiz, ?string $attemptId, array $answers): void
    {
        self::lock($learnerId, (string) $quiz->id);

        $attempt = self::find($academyId, $learnerId, $quiz, $attemptId);
        if ($attempt->submitted_at !== null) {
            Refusal::because('quiz_attempt_closed', 'This attempt has already been handed in.');
        }
        self::write($academyId, $attempt, $answers);
    }

    /**
     * Hand the paper in: what was kept, with whatever this last request adds to it.
     *
     * Sending an attempt that is already in (its answer was lost on the way) gives the same result
     * again and changes nothing.
     *
     * @param  list<array{question_id: string, selected_option_ids?: list<string>}>  $answers
     * @return array<string,mixed>
     */
    public static function submit(string $academyId, string $learnerId, object $quiz, ?string $attemptId, array $answers): array
    {
        self::lock($learnerId, (string) $quiz->id);

        $attempt = self::find($academyId, $learnerId, $quiz, $attemptId);
        $certificate = null;
        if ($attempt->submitted_at === null) {
            self::write($academyId, $attempt, $answers);
            $certificate = self::close($academyId, $attempt);
            $attempt = DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $attempt->id)->first();
        }
        $standing = self::standing($academyId, $learnerId, $quiz);

        return [
            'attempt_id' => (string) $attempt->id,
            'score' => (int) $attempt->score,
            'passed' => (bool) $attempt->passed,
            'attempts_used' => $standing['attempts_used'],
            'attempts_left' => $standing['attempts_left'],
            'max_attempts' => $standing['max_attempts'],
            'can_start' => $standing['attempts_left'] !== 0
                && (QuizPaper::questionCounts([(string) $quiz->id])[(string) $quiz->id] ?? 0) > 0,
            'can_review' => self::canReview($quiz, $standing),
            'certificate' => $certificate !== null ? ['serial' => (string) $certificate->serial] : null,
        ];
    }

    /**
     * One of the learner's own papers with its right answers, if the trainer shows them by now.
     *
     * @return array<string,mixed>
     */
    public static function review(string $academyId, string $learnerId, object $quiz, string $attemptId): array
    {
        $attempt = DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quiz->id)
            ->where('id', $attemptId)->whereNotNull('submitted_at')
            ->first();
        abort_if($attempt === null, 404, 'Attempt not found.');

        // Never beside a paper that is open: it would be read into it.
        if (self::open($academyId, $learnerId, (string) $quiz->id) !== null
            || ! self::canReview($quiz, self::standing($academyId, $learnerId, $quiz))) {
            Refusal::because('quiz_answers_hidden', 'The answers to this quiz are not shown.', 403);
        }

        return QuizReview::present($academyId, $attempt);
    }

    /**
     * Give this learner one more try than the quiz allows.
     *
     * @return array<string,mixed> where they stand now
     */
    public static function giveExtra(string $academyId, string $learnerId, object $quiz): array
    {
        self::lock($learnerId, (string) $quiz->id);
        DB::table('quiz_extra_attempts')->upsert(
            [['academy_id' => $academyId, 'quiz_id' => $quiz->id, 'learner_id' => $learnerId, 'extra' => 1]],
            ['quiz_id', 'learner_id'],
            ['extra' => DB::raw('quiz_extra_attempts.extra + 1'), 'updated_at' => now()],
        );

        return self::standing($academyId, $learnerId, $quiz);
    }

    /**
     * The quizzes this learner has handed a paper in for, last one first: for the trainer's window on
     * them.
     *
     * @return list<array<string,mixed>>
     */
    public static function ofLearner(string $academyId, string $learnerId): array
    {
        $columns = array_map(fn (string $c): string => "q.{$c}", QuizSettings::COLUMNS);

        return DB::table('quizzes as q')
            ->join('courses as c', 'c.id', '=', 'q.course_id')
            ->where('q.academy_id', $academyId)
            ->whereNull('c.deleted_at')
            ->joinSub(
                DB::table('quiz_attempts')->where('academy_id', $academyId)->where('learner_id', $learnerId)
                    ->whereNotNull('submitted_at')->groupBy('quiz_id')->selectRaw('quiz_id, max(submitted_at) as last_at'),
                'a', 'a.quiz_id', '=', 'q.id',
            )
            ->orderByDesc('a.last_at')
            ->get([...$columns, 'c.title as course_title',
                DB::raw('(select l.title from lessons l where l.quiz_id = q.id order by l.created_at limit 1) as lesson_title')])
            ->map(fn (object $quiz): array => [
                'id' => (string) $quiz->id,
                'title' => $quiz->title ?? $quiz->lesson_title,
                'course_title' => (string) $quiz->course_title,
                'attempts' => self::history($academyId, $learnerId, (string) $quiz->id),
            ] + self::standing($academyId, $learnerId, $quiz))
            ->all();
    }

    /** Has this learner ever passed it? A weaker attempt later does not take that back. */
    public static function hasPassed(string $academyId, string $learnerId, string $quizId): bool
    {
        return DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quizId)
            ->where('passed', true)
            ->exists();
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** One request at a time for this learner on this quiz, until the caller's transaction ends. */
    private static function lock(string $learnerId, string $quizId): void
    {
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ["lms:quiz:{$quizId}:{$learnerId}"]);
    }

    /**
     * May the right answers be seen by a learner who stands here? Read from the quiz as it is now, so the
     * trainer can open or close them for papers already handed in.
     *
     * @param  array{attempts_used: int, attempts_left: ?int, passed: bool}  $standing
     */
    private static function canReview(object $quiz, array $standing): bool
    {
        return $standing['attempts_used'] > 0 && match ((string) $quiz->show_answers) {
            'AFTER_ATTEMPT' => true,
            'AFTER_DONE' => $standing['passed'] || $standing['attempts_left'] === 0,
            default => false,
        };
    }

    /** @return list<array<string,mixed>> the learner's own attempts, newest first */
    private static function history(string $academyId, string $learnerId, string $quizId): array
    {
        return DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quizId)
            ->whereNotNull('submitted_at')
            ->orderByDesc('submitted_at')->orderByDesc('id')
            ->limit(self::HISTORY)
            ->get(['id', 'score', 'passed', 'submitted_at', DB::raw('paper is not null as has_paper')])
            ->map(fn (object $a): array => QuizReview::line($a))->all();
    }

    /**
     * What is behind this learner and what is left to them. `max_attempts` is theirs: the quiz's limit
     * and any extra tries they were given.
     *
     * @return array{attempts_used: int, attempts_left: ?int, max_attempts: ?int, passed: bool, best_score: ?int}
     */
    public static function standing(string $academyId, string $learnerId, object $quiz): array
    {
        $done = DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quiz->id)
            ->whereNotNull('submitted_at')
            ->selectRaw('count(*) as used, coalesce(bool_or(passed), false) as passed, max(score) as best')
            ->first();
        $max = $quiz->max_attempts === null ? null : (int) $quiz->max_attempts + (int) DB::table('quiz_extra_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quiz->id)
            ->value('extra');

        return [
            'attempts_used' => (int) $done->used,
            'attempts_left' => $max === null ? null : max(0, $max - (int) $done->used),
            'max_attempts' => $max,
            'passed' => (bool) $done->passed,
            'best_score' => $done->best !== null ? (int) $done->best : null,
        ];
    }

    private static function open(string $academyId, string $learnerId, string $quizId): ?object
    {
        return DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quizId)
            ->whereNull('submitted_at')
            ->first();
    }

    /** The attempt this page says it is writing, or word that it has to open the quiz again. */
    private static function find(string $academyId, string $learnerId, object $quiz, ?string $attemptId): object
    {
        $attempt = $attemptId === null ? null : DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quiz->id)
            ->where('id', $attemptId)
            ->first();
        if ($attempt === null) {
            self::changed();
        }

        return $attempt;
    }

    /** An older page, or a paper that is no longer there. Nothing was written, so nothing is used up. */
    private static function changed(): never
    {
        Refusal::because('quiz_changed', 'This quiz was updated while you were answering it. Open it again to see the new questions.');
    }

    /** @param list<array{question_id: string, selected_option_ids?: list<string>}> $answers */
    private static function write(string $academyId, object $attempt, array $answers): void
    {
        $questions = array_column(self::paper($attempt)['questions'], null, 'id');
        $rows = [];
        foreach ($answers as $answer) {
            $question = $questions[strtolower((string) $answer['question_id'])] ?? self::changed();
            $rows[$question['id']] = [
                'academy_id' => $academyId,
                'attempt_id' => $attempt->id,
                'question_id' => $question['id'],
                'selected_option_ids' => json_encode(QuestionGrader::clean($question, $answer)['selected_option_ids']),
            ];
        }
        if ($rows !== []) {
            DB::table('quiz_answers')->upsert(array_values($rows), ['attempt_id', 'question_id'], ['selected_option_ids']);
        }
    }

    /** Mark the paper and close it. A pass finishes its lesson, and may finish the course. */
    private static function close(string $academyId, object $attempt): ?object
    {
        $paper = self::paper($attempt);
        $answers = self::answers($academyId, (string) $attempt->id);

        $total = 0;
        $earned = 0.0;
        $rows = [];
        foreach ($paper['questions'] as $question) {
            $answer = $answers[$question['id']] ?? QuestionGrader::clean($question, []);
            $mark = QuestionGrader::grade($question, $answer);
            $total += (int) $question['points'];
            $earned += $mark['points'];
            $rows[] = [
                'academy_id' => $academyId,
                'attempt_id' => $attempt->id,
                'question_id' => $question['id'],
                'selected_option_ids' => json_encode($answer['selected_option_ids']),
                'is_correct' => $mark['correct'],
                'points_earned' => $mark['points'],
            ];
        }
        // A question left empty gets its row too: it was asked, and it counts in the trainer's numbers.
        DB::table('quiz_answers')->upsert($rows, ['attempt_id', 'question_id'], ['is_correct', 'points_earned']);

        $score = $total > 0 ? (int) round(100 * $earned / $total) : 0;
        $passed = $score >= $paper['pass_mark'];
        DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $attempt->id)
            ->update(['score' => $score, 'passed' => $passed, 'submitted_at' => now()]);

        return $passed ? CourseCompletion::quizPassed($academyId, (string) $attempt->learner_id, (string) $attempt->quiz_id) : null;
    }

    /** @return array{pass_mark: int, questions: list<array<string,mixed>>} */
    private static function paper(object $attempt): array
    {
        return json_decode((string) $attempt->paper, true, 512, JSON_THROW_ON_ERROR);
    }

    /** @return array<string, array{selected_option_ids: list<string>}> by question */
    private static function answers(string $academyId, string $attemptId): array
    {
        return DB::table('quiz_answers')
            ->where('academy_id', $academyId)->where('attempt_id', $attemptId)
            ->get(['question_id', 'selected_option_ids'])
            ->mapWithKeys(fn (object $a): array => [
                (string) $a->question_id => ['selected_option_ids' => json_decode((string) $a->selected_option_ids, true) ?: []],
            ])->all();
    }

    /** @return array<string,mixed> */
    private static function present(string $academyId, object $attempt): array
    {
        return [
            'id' => (string) $attempt->id,
            'started_at' => Carbon::parse($attempt->started_at)->utc()->toIso8601String(),
            'questions' => QuizPaper::forLearner(self::paper($attempt)),
            // An object even when it is empty: it is read by question id.
            'answers' => (object) self::answers($academyId, (string) $attempt->id),
        ];
    }
}
