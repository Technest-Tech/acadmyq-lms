<?php

declare(strict_types=1);

namespace App\Support;

use App\Services\Lms\SiteStanding;
use Illuminate\Support\Facades\DB;

/**
 * Why an academy is suspended (docs/lms/14 R7): `academies.suspension_kind`.
 *
 * A suspension has always been `status = 'SUSPENDED'` plus a free-text reason, and the reason was the
 * only thing that told a trial that ran out from a client the office switched off on purpose. The
 * course site needs that difference — a lapse keeps it open to the learners who already bought, a
 * deliberate suspension closes it ({@see SiteStanding}) — so it is a column, written
 * by every writer of a suspension through this class, and never worked out from the reason text.
 *
 *  - LAPSED  the plan stopped by its own lifecycle: a trial ran out (ExpireAcademyTrialsJob), a module
 *            was paused (non-payment) and nothing else stayed active.
 *  - ADMIN   a person decided: a Super Admin suspended the client, or ended its last module.
 *  - null    nothing to say (not suspended), or a suspension nobody could account for when the column
 *            was added. Readers treat it as ADMIN: closed, exactly as before.
 *
 * The reasons below are what the billing engine writes into `suspended_reason`. They stay for people
 * reading the Super Admin screens; nothing decides anything on them.
 */
final class AcademySuspension
{
    public const LAPSED = 'LAPSED';

    public const ADMIN = 'ADMIN';

    public const REASON_TRIAL_EXPIRED = 'Trial expired';

    public const REASON_ALL_PAUSED = 'All module subscriptions paused';

    public const REASON_ALL_ENDED = 'All module subscriptions ended';

    /** The academies columns that lift any suspension. */
    public const LIFTED = [
        'suspended_at' => null,
        'suspended_reason' => null,
        'suspension_kind' => null,
    ];

    /**
     * The academies columns that suspend the client for `$kind`.
     *
     * A deliberate suspension is never softened into a lapse: when the client is already suspended by
     * a person (or for a reason nobody can account for), a lifecycle stop on top of it keeps that
     * kind. A person's decision does replace a lapse. Runs inside the academy's (Super Admin) context.
     *
     * @return array<string, mixed>
     */
    public static function columns(string $academyId, string $kind, ?string $reason): array
    {
        $current = DB::table('academies')->where('id', $academyId)->first(['status', 'suspension_kind']);
        if ($kind === self::LAPSED && $current !== null && (string) $current->status === 'SUSPENDED'
            && $current->suspension_kind !== self::LAPSED) {
            $kind = $current->suspension_kind;
        }

        return [
            'status' => 'SUSPENDED',
            // With its offset: a naive timestamp lands off by the server's zone (SiteStanding reads it).
            'suspended_at' => now()->toIso8601String(),
            'suspended_reason' => $reason,
            'suspension_kind' => $kind,
            'updated_at' => now(),
        ];
    }
}
