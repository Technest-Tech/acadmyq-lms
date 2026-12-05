<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A due package set aside (Sobol, 2026-12-05): the student stopped and has not paid, the office
 * will chase the family later, and the row was in the way of the families it collects from every
 * day.
 *
 * Only where it is LISTED changes — off the Due tab and its badge, onto the "set aside" tab beside
 * it. The bill, the family's balance and the accounts still carry the debt, and the row leaves by
 * itself once it is paid.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table lesson_packages add column if not exists due_set_aside_at timestamptz;

            comment on column lesson_packages.due_set_aside_at is
              'Set when the office moved this unpaid package off the Due list (student stopped, to be chased later). Display only; the debt is unchanged.';
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('alter table lesson_packages drop column if exists due_set_aside_at;');
    }
};
