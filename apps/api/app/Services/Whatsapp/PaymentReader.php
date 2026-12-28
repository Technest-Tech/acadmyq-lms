<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Ai\AiBudget;
use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\OwnerAutomation;
use App\Services\Crm\Inbox;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Log;

/**
 * Claude looks at what a customer sent on a read number — the last lines of the conversation and
 * the pictures in it — and says whether it is a payment, and what the receipt says: the amount,
 * the currency, how it was paid, its reference and its day.
 *
 * It only reads. What is done with the reading — a bill marked paid, or the payments desk asked
 * to look — is decided by {@see PaymentClaims}, by rules, never by the model.
 *
 * What goes to the model is the conversation's text and the customer's pictures: no phone number
 * and no name from our records. Every call is metered on the academy ({@see AiBudget}, feature
 * `wa_payments`); an academy whose month is spent is not read, and its claims go to a person.
 */
final class PaymentReader
{
    public const FEATURE = 'wa_payments';

    public const VERDICTS = ['RECEIPT', 'SAYS_PAID', 'NOT_PAYMENT'];

    public const METHODS = ['INSTAPAY', 'WALLET', 'BANK_TRANSFER', 'PAYPAL', 'CARD', 'CASH', 'OTHER', 'UNKNOWN'];

    private const TOOL = 'record_payment';

    private const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

    public function __construct(private readonly Claude $claude, private readonly AiBudget $budget) {}

    /**
     * @param  Collection<int, object>  $messages  the conversation's tail, oldest first: from_me, kind, body, sent_at, wa_id
     * @param  array<string, array{mime: string, bytes: string}>  $pictures  the customer's pictures that could be fetched, by message id
     * @return array{verdict: string, amount_minor: ?int, currency: ?string, method: string, reference: ?string, paid_on: ?string, clear: bool, picture: ?string, note: ?string}|'unavailable'
     */
    public function read(string $academyId, Collection $messages, array $pictures, CarbonImmutable $now): array|string
    {
        $standing = $this->budget->standing($academyId, $now);
        if ($standing['state'] === 'capped') {
            return 'unavailable';
        }
        $tz = Inbox::timezone($academyId);
        $shown = [];
        $lines = $messages->map(function (object $m) use ($tz, $pictures, &$shown): string {
            $at = CarbonImmutable::parse((string) $m->sent_at)->setTimezone($tz)->format('Y-m-d H:i');
            $body = $m->body !== null ? ' '.$m->body : '';
            if ($m->kind === 'image' && ! $m->from_me && isset($pictures[(string) $m->wa_id])) {
                $shown[] = (string) $m->wa_id;
                $said = '[picture #'.count($shown).', attached below]'.$body;
            } else {
                $said = match ((string) $m->kind) {
                    'text' => (string) $m->body,
                    'image' => '[picture, not available]'.$body,
                    'audio' => '[voice note]',
                    'video' => '[video]'.$body,
                    'document' => '[document]'.$body,
                    default => '[other message]',
                };
            }

            return "[{$at}] ".($m->from_me ? 'ACADEMY' : 'CUSTOMER').': '.$said;
        })->implode("\n");
        $local = $now->setTimezone($tz);

        $content = [[
            'type' => 'text',
            'text' => "[Today: {$local->format('l Y-m-d')}, {$local->format('H:i')} on the academy's clock]\n\nThe conversation, oldest first:\n".$lines,
        ]];
        foreach ($shown as $i => $waId) {
            $picture = $pictures[$waId];
            $content[] = ['type' => 'text', 'text' => 'Picture #'.($i + 1).':'];
            $content[] = ['type' => 'image', 'source' => [
                'type' => 'base64',
                'mediaType' => in_array($picture['mime'], self::IMAGE_TYPES, true) ? $picture['mime'] : 'image/jpeg',
                'data' => base64_encode($picture['bytes']),
            ]];
        }

        $model = $standing['model'] ?? AiBudget::cheapestModel();
        try {
            $reply = OwnerAutomation::forTask($this->claude, $academyId, self::FEATURE)->message($model, self::instructions(), [['role' => 'user', 'content' => $content]], [self::tool()], 800, 'medium');
        } catch (AiUnavailable $e) {
            Log::warning('wa payments: Claude unavailable', ['academy' => $academyId, 'reason' => $e->reason]);

            return 'unavailable';
        }
        $this->budget->record($academyId, null, self::FEATURE, $model, $reply);

        foreach ($reply->toolCalls as $call) {
            if ($call['name'] === self::TOOL) {
                return self::clean($call['input'], $shown, $local);
            }
        }

        // It answered without the tool: nothing that can be acted on.
        return ['verdict' => 'NOT_PAYMENT', 'amount_minor' => null, 'currency' => null, 'method' => 'UNKNOWN', 'reference' => null, 'paid_on' => null, 'clear' => false, 'picture' => null, 'note' => null];
    }

