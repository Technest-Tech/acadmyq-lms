<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\RateLimiter;

/**
 * How many wrong passwords the staff sign-in takes before it makes the visitor wait.
 *
 * Two counts, and only wrong passwords stay on either:
 *
 *  - one email from one address: five tries, then a wait of up to five minutes. Keyed by both, so a
 *    stranger guessing at somebody's password never locks that person out of their own account;
 *  - one address over every email: fifty wrong ones in ten minutes, for the visitor who tries one
 *    password on many accounts. High, because a whole office or a phone network shares an address.
 */
final class LoginAttempts
{
    public const PER_ACCOUNT = 5;

    public const PER_ADDRESS = 50;

    private const ACCOUNT_WINDOW = 300;

    private const ADDRESS_WINDOW = 600;

    /**
     * Count this try. Null lets it through; otherwise the seconds left to wait.
     *
     * Counted BEFORE the password is checked, so tries sent at the same moment cannot all slip
     * under the limit together. A right password takes its count back ({@see clear()}).
     */
    public static function wait(string $email, string $ip): ?int
    {
        $address = self::address($ip);
        if (RateLimiter::tooManyAttempts($address, self::PER_ADDRESS)) {
            return max(1, RateLimiter::availableIn($address));
        }

        $account = self::account($email, $ip);

        return RateLimiter::hit($account, self::ACCOUNT_WINDOW) > self::PER_ACCOUNT
            ? max(1, RateLimiter::availableIn($account))
            : null;
    }

    /** The password was wrong: it counts against the address too. */
    public static function failed(string $ip): void
    {
        RateLimiter::hit(self::address($ip), self::ADDRESS_WINDOW);
    }

    /** The password was right, or was just replaced through the emailed link: start over. */
    public static function clear(string $email, string $ip): void
    {
        RateLimiter::clear(self::account($email, $ip));
    }

    private static function account(string $email, string $ip): string
    {
        return 'login:account:'.hash('sha256', mb_strtolower(trim($email)).'|'.self::network($ip));
    }

    private static function address(string $ip): string
    {
        return 'login:address:'.self::network($ip);
    }

    /** One IPv6 visitor holds a whole /64 and can use a new address for every try: count the /64. */
    private static function network(string $ip): string
    {
        $packed = @inet_pton($ip);

        return $packed !== false && strlen($packed) === 16 ? bin2hex(substr($packed, 0, 8)) : $ip;
    }
}
