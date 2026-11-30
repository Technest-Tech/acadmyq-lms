<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "Transferred" beside an employee's salary for a month (Ahmed 2026-11-30: "ضيف تم التحويل" on the
 * team salaries). A teacher's tick lives on their monthly statement (payouts.transferred_*); an
 * employee has no statement — their pay is one fixed amount a month — so the tick is its own row:
 * one per employee per month, carrying what was sent then. A note, not a payment: no money moves.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists staff_salary_transfers (
              id              uuid primary key default gen_random_uuid(),
              academy_id      uuid not null references academies(id) on delete cascade,
              staff_id        uuid not null references staff(id) on delete cascade,
              period_year     integer not null,
              period_month    integer not null,
              amount_minor    bigint not null default 0,
              currency        char(3),
              transferred_at  timestamptz not null default now(),
              transferred_by  uuid references users(id) on delete set null,
              created_at      timestamptz not null default now(),
              constraint staff_salary_transfers_month_chk check (period_month between 1 and 12),
              constraint staff_salary_transfers_amount_chk check (amount_minor >= 0)
            );
            create unique index if not exists staff_salary_transfers_once_uidx
              on staff_salary_transfers (staff_id, period_year, period_month);
            create index if not exists staff_salary_transfers_academy_idx
              on staff_salary_transfers (academy_id, period_year, period_month);

            alter table staff_salary_transfers enable row level security;
            alter table staff_salary_transfers force row level security;
            drop policy if exists tenant_isolation on staff_salary_transfers;
            create policy tenant_isolation on staff_salary_transfers
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists staff_salary_transfers');
    }
};
