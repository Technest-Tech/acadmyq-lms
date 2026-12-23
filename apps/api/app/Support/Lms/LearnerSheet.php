<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Services\Lms\LearnerIntake;

/**
 * A trainer's list of students, read from the file they already have (docs/lms/v1 V1-10): an Excel
 * workbook (.xlsx, its first sheet) or a CSV in any of the ways Excel writes one.
 *
 * It only reads: the cells come from {@see SheetFile}, and which rows are good is {@see LearnerIntake}'s
 * business. The columns are found by their headings, in Arabic or English, and by what is in them when
 * the file has no headings.
 */
final class LearnerSheet
{
    /** More than one trainer brings at once; a longer list is split. */
    public const MAX_ROWS = 1000;

    /** What a heading contains, once {@see plain()} has evened out its spelling. First match wins. */
    private const HEADINGS = [
        'email' => ['mail', 'بريد', 'ايميل', 'اميل'],
        'phone' => ['phone', 'mobile', 'whats', 'tel', 'هاتف', 'موبايل', 'تليفون', 'تلفون', 'جوال', 'واتس'],
        'full_name' => ['name', 'student', 'learner', 'اسم', 'طالب', 'متعلم'],
    ];

    /**
     * @return list<array{line: int, full_name: string, email: string, phone: string}> `line` is the row's number in the file
     */
    public static function read(string $path): array
    {
        // A name or an address is one line, however it was typed into its cell.
        $rows = array_map(
            static fn (array $cells): array => array_map(static fn (string $cell): string => str_replace("\n", ' ', $cell), $cells),
            SheetFile::rows($path, self::MAX_ROWS),
        );
        if ($rows === []) {
            SheetFile::empty();
        }

        [$columns, $headerLine] = self::columns($rows);

        $people = [];
        foreach ($rows as $line => $cells) {
            if ($headerLine !== null && $line <= $headerLine) {
                continue;
            }
            $person = ['line' => $line];
            foreach (['full_name', 'email', 'phone'] as $key) {
                $person[$key] = $columns[$key] === null ? '' : ($cells[$columns[$key]] ?? '');
            }
            if ($person['full_name'].$person['email'].$person['phone'] !== '') {
                $people[] = $person;
            }
        }

        if ($people === []) {
            SheetFile::empty();
        }
        if (count($people) > self::MAX_ROWS) {
            SheetFile::tooLong(self::MAX_ROWS);
        }

        return $people;
    }

    // ── which column is which ────────────────────────────────────────────────

    /**
     * @param  array<int, array<int, string>>  $rows
     * @return array{0: array{full_name: ?int, email: ?int, phone: ?int}, 1: ?int} the columns, and the line of the headings
     */
    private static function columns(array $rows): array
    {
        // A title or an empty line above the headings is common.
        foreach (array_slice($rows, 0, 10, true) as $line => $cells) {
            $found = ['full_name' => null, 'email' => null, 'phone' => null];
            foreach ($cells as $column => $cell) {
                // Data, not a heading: "mona@gmail.com" contains "mail".
                if ($cell === '' || str_contains($cell, '@')) {
                    continue;
                }
                foreach (self::HEADINGS as $key => $words) {
                    if (SheetFile::contains(SheetFile::plain($cell), $words)) {
                        $found[$key] ??= $column;
                        break;
                    }
                }
            }
            if ($found['email'] !== null) {
                return [$found, $line];
            }
        }

        // No headings: the column with addresses in it, the one with long numbers, and the first other.
        $found = ['full_name' => null, 'email' => null, 'phone' => null];
        $sample = array_slice($rows, 0, 20, true);
        $width = max(array_map(static fn (array $cells): int => $cells === [] ? 0 : max(array_keys($cells)) + 1, $sample));
        for ($column = 0; $column < $width; $column++) {
            $values = array_filter(array_map(static fn (array $cells): string => $cells[$column] ?? '', $sample), static fn (string $v): bool => $v !== '');
            if ($values === []) {
                continue;
            }
            $most = count($values) / 2;
            if (count(array_filter($values, static fn (string $v): bool => str_contains($v, '@'))) > $most) {
                $found['email'] ??= $column;
            } elseif (count(array_filter($values, static fn (string $v): bool => preg_match_all('/\d/u', $v) >= 7)) > $most) {
                $found['phone'] ??= $column;
            } elseif (count(array_filter($values, static fn (string $v): bool => preg_match('/\p{L}{2}/u', $v) === 1)) > $most) {
                $found['full_name'] ??= $column;
            }
        }
        if ($found['email'] === null) {
            Refusal::field('file', 'import_no_email', 'No column with email addresses was found.');
        }

        return [$found, null];
    }
}
