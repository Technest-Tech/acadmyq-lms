<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * أقسام الواتساب (Ahmed 2026-12-26, Alrayan only): an academy with three desks — sales,
 * supervision, payments — each with its own WhatsApp numbers and its own reminders.
 *
 *   • whatsapp_send_lines — an extra number that SENDS: a desk's reminders leave from it, so the
 *     academy's own number is not the one at risk. The academy's own number stays where it is
 *     (academy_automation_settings) and is every desk's sender until a desk is given another.
 *   • whatsapp_desks      — one row per desk: the number it sends from (null = the academy's own)
 *     and its choices (the sales desk's trial-lesson reminders).
 *   • whatsapp_groups     — gains what makes a row a desk's destination: `desk`, the number that
 *     posts into it (`send_line_id`), the desk's own notices it hears (`desk_events`: follow-ups,
 *     customers waiting, the day's report, a number that dropped), and for a person the staff
 *     member behind the number. A destination may now be a PERSON (kind DIRECT, a private chat).
 *   • whatsapp_group_alerts.send_line_id — the number a message left from, so it is asked about
 *     on that number and never resent from another.
 *   • crm_inbox_lines.desk — a read-only number may belong to supervision or payments too: it is
 *     read for who is waiting, and opens no lead.
 *   • trials.whatsapp_group_id — the trial lesson's own WhatsApp group, for its reminders.
 *   • whatsapp_payment_claims — تحويلات الواتساب: a payment a customer reported on a read number
 *     (a receipt's picture, or the words "I paid"), one row per conversation while it is worked
 *     out: what was read off the receipt, the bill(s) it was recorded on, or why it waits for the
 *     payments desk. See App\Services\Whatsapp\PaymentClaims.
 *   • whatsapp_group_chats / whatsapp_group_messages — the groups a read-only number is in, read
 *     like its private chats; whatsapp_watch_runs / whatsapp_findings — عين المدير: what the
 *     review of every conversation found, for the owner.
 *   • crm_agent_runs / crm_agent_actions / crm_agent_heard — مساعد المبيعات: Claude following the
 *     sales desk up from instructions written in plain words: each look, everything it did or
 *     proposed (with its reason), and what the team answered on its group. See
 *     App\Services\Crm\SalesAgent.
 *
 * Additive: with no row in the new tables nothing changes for any academy. `down()` takes it back.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists whatsapp_send_lines (
              id            uuid primary key default uuid_generate_v7(),
              academy_id    uuid not null references academies(id) on delete cascade,
              name          text not null,
              wa_session_id text,
              token         text,
              phone         text,
              status        text not null default 'NEW',
              connected_at  timestamptz,
              created_by    uuid,
              created_at    timestamptz not null default now(),
              updated_at    timestamptz not null default now(),
              deleted_at    timestamptz,
              constraint whatsapp_send_lines_status_chk check (status in ('NEW', 'QR', 'CONNECTED', 'DISCONNECTED', 'LOGGED_OUT'))
            );
            create index if not exists whatsapp_send_lines_academy_idx on whatsapp_send_lines (academy_id) where deleted_at is null;

            create table if not exists whatsapp_desks (
              academy_id   uuid not null references academies(id) on delete cascade,
              desk         text not null,
              send_line_id uuid references whatsapp_send_lines(id) on delete set null,
              options      jsonb not null default '{}'::jsonb,
              updated_at   timestamptz not null default now(),
              primary key (academy_id, desk),
              constraint whatsapp_desks_desk_chk check (desk in ('SALES', 'SUPERVISION', 'PAYMENTS'))
            );

            alter table whatsapp_send_lines enable row level security;
            alter table whatsapp_send_lines force row level security;
            drop policy if exists tenant_isolation on whatsapp_send_lines;
            create policy tenant_isolation on whatsapp_send_lines
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table whatsapp_desks enable row level security;
            alter table whatsapp_desks force row level security;
            drop policy if exists tenant_isolation on whatsapp_desks;
            create policy tenant_isolation on whatsapp_desks
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table whatsapp_groups
              add column if not exists desk text,
              add column if not exists send_line_id uuid references whatsapp_send_lines(id) on delete set null,
              add column if not exists desk_events jsonb not null default '[]'::jsonb,
              add column if not exists user_id uuid references users(id) on delete set null;
            alter table whatsapp_groups drop constraint if exists whatsapp_groups_desk_chk;
            alter table whatsapp_groups add constraint whatsapp_groups_desk_chk
              check (desk is null or desk in ('SALES', 'SUPERVISION', 'PAYMENTS'));
            alter table whatsapp_groups drop constraint if exists whatsapp_groups_kind_chk;
            alter table whatsapp_groups add constraint whatsapp_groups_kind_chk
              check (kind in ('STAFF', 'LESSON', 'DIRECT'));
            -- A group's id, or — for a person a desk writes to privately — their own number's.
            alter table whatsapp_groups drop constraint if exists whatsapp_groups_jid_chk;
            alter table whatsapp_groups add constraint whatsapp_groups_jid_chk
              check (jid like '%@g.us' or (kind = 'DIRECT' and jid like '%@s.whatsapp.net'));
            create index if not exists whatsapp_groups_desk_idx on whatsapp_groups (academy_id, desk) where desk is not null;

            alter table whatsapp_group_alerts add column if not exists send_line_id uuid;

            alter table crm_inbox_lines add column if not exists desk text not null default 'SALES';
            alter table crm_inbox_lines drop constraint if exists crm_inbox_lines_desk_chk;
            alter table crm_inbox_lines add constraint crm_inbox_lines_desk_chk
              check (desk in ('SALES', 'SUPERVISION', 'PAYMENTS'));

            alter table trials add column if not exists whatsapp_group_id uuid references whatsapp_groups(id) on delete set null;

            -- تحويلات الواتساب: a payment a customer reported on a read number (a receipt's picture,
            -- or "I have transferred"). One row per conversation while it is being worked out;
            -- then what was read from it, the bill it paid, or why a person has to look.
            create table if not exists whatsapp_payment_claims (
              id            uuid primary key default uuid_generate_v7(),
              academy_id    uuid not null references academies(id) on delete cascade,
              chat_id       uuid references crm_chats(id) on delete set null,
              line_id       uuid references crm_inbox_lines(id) on delete set null,
              desk          text not null,
              contact_name  text,
              contact_phone text,
              guardian_id   uuid references guardians(id) on delete set null,
              student_id    uuid references students(id) on delete set null,
              lead_id       uuid references crm_leads(id) on delete set null,
              status        text not null default 'PENDING',
              reason        text,
              wa_ids        jsonb not null default '[]'::jsonb,
              first_at      timestamptz not null,
              last_at       timestamptz not null,
              amount_minor  bigint,
              currency      char(3),
              method        text,
              reference     text,
              paid_on       date,
              note          text,
              proof_path    text,
              proof_hash    text,
              invoice_ids   jsonb not null default '[]'::jsonb,
              attempts      smallint not null default 0,
              alerted_at    timestamptz,
              resolved_by   uuid,
              resolved_at   timestamptz,
              created_at    timestamptz not null default now(),
              updated_at    timestamptz not null default now(),
              constraint whatsapp_payment_claims_status_chk check (status in ('PENDING', 'RECORDED', 'REVIEW', 'DONE', 'DISMISSED', 'IGNORED')),
              constraint whatsapp_payment_claims_desk_chk check (desk in ('SALES', 'SUPERVISION', 'PAYMENTS'))
            );
            create unique index if not exists whatsapp_payment_claims_pending_uidx on whatsapp_payment_claims (chat_id) where status = 'PENDING';
            create index if not exists whatsapp_payment_claims_list_idx on whatsapp_payment_claims (academy_id, status, last_at desc);
            create index if not exists whatsapp_payment_claims_hash_idx on whatsapp_payment_claims (academy_id, proof_hash) where proof_hash is not null;

            alter table whatsapp_payment_claims enable row level security;
            alter table whatsapp_payment_claims force row level security;
            drop policy if exists tenant_isolation on whatsapp_payment_claims;
            create policy tenant_isolation on whatsapp_payment_claims
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            -- مساعد المبيعات: one row each time Claude looked at the sales desk.
            create table if not exists crm_agent_runs (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              trigger     text not null,
              mode        text not null,
              status      text not null default 'RUNNING',
              model       text,
              fingerprint text,
              summary     text,
              steps       smallint not null default 0,
              started_at  timestamptz not null default now(),
              finished_at timestamptz,
              constraint crm_agent_runs_trigger_chk check (trigger in ('PASS', 'REPLY', 'MANUAL')),
              constraint crm_agent_runs_mode_chk check (mode in ('DRY', 'LIVE')),
              constraint crm_agent_runs_status_chk check (status in ('RUNNING', 'OK', 'UNAVAILABLE', 'FAILED'))
            );
            create index if not exists crm_agent_runs_list_idx on crm_agent_runs (academy_id, started_at desc);

            -- …and everything it did, or wanted to: a message on the group, a note, a date, a
            -- stage, or a proposal that waits for a person's yes.
            create table if not exists crm_agent_actions (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              run_id      uuid references crm_agent_runs(id) on delete cascade,
              kind        text not null,
              status      text not null,
              lead_ids    jsonb not null default '[]'::jsonb,
              user_ids    jsonb not null default '[]'::jsonb,
              payload     jsonb not null default '{}'::jsonb,
              text        text,
              reason      text,
              wa_id       text,
              decided_by  uuid,
              decided_at  timestamptz,
              created_at  timestamptz not null default now(),
              constraint crm_agent_actions_kind_chk check (kind in ('SAY', 'NOTE', 'PLAN', 'RESULT', 'PROPOSE')),
              constraint crm_agent_actions_status_chk check (status in ('DONE', 'DRY', 'REFUSED', 'FAILED', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED'))
            );
            create index if not exists crm_agent_actions_list_idx on crm_agent_actions (academy_id, created_at desc);
            create index if not exists crm_agent_actions_pending_idx on crm_agent_actions (academy_id) where status = 'PENDING';

            -- What the team typed in the assistant's group: read once, then answered or acted on.
            create table if not exists crm_agent_heard (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              wa_id       text not null,
              group_jid   text not null,
              from_phone  text,
              from_name   text,
              user_id     uuid,
              text        text not null,
              quoted_wa_id text,
              sent_at     timestamptz not null,
              handled_at  timestamptz,
              created_at  timestamptz not null default now(),
              unique (academy_id, wa_id)
            );
            create index if not exists crm_agent_heard_new_idx on crm_agent_heard (academy_id, sent_at) where handled_at is null;

            do $$
            declare t text;
            begin
              foreach t in array array['crm_agent_runs', 'crm_agent_actions', 'crm_agent_heard'] loop
                execute format('alter table %I enable row level security', t);
                execute format('alter table %I force row level security', t);
                execute format('drop policy if exists tenant_isolation on %I', t);
                execute format('create policy tenant_isolation on %I using (academy_id = app.current_academy_id()) with check (academy_id = app.current_academy_id())', t);
              end loop;
            end $$;

            -- عين المدير: the groups a read-only number is in, read like its private chats, and what
            -- the review of all the conversations found for the owner.
            create table if not exists whatsapp_group_chats (
              id            uuid primary key default uuid_generate_v7(),
              academy_id    uuid not null references academies(id) on delete cascade,
              line_id       uuid not null references crm_inbox_lines(id) on delete cascade,
              jid           text not null,
              name          text,
              first_at      timestamptz not null,
              last_at       timestamptz not null,
              last_in_at    timestamptz,
              last_out_at   timestamptz,
              waiting_since timestamptz,
              messages      integer not null default 0,
              watched_upto  timestamptz,
              created_at    timestamptz not null default now(),
              updated_at    timestamptz not null default now(),
              constraint whatsapp_group_chats_jid_chk check (jid like '%@g.us'),
              constraint whatsapp_group_chats_uq unique (line_id, jid)
            );
            create index if not exists whatsapp_group_chats_recent_idx on whatsapp_group_chats (academy_id, last_at desc);

            create table if not exists whatsapp_group_messages (
              id           uuid primary key default uuid_generate_v7(),
              academy_id   uuid not null references academies(id) on delete cascade,
              chat_id      uuid not null references whatsapp_group_chats(id) on delete cascade,
              wa_id        text not null,
              from_me      boolean not null,
              from_phone   text,
              from_name    text,
              known_as     text,
              kind         text not null default 'text',
              body         text,
              quoted_wa_id text,
              sent_at      timestamptz not null,
              created_at   timestamptz not null default now(),
              constraint whatsapp_group_messages_known_chk check (known_as is null or known_as in ('GUARDIAN', 'STUDENT', 'TEACHER', 'STAFF')),
              constraint whatsapp_group_messages_wa_uq unique (chat_id, wa_id)
            );
            create index if not exists whatsapp_group_messages_chat_idx on whatsapp_group_messages (chat_id, sent_at);
            create index if not exists whatsapp_group_messages_age_idx on whatsapp_group_messages (academy_id, sent_at);

            alter table crm_chats add column if not exists watched_upto timestamptz;

            create table if not exists whatsapp_watch_runs (
              id          uuid primary key,
              academy_id  uuid not null references academies(id) on delete cascade,
              desk        text not null,
              trigger     text not null default 'PASS',
              status      text not null,
              model       text,
              chats       integer not null default 0,
              findings    integer not null default 0,
              steps       integer not null default 0,
              started_at  timestamptz not null,
              finished_at timestamptz,
              constraint whatsapp_watch_runs_desk_chk check (desk in ('SALES', 'SUPERVISION', 'PAYMENTS')),
              constraint whatsapp_watch_runs_status_chk check (status in ('RUNNING', 'OK', 'UNAVAILABLE', 'FAILED'))
            );
            create index if not exists whatsapp_watch_runs_recent_idx on whatsapp_watch_runs (academy_id, desk, started_at desc);

            create table if not exists whatsapp_findings (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              desk        text not null,
              run_id      uuid,
              source      text not null,
              chat_id     uuid not null,
              line_id     uuid references crm_inbox_lines(id) on delete set null,
              user_id     uuid references users(id) on delete set null,
              kind        text not null,
              severity    text not null,
              title       text not null,
              detail      text,
              evidence    text,
              advice      text,
              contact     text,
              day         date not null,
              status      text not null default 'OPEN',
              decided_by  uuid,
              decided_at  timestamptz,
              notified_at timestamptz,
              created_at  timestamptz not null default now(),
              constraint whatsapp_findings_desk_chk check (desk in ('SALES', 'SUPERVISION', 'PAYMENTS')),
              constraint whatsapp_findings_source_chk check (source in ('CHAT', 'GROUP')),
              constraint whatsapp_findings_kind_chk check (kind in ('NO_REPLY', 'LATE_REPLY', 'NOT_FOLLOWED', 'MISMATCH', 'WRONG_INFO', 'COMPLAINT', 'TONE', 'OTHER')),
              constraint whatsapp_findings_severity_chk check (severity in ('LOW', 'MEDIUM', 'HIGH')),
              constraint whatsapp_findings_status_chk check (status in ('OPEN', 'DONE', 'WRONG')),
              -- One of a kind per conversation per day: a second look does not say it twice.
              constraint whatsapp_findings_once_uq unique (academy_id, source, chat_id, kind, day)
            );
            create index if not exists whatsapp_findings_day_idx on whatsapp_findings (academy_id, day desc, desk);

            do $$
            declare t text;
            begin
              foreach t in array array['whatsapp_group_chats', 'whatsapp_group_messages', 'whatsapp_watch_runs', 'whatsapp_findings'] loop
                execute format('alter table %I enable row level security', t);
                execute format('alter table %I force row level security', t);
                execute format('drop policy if exists tenant_isolation on %I', t);
                execute format('create policy tenant_isolation on %I using (academy_id = app.current_academy_id()) with check (academy_id = app.current_academy_id())', t);
              end loop;
            end $$;

            -- The minute sweep's list: an academy whose sales assistant is on is visited too, even
            -- with no read-only number.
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

        // The function runs as the bypass role, which holds no table rights until given them.
        $bypass = (string) config('database.rls.bypass_role');
        if (! preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $bypass)) {
            throw new RuntimeException("Invalid RLS role identifier: {$bypass}");
        }
        DB::unprepared("grant select on whatsapp_desks to {$bypass};");
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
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

            drop table if exists whatsapp_findings;
            drop table if exists whatsapp_watch_runs;
            alter table crm_chats drop column if exists watched_upto;
            drop table if exists whatsapp_group_messages;
            drop table if exists whatsapp_group_chats;
            drop table if exists crm_agent_heard;
            drop table if exists crm_agent_actions;
            drop table if exists crm_agent_runs;
            drop table if exists whatsapp_payment_claims;

            alter table trials drop column if exists whatsapp_group_id;

            alter table crm_inbox_lines no force row level security;
            delete from crm_inbox_lines where desk <> 'SALES';
            alter table crm_inbox_lines force row level security;
            alter table crm_inbox_lines drop constraint if exists crm_inbox_lines_desk_chk;
            alter table crm_inbox_lines drop column if exists desk;

            alter table whatsapp_group_alerts drop column if exists send_line_id;

            alter table whatsapp_groups no force row level security;
            delete from whatsapp_groups where kind = 'DIRECT';
            alter table whatsapp_groups force row level security;
            drop index if exists whatsapp_groups_desk_idx;
            alter table whatsapp_groups drop constraint if exists whatsapp_groups_jid_chk;
            alter table whatsapp_groups add constraint whatsapp_groups_jid_chk check (jid like '%@g.us');
            alter table whatsapp_groups drop constraint if exists whatsapp_groups_kind_chk;
            alter table whatsapp_groups add constraint whatsapp_groups_kind_chk check (kind in ('STAFF', 'LESSON'));
            alter table whatsapp_groups drop constraint if exists whatsapp_groups_desk_chk;
            alter table whatsapp_groups
              drop column if exists user_id,
              drop column if exists desk_events,
              drop column if exists send_line_id,
              drop column if exists desk;

            drop table if exists whatsapp_desks;
            drop table if exists whatsapp_send_lines;
        SQL);
    }
};
