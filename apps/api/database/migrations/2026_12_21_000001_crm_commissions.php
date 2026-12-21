<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Sales commission (Ahmed 2026-12-21): a fixed amount for each lead a rep brings to a confirmed
 * payment, set per section.
 *
 *   • the rate  — `commission_minor` on each entry of `crm_settings.departments`, and
 *     `crm_settings.commission_minor` for a lead that is in no section.
 *   • the ledger — `crm_commissions`: one live row per lead, written the moment its rep confirms
 *     the payment. `adjustment_id` is the reward it put on that rep's salary for the month
 *     (`staff_salary_adjustments`), when the rep is on the staff list. A manager takes a commission
 *     back by voiding it, which removes the reward too.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table crm_settings add column commission_minor bigint;

            create table crm_commissions (
                id            uuid primary key default uuid_generate_v7(),
                academy_id    uuid not null references academies(id) on delete cascade,
                lead_id       uuid not null references crm_leads(id) on delete cascade,
                user_id       uuid not null references users(id) on delete cascade,
                department    text,
                amount_minor  bigint not null check (amount_minor > 0),
                currency      char(3) not null,
                earned_at     timestamptz not null default now(),
                period_year   integer not null,
                period_month  integer not null check (period_month between 1 and 12),
                adjustment_id uuid references staff_salary_adjustments(id) on delete set null,
                voided_at     timestamptz,
                voided_by     uuid references users(id) on delete set null
            );
            create unique index crm_commissions_lead_uidx on crm_commissions (lead_id) where voided_at is null;
            create index crm_commissions_month_idx on crm_commissions (academy_id, period_year, period_month);
            alter table crm_commissions enable row level security;
            alter table crm_commissions force row level security;
            create policy tenant_isolation on crm_commissions
                using (academy_id = app.current_academy_id())
                with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop table if exists crm_commissions;
            alter table crm_settings drop column commission_minor;
        SQL);
    }
};
