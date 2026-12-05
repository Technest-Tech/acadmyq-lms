<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A substitute's lesson paid by hand, outside the monthly statement (أنا مسلم, 2026-12-05: the
 * office pays its substitutes week by week, and the same lessons came back on the month's salary).
 *
 * "Paid" is one deduction on the statement holding the lesson's line, for the line's amount, marked
 * `SUBSTITUTE_PAID` and tied to the lesson: the line stays where it was earned, the statement owes
 * that much less, and unmarking deletes the row. One per lesson.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table payout_adjustments drop constraint if exists payout_adjustments_source_chk;
            alter table payout_adjustments
                add constraint payout_adjustments_source_chk
                check (source in ('MANUAL','QUALITY','AUTO_UNREPORTED','SUBSTITUTE_PAID'));

            create unique index if not exists payout_adjustments_substitute_paid_uniq
              on payout_adjustments (session_id) where source = 'SUBSTITUTE_PAID';
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop index if exists payout_adjustments_substitute_paid_uniq;
            delete from payout_adjustments where source = 'SUBSTITUTE_PAID';
            alter table payout_adjustments drop constraint if exists payout_adjustments_source_chk;
            alter table payout_adjustments
                add constraint payout_adjustments_source_chk
                check (source in ('MANUAL','QUALITY','AUTO_UNREPORTED'));
        SQL);
    }
};
