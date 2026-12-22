<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

/**
 * What the trainer sets on a quiz, apart from its questions: the columns, what each accepts, and how
 * they are read back. A new setting is added here and nowhere else.
 */
final class QuizSettings
{
    /** When a learner may see the right answers and the explanations ({@see QuizAttempts::canReview()}). */
    public const SHOW_ANSWERS = ['NEVER', 'AFTER_ATTEMPT', 'AFTER_DONE'];

    /** What a query that will be handed to {@see QuizAttempts} selects from `quizzes`. */
    public const COLUMNS = ['id', 'course_id', 'title', 'pass_mark', 'max_attempts', 'show_answers'];

    /** @return array<string, list<mixed>> */
    public static function rules(): array
    {
        return [
            'title' => ['sometimes', 'nullable', 'string', 'max:255'],
            'pass_mark' => ['sometimes', 'integer', 'min:0', 'max:100'],
            'max_attempts' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:100'],
            'show_answers' => ['sometimes', 'in:'.implode(',', self::SHOW_ANSWERS)],
        ];
    }

    /**
     * The columns a request sets: only what was sent, so a page that does not know a setting leaves it.
     *
     * @param  array<string,mixed>  $data  validated by {@see rules()}
     * @return array<string,mixed>
     */
    public static function columns(array $data): array
    {
        return array_intersect_key($data, self::rules());
    }

    /** As the trainer's editor reads it. @return array<string,mixed> */
    public static function present(object $quiz): array
    {
        return [
            'id' => (string) $quiz->id,
            'course_id' => (string) $quiz->course_id,
            'title' => $quiz->title,
            'pass_mark' => (int) $quiz->pass_mark,
            'max_attempts' => $quiz->max_attempts !== null ? (int) $quiz->max_attempts : null,
            'show_answers' => (string) $quiz->show_answers,
        ];
    }
}
