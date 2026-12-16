<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\DB;

final class WebTrialAccess
{
    /** Close the gap before the nightly sweep. Run within the academy's tenant context. */
    public static function expired(string $academyId): bool
    {
        return DB::table('module_subscriptions')
            ->where('academy_id', $academyId)
            ->where('module', 'MANAGEMENT')
            ->where('is_trial', true)
            ->where('overrides->web_trial', true)
            ->where('trial_end', '<=', now()->toIso8601String())
            ->whereNotExists(fn ($q) => $q->from('module_subscriptions as other')
                ->where('other.academy_id', $academyId)
                ->where('other.status', 'ACTIVE')
                ->where(fn ($q) => $q->where('other.is_trial', false)->orWhere('other.trial_end', '>', now()->toIso8601String())))
            ->exists();
    }
}
