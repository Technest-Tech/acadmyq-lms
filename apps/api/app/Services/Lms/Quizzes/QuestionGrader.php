<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Support\Str;

/**
 * What a question of each type must have, what the learner is shown of it, and what an answer to it is
 * worth (docs/lms/v1 V1-11).
 *
 * The ONE place that knows the types: the editor's checks, the paper, the marking and the reading of a
 * marked paper all come from here, so a type is added once.
 *
 *   type                         the trainer's `spec`                    a learner's `response`
 *   SINGLE MULTIPLE TRUE_FALSE   (none: `options`)                       (none: `selected_option_ids`)
 *   TEXT                         {accepted: [text]}                      text
 *   NUMBER                       {value, tolerance}                      the number as typed
 *   MATCH                        {pairs: [{left, right}]}                {left id: right id}
 *   ORDER                        {items: [text]} in the right order      [item id] in theirs
 *   BLANKS                       {blanks: [{accepted: [text]}]}, one     {blank id: text}
 *                                for each ___ in the prompt
 *   LONG                         (none)                                  text
 *   FILE                         {kinds, max_files}                      (none: its files, {@see QuizFiles})
 *
 * The last two are {@see MANUAL}: nothing here can say what they are worth, so a paper that has one
 * answered waits for its trainer ({@see QuizMarks}).
 *
 * On a paper ({@see QuizPaper}) the spec is spread over the question, with ids that say nothing of the
 * right answer: {@see onPaper()} writes it and {@see shown()} is the part a learner may see.
 */
final class QuestionGrader
{
    /** The types answered by picking from `options`. */
    public const CHOICE = ['SINGLE', 'MULTIPLE', 'TRUE_FALSE'];

    /** The types a person marks. */
    public const MANUAL = ['LONG', 'FILE'];

    public const TYPES = [...self::CHOICE, 'TEXT', 'NUMBER', 'MATCH', 'ORDER', 'BLANKS', ...self::MANUAL];

    /** The types with several parts, that may earn part of their points. */
    private const DIVISIBLE = ['MULTIPLE', 'MATCH', 'ORDER', 'BLANKS'];

    /** A blank in a sentence. */
    private const BLANK = '/_{3,}/';

    /** The longest answer kept for one part of a question, and for a long answer. */
    private const RESPONSE = 500;

    private const LONG_RESPONSE = 20000;

    public static function isChoice(string $type): bool
    {
        return in_array($type, self::CHOICE, true);
    }

    public static function isManual(string $type): bool
    {
        return in_array($type, self::MANUAL, true);
    }

    public static function isDivisible(string $type): bool
    {
        return in_array($type, self::DIVISIBLE, true);
    }

    // ── as the trainer writes it ─────────────────────────────────────────────

    /**
     * What is kept of the spec that was sent: only what this type reads, trimmed, with nothing empty.
     *
     * @param  array<string,mixed>  $question
     * @return array<string,mixed>|null null for the types whose answer is in their options
     */
    public static function spec(array $question): ?array
    {
        $spec = $question['spec'] ?? [];
        $texts = fn (mixed $list): array => array_values(array_filter(
            array_map(fn ($text): string => trim((string) $text), is_array($list) ? $list : []),
            fn (string $text): bool => $text !== '',
        ));

        return match ($question['type']) {
            'TEXT' => ['accepted' => $texts($spec['accepted'] ?? [])],
            'NUMBER' => [
                'value' => isset($spec['value']) ? (float) $spec['value'] : null,
                'tolerance' => (float) ($spec['tolerance'] ?? 0),
            ],
            'MATCH' => ['pairs' => array_map(fn (array $pair): array => [
                'left' => trim((string) ($pair['left'] ?? '')),
                'right' => trim((string) ($pair['right'] ?? '')),
            ], array_values($spec['pairs'] ?? []))],
            'ORDER' => ['items' => $texts($spec['items'] ?? [])],
            'BLANKS' => ['blanks' => array_map(
                fn (array $blank): array => ['accepted' => $texts($blank['accepted'] ?? [])],
                array_values($spec['blanks'] ?? []),
            )],
            'FILE' => [
                'kinds' => array_values(array_intersect(array_keys(QuizFiles::KINDS), is_array($spec['kinds'] ?? null) ? $spec['kinds'] : [])),
                'max_files' => (int) ($spec['max_files'] ?? 1),
            ],
            default => null,
        };
    }

