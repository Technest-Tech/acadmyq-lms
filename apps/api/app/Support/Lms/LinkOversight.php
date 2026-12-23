<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Support\AuthContext;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Illuminate\Support\Facades\DB;

/**
 * What every course platform is joined to, for the Super Admin: the client's own web address and its
 * payment gateway. Both tables answer only inside their own academy, so each client is read in its own
 * context; it is a read of its own because only two of the products page's views ask for it. No key and
 * no part of one is in it.
 */
final class LinkOversight
{
    /**
     * @return list<array{academy_id: string, host: ?string, host_status: ?string, payments: string}>
     *                                                                                                `payments`: NONE (no keys) · OFF (keys, switched off) · TEST · LIVE
     */
    public static function all(AuthContext $actor): array
    {
        $stats = json_decode((string) DB::selectOne('select app.admin_lms_stats() as s')->s, true);
        $out = [];
        try {
            foreach (is_array($stats['academies'] ?? null) ? $stats['academies'] : [] as $row) {
                $id = (string) $row['academy_id'];
                $out[] = Tenancy::withContext(
                    new AuthContext($actor->userId, $id, 'SUPER_ADMIN', $actor->permissions),
                    static fn (): array => self::of($id),
                );
            }
        } finally {
            // As in StorageOversight: hand the request back the context it came in with.
            TenantContext::apply($actor->userId, $actor->academyId, $actor->role, local: true);
        }

        return $out;
    }

    /** @return array{academy_id: string, host: ?string, host_status: ?string, payments: string} */
    private static function of(string $id): array
    {
        // The address its learners use: a live one before one still being set up, the primary before the rest.
        $domain = DB::table('academy_domains')
            ->where('academy_id', $id)
            ->where('kind', 'LMS')
            ->orderByRaw("(status = 'LIVE') desc")
            ->orderByDesc('is_primary')
            ->orderBy('created_at')
            ->first(['host', 'status']);
        $settings = DB::table('academy_payment_settings')
            ->where('academy_id', $id)
            ->where('method', 'XPAY')
            ->first(['is_active', 'config']);
        $config = $settings === null ? [] : (is_string($settings->config) ? json_decode($settings->config, true) : (array) $settings->config);
        $mode = ($config['mode'] ?? 'test') === 'live' ? 'live' : 'test';
        $modes = DB::table('academy_xpay_credentials')->where('academy_id', $id)->pluck('mode')->all();

        return [
            'academy_id' => $id,
            'host' => $domain->host ?? null,
            'host_status' => $domain->status ?? null,
            'payments' => match (true) {
                $modes === [] => 'NONE',
                // Keys of the mode in force are what a payment is taken with; the other set takes nothing.
                ! (bool) ($settings->is_active ?? false) || ! in_array($mode, $modes, true) => 'OFF',
                default => strtoupper($mode),
            },
        ];
    }
}
