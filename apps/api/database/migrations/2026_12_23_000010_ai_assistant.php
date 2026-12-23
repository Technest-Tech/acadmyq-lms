<?php

declare(strict_types=1);

use App\Support\PermissionCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * المساعد الذكي — Claude answering an academy's questions from its own data (opt-in `ai.assistant`).
 *
 * `ai_settings`        — what a client may spend: its model and its monthly cap, one row per academy,
 *                        written by a Super Admin only. No row = the defaults in config/ai.php.
 * `ai_usage`           — the meter: one row per call to Claude, with its tokens and what it cost in
 *                        millionths of a US dollar. Every AI feature writes here, so the cap covers
 *                        them all.
 * `ai_assistant_turns` — each question asked in the panel and its answer: the conversation the
 *                        model is reminded of, and the record of who asked what.
 * `app.ai_spend_by_academy(from)` — every client's spend since a date, for the Super Admin's list.
 *
 * And the capability `assistant.use` (who inside an academy may ask), granted to the built-in
 * roles that hold it in {@see PermissionCatalog::roleMap()}. What the assistant can read for a
 * person is still only what that person's other capabilities let them read.
 *
 * Idempotent and additive.
 */
return new class extends Migration
{
    private const CODE = 'assistant.use';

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
            create table if not exists ai_settings (
              academy_id        uuid primary key references academies(id),
              model             text,
              monthly_cap_cents integer,
              on_cap            text not null default 'downgrade',
              updated_by        uuid references users(id),
              updated_at        timestamptz not null default now(),
              constraint ai_settings_on_cap_chk check (on_cap in ('downgrade', 'stop')),
              constraint ai_settings_cap_chk check (monthly_cap_cents is null or monthly_cap_cents >= 0)
            );

            create table if not exists ai_usage (
              id                 uuid primary key default uuid_generate_v7(),
              academy_id         uuid not null references academies(id),
              user_id            uuid references users(id),
              feature            text not null,
              model              text not null,
              input_tokens       integer not null default 0,
              output_tokens      integer not null default 0,
              cache_read_tokens  integer not null default 0,
              cache_write_tokens integer not null default 0,
              cost_micros        bigint not null default 0,
              created_at         timestamptz not null default now()
            );
            create index if not exists ai_usage_month_idx on ai_usage (academy_id, created_at);

            create table if not exists ai_assistant_turns (
              id              uuid primary key default uuid_generate_v7(),
              academy_id      uuid not null references academies(id),
              user_id         uuid not null references users(id),
              conversation_id uuid not null,
              question        text not null,
              answer          text,
              status          text not null default 'ANSWERED',
              tools           jsonb not null default '[]'::jsonb,
              model           text,
              cost_micros     bigint not null default 0,
              created_at      timestamptz not null default now(),
              constraint ai_assistant_turns_status_chk check (status in ('ANSWERED', 'FAILED', 'REFUSED'))
            );
            create index if not exists ai_assistant_turns_conversation_idx
              on ai_assistant_turns (academy_id, user_id, conversation_id, created_at);

            -- The standard tenant policy every academy_id table carries (IntrospectionTest): an academy
            -- reaches only its own row. Writing is narrowed on top of it by restrictive policies: only a
            -- Super Admin inside that academy adds, changes or removes the row, so an owner can never
            -- raise their own ceiling or pick a dearer model.
            alter table ai_settings enable row level security;
            alter table ai_settings force row level security;
            drop policy if exists tenant_read on ai_settings;
            drop policy if exists admin_write on ai_settings;
            drop policy if exists tenant_isolation on ai_settings;
            create policy tenant_isolation on ai_settings
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
            drop policy if exists admin_only_insert on ai_settings;
            create policy admin_only_insert on ai_settings as restrictive for insert
              with check (app.is_super_admin());
            drop policy if exists admin_only_update on ai_settings;
            create policy admin_only_update on ai_settings as restrictive for update
              using (app.is_super_admin()) with check (app.is_super_admin());
            drop policy if exists admin_only_delete on ai_settings;
            create policy admin_only_delete on ai_settings as restrictive for delete
              using (app.is_super_admin());

            alter table ai_usage enable row level security;
            alter table ai_usage force row level security;
            drop policy if exists tenant_isolation on ai_usage;
            create policy tenant_isolation on ai_usage
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table ai_assistant_turns enable row level security;
            alter table ai_assistant_turns force row level security;
            drop policy if exists tenant_isolation on ai_assistant_turns;
            create policy tenant_isolation on ai_assistant_turns
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            create or replace function app.ai_spend_by_academy(since timestamptz)
            returns table (academy_id uuid, cost_micros bigint, calls bigint)
            language sql stable security definer
            set search_path = public, app
            as $$
              select u.academy_id, coalesce(sum(u.cost_micros), 0)::bigint, count(*)::bigint
                from ai_usage u
               where u.created_at >= since
                 and app.is_super_admin()
               group by u.academy_id;
            $$;
        SQL);

        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');
        DB::unprepared("grant select on ai_usage to {$bypass};");
        DB::unprepared("alter function app.ai_spend_by_academy(timestamptz) owner to {$bypass};");
        DB::unprepared('revoke all on function app.ai_spend_by_academy(timestamptz) from public;');
        DB::unprepared("grant execute on function app.ai_spend_by_academy(timestamptz) to {$app};");

        $this->grantPermission();
    }

    private function grantPermission(): void
    {
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

        DB::table('permissions')->updateOrInsert(['code' => self::CODE], ['description' => self::CODE]);
        $id = DB::table('permissions')->where('code', self::CODE)->value('id');

        $knownRoles = DB::table('pg_enum as e')
            ->join('pg_type as t', 't.oid', '=', 'e.enumtypid')
            ->where('t.typname', 'app_role')
            ->pluck('e.enumlabel')
            ->all();

        foreach (PermissionCatalog::roleMap() as $role => $codes) {
            if (in_array($role, $knownRoles, true) && in_array(self::CODE, $codes, true)) {
                DB::table('role_permissions')->updateOrInsert(['role' => $role, 'permission_id' => $id], []);
            }
        }
    }

    public function down(): void
    {
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

        $id = DB::table('permissions')->where('code', self::CODE)->value('id');
        if ($id !== null) {
            DB::table('role_permissions')->where('permission_id', $id)->delete();
            foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
                DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);
                DB::table('academy_role_permissions')->where('permission_id', $id)->delete();
            }
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::table('permissions')->where('id', $id)->delete();
        }

        DB::unprepared(<<<'SQL'
            drop function if exists app.ai_spend_by_academy(timestamptz);
            drop table if exists ai_assistant_turns;
            drop table if exists ai_usage;
            drop table if exists ai_settings;
        SQL);
    }
};
