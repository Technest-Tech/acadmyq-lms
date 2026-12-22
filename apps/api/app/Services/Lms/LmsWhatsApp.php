<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Jobs\SendLmsWhatsAppJob;
use App\Support\Entitlement;
use App\Support\Lms\BuyerPhone;
use App\Support\Lms\LmsMailCopy;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Throwable;

/**
 * The steps of an order on WhatsApp, from the trainer's own number to the buyer, and what a trainer
 * opened for a student by hand ({@see LearnerIntake}).
 *
 * The same words as the email ({@see LmsMailCopy}), which always goes too: this is a second way to
 * the same news, never the only one. It leaves only when all of these hold:
 *
 *  - the client has WhatsApp in its plan (`whatsapp.automation`);
 *  - the trainer switched these messages on (`course_messages_enabled`, off by default);
 *  - the buyer left a number that can be told for sure ({@see BuyerPhone}).
 *
 * Whether the number is connected is asked when the message is sent, by {@see SendLmsWhatsAppJob}.
 * Like the email, no trouble here ever fails the order that caused it.
 */
final class LmsWhatsApp
{
    /**
     * What is worth a message on somebody's phone: where to pay, and the answer. "We received your
     * receipt" is not here: they uploaded it a second ago and the page said so.
     */
    public const TEMPLATES = ['order_placed', 'order_approved', 'product_approved', 'order_rejected', 'order_refunded'];

    public function __construct(private readonly LmsMail $mail) {}

    /**
     * @param  object  $order  a course_orders row
     * @param  array<string, string>  $vars  placeholders of the template
     * @param  array{facts?: list<array{0: string, 1: string}>, note?: ?string, path?: string}  $opts  as {@see LmsMail::learner()}
     */
    public function order(string $academyId, object $order, string $template, array $vars, array $opts): void
    {
        if (in_array($template, self::TEMPLATES, true)) {
            $this->send($academyId, (string) $order->learner_id, $order->buyer_phone ?? null, fn (): string => (string) $order->currency,
                $template, $vars, $opts, 'course_order', (string) $order->id);
        }
    }

    /**
     * To a student about their account or a course opened for them. The number is the one on the account.
     *
     * @param  array<string, string>  $vars
     * @param  array{facts?: list<array{0: string, 1: string}>, note?: ?string, path?: string, delay?: int}  $opts  `delay` in seconds
     */
    public function learner(string $academyId, string $learnerId, ?string $phone, string $template, array $vars, array $opts): void
    {
        if ($phone !== null && $phone !== '') {
            $this->send($academyId, $learnerId, $phone,
                fn (): string => (string) DB::table('academies')->where('id', $academyId)->value('default_currency'),
                $template, $vars, $opts, 'learner', $learnerId);
        }
    }

    /**
     * @param  callable(): string  $currency  the currency the site sells in, which tells the number's country
     * @param  array<string, string>  $vars
     * @param  array<string, mixed>  $opts
     */
    private function send(string $academyId, string $learnerId, ?string $typed, callable $currency, string $template, array $vars, array $opts, string $refType, string $refId): void
    {
        try {
            if (! self::enabled($academyId)) {
                return;
            }
            $phone = BuyerPhone::e164($typed, $currency());
            if ($phone === null || ! Entitlement::hasCapability($academyId, 'whatsapp.automation')) {
                return;
            }

            SendLmsWhatsAppJob::dispatch($academyId, $phone, $this->text($academyId, $template, $vars, $opts), [
                'automation_type' => 'LMS',
                'recipient_kind' => 'LEARNER',
                'recipient_id' => $learnerId,
                'template_key' => "lms.{$template}",
                'ref_type' => $refType,
                'ref_id' => $refId,
                // One per event, made here: a retried job sends once, and a second rejection of the
                // same order is news of its own.
                'dedupe_key' => "lms:{$template}:{$refId}:".Str::random(12),
            ])->afterCommit()->delay(($opts['delay'] ?? 0) ?: null);
        } catch (Throwable $e) {
            logger()->error('A course-site WhatsApp message could not be prepared', ['template' => $template, 'error' => $e->getMessage()]);
        }
    }

    public static function enabled(string $academyId): bool
    {
        return (bool) DB::table('academy_automation_settings')->where('academy_id', $academyId)->value('course_messages_enabled');
    }

    /**
     * The email's heading, lines, facts and link, as one WhatsApp message.
     *
     * @param  array<string, string>  $vars
     * @param  array{facts?: list<array{0: string, 1: string}>, note?: ?string, path?: string}  $opts
     */
    public function text(string $academyId, string $template, array $vars, array $opts): string
    {
        $locale = config('lms.mail.locale', 'ar') === 'en' ? 'en' : 'ar';
        $site = $this->mail->site($academyId);
        $copy = LmsMailCopy::of($template, $locale);
        $labels = LmsMailCopy::labels($locale);
        $fill = static fn (string $text): string => strtr($text, array_combine(
            array_map(static fn (string $k): string => ":{$k}", array_keys($vars + ['site' => ''])),
            array_values($vars + ['site' => $site['name']]),
        ));

        $facts = [];
        foreach ($opts['facts'] ?? [] as [$key, $value]) {
            if (trim((string) $value) !== '') {
                $facts[] = ($labels[$key] ?? $key).': '.trim((string) $value);
            }
        }

        return implode("\n\n", array_filter([
            "*{$site['name']}*\n".$fill($copy['heading']),
            implode("\n\n", array_map($fill, $copy['lines'])),
            trim((string) ($opts['note'] ?? '')),
            implode("\n", $facts),
            $copy['button'] === null ? '' : $copy['button'].":\n".rtrim($site['url'], '/').($opts['path'] ?? ''),
        ], static fn (string $part): bool => $part !== ''));
    }
}
