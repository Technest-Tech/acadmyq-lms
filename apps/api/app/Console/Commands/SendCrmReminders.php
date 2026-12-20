<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\Crm\LeadReminders;
use Illuminate\Console\Command;
use Illuminate\Database\QueryException;

/**
 * One sweep of the sales desk's WhatsApp reminders (see {@see LeadReminders}). The scheduler runs
 * it every minute; by hand it is safe — a group is told once per day and hour.
 *
 *   php artisan crm:reminders
 */
final class SendCrmReminders extends Command
{
    protected $signature = 'crm:reminders';

    protected $description = 'Tell each academy\'s sales WhatsApp group which leads are waiting, at its hours.';

    public function handle(LeadReminders $reminders): int
    {
        try {
            $sent = $reminders->runDue();
        } catch (QueryException $e) {
            // A deploy swaps the code minutes before it migrates: until the tables exist there is
            // nothing to send, and that is not a failed run.
            if (in_array($e->getCode(), ['42883', '42P01', '42703'], true)) {
                return self::SUCCESS;
            }
            throw $e;
        }

        foreach ($sent as $academyId => $count) {
            $this->line("{$academyId}: {$count} message(s)");
        }

        return self::SUCCESS;
    }
}
