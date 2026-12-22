<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Support\LmsSite;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The one-time links a learner chooses a password with: the one they ask for when they forgot it, and
 * the one that comes with an account somebody else opened for them.
 *
 * Only a hash is stored: the plain token exists in the delivered link and nowhere else, so a dump of
 * `learner_password_resets` hands out no live links.
 */
final class PasswordLinks
{
    /** Refuse to mint more than this many live tokens for one learner (anti-spam). */
    public const MAX_LIVE = 5;

    /** Are there already too many links out for this learner? */
    public static function tooMany(string $learnerId): bool
    {
        return DB::table('learner_password_resets')
            ->where('learner_id', $learnerId)
            ->whereNull('used_at')
            ->where('expires_at', '>', self::at(now()))
            ->count() >= self::MAX_LIVE;
    }

    /** Make one. The answer is the path on the learner site (`/reset-password?token=…`). */
    public static function mint(string $academyId, string $learnerId, int $minutes, string $channel): string
    {
        $token = Str::random(48);
        DB::table('learner_password_resets')->insert([
            'id' => (string) Str::uuid(),
            'academy_id' => $academyId,
            'learner_id' => $learnerId,
            'token_hash' => hash('sha256', $token),
            'channel' => $channel,
            'expires_at' => self::at(now()->addMinutes($minutes)),
            'created_at' => now(),
        ]);

        return '/reset-password?token='.urlencode($token);
    }

    /** Was a link sent to this learner in the last `$seconds`? */
    public static function sentWithin(string $learnerId, int $seconds): bool
    {
        return DB::table('learner_password_resets')->where('learner_id', $learnerId)
            ->where('created_at', '>', self::at(now()->subSeconds($seconds)))->exists();
    }

    /** End this learner's open links, but for the last `$keep`. */
    public static function retire(string $learnerId, int $keep): void
    {
        $live = DB::table('learner_password_resets')->where('learner_id', $learnerId)->whereNull('used_at')
            ->orderByDesc('created_at')->pluck('id')->slice($keep);
        DB::table('learner_password_resets')->whereIn('id', $live)->update(['used_at' => now()]);
    }

    /** The absolute address of a path on this academy's site. Falls back to the app origin when subdomains are off. */
    public static function on(string $academyId, string $path): string
    {
        $base = LmsSite::urlFor($academyId) ?? '';
        if ($base === '' || str_starts_with($base, '/')) {
            $base = rtrim((string) (config('app.frontend_url') ?: config('app.url')), '/').$base;
        }

        return rtrim($base, '/').$path;
    }

    /**
     * An instant Postgres cannot misread.
     *
     * The query builder binds a Carbon as a NAIVE 'Y-m-d H:i:s' string, which Postgres then reads in
     * the SESSION time zone — Africa/Cairo here, while the app runs in UTC. A bare
     * `now()->addHour()` therefore lands three hours EARLIER than intended, so a one-hour reset
     * token is born already expired. Binding an offset-carrying ISO-8601 string removes the guess.
     */
    private static function at(Carbon $moment): string
    {
        return $moment->toIso8601String();
    }
}
