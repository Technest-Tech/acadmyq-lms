<?php

declare(strict_types=1);

namespace App\Services\Xpay;

use App\Services\ExchangeRates;

/**
 * What to ask XPay for when it does not take the bill's own currency.
 *
 * XPay offers no New Zealand dollar to any account, so an NZD bill could never open a checkout. The
 * bill stays in NZD; only the card payment is priced in USD, at today's rate. The USD figure is what
 * our session row records, so settling compares the payment with what was asked for, dollar for dollar,
 * and then closes the bill in its own currency.
 */
final class XpayCharge
{
    /** Bill currency XPay refuses => the currency its card payment is priced in. */
    private const CHARGED_IN = ['NZD' => 'USD'];

    /** The source publishes once a day. Past this, refuse rather than charge at an old rate. */
    private const MAX_RATE_AGE_SECONDS = 4 * 86400;

    private function __construct(
        public readonly int $amountMinor,
        public readonly string $currency,
        public readonly bool $converted,
        /** Empty, or ` (NZD 120.00)`: tells the payer on XPay's page which amount this is. */
        public readonly string $billedLabel,
    ) {}

    public static function for(int $billedMinor, string $billedCurrency): self
    {
        $billedCurrency = strtoupper($billedCurrency);
        $target = self::CHARGED_IN[$billedCurrency] ?? null;
        if ($target === null) {
            return new self($billedMinor, $billedCurrency, false, '');
        }

        $rate = app(ExchangeRates::class)->rate($billedCurrency, $target, self::MAX_RATE_AGE_SECONDS);
        if ($rate === null) {
            abort(503, 'Today\'s exchange rate is not available right now. Please try again shortly.');
        }

        return new self(
            max(1, (int) round($billedMinor * $rate)),
            $target,
            true,
            sprintf(' (%s %s)', $billedCurrency, number_format($billedMinor / 100, 2)),
        );
    }

    /** Joined to the idempotency key: a new rate is a new amount, which XPay refuses under an old key. */
    public function keySuffix(): string
    {
        return $this->converted ? '_'.$this->currency.$this->amountMinor : '';
    }
}
