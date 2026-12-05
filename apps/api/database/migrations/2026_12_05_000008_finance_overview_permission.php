<?php

declare(strict_types=1);

use App\Support\PermissionCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * `finance.overview` — the academy's money totals (the dashboard's money row and revenue chart, the
 * financial statistics page), split from invoice.read / payout.read (Sobol, 2026-12-05: "the same
 * role, without what the company made").
 *
 * Nobody loses anything today: every built-in role that read the totals is granted it (owner,
 * manager, accountant — through {@see PermissionCatalog::roleMap()}), and every custom role that
 * holds invoice.read or payout.read inherits it. The owner unticks it on the Roles page.
 *
 * Idempotent and additive.
 */
return new class extends Migration
{
    private const CODE = 'finance.overview';

    private const SOURCES = ['invoice.read', 'payout.read'];

    public function up(): void
    {
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

        DB::table('permissions')->updateOrInsert(['code' => self::CODE], ['description' => self::CODE]);
        $newId = DB::table('permissions')->where('code', self::CODE)->value('id');

        $knownRoles = DB::table('pg_enum as e')
            ->join('pg_type as t', 't.oid', '=', 'e.enumtypid')
            ->where('t.typname', 'app_role')
            ->pluck('e.enumlabel')
            ->all();

        foreach (PermissionCatalog::roleMap() as $role => $codes) {
            if (in_array($role, $knownRoles, true) && in_array(self::CODE, $codes, true)) {
                DB::table('role_permissions')->updateOrInsert(['role' => $role, 'permission_id' => $newId], []);
            }
        }

        $sourceIds = DB::table('permissions')->whereIn('code', self::SOURCES)->pluck('id')->all();

        // academy_role_permissions is under RLS: one academy at a time.
        foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
            DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);

            $roleIds = DB::table('academy_role_permissions')->whereIn('permission_id', $sourceIds)->distinct()->pluck('role_id');
            foreach ($roleIds as $roleId) {
                DB::table('academy_role_permissions')->updateOrInsert(
                    ['role_id' => $roleId, 'permission_id' => $newId],
                    ['academy_id' => $academyId],
                );
            }
        }

        DB::statement("select set_config('app.current_academy_id', '', true)");
    }

    public function down(): void
    {
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

        $newId = DB::table('permissions')->where('code', self::CODE)->value('id');
        if ($newId === null) {
            return;
        }

        DB::table('role_permissions')->where('permission_id', $newId)->delete();
        foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
            DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);
            DB::table('academy_role_permissions')->where('permission_id', $newId)->delete();
        }
        DB::statement("select set_config('app.current_academy_id', '', true)");

        DB::table('permissions')->where('id', $newId)->delete();
    }
};
