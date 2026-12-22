<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * The questions of a quiz as the trainer saves them: the whole list at once, in its order.
 *
 * A question or an option that comes back with its `id` is changed in its place, so what learners
 * answered stays joined to it. One that is missing from the list is archived, never deleted: papers
 * and answers still name it. One without an `id` is new.
 */
final class QuizQuestions
{
    /** The validation of `questions` in a save. {@see check()} is the other half. @return array<string, list<mixed>> */
    public static function rules(): array
    {
        return [
            'questions' => ['sometimes', 'array', 'max:300'],
            'questions.*.id' => ['sometimes', 'nullable', 'uuid', 'distinct'],
            'questions.*.prompt' => ['required', 'string', 'max:2000'],
            'questions.*.type' => ['required', 'in:'.implode(',', QuestionGrader::TYPES)],
            'questions.*.points' => ['sometimes', 'integer', 'min:1', 'max:100'],
            'questions.*.explanation' => ['sometimes', 'nullable', 'string', 'max:2000'],
            // Whether there are enough of these, and of what each type needs, is QuestionGrader's to say.
            'questions.*.options' => ['sometimes', 'array', 'max:10'],
            'questions.*.options.*.id' => ['sometimes', 'nullable', 'uuid', 'distinct'],
            'questions.*.options.*.text' => ['nullable', 'string', 'max:1000'],
            'questions.*.options.*.is_correct' => ['sometimes', 'boolean'],
            'questions.*.options.*.media_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'questions.*.media_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'questions.*.spec' => ['sometimes', 'nullable', 'array'],
            'questions.*.spec.accepted' => ['sometimes', 'array', 'max:20'],
            'questions.*.spec.accepted.*' => ['nullable', 'string', 'max:300'],
            'questions.*.spec.value' => ['sometimes', 'nullable', 'numeric', 'between:-1000000000000,1000000000000'],
            'questions.*.spec.tolerance' => ['sometimes', 'nullable', 'numeric', 'between:0,1000000000000'],
            'questions.*.spec.pairs' => ['sometimes', 'array', 'max:10'],
            'questions.*.spec.pairs.*' => ['array'],
            'questions.*.spec.pairs.*.*' => ['nullable', 'string', 'max:500'],
            'questions.*.spec.items' => ['sometimes', 'array', 'max:10'],
            'questions.*.spec.items.*' => ['nullable', 'string', 'max:500'],
            'questions.*.spec.kinds' => ['sometimes', 'array', 'max:3'],
            'questions.*.spec.kinds.*' => ['in:'.implode(',', array_keys(QuizFiles::KINDS))],
            'questions.*.spec.max_files' => ['sometimes', 'integer', 'min:1', 'max:'.QuizFiles::MAX_FILES],
            'questions.*.spec.blanks' => ['sometimes', 'array', 'max:10'],
            'questions.*.spec.blanks.*' => ['array'],
            'questions.*.spec.blanks.*.accepted' => ['sometimes', 'array', 'max:20'],
            'questions.*.spec.blanks.*.accepted.*' => ['nullable', 'string', 'max:300'],
        ];
    }

    /**
     * Refuse a list with a question that could not be marked, or with a file that could not be shown.
     *
     * @param  array<int,array<string,mixed>>  $questions
     */
    public static function check(string $academyId, array $questions): void
    {
        foreach ($questions as $i => $question) {
            $problem = QuestionGrader::problem($question);
            if ($problem !== null) {
                throw ValidationException::withMessages(["questions.{$i}.{$problem[0]}" => [$problem[1]]]);
            }
        }

        // Each file by the field that names it, with the kinds that field can show.
        $files = [];
        foreach ($questions as $i => $question) {
            $files["questions.{$i}.media_asset_id"] = [$question['media_asset_id'] ?? null, ['IMAGE', 'AUDIO']];
            foreach ($question['options'] ?? [] as $o => $option) {
                $files["questions.{$i}.options.{$o}.media_asset_id"] = [$option['media_asset_id'] ?? null, ['IMAGE']];
            }
        }
        $files = array_filter($files, fn (array $file): bool => $file[0] !== null);
        $kinds = $files === [] ? [] : DB::table('media_assets')->where('academy_id', $academyId)->where('status', 'READY')
            ->whereIn('id', array_unique(array_column($files, 0)))->pluck('kind', 'id')->all();
        foreach ($files as $field => [$id, $allowed]) {
            if (! in_array($kinds[strtolower($id)] ?? null, $allowed, true)) {
                throw ValidationException::withMessages([$field => ['That file cannot be shown here. Please upload it again.']]);
            }
        }
    }

