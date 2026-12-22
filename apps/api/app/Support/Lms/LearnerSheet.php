<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Services\Lms\LearnerIntake;
use XMLReader;
use ZipArchive;

/**
 * A trainer's list of students, read from the file they already have (docs/lms/v1 V1-10): an Excel
 * workbook (.xlsx, its first sheet) or a CSV in any of the ways Excel writes one.
 *
 * It only reads. Which rows are good is {@see LearnerIntake}'s business. The
 * columns are found by their headings, in Arabic or English, and by what is in them when the file
 * has no headings.
 */
final class LearnerSheet
{
    /** More than one trainer brings at once; a longer list is split. */
    public const MAX_ROWS = 1000;

    /** What one part of a workbook may unpack to: a small file can hold a very large sheet. */
    private const MAX_PART_BYTES = 30 * 1024 * 1024;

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
        $rows = str_starts_with((string) file_get_contents($path, length: 4), "PK\x03\x04") ? self::workbook($path) : self::csv($path);
        $rows = array_filter($rows, static fn (array $cells): bool => implode('', $cells) !== '');
        if ($rows === []) {
            self::refuse('import_empty', 'There is nothing in this file.');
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
            self::refuse('import_empty', 'There is nothing in this file.');
        }
        if (count($people) > self::MAX_ROWS) {
            self::refuse('import_too_long', 'Import at most '.self::MAX_ROWS.' rows at a time.', ['max' => self::MAX_ROWS]);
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
                    if (self::contains(self::plain($cell), $words)) {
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
            self::refuse('import_no_email', 'No column with email addresses was found.');
        }

        return [$found, null];
    }

    /** @param list<string> $words */
    private static function contains(string $text, array $words): bool
    {
        foreach ($words as $word) {
            if (str_contains($text, $word)) {
                return true;
            }
        }

        return false;
    }

    /** One spelling for a heading: small letters, one alef, no diacritics. */
    private static function plain(string $text): string
    {
        $text = mb_strtolower($text);
        $text = (string) preg_replace('/[\x{064B}-\x{0652}\x{0640}]/u', '', $text);

        return strtr($text, ['أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ى' => 'ي']);
    }

    // ── CSV ──────────────────────────────────────────────────────────────────

    /** @return array<int, array<int, string>> cells by line, from 1 */
    private static function csv(string $path): array
    {
        $text = self::utf8((string) file_get_contents($path));
        if (str_contains($text, "\0")) {
            self::unreadable();
        }

        // Excel writes a semicolon where the comma is the decimal mark, and a tab for "Unicode text".
        $first = strtok($text, "\r\n") ?: '';
        $counts = array_map(static fn (string $mark): int => substr_count($first, $mark), [',' => ',', ';' => ';', "\t" => "\t"]);
        arsort($counts);
        $mark = (string) array_key_first($counts);

        $stream = fopen('php://temp', 'r+');
        fwrite($stream, str_replace(["\r\n", "\r"], "\n", $text));
        rewind($stream);
        $rows = [];
        for ($line = 1; ($cells = fgetcsv($stream, null, $mark, '"', '')) !== false; $line++) {
            $rows[$line] = array_map(self::clean(...), $cells);
        }
        fclose($stream);

        return $rows;
    }

    /** Excel on Windows still saves "CSV" in the machine's own Arabic code page. */
    private static function utf8(string $bytes): string
    {
        return match (true) {
            str_starts_with($bytes, "\xEF\xBB\xBF") => substr($bytes, 3),
            str_starts_with($bytes, "\xFF\xFE") => (string) mb_convert_encoding(substr($bytes, 2), 'UTF-8', 'UTF-16LE'),
            str_starts_with($bytes, "\xFE\xFF") => (string) mb_convert_encoding(substr($bytes, 2), 'UTF-8', 'UTF-16BE'),
            mb_check_encoding($bytes, 'UTF-8') => $bytes,
            default => (string) @iconv('CP1256', 'UTF-8//IGNORE', $bytes),
        };
    }

    // ── a workbook ───────────────────────────────────────────────────────────

    /** @return array<int, array<int, string>> cells by the row's own number */
    private static function workbook(string $path): array
    {
        $zip = new ZipArchive;
        if ($zip->open($path, ZipArchive::RDONLY) !== true) {
            self::unreadable();
        }

        try {
            $sheet = self::part($zip, self::firstSheet($zip));
            if ($sheet === null) {
                self::unreadable();
            }
            $shared = self::sharedStrings(self::part($zip, 'xl/sharedStrings.xml'));

            return self::sheetRows($sheet, $shared);
        } finally {
            $zip->close();
        }
    }

    private static function part(ZipArchive $zip, string $name): ?string
    {
        $stat = $zip->statName($name);
        if ($stat === false) {
            return null;
        }
        if ($stat['size'] > self::MAX_PART_BYTES) {
            self::refuse('import_too_long', 'Import at most '.self::MAX_ROWS.' rows at a time.', ['max' => self::MAX_ROWS]);
        }
        // The size above is the file's own word; the limit here is what is really unpacked.
        $xml = (string) $zip->getFromName($name, self::MAX_PART_BYTES);
        // A workbook never declares entities; a file that does is not one to expand.
        if (stripos($xml, '<!DOCTYPE') !== false) {
            self::unreadable();
        }

        return $xml;
    }