    /**
     * @param  array<string, mixed>  $in
     * @param  list<string>  $shown
     * @return array{verdict: string, amount_minor: ?int, currency: ?string, method: string, reference: ?string, paid_on: ?string, clear: bool, picture: ?string, note: ?string}
     */
    private static function clean(array $in, array $shown, CarbonImmutable $today): array
    {
        $verdict = in_array($in['verdict'] ?? null, self::VERDICTS, true) ? (string) $in['verdict'] : 'NOT_PAYMENT';
        $amount = is_numeric($in['amount'] ?? null) ? (float) $in['amount'] : 0.0;
        $currency = strtoupper(trim((string) ($in['currency'] ?? '')));
        $on = (string) ($in['paid_on'] ?? '');
        // A day in the future, or years back, is a misreading.
        $dayOk = preg_match('/^\d{4}-\d{2}-\d{2}$/', $on) === 1 && $on <= $today->addDay()->toDateString() && $on >= $today->subYear()->toDateString();
        $index = (int) ($in['receipt_picture'] ?? 0);
        $reference = trim((string) ($in['reference'] ?? ''));
        $note = trim((string) ($in['note'] ?? ''));
        // A receipt is a picture that was seen. Without one it is the customer's word.
        if ($verdict === 'RECEIPT' && $shown === []) {
            $verdict = 'SAYS_PAID';
        }

        return [
            'verdict' => $verdict,
            'amount_minor' => $amount > 0 && $amount < 10_000_000 ? (int) round($amount * 100) : null,
            'currency' => preg_match('/^[A-Z]{3}$/', $currency) === 1 ? $currency : null,
            'method' => in_array($in['method'] ?? null, self::METHODS, true) ? (string) $in['method'] : 'UNKNOWN',
            'reference' => $reference !== '' ? mb_substr($reference, 0, 120) : null,
            'paid_on' => $dayOk ? $on : null,
            'clear' => ($in['clear'] ?? false) === true,
            'picture' => $verdict === 'RECEIPT' ? ($shown[$index - 1] ?? $shown[count($shown) - 1]) : null,
            'note' => $note !== '' ? mb_substr($note, 0, 300) : null,
        ];
    }

