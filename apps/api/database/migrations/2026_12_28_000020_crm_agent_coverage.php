<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * تغطية المتابعات (Ahmed 2026-12-28): the sales assistant is shown forty leads a look, the most
 * pressing first, so an old follow-up could wait behind newer ones for ever. Each look now keeps a
 * few places for the leads it has gone longest without seeing; `shown_at` is when a lead was last
 * put in front of it. It also lets the owner see how much of what is due was looked at, which is
 * not the same number as how many messages went out.
 *
 * Additive. See App\Services\Crm\SalesAgentBrief.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists crm_agent_coverage (
              academy_id uuid not null references academies(id) on delete cascade,
              lead_id    uuid not null references crm_leads(id) on delete cascade,
              scope      text not null default '',
              shown_at   timestamptz not null,
              primary key (academy_id, lead_id)
            );
            create index if not exists crm_agent_coverage_shown_idx on crm_agent_coverage (academy_id, shown_at);

            alter table crm_agent_coverage enable row level security;
            alter table crm_agent_coverage force row level security;
            drop policy if exists tenant_isolation on crm_agent_coverage;
            create policy tenant_isolation on crm_agent_coverage
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
            SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists crm_agent_coverage;');
    }
};
