<?php

declare(strict_types=1);

namespace App\Support\Lms;

/**
 * A browser's User-Agent as a person would name the device: "iPhone, Safari", "Windows, Chrome".
 *
 * Product names, so there is nothing to translate. Only this short form is kept, never the whole
 * header. An iPad introduces itself as a Mac; that is what it is called here too.
 */
final class DeviceName
{
    /** First match wins, so what contains another's name comes before it. */
    private const SYSTEMS = [
        'iPhone' => 'iPhone',
        'iPad' => 'iPad',
        'Android' => 'Android',
        'Windows' => 'Windows',
        'CrOS' => 'Chromebook',
        'Macintosh' => 'Mac',
        'Linux' => 'Linux',
    ];

    private const BROWSERS = [
        'Instagram' => 'Instagram',
        'FBAN' => 'Facebook',
        'FBAV' => 'Facebook',
        'Edg' => 'Edge',
        'OPR' => 'Opera',
        'SamsungBrowser' => 'Samsung Internet',
        'FxiOS' => 'Firefox',
        'Firefox' => 'Firefox',
        'CriOS' => 'Chrome',
        'Chrome' => 'Chrome',
        'Safari' => 'Safari',
    ];

    /** Null when the header says nothing we know. */
    public static function from(?string $userAgent): ?string
    {
        $parts = array_filter([
            self::first(self::SYSTEMS, (string) $userAgent),
            self::first(self::BROWSERS, (string) $userAgent),
        ]);

        return $parts === [] ? null : implode(', ', $parts);
    }

    /** @param  array<string, string>  $names */
    private static function first(array $names, string $userAgent): ?string
    {
        foreach ($names as $mark => $name) {
            if (str_contains($userAgent, $mark)) {
                return $name;
            }
        }

        return null;
    }
}
