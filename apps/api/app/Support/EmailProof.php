<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Encryption\Encrypter;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Throwable;

/**
 * The six-digit code that proves an email on the public site, and what it unlocks while it waits.
 *
 * What waits is a whole sign-up: a name, a phone, and for a course platform the hash of the password.
 * The cache is a table, and a row nobody comes back for stays in it long after its ten minutes (and
 * goes into every database backup). So the row is sealed with a key made from the nonce, the nonce
 * is only in the visitor's page, and the row is filed under the nonce's hash: the table alone, or a
 * copy of it, says nothing about who asked.
 *
 * Guessing is bounded three ways: five tries for one code, WRONG_PER_DAY for one email over all the
 * codes sent to it, and SENT_PER_DAY codes to one email, which is also what stops this door from
 * being used to fill somebody's inbox.
 */
final class EmailProof
{
    private const LIFE = 600;

    /** Between two codes to one address, while nobody typed the first. */
    private const WAIT = 90;

    private const TRIES = 5;

    private const WRONG_PER_DAY = 20;

    private const SENT_PER_DAY = 10;

    private const DAY = 86400;

    public static function key(string $email): string
    {
        return hash('sha256', strtolower(trim($email)));
    }

    /**
     * A new code for this address, or null when it has to wait: a code went out a moment ago, the
     * address had its day's codes, or this visitor had their hour's.
     *
     * @param  array<string, mixed>  $data  what the code will unlock
     * @return array{nonce: string, code: string}|null
     */
    public static function open(string $email, array $data, string $visitor): ?array
    {
        $key = self::key($email);
        $perHour = (int) config('billing.web_trial_codes_per_hour', 6);
        if (RateLimiter::tooManyAttempts('trial-codes:'.$visitor, $perHour)
            || RateLimiter::tooManyAttempts('trial-sent:'.$key, self::SENT_PER_DAY)
            || ! Cache::add('trial-send:'.$key, true, self::WAIT)) {
            return null;
        }
        // Counted here, where a message is about to go out: a form sent back for a taken address or a
        // missing field costs the visitor nothing.
        RateLimiter::hit('trial-codes:'.$visitor, 3600);
        RateLimiter::hit('trial-sent:'.$key, self::DAY);

        $nonce = Str::random(48);
        $code = (string) random_int(100000, 999999);
        Cache::put(self::ref($nonce), self::box($nonce)->encrypt([$key, $code, $data]), self::LIFE);

        return ['nonce' => $nonce, 'code' => $code];
    }

    /** The message never left: nothing waits, and the address may ask again at once. */
    public static function drop(string $nonce, string $email, string $visitor): void
    {
        Cache::forget(self::ref($nonce));
        Cache::forget('trial-send:'.self::key($email));
        RateLimiter::decrement('trial-codes:'.$visitor, 3600);
        RateLimiter::decrement('trial-sent:'.self::key($email), self::DAY);
    }

    /**
     * What the code unlocks, false when it is wrong or its time has passed, null when there were too
     * many guesses. The code stays good until {@see spend()}, so a fault on our side can be retried.
     *
     * @return array<string, mixed>|false|null
     */
    public static function check(string $nonce, string $code): array|false|null
    {
        $ref = self::ref($nonce);
        $sealed = Cache::get($ref);
        if (! is_string($sealed)) {
            return false;
        }
        try {
            [$key, $right, $data] = self::box($nonce)->decrypt($sealed);
        } catch (Throwable) {
            return false;
        }

        Cache::add($ref.':tries', 0, self::LIFE);
        if (Cache::increment($ref.':tries') > self::TRIES || RateLimiter::tooManyAttempts('trial-wrong:'.$key, self::WRONG_PER_DAY)) {
            return null;
        }
        if (! hash_equals($right, $code)) {
            RateLimiter::hit('trial-wrong:'.$key, self::DAY);

            return false;
        }

        Cache::forget('trial-send:'.$key); // The wait between codes is for codes nobody typed.
        RateLimiter::clear('trial-wrong:'.$key);

        return $data;
    }

    public static function spend(string $nonce): void
    {
        Cache::forget(self::ref($nonce));
        Cache::forget(self::ref($nonce).':tries');
    }

    private static function ref(string $nonce): string
    {
        return 'trial-code:'.hash('sha256', $nonce);
    }

    private static function box(string $nonce): Encrypter
    {
        return new Encrypter(hash_hmac('sha256', 'trial-code|'.$nonce, (string) config('app.key'), true), 'AES-256-CBC');
    }
}
