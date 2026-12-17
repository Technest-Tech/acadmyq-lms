<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\DemoBookings;
use Illuminate\Console\Command;
use Illuminate\Database\QueryException;

/**
 * Send the booking confirmations and reminders that have come due (see {@see DemoBookings}). The
 * scheduler runs it every minute; by hand it is safe, each message is sent once.
 *
 *   php artisan demo:booking-messages
 */
final class SendDemoBookingMessages extends Command
{
    protected $signature = 'demo:booking-messages';

    protected $description = 'WhatsApp the confirmations and reminders of calls booked on the public site.';

    public function handle(DemoBookings $bookings): int
    {
        try {
            $this->line($bookings->sendDue().' message(s)');
        } catch (QueryException $e) {
            // A deploy swaps the code minutes before it migrates.
            if (! in_array($e->getCode(), ['42P01', '42703'], true)) {
                throw $e;
            }
        }

        return self::SUCCESS;
    }
}