    /**
     * Make the quiz ask exactly these questions, in this order. Call it inside a transaction.
     *
     * @param  list<array<string,mixed>>  $questions  validated by {@see rules()} and {@see check()}
     */
    public static function save(string $academyId, string $quizId, array $questions): void
    {
        // Two saves at once would each archive what the other one added.
        DB::table('quizzes')->where('academy_id', $academyId)->where('id', $quizId)->lockForUpdate()->first(['id']);

        $known = DB::table('quiz_questions')->where('academy_id', $academyId)->where('quiz_id', $quizId)->pluck('id')->flip();
        $options = DB::table('quiz_options')->where('academy_id', $academyId)
            ->whereIn('question_id', $known->keys())->pluck('question_id', 'id');

        $kept = [];
        $keptOptions = [];
        foreach (self::inOrder($questions) as $i => $question) {
            $id = self::known($question['id'] ?? null, fn (string $id): bool => $known->has($id), "questions.{$i}.id", 'question');
            $row = [
                'prompt' => trim((string) $question['prompt']),
                'type' => (string) $question['type'],
                'points' => (int) ($question['points'] ?? 1),
                'spec' => ($spec = QuestionGrader::spec($question)) === null ? null : json_encode($spec, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                'position' => $i,
                'archived_at' => null,
            ];
            // Left out by a page that does not have the field: what is there stays.
            if (array_key_exists('explanation', $question)) {
                $row['explanation'] = trim((string) $question['explanation']) ?: null;
            }
            if (array_key_exists('media_asset_id', $question)) {
                $row['media_asset_id'] = $question['media_asset_id'];
            }
            if ($id !== null) {
                DB::table('quiz_questions')->where('academy_id', $academyId)->where('id', $id)->update($row + ['updated_at' => now()]);
            } else {
                $id = (string) Str::uuid();
                DB::table('quiz_questions')->insert(['id' => $id, 'academy_id' => $academyId, 'quiz_id' => $quizId] + $row);
            }
            $kept[] = $id;

            // A question of another type has no use for the options it may once have had.
            $asked = QuestionGrader::isChoice($row['type']) ? self::inOrder($question['options']) : [];
            foreach ($asked as $o => $option) {
                $optionId = self::known($option['id'] ?? null, fn (string $oid): bool => ($options[$oid] ?? null) === $id,
                    "questions.{$i}.options.{$o}.id", 'answer');
                $optionRow = [
                    'text' => trim((string) ($option['text'] ?? '')),
                    'is_correct' => (bool) ($option['is_correct'] ?? false),
                    'position' => $o,
                    'archived_at' => null,
                ];
                if (array_key_exists('media_asset_id', $option)) {
                    $optionRow['media_asset_id'] = $option['media_asset_id'];
                }
                if ($optionId !== null) {
                    DB::table('quiz_options')->where('academy_id', $academyId)->where('id', $optionId)->update($optionRow);
                } else {
                    $optionId = (string) Str::uuid();
                    DB::table('quiz_options')->insert(['id' => $optionId, 'academy_id' => $academyId, 'question_id' => $id] + $optionRow);
                }
                $keptOptions[] = $optionId;
            }
        }

        DB::table('quiz_options')->where('academy_id', $academyId)->whereIn('question_id', $kept)
            ->whereNotIn('id', $keptOptions)->whereNull('archived_at')->update(['archived_at' => now()]);
        DB::table('quiz_questions')->where('academy_id', $academyId)->where('quiz_id', $quizId)
            ->whereNotIn('id', $kept)->whereNull('archived_at')->update(['archived_at' => now()]);
    }

    /**
     * The list as it was sent. Validation builds its answer field by field, so a list where only some
     * rows carry an `id` comes out of it with those rows first; the keys still say the real order.
     *
     * @param  array<int,mixed>  $list
     * @return list<mixed>
     */
    private static function inOrder(array $list): array
    {
        ksort($list);

        return array_values($list);
    }

    /** The id a row came back with, null for a new one. An id from anywhere else is refused. */
    private static function known(?string $id, callable $isKnown, string $field, string $what): ?string
    {
        if ($id === null) {
            return null;
        }
        $id = strtolower($id);
        if (! $isKnown($id)) {
            throw ValidationException::withMessages([$field => ["That {$what} is not part of this quiz."]]);
        }

        return $id;
    }
}
