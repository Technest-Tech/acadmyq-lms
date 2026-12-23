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
 *
 * One question is written by {@see write()}, for a quiz and for the bank alike.
 */
final class QuizQuestions
{
    /** The validation of `questions` in a save. {@see check()} is the other half. @return array<string, list<mixed>> */
    public static function rules(): array
    {
        return ['questions' => ['sometimes', 'array', 'max:300']] + self::questionRules('questions.*.');
    }

    /**
     * The validation of one question, its fields named after `$at`: `questions.*.` in a list, nothing
     * for one sent alone.
     *
     * @return array<string, list<mixed>>
     */
    public static function questionRules(string $at = ''): array
    {
        $rules = [
            'id' => ['sometimes', 'nullable', 'uuid', 'distinct'],
            'prompt' => ['required', 'string', 'max:2000'],
            'type' => ['required', 'in:'.implode(',', QuestionGrader::TYPES)],
            'points' => ['sometimes', 'integer', 'min:1', 'max:100'],
            'explanation' => ['sometimes', 'nullable', 'string', 'max:2000'],
            // Whether there are enough of these, and of what each type needs, is QuestionGrader's to say.
            'options' => ['sometimes', 'array', 'max:10'],
            'options.*.id' => ['sometimes', 'nullable', 'uuid', 'distinct'],
            'options.*.text' => ['nullable', 'string', 'max:1000'],
            'options.*.is_correct' => ['sometimes', 'boolean'],
            'options.*.media_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'media_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'spec' => ['sometimes', 'nullable', 'array'],
            'spec.accepted' => ['sometimes', 'array', 'max:20'],
            'spec.accepted.*' => ['nullable', 'string', 'max:300'],
            'spec.value' => ['sometimes', 'nullable', 'numeric', 'between:-1000000000000,1000000000000'],
            'spec.tolerance' => ['sometimes', 'nullable', 'numeric', 'between:0,1000000000000'],
            'spec.pairs' => ['sometimes', 'array', 'max:10'],
            'spec.pairs.*' => ['array'],
            'spec.pairs.*.*' => ['nullable', 'string', 'max:500'],
            'spec.items' => ['sometimes', 'array', 'max:10'],
            'spec.items.*' => ['nullable', 'string', 'max:500'],
            'spec.kinds' => ['sometimes', 'array', 'max:3'],
            'spec.kinds.*' => ['in:'.implode(',', array_keys(QuizFiles::KINDS))],
            'spec.max_files' => ['sometimes', 'integer', 'min:1', 'max:'.QuizFiles::MAX_FILES],
            'spec.blanks' => ['sometimes', 'array', 'max:10'],
            'spec.blanks.*' => ['array'],
            'spec.blanks.*.accepted' => ['sometimes', 'array', 'max:20'],
            'spec.blanks.*.accepted.*' => ['nullable', 'string', 'max:300'],
        ];

        return array_combine(array_map(fn (string $field): string => $at.$field, array_keys($rules)), $rules);
    }

