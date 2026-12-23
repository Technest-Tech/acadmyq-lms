<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use App\Support\Lms\QuestionSheet;

/**
 * Questions a trainer brings in from a file (docs/lms/v1 V1-11, step 6): what each row of the file
 * would be, without writing anything. Reading the file is {@see QuestionSheet}'s.
 *
 * A row becomes a question in the shape the editors write one, so the same preview fills the bank and
 * a quiz that is being written. The type may be named, in Arabic or English; when it is not, it is
 * read from what the row has:
 *
 *   answers to pick from            one right → SINGLE, several → MULTIPLE
 *   no answers, right is true/false TRUE_FALSE
 *   no answers, ___ in the question BLANKS: the answers of each blank between `|`, its other spellings between `/`
 *   no answers, right is a number   NUMBER ("12 ± 0.5" allows a margin)
 *   no answers, right is words      TEXT: every accepted spelling between `|`
 *   no answers and no right answer  LONG, which the trainer marks
 *
 * MATCH ("left = right" on each line), ORDER (the items in the right order) and FILE must be named.
 *
 * The right answer of a choice is named by its words, by its letter (A, B, أ, ب) or by its number.
 */
final class QuestionIntake
{
    /** What a cell that names a type contains ({@see QuestionSheet::plain()}). First match wins. */
    private const TYPES = [
        'FILE' => ['file', 'upload', 'attach', 'ملف', 'رفع', 'مرفق'],
        'LONG' => ['long', 'essay', 'paragraph', 'مقال', 'طويل', 'فقره'],
        'MATCH' => ['match', 'pair', 'توصيل', 'وصل', 'مطابق', 'زاوج'],
        'ORDER' => ['order', 'sort', 'sequence', 'ترتيب', 'رتب'],
        'BLANKS' => ['blank', 'fill', 'gap', 'فراغ', 'اكمل'],
        'TRUE_FALSE' => ['true', 'false', 't/f', 'صح', 'خطا', 'صواب'],
        'NUMBER' => ['number', 'numeric', 'رقم', 'عدد'],
        'MULTIPLE' => ['multiple answer', 'multi-select', 'multiselect', 'checkbox', 'اكثر من'],
        // "Multiple choice" and "اختيار من متعدد" are one right answer as often as several: the row says.
        'CHOICE' => ['choice', 'choose', 'mcq', 'single', 'multiple', 'اختيار', 'اختر', 'متعدد'],
        'TEXT' => ['short', 'text', 'word', 'قصير', 'نص', 'كلمه'],
    ];

    private const DIFFICULTIES = [
        'EASY' => ['easy', 'simple', 'سهل', 'بسيط'],
        'MEDIUM' => ['medium', 'normal', 'average', 'متوسط'],
        'HARD' => ['hard', 'difficult', 'صعب'],
    ];

    private const YES = ['true', 'yes', 't', 'y', '1', 'صح', 'صحيح', 'صواب', 'نعم', '✓', '✔'];

    private const NO = ['false', 'no', 'f', 'n', '0', 'خطا', 'خاطئ', 'غلط', 'لا', '✗', '✘', 'x'];

    private const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

    private const ARABIC_LETTERS = ['ا', 'ب', 'ج', 'د', 'ه', 'و', 'ز', 'ح', 'ط', 'ي'];

    /**
     * What each row would be.
     *
     * `state` is `good`, `existing` (the bank has a question with these words), `duplicate` (an
     * earlier row, whose line is `same_as`, has them) or `error` with a `reason`: prompt_missing,
     * type_unknown, answers_few, answers_many, correct_missing, correct_unknown, points_invalid,
     * difficulty_unknown, blanks_mismatch, pairs_invalid, items_few, too_long.
     *
     * @param  list<array<string,mixed>>  $rows  from {@see QuestionSheet::read()}
     * @return list<array{line: int, prompt: string, state: string, reason: ?string, same_as: ?int, question: ?array<string,mixed>}>
     */
    public static function check(string $academyId, array $rows): array
    {
        $inBank = QuizBank::prompts($academyId);
        $seen = [];
        $checked = [];
        foreach ($rows as $row) {
            $made = self::make($row);
            $question = is_array($made) ? $made : null;
            $key = QuizBank::key((string) $row['prompt']);
            $state = match (true) {
                $question === null => 'error',
                isset($seen[$key]) => 'duplicate',
                isset($inBank[$key]) => 'existing',
                default => 'good',
            };
            $checked[] = [
                'line' => (int) $row['line'],
                'prompt' => mb_substr(str_replace("\n", ' ', (string) $row['prompt']), 0, 300),
                'state' => $state,
                'reason' => $question === null ? $made : null,
                'same_as' => $state === 'duplicate' ? $seen[$key] : null,
                'question' => $question,
            ];
            if ($question !== null) {
                $seen[$key] ??= (int) $row['line'];
            }
        }

        return $checked;
    }

