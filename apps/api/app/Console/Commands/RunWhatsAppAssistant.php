<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\Whatsapp\Assistant;
use Illuminate\Console\Command;
use Illuminate\Database\QueryException;

/**
 * One sweep of the WhatsApp assistant's daily summaries (see {@see Assistant}). The scheduler runs
 * it every minute; by hand it is safe — a summary is sent once per academy, day and hour.
 *
 *   php artisan whatsapp:assistant
 */
final class RunWhatsAppAssistant extends Command
{
    protected $signature = 'whatsapp:assistant';

    protected $description = 'Post the day\'s summary into each academy\'s WhatsApp assistant group at its hours.';

    public function handle(Assistant $assistant): int
    {
        try {
            $sent = $assistant->runDue();
        } catch (QueryException $e) {
            // A deploy swaps the code minutes before it migrates: until the assistant's tables
            // exist there is nothing to send, and that is not a failed run.
            if (in_array($e->getCode(), ['42883', '42P01'], true)) {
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
