<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * خطوط المبيعات — the sales reps' own WhatsApp numbers, linked for READING only (Ahmed 2026-12-23,
 * Alrayan first: the desk does not log what it says, so the follow-up page never knew who was
 * answered). The gateway passes each private message of a linked number to the app, both ways,
 * and the app keeps:
 *
 *   • crm_inbox_lines   — a linked number: whose it is, which section it sells for, its state.
 *   • crm_chats         — one conversation of a line with one person: when each side last wrote,
 *     since when the customer is waiting for an answer, the lead it belongs to, and Claude's
 *     reading of it (summary, stage, next step). `lead_version` is the lead's `work_version` as
 *     the inbox last left it: while the two match, the lead's task is the inbox's own to move;
 *     once a person has touched the lead, it is theirs.
 *   • crm_chat_messages — the messages themselves, text only and for a limited time
 *     (`crm_settings.inbox.keep_days`); what "who is waiting" and the reading are worked out from.
 *   • crm_settings.inbox — the desk's choices: minutes before "not answered", working hours,
 *     the daily report, whether Claude reads.
 *
 * Nothing here sends anything to a customer. Additive; `down()` takes it all back.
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
            alter table crm_settings add column if not exists inbox jsonb not null default '{}'::jsonb;

            create table if not exists crm_inbox_lines (
              id              uuid primary key default uuid_generate_v7(),
              academy_id      uuid not null references academies(id) on delete cascade,
              name            text not null,
              department      text,
              user_id         uuid references users(id) on delete set null,
              wa_session_id   text,
              phone           text,
              status          text not null default 'NEW',
              connected_at    timestamptz,
              last_message_at timestamptz,
              created_by      uuid,
              created_at      timestamptz not null default now(),
              updated_at      timestamptz not null default now(),
              deleted_at      timestamptz,
              constraint crm_inbox_lines_status_chk check (status in ('NEW', 'QR', 'CONNECTED', 'DISCONNECTED', 'LOGGED_OUT'))
            );
            create index if not exists crm_inbox_lines_academy_idx on crm_inbox_lines (academy_id) where deleted_at is null;

            create table if not exists crm_chats (
              id             uuid primary key default uuid_generate_v7(),
              academy_id     uuid not null references academies(id) on delete cascade,
              line_id        uuid not null references crm_inbox_lines(id) on delete cascade,
              contact_key    text not null,
              contact_phone  text,
              contact_lid    text,
              contact_name   text,
              known_as       text,
              lead_id        uuid references crm_leads(id) on delete set null,
              lead_version   integer,
              first_at       timestamptz not null,
              last_at        timestamptz not null,
              last_in_at     timestamptz,
              last_out_at    timestamptz,
              waiting_since  timestamptz,
              settled_at     timestamptz,
              alerts         smallint not null default 0,
              alerted_at     timestamptz,
              messages       integer not null default 0,
              read_upto      timestamptz,
              read_at        timestamptz,
              summary        text,
              stage          text,
              awaiting_reply boolean,
              next_step      text,
              next_on        date,
              created_at     timestamptz not null default now(),
              updated_at     timestamptz not null default now(),
              constraint crm_chats_known_chk check (known_as is null or known_as in ('GUARDIAN', 'STUDENT', 'TEACHER', 'STAFF')),
              constraint crm_chats_contact_uq unique (line_id, contact_key)
            );
            create index if not exists crm_chats_waiting_idx on crm_chats (academy_id, waiting_since) where waiting_since is not null;
            create index if not exists crm_chats_lead_idx on crm_chats (academy_id, lead_id) where lead_id is not null;
            create index if not exists crm_chats_recent_idx on crm_chats (academy_id, last_at desc);
            create index if not exists crm_chats_lid_idx on crm_chats (line_id, contact_lid) where contact_lid is not null;

            create table if not exists crm_chat_messages (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              chat_id     uuid not null references crm_chats(id) on delete cascade,
              wa_id       text not null,
              from_me     boolean not null,
              kind        text not null default 'text',
              body        text,
              sent_at     timestamptz not null,
              created_at  timestamptz not null default now(),
              constraint crm_chat_messages_wa_uq unique (chat_id, wa_id)
            );
            create index if not exists crm_chat_messages_chat_idx on crm_chat_messages (chat_id, sent_at);
            create index if not exists crm_chat_messages_age_idx on crm_chat_messages (academy_id, sent_at);

            alter table crm_inbox_lines enable row level security;
            alter table crm_inbox_lines force row level security;
            drop policy if exists tenant_isolation on crm_inbox_lines;
            create policy tenant_isolation on crm_inbox_lines
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table crm_chats enable row level security;
            alter table crm_chats force row level security;
            drop policy if exists tenant_isolation on crm_chats;
            create policy tenant_isolation on crm_chats
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table crm_chat_messages enable row level security;
            alter table crm_chat_messages force row level security;
            drop policy if exists tenant_isolation on crm_chat_messages;
            create policy tenant_isolation on crm_chat_messages
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            -- The sweep's list: every live academy with at least one sales line.
            create or replace function app.crm_inbox_academies()
            returns setof uuid
            language sql stable security definer
            set search_path = public, app
            as $$
              select distinct l.academy_id
                from crm_inbox_lines l
                join academies ac on ac.id = l.academy_id
               where l.deleted_at is null
                 and ac.status in ('ACTIVE', 'TRIAL');
            $$;
        SQL);

        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');
        // The function runs as the bypass role, which holds no table rights until given them.
        DB::unprepared("grant select on crm_inbox_lines, academies to {$bypass};");
        DB::unprepared("alter function app.crm_inbox_academies() owner to {$bypass};");
        DB::unprepared('revoke all on function app.crm_inbox_academies() from public;');
        DB::unprepared("grant execute on function app.crm_inbox_academies() to {$app};");
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop function if exists app.crm_inbox_academies();
            drop table if exists crm_chat_messages;
            drop table if exists crm_chats;
            drop table if exists crm_inbox_lines;
            alter table crm_settings drop column if exists inbox;
        SQL);
    }
};
