<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

/**
 * How the team is spoken to as a whole (Ahmed 2026-12-28): «يا شباب», and no other address. A
 * model is told so in its instructions; this is the check on what it wrote, done here so that no
 * second model has to read every message. A customer's own words, quoted between «», are never
 * touched, and neither is anything written on a record.
 */
final class TeamVoice
{
    public const ADDRESS = 'يا شباب';

    /** Other ways of calling everybody at once. */
    private const OTHERS = '/يا\s+(?:بنات(?:ي|نا)?|بنوتات|جماع[ةه]|حلوين|صبايا|قمرات|فريق(?:نا)?|تيم)(?!\p{L})/u';

    /** A message for the group with every collective address made the one the owner chose. */
    public static function tidy(string $text): string
    {
        $parts = preg_split('/(«[^»]*»)/u', $text, -1, PREG_SPLIT_DELIM_CAPTURE);
        if ($parts === false) {
            return $text;
        }
        foreach ($parts as $i => $part) {
            // Odd parts are quotations.
            if ($i % 2 === 0) {
                $parts[$i] = preg_replace(self::OTHERS, self::ADDRESS, $part) ?? $part;
            }
        }

        return implode('', $parts);
    }

    /** Does a message call the team anything but that? Quotations left out. */
    public static function strays(string $text): bool
    {
        return preg_match(self::OTHERS, (string) preg_replace('/«[^»]*»/u', '', $text)) === 1;
    }
}
