<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * مساعد المبيعات يعدّل بنفسه (Ahmed 2026-12-27, part of `whatsapp.desks`): the sales assistant keeps
 * the leads' records straight without asking each time, and every change of its own can be undone.
 *
 *   • crm_agent_actions — three more things it does by itself (DETAILS a customer gave, CLOSE on a
 *     plain refusal, TRIAL booked), and UNDONE for a change somebody took back.
 *   • crm_agent_runs — FLAG: a look started by something one conversation needs fixed at once.
 *   • crm_chats.flags — what that was: kind → {at, note, done}. `flag_at` is set while one waits.
 *
 * Additive: nothing changes for an academy without the assistant.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table crm_agent_runs drop constraint if exists crm_agent_runs_trigger_chk;
            alter table crm_agent_runs add constraint crm_agent_runs_trigger_chk check (trigger in ('PASS', 'REPLY', 'MANUAL', 'FLAG'));

            alter table crm_agent_actions drop constraint if exists crm_agent_actions_kind_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_kind_chk
              check (kind in ('SAY', 'NOTE', 'PLAN', 'RESULT', 'PROPOSE', 'DETAILS', 'CLOSE', 'TRIAL'));
            alter table crm_agent_actions drop constraint if exists crm_agent_actions_status_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_status_chk
              check (status in ('DONE', 'DRY', 'REFUSED', 'FAILED', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED', 'UNDONE'));

            alter table crm_chats add column if not exists flags jsonb not null default '{}'::jsonb;
            alter table crm_chats add column if not exists flag_at timestamptz;
            create index if not exists crm_chats_flag_idx on crm_chats (academy_id, flag_at) where flag_at is not null;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop index if exists crm_chats_flag_idx;
            alter table crm_chats drop column if exists flag_at;
            alter table crm_chats drop column if exists flags;

            -- The old constraints know neither the new kinds nor the new looks.
            alter table crm_agent_actions no force row level security;
            delete from crm_agent_actions where kind in ('DETAILS', 'CLOSE', 'TRIAL') or status = 'UNDONE';
            alter table crm_agent_actions force row level security;
            alter table crm_agent_runs no force row level security;
            update crm_agent_runs set trigger = 'PASS' where trigger = 'FLAG';
            alter table crm_agent_runs force row level security;

            alter table crm_agent_actions drop constraint if exists crm_agent_actions_status_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_status_chk
              check (status in ('DONE', 'DRY', 'REFUSED', 'FAILED', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED'));
            alter table crm_agent_actions drop constraint if exists crm_agent_actions_kind_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_kind_chk check (kind in ('SAY', 'NOTE', 'PLAN', 'RESULT', 'PROPOSE'));
            alter table crm_agent_runs drop constraint if exists crm_agent_runs_trigger_chk;
            alter table crm_agent_runs add constraint crm_agent_runs_trigger_chk check (trigger in ('PASS', 'REPLY', 'MANUAL'));
        SQL);
    }
};
