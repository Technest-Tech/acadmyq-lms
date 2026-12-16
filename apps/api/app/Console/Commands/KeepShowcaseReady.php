<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Demo\ShowcasePool;
use Illuminate\Console\Command;

/**
 * Keeps the public demo stocked ({@see ShowcasePool}): run every minute by the showcase deployment's
 * scheduler, and by hand once after it is set up, to fill it before the first visitor.
 */
final class KeepShowcaseReady extends Command
{
    protected $signature = 'showcase:keep';

    protected $description = 'Showcase deployment only: keep ready-made demo academies waiting and remove the used ones';

    public function handle(ShowcasePool $pool): int
    {
        if (! ShowcasePool::isolated()) {
            $this->error('This is not the isolated showcase deployment. Nothing was done.');

            return self::FAILURE;
        }

        $done = $pool->keep(fn (string $line) => $this->line($line));
        if ($done === null) {
            $this->line('Another run is already at it.');

            return self::SUCCESS;
        }
        $this->info("Built {$done['built']}, removed {$done['removed']}, failed {$done['failed']}.");

        return $done['failed'] > 0 ? self::FAILURE : self::SUCCESS;
    }
}
