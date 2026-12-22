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

    /** Seconds an answer sent as the clock reached zero may take to arrive. */
    private const GRACE = 15;

    /**
     * Where this learner stands with the quiz, and the paper they have open.
     *
     * @param  object  $quiz  a row with {@see QuizSettings::COLUMNS}
     * @return array{quiz: array<string,mixed>, attempt: ?array<string,mixed>, attempts: list<array<string,mixed>>}
     */
    public static function state(string $academyId, string $learnerId, object $quiz): array
    {
        self::closeOverdue($academyId, $learnerId, (string) $quiz->id);
        $open = self::open($academyId, $learnerId, (string) $quiz->id);
        $count = QuizPaper::questionCounts([(string) $quiz->id])[(string) $quiz->id] ?? 0;
        $standing = self::standing($academyId, $learnerId, $quiz);
        $gate = self::gate($academyId, $learnerId, $quiz, $standing);

        return [
            'quiz' => [
                'id' => (string) $quiz->id,
                'title' => $quiz->title,
                'pass_mark' => (int) $quiz->pass_mark,
                'question_count' => $count,
                'duration_minutes' => $quiz->duration_minutes !== null ? (int) $quiz->duration_minutes : null,
                'opens_at' => QuizSettings::moment($quiz->opens_at)?->toIso8601String(),
                'closes_at' => QuizSettings::moment($quiz->closes_at)?->toIso8601String(),
                'one_by_one' => (bool) $quiz->one_by_one,
            ] + $standing + $gate + [
                'can_start' => $open !== null || ($count > 0 && $standing['attempts_left'] !== 0 && $gate['blocked'] === null),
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
        self::closeOverdue($academyId, $learnerId, (string) $quiz->id);

        $open = self::open($academyId, $learnerId, (string) $quiz->id);
        if ($open !== null) {
            return self::present($academyId, $open);
        }
        $standing = self::standing($academyId, $learnerId, $quiz);
        if ($standing['attempts_left'] === 0) {
            Refusal::because('quiz_attempts_used', 'You have used all your attempts for this quiz.');
        }
        match (self::gate($academyId, $learnerId, $quiz, $standing)['blocked']) {
            'NOT_OPEN' => Refusal::because('quiz_not_open_yet', 'This quiz has not opened yet.'),
            'CLOSED' => Refusal::because('quiz_closed', 'This quiz has closed.'),
            'WAIT' => Refusal::because('quiz_wait', 'It is too soon for another attempt.'),
            default => null,
        };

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
            'started_at' => now(),
            // With no time of its own a paper ends when the quiz closes.
            'expires_at' => $paper['minutes'] !== null ? now()->addMinutes($paper['minutes']) : $quiz->closes_at,
        ]);
        DB::table('quiz_attempt_media')->insert(array_map(
            fn (string $file): array => ['academy_id' => $academyId, 'attempt_id' => $id, 'media_asset_id' => $file],
            QuizPaper::mediaIds($paper),
        ));

        return self::present($academyId, DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $id)->first());
    }

    /**
     * Keep what the learner has answered so far.
     *
     * @param  list<array{question_id: string, selected_option_ids?: list<string>, response?: mixed}>  $answers
     */
    public static function save(string $academyId, string $learnerId, object $quiz, ?string $attemptId, array $answers): void
    {
        self::lock($learnerId, (string) $quiz->id);

        $attempt = self::find($academyId, $learnerId, $quiz, $attemptId);
        if (self::isOver($attempt) || QuizReview::timedOut($attempt)) {
            Refusal::because('quiz_time_over', 'The time for this attempt is over.');
        }
        if ($attempt->submitted_at !== null) {
            Refusal::because('quiz_attempt_closed', 'This attempt has already been handed in.');
        }
        self::write($academyId, $attempt, $answers);
    }

    /**
     * Hand the paper in: what was kept, with whatever this last request adds to it. After its time has
     * ended the request adds nothing, and what was kept is what is marked.
     *
     * Sending an attempt that is already in (its answer was lost on the way) gives the same result
     * again and changes nothing.
     *
     * @param  list<array{question_id: string, selected_option_ids?: list<string>, response?: mixed}>  $answers
     * @return array<string,mixed>
     */
    public static function submit(string $academyId, string $learnerId, object $quiz, ?string $attemptId, array $answers): array
    {
        self::lock($learnerId, (string) $quiz->id);

        $attempt = self::find($academyId, $learnerId, $quiz, $attemptId);
        $certificate = null;
        if ($attempt->submitted_at === null) {
            if (! self::isOver($attempt)) {
                self::write($academyId, $attempt, $answers);
            }
            $certificate = self::close($academyId, $attempt);
            $attempt = DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $attempt->id)->first();
        }
        $standing = self::standing($academyId, $learnerId, $quiz);
        $gate = self::gate($academyId, $learnerId, $quiz, $standing);

        return [
            'attempt_id' => (string) $attempt->id,
            'score' => (int) $attempt->score,
            'passed' => (bool) $attempt->passed,
            'timed_out' => QuizReview::timedOut($attempt),
            'attempts_used' => $standing['attempts_used'],
            'attempts_left' => $standing['attempts_left'],
            'max_attempts' => $standing['max_attempts'],
            'retry_at' => $gate['retry_at'],
            'can_start' => $standing['attempts_left'] !== 0 && $gate['blocked'] === null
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
     * Hand in, as they were kept, the papers whose time has ended. There is no job on a timer: whoever
     * reads attempts, the learner or the trainer, calls this first.
     */
    public static function closeOverdue(string $academyId, ?string $learnerId = null, ?string $quizId = null): void
    {
        $due = DB::table('quiz_attempts')
            ->where('academy_id', $academyId)
            ->whereNull('submitted_at')
            ->where('expires_at', '<=', now()->subSeconds(self::GRACE))
            ->when($learnerId !== null, fn ($q) => $q->where('learner_id', $learnerId))
            ->when($quizId !== null, fn ($q) => $q->where('quiz_id', $quizId))
            // Always in one order, so two readers never wait for each other.
            ->orderBy('learner_id')->orderBy('quiz_id')
            ->get(['id', 'learner_id', 'quiz_id']);

        foreach ($due as $row) {
            self::lock((string) $row->learner_id, (string) $row->quiz_id);
            // Its learner may have handed it in, or the trainer given it more time, while this waited.
            $attempt = DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $row->id)->first();
            if ($attempt !== null && self::isOver($attempt)) {
                self::close($academyId, $attempt);
            }
        }
    }

    /**
     * The trainer moved the quiz's closing: the open papers that end with it (they have no time of their
     * own) move too. A closing in the past ends them now.
     */
    public static function moveClosing(string $academyId, object $quiz): void
    {
        $closes = QuizSettings::moment($quiz->closes_at);
        DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('quiz_id', $quiz->id)
            ->whereNull('submitted_at')
            ->whereRaw("paper->>'minutes' is null")
            ->update(['expires_at' => $closes?->max(now())]);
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
        self::closeOverdue($academyId, $learnerId);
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
            // Nobody tries again after the closing.
            'AFTER_DONE' => $standing['passed'] || $standing['attempts_left'] === 0 || self::hasClosed($quiz),
            default => false,
        };
    }

    public static function hasClosed(object $quiz): bool
    {
        return QuizSettings::moment($quiz->closes_at)?->lessThanOrEqualTo(now()) ?? false;
    }

    /**
     * What keeps this learner from starting a paper now, tries and questions aside: the quiz's dates, or
     * the wait since their last one (`retry_at` is when that ends). `starts_in` is the seconds left to
     * whichever of them ends by itself, counted here because a device's clock may be wrong.
     *
     * @param  array{attempts_used: int, attempts_left: ?int}  $standing
     * @return array{blocked: 'NOT_OPEN'|'CLOSED'|'WAIT'|null, retry_at: ?string, starts_in: ?int}
     */
    private static function gate(string $academyId, string $learnerId, object $quiz, array $standing): array
    {
        $retry = null;
        if ($quiz->retry_wait_minutes !== null && $standing['attempts_used'] > 0 && $standing['attempts_left'] !== 0) {
            $last = DB::table('quiz_attempts')
                ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quiz->id)
                ->max('submitted_at');
            $retry = QuizSettings::moment($last)?->addMinutes((int) $quiz->retry_wait_minutes);
            $retry = $retry?->greaterThan(now()) ? $retry : null;
        }

        $opens = QuizSettings::moment($quiz->opens_at);
        $blocked = match (true) {
            self::hasClosed($quiz) => 'CLOSED',
            $opens?->greaterThan(now()) ?? false => 'NOT_OPEN',
            $retry !== null => 'WAIT',
            default => null,
        };
        $starts = ['NOT_OPEN' => $opens, 'WAIT' => $retry][$blocked] ?? null;

        return [
            'blocked' => $blocked,
            'retry_at' => $retry?->toIso8601String(),
            'starts_in' => $starts === null ? null : (int) ceil(now()->diffInSeconds($starts)),
        ];
    }

    /** Has an open paper's time ended, and the last answer had its chance to arrive? */
    private static function isOver(object $attempt): bool
    {
        return $attempt->submitted_at === null
            && (QuizSettings::moment($attempt->expires_at)?->addSeconds(self::GRACE)->lessThanOrEqualTo(now()) ?? false);
    }

    /** @return list<array<string,mixed>> the learner's own attempts, newest first */
    private static function history(string $academyId, string $learnerId, string $quizId): array
    {
        return DB::table('quiz_attempts')
            ->where('academy_id', $academyId)->where('learner_id', $learnerId)->where('quiz_id', $quizId)
            ->whereNotNull('submitted_at')
            ->orderByDesc('submitted_at')->orderByDesc('id')
            ->limit(self::HISTORY)
            ->get(['id', 'score', 'passed', 'submitted_at', 'expires_at', DB::raw('paper is not null as has_paper')])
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

    /** @param list<array{question_id: string, selected_option_ids?: list<string>, response?: mixed}> $answers */
    private static function write(string $academyId, object $attempt, array $answers): void
    {
        $questions = array_column(self::paper($attempt)['questions'], null, 'id');
        $rows = [];
        foreach ($answers as $answer) {
            $question = $questions[strtolower((string) $answer['question_id'])] ?? self::changed();
            $rows[$question['id']] = self::row($academyId, $attempt, $question, QuestionGrader::clean($question, $answer));
        }
        if ($rows !== []) {
            DB::table('quiz_answers')->upsert(array_values($rows), ['attempt_id', 'question_id'], ['selected_option_ids', 'response']);
        }
    }

    /** @return array<string,mixed> an answer as `quiz_answers` holds it */
    private static function row(string $academyId, object $attempt, array $question, array $answer): array
    {
        return [
            'academy_id' => $academyId,
            'attempt_id' => $attempt->id,
            'question_id' => $question['id'],
            'selected_option_ids' => json_encode($answer['selected_option_ids'], JSON_THROW_ON_ERROR),
            'response' => $answer['response'] === null ? null : json_encode($answer['response'], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
        ];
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
            $rows[] = self::row($academyId, $attempt, $question, $answer) + [
                'is_correct' => $mark['correct'],
                'points_earned' => $mark['points'],
            ];
        }
        // A question left empty gets its row too: it was asked, and it counts in the trainer's numbers.
        DB::table('quiz_answers')->upsert($rows, ['attempt_id', 'question_id'], ['is_correct', 'points_earned']);

        $score = $total > 0 ? (int) round(100 * $earned / $total) : 0;
        $passed = $score >= $paper['pass_mark'];
        DB::table('quiz_attempts')->where('academy_id', $academyId)->where('id', $attempt->id)
            ->update([
                'score' => $score,
                'passed' => $passed,
                // It ended when its time did, whenever this is.
                'submitted_at' => QuizSettings::moment($attempt->expires_at)?->min(now()) ?? now(),
            ]);

        return $passed ? CourseCompletion::quizPassed($academyId, (string) $attempt->learner_id, (string) $attempt->quiz_id) : null;
    }

    /** @return array{pass_mark: int, questions: list<array<string,mixed>>} */
    private static function paper(object $attempt): array
    {
        return json_decode((string) $attempt->paper, true, 512, JSON_THROW_ON_ERROR);
    }

    /** @return array<string, array{selected_option_ids: list<string>, response: mixed}> by question */
    private static function answers(string $academyId, string $attemptId): array
    {
        return DB::table('quiz_answers')
            ->where('academy_id', $academyId)->where('attempt_id', $attemptId)
            ->get(['question_id', 'selected_option_ids', 'response'])
            ->mapWithKeys(fn (object $a): array => [(string) $a->question_id => [
                'selected_option_ids' => json_decode((string) $a->selected_option_ids, true) ?: [],
                'response' => $a->response === null ? null : json_decode((string) $a->response, true),
            ]])->all();
    }

    /** @return array<string,mixed> */
    private static function present(string $academyId, object $attempt): array
    {
        $expires = QuizSettings::moment($attempt->expires_at);

        return [
            'id' => (string) $attempt->id,
            'started_at' => Carbon::parse($attempt->started_at)->utc()->toIso8601String(),
            'expires_at' => $expires?->toIso8601String(),
            // Counted here, so a device whose clock is wrong counts down right. Rounded up: the page sends
            // the paper when this ends, and not a moment before the time does.
            'seconds_left' => $expires === null ? null : max(0, (int) ceil(now()->diffInSeconds($expires))),
            'questions' => QuizPaper::forLearner(self::paper($attempt)),
            // An object even when it is empty: it is read by question id.
            'answers' => (object) self::answers($academyId, (string) $attempt->id),
        ];
    }
}
