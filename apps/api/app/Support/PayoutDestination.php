<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Validation\ValidationException;

/**
 * Where someone's pay is sent: InstaPay or a wallet, and the address or number. A teacher and an
 * employee carry the same pair (`payout_method`, `payout_handle`), both set or both null.
 */
final class PayoutDestination
{
    public const METHODS = ['INSTAPAY', 'WALLET'];

    /**
     * Force the pair into the both-or-neither state the DB CHECK requires, so a half-filled form
     * comes back as a field error rather than a constraint violation. `$existing` is the current row
     * on update (null when creating): a PATCH naming one half is resolved against what is there.
     *
     * @param  array<string, mixed>  $data
     * @return array{payout_method: string|null, payout_handle: string|null}|null null = untouched
     */
    public static function resolve(array $data, ?object $existing): ?array
    {
        if (! array_key_exists('payout_method', $data) && ! array_key_exists('payout_handle', $data)) {
            return null;
        }

        $handle = array_key_exists('payout_handle', $data)
            ? trim((string) ($data['payout_handle'] ?? ''))
            : trim((string) ($existing->payout_handle ?? ''));
        $method = array_key_exists('payout_method', $data)
            ? $data['payout_method']
            : ($existing->payout_method ?? null);

        // Clearing the destination clears the method with it — "InstaPay, to nowhere" is not a state.
        if ($handle === '') {
            return ['payout_method' => null, 'payout_handle' => null];
        }

        if ($method === null || $method === '') {
            throw ValidationException::withMessages([
                'payout_method' => ['Choose InstaPay or a wallet for this payout destination. / اختر إنستاباي أو محفظة لوجهة التحويل.'],
            ]);
        }

        return ['payout_method' => (string) $method, 'payout_handle' => $handle];
    }
}
