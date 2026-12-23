<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Illuminate\Support\Facades\DB;

/**
 * Deletes a client in a way that can be undone, and undoes it.
 *
 * Nothing is removed: the client's `academies` row gets `deleted_at`, and the database closes the
 * client the way a suspension does (see the 2026_12_15_000001 migration) — nobody signs in, no job
 * runs for it, its public links stop answering. Restoring clears `deleted_at` and the client is
 * back where it stood, with every row it had. The permanent wipe stays {@see ClientPurge}.
 *
 * Its contracts in the accounts book go and come back with it ({@see PlatformAccounts::holdForDeleted()}):
 * kept, and counted in no figure while the client is deleted.
 *
 * The Super Admin lists read every academy through cross-tenant SQL functions that know nothing of
 * `deleted_at`; they call {@see self::without()} on what comes back instead of each growing a filter.
 */
final class ClientTrash
{
    public function __construct(private readonly PlatformAccounts $accounts) {}

    public function delete(string $academyId, AuthContext $actor, ?string $reason = null): void
    {
        Tenancy::withContext($this->inside($academyId, $actor), function () use ($academyId, $actor, $reason): void {
            $before = DB::table('academies')->where('id', $academyId)->value('status');

            // now() is the database's clock, not a bound PHP timestamp (timestamptz).
            DB::table('academies')->where('id', $academyId)->update([
                'deleted_at' => DB::raw('now()'),
                'deleted_by' => $actor->userId,
                'updated_at' => DB::raw('now()'),
            ]);

            // Its contracts go with it: kept in the book, counted nowhere, until it is restored.
            $contracts = $this->accounts->holdForDeleted($academyId);

            Audit::log('client.trashed', 'academy', $academyId, $academyId, $actor->userId, 'SUPER_ADMIN',
                after: ['deleted' => true, 'contracts' => $contracts, 'reason' => $reason],
                before: ['status' => $before]);
        });
    }

    /** @return string the status the client is back on */
    public function restore(string $academyId, AuthContext $actor): string
    {
        return Tenancy::withContext($this->inside($academyId, $actor), function () use ($academyId, $actor): string {
            // The day it was deleted, on the calendar the accounts book counts its cycles by.
            $deletedOn = DB::table('academies')->where('id', $academyId)->selectRaw('deleted_at::date::text as d')->value('d');

            DB::table('academies')->where('id', $academyId)->update([
                'deleted_at' => null,
                'updated_at' => DB::raw('now()'),
            ]);
            $status = (string) DB::table('academies')->where('id', $academyId)->value('status');
            $contracts = $deletedOn === null ? 0 : $this->accounts->resumeForRestored($academyId, (string) $deletedOn);

            Audit::log('client.restored', 'academy', $academyId, $academyId, $actor->userId, 'SUPER_ADMIN',
                after: ['status' => $status, 'contracts' => $contracts],
                before: ['deleted' => true]);

            return $status;
        });
    }

    /**
     * Every deleted client: when, and by whom. Read as the Super Admin, whose RLS admits every
     * academies row.
     *
     * @return array<string, array{deleted_at: string, deleted_by_name: ?string, status_before_delete: ?string}> by academy id
     */
    public static function deleted(): array
    {
        return DB::table('academies as a')
            ->leftJoin('users as u', 'u.id', '=', 'a.deleted_by')
            ->whereNotNull('a.deleted_at')
            // ISO 8601 with the offset, the way the directory's own dates come (a browser reads it).
            ->selectRaw("a.id, to_json(a.deleted_at)#>>'{}' as deleted_at, a.status_before_delete, u.full_name as deleted_by_name")
            ->get()
            ->mapWithKeys(fn (object $r): array => [(string) $r->id => [
                'deleted_at' => (string) $r->deleted_at,
                'deleted_by_name' => $r->deleted_by_name,
                'status_before_delete' => $r->status_before_delete,
            ]])
            ->all();
    }

    public static function isDeleted(string $academyId): bool
    {
        return DB::table('academies')->where('id', $academyId)->whereNotNull('deleted_at')->exists();
    }

    /**
     * A cross-tenant list without the deleted clients' rows.
     *
     * @param  list<array<string,mixed>>  $rows
     * @return list<array<string,mixed>>
     */
    public static function without(array $rows, string $idKey = 'id'): array
    {
        $deleted = self::deleted();
        if ($deleted === []) {
            return $rows;
        }

        return array_values(array_filter($rows, fn (array $row): bool => ! isset($deleted[(string) ($row[$idKey] ?? '')])));
    }

    /** The actor, acting inside the client (the audit row and the write are the client's own). */
    private function inside(string $academyId, AuthContext $actor): AuthContext
    {
        return new AuthContext(
            userId: $actor->userId,
            academyId: $academyId,
            role: 'SUPER_ADMIN',
            permissions: $actor->permissions,
        );
    }
}
