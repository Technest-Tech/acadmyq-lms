<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Models\Learner;
use App\Support\Lms\DeviceName;
use App\Support\Lms\WatchSettings;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\PersonalAccessToken;

/**
 * The devices a learner is signed in on. A device is a sign-in: one Sanctum token.
 *
 * With a limit, signing in on one device more signs out the oldest sign-in. The new one is never
 * refused: a learner with a new phone must not have to ask the trainer to be let in. A device that
 * was signed out keeps its token's row, dead, with the reason, so the learner holding it reads why
 * ({@see endedBecause}) and not just a sign-in form.
 */
final class LearnerDevices
{
    /** Signed in on more devices than the trainer allows. */
    public const OVER_LIMIT = 'signed_out_device_limit';

    /** The trainer signed this learner out everywhere. */
    public const BY_TRAINER = 'signed_out_by_trainer';

    /** How long a signed-out device can still be told why. */
    private const REMEMBER_DAYS = 60;

    /** Sign this device in, and the oldest out if that makes too many. Returns the bearer token. */
    public function signIn(Learner $learner, Request $request): string
    {
        $key = $request->input('device_key');
        $key = is_string($key) && preg_match('/^[A-Za-z0-9-]{8,64}$/', $key) === 1 ? $key : null;

        return DB::transaction(function () use ($learner, $request, $key): string {
            // Two sign-ins at once take turns here, or each would count without the other.
            Learner::query()->whereKey($learner->getKey())->lockForUpdate()->first(['id']);

            // The same browser again (its session was cleared, not signed out): it takes its own place.
            if ($key !== null) {
                $learner->tokens()->where('device_key', $key)->delete();
            }
            $learner->tokens()->whereNotNull('ended_because')->where('expires_at', '<', now()->subDays(self::REMEMBER_DAYS))->delete();

            $token = $learner->createToken('learner-site');
            $token->accessToken->forceFill(['device_key' => $key, 'device' => DeviceName::from($request->userAgent())])->save();

            $limit = WatchSettings::of((string) $learner->academy_id)['max_devices'];
            if ($limit !== null) {
                $this->end($this->extra($learner->tokens()->getQuery(), $limit), self::OVER_LIMIT);
            }

            return $token->plainTextToken;
        });
    }

    /**
     * Where a learner is signed in now, the newest sign-in first.
     *
     * @return list<array{id: string, name: ?string, signed_in_at: ?string, last_used_at: ?string}>
     */
    public function of(string $learnerId): array
    {
        return $this->live()->where('tokenable_id', $learnerId)->orderByDesc('id')->get()
            ->map(fn (PersonalAccessToken $token): array => [
                'id' => (string) $token->getKey(),
                'name' => $token->getAttribute('device'),
                'signed_in_at' => $token->created_at?->utc()->toIso8601String(),
                'last_used_at' => $token->last_used_at?->utc()->toIso8601String(),
            ])->values()->all();
    }

    /** Sign one learner out everywhere. Returns how many devices that was. */
    public function endAll(string $learnerId): int
    {
        return $this->end($this->live()->where('tokenable_id', $learnerId), self::BY_TRAINER);
    }

    /** A new limit applies to those already signed in too. Returns how many devices were signed out. */
    public function apply(string $academyId, ?int $limit): int
    {
        return $limit === null ? 0 : $this->end($this->extra($this->ofAcademy($academyId), $limit), self::OVER_LIMIT);
    }

    /**
     * How many learners are signed in on more than 1, 2, 3... devices: what a limit would touch today.
     *
     * @return array<int, int> limit => learners over it
     */
    public function learnersOver(string $academyId): array
    {
        $devices = $this->ofAcademy($academyId)->toBase()->groupBy('tokenable_id')->selectRaw('count(*) as n')->pluck('n');

        return collect(range(1, WatchSettings::MOST_DEVICES))
            ->mapWithKeys(fn (int $limit): array => [$limit => $devices->filter(fn ($n): bool => (int) $n > $limit)->count()])
            ->all();
    }

    /** Why the device holding this bearer token was signed out, or null when nothing was recorded. */
    public static function endedBecause(?string $bearer, string $academyId): ?string
    {
        $token = $bearer === null || $bearer === '' ? null : PersonalAccessToken::findToken($bearer);
        $reason = $token?->getAttribute('ended_because');
        if ($reason === null) {
            return null;
        }

        $owner = $token->tokenable;

        return $owner instanceof Learner && (string) $owner->academy_id === $academyId ? (string) $reason : null;
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** @return Builder<PersonalAccessToken> */
    private function live(): Builder
    {
        return PersonalAccessToken::query()->where('tokenable_type', (new Learner)->getMorphClass())->whereNull('ended_because');
    }

    /** @return Builder<PersonalAccessToken> `personal_access_tokens` has no academy of its own: its learners do. */
    private function ofAcademy(string $academyId): Builder
    {
        return $this->live()->whereIn('tokenable_id', Learner::query()->where('academy_id', $academyId)->select('id'));
    }

    /**
     * Of these tokens, the ones past each learner's newest `$limit`.
     *
     * @param  Builder<PersonalAccessToken>  $tokens
     * @return Builder<PersonalAccessToken>
     */
    private function extra(Builder $tokens, int $limit): Builder
    {
        $ranked = (clone $tokens)->whereNull('ended_because')->toBase()
            ->select('id')->selectRaw('row_number() over (partition by tokenable_id order by id desc) as place');

        return PersonalAccessToken::query()->whereIn('id', DB::query()->fromSub($ranked, 'ranked')->where('place', '>', $limit)->select('id'));
    }

    /** @param  Builder<PersonalAccessToken>  $tokens */
    private function end(Builder $tokens, string $reason): int
    {
        // A second ago, not now: the column keeps whole seconds and Sanctum asks for the past.
        return $tokens->update(['ended_because' => $reason, 'expires_at' => now()->subSecond()]);
    }
}
