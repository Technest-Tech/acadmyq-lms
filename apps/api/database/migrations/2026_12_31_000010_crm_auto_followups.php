<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * المتابعة التلقائية (Ahmed 2026-12-31): the customers a sales desk forgets. One row is one
 * message the desk's own follow-up decided on for a lead: who, from which line, in which language,
 * which of the approved texts, and what became of it. In a trial run (`DRY`) nothing leaves; the
 * rows are the list the owner reads before he lets it send.
 *
 * Additive. See App\Services\Crm\AutoFollowUps.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists crm_auto_followups (
              id         uuid primary key,
              academy_id uuid not null references academies(id) on delete cascade,
              lead_id    uuid not null references crm_leads(id) on delete cascade,
              chat_id    uuid references crm_chats(id) on delete set null,
              line_id    uuid references crm_inbox_lines(id) on delete set null,
              kind       text not null check (kind in ('UNANSWERED', 'SILENT', 'DUE', 'FORM')),
              step       smallint not null default 1,
              lang       text not null check (lang in ('ar', 'en', 'fr')),
              body       text not null,
              status     text not null check (status in ('DRY', 'QUEUED', 'SENT', 'FAILED')),
              wa_id      text,
              error      text,
              created_at timestamptz not null default now(),
              sent_at    timestamptz
            );
            create index if not exists crm_auto_followups_lead_idx on crm_auto_followups (academy_id, lead_id, created_at);
            create index if not exists crm_auto_followups_day_idx on crm_auto_followups (academy_id, line_id, created_at);

            alter table crm_auto_followups enable row level security;
            alter table crm_auto_followups force row level security;
            drop policy if exists tenant_isolation on crm_auto_followups;
            create policy tenant_isolation on crm_auto_followups
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
            SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists crm_auto_followups');
    }
};