    /**
     * What keeps a question the trainer wrote from being saved: [field, message], or null.
     *
     * @param  array<string,mixed>  $question
     * @return array{0: string, 1: string}|null
     */
    public static function problem(array $question): ?array
    {
        $type = $question['type'];
        if (self::isChoice($type)) {
            return self::choiceProblem($type, $question['options'] ?? []);
        }
        $spec = self::spec($question);

        return match (true) {
            $type === 'TEXT' && $spec['accepted'] === [] => ['spec.accepted', 'Write at least one accepted answer.'],
            $type === 'NUMBER' && $spec['value'] === null => ['spec.value', 'Write the right number.'],
            $type === 'MATCH' && ! self::matches($spec['pairs']) => ['spec.pairs', 'Matching needs at least two whole pairs, with different answers.'],
            $type === 'ORDER' && count(array_unique($spec['items'])) < 2 => ['spec.items', 'Ordering needs at least two different items.'],
            $type === 'BLANKS' && ! self::fills((string) $question['prompt'], $spec['blanks']) => ['spec.blanks', 'Mark each blank with ___ and write its accepted answers.'],
            $type === 'FILE' && $spec['kinds'] === [] => ['spec.kinds', 'Choose at least one kind of file.'],
            default => null,
        };
    }

    /** @param list<array<string,mixed>> $options @return array{0: string, 1: string}|null */
    private static function choiceProblem(string $type, array $options): ?array
    {
        $correct = count(array_filter($options, fn (array $o): bool => (bool) ($o['is_correct'] ?? false)));
        $empty = array_filter($options, fn (array $o): bool => trim((string) ($o['text'] ?? '')) === '' && ! isset($o['media_asset_id']));

        return match (true) {
            count($options) < 2 => ['options', 'A question needs at least two answers.'],
            $empty !== [] => ['options', 'Every answer needs words or a picture.'],
            $type === 'MULTIPLE' && $correct < 1 => ['options', 'Mark at least one correct answer.'],
            $type === 'TRUE_FALSE' && count($options) !== 2 => ['options', 'A true/false question needs exactly two options.'],
            $type !== 'MULTIPLE' && $correct !== 1 => ['options', 'Pick exactly one correct answer.'],
            default => null,
        };
    }

    /** @param list<array{left: string, right: string}> $pairs */
    private static function matches(array $pairs): bool
    {
        $whole = array_filter($pairs, fn (array $p): bool => $p['left'] !== '' && $p['right'] !== '');

        return count($pairs) >= 2 && count($whole) === count($pairs) && count(array_unique(array_column($pairs, 'right'))) >= 2;
    }

    /** @param list<array{accepted: list<string>}> $blanks */
    private static function fills(string $prompt, array $blanks): bool
    {
        return $blanks !== [] && count($blanks) === preg_match_all(self::BLANK, $prompt)
            && array_filter($blanks, fn (array $b): bool => $b['accepted'] === []) === [];
    }

    // ── on a paper ───────────────────────────────────────────────────────────

