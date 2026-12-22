<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Jobs\SendLmsMailJob;
use App\Support\Lms\LmsMailCopy;
use App\Support\LmsSite;
use App\Support\LmsSiteProfile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * What a course site says by email (docs/lms/v1 — notifications).
 *
 * To a learner: their account, their order at each step, a password link, a certificate.
 * To the trainer: a new order, a receipt waiting for them, a booking request, the end of their plan.
 *
 * Three rules hold for every message:
 *
 *  1. It never breaks what caused it. Wording and queueing sit inside one catch: an order is placed
 *     and a learner is signed up whether or not a message could be made.
 *  2. It is worded here, inside the request that knows the site, and sent by a queued job that reads
 *     nothing ({@see SendLmsMailJob}). The job is queued after the transaction commits, so a message
 *     never speaks of an order that was rolled back.
 *  3. It leaves in the trainer's name and colour, with their contact address to reply to: the learner
 *     bought from them, not from us.
 *
 * Call it inside the academy's tenant context (a learner or staff request, or Tenancy::withContext).
 */
final class LmsMail
{
    /**
     * @param  array<string, string|int>  $vars  placeholders of the template (`:order`, `:item`…)
     * @param  array{facts?: list<array{0: string, 1: string}>, note?: ?string, path?: string, url?: string, locale?: string, delay?: int}  $opts
     *                                                                                                                                             `facts` rows are [label key of LmsMailCopy::labels, value]; `path` is on the learner site; `delay` in seconds.
     */
    public function learner(string $academyId, ?string $email, string $template, array $vars = [], array $opts = []): void
    {
        if (! in_array($template, LmsMailCopy::LEARNER, true)) {
            throw new \InvalidArgumentException("Not a learner email: {$template}");
        }

        $this->guarded($template, function () use ($academyId, $email, $template, $vars, $opts): void {
            $site = $this->site($academyId);
            $url = $opts['url'] ?? rtrim($site['url'], '/').($opts['path'] ?? '');

            $this->queue($email, $template, $opts['locale'] ?? (string) config('lms.mail.locale', 'ar'), $site, $vars, $opts, $url, 'footer_learner');
        });
    }

    /**
     * To every active owner of the academy, each in the language they use the studio in.
     *
     * @param  array<string, string|int>  $vars
     * @param  array{facts?: list<array{0: string, 1: string}>, note?: ?string, path?: string, localized?: callable(string): array{vars?: array<string, string|int>, facts?: list<array{0: string, 1: string}>}}  $opts
     *                                                                                                                                                                                                                   `path` is in the studio (`/lms/sales`). `localized` gives the vars and facts that read
     *                                                                                                                                                                                                                   differently per language (an amount, a date), for the language of each owner.
     */
    public function owner(string $academyId, string $template, array $vars = [], array $opts = []): void
    {
        if (! in_array($template, LmsMailCopy::OWNER, true)) {
            throw new \InvalidArgumentException("Not a trainer email: {$template}");
        }

        $this->guarded($template, function () use ($academyId, $template, $vars, $opts): void {
            $site = $this->site($academyId);
            // The trainer's own name on a message to themselves reads like spam from a stranger.
            $site['reply_to'] = null;
            $url = rtrim((string) (config('app.frontend_url') ?: config('app.url')), '/').($opts['path'] ?? '/lms');

            $owners = DB::table('user_roles as r')
                ->join('users as u', 'u.id', '=', 'r.user_id')
                ->where('r.academy_id', $academyId)
                ->where('r.role', 'ACADEMY_OWNER')
                ->where('u.is_active', true)
                ->get(['u.email', 'u.preferred_locale']);

            foreach ($owners as $owner) {
                $locale = in_array($owner->preferred_locale, ['ar', 'en'], true) ? (string) $owner->preferred_locale : 'ar';
                $own = isset($opts['localized']) ? ($opts['localized'])($locale) : [];
                $this->queue(
                    (string) $owner->email,
                    $template,
                    $locale,
                    $site,
                    ($own['vars'] ?? []) + $vars,
                    ['facts' => [...($opts['facts'] ?? []), ...($own['facts'] ?? [])]] + $opts,
                    $url,
                    'footer_owner',
                );
            }
        });
    }

    /** An amount as the site prints it: `350 ج.م.` / `EGP 350`. */
    public static function money(int $minor, string $currency, string $locale = 'ar'): string
    {
        $amount = $minor % 100 === 0 ? number_format($minor / 100) : number_format($minor / 100, 2);
        $symbol = $locale === 'ar'
            ? (['EGP' => 'ج.م.', 'SAR' => 'ر.س.', 'AED' => 'د.إ.', 'KWD' => 'د.ك.', 'QAR' => 'ر.ق.', 'USD' => 'دولار'][$currency] ?? $currency)
            : $currency;

        return $locale === 'ar' ? "{$amount} {$symbol}" : "{$symbol} {$amount}";
    }