    /** The sheet that is first in the workbook, which is not always `sheet1.xml`. */
    private static function firstSheet(ZipArchive $zip): string
    {
        $fallback = 'xl/worksheets/sheet1.xml';
        $book = self::part($zip, 'xl/workbook.xml');
        $rels = self::part($zip, 'xl/_rels/workbook.xml.rels');
        if ($book === null || $rels === null || preg_match('/<(?:\w+:)?sheet\b[^>]*\br:id="([^"]+)"/', $book, $id) !== 1) {
            return $fallback;
        }
        foreach (preg_match_all('/<Relationship\b[^>]*>/', $rels, $all) > 0 ? $all[0] : [] as $rel) {
            if (str_contains($rel, 'Id="'.$id[1].'"') && preg_match('/Target="([^"]+)"/', $rel, $target) === 1) {
                return str_starts_with($target[1], '/') ? ltrim($target[1], '/') : 'xl/'.$target[1];
            }
        }

        return $fallback;
    }

    /** @return list<string> */
    private static function sharedStrings(?string $xml): array
    {
        if ($xml === null) {
            return [];
        }
        $strings = [];
        $reader = self::xml($xml);
        while ($reader->read()) {
            if ($reader->nodeType === XMLReader::ELEMENT && $reader->localName === 'si') {
                $strings[] = self::text($reader);
            }
        }

        return $strings;
    }

    /**
     * @param  list<string>  $shared
     * @return array<int, array<int, string>>
     */
    private static function sheetRows(string $xml, array $shared): array
    {
        $rows = [];
        $line = 0;
        $column = -1;
        $reader = self::xml($xml);
        while ($reader->read()) {
            if ($reader->nodeType !== XMLReader::ELEMENT) {
                continue;
            }
            if ($reader->localName === 'row') {
                $line = (int) ($reader->getAttribute('r') ?? $line + 1);
                $column = -1;
                // Room for a heading and a few empty lines: past that the answer is already "too long".
                if (count($rows) > self::MAX_ROWS + 20) {
                    break;
                }
            } elseif ($reader->localName === 'c') {
                $column = self::columnOf($reader->getAttribute('r')) ?? $column + 1;
                $type = $reader->getAttribute('t') ?? 'n';
                $value = self::text($reader);
                $rows[$line][$column] = self::clean(match ($type) {
                    's' => $shared[(int) $value] ?? '',
                    'n' => self::number($value),
                    'e' => '',
                    default => $value,
                });
            }
        }

        return $rows;
    }

    private static function xml(string $xml): XMLReader
    {
        $reader = XMLReader::XML($xml, null, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
        if (! $reader instanceof XMLReader) {
            self::unreadable();
        }

        return $reader;
    }

    /** The text inside the element the reader stands on: its `t` and `v`, without the reading aids of `rPh`. */
    private static function text(XMLReader $reader): string
    {
        if ($reader->isEmptyElement) {
            return '';
        }
        $depth = $reader->depth;
        $text = '';
        $inside = null;
        while ($reader->read() && $reader->depth > $depth) {
            if ($reader->nodeType === XMLReader::ELEMENT) {
                $inside = $reader->localName;
                if ($inside === 'rPh') {
                    $aid = $reader->depth;
                    while ($reader->read() && $reader->depth > $aid) {
                        continue;
                    }
                    $inside = null;
                }
            } elseif (in_array($inside, ['t', 'v'], true)
                && in_array($reader->nodeType, [XMLReader::TEXT, XMLReader::CDATA, XMLReader::SIGNIFICANT_WHITESPACE], true)) {
                $text .= $reader->value;
            }
        }

        return $text;
    }

    /** `AB12` → 27: the column of a cell, from 0. */
    private static function columnOf(?string $reference): ?int
    {
        if ($reference === null || preg_match('/^([A-Z]{1,3})\d+$/', $reference, $m) !== 1) {
            return null;
        }

        return array_reduce(str_split($m[1]), static fn (int $n, string $letter): int => $n * 26 + ord($letter) - 64, 0) - 1;
    }

    /** A phone typed as a number may be kept as `1.001234567E9`. */
    private static function number(string $value): string
    {
        return is_numeric($value) && (float) $value === floor((float) $value) && abs((float) $value) < 1e15
            ? number_format((float) $value, 0, '', '')
            : $value;
    }

    /** One line, single spaces, and none of the invisible marks that come with a pasted address. */
    private static function clean(?string $cell): string
    {
        $cell = (string) preg_replace('/[\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}\x{FEFF}]/u', '', (string) $cell);

        return trim((string) preg_replace('/[\s\x{00A0}]+/u', ' ', $cell));
    }

    // ── refusals ─────────────────────────────────────────────────────────────

    private static function unreadable(): never
    {
        self::refuse('import_unreadable', 'This file could not be read. Save it as an Excel workbook (.xlsx) or CSV and try again.');
    }

    /** @param array<string, mixed> $extra */
    private static function refuse(string $code, string $message, array $extra = []): never
    {
        Refusal::field('file', $code, $message, $extra);
    }
}