    /**
     * Refuse a list with a question that could not be marked, or with a file that could not be shown.
     *
     * @param  array<int,array<string,mixed>>  $questions
     * @param  bool  $alone  the one question was sent by itself: its fields carry no `questions.N.`
     */
    public static function check(string $academyId, array $questions, bool $alone = false): void
    {
        $field = fn (int $i, string $name): string => $alone ? $name : "questions.{$i}.{$name}";
        foreach ($questions as $i => $question) {
            $problem = QuestionGrader::problem($question);
            if ($problem !== null) {
                throw ValidationException::withMessages([$field($i, $problem[0]) => [$problem[1]]]);
            }
        }

        // Each file by the field that names it, with the kinds that field can show.
        $files = [];
        foreach ($questions as $i => $question) {
            $files[$field($i, 'media_asset_id')] = [$question['media_asset_id'] ?? null, ['IMAGE', 'AUDIO']];
            foreach ($question['options'] ?? [] as $o => $option) {
                $files[$field($i, "options.{$o}.media_asset_id")] = [$option['media_asset_id'] ?? null, ['IMAGE']];
            }
        }
        $files = array_filter($files, fn (array $file): bool => $file[0] !== null);
        $kinds = $files === [] ? [] : DB::table('media_assets')->where('academy_id', $academyId)->where('status', 'READY')
            ->whereIn('id', array_unique(array_column($files, 0)))->pluck('kind', 'id')->all();
        foreach ($files as $name => [$id, $allowed]) {
            if (! in_array($kinds[strtolower($id)] ?? null, $allowed, true)) {
                throw ValidationException::withMessages([$name => ['That file cannot be shown here. Please upload it again.']]);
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
            ->whereIn('question_id', $known->keys())->pluck('question_id', 'id')->all();

        $kept = [];
        foreach (self::inOrder($questions) as $i => $question) {
            $id = self::known($question['id'] ?? null, fn (string $id): bool => $known->has($id), "questions.{$i}.id", 'question');
            $kept[] = self::write($academyId, $question, ['quiz_id' => $quizId, 'position' => $i], $id, $options, "questions.{$i}.");
        }

        DB::table('quiz_questions')->where('academy_id', $academyId)->where('quiz_id', $quizId)
            ->whereNotIn('id', $kept)->whereNull('archived_at')->update(['archived_at' => now()]);
    }

    /**
     * Write one question with its answers: in its place when `$id` names it, a new one otherwise. Every
     * question is written here, whoever keeps it: a quiz, the bank ({@see QuizBank}) or a copy.
     *
     * An answer that comes back with its `id` is changed in its place; one that is missing is archived.
     *
     * @param  array<string,mixed>  $question  validated by {@see questionRules()} and {@see check()}
     * @param  array<string,mixed>  $columns  where it is kept: its quiz and its place there, or its category
     * @param  array<string,string>|null  $options  the answers that may be named, id → question; read here when left out
     * @param  string  $at  what its fields are called in a refusal
     * @return string its id
     */
    public static function write(string $academyId, array $question, array $columns, ?string $id = null, ?array $options = null, string $at = ''): string
    {
        $row = [
            'prompt' => trim((string) $question['prompt']),
            'type' => (string) $question['type'],
            'points' => (int) ($question['points'] ?? 1),
            'spec' => ($spec = QuestionGrader::spec($question)) === null ? null : json_encode($spec, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            'archived_at' => null,
        ] + $columns;
        // Left out by a page that does not have the field: what is there stays.
        if (array_key_exists('explanation', $question)) {
            $row['explanation'] = trim((string) $question['explanation']) ?: null;
        }
        if (array_key_exists('media_asset_id', $question)) {
            $row['media_asset_id'] = $question['media_asset_id'];
        }
        if ($id !== null) {
            DB::table('quiz_questions')->where('academy_id', $academyId)->where('id', $id)->update($row + ['updated_at' => now()]);
            $options ??= DB::table('quiz_options')->where('academy_id', $academyId)->where('question_id', $id)->pluck('question_id', 'id')->all();
        } else {
            $id = (string) Str::uuid7();
            DB::table('quiz_questions')->insert(['id' => $id, 'academy_id' => $academyId] + $row);
        }

        // A question of another type has no use for the options it may once have had.
        $asked = QuestionGrader::isChoice($row['type']) ? self::inOrder($question['options']) : [];
        $kept = [];
        foreach ($asked as $o => $option) {
            $optionId = self::known($option['id'] ?? null, fn (string $oid): bool => ($options[$oid] ?? null) === $id,
                "{$at}options.{$o}.id", 'answer');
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
            $kept[] = $optionId;
        }
        DB::table('quiz_options')->where('academy_id', $academyId)->where('question_id', $id)
            ->whereNotIn('id', $kept)->whereNull('archived_at')->update(['archived_at' => now()]);

        return $id;
    }

    /**
     * Questions as an editor reads them, right answers included. Never for a learner.
     *
     * @param  list<array<string,mixed>>  $questions  as {@see QuizPaper::read()} gives them
     * @return list<array<string,mixed>>
     */
    public static function forEditor(array $questions): array
    {
        return array_map(fn (array $q): array => [
            'media' => QuizPaper::media($q['media']),
            'options' => array_map(fn (array $o): array => [
                'id' => $o['id'], 'text' => $o['text'], 'is_correct' => $o['correct'], 'media' => QuizPaper::media($o['media']),
            ], $q['options']),
        ] + $q, $questions);
    }

    /**
     * A question that is kept somewhere, as a new one to be written somewhere else: its words, its
     * answers and its files, without the ids that tie it to where it is.
     *
     * @param  array<string,mixed>  $question  as {@see QuizPaper::read()} gives it
     * @return array<string,mixed>
     */
    public static function asNew(array $question): array
    {
        return [
            'prompt' => $question['prompt'],
            'type' => $question['type'],
            'points' => $question['points'],
            'explanation' => $question['explanation'],
            'media_asset_id' => $question['media']['id'] ?? null,
            'spec' => $question['spec'],
            'options' => array_map(fn (array $o): array => [
                'text' => $o['text'], 'is_correct' => $o['correct'], 'media_asset_id' => $o['media']['id'] ?? null,
            ], $question['options']),
        ];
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
