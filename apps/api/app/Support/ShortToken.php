<?php

declare(strict_types=1);

namespace App\Support;

/**
 * The code at the end of a link an academy hands to a family: a bill (`/i/`), a family's one payment
 * page (`/f/`), the parent's page (`/p/`), and a client's own account page (`/a/`).
 *
 * Short enough to look like a link and not like a password (Ahmed 2026-12-20: "the link is too long
 * and looks bad"), and spelled without the characters people confuse when they read it aloud or type
 * it from a screenshot: no 0/o, 1/l/i, no capitals. The academy's name is already in the address, so
 * the code carries none of it.
 *
 * The link is the only key to the page, so it stays a real one: 12 of these 31 characters is about
 * 59 bits, and every public route that takes one is throttled to 60 tries a minute. Do not shorten it
 * further.
 */
final class ShortToken
{
    public const LENGTH = 12;

    public const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

    public static function make(): string
    {
        $last = strlen(self::ALPHABET) - 1;
        $token = '';
        for ($i = 0; $i < self::LENGTH; $i++) {
            $token .= self::ALPHABET[random_int(0, $last)];
        }

        return $token;
    }
}
