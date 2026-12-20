<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Support\AcademyProfile;
use App\Support\AcademyUrl;
use Illuminate\Support\Facades\DB;
use IntlDateFormatter;
use NumberFormatter;

/**
 * The message that goes to a family with a bill typed at the desk (Invoices → Custom bills): where to
 * pay, what it is for, how much, and a request for the transfer's picture. The wording was agreed with
 * Ahmed on 2026-12-20. "Copy message" and "Send on WhatsApp" both use it, so the two always match.
 *
 * What it is for is the description staff typed on the bill, as they typed it: such a bill can be an
 * advance payment, a book or a workshop, so no fixed text would be right for all of them. The pay-by
 * line shows only when the bill has that date.
 *
 * Only for a bill with money still owed on it: a paid or cancelled one has nothing to ask for.
 */
final class HandMadeBillMessage
{
    private const UNPAID = ['OPEN', 'CLOSED', 'PARTIALLY_PAID'];

    /**
     * The message for each of these bills that is hand-made and still owed, by bill id. Reads under
     * the caller's tenant context.
     *
     * @param  list<string>  $invoiceIds
     * @return array<string, array{ar: string, en: string}>
     */
    public static function forBills(string $academyId, array $invoiceIds): array
    {
        if ($academyId === '' || $invoiceIds === []) {
            return [];
        }

        $bills = DB::table('invoices as i')
            ->whereIn('i.id', $invoiceIds)
            ->where('i.academy_id', $academyId)
            ->where('i.hand_made', true)
            ->whereIn('i.status', self::UNPAID)
            ->whereRaw('i.total_minor > i.amount_paid_minor')
            ->get(['i.id', 'i.public_token', 'i.currency', 'i.due_on', DB::raw('i.total_minor - i.amount_paid_minor as owed_minor')]);
        if ($bills->isEmpty()) {
            return [];
        }

        $lines = DB::table('invoice_line_items')->whereIn('invoice_id', $bills->pluck('id'))
            ->orderBy('created_at')->orderBy('id')->get(['invoice_id', 'description'])->groupBy('invoice_id');
        $origin = AcademyUrl::origin($academyId);
        $digits = AcademyProfile::forAcademy($academyId) === AcademyProfile::CENTRE ? 'latn' : 'arab';

        return $bills->mapWithKeys(function (object $bill) use ($lines, $origin, $digits): array {
            $for = $lines->get($bill->id, collect())->pluck('description')
                ->map(fn ($d) => trim((string) $d))->filter()->unique()->values()->all();

            return [(string) $bill->id => [
                'ar' => self::text('ar', "ar@numbers={$digits}", $bill, $for, $origin.'/i/'.$bill->public_token),
                'en' => self::text('en', 'en', $bill, $for, $origin.'/i/'.$bill->public_token),
            ]];
        })->all();
    }

    /** @param  list<string>  $for */
    private static function text(string $lang, string $locale, object $bill, array $for, string $url): string
    {
        $ar = $lang === 'ar';
        $lines = [
            $ar ? 'السلام عليكم ورحمة الله 🌷' : 'Assalamu alaikum 🌷',
            '',
            $ar ? 'رابط الدفع الخاص بحضراتكم بالأسفل إن شاء الله:' : 'Your payment link is below, in sha Allah:',
            '',
            ...array_map(fn (string $d): string => "📝 {$d}", $for),
        ];
        if ($bill->due_on !== null) {
            $lines[] = ($ar ? '📅 آخر موعد للدفع: ' : '📅 Pay by: ').self::day((string) $bill->due_on, $locale);
        }

        return implode("\n", [
            ...$lines,
            '💰 '.self::money((int) $bill->owed_minor, (string) $bill->currency, $locale),
            '',
            '💳 '.$url,
            '',
            $ar
                ? '📸 يرجى إرسال صورة التحويل بعد الدفع لتأكيد السداد، جزاكم الله خيرًا 🤍'
                : '📸 Once you have paid, please send us a picture of the transfer so we can confirm it. Jazakum Allahu khairan 🤍',
        ]);
    }

    /** "٤٠٠ ج.م" — no decimals on a whole amount, as the web app writes it in its own messages. */
    private static function money(int $minor, string $currency, string $locale): string
    {
        $format = new NumberFormatter($locale, NumberFormatter::CURRENCY);
        $format->setAttribute(NumberFormatter::FRACTION_DIGITS, $minor % 100 === 0 ? 0 : 2);

        return (string) $format->formatCurrency($minor / 100, $currency);
    }

    /** "٢٥ ديسمبر" — a calendar day, so it is read and written in one zone. */
    private static function day(string $day, string $locale): string
    {
        $format = new IntlDateFormatter($locale, IntlDateFormatter::NONE, IntlDateFormatter::NONE, 'UTC', null, 'd MMMM');

        return (string) $format->format((int) strtotime(substr($day, 0, 10).' 00:00:00 UTC'));
    }
}
