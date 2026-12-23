<?php

declare(strict_types=1);

namespace App\Support\Lms;

use XMLReader;
use ZipArchive;

/**
 * A table somebody kept in a file, read as it is (docs/lms/v1 V1-10, V1-11): an Excel workbook (.xlsx,
 * its first sheet) or a CSV in any of the ways Excel writes one.
 *
 * It only reads cells. What the columns mean is the business of whoever asks: {@see LearnerSheet} for a
 * list of students, {@see QuestionSheet} for a list of questions.
 */
final class SheetFile
{
    /** What one part of a workbook may unpack to: a small file can hold a very large sheet. */
    private const MAX_PART_BYTES = 30 * 1024 * 1024;

    /**
     * The rows that have something in them, by their number in the file.
     *
     * @param  int  $most  how many rows the caller takes: reading stops soon after, and the caller refuses
     * @return array<int, array<int, string>> cells by column, from 0; an empty cell may be missing
     */
    public static function rows(string $path, int $most): array
    {
        $rows = str_starts_with((string) file_get_contents($path, length: 4), "PK\x03\x04") ? self::workbook($path, $most) : self::csv($path);

        return array_filter($rows, static fn (array $cells): bool => implode('', $cells) !== '');
    }

    /** One spelling for a heading: small letters, one alef, one ya, no diacritics. */
    public static function plain(string $text): string
    {
        $text = mb_strtolower($text);
        $text = (string) preg_replace('/[\x{064B}-\x{0652}\x{0640}]/u', '', $text);

        return strtr($text, ['أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ى' => 'ي']);
    }

    /** @param list<string> $words */
    public static function contains(string $text, array $words): bool
    {
        foreach ($words as $word) {
            if (str_contains($text, $word)) {
                return true;
            }
        }

        return false;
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
    private static function workbook(string $path, int $most): array
    {
        $zip = new ZipArchive;
        if ($zip->open($path, ZipArchive::RDONLY) !== true) {
            self::unreadable();
        }

        try {
            $sheet = self::part($zip, self::firstSheet($zip, $most), $most);
            if ($sheet === null) {
                self::unreadable();
            }
            $shared = self::sharedStrings(self::part($zip, 'xl/sharedStrings.xml', $most));

            return self::sheetRows($sheet, $shared, $most);
        } finally {
            $zip->close();
        }
    }

    private static function part(ZipArchive $zip, string $name, int $most): ?string
    {
        $stat = $zip->statName($name);
        if ($stat === false) {
            return null;
        }
        if ($stat['size'] > self::MAX_PART_BYTES) {
            self::tooLong($most);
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
    private static function firstSheet(ZipArchive $zip, int $most): string
    {
        $fallback = 'xl/worksheets/sheet1.xml';
        $book = self::part($zip, 'xl/workbook.xml', $most);
        $rels = self::part($zip, 'xl/_rels/workbook.xml.rels', $most);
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
    private static function sheetRows(string $xml, array $shared, int $most): array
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
                if (count($rows) > $most + 20) {
                    break;
                }
            } elseif ($reader->localName === 'c') {
                $column = self::columnOf($reader->getAttribute('r')) ?? $column + 1;
                $type = $reader->getAttribute('t') ?? 'n';
                $value = self::text($reader);
                $rows[$line][$column] = self::clean(match ($type) {
                    's' => $shared[(int) $value] ?? '',
                    'n' => self::number($value),
                    // A cell that is true or false, as Excel shows it.
                    'b' => $value === '1' ? 'TRUE' : 'FALSE',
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

    /**
     * A cell without the invisible marks that come with pasted words, and with single spaces. The
     * lines inside it stay lines.
     */
    private static function clean(?string $cell): string
    {
        $cell = (string) preg_replace('/[\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}\x{FEFF}]/u', '', (string) $cell);
        $lines = array_map(
            static fn (string $line): string => trim((string) preg_replace('/[^\S\n]+|\x{00A0}+/u', ' ', $line)),
            explode("\n", str_replace(["\r\n", "\r"], "\n", $cell)),
        );

        return implode("\n", array_filter($lines, static fn (string $line): bool => $line !== ''));
    }

    // ── refusals ─────────────────────────────────────────────────────────────

    public static function tooLong(int $most): never
    {
        Refusal::field('file', 'import_too_long', 'Import at most '.$most.' rows at a time.', ['max' => $most]);
    }

    public static function empty(): never
    {
        Refusal::field('file', 'import_empty', 'There is nothing in this file.');
    }

    private static function unreadable(): never
    {
        Refusal::field('file', 'import_unreadable', 'This file could not be read. Save it as an Excel workbook (.xlsx) or CSV and try again.');
    }
}
