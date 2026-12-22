<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * What the trainer sets on a quiz, apart from its questions: the columns, what each accepts, and how
 * they are read back. A new setting is added here and nowhere else.
 *
 * - `kind`: a quiz, or an assignment. The same thing with other words around it: an assignment is handed
 *   in by its closing, and `max_attempts` is how many times.
 * - `duration_minutes`: how long a paper stays open; null is as long as it takes.
 * - `opens_at`, `closes_at`: when a paper may be started. The trainer writes them on the academy's clock
 *   ("2026-12-22T14:00") and reads them back on it.
 * - `retry_wait_minutes`: from handing one paper in to starting the next.
 * - `shuffle_questions`, `shuffle_options`: each paper in its own order ({@see QuizPaper::write()}).
 * - `partial_credit`: part of the points for part of a MULTIPLE answer ({@see QuestionGrader::grade()}).
 * - `one_by_one`: the learner's page shows one question at a time.
 */
final class QuizSettings
{
    /** When a learner may see the right answers and the explanations ({@see QuizAttempts::canReview()}). */
    public const SHOW_ANSWERS = ['NEVER', 'AFTER_ATTEMPT', 'AFTER_DONE'];

    public const KINDS = ['QUIZ', 'ASSIGNMENT'];

    /** What a query that will be handed to {@see QuizAttempts} selects from `quizzes`. */
    public const COLUMNS = [
        'id', 'course_id', 'kind', 'title', 'pass_mark', 'max_attempts', 'show_answers', 'duration_minutes', 'opens_at',
        'closes_at', 'retry_wait_minutes', 'shuffle_questions', 'shuffle_options', 'partial_credit', 'one_by_one',
    ];

    private const MOMENT = 'Y-m-d\TH:i';

    private const MOMENTS = ['opens_at', 'closes_at'];

    private const SWITCHES = ['shuffle_questions', 'shuffle_options', 'partial_credit', 'one_by_one'];

    private const NUMBERS = ['max_attempts', 'duration_minutes', 'retry_wait_minutes'];

    /** @return array<string, list<mixed>> */
    public static function rules(): array
    {
        return [
            'kind' => ['sometimes', 'in:'.implode(',', self::KINDS)],
            'title' => ['sometimes', 'nullable', 'string', 'max:255'],
            'pass_mark' => ['sometimes', 'integer', 'min:0', 'max:100'],
            'max_attempts' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:100'],
            'show_answers' => ['sometimes', 'in:'.implode(',', self::SHOW_ANSWERS)],
            'duration_minutes' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:1440'],
            'retry_wait_minutes' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:43200'],
            ...array_fill_keys(self::MOMENTS, ['sometimes', 'nullable', 'date_format:'.self::MOMENT]),
            ...array_fill_keys(self::SWITCHES, ['sometimes', 'boolean']),
        ];
    }

    /**
     * The columns a request sets: only what was sent, so a page that does not know a setting leaves it.
     *
     * @param  array<string,mixed>  $data  validated by {@see rules()}
     * @param  object|null  $quiz  the row they change; null for a new quiz
     * @return array<string,mixed>
     */
    public static function columns(string $academyId, array $data, ?object $quiz = null): array
    {
        $columns = array_intersect_key($data, self::rules());
        foreach (self::MOMENTS as $field) {
            if (isset($columns[$field])) {
                $columns[$field] = Carbon::createFromFormat('!'.self::MOMENT, $columns[$field], self::clock($academyId))->utc()->toIso8601String();
            }
        }

        // One of the two may be on the quiz already.
        [$opens, $closes] = array_map(
            fn (string $field): ?Carbon => self::moment(array_key_exists($field, $columns) ? $columns[$field] : ($quiz->{$field} ?? null)),
            self::MOMENTS,
        );
        if ($opens !== null && $closes !== null && $closes->lessThanOrEqualTo($opens)) {
            throw ValidationException::withMessages(['closes_at' => ['The quiz must close after it opens.']]);
        }

        return $columns;
    }

    /** As the trainer's editor reads it. @return array<string,mixed> */
    public static function present(string $academyId, object $quiz): array
    {
        $settings = [];
        foreach (self::MOMENTS as $field) {
            $settings[$field] = self::moment($quiz->{$field})?->setTimezone(self::clock($academyId))->format(self::MOMENT);
        }
        foreach (self::SWITCHES as $field) {
            $settings[$field] = (bool) $quiz->{$field};
        }
        foreach (self::NUMBERS as $field) {
            $settings[$field] = $quiz->{$field} !== null ? (int) $quiz->{$field} : null;
        }

        return [
            'id' => (string) $quiz->id,
            'course_id' => (string) $quiz->course_id,
            'kind' => (string) $quiz->kind,
            'title' => $quiz->title,
            'pass_mark' => (int) $quiz->pass_mark,
            'show_answers' => (string) $quiz->show_answers,
        ] + $settings;
    }

    /** A moment out of the database, or none. */
    public static function moment(?string $value): ?Carbon
    {
        return $value === null ? null : Carbon::parse($value)->utc();
    }

    private static function clock(string $academyId): string
    {
        return (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC');
    }
}