    /**
     * What a question of this type carries on a paper, beside what every question has.
     *
     * @param  array<string,mixed>|null  $spec  as {@see spec()} left it
     * @return array<string,mixed>
     */
    public static function onPaper(string $type, ?array $spec): array
    {
        $id = fn (): string => (string) Str::uuid();

        switch ($type) {
            case 'TEXT':
            case 'NUMBER':
            case 'FILE':
                return $spec;
            case 'MATCH':
                $pairs = array_map(fn (array $p): array => ['id' => $id(), 'left' => $p['left'], 'right_id' => $id(), 'right' => $p['right']], $spec['pairs']);
                $rights = array_map(fn (array $p): array => ['id' => $p['right_id'], 'text' => $p['right']], $pairs);
                shuffle($rights);

                return ['pairs' => $pairs, 'rights' => $rights];
            case 'ORDER':
                $items = array_map(fn (string $text): array => ['id' => $id(), 'text' => $text], $spec['items']);
                $shown = $items;
                // Left as it was given is not an answer, so it must never be the right one.
                do {
                    shuffle($shown);
                } while (array_column($shown, 'text') === array_column($items, 'text'));

                return ['items' => $shown, 'order' => array_column($items, 'id')];
            case 'BLANKS':
                return ['blanks' => array_map(fn (array $b): array => ['id' => $id(), 'accepted' => $b['accepted']], $spec['blanks'])];
            default:
                return [];
        }
    }

    /**
     * What the learner is shown of it, beside what every question shows. Built key by key: nothing that
     * says the right answer may pass.
     *
     * @param  array<string,mixed>  $question  from a paper
     * @return array<string,mixed>
     */
    public static function shown(array $question): array
    {
        $plain = fn (array $list): array => array_map(fn (array $i): array => ['id' => $i['id'], 'text' => $i['text']], $list);

        return match ($question['type']) {
            'MATCH' => [
                'lefts' => array_map(fn (array $p): array => ['id' => $p['id'], 'text' => $p['left']], $question['pairs']),
                'rights' => $plain($question['rights']),
            ],
            'ORDER' => ['items' => $plain($question['items'])],
            'BLANKS' => ['blanks' => array_map(fn (array $b): array => ['id' => $b['id']], $question['blanks'])],
            'FILE' => ['kinds' => $question['kinds'], 'max_files' => $question['max_files'], 'max_mb' => QuizFiles::MAX_MB],
            default => [],
        };
    }

    // ── answered ─────────────────────────────────────────────────────────────

    /**
     * An answer as it may be kept: only what is really on this question, each once. Anything of another
     * shape is no answer.
     *
     * @param  array<string,mixed>  $question
     * @param  array{selected_option_ids?: list<string>, response?: mixed}  $answer
     * @return array{selected_option_ids: list<string>, response: string|array<int|string,string>|null}
     */
    public static function clean(array $question, array $answer): array
    {
        $sent = array_map(fn ($id): string => strtolower((string) $id), $answer['selected_option_ids'] ?? []);
        $response = $answer['response'] ?? null;
        $text = fn (mixed $given, int $most = self::RESPONSE): ?string => is_scalar($given) && trim((string) $given) !== ''
            ? mb_substr(trim((string) $given), 0, $most) : null;
        $list = is_array($response) ? array_filter($response, is_scalar(...)) : [];

        return [
            'selected_option_ids' => array_values(array_intersect(array_column($question['options'], 'id'), $sent)),
            'response' => match ($question['type']) {
                'TEXT', 'NUMBER' => $text($response),
                'LONG' => $text($response, self::LONG_RESPONSE),
                'MATCH' => array_filter(
                    array_intersect_key($list, array_flip(array_column($question['pairs'], 'id'))),
                    fn ($right): bool => in_array($right, array_column($question['rights'], 'id'), true),
                ) ?: null,
                // Every item, each once: half an order is not one.
                'ORDER' => count($list) === count($question['order']) && array_diff($question['order'], $list) === []
                    ? array_values($list) : null,
                'BLANKS' => array_filter(
                    array_map(fn (mixed $given): ?string => $text($given), array_intersect_key($list, array_flip(array_column($question['blanks'], 'id')))),
                    // Zero is an answer.
                    fn (?string $given): bool => $given !== null,
                ) ?: null,
                default => null,
            },
        ];
    }

