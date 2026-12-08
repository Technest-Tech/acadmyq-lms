<?php

declare(strict_types=1);

use App\Support\PermissionCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * المصاريف — what the academy spends besides its teachers and its team (an ad campaign, the Zoom
 * plan, rent…), typed by hand on the financial statistics page so the month's profit is the real one
 * (Ahmed, 2026-12-08).
 *
 * Deliberately NOT the treasury's `expenses`: those leave a cash account, are numbered and close
 * with the day, and only a client on the accounts keeps them. This is one line — what, how much,
 * which day — for every academy that reads the statistics page. A row counts in the month of
 * `spent_on`. Removed rows are kept (`deleted_at`).
 *
 * `finance.expenses` is who may add, correct or remove one; reading them is `finance.overview`, the
 * page itself. Granted to the built-in roles {@see PermissionCatalog::roleMap()} gives it to (owner, manager,
 * accountant); a custom role gets it when the owner ticks it.
 */
return new class extends Migration
{
    private const CODE = 'finance.expenses';

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists running_expenses (
              id            uuid primary key default uuid_generate_v7(),
              academy_id    uuid not null references academies(id),
              spent_on      date not null,
              category      text not null default 'OTHER',
              title         text not null,
              amount_minor  bigint not null,
              currency      char(3) not null,
              note          text,
              created_by    uuid references users(id),
              created_at    timestamptz not null default now(),
              updated_at    timestamptz,
              deleted_at    timestamptz,
              deleted_by    uuid references users(id),
              constraint running_expenses_amount_chk check (amount_minor > 0),
              constraint running_expenses_title_chk check (length(trim(title)) > 0),
              constraint running_expenses_category_chk check (category in ('ADS','TOOLS','RENT','UTILITIES','SUPPLIES','OTHER'))
            );
            create index if not exists running_expenses_day_idx on running_expenses (academy_id, spent_on) where deleted_at is null;

            alter table running_expenses enable row level security;
            alter table running_expenses force row level security;
            drop policy if exists tenant_isolation on running_expenses;
            create policy tenant_isolation on running_expenses
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);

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

        DB::unprepared('drop table if exists running_expenses');
    }
};
