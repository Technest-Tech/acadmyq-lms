<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Two asks from the office (2026-12-24 and 12-26). Every column is empty until an academy
 * with the switch writes it, and an empty one reads exactly as before.
 *
 *   • `payout_adjustments.effective_on` — the day a reward or a deduction is for. A salary window used
 *     to read it by the day it was typed, so one typed on 30 November while paying the window that
 *     closed on the 20th showed up again in the next window (`salary_rewards`).
 *
 *   • `teachers.removed_at` / `staff.removed_at` — deleted for good, as opposed to archived
 *     (`deleted_at` alone), which can come back (`roster_archive`). The row stays: the lessons they
 *     gave are the families' bills and the salaries already paid.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table payout_adjustments add column if not exists effective_on date null;
            alter table teachers add column if not exists removed_at timestamptz null;
            alter table staff add column if not exists removed_at timestamptz null;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table staff drop column if exists removed_at;
            alter table teachers drop column if exists removed_at;
            alter table payout_adjustments drop column if exists effective_on;
        SQL);
    }
};
