<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * المساعد على أربع جروبات (Ahmed 2026-12-27, part of `whatsapp.desks`): a sales section with a WhatsApp
 * group of its own is followed up there, by looks of its own, and the desks' assistants pass each
 * other what is not theirs.
 *
 *   • crm_agent_runs / crm_agent_actions.scope — which part of the desk a look was about: the code
 *     of a sales section that has its own group, or '' for the desk's main group.
 *   • crm_agent_heard.triage — a quick reading of what the team typed: FOR the assistant, or CHAT
 *     between colleagues. Only the first starts a look by itself. Null = not read yet.
 *   • HANDOVER — something one desk's assistant passed to another's, and the look it starts there.
 *
 * Additive: every row written so far is the main group's, and nothing changes for an academy
 * without the assistant.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table crm_agent_runs add column if not exists scope text not null default '';
            alter table crm_agent_actions add column if not exists scope text not null default '';
            alter table crm_agent_heard add column if not exists triage text;
            alter table crm_agent_heard drop constraint if exists crm_agent_heard_triage_chk;
            alter table crm_agent_heard add constraint crm_agent_heard_triage_chk check (triage in ('FOR', 'CHAT'));

            alter table crm_agent_runs drop constraint if exists crm_agent_runs_trigger_chk;
            alter table crm_agent_runs add constraint crm_agent_runs_trigger_chk
              check (trigger in ('PASS', 'REPLY', 'MANUAL', 'FLAG', 'HANDOVER'));

            alter table crm_agent_actions drop constraint if exists crm_agent_actions_kind_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_kind_chk
              check (kind in ('SAY', 'NOTE', 'PLAN', 'RESULT', 'PROPOSE', 'DETAILS', 'CLOSE', 'TRIAL', 'HANDOVER'));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            -- Without the column a section's rows would read as the main group's own; the old
            -- constraints do not know a handover.
            alter table crm_agent_actions no force row level security;
            delete from crm_agent_actions where scope <> '' or kind = 'HANDOVER';
            alter table crm_agent_actions force row level security;
            alter table crm_agent_runs no force row level security;
            delete from crm_agent_runs where scope <> '';
            update crm_agent_runs set trigger = 'PASS' where trigger = 'HANDOVER';
            alter table crm_agent_runs force row level security;

            alter table crm_agent_actions drop constraint if exists crm_agent_actions_kind_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_kind_chk
              check (kind in ('SAY', 'NOTE', 'PLAN', 'RESULT', 'PROPOSE', 'DETAILS', 'CLOSE', 'TRIAL'));
            alter table crm_agent_runs drop constraint if exists crm_agent_runs_trigger_chk;
            alter table crm_agent_runs add constraint crm_agent_runs_trigger_chk check (trigger in ('PASS', 'REPLY', 'MANUAL', 'FLAG'));

            alter table crm_agent_heard drop constraint if exists crm_agent_heard_triage_chk;
            alter table crm_agent_heard drop column if exists triage;
            alter table crm_agent_actions drop column if exists scope;
            alter table crm_agent_runs drop column if exists scope;
        SQL);
    }
};
