<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Existing promises without a time keep their whole academy-local day.
        DB::unprepared(<<<'SQL'
            alter table crm_leads
                add column follow_up_time time(0),
                add column next_action text,
                add column prospect_name text,
                add column assignee_id uuid references users(id) on delete set null,
                add column payment_state text check (payment_state in ('PENDING','CONFIRMED')),
                add column quote_minor bigint check (quote_minor > 0),
                add column quote_currency varchar(3),
                add column work_version integer not null default 0,
                add constraint crm_time_has_date check (follow_up_at is not null or follow_up_time is null);
            create index crm_team_queue on crm_leads (academy_id, assignee_id, follow_up_at, follow_up_time) where deleted_at is null;
            create index crm_team_phone on crm_leads (academy_id, whatsapp_phone) where deleted_at is null;
            create table crm_settings (
                academy_id uuid primary key references academies(id) on delete cascade,
                delays jsonb not null
            );
            alter table crm_settings enable row level security;
            alter table crm_settings force row level security;
            create policy tenant_isolation on crm_settings
                using (academy_id = app.current_academy_id())
                with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop index crm_team_phone;
            drop index crm_team_queue;
            alter table crm_leads drop column follow_up_time, drop column next_action,
                drop column prospect_name, drop column assignee_id, drop column payment_state,
                drop column quote_minor, drop column quote_currency, drop column work_version;
            drop table crm_settings;
        SQL);
    }
};
