<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The parent's page, rebuilt (Ahmed, 2026-12-15): homework and study material a teacher hands a
 * student, and a link short enough to read out.
 *
 * `study_items` — one row per thing the teacher gave: a HOMEWORK (what to do, by when, and how it
 * went once the teacher checks it) or a MATERIAL (a file or a link to study from). It is addressed
 * to ONE student or to a whole group (every child in the group sees it, on the dates they are a
 * member). Removed rows are kept (`deleted_at`). The file itself sits on the media disk under
 * `lms/<academy>/study/…`, so a client's purge takes it with the rest of their media.
 *
 * `guardians.portal_token_legacy` — the link is now 12 characters, not 48. A family that already
 * holds the long link keeps it working: when the office next reads or sends the link the long one
 * moves here and a short one takes its place, and the lookup answers to either. Replacing or
 * switching the link off clears both.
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
            create table if not exists study_items (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id),
              kind        text not null,
              student_id  uuid references students(id),
              group_id    uuid references class_groups(id),
              teacher_id  uuid references teachers(id),
              title       text not null,
              body        text,
              due_on      date,
              link_url    text,
              file_key    text,
              file_name   text,
              file_mime   text,
              file_size   bigint,
              status      text not null default 'ASSIGNED',
              status_at   timestamptz,
              created_by  uuid references users(id),
              created_at  timestamptz not null default now(),
              updated_at  timestamptz,
              deleted_at  timestamptz,
              deleted_by  uuid references users(id),
              constraint study_items_kind_chk check (kind in ('HOMEWORK','MATERIAL')),
              constraint study_items_status_chk check (status in ('ASSIGNED','DONE','PARTIAL','NOT_DONE')),
              constraint study_items_title_chk check (length(trim(title)) > 0),
              constraint study_items_target_chk check ((student_id is null) <> (group_id is null))
            );
            create index if not exists study_items_student_idx on study_items (academy_id, student_id, created_at desc) where deleted_at is null;
            create index if not exists study_items_group_idx on study_items (academy_id, group_id, created_at desc) where deleted_at is null;

            alter table study_items enable row level security;
            alter table study_items force row level security;
            drop policy if exists tenant_isolation on study_items;
            create policy tenant_isolation on study_items
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table guardians add column if not exists portal_token_legacy text;
            create unique index if not exists guardians_portal_token_legacy_uidx
              on guardians (portal_token_legacy) where portal_token_legacy is not null;

            create or replace function app.guardian_portal_lookup(p_token text)
            returns table (guardian_id uuid, academy_id uuid)
            language sql stable security definer
            set search_path = public, pg_catalog
            as $$
              select g.id, g.academy_id
                from guardians g
                join academies a on a.id = g.academy_id
               where (g.portal_token = p_token or g.portal_token_legacy = p_token)
                 and g.deleted_at is null
                 and a.status <> 'SUSPENDED'
               limit 1;
            $$;
        SQL);

        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');

        DB::unprepared("alter function app.guardian_portal_lookup(text) owner to {$bypass};");
        DB::unprepared('revoke all on function app.guardian_portal_lookup(text) from public;');
        DB::unprepared("grant execute on function app.guardian_portal_lookup(text) to {$app};");
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            create or replace function app.guardian_portal_lookup(p_token text)
            returns table (guardian_id uuid, academy_id uuid)
            language sql stable security definer
            set search_path = public, pg_catalog
            as $$
              select g.id, g.academy_id
                from guardians g
                join academies a on a.id = g.academy_id
               where g.portal_token = p_token
                 and g.deleted_at is null
                 and a.status <> 'SUSPENDED'
               limit 1;
            $$;
        SQL);

        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');
        DB::unprepared("alter function app.guardian_portal_lookup(text) owner to {$bypass};");
        DB::unprepared('revoke all on function app.guardian_portal_lookup(text) from public;');
        DB::unprepared("grant execute on function app.guardian_portal_lookup(text) to {$app};");

        DB::unprepared(<<<'SQL'
            drop index if exists guardians_portal_token_legacy_uidx;
            alter table guardians drop column if exists portal_token_legacy;
            drop table if exists study_items;
        SQL);
    }
};
