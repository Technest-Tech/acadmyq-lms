<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Support\AuthContext;
use App\Support\LmsMedia;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Illuminate\Support\Facades\DB;

/**
 * Every course-platform client's storage against its cap, for the Super Admin (docs/lms/14 R6, A11).
 *
 * The cross-tenant roster (`app.admin_lms_stats()`) says WHO holds media; how much of it counts and
 * what the cap is are then read inside each client's own tenant context, through the very code the
 * upload path uses ({@see LmsMedia::usage()}). So the number a Super Admin sees is the number that
 * admits or refuses the client's next upload — a lapsed reservation is not in it, and the cap is the
 * entitlement's, not a second copy of the rule in SQL.
 */
final class StorageOversight
{
    private const GIB = 1073741824;

    /**
     * @param  list<array<string,mixed>>  $roster  rows of app.admin_lms_stats()
     * @return array<string, array{used_bytes: int, limit_bytes: ?int, percent: ?int, state: string, over_bytes: int, near_percent: int}>
     */
    public static function forRoster(array $roster, AuthContext $actor): array
    {
        $out = [];
        try {
            foreach ($roster as $row) {
                $id = (string) ($row['academy_id'] ?? '');
                if ($id === '') {
                    continue;
                }
                if ((int) ($row['storage_bytes'] ?? 0) <= 0) {
                    // No media rows at all: nothing to count, and the roster's own cap will do.
                    $gb = $row['max_storage_gb'] ?? null;
                    $out[$id] = LmsMedia::describe(0, $gb === null ? null : (int) $gb * self::GIB);

                    continue;
                }
                $out[$id] = Tenancy::withContext(
                    new AuthContext($actor->userId, $id, 'SUPER_ADMIN', $actor->permissions),
                    static fn (): array => LmsMedia::usage($id),
                );
            }
        } finally {
            // A transaction-local setting outlives the savepoint that set it: hand the request back
            // the context it came in with, not the last client's.
            TenantContext::apply($actor->userId, $actor->academyId, $actor->role, local: true);
        }

        return $out;
    }

    /**
     * The same, starting from nothing: reads the roster itself. For callers that only want the
     * storage picture (the needs-attention list).
     *
     * @return array<string, array{used_bytes: int, limit_bytes: ?int, percent: ?int, state: string, over_bytes: int, near_percent: int}>
     */
    public static function all(AuthContext $actor): array
    {
        $stats = json_decode((string) DB::selectOne('select app.admin_lms_stats() as s')->s, true);

        return self::forRoster(is_array($stats['academies'] ?? null) ? $stats['academies'] : [], $actor);
    }
}
