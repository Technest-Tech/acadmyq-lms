<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\Crm\InboxAlerts;
use Illuminate\Console\Command;
use Illuminate\Database\QueryException;

/**
 * One sweep of the sales lines (see {@see InboxAlerts}): Claude reads the conversations that went
 * quiet, the staff groups are told who has waited too long, and the day's report goes out at its
 * hour. The scheduler runs it every minute; by hand it is safe: a wait is announced twice at most
 * and a group gets one report a day.
 *
 *   php artisan crm:inbox
 */
final class SweepCrmInbox extends Command
{
    protected $signature = 'crm:inbox';

    protected $description = 'Sales WhatsApp lines: read quiet conversations, tell the staff group who is waiting, send the day\'s report.';

    public function handle(InboxAlerts $alerts): int
    {
        try {
            $done = $alerts->sweep();
        } catch (QueryException $e) {
            // A deploy swaps the code minutes before it migrates: until the tables exist there is
            // nothing to sweep, and that is not a failed run.
            if (in_array($e->getCode(), ['42883', '42P01', '42703'], true)) {
                return self::SUCCESS;
            }
            throw $e;
        }

        foreach ($done as $academyId => $n) {
            $this->line("{$academyId}: read {$n['read']}, payments {$n['payments']}, alerts {$n['alerts']}, report {$n['report']}".(isset($n['agent']) ? ", assistant looked ({$n['agent']})" : ''));
        }

        return self::SUCCESS;
    }
}
