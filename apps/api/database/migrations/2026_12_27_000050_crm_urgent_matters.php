<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * متابعة المستعجل (Ahmed 2026-12-27, part of `whatsapp.desks`): a customer who wants to subscribe,
 * cannot get into a lesson, answers us while a trial or a payment is being arranged, or has a trial
 * about to start with something missing, and whatever we promised and did not do, is followed up
 * until somebody deals with it. One row per matter: when the group was told, when it was reminded,
 * when the owner was, and how it ended. See App\Services\Crm\UrgentMatters.
 *
 * `crm_chats.owner_told_at`: when the owner was told of the wait going on in a conversation.
 *
 * Additive: rows are written only where the sales desk's assistant is on.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists crm_urgent_matters (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              chat_id     uuid not null references crm_chats(id) on delete cascade,
              lead_id     uuid references crm_leads(id) on delete set null,
              kind        text not null,
              note        text,
              -- What it waits on: the customer's wait it began with, or our message that promised
              -- something (a trial has neither).
              since       timestamptz not null,
              -- A trial's hour: once it has come there is no link left to chase.
              due_at      timestamptz,
              -- What was promised is the lesson's link: once it is in the chat, it is kept.
              link        boolean not null default false,
              raised_at   timestamptz not null default now(),
              told_at     timestamptz,
              told_jid    text,
              reminded_at timestamptz,
              owner_at    timestamptz,
              -- The group's last reminder after the owner was told.
              again_at    timestamptz,
              closed_at   timestamptz,
              closed_why  text,
              constraint crm_urgent_matters_kind_chk check (kind in ('SUBSCRIBE', 'CLASS', 'ARRANGING', 'TRIAL', 'PROMISE')),
              constraint crm_urgent_matters_why_chk check (closed_why in ('DONE', 'NOT_URGENT', 'LET_GO', 'REPLACED'))
            );
            create unique index if not exists crm_urgent_matters_open_uq on crm_urgent_matters (chat_id) where closed_at is null;
            create index if not exists crm_urgent_matters_academy_idx on crm_urgent_matters (academy_id, raised_at desc);

            alter table crm_urgent_matters enable row level security;
            alter table crm_urgent_matters force row level security;
            drop policy if exists tenant_isolation on crm_urgent_matters;
            create policy tenant_isolation on crm_urgent_matters
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table crm_chats add column if not exists owner_told_at timestamptz;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists crm_urgent_matters; alter table crm_chats drop column if exists owner_told_at;');
    }
};