    /**
     * An answer that is not a choice, part by part: what each part asked, what was given, everything
     * that would have been right, and whether it was. It is what marks the answer and what the marked
     * paper shows, so the two always agree.
     *
     * @param  array<string,mixed>  $question
     * @param  string|array<int|string,string>|null  $response  as {@see clean()} leaves it
     * @return list<array{label: ?string, given: ?string, right: list<string>, correct: bool}>
     */
    public static function parts(array $question, string|array|null $response): array
    {
        $part = fn (?string $label, ?string $given, array $right, bool $correct): array => [
            'label' => $label, 'given' => $given, 'right' => $right, 'correct' => $correct,
        ];

        switch ($question['type']) {
            case 'TEXT':
                return [$part(null, $response, $question['accepted'], AnswerText::isOneOf($response, $question['accepted']))];
            case 'NUMBER':
                $number = AnswerText::number($response);

                return [$part(null, $response, [AnswerText::show((float) $question['value'])],
                    $number !== null && abs($number - $question['value']) <= $question['tolerance'] + 1e-9)];
            case 'MATCH':
                $rights = array_column($question['rights'], 'text', 'id');

                // By their words: two pairs may end the same, and either one is right for both.
                return array_map(function (array $pair) use ($part, $rights, $response): array {
                    $given = $rights[$response[$pair['id']] ?? ''] ?? null;

                    return $part($pair['left'], $given, [$pair['right']], $given === $pair['right']);
                }, $question['pairs']);
            case 'ORDER':
                $texts = array_column($question['items'], 'text', 'id');

                return array_map(function (string $id, int $place) use ($part, $texts, $response): array {
                    $given = $texts[$response[$place] ?? ''] ?? null;

                    return $part(null, $given, [$texts[$id]], $given === $texts[$id]);
                }, $question['order'], array_keys($question['order']));
            case 'BLANKS':
                return array_map(function (array $blank) use ($part, $response): array {
                    $given = $response[$blank['id']] ?? null;

                    return $part(null, $given, $blank['accepted'], AnswerText::isOneOf($given, $blank['accepted']));
                }, $question['blanks']);
            default:
                return [];
        }
    }

    /**
     * All or nothing: every part must be right. No answer is a wrong answer.
     *
     * A question marked `partial` gives a share of its points for each part that is right. Where the
     * parts are choices a wrong one takes one share back: ticking everything earns nothing. Only the
     * full answer is `correct`.
     *
     * An answer a person has to mark is worth nulls until they do. One left empty is worth nothing, and
     * waits for nobody.
     *
     * @param  array<string,mixed>  $question
     * @param  array{selected_option_ids: list<string>, response: string|array<int|string,string>|null, files?: list<mixed>}  $answer  as {@see clean()} leaves it, with its files
     * @return array{correct: ?bool, points: ?float}
     */
    public static function grade(array $question, array $answer): array
    {
        if (self::isManual($question['type'])) {
            return $answer['response'] === null && ($answer['files'] ?? []) === []
                ? ['correct' => false, 'points' => 0.0]
                : ['correct' => null, 'points' => null];
        }
        if (self::isChoice($question['type'])) {
            $right = array_column(array_filter($question['options'], fn (array $o): bool => $o['correct']), 'id');
            $chosen = $answer['selected_option_ids'];
            $hits = count(array_intersect($chosen, $right));
            $correct = $right !== [] && $hits === count($right) && $hits === count($chosen);
            $share = $right === [] ? 0 : max(0, 2 * $hits - count($chosen)) / count($right);
        } else {
            $parts = self::parts($question, $answer['response']);
            $hits = count(array_filter($parts, fn (array $p): bool => $p['correct']));
            $correct = $hits === count($parts);
            $share = $hits / count($parts);
        }
        $share = $correct ? 1.0 : (($question['partial'] ?? false) ? $share : 0.0);

        return ['correct' => $correct, 'points' => round($share * $question['points'], 2)];
    }
}