    /**
     * The question a row makes, or the reason it makes none.
     *
     * @param  array<string,mixed>  $row
     * @return array<string,mixed>|string
     */
    private static function make(array $row): array|string
    {
        $prompt = trim((string) $row['prompt']);
        $answers = array_values(array_filter($row['answers'], fn (string $a): bool => $a !== ''));
        $correct = trim((string) $row['correct']);
        $points = $row['points'] === '' ? 1.0 : AnswerText::number($row['points']);
        $difficulty = self::named($row['difficulty'], self::DIFFICULTIES);
        $category = QuizBank::name($row['category']);
        $explanation = trim((string) $row['explanation']) ?: null;

        $refused = match (true) {
            $prompt === '' => 'prompt_missing',
            mb_strlen($prompt) > 2000 || mb_strlen((string) $explanation) > 2000 || mb_strlen($row['category']) > QuizBank::NAME_LENGTH => 'too_long',
            $points === null || $points !== floor($points) || $points < 1 || $points > 100 => 'points_invalid',
            $row['difficulty'] !== '' && $difficulty === null => 'difficulty_unknown',
            default => null,
        };
        if ($refused !== null) {
            return $refused;
        }

        $type = $row['type'] === '' ? self::guess($prompt, $answers, $correct) : self::named($row['type'], self::TYPES, QuestionGrader::TYPES);
        if ($type === null) {
            return 'type_unknown';
        }

        $answer = match ($type) {
            'SINGLE', 'MULTIPLE', 'CHOICE' => self::choice($type, $row['answers'], (bool) $row['in_columns'], $correct),
            'TRUE_FALSE' => self::trueFalse($prompt, $correct),
            'TEXT' => self::accepted($correct),
            'NUMBER' => self::number($correct),
            'BLANKS' => self::blanks($prompt, $correct),
            'MATCH' => self::pairs($answers !== [] ? $answers : QuestionSheet::split($correct)),
            'ORDER' => self::items($answers !== [] ? $answers : QuestionSheet::split($correct)),
            'FILE' => ['spec' => ['kinds' => ['IMAGE', 'PDF'], 'max_files' => 1]],
            default => [],
        };
        if (is_string($answer)) {
            return $answer;
        }

        $question = $answer + [
            'prompt' => $prompt,
            'type' => $type,
            'points' => (int) $points,
            'explanation' => $explanation,
            'options' => [],
            'spec' => null,
            'category' => $category,
            'difficulty' => $difficulty,
        ];

        // Whatever the checks above let through, nothing reaches an editor that could not be saved.
        return QuestionGrader::problem($question) === null ? $question : 'correct_unknown';
    }

    /** @param list<string> $answers */
    private static function guess(string $prompt, array $answers, string $correct): string
    {
        return match (true) {
            $answers !== [] => 'CHOICE',
            self::yesNo($correct) !== null && ! is_numeric($correct) => 'TRUE_FALSE',
            preg_match('/_{3,}/', $prompt) === 1 => 'BLANKS',
            $correct === '' => 'LONG',
            self::margin($correct) !== null => 'NUMBER',
            default => 'TEXT',
        };
    }

    /**
     * The key whose words the cell contains, or the cell itself when it is one of `$exact`.
     *
     * @param  array<string, list<string>>  $names
     * @param  list<string>  $exact
     */
    private static function named(string $cell, array $names, array $exact = []): ?string
    {
        $plain = QuestionSheet::plain($cell);
        if ($plain === '') {
            return null;
        }
        $code = strtoupper(str_replace([' ', '-'], '_', $plain));
        if (in_array($code, [...$exact, ...array_keys($names)], true)) {
            return $code;
        }
        foreach ($names as $key => $words) {
            foreach ($words as $word) {
                if (str_contains($plain, $word)) {
                    return $key;
                }
            }
        }

        return null;
    }

    // ── each type ────────────────────────────────────────────────────────────

    /**
     * @param  list<string>  $cells  the answers; from columns they keep their empty cells, so a letter still names its column
     * @return array<string,mixed>|string
     */
    private static function choice(string $type, array $cells, bool $inColumns, string $correct): array|string
    {
        $cells = $inColumns ? $cells : array_values(array_filter($cells, fn (string $a): bool => $a !== ''));
        $filled = array_filter($cells, fn (string $a): bool => $a !== '');
        if (count($filled) < 2) {
            return 'answers_few';
        }
        if (count($filled) > 10 || array_filter($filled, fn (string $a): bool => mb_strlen($a) > 1000) !== []) {
            return count($filled) > 10 ? 'answers_many' : 'too_long';
        }
        if ($correct === '') {
            return 'correct_missing';
        }

        // The whole cell may be one answer with a comma in it, so the narrower split is tried first.
        $right = self::places($cells, QuestionSheet::split($correct)) ?? self::places($cells, QuestionSheet::split($correct, '\n|,،;؛'));
        if ($right === null) {
            return 'correct_unknown';
        }

        return [
            'type' => $type !== 'CHOICE' ? $type : (count($right) > 1 ? 'MULTIPLE' : 'SINGLE'),
            'options' => array_values(array_map(
                fn (string $text, int $place): array => ['text' => $text, 'is_correct' => in_array($place, $right, true)],
                $filled, array_keys($filled),
            )),
        ];
    }

