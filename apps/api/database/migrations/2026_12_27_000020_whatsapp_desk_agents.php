<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * مساعد لكل قسم (Ahmed 2026-12-27, part of `whatsapp.desks`): the supervision and the payments
 * desks get an assistant of their own beside the sales one. Their looks, their words and what
 * their teams answered live in the tables the sales assistant already has, so each row now says
 * which desk it belongs to; everything written so far is the sales desk's.
 *
 * The minute sweep's list visits an academy whose assistant is on at ANY desk, even with no
 * read-only number linked.
 *
 * Additive: with no such assistant switched on nothing changes for any academy.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            do $$
            declare t text;
            begin
              foreach t in array array['crm_agent_runs', 'crm_agent_actions', 'crm_agent_heard'] loop
                execute format('alter table %I add column if not exists desk text not null default ''SALES''', t);
                execute format('alter table %I drop constraint if exists %I', t, t || '_desk_chk');
                execute format('alter table %I add constraint %I check (desk in (''SALES'', ''SUPERVISION'', ''PAYMENTS''))', t, t || '_desk_chk');
              end loop;
            end $$;
            create index if not exists crm_agent_runs_desk_idx on crm_agent_runs (academy_id, desk, started_at desc);
            create index if not exists crm_agent_actions_desk_idx on crm_agent_actions (academy_id, desk, created_at desc);

            create or replace function app.crm_inbox_academies()
            returns setof uuid
            language sql stable security definer
            set search_path = public, app
            as $$
              select ac.id
                from academies ac
               where ac.status in ('ACTIVE', 'TRIAL')
                 and (exists (select 1 from crm_inbox_lines l where l.academy_id = ac.id and l.deleted_at is null)
                   or exists (select 1 from whatsapp_desks d
                               where d.academy_id = ac.id and d.options #>> '{agent,enabled}' = 'true'));
            $$;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            create or replace function app.crm_inbox_academies()
            returns setof uuid
            language sql stable security definer
            set search_path = public, app
            as $$
              select ac.id
                from academies ac
               where ac.status in ('ACTIVE', 'TRIAL')
                 and (exists (select 1 from crm_inbox_lines l where l.academy_id = ac.id and l.deleted_at is null)
                   or exists (select 1 from whatsapp_desks d
                               where d.academy_id = ac.id and d.desk = 'SALES' and d.options #>> '{agent,enabled}' = 'true'));
            $$;

            -- Without the column another desk's rows would read as the sales assistant's own.
            do $$
            declare t text;
            begin
              foreach t in array array['crm_agent_actions', 'crm_agent_heard', 'crm_agent_runs'] loop
                execute format('alter table %I no force row level security', t);
                execute format('delete from %I where desk <> ''SALES''', t);
                execute format('alter table %I force row level security', t);
                execute format('alter table %I drop constraint if exists %I', t, t || '_desk_chk');
              end loop;
            end $$;
            drop index if exists crm_agent_runs_desk_idx;
            drop index if exists crm_agent_actions_desk_idx;
            alter table crm_agent_runs drop column if exists desk;
            alter table crm_agent_actions drop column if exists desk;
            alter table crm_agent_heard drop column if exists desk;
        SQL);
    }
};
