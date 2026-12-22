<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Support\Facades\DB;

/**
 * The paper: a quiz as one learner was given it, kept on their attempt (`quiz_attempts.paper`).
 *
 * It holds everything marking and review need, right answers included, so it NEVER leaves the server
 * as it is: {@see forLearner()} is what may be sent.
 *
 * Shape: `{pass_mark, minutes, questions: [{id, prompt, type, points, explanation, partial?, options:
 * [{id, text, correct}]}]}`, in the order it was shown. `minutes` is the time it was given (null for
 * none), `partial` that part of the answer earns part of the points.
 */
final class QuizPaper
{
    /**
     * "This quiz has something to answer", as a SQL condition. A quiz without questions is not ready:
     * it cannot be opened, sold on, or stand between a learner and the end of the course.
     *
     * @param  string  $quizId  the column holding the quiz id in the surrounding query
     */
    public static function readySql(string $quizId): string
    {
        return "exists (select 1 from quiz_questions ready_q where ready_q.quiz_id = {$quizId} and ready_q.archived_at is null)";
    }

    /**
     * How many questions each quiz asks now.
     *
     * @param  list<string>  $quizIds
     * @return array<string,int>
     */
    public static function questionCounts(array $quizIds): array
    {
        return $quizIds === [] ? [] : DB::table('quiz_questions')
            ->whereIn('quiz_id', $quizIds)
            ->whereNull('archived_at')
            ->groupBy('quiz_id')
            ->selectRaw('quiz_id, count(*) as n')
            ->pluck('n', 'quiz_id')
            ->map(fn ($n): int => (int) $n)
            ->all();
    }

    /**
     * The quiz's questions as they stand now, with their options.
     *
     * @return list<array{id: string, prompt: string, type: string, points: int, explanation: ?string, options: list<array{id: string, text: string, correct: bool}>}>
     */
    public static function questions(string $academyId, string $quizId): array
    {
        $questions = DB::table('quiz_questions')
            ->where('academy_id', $academyId)
            ->where('quiz_id', $quizId)
            ->whereNull('archived_at')
            ->orderBy('position')->orderBy('created_at')
            ->get(['id', 'prompt', 'type', 'points', 'explanation']);

        $options = DB::table('quiz_options')
            ->where('academy_id', $academyId)
            ->whereIn('question_id', $questions->pluck('id'))
            ->whereNull('archived_at')
            ->orderBy('position')
            ->get(['id', 'question_id', 'text', 'is_correct'])
            ->groupBy('question_id');

        return $questions->map(fn (object $q): array => [
            'id' => (string) $q->id,
            'prompt' => (string) $q->prompt,
            'type' => (string) $q->type,
            'points' => (int) $q->points,
            'explanation' => $q->explanation,
            'options' => ($options[$q->id] ?? collect())->map(fn (object $o): array => [
                'id' => (string) $o->id,
                'text' => (string) $o->text,
                'correct' => (bool) $o->is_correct,
            ])->values()->all(),
        ])->all();
    }

    /**
     * A new paper for this quiz.
     *
     * @param  object  $quiz  its `quizzes` row
     * @return array{pass_mark: int, minutes: ?int, questions: list<array<string,mixed>>}
     */
    public static function write(string $academyId, object $quiz): array
    {
        $questions = array_map(function (array $question) use ($quiz): array {
            if ($quiz->partial_credit && $question['type'] === 'MULTIPLE') {
                $question['partial'] = true;
            }
            // "True" before "False" is how it is read; nothing is hidden by turning it round.
            if ($quiz->shuffle_options && $question['type'] !== 'TRUE_FALSE') {
                shuffle($question['options']);
            }

            return $question;
        }, self::questions($academyId, (string) $quiz->id));
        if ($quiz->shuffle_questions) {
            shuffle($questions);
        }

        return [
            'pass_mark' => (int) $quiz->pass_mark,
            'minutes' => $quiz->duration_minutes !== null ? (int) $quiz->duration_minutes : null,
            'questions' => $questions,
        ];
    }

    /**
     * What the learner is shown of it. Built key by key: something added to the paper later does not
     * reach them by itself.
     *
     * @param  array<string,mixed>  $paper
     * @return list<array<string,mixed>>
     */
    public static function forLearner(array $paper): array
    {
        return array_map(fn (array $q): array => [
            'id' => $q['id'],
            'prompt' => $q['prompt'],
            'type' => $q['type'],
            'points' => $q['points'],
            'options' => array_map(fn (array $o): array => ['id' => $o['id'], 'text' => $o['text']], $q['options']),
        ], $paper['questions']);
    }
}
