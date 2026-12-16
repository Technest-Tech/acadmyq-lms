<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Demo\TrialAcademies;
use App\Demo\WebTrials;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Throwable;

/**
 * Builds a sales lead's trial academy ({@see TrialAcademies::build()}). Queued because living
 * through a month of lessons, bills and salaries takes longer than a web request may.
 *
 * One try: a second run would find the id already taken or already failed, and the page offers
 * the retry itself. The timeout stays under the database queue's `retry_after` (900 s) so a slow
 * build is never picked up twice.
 */
final class BuildTrialAcademyJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 1;

    public int $timeout = 600;

    public function __construct(public readonly string $leadId, public bool $webTrial = false) {}

    public function handle(TrialAcademies $trials): void
    {
        $trials->build($this->leadId, $this->webTrial ?? false);
        if ($this->webTrial ?? false) {
            WebTrials::announce($this->leadId);
        }
    }

    /** The worker was killed (timeout, restart): say so on the lead instead of "building" forever. */
    public function failed(?Throwable $e): void
    {
        $this->giveUp($e);
        if ($this->webTrial ?? false) {
            WebTrials::announce($this->leadId);
        }
    }

    /** Mark an unfinished build as failed. */
    public function giveUp(?Throwable $e): void
    {
        DB::transaction(function () use ($e): void {
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
            DB::table('sales_leads')->where('id', $this->leadId)->where('trial_status', 'BUILDING')->update([
                'trial_status' => 'FAILED',
                'trial_error' => Str::limit($e?->getMessage() ?? 'The build did not finish.', 500),
                'updated_at' => now(),
            ]);
        });
    }
}
