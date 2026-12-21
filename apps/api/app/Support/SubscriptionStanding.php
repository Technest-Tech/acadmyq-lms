<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Carbon;

/**
 * Where a client stands on one module subscription, in the words a screen uses (docs/lms/v1 V1-07):
 *
 *   trial        on trial; `ends_at` and whole `days_left`
 *   trial_ended  the trial ran out (or was paused when it did); `since` is when
 *   active       paid; `ends_at` is the end of the paid period (null when no period was ever set)
 *   ended        paid, and the period ran out without a renewal; `since` is when. The client keeps
 *                working — a paying client is stopped only when the owner says so — but it is shown,
 *                to the client and to the Super Admin
 *   paused       the Super Admin paused the module
 *
 * `warn` is true from `billing.warn_trial_days` before a trial ends and `billing.warn_paid_days`
 * before a paid period ends, and from then on while it stays ended. One reading for every screen
 * (the trainer's dashboard, the LMS oversight, the needs-attention list), so they never disagree.
 */
final class SubscriptionStanding
{
    /**
     * @param  object|array<string,mixed>  $sub  a module_subscriptions row (status, is_trial, trial_end, current_period_end, billing_interval)
     * @return array{state: string, ends_at: ?string, days_left: ?int, since: ?string, interval: ?string, warn: bool}
     */
    public static function of(object|array $sub, ?Carbon $now = null): array
    {
        $sub = (object) $sub;
        $now ??= now();
        $trial = (bool) ($sub->is_trial ?? false);
        $interval = isset($sub->billing_interval) ? (string) $sub->billing_interval : null;
        $end = $trial ? self::at($sub->trial_end ?? null) : self::at($sub->current_period_end ?? null);

        $out = ['state' => 'active', 'ends_at' => null, 'days_left' => null, 'since' => null, 'interval' => $trial ? null : $interval, 'warn' => false];

        if (($sub->status ?? null) === 'PAUSED') {
            return $trial
                ? ['state' => 'trial_ended', 'since' => $end?->toIso8601String(), 'warn' => true] + $out
                : ['state' => 'paused', 'warn' => true] + $out;
        }

        if ($end === null) {
            return ['state' => $trial ? 'trial' : 'active'] + $out;
        }

        if (! $end->greaterThan($now)) {
            return ['state' => $trial ? 'trial_ended' : 'ended', 'since' => $end->toIso8601String(), 'warn' => true] + $out;
        }

        $daysLeft = (int) ceil($now->diffInSeconds($end, true) / 86400);
        $warnDays = $trial ? (int) config('billing.warn_trial_days', 3) : (int) config('billing.warn_paid_days', 14);

        return [
            'state' => $trial ? 'trial' : 'active',
            'ends_at' => $end->toIso8601String(),
            'days_left' => $daysLeft,
            'warn' => $daysLeft <= $warnDays,
        ] + $out;
    }

    private static function at(mixed $value): ?Carbon
    {
        return is_string($value) && $value !== '' ? Carbon::parse($value)->utc() : null;
    }
}
