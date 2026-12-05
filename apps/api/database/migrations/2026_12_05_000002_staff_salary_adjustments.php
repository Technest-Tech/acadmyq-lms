<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A reward or a deduction on an employee's month (أنا مسلم, support #9: "احتاج امكانية خصم وحافز
 * للاشراف"). An employee has no statement: their pay is one fixed amount a month, so the row names
 * the employee and the month, and the month's net is salary + rewards − deductions.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists staff_salary_adjustments (
              id            uuid primary key default gen_random_uuid(),
              academy_id    uuid not null references academies(id) on delete cascade,
              staff_id      uuid not null references staff(id) on delete cascade,
              period_year   integer not null,
              period_month  integer not null,
              type          text not null,
              amount_minor  bigint not null,
              currency      char(3),
              reason        text not null,
              created_by    uuid references users(id) on delete set null,
              created_at    timestamptz not null default now(),
              constraint staff_salary_adjustments_month_chk check (period_month between 1 and 12),
              constraint staff_salary_adjustments_type_chk check (type in ('REWARD','DEDUCTION')),
              constraint staff_salary_adjustments_amount_chk check (amount_minor > 0)
            );
            create index if not exists staff_salary_adjustments_month_idx
              on staff_salary_adjustments (academy_id, period_year, period_month);
            create index if not exists staff_salary_adjustments_staff_idx
              on staff_salary_adjustments (staff_id, period_year, period_month);

            alter table staff_salary_adjustments enable row level security;
            alter table staff_salary_adjustments force row level security;
            drop policy if exists tenant_isolation on staff_salary_adjustments;
            create policy tenant_isolation on staff_salary_adjustments
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists staff_salary_adjustments');
    }
};
