<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\ExchangeRates;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Gate;

/**
 * GET /api/reports/exchange-rates — live FX rates into the academy's home currency (EGP).
 *
 * The financial-statistics page mixes currencies (teachers/staff/invoices can each be billed in
 * their own currency). The owner needs a single converted view: every total — and the salaries
 * derived from it — expressed in one home currency. This endpoint returns, for each foreign
 * currency we care about, how many home-currency units one unit buys (`to_home`).
 *
 * Rates come from open.er-api.com (free, no key) and are cached for `services.exchange.ttl`
 * seconds so the upstream is hit at most once per window per host. On upstream failure we serve
 * the last good cached payload if we have one; otherwise we return `available: false` and an empty
 * rate list so the page degrades to its plain per-currency view instead of erroring.
 */
final class ExchangeRateController extends Controller
{
    public function __construct(private readonly ExchangeRates $rates) {}

    public function index(): JsonResponse
    {
        // Same capability that guards the financial-statistics page itself.
        Gate::authorize('invoice.read');

        $cfg = config('services.exchange');
        $home = strtoupper((string) $cfg['home_currency']);
        $wanted = array_map('strtoupper', (array) $cfg['currencies']);

        $cacheKey = "fx_rates:{$home}";
        $ttl = max(60, (int) $cfg['ttl']);

        $payload = Cache::remember($cacheKey, $ttl, function () use ($wanted): ?array {
            return $this->rates->fetch($wanted);
        });

        // A failed fetch returns null — don't cache the failure; fall back to the last good payload.
        if ($payload === null) {
            Cache::forget($cacheKey);
            $stale = Cache::get("{$cacheKey}:last");

            if (is_array($stale)) {
                $stale['stale'] = true;

                return response()->json($stale);
            }

            return response()->json([
                'home' => $home,
                'available' => false,
                'stale' => false,
                'as_of' => null,
                'source' => null,
                'rates' => [],
            ]);
        }

        // Keep a copy that never expires so we can serve it if the upstream later goes down.
        Cache::forever("{$cacheKey}:last", $payload);

        return response()->json($payload);
    }

    /**
     * GET /api/accounting/exchange-rates: every currency the source quotes, not just the page's short
     * list above, because a client on the accounts can bill in anything (OMR, KWD, QAR). Same fallback
     * as index(): the last good copy, else `available: false` and the report stays per currency.
     */
    public function all(): JsonResponse
    {
        Gate::authorize('invoice.read');

        return $this->allRates();
    }

    /**
     * GET /api/dashboard/exchange-rates: the same full list for the home screen. The dashboard's money
     * cards used to show only the first currency's slice (EGP, whose raw numbers are the biggest), so
     * an academy billing in dollars and pounds read a wrong total. Anyone who sees a money card may
     * read the rates: bills (invoice.read) or salaries (payout.read).
     */
    public function dashboard(): JsonResponse
    {
        abort_unless(Gate::any(['invoice.read', 'payout.read']), 403);

        return $this->allRates();
    }

    /**
     * GET /api/admin/company/rates: the same list for the owner's own panel, where what the company earns
     * from abroad is set against costs that are in pounds.
     */
    public function platform(): JsonResponse
    {
        Gate::authorize('platform.manage');

        return $this->allRates();
    }

    private function allRates(): JsonResponse
    {
        return response()->json($this->rates->all() ?? [
            'home' => strtoupper((string) config('services.exchange.home_currency')),
            'available' => false,
            'stale' => false,
            'as_of' => null,
            'source' => null,
            'rates' => [],
        ]);
    }
}