    /** @return array<string, mixed> */
    private static function tool(): array
    {
        return [
            'name' => self::TOOL,
            'description' => 'Record what you read. Call it exactly once.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'verdict' => ['type' => 'string', 'enum' => self::VERDICTS],
                    'amount' => ['type' => 'number', 'description' => 'The amount paid, as a plain number in the receipt\'s own currency (800, 1250.50). 0 when no amount can be read with certainty.'],
                    'currency' => ['type' => 'string', 'description' => 'ISO code of the currency shown on the receipt or named in the message (EGP, USD, EUR, SAR, ...). Empty when it is not shown or named.'],
                    'method' => ['type' => 'string', 'enum' => self::METHODS],
                    'reference' => ['type' => 'string', 'description' => 'The transfer\'s reference or transaction number exactly as printed. Empty when none is shown.'],
                    'paid_on' => ['type' => 'string', 'description' => 'YYYY-MM-DD of the payment as printed on the receipt. Empty when no date is shown.'],
                    'clear' => ['type' => 'boolean', 'description' => 'True only when the picture is a receipt of a COMPLETED payment and every digit of the amount is legible beyond doubt.'],
                    'receipt_picture' => ['type' => 'integer', 'description' => 'The number of the picture that is the receipt (1, 2, ...). 0 when no picture is a receipt.'],
                    'note' => ['type' => 'string', 'description' => 'One short line in simple Egyptian Arabic for the accountant: what was sent and anything they should know (who it says the money is for, a doubt you have). Empty when there is nothing to add.'],
                ],
                'required' => ['verdict', 'amount', 'currency', 'method', 'reference', 'paid_on', 'clear', 'receipt_picture', 'note'],
            ],
        ];
    }

    /** The fixed instructions. Byte-stable, so the prompt is cached across conversations. */
    public static function instructions(): string
    {
        return <<<'TXT'
        You read the end of a WhatsApp conversation between an online academy (Quran, languages, tutoring) and one customer, usually a parent. The academy's accountant wants to know one thing: did this customer just pay, and if so, what exactly does the receipt say. Families pay by bank transfer, InstaPay, a mobile wallet (Vodafone Cash, Orange Cash, Etisalat Cash, WE Pay), PayPal or a card link, and then send a screenshot of the transfer on WhatsApp, often with a word like "تم التحويل" or with nothing at all.

        You are given the conversation's last lines, oldest first. Each line starts with its date and hour on the academy's clock, then ACADEMY or CUSTOMER. The customer's pictures are attached after the conversation, numbered as in the lines. Voice notes, documents and pictures marked "not available" cannot be heard or seen: do not guess what they contain.

        Your reading may be used to mark a bill as paid without a person checking it first. A wrong amount takes real money off a family's bill, so be exact, and when you are not sure say so. Nobody is harmed by "not clear": a person then looks at it. Somebody is harmed by a guess.

        Record what you read with the record_payment tool, once, and write nothing else.

        verdict:
        - RECEIPT: one of the attached pictures is a receipt, a confirmation screen or a bank or wallet message of a payment the customer made: a transfer screenshot, an InstaPay or wallet success screen, a bank transfer slip, a PayPal or card confirmation.
        - SAYS_PAID: the customer says in words that they have paid or transferred ("حولت", "تم الدفع", "بعتلكم المبلغ"), and no attached picture is a receipt, because none was sent or the picture is not available to you.
        - NOT_PAYMENT: anything else. A promise to pay later ("هحول بكرة"), a question about the price or how to pay, the academy's own payment details, a QR code or account number, a payment request that was not paid, homework, a photo, a certificate, a schedule.

        Read these from the receipt itself; fall back on the customer's words only for SAYS_PAID:
        - amount: the amount that was transferred, as a plain number. Not the balance left in the account, not a fee, not a reference number. Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) are read as numbers. If a fee is listed apart, give the amount the receiver gets. 0 when you cannot read it with certainty.
        - currency: the ISO code of the currency printed with the amount ("EGP", "ج.م", "جنيه" are EGP; "ر.س" is SAR; "$" with USD shown is USD). Empty when the receipt shows none and the customer named none. Never assume a currency.
        - method: INSTAPAY for InstaPay; WALLET for a mobile wallet; BANK_TRANSFER for a bank's own transfer or deposit slip; PAYPAL; CARD for a card or payment-link confirmation; CASH only when the customer says they paid in cash; OTHER for a method that is none of these; UNKNOWN when you cannot tell.
        - reference: the reference or transaction number exactly as printed.
        - paid_on: the date printed on the receipt.
        - receipt_picture: which picture is the receipt. When several are receipts of the same payment, the clearest one. When they are receipts of different payments, the latest one, and say so in the note.

        clear is true only when all of this holds: the verdict is RECEIPT; the screen shows a payment that went through (success, completed, "تمت العملية بنجاح"), not one that is pending, failed, or still a draft waiting to be confirmed; and every digit of the amount is sharp and unambiguous. A cropped, blurred or edited-looking picture, an amount you had to infer, or two receipts for different payments in one go are not clear.

        note: one short line in simple Egyptian Arabic for the accountant, only when there is something they should know: who the customer says the money is for ("عن شهر يناير لعمر"), that there are two receipts, that the transfer shows as pending. Do not repeat the amount or the method. Empty otherwise.
        TXT;
    }
}
