<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * `platform_ai_turns`: what the Super Admin asked the panel's own assistant, what it answered and
 * what that cost (millionths of a US dollar). The conversation it is reminded of, and the meter its
 * monthly cap reads. Platform-scoped like the company desk: no academy ever reads it. Re-runnable.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists platform_ai_turns (
              id              uuid primary key default uuid_generate_v7(),
              user_id         uuid not null references users(id) on delete cascade,
              conversation_id uuid not null,
              question        text not null,
              answer          text,
              status          text not null,
              tools           jsonb not null default '[]'::jsonb,
              model           text not null,
              cost_micros     bigint not null default 0,
              created_at      timestamptz not null default now(),
              constraint platform_ai_turns_status_chk check (status in ('ANSWERED', 'FAILED', 'REFUSED'))
            );
            create index if not exists platform_ai_turns_month_idx on platform_ai_turns (created_at);
            create index if not exists platform_ai_turns_conversation_idx on platform_ai_turns (user_id, conversation_id, created_at);

            alter table platform_ai_turns enable row level security;
            alter table platform_ai_turns force row level security;
            drop policy if exists platform_ai_turns_all on platform_ai_turns;
            create policy platform_ai_turns_all on platform_ai_turns
              for all using (app.is_super_admin()) with check (app.is_super_admin());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists platform_ai_turns;');
    }
};
