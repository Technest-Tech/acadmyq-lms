<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Where an employee's salary goes — the same pair a teacher has (2026_09_09_000002): InstaPay or a
 * wallet, and the address or number to send to. Ahmed 2026-11-30: the salaries page shows the
 * team's salaries with each person's transfer number beside them, ready to copy, so the person
 * making the transfers stops hunting for it in WhatsApp. Both set or both null, as for teachers.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table staff
              add column if not exists payout_method text,
              add column if not exists payout_handle text;
            alter table staff drop constraint if exists staff_payout_method_ck;
            alter table staff add constraint staff_payout_method_ck
              check (payout_method is null or payout_method in ('INSTAPAY', 'WALLET'));
            alter table staff drop constraint if exists staff_payout_pair_ck;
            alter table staff add constraint staff_payout_pair_ck
              check ((payout_method is null) = (payout_handle is null));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table staff
              drop constraint if exists staff_payout_pair_ck,
              drop constraint if exists staff_payout_method_ck,
              drop column if exists payout_method,
              drop column if exists payout_handle;
        SQL);
    }
};
