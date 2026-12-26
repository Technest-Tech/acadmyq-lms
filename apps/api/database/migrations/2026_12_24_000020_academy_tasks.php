<?php

declare(strict_types=1);

use App\Support\PermissionCatalog;
use App\Support\TenantContext;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * متابعة المهام (أنا مسلم, support #14, 2026-12-17): one shared list of everything the office has to
 * come back to ("the teacher said he will check his times and answer"), so none of it is forgotten.
 *
 * A task stays open until someone marks it done. `due_at` is when it should come back up: null, or
 * a time already passed, means it is waiting now; a later one keeps it out of the way until then.
 * Names are copied onto the row when written, so it still says who after that login is gone.
 * A removed task is kept (`deleted_at`).
 *
 * `task.manage` is who sees and works the list: the academy's management and supervision, never a
 * teacher. Built-in roles take it from {@see PermissionCatalog::roleMap()}. A custom role gets it
 * where it runs the academy's settings, or where the academy itself named it a supervisor's.
 *
 * Re-runnable (M-PROC-2).
 */
return new class extends Migration
{
    private const CODE = 'task.manage';

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists academy_tasks (
              id               uuid primary key default uuid_generate_v7(),
              academy_id       uuid not null references academies(id) on delete cascade,
              title            text not null,
              note             text,
              due_at           timestamptz,
              created_by       uuid references users(id) on delete set null,
              created_by_name  text,
              done_at          timestamptz,
              done_by          uuid references users(id) on delete set null,
              done_by_name     text,
              created_at       timestamptz not null default now(),
              updated_at       timestamptz not null default now(),
              deleted_at       timestamptz,
              deleted_by       uuid references users(id) on delete set null,
              constraint academy_tasks_title_chk check (char_length(btrim(title)) between 1 and 200),
              constraint academy_tasks_note_chk check (note is null or char_length(note) <= 2000)
            );
            create index if not exists academy_tasks_open_idx on academy_tasks (academy_id, due_at) where done_at is null and deleted_at is null;
            create index if not exists academy_tasks_done_idx on academy_tasks (academy_id, done_at desc) where done_at is not null and deleted_at is null;

            alter table academy_tasks enable row level security;
            alter table academy_tasks force row level security;
            drop policy if exists tenant_isolation on academy_tasks;
            create policy tenant_isolation on academy_tasks
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);

        TenantContext::apply(userId: null, academyId: null, role: 'SUPER_ADMIN', local: false);

        try {
            DB::table('permissions')->updateOrInsert(['code' => self::CODE], ['description' => self::CODE]);
            $permissionId = DB::table('permissions')->where('code', self::CODE)->value('id');

            $knownRoles = DB::table('pg_enum as e')
                ->join('pg_type as t', 't.oid', '=', 'e.enumtypid')
                ->where('t.typname', 'app_role')
                ->pluck('e.enumlabel')
                ->all();
            foreach (PermissionCatalog::roleMap() as $role => $codes) {
                if (in_array($role, $knownRoles, true) && in_array(self::CODE, $codes, true)) {
                    DB::table('role_permissions')->updateOrInsert(['role' => $role, 'permission_id' => $permissionId], []);
                }
            }

            $settingsId = DB::table('permissions')->where('code', 'settings.manage')->value('id');
            foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
                DB::statement("select set_config('app.current_academy_id', ?, false)", [(string) $academyId]);
                $roleIds = DB::table('academy_roles as r')
                    ->where(fn ($q) => $q
                        ->where('r.name', 'like', '%مشرف%')
                        ->orWhere('r.name', 'like', '%اشراف%')
                        ->orWhere('r.name', 'like', '%إشراف%')
                        ->orWhere('r.name', 'ilike', '%supervis%')
                        ->orWhereExists(fn ($e) => $e->from('academy_role_permissions as p')
                            ->whereColumn('p.role_id', 'r.id')
                            ->where('p.permission_id', $settingsId)))
                    ->pluck('r.id');
                foreach ($roleIds as $roleId) {
                    DB::table('academy_role_permissions')->updateOrInsert(
                        ['role_id' => $roleId, 'permission_id' => $permissionId],
                        ['academy_id' => $academyId],
                    );
                }
            }
            DB::statement("select set_config('app.current_academy_id', '', false)");
        } finally {
            TenantContext::clear();
        }
    }

    public function down(): void
    {
        TenantContext::apply(userId: null, academyId: null, role: 'SUPER_ADMIN', local: false);

        try {
            $permissionId = DB::table('permissions')->where('code', self::CODE)->value('id');
            if ($permissionId !== null) {
                // academy_role_permissions rows go with the permission (on delete cascade).
                DB::table('role_permissions')->where('permission_id', $permissionId)->delete();
                DB::table('permissions')->where('id', $permissionId)->delete();
            }
        } finally {
            TenantContext::clear();
        }

        DB::unprepared('drop table if exists academy_tasks');
    }
};
