<?php

declare(strict_types=1);

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Today's exchange rates, from one source for everything that converts money: the statistics pages
 * (ExchangeRateController) and a card payment in a currency the gateway does not take (XpayCharge).
 *
 * Rates come from open.er-api.com (free, no key), quoted against the home currency (EGP), and are
 * cached for `services.exchange.ttl` seconds. The last good answer is kept for when the source is down.
 */
final class ExchangeRates
{
    /**
     * Every currency the source quotes. When the source is down: the last good copy, marked `stale`,
     * or null when there never was one.
     *
     * @return array{home:string, available:bool, stale:bool, as_of:int|null, source:string|null, rates:list<array{currency:string, to_home:float}>}|null
     */
    public function all(): ?array
    {
        $home = strtoupper((string) config('services.exchange.home_currency'));
        $cacheKey = "fx_rates_all:{$home}";

        $payload = Cache::remember($cacheKey, max(60, (int) config('services.exchange.ttl')), fn (): ?array => $this->fetch(null));
        if ($payload === null) {
            Cache::forget($cacheKey);
            $last = Cache::get("{$cacheKey}:last");

            return is_array($last) ? ['stale' => true] + $last : null;
        }
        Cache::forever("{$cacheKey}:last", $payload);

        return $payload;
    }

    /**
     * How many units of `$to` one unit of `$from` buys, or null when it is not known or the last good
     * answer is older than `$maxAgeSeconds`. For charging money, where an old rate is worse than none.
     */
    public function rate(string $from, string $to, int $maxAgeSeconds): ?float
    {
        $payload = $this->all();
        if ($payload === null || time() - (int) ($payload['as_of'] ?? 0) > $maxAgeSeconds) {
            return null;
        }

        $toHome = array_column($payload['rates'], 'to_home', 'currency') + [$payload['home'] => 1.0];
        $fromHome = (float) ($toHome[strtoupper($from)] ?? 0);
        $toHomeRate = (float) ($toHome[strtoupper($to)] ?? 0);

        return $fromHome > 0 && $toHomeRate > 0 ? $fromHome / $toHomeRate : null;
    }

    /**
     * Fetch home-based rates and invert them to foreign→home. Returns null on any failure so the
     * caller can fall back to a stale copy rather than caching a broken result.
     *
     * @param  list<string>|null  $wanted  null = every currency the source quotes
     * @return array<string,mixed>|null
     */
    public function fetch(?array $wanted): ?array
    {
        $cfg = config('services.exchange');
        $home = strtoupper((string) $cfg['home_currency']);

        try {
            $response = Http::timeout((int) $cfg['timeout'])
                ->acceptJson()
                ->get(rtrim((string) $cfg['base_url'], '/')."/{$home}");

            if (! $response->successful()) {
                Log::warning('exchange-rates: upstream returned non-2xx', ['status' => $response->status()]);

                return null;
            }

            $body = $response->json();

            // open.er-api.com shape: { result, time_last_update_unix, base_code, rates: { USD: 0.0203, ... } }
            $rates = $body['rates'] ?? null;
            if (! is_array($rates) || ($body['result'] ?? null) === 'error') {
                Log::warning('exchange-rates: unexpected upstream payload');

                return null;
            }

            $out = [];
            foreach ($wanted ?? array_map('strval', array_keys($rates)) as $cur) {
                if ($cur === $home) {
                    continue;
                }
                $perHome = $rates[$cur] ?? null; // foreign units per 1 home unit
                if (! is_numeric($perHome) || (float) $perHome <= 0) {
                    continue;
                }
                $out[] = [
                    'currency' => $cur,
                    // home units per 1 foreign unit — what the page multiplies foreign totals by.
                    'to_home' => round(1 / (float) $perHome, 6),
                ];
            }

            return [
                'home' => $home,
                'available' => true,
                'stale' => false,
                'as_of' => $body['time_last_update_unix'] ?? null,
                'source' => parse_url((string) $cfg['base_url'], PHP_URL_HOST),
                'rates' => $out,
            ];
        } catch (\Throwable $e) {
            Log::warning('exchange-rates: fetch failed', ['error' => $e->getMessage()]);

            return null;
        }
    }
}
