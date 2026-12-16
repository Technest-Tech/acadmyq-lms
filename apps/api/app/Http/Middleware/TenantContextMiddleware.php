<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Support\AcademySettings;
use App\Support\AuthContext;
use App\Support\PermissionResolver;
use App\Support\Tenancy;
use App\Support\WebTrialAccess;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

/**
 * The auth → GUC bridge (Sprint 2 §4) — the linchpin that turns "who is logged in" into
 * "what the database lets them touch". Registered on the authenticated API group, it runs
 * AFTER Sanctum's auth:sanctum, on every authenticated request:
 *
 *   1. Take the Sanctum-authenticated user. None → no context (fail closed; the auth
 *      middleware has already 401'd, but we never set context without a user).
 *   2. Inactive user (is_active = false) → 401, context never set (fail closed, §4.1 step 3).
 *   3. Resolve role + academy from user_roles (via the BYPASSRLS function, since user_roles
 *      is itself RLS-protected and no context is set yet). Super Admin's academy is the one
 *      they have "entered" (server session), else NULL.
 *   4. No resolvable role → 401 (fail closed; never default to an academy, §3.4).
 *   5. Load the role's capability set (role_permissions) and bind an AuthContext for the
 *      Gate::before callback (§5.1).
 *   6. Run the rest of the request inside ONE transaction whose three app.* GUCs are set
 *      transaction-locally (Tenancy::withContext). RLS now scopes every query; the GUCs
 *      vanish with the transaction, so nothing leaks across a pooled connection (§4.2).
 */
final class TenantContextMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if ($user === null) {
            return $next($request); // fail closed: no user, no context
        }

        if (! $user->is_active) {
            abort(401, 'Inactive account.');
        }

        [$role, $academyId] = $this->resolveRoleAndAcademy($request, $user);

        if ($role === null) {
            abort(401, 'No role assigned.'); // fail closed — never default to an academy
        }

        // A custom role the academy has switched off: its holders are locked out with a reason,
        // not resolved to an empty capability set and left staring at a blank panel. 401 so the
        // web shell drops the session; the login endpoint then explains why (role_inactive).
        if (PermissionResolver::isCustom($role) && ! PermissionResolver::isActive($role)) {
            abort(401, 'Your role has been deactivated.');
        }

        // A SUSPENDED academy blocks its owner/teacher access (AC-3.6) — not just at login
        // but on every request, so an already-open session dies the moment it is suspended.
        // SUPER_ADMIN is exempt (no home academy; may still administer a suspended tenant).
        if ($role !== 'SUPER_ADMIN' && $academyId !== null) {
            $status = DB::selectOne('select app.auth_academy_status(?::uuid) as s', [$academyId])->s;
            if ($status === 'SUSPENDED') {
                abort(403, 'This academy is suspended.');
            }
        }

        // The role's grants as this academy has them: a shared built-in role (supervisor, …) may
        // carry the academy's own edits on top of the platform's set.
        $permissions = PermissionResolver::forRoleIn($role, $academyId);

        // A Super Admin who has ENTERED an academy acts inside it with everything its owner can do,
        // on top of the platform set. The SUPER_ADMIN catalog alone has no student.read or
        // invoice.read — it is the platform's role, not an academy's — so without this merge the
        // entered academy was a blank dashboard and a three-item sidebar, which made "enter" useless
        // as a support tool. RLS already admits the super admin to that academy's rows (§4.4); this
        // brings the Gates in line with the database.
        if ($role === 'SUPER_ADMIN' && $academyId !== null) {
            $permissions = array_values(array_unique(array_merge($permissions, PermissionResolver::forRole('ACADEMY_OWNER'))));
            sort($permissions);
        }

        $ctx = new AuthContext(
            userId: (string) $user->getKey(),
            academyId: $academyId,
            role: $role,
            // The role's grants, minus whatever this academy's controls take away (AcademySettings).
            permissions: AcademySettings::restrict($role, $academyId, $permissions),
        );

        // Bind for the Gate::before callback (AuthServiceProvider) for this request.
        app()->instance(AuthContext::class, $ctx);

        return Tenancy::withContext($ctx, function () use ($ctx, $request, $next) {
            if ($ctx->role !== 'SUPER_ADMIN' && $ctx->academyId !== null && WebTrialAccess::expired($ctx->academyId)) {
                abort(403, 'This trial has expired.');
            }

            return $next($request);
        });
    }

    /**
     * Resolve the active role and the academy the request operates within.
     *
     * SUPER_ADMIN keeps academy_id NULL (platform view) unless they have "entered" an
     * academy, which is stored server-side in the session (§4.4). ACADEMY_OWNER / TEACHER
     * operate within the academy of their role assignment.
     *
     * @return array{0: ?string, 1: ?string} [role, academyId]
     */
    private function resolveRoleAndAcademy(Request $request, object $user): array
    {
        // user_roles is RLS-protected and no context is set yet → read via the BYPASSRLS
        // function. A user has a single active role in the MVP; if several, prefer the
        // platform role (SUPER_ADMIN) so an entered-academy super admin keeps super powers.
        $roles = DB::select('select role, academy_id from app.auth_user_roles(?::uuid)', [$user->getKey()]);

        if ($roles === []) {
            return [null, null];
        }

        $superAdmin = collect($roles)->firstWhere('role', 'SUPER_ADMIN');

        if ($superAdmin !== null) {
            $entered = $request->hasSession() ? $request->session()->get('entered_academy_id') : null;

            return ['SUPER_ADMIN', $entered ?: null];
        }

        $assignment = $roles[0];

        return [$assignment->role, $assignment->academy_id !== null ? (string) $assignment->academy_id : null];
    }
}
