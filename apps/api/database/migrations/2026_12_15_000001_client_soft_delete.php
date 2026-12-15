<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A client can be deleted and brought back. Until now the only delete was the permanent wipe
 * (2026_09_16_000002), and a wipe with real data in it took a restore from a dump to undo.
 *
 * A deleted client keeps every row. What changes is three columns on `academies`:
 *
 *  - `deleted_at` / `deleted_by` — when it was deleted and who did it. The Super Admin lists hide a
 *    client that has `deleted_at`, and show it under "Deleted clients", where it is restored or
 *    wiped for good.
 *  - `status_before_delete` — where it stood (ACTIVE, TRIAL, SUSPENDED), to put back on restore.
 *
 * Closing the client reuses the suspension, on purpose. Everything that must stop for a deleted
 * client already stops for a SUSPENDED one: sign-in and every open session (TenantContextMiddleware,
 * AuthController), the WhatsApp API keys, the course site, the parent and payment links, and every
 * scheduled job — each lists `status in ('ACTIVE','TRIAL')` or `= 'ACTIVE'`. A second "is it
 * deleted?" test beside each of those would be thirty places to forget one.
 *
 * So the rule is: while `deleted_at` is set, `status` is SUSPENDED. A trigger holds it, because the
 * status has six writers (the billing engines activate a client on a payment or a trial extension).
 * A status one of them gives a deleted client is not lost and not applied: it becomes the status the
 * client returns to.
 *
 * `app.admin_dashboard_stats()` is rewritten so a deleted client is not counted — it would have
 * shown up as one more suspended client.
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
            alter table academies
              add column if not exists deleted_at           timestamptz,
              add column if not exists deleted_by           uuid,
              add column if not exists status_before_delete academy_status;

            create or replace function app.academy_deleted_stays_closed()
            returns trigger
            language plpgsql
            as $$
            begin
              if new.deleted_at is not null and old.deleted_at is null then
                -- Deleted now: remember where it stood, then close it the way a suspension does.
                new.status_before_delete := old.status;
                new.status := 'SUSPENDED';
              elsif new.deleted_at is not null then
                -- Still deleted: a status something gives it waits for the restore.
                if new.status <> 'SUSPENDED' then
                  new.status_before_delete := new.status;
                  new.status := 'SUSPENDED';
                end if;
              elsif old.deleted_at is not null then
                -- Restored: back to where it stood.
                new.status := coalesce(old.status_before_delete, new.status);
                new.status_before_delete := null;
                new.deleted_by := null;
              end if;

              return new;
            end;
            $$;

            drop trigger if exists trg_academy_deleted_stays_closed on academies;
            create trigger trg_academy_deleted_stays_closed
              before update on academies
              for each row execute function app.academy_deleted_stays_closed();
        SQL);

        $this->dashboardStats(live: 'a.deleted_at is null');
    }

    public function down(): void
    {
        // Before the columns go: the previous body knows nothing of them.
        $this->dashboardStats(live: 'true');

        DB::unprepared(<<<'SQL'
            drop trigger if exists trg_academy_deleted_stays_closed on academies;
            drop function if exists app.academy_deleted_stays_closed();
            alter table academies
              drop column if exists status_before_delete,
              drop column if exists deleted_by,
              drop column if exists deleted_at;
        SQL);
    }

    /**
     * The platform overview's numbers (body from 2026_08_18_000003), counting only the academies
     * `$live` admits — and only their people and their modules.
     */
    private function dashboardStats(string $live): void
    {
        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');

        DB::unprepared(<<<SQL
            create or replace function app.admin_dashboard_stats()
            returns jsonb
            language plpgsql stable security definer
            set search_path = public, app
            as \$\$
            declare result jsonb;
            begin
              if app.current_role() is distinct from 'SUPER_ADMIN' then
                raise exception 'forbidden: app.admin_dashboard_stats requires SUPER_ADMIN';
              end if;

              select jsonb_build_object(
                'academies', jsonb_build_object(
                  'total',     (select count(*) from academies a where {$live}),
                  'active',    (select count(*) from academies a where {$live} and a.status = 'ACTIVE'),
                  'trial',     (select count(*) from academies a where {$live} and a.status = 'TRIAL'),
                  'suspended', (select count(*) from academies a where {$live} and a.status = 'SUSPENDED'),
                  'recent',    (select count(*) from academies a where {$live} and a.created_at >= now() - interval '30 days')
                ),
                'people', jsonb_build_object(
                  'students',  (select count(*) from students s  join academies a on a.id = s.academy_id where {$live}),
                  'teachers',  (select count(*) from teachers t  join academies a on a.id = t.academy_id where {$live}),
                  'guardians', (select count(*) from guardians g join academies a on a.id = g.academy_id where {$live})
                ),
                'module_distribution', (
                  select coalesce(jsonb_agg(jsonb_build_object(
                    'module',       m.module,
                    'client_count', m.n,
                    'trial_count',  m.t
                  ) order by m.n desc, m.module), '[]'::jsonb)
                  from (
                    select ms.module,
                           count(*) as n,
                           count(*) filter (where ms.is_trial) as t
                    from module_subscriptions ms
                    join academies a on a.id = ms.academy_id
                    where ms.status <> 'ENDED' and {$live}
                    group by ms.module
                  ) m
                ),
                'type_distribution', (
                  select coalesce(jsonb_agg(jsonb_build_object(
                    'client_type',  ty.client_type,
                    'client_count', ty.n
                  ) order by ty.n desc, ty.client_type), '[]'::jsonb)
                  from (
                    select a.client_type, count(*) as n from academies a where {$live} group by a.client_type
                  ) ty
                )
              )
              into result;

              return result;
            end;
            \$\$;
        SQL);

        DB::unprepared("alter function app.admin_dashboard_stats() owner to {$bypass};");
        DB::unprepared('revoke all on function app.admin_dashboard_stats() from public;');
        DB::unprepared("grant execute on function app.admin_dashboard_stats() to {$app};");
    }
};
