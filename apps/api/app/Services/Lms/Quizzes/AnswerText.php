<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Normalizer;

/**
 * Typed answers, read the way a person would read them (docs/lms/v1 V1-11, step 4).
 *
 * Two answers are the same when they differ only in how they were typed: a hamza left out, ه for ة, ى
 * for ي, tashkeel, spaces, capitals, Arabic or Latin digits, a full stop at the end. Everything else
 * counts, accents on Latin letters among it.
 */
final class AnswerText
{
    private const DIGITS = [
        '٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4', '٥' => '5', '٦' => '6', '٧' => '7', '٨' => '8', '٩' => '9',
        '۰' => '0', '۱' => '1', '۲' => '2', '۳' => '3', '۴' => '4', '۵' => '5', '۶' => '6', '۷' => '7', '۸' => '8', '۹' => '9',
    ];

    private const LETTERS = [
        'أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ٱ' => 'ا', 'ؤ' => 'و', 'ئ' => 'ي', 'ء' => '',
        'ى' => 'ي', 'ی' => 'ي', 'ة' => 'ه', 'ک' => 'ك',
    ];

    /** Tashkeel, Quranic marks, tatweel and characters that print nothing. */
    private const MARKS = '/[\x{0610}-\x{061A}\x{0640}\x{064B}-\x{065F}\x{0670}\x{06D6}-\x{06ED}\p{Cf}]/u';

    /** What ends a sentence or wraps a word, at either end of an answer. Not the # of "C#". */
    private const AROUND = '/^[\s.,;:!?،؛؟"\'«»“”‘’()]+|[\s.,;:!?،؛؟"\'«»“”‘’()]+$/u';

    /** The text two equal answers share. Empty only for an answer that says nothing. */
    public static function fold(string $text): string
    {
        // Letters typed as presentation forms, and letters typed as a base and a mark, become the letter.
        $text = Normalizer::normalize($text, Normalizer::FORM_KC) ?: $text;
        $text = strtr((string) preg_replace(self::MARKS, '', $text), self::DIGITS + self::LETTERS);
        $text = trim((string) preg_replace('/\s+/u', ' ', mb_strtolower($text)));
        $inside = (string) preg_replace(self::AROUND, '', $text);

        return $inside !== '' ? $inside : $text;
    }

    /** @param list<string> $accepted */
    public static function isOneOf(?string $given, array $accepted): bool
    {
        $given = $given === null ? '' : self::fold($given);

        return $given !== '' && in_array($given, array_map(self::fold(...), $accepted), true);
    }

    /**
     * The number that was typed, or null when it is not one. A comma between groups of three digits
     * separates thousands ("1,500"); any other single one is the decimal point ("3,5").
     */
    public static function number(?string $text): ?float
    {
        $text = strtr((string) preg_replace('/[\s\p{Cf}]/u', '', $text ?? ''), self::DIGITS + ['٫' => '.', '٬' => ',', '،' => ',', '−' => '-', '–' => '-']);
        $text = preg_match('/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/', $text) === 1
            ? str_replace(',', '', $text)
            : (string) preg_replace('/^([^,.]*),([^,.]*)$/', '$1.$2', $text);

        return preg_match('/^[+-]?(\d+\.?\d*|\.\d+)$/', $text) === 1 ? (float) $text : null;
    }

    /** A number as it is shown: no more digits than it has. */
    public static function show(float $number): string
    {
        return rtrim(rtrim(number_format($number, 6, '.', ''), '0'), '.');
    }
}