    /**
     * Which answers these names point at: by their words, else by letter, else by number.
     *
     * @param  list<string>  $cells
     * @param  list<string>  $names
     * @return list<int>|null null when one of them points at nothing
     */
    private static function places(array $cells, array $names): ?array
    {
        $words = array_map(AnswerText::fold(...), $cells);
        $places = [];
        foreach ($names as $name) {
            $plain = QuestionSheet::plain($name);
            $place = array_search(AnswerText::fold($name), $words, true);
            if ($place === false) {
                $place = array_search($plain, self::LETTERS, true);
            }
            if ($place === false) {
                $place = array_search($plain, self::ARABIC_LETTERS, true);
            }
            if ($place === false && ($number = AnswerText::number($name)) !== null && $number === floor($number)) {
                $place = (int) $number - 1;
            }
            if ($place === false || ($cells[$place] ?? '') === '') {
                return null;
            }
            $places[] = $place;
        }

        return $places === [] ? null : array_values(array_unique($places));
    }

    /** @return array<string,mixed>|string */
    private static function trueFalse(string $prompt, string $correct): array|string
    {
        $right = self::yesNo($correct);
        if ($right === null) {
            return $correct === '' ? 'correct_missing' : 'correct_unknown';
        }
        // In the language the question is asked in.
        [$yes, $no] = preg_match('/\p{Arabic}/u', $prompt) === 1 ? ['صح', 'خطأ'] : ['True', 'False'];

        return ['options' => [['text' => $yes, 'is_correct' => $right], ['text' => $no, 'is_correct' => ! $right]]];
    }

    private static function yesNo(string $cell): ?bool
    {
        $plain = QuestionSheet::plain($cell);

        return match (true) {
            in_array($plain, self::YES, true) => true,
            in_array($plain, self::NO, true) => false,
            default => null,
        };
    }

    /** @return array<string,mixed>|string */
    private static function accepted(string $correct): array|string
    {
        $accepted = QuestionSheet::split($correct);

        return match (true) {
            $accepted === [] => 'correct_missing',
            count($accepted) > 20 || array_filter($accepted, fn (string $a): bool => mb_strlen($a) > 300) !== [] => 'too_long',
            default => ['spec' => ['accepted' => $accepted]],
        };
    }

    /** @return array<string,mixed>|string */
    private static function number(string $correct): array|string
    {
        if ($correct === '') {
            return 'correct_missing';
        }
        $margin = self::margin($correct);

        return $margin === null ? 'correct_unknown' : ['spec' => ['value' => $margin[0], 'tolerance' => $margin[1]]];
    }

    /** "12", or "12 ± 0.5": the number and how far from it is still right. @return array{0: float, 1: float}|null */
    private static function margin(string $cell): ?array
    {
        $parts = preg_split('/±|\+-|\+\/-/u', $cell) ?: [];
        $value = AnswerText::number($parts[0] ?? '');
        $tolerance = count($parts) > 1 ? AnswerText::number($parts[1]) : 0.0;

        return $value === null || $tolerance === null || $tolerance < 0 || count($parts) > 2 ? null : [$value, $tolerance];
    }

    /** @return array<string,mixed>|string */
    private static function blanks(string $prompt, string $correct): array|string
    {
        $blanks = array_map(fn (string $blank): array => ['accepted' => QuestionSheet::split($blank, '\/')], QuestionSheet::split($correct));

        return match (true) {
            $blanks === [] => 'correct_missing',
            count($blanks) !== preg_match_all('/_{3,}/', $prompt) || count($blanks) > 10 => 'blanks_mismatch',
            default => ['spec' => ['blanks' => $blanks]],
        };
    }

    /** @param list<string> $lines @return array<string,mixed>|string */
    private static function pairs(array $lines): array|string
    {
        $pairs = [];
        foreach ($lines as $line) {
            $sides = array_map(trim(...), preg_split('/=|→|->|←|<-/u', $line, 2) ?: []);
            if (count($sides) !== 2 || $sides[0] === '' || $sides[1] === '') {
                return 'pairs_invalid';
            }
            $pairs[] = ['left' => $sides[0], 'right' => $sides[1]];
        }
        $spec = ['pairs' => $pairs];

        return count($pairs) > 10 || QuestionGrader::problem(['type' => 'MATCH', 'spec' => $spec]) !== null ? 'pairs_invalid' : ['spec' => $spec];
    }

    /** @param list<string> $items @return array<string,mixed>|string */
    private static function items(array $items): array|string
    {
        return count(array_unique($items)) < 2 || count($items) > 10 ? 'items_few' : ['spec' => ['items' => $items]];
    }
}