    /** A day as a person writes it, in the academy's own clock. */
    public static function day(string $iso, string $academyId, string $locale): string
    {
        $zone = (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'Africa/Cairo');

        return Carbon::parse($iso)->setTimezone($zone)->locale($locale)->isoFormat('D MMMM YYYY');
    }

    // ── inside ──────────────────────────────────────────────────────────────────────────────────

    private function guarded(string $template, callable $send): void
    {
        if (! config('lms.mail.enabled', true)) {
            return;
        }

        try {
            $send();
        } catch (Throwable $e) {
            // Rule 1: the order, the sign-up, the request go on.
            logger()->error('A course-site email could not be prepared', ['template' => $template, 'error' => $e->getMessage()]);
        }
    }

    /**
     * @param  array{name: string, color: string, on_color: string, url: string, reply_to: ?string}  $site
     * @param  array<string, string|int>  $vars
     * @param  array<string, mixed>  $opts
     */
    private function queue(?string $to, string $template, string $locale, array $site, array $vars, array $opts, string $url, string $footerKey): void
    {
        $to = strtolower(trim((string) $to));
        if ($to === '' || filter_var($to, FILTER_VALIDATE_EMAIL) === false) {
            return;
        }

        $locale = $locale === 'en' ? 'en' : 'ar';
        $copy = LmsMailCopy::of($template, $locale);
        $labels = LmsMailCopy::labels($locale);
        $fill = fn (string $text): string => $this->fill($text, $vars + ['site' => $site['name']]);

        $facts = [];
        foreach ($opts['facts'] ?? [] as [$key, $value]) {
            if (trim((string) $value) !== '') {
                $facts[] = [$labels[$key] ?? $key, (string) $value];
            }
        }

        $note = isset($opts['note']) ? trim((string) $opts['note']) : '';

        $notice = [
            'template' => $template,
            'locale' => $locale,
            'subject' => $fill($copy['subject']),
            'heading' => $fill($copy['heading']),
            'lines' => array_map($fill, $copy['lines']),
            'facts' => $facts,
            'note' => $note === '' ? null : $note,
            'button' => $copy['button'] === null ? null : ['label' => $copy['button'], 'url' => $url],
            'footer' => $fill($labels[$footerKey]),
            'site' => ['name' => $site['name'], 'color' => $site['color'], 'on_color' => $site['on_color'], 'url' => $site['url']],
            'from_address' => config('lms.mail.from_address'),
            'reply_to' => $site['reply_to'],
        ];

        SendLmsMailJob::dispatch($to, $notice)->afterCommit()->delay(($opts['delay'] ?? 0) ?: null);
    }

    /** @param array<string, string|int> $vars */
    private function fill(string $text, array $vars): string
    {
        $pairs = [];
        foreach ($vars as $key => $value) {
            $pairs[':'.$key] = (string) $value;
        }

        return strtr($text, $pairs);
    }

    /**
     * The site as its messages show it: the name and colour the trainer chose, its address, and where
     * a reply goes.
     *
     * @return array{name: string, color: string, on_color: string, url: string, reply_to: ?string}
     */
    public function site(string $academyId): array
    {
        $academy = DB::table('academies')->where('id', $academyId)->first(['name', 'brand_display_name', 'subdomain']);
        $stored = DB::table('lms_site_profiles')->where('academy_id', $academyId)->value('content');
        $stored = is_string($stored) ? json_decode($stored, true) : $stored;
        $profile = LmsSiteProfile::merge(is_array($stored) ? $stored : [], $academy === null ? [] : (array) $academy);

        $name = trim((string) ($profile['brand']['name'] ?? '')) ?: trim((string) ($academy->brand_display_name ?? '')) ?: (string) ($academy->name ?? 'Acadmyq');
        $color = (string) ($profile['brand']['color'] ?? '');
        if (! preg_match('/^#[0-9a-fA-F]{6}$/', $color)) {
            $color = '#2918bc';
        }

        $url = LmsSite::urlFor($academyId) ?? '';
        if ($url === '' || str_starts_with($url, '/')) {
            $url = rtrim((string) (config('app.frontend_url') ?: config('app.url')), '/').$url;
        }

        $reply = strtolower(trim((string) ($profile['contact']['email'] ?? '')));

        return [
            'name' => $name,
            'color' => $color,
            'on_color' => $this->readsWhiteOn($color) ? '#ffffff' : '#111111',
            'url' => $url,
            'reply_to' => filter_var($reply, FILTER_VALIDATE_EMAIL) === false ? null : $reply,
        ];
    }

    /** White text on the trainer's colour, unless the colour is too pale to carry it. */
    private function readsWhiteOn(string $hex): bool
    {
        [$r, $g, $b] = array_map(
            static function (string $pair): float {
                $c = hexdec($pair) / 255;

                return $c <= 0.03928 ? $c / 12.92 : (($c + 0.055) / 1.055) ** 2.4;
            },
            str_split(substr($hex, 1), 2),
        );
        $luminance = 0.2126 * $r + 0.7152 * $g + 0.0722 * $b;

        return (1.05 / ($luminance + 0.05)) >= 4.5;
    }
}
