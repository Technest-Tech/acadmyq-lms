<?php

declare(strict_types=1);

namespace App\Support\Lms;

/**
 * A buyer's phone as WhatsApp needs it, or null when it cannot be told for sure.
 *
 * Learners type their number the way they say it (`0100 123 4567`), with no country. The country is
 * then the one the site sells in, and only when what was typed is a mobile number there: a message
 * about somebody's payment must never go to a stranger, so anything else is left alone.
 */
final class BuyerPhone
{
    /** Currency of the site → [country code, a mobile number there without its leading zero]. */
    private const HOME = [
        'EGP' => ['20', '/^1[0125]\d{8}$/'],
        'SAR' => ['966', '/^5\d{8}$/'],
        'AED' => ['971', '/^5\d{8}$/'],
        'KWD' => ['965', '/^[569]\d{7}$/'],
        'QAR' => ['974', '/^[3567]\d{7}$/'],
    ];

    public static function e164(?string $raw, string $currency): ?string
    {
        // A phone keyboard set to Arabic writes ٠١٠ and not 010.
        $typed = strtr((string) $raw, array_combine(mb_str_split('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'), str_split('01234567890123456789')));
        $phone = (string) preg_replace('/[^\d+]/u', '', $typed);
        if (str_starts_with($phone, '00')) {
            $phone = '+'.substr($phone, 2);
        }

        [$code, $mobile] = self::HOME[$currency] ?? [null, null];
        if ($code !== null && ! str_starts_with($phone, '+')) {
            // `0100…`, `100…`, or the country code typed without its plus.
            $local = ltrim(str_starts_with($phone, $code) && preg_match($mobile, substr($phone, strlen($code))) === 1 ? substr($phone, strlen($code)) : $phone, '0');
            $phone = preg_match($mobile, $local) === 1 ? "+{$code}{$local}" : '';
        }

        // `+20 0100…`: the zero of the local form kept after the country code.
        if ($code !== null && str_starts_with($phone, "+{$code}0") && preg_match($mobile, substr($phone, strlen($code) + 2)) === 1) {
            $phone = "+{$code}".substr($phone, strlen($code) + 2);
        }

        return preg_match('/^\+[1-9]\d{6,14}$/', $phone) === 1 ? $phone : null;
    }
}
