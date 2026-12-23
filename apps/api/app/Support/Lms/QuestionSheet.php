<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Services\Lms\Quizzes\QuestionIntake;

/**
 * A trainer's list of questions, read from the file they wrote it in (docs/lms/v1 V1-11, step 6).
 *
 * It only finds the columns: the cells come from {@see SheetFile}, and what question a row makes is
 * {@see QuestionIntake}'s business. The columns are found by their headings, in Arabic or English.
 * A file without headings is read in the order of the sample file the page offers ({@see ORDER}).
 *
 * The answers to pick from may be written in one cell, one to a line or with `|` between them, or one
 * in each column ("A", "B", "اختيار 1"…): both are how such lists are really kept.
 */
final class QuestionSheet
{
    /** One save takes this many questions (QuizQuestions::rules()). */
    public const MAX_ROWS = 300;

    /** The columns of a file without headings. */
    private const ORDER = ['prompt', 'type', 'answers', 'correct', 'points', 'explanation', 'category', 'difficulty'];

    /**
     * What a heading contains, once {@see plain()} has evened out its spelling. First match wins, so
     * "نوع السؤال" is the type and "درجة السؤال" the points before either is the question.
     */
    private const HEADINGS = [
        'correct' => ['correct', 'right', 'key', 'صحيح', 'الحل', 'مفتاح', 'الصواب'],
        'answers' => ['answers', 'options', 'choices', 'اجابات', 'اختيارات', 'خيارات', 'بدائل'],
        'explanation' => ['explan', 'feedback', 'شرح', 'تفسير', 'توضيح', 'تعليل'],
        'points' => ['point', 'mark', 'score', 'grade', 'نقاط', 'نقط', 'درج'],
        'category' => ['categor', 'topic', 'chapter', 'unit', 'تصنيف', 'موضوع', 'باب', 'وحده', 'قسم'],
        'difficulty' => ['difficult', 'level', 'صعوب', 'مستوي'],
        'type' => ['type', 'kind', 'نوع'],
        'prompt' => ['question', 'prompt', 'سؤال', 'نص'],
    ];

    /** A heading that is the right answer by itself: "Answer", "الإجابة". */
    private const CORRECT_ALONE = ['answer', 'اجابه', 'الاجابه', 'ans'];

    /** A column that holds one answer to pick: "A", "ب", "Option 2", "اختيار 3". */
    private const OPTION = '/^(?:(?:option|choice|اختيار|خيار|بديل)\s*[\d٠-٩a-fا-ي]*|[a-j]|[ابجدهوزحطي])$/u';

    /**
     * @return list<array{line: int, prompt: string, type: string, answers: list<string>, correct: string, points: string, explanation: string, category: string, difficulty: string, in_columns: bool}>
     *                                                                                                                                                                                                   `line` is the row's number in the file; `answers` keeps an empty cell of an answer column, so "B" is still the second; `in_columns` says they came one to a column
     */
    public static function read(string $path): array
    {
        $rows = SheetFile::rows($path, self::MAX_ROWS);
        if ($rows === []) {
            SheetFile::empty();
        }
        [$columns, $options, $headerLine] = self::columns($rows);

        $questions = [];
        foreach ($rows as $line => $cells) {
            if ($headerLine !== null && $line <= $headerLine) {
                continue;
            }
            $cell = static fn (string $key): string => $columns[$key] === null ? '' : ($cells[$columns[$key]] ?? '');
            $inColumns = array_map(static fn (int $column): string => self::oneLine($cells[$column] ?? ''), $options);
            $inCell = self::split($cell('answers'));
            $questions[] = [
                'line' => $line,
                'prompt' => $cell('prompt'),
                'type' => self::oneLine($cell('type')),
                'answers' => implode('', $inColumns) !== '' ? $inColumns : $inCell,
                'in_columns' => implode('', $inColumns) !== '',
                'correct' => $cell('correct'),
                'points' => self::oneLine($cell('points')),
                'explanation' => $cell('explanation'),
                'category' => self::oneLine($cell('category')),
                'difficulty' => self::oneLine($cell('difficulty')),
            ];
        }

        if ($questions === []) {
            SheetFile::empty();
        }
        if (count($questions) > self::MAX_ROWS) {
            SheetFile::tooLong(self::MAX_ROWS);
        }

        return $questions;
    }

    /**
     * What is written in one cell as a list: one to a line, or with `|` between them.
     *
     * @return list<string>
     */
    public static function split(string $cell, string $marks = '\n|'): array
    {
        return array_values(array_filter(
            array_map(trim(...), preg_split('/['.$marks.']/u', $cell) ?: []),
            static fn (string $part): bool => $part !== '',
        ));
    }

    /** One spelling for a word of a heading or of a cell that names something: {@see SheetFile::plain()}, and ة as ه. */
    public static function plain(string $text): string
    {
        return strtr(SheetFile::plain(self::oneLine($text)), ['ة' => 'ه']);
    }

    // ── which column is which ────────────────────────────────────────────────

    /**
     * @param  array<int, array<int, string>>  $rows
     * @return array{0: array<string, ?int>, 1: list<int>, 2: ?int} the columns, the answer columns in order, and the line of the headings
     */
    private static function columns(array $rows): array
    {
        // A title or an empty line above the headings is common.
        foreach (array_slice($rows, 0, 10, true) as $line => $cells) {
            $found = array_fill_keys(self::ORDER, null);
            $options = [];
            ksort($cells);
            foreach ($cells as $column => $cell) {
                $heading = self::plain($cell);
                if ($heading === '' || mb_strlen($heading) > 40) {
                    continue;
                }
                if (in_array($heading, self::CORRECT_ALONE, true)) {
                    $found['correct'] ??= $column;
                } elseif (preg_match(self::OPTION, $heading) === 1) {
                    $options[] = $column;
                } else {
                    foreach (self::HEADINGS as $key => $words) {
                        if (SheetFile::contains($heading, $words)) {
                            $found[$key] ??= $column;
                            break;
                        }
                    }
                }
            }
            // A question that happens to hold the word "question" is not a heading: a heading has company.
            if ($found['prompt'] !== null && (count(array_filter($found, static fn (?int $c): bool => $c !== null)) > 1 || $options !== [])) {
                return [$found, $options, $line];
            }
        }

        return [array_combine(self::ORDER, array_keys(self::ORDER)), [], null];
    }

    private static function oneLine(string $cell): string
    {
        return trim(str_replace("\n", ' ', $cell));
    }
}
