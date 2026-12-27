<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Models\User;
use App\Support\AcademySettings;
use App\Support\AuthContext;
use App\Support\PermissionResolver;
use App\Support\Tenancy;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

/**
 * Do one thing as a member of the academy's staff, outside any request of theirs: what a person
 * approved on the WhatsApp group is done under their name, with their own permissions, through
 * the same controllers their own click would reach ({@see SalesAgentTools}).
 *
 * Must NOT be called inside another tenant transaction: the context is transaction-local, and a
 * nested one would leave the outer transaction running as this person.
 */
final class ActAs
{
    /**
     * @template T
     *
     * @param  callable(): T  $do
     * @param  ?list<string>  $only  leave them only these of their permissions
     * @return T
     *
     * @throws \RuntimeException when the person is not active staff of the academy
     */
    public static function staff(string $academyId, User $user, callable $do, ?array $only = null): mixed
    {
        $userId = (string) $user->getKey();
        // user_roles is itself behind RLS: the same door the sign-in uses.
        $role = DB::selectOne('select ur.role from app.auth_user_roles(?::uuid) ur where ur.academy_id = ?::uuid limit 1', [$userId, $academyId])?->role;
        if (! $user->is_active || $role === null || (PermissionResolver::isCustom($role) && ! PermissionResolver::isActive($role))) {
            throw new \RuntimeException('NOT_STAFF');
        }
        $permissions = AcademySettings::restrict((string) $role, $academyId, PermissionResolver::forRoleIn((string) $role, $academyId));
        $ctx = new AuthContext(
            userId: $userId, academyId: $academyId, role: (string) $role,
            permissions: $only === null ? $permissions : array_values(array_intersect($permissions, $only)),
        );
        $before = app()->bound(AuthContext::class) ? app(AuthContext::class) : null;
        $was = Auth::user();
        app()->instance(AuthContext::class, $ctx);
        Auth::setUser($user);
        try {
            return Tenancy::withContext($ctx, $do);
        } finally {
            $before !== null ? app()->instance(AuthContext::class, $before) : app()->forgetInstance(AuthContext::class);
            $was !== null ? Auth::setUser($was) : Auth::forgetUser();
        }
    }

    /**
     * Do one thing as the sales desk itself: what the assistant changes on its own, or what was
     * approved from the number the reps share, which is nobody's account. The page's own rules
     * still decide; nobody's name is put on it.
     *
     * Runs INSIDE the academy's context, which is the desk's already: only the identity the
     * controllers ask about is set here.
     *
     * @template T
     *
     * @param  callable(): T  $do
     * @return T
     */
    public static function desk(string $academyId, callable $do): mixed
    {
        $before = app()->bound(AuthContext::class) ? app(AuthContext::class) : null;
        $was = Auth::user();
        app()->instance(AuthContext::class, new AuthContext(
            userId: Inbox::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: ['crm.read', 'crm.manage'],
        ));
        // Permissions are answered for somebody: a user that exists only here, and is never saved.
        Auth::setUser((new User)->forceFill(['id' => Inbox::SYSTEM_USER_ID]));
        try {
            return $do();
        } finally {
            $before !== null ? app()->instance(AuthContext::class, $before) : app()->forgetInstance(AuthContext::class);
            $was !== null ? Auth::setUser($was) : Auth::forgetUser();
        }
    }
}
