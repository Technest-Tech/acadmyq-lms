<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Http\Middleware\EnsureCourseSiteOpen;
use App\Services\ModuleBilling;
use App\Support\AcademySuspension;
use App\Support\Entitlement;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * What a client's public course site may do right now (docs/lms/14 R7) — the ONE answer, read by the
 * site's guard ({@see EnsureCourseSiteOpen}), by the sale rule ({@see CourseSale})
 * and by the staff sign-in.
 *
 *  - OPEN    the course platform is live, on a trial or a paid period. Everything works.
 *  - LAPSED  the plan ended by its own lifecycle: a trial ran out, the module was paused for
 *            non-payment or not renewed. The site stays up for the people who already have
 *            something there — they sign in, play what they own, download their books, see their
 *            orders and certificates — and nothing new starts: no account, no code, no order, no
 *            free join, no booking. Every course and book reads "not available".
 *  - CLOSED  404, exactly as before: a Super Admin suspended the client on purpose, the client is
 *            deleted, it never had the course platform (or the module was removed), or the lapse is
 *            older than `lms.lapsed_access_days`.
 *
 * A lapse and a deliberate suspension both leave `academies.status = 'SUSPENDED'`. They are told
 * apart by `academies.suspension_kind` ({@see AcademySuspension}), which every writer sets; a suspended
 * academy without a kind is one nobody could account for, and stays closed.
 *
 * Every read here runs under the academy's own tenant context (the learner request's, or the one the
 * sign-in opens after the password was checked).
 */
final class SiteStanding
{
    public const OPEN = 'OPEN';

    public const LAPSED = 'LAPSED';

    public const CLOSED = 'CLOSED';

    /** Where the site's guard leaves the answer for the rest of the request. */
    public const ATTRIBUTE = 'lms_site_standing';

    /** The code every "nothing new starts" refusal carries; the learner site translates it. */
    public const REFUSAL_CODE = 'site_lapsed';

    public static function of(string $academyId): string
    {
        $academy = self::academy($academyId);
        if ($academy === null || $academy->deleted_at !== null) {
            return self::CLOSED;
        }

        if ((string) $academy->status !== 'SUSPENDED' && Entitlement::hasCapability($academyId, 'lms')) {
            return self::OPEN;
        }

        $since = self::lapsedSince($academyId, $academy);
        if ($since === null) {
            return self::CLOSED;
        }

        $days = config('lms.lapsed_access_days');
        if (is_numeric($days) && $since->addDays(max(0, (int) $days))->isPast()) {
            return self::CLOSED;
        }

        return self::LAPSED;
    }

    /**
     * What a visitor of the site meets: the plan's own standing, with the office's stop on sales over
     * it. A live site the office stopped selling on behaves exactly as a lapsed one: what learners own
     * keeps working and nothing new starts. The trainer's panel is untouched ({@see of()} stays OPEN).
     */
    public static function forVisitors(string $academyId): string
    {
        $standing = self::of($academyId);

        return $standing === self::OPEN && app(ModuleBilling::class)->salesPausedAt($academyId) !== null
            ? self::LAPSED
            : $standing;
    }

    /**
     * When the course platform stopped by its lifecycle, or null when it did not (it is live, it was
     * switched off on purpose, the client is deleted or never had it).
     *
     * Unaffected by `lms.lapsed_access_days`: that window is the learners', and the trainer's way back
     * (the sign-in's renewal answer) stays open after it.
     */
    public static function lapsedSince(string $academyId, ?object $academy = null): ?CarbonImmutable
    {
        $academy ??= self::academy($academyId);
        if ($academy === null || $academy->deleted_at !== null) {
            return null;
        }

        $suspended = (string) $academy->status === 'SUSPENDED';
        if ($suspended && $academy->suspension_kind !== AcademySuspension::LAPSED) {
            return null;
        }

        $modules = app(ModuleBilling::class);
        if ($modules->all($academyId)->isEmpty()) {
            // An academy the module engine never touched (pre-module plan on academies.plan_id): its
            // whole plan lapsed with the academy.
            return $suspended && Entitlement::hasCapability($academyId, 'lms')
                ? self::time($academy->suspended_at)
                : null;
        }

        // The row that governs the course platform, by name or by plan; ENDED is not one of them.
        $sub = $modules->container($academyId, 'LMS');
        if ($sub === null) {
            return null;
        }

        $trialEnd = $sub->is_trial && $sub->trial_end !== null ? self::time($sub->trial_end) : null;

        if ($sub->status === 'PAUSED') {
            return self::time($sub->paused_at ?? null)
                ?? $trialEnd
                ?? self::time($academy->suspended_at)
                ?? self::time($sub->updated_at);
        }

        // A trial that ended before tonight's sweep paused it already grants nothing.
        if ($sub->status === 'ACTIVE' && $trialEnd !== null && ! $trialEnd->isFuture()) {
            return $trialEnd;
        }

        return null;
    }

    /** The answer the site's guard left on this request; OPEN anywhere else (the staff panel, a job). */
    public static function current(): string
    {
        return (string) (request()->attributes->get(self::ATTRIBUTE) ?? self::OPEN);
    }

    public static function isLapsed(): bool
    {
        return self::current() === self::LAPSED;
    }

    /**
     * Refuse anything new on a lapsed site — an account, a code, an order, a free join, a booking —
     * before it writes a row (the request's transaction commits on a refusal).
     */
    public static function refuseNew(): void
    {
        if (self::isLapsed()) {
            abort(response()->json([
                'code' => self::REFUSAL_CODE,
                'message' => 'This site is not taking new sign-ups or orders right now. If you already have courses here, sign in to keep learning.',
            ], 422));
        }
    }

    private static function academy(string $academyId): ?object
    {
        return DB::table('academies')->where('id', $academyId)
            ->first(['status', 'deleted_at', 'suspension_kind', 'suspended_at']);
    }

    private static function time(mixed $value): ?CarbonImmutable
    {
        return $value === null || $value === '' ? null : CarbonImmutable::parse((string) $value);
    }
}
