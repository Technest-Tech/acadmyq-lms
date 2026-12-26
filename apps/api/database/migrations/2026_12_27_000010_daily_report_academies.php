<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The WhatsApp page's one daily report (part of `whatsapp.desks`) tells of lessons and money too,
 * so an academy that asked for it is swept every minute even before it links a read-only number.
 *
 * Only the list of academies the sweep visits changes; re-runnable (M-PROC-2).
 */
return new class extends Migration
{
    public function up(): void
    {
        $bypass = (string) config('database.rls.bypass_role');
        if (! preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $bypass)) {
            throw new RuntimeException("Invalid RLS role identifier: {$bypass}");
        }
        // The function runs as the bypass role, which holds no table rights until given them.
        DB::unprepared("grant select on crm_settings to {$bypass};");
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
                               where d.academy_id = ac.id and d.desk = 'SALES' and d.options #>> '{agent,enabled}' = 'true')
                   or exists (select 1 from crm_settings s
                               where s.academy_id = ac.id and s.inbox #>> '{daily,enabled}' = 'true'));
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
        SQL);
    }
};
