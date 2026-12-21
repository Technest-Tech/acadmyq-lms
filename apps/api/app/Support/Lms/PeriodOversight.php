<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Support\SubscriptionStanding;
use Illuminate\Support\Facades\DB;

/**
 * Every course-platform client's trial or paid period, for the Super Admin (docs/lms/v1 V1-07, A11):
 * who is paid until when, and who ran out without a renewal. One cross-tenant read through the
 * audited hatch `app.admin_lms_periods()` (SUPER_ADMIN only), each row read the way the trainer's
 * own dashboard reads it ({@see SubscriptionStanding}).
 */
final class PeriodOversight
{
    /**
     * @return array<string, array{module: string, standing: array{state: string, ends_at: ?string, days_left: ?int, since: ?string, interval: ?string, warn: bool}}>
     */
    public static function all(): array
    {
        $rows = json_decode((string) DB::selectOne('select app.admin_lms_periods() as p')->p, true);

        $out = [];
        foreach (is_array($rows) ? $rows : [] as $row) {
            $out[(string) $row['academy_id']] = [
                'module' => (string) $row['module'],
                'standing' => SubscriptionStanding::of($row),
            ];
        }

        return $out;
    }
}
