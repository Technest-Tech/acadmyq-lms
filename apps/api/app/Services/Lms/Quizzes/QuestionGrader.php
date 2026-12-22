<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

/**
 * What a question of each type must have, and what an answer to it is worth (docs/lms/v1 V1-11).
 *
 * The ONE place that knows the types: the editor's checks, the marking of a paper and the numbers the
 * trainer reads all come from here, so a type is added once.
 *
 * A question here is the paper's shape ({@see QuizPaper}): `type`, `points`, and `options` as
 * `{id, text, correct}`.
 */
final class QuestionGrader
{
    public const TYPES = ['SINGLE', 'MULTIPLE', 'TRUE_FALSE'];

    /**
     * What keeps a question the trainer wrote from being saved: [field, message], or null.
     *
     * @param  array{type: string, options?: list<array{is_correct?: bool}>}  $question
     * @return array{0: string, 1: string}|null
     */
    public static function problem(array $question): ?array
    {
        $options = $question['options'] ?? [];
        $correct = count(array_filter($options, fn (array $o): bool => (bool) ($o['is_correct'] ?? false)));

        return match (true) {
            $question['type'] === 'MULTIPLE' && $correct < 1 => ['options', 'Mark at least one correct answer.'],
            $question['type'] === 'TRUE_FALSE' && count($options) !== 2 => ['options', 'A true/false question needs exactly two options.'],
            $question['type'] !== 'MULTIPLE' && $correct !== 1 => ['options', 'Pick exactly one correct answer.'],
            default => null,
        };
    }

    /**
     * An answer as it may be kept: only options that are really on this question, each once.
     *
     * @param  array<string,mixed>  $question
     * @param  array{selected_option_ids?: list<string>}  $answer
     * @return array{selected_option_ids: list<string>}
     */
    public static function clean(array $question, array $answer): array
    {
        $sent = array_map(fn ($id): string => strtolower((string) $id), $answer['selected_option_ids'] ?? []);

        return ['selected_option_ids' => array_values(array_intersect(array_column($question['options'], 'id'), $sent))];
    }

    /**
     * All or nothing: the chosen options must be exactly the right ones. No answer is a wrong answer.
     *
     * A MULTIPLE question marked `partial` gives a share of its points for each right choice, and a wrong
     * choice takes one share back: ticking everything earns nothing. Only the full answer is `correct`.
     *
     * @param  array<string,mixed>  $question
     * @param  array{selected_option_ids: list<string>}  $answer  as {@see clean()} leaves it
     * @return array{correct: bool, points: float}
     */
    public static function grade(array $question, array $answer): array
    {
        $right = array_column(array_filter($question['options'], fn (array $o): bool => $o['correct']), 'id');
        $chosen = $answer['selected_option_ids'];
        sort($right);
        sort($chosen);
        $correct = $right !== [] && $right === $chosen;
        $share = $correct ? 1.0 : 0.0;
        if (! $correct && $right !== [] && $question['type'] === 'MULTIPLE' && ($question['partial'] ?? false)) {
            $hits = count(array_intersect($chosen, $right));
            $share = max(0, 2 * $hits - count($chosen)) / count($right);
        }

        return ['correct' => $correct, 'points' => round($share * $question['points'], 2)];
    }
}
