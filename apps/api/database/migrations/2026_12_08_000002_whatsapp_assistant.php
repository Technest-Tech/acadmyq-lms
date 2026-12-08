<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * مساعد واتساب — one WhatsApp group per academy, made from the panel, that the academy's number
 * posts the day's summary into at the hours the academy picks and answers typed requests in
 * ("ملخص اليوم", "تجريبي اليوم"…). Opt-in per client (`whatsapp.assistant`, Ahmed 2026-12-08:
 * Alrayan first).
 *
 * `whatsapp_assistants`          — the academy's group and what it is told, one row per academy.
 * `whatsapp_assistant_messages`  — every summary and answer sent: the log on the page, the guard
 *                                  against a second send (`dedupe_key`) and the hourly answer limit.
 * `app.whatsapp_assistant_academies()` — which academies have one switched on, for the every-minute
 *                                  sweep, which runs before any tenant context exists.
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
            create table if not exists whatsapp_assistants (
              academy_id      uuid primary key references academies(id),
              group_jid       text not null,
              group_name      text not null,
              invite_link     text,
              digest_times    jsonb not null default '[]'::jsonb,
              digest_lessons  boolean not null default true,
              digest_trials   boolean not null default true,
              replies_enabled boolean not null default true,
              is_active       boolean not null default true,
              created_by      uuid references users(id),
              created_at      timestamptz not null default now(),
              updated_at      timestamptz
            );

            create table if not exists whatsapp_assistant_messages (
              id                  uuid primary key default uuid_generate_v7(),
              academy_id          uuid not null references academies(id),
              kind                text not null,
              command             text not null,
              dedupe_key          text,
              asked_by_phone      text,
              asked_by_name       text,
              body                text not null,
              status              text not null default 'SENT',
              error               text,
              provider_message_id text,
              created_at          timestamptz not null default now(),
              constraint whatsapp_assistant_messages_kind_chk check (kind in ('DIGEST','REPLY','MANUAL','WELCOME')),
              constraint whatsapp_assistant_messages_status_chk check (status in ('CLAIMED','SENT','FAILED'))
            );
            create unique index if not exists whatsapp_assistant_messages_dedupe_uq
              on whatsapp_assistant_messages (academy_id, dedupe_key) where dedupe_key is not null;
            create index if not exists whatsapp_assistant_messages_recent_idx
              on whatsapp_assistant_messages (academy_id, created_at desc);

            alter table whatsapp_assistants enable row level security;
            alter table whatsapp_assistants force row level security;
            drop policy if exists tenant_isolation on whatsapp_assistants;
            create policy tenant_isolation on whatsapp_assistants
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table whatsapp_assistant_messages enable row level security;
            alter table whatsapp_assistant_messages force row level security;
            drop policy if exists tenant_isolation on whatsapp_assistant_messages;
            create policy tenant_isolation on whatsapp_assistant_messages
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            create or replace function app.whatsapp_assistant_academies()
            returns setof uuid
            language sql stable security definer
            set search_path = public, app
            as $$
              select a.academy_id
                from whatsapp_assistants a
                join academies ac on ac.id = a.academy_id
               where a.is_active
                 and jsonb_array_length(a.digest_times) > 0
                 and ac.status in ('ACTIVE', 'TRIAL');
            $$;
        SQL);

        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');
        // The function runs as the bypass role, which holds no table rights until given them.
        DB::unprepared("grant select on whatsapp_assistants, academies to {$bypass};");
        DB::unprepared("alter function app.whatsapp_assistant_academies() owner to {$bypass};");
        DB::unprepared('revoke all on function app.whatsapp_assistant_academies() from public;');
        DB::unprepared("grant execute on function app.whatsapp_assistant_academies() to {$app};");
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop function if exists app.whatsapp_assistant_academies();
            drop table if exists whatsapp_assistant_messages;
            drop table if exists whatsapp_assistants;
        SQL);
    }
};
