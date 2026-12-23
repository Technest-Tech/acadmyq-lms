<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use App\Support\LmsMedia;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * The paper: a quiz as one learner was given it, kept on their attempt (`quiz_attempts.paper`).
 *
 * It holds everything marking and review need, right answers included, so it NEVER leaves the server
 * as it is: {@see forLearner()} is what may be sent.
 *
 * Shape: `{pass_mark, minutes, questions: [{id, prompt, type, points, explanation, media, partial?,
 * options: [{id, text, media, correct}], …}]}`, in the order it was shown. `minutes` is the time it was
 * given (null for none), `partial` that part of the answer earns part of the points, `media` a stored
 * file `{id, kind, key}` or null. A type without options adds what {@see QuestionGrader::onPaper()}
 * says. A paper from before a key existed does not have it.
 */
final class QuizPaper
{
    /**
     * "This quiz has something to answer", as a SQL condition. A quiz without questions is not ready:
     * it cannot be opened, sold on, or stand between a learner and the end of the course. Questions it
     * would draw from the bank count as its own ({@see QuizDraws}).
     *
     * @param  string  $quizId  the column holding the quiz id in the surrounding query
     */
    public static function readySql(string $quizId): string
    {
        return "(exists (select 1 from quiz_questions ready_q where ready_q.quiz_id = {$quizId} and ready_q.archived_at is null)"
            .' or '.QuizDraws::readySql($quizId).')';
    }

    /**
     * How many questions a paper of each quiz would ask now: its own, and what it would draw.
     *
     * @param  list<string>  $quizIds
     * @return array<string,int>
     */
    public static function questionCounts(array $quizIds): array
    {
        if ($quizIds === []) {
            return [];
        }
        $counts = DB::table('quiz_questions')
            ->whereIn('quiz_id', $quizIds)
            ->whereNull('archived_at')
            ->groupBy('quiz_id')
            ->selectRaw('quiz_id, count(*) as n')
            ->pluck('n', 'quiz_id')
            ->map(fn ($n): int => (int) $n)
            ->all();
        foreach (QuizDraws::expected($quizIds) as $quizId => $drawn) {
            $counts[$quizId] = ($counts[$quizId] ?? 0) + $drawn;
        }

        return array_filter($counts);
    }

    /**
     * The quiz's own questions as they stand now.
     *
     * @return list<array<string,mixed>>
     */
    public static function questions(string $academyId, string $quizId): array
    {
        return self::read($academyId, DB::table('quiz_questions')->where('quiz_id', $quizId)
            ->whereNull('archived_at')->orderBy('position')->orderBy('created_at'));
    }

    /**
     * Questions with their options, their files and their `spec` ({@see QuestionGrader}), in the order
     * the query gives them.
     *
     * @param  Builder  $questions  over `quiz_questions`: which ones, and in what order
     * @param  list<string>  $with  columns to carry beside what every question has
     * @return list<array<string,mixed>>
     */
    public static function read(string $academyId, Builder $questions, array $with = []): array
    {
        $questions = $questions->where('academy_id', $academyId)
            ->get(['id', 'prompt', 'type', 'points', 'explanation', 'spec', 'media_asset_id', ...$with]);

        $options = DB::table('quiz_options')
            ->where('academy_id', $academyId)
            ->whereIn('question_id', $questions->pluck('id'))
            ->whereNull('archived_at')
            ->orderBy('position')
            ->get(['id', 'question_id', 'text', 'is_correct', 'media_asset_id'])
            ->groupBy('question_id');

        $files = $questions->concat($options->flatten())->pluck('media_asset_id')->filter()->unique();
        $media = $files->isEmpty() ? collect() : DB::table('media_assets')
            ->where('academy_id', $academyId)->whereIn('id', $files)
            ->get(['id', 'kind', 'storage_key'])
            ->mapWithKeys(fn (object $m): array => [(string) $m->id => [
                'id' => (string) $m->id, 'kind' => (string) $m->kind, 'key' => (string) $m->storage_key,
            ]]);

        return $questions->map(fn (object $q): array => [
            'id' => (string) $q->id,
            'prompt' => (string) $q->prompt,
            'type' => (string) $q->type,
            'points' => (int) $q->points,
            'explanation' => $q->explanation,
            'spec' => $q->spec === null ? null : json_decode((string) $q->spec, true, 512, JSON_THROW_ON_ERROR),
            'media' => $media[$q->media_asset_id] ?? null,
            'options' => ($options[$q->id] ?? collect())->map(fn (object $o): array => [
                'id' => (string) $o->id,
                'text' => (string) $o->text,
                'media' => $media[$o->media_asset_id] ?? null,
                'correct' => (bool) $o->is_correct,
            ])->values()->all(),
        ] + array_intersect_key((array) $q, array_flip($with)))->all();
    }

    /**
     * A new paper for this quiz: its own questions, then the ones it draws from the bank for this paper
     * alone. From here on the paper holds them, so nothing done to the bank changes it.
     *
     * @param  object  $quiz  its `quizzes` row
     * @return array{pass_mark: int, minutes: ?int, questions: list<array<string,mixed>>}
     */
    public static function write(string $academyId, object $quiz): array
    {
        $questions = array_map(function (array $question) use ($quiz): array {
            $question = array_diff_key($question, ['spec' => 0]) + QuestionGrader::onPaper($question['type'], $question['spec']);
            if ($quiz->partial_credit && QuestionGrader::isDivisible($question['type'])) {
                $question['partial'] = true;
            }
            // "True" before "False" is how it is read; nothing is hidden by turning it round.
            if ($quiz->shuffle_options && $question['type'] !== 'TRUE_FALSE') {
                shuffle($question['options']);
            }

            return $question;
        }, [...self::questions($academyId, (string) $quiz->id), ...QuizDraws::pick($academyId, (string) $quiz->id)]);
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
            'media' => self::media($q['media'] ?? null),
            'options' => array_map(fn (array $o): array => [
                'id' => $o['id'], 'text' => $o['text'], 'media' => self::media($o['media'] ?? null),
            ], $q['options']),
        ] + QuestionGrader::shown($q), $paper['questions']);
    }

    /**
     * A file as a page can show it: a link that works for a few hours, not the place it is kept.
     *
     * @param  array{id: string, kind: string, key: string}|null  $media
     * @return array{id: string, kind: string, url: string}|null
     */
    public static function media(?array $media): ?array
    {
        return $media === null ? null : ['id' => $media['id'], 'kind' => $media['kind'], 'url' => LmsMedia::objectUrl($media['key'])];
    }

    /**
     * The files a paper shows, to be named beside the attempt so none is removed while it is kept.
     *
     * @param  array<string,mixed>  $paper
     * @return list<string>
     */
    public static function mediaIds(array $paper): array
    {
        $files = [];
        foreach ($paper['questions'] as $question) {
            $files[] = $question['media']['id'] ?? null;
            foreach ($question['options'] as $option) {
                $files[] = $option['media']['id'] ?? null;
            }
        }

        return array_values(array_unique(array_filter($files)));
    }
}
