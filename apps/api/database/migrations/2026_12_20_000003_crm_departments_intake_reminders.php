<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Three things a sales desk with more than one section needs (Ahmed 2026-12-20, Alrayan first:
 * a French section and an English one):
 *
 *   • departments — a lead belongs to one section, and a section's people see only its leads.
 *     The list lives in `crm_settings.departments`: [{code, name, members: [user id], group_jid,
 *     group_name}]. A lead with no department is in nobody's section, so everybody sees it.
 *   • intake      — what the academy's own site knows about a lead (campaign, ad, country, page,
 *     device, the form's answers) arrives with it and is kept as sent in `crm_leads.intake`.
 *     `ext_ref` is the sender's own id for the lead, so a retry never adds it twice.
 *   • reminders   — `crm_settings.reminders` {enabled, times, group_jid, group_name}: at those
 *     hours the academy's WhatsApp number tells the sales group who is waiting. `crm_reminder_log`
 *     is what was sent and the guard that an hour is sent once.
 */
return new class extends Migration
{
    private function role(string $key): string
    {
        $role = (string) config("database.rls.{$key}");
        if (! preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $role)) {
            throw new RuntimeException("Invalid RLS role identifier for {$key}: {$role}");
        }

        return $role;
    }

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table crm_leads
                add column department text,
                add column intake jsonb,
                add column ext_ref text;
            create unique index crm_leads_ext_ref_uidx on crm_leads (academy_id, ext_ref) where ext_ref is not null;
            create index crm_leads_department_idx on crm_leads (academy_id, department) where deleted_at is null;

            alter table crm_settings
                alter column delays set default '{}'::jsonb,
                add column departments jsonb not null default '[]'::jsonb,
                add column reminders jsonb not null default '{}'::jsonb;

            create table crm_reminder_log (
                id          uuid primary key default uuid_generate_v7(),
                academy_id  uuid not null references academies(id) on delete cascade,
                dedupe_key  text,
                target      text not null,
                department  text,
                body        text,
                leads       integer not null default 0,
                status      text not null check (status in ('CLAIMED','SENT','FAILED','EMPTY')),
                error       text,
                created_at  timestamptz not null default now()
            );
            create unique index crm_reminder_log_dedupe_uidx on crm_reminder_log (academy_id, dedupe_key) where dedupe_key is not null;
            create index crm_reminder_log_recent_idx on crm_reminder_log (academy_id, created_at desc);
            alter table crm_reminder_log enable row level security;
            alter table crm_reminder_log force row level security;
            create policy tenant_isolation on crm_reminder_log
                using (academy_id = app.current_academy_id())
                with check (academy_id = app.current_academy_id());

            create or replace function app.crm_reminder_academies()
            returns setof uuid
            language sql stable security definer
            set search_path = public, app
            as $$
              select s.academy_id
                from crm_settings s
                join academies ac on ac.id = s.academy_id
               where s.reminders->>'enabled' = 'true'
                 and ac.status in ('ACTIVE', 'TRIAL');
            $$;
        SQL);

        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');
        // The function runs as the bypass role, which holds no table rights until given them.
        DB::unprepared("grant select on crm_settings, academies to {$bypass};");
        DB::unprepared("alter function app.crm_reminder_academies() owner to {$bypass};");
        DB::unprepared('revoke all on function app.crm_reminder_academies() from public;');
        DB::unprepared("grant execute on function app.crm_reminder_academies() to {$app};");
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop function if exists app.crm_reminder_academies();
            drop table if exists crm_reminder_log;
            alter table crm_settings drop column departments, drop column reminders, alter column delays drop default;
            drop index if exists crm_leads_department_idx;
            drop index if exists crm_leads_ext_ref_uidx;
            alter table crm_leads drop column department, drop column intake, drop column ext_ref;
        SQL);
    }
};
