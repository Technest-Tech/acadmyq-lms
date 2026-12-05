<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Support\LessonCount;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;

/**
 * Writes the WhatsApp text for a batch of same-type alerts going to one group.
 *
 * One message per alert type, listing every subject, rather than one message per lesson: when
 * twelve lessons start at four o'clock a staff group wants one line-per-lesson list, and the linked
 * number wants one send instead of twelve (the gateway paces sends to stay clear of spam flags).
 *
 * Payloads are the snapshots {@see GroupAlerts} took at detection, so a message reads the same
 * whether it goes out now or on a retry ten minutes later.
 */
final class GroupAlertMessage
{
    /** Subjects per WhatsApp message; a longer batch is split across several. */
    public const MAX_ITEMS = 15;

    /**
     * @param  list<array<string,mixed>>  $payloads
     * @param  array{not_marked_after_minutes:int, report_overdue_hours:int, payment_reminder_days:int}  $settings
     */
    public function compose(
        string $eventType,
        array $payloads,
        string $language,
        string $timezone,
        array $settings,
        ?CarbonInterface $now = null,
    ): string {
        $ar = $language !== 'en';
        $now = CarbonImmutable::instance($now ?? CarbonImmutable::now())->setTimezone($timezone);
        $many = count($payloads) > 1;

        $lines = match ($eventType) {
            GroupAlertCatalog::SESSION_STARTED => [
                $ar ? ($many ? '🟢 *حصص تبدأ الآن*' : '🟢 *حصة تبدأ الآن*') : ($many ? '🟢 *Lessons starting now*' : '🟢 *Lesson starting now*'),
                ...$this->sessionLines($payloads, $ar, $timezone, $now),
                // The button that closes the loop: a followed lesson gets no "not marked" reminder.
                $ar ? 'اضغط «متابعة» على الحصة في النظام عندما تتابعها.' : 'Press "Following" on the lesson in the system once you are on it.',
            ],
            GroupAlertCatalog::SESSION_NOT_MARKED => [
                $ar ? '⚠️ *لم يُسجَّل الحضور بعد*' : '⚠️ *Attendance not recorded yet*',
                $ar
                    ? 'مرّ '.$this->arMinutes($settings['not_marked_after_minutes']).' على بداية الحصة ولم يُسجِّل أحد حضورًا أو غيابًا أو إلغاءً.'
                    : $settings['not_marked_after_minutes'].' min after the start, nobody has marked it attended, absent or cancelled.',
                ...$this->sessionLines($payloads, $ar, $timezone, $now),
            ],
            GroupAlertCatalog::GROUP_LESSON_NOT_MARKED => [
                $ar ? ($many ? '⚠️ *كشوف حضور مجموعات لم تُسجَّل*' : '⚠️ *كشف حضور المجموعة لم يُسجَّل*') : ($many ? '⚠️ *Group attendance sheets not saved*' : '⚠️ *Group attendance sheet not saved*'),
                $ar
                    ? 'مرّ '.$this->arMinutes($settings['not_marked_after_minutes']).' على انتهاء الحصة ولم يُسجِّل أحد من حضر.'
                    : $settings['not_marked_after_minutes'].' min after the lesson ended, nobody has saved who came.',
                ...$this->groupLessonLines($payloads, $ar, $timezone, $now),
            ],
            GroupAlertCatalog::REPORT_OVERDUE => [
                $ar ? '📝 *تقرير الحصة لم يُكتب*' : '📝 *Lesson report not written*',
                $ar
                    ? 'مرّ '.$this->arHours($settings['report_overdue_hours']).' على انتهاء الحصة دون تقرير.'
                    : $settings['report_overdue_hours'].' h after the lesson ended, there is still no report.',
                ...$this->sessionLines($payloads, $ar, $timezone, $now),
            ],
            GroupAlertCatalog::TRIAL_STARTED => [
                $ar ? ($many ? '🎯 *حصص تجريبية تبدأ الآن*' : '🎯 *حصة تجريبية تبدأ الآن*') : ($many ? '🎯 *Trial lessons starting now*' : '🎯 *Trial lesson starting now*'),
                ...$this->trialBlocks($payloads, $ar, $timezone, $now),
                '',
                $ar ? 'بعد انتهائها سجّلوا القرار (حضر / لم يحضر) من صفحة الحصص التجريبية.' : 'Once it ends, record the decision (attended / no-show) on the Trials page.',
                ...$this->trialLink($payloads),
            ],
            GroupAlertCatalog::TRIAL_NOT_MARKED => [
                $ar ? ($many ? '🚨 *حصص تجريبية بدون قرار*' : '🚨 *حصة تجريبية بدون قرار*') : ($many ? '🚨 *Trials with no decision*' : '🚨 *Trial with no decision*'),
                $ar
                    ? 'انتهت منذ '.$this->arMinutes($settings['not_marked_after_minutes']).' ولم يُسجِّل أحد هل حضر الطالب أم لم يحضر.'
                    : 'Ended '.$settings['not_marked_after_minutes'].' min ago and nobody has recorded attended or no-show.',
                ...$this->trialBlocks($payloads, $ar, $timezone, $now),
                ...($this->trialLink($payloads) !== []
                    ? ['', $ar ? 'سجّلوا القرار من هنا:' : 'Record the decision here:', ...$this->trialLink($payloads)]
                    : []),
            ],
            GroupAlertCatalog::PACKAGE_LOW => [
                $ar ? '⏳ *باقة أوشكت على الانتهاء*' : '⏳ *Package running low*',
                ...array_map(fn (array $p): string => $this->packageLowLine($p, $ar), $payloads),
            ],
            GroupAlertCatalog::PACKAGE_ENDED => [
                $ar ? '🔚 *انتهت باقة*' : '🔚 *Package ended*',
                ...array_map(fn (array $p): string => $this->packageEndedLine($p, $ar), $payloads),
            ],
            GroupAlertCatalog::SUBSCRIPTION_FINISHED => [
                $ar ? ($many ? '🔚 *اشتراكات انتهت*' : '🔚 *انتهى اشتراك*') : ($many ? '🔚 *Subscriptions finished*' : '🔚 *Subscription finished*'),
                ...array_map(fn (array $p): string => $this->subscriptionFinishedLine($p, $ar), $payloads),
                $ar ? 'الحصص التالية تُسجَّل خارج الاشتراك حتى يُباع اشتراك جديد.' : 'Further lessons are recorded outside any subscription until a new one is sold.',
            ],
            GroupAlertCatalog::SUBSCRIPTION_UNPAID => [
                $ar ? '💳 *اشتراك جديد واشتراك سابق لم يُسدَّد*' : '💳 *New subscription while an earlier one is unpaid*',
                ...array_map(fn (array $p): string => $this->subscriptionUnpaidLine($p, $ar), $payloads),
            ],
            GroupAlertCatalog::PAYMENT_RECEIVED => [
                $ar ? ($many ? '💰 *تم تسجيل دفعات*' : '💰 *تم تسجيل دفعة*') : ($many ? '💰 *Payments received*' : '💰 *Payment received*'),
                ...array_map(fn (array $p): string => $this->paymentLine($p, $ar), $payloads),
            ],
            GroupAlertCatalog::PAYMENT_OVERDUE => [
                $ar ? ($many ? '🔔 *فواتير لم تُدفع بعد*' : '🔔 *فاتورة لم تُدفع بعد*') : ($many ? '🔔 *Invoices still unpaid*' : '🔔 *Invoice still unpaid*'),
                ...array_merge(...array_map(fn (array $p): array => $this->overdueBlock($p, $ar), $payloads)),
                '',
                $ar
                    ? 'يتكرر هذا التذكير كل '.$this->arDays($settings['payment_reminder_days']).' حتى يُسجَّل الدفع.'
                    : 'This reminder repeats every '.($settings['payment_reminder_days'] === 1 ? 'day' : $settings['payment_reminder_days'].' days').' until payment is recorded.',
            ],
            GroupAlertCatalog::LESSON_REMINDER => $this->ownReminder($settings['reminder_text'] ?? null, $payloads, $ar, $timezone, $now) ?? [
                $this->reminderHeadline($payloads, $ar, $now, true),
                ...$this->reminderLines($payloads, $ar, $timezone, $now, true),
            ],
            GroupAlertCatalog::LESSON_STARTING => $this->ownReminder($settings['starting_text'] ?? null, $payloads, $ar, $timezone, $now) ?? [
                $this->reminderHeadline($payloads, $ar, $now, false),
                ...$this->reminderLines($payloads, $ar, $timezone, $now, false),
            ],
            GroupAlertCatalog::TEST => $this->testLines($payloads[0] ?? [], $ar),
            default => [],
        };

        return implode("\n", $lines);
    }

    /**
     * @param  list<array<string,mixed>>  $payloads
     * @return list<string>
     */
    private function sessionLines(array $payloads, bool $ar, string $timezone, CarbonImmutable $now): array
    {
        return array_map(function (array $p) use ($ar, $timezone, $now): string {
            $time = $this->when((string) ($p['starts_at'] ?? ''), $timezone, $now, $ar);
            $teacher = trim((string) ($p['teacher'] ?? '')) ?: '—';
            $student = trim((string) ($p['student'] ?? '')) ?: '—';

            return $ar
                ? "• {$time} — المعلم {$teacher} مع {$student}"
                : "• {$time} — {$teacher} with {$student}";
        }, $payloads);
    }

    /**
     * One line per group lesson: when, which group, whose, and how many were expected.
     *
     * @param  list<array<string,mixed>>  $payloads
     * @return list<string>
     */
    private function groupLessonLines(array $payloads, bool $ar, string $timezone, CarbonImmutable $now): array
    {
        return array_map(function (array $p) use ($ar, $timezone, $now): string {
            $time = $this->when((string) ($p['starts_at'] ?? ''), $timezone, $now, $ar);
            $group = trim((string) ($p['group'] ?? '')) ?: '—';
            $teacher = trim((string) ($p['teacher'] ?? '')) ?: '—';
            $expected = (int) ($p['expected'] ?? 0);

            return $ar
                ? "• {$time} — {$group} — المعلم {$teacher} — {$expected} طالب"
                : "• {$time} — {$group} — {$teacher} — {$expected} students";
        }, $payloads);
    }

    /**
     * The first line of a reminder, which is also what the phone's notification shows. For the usual
     * case, one lesson, it carries the one thing the family needs: how long is left. A message that
     * lists several lessons says so instead, and each lesson states its own time left.
     *
     * @param  list<array<string,mixed>>  $payloads
     */
    private function reminderHeadline(array $payloads, bool $ar, CarbonImmutable $now, bool $countdown): string
    {
        $many = count($payloads) > 1;
        $trial = $payloads !== [] && array_filter($payloads, fn (array $p): bool => ($p['kind'] ?? 'LESSON') !== 'TRIAL') === [];

        if (! $countdown) {
            return $ar
                ? '🔔 *'.($many ? ($trial ? 'حان موعد الحصص التجريبية الآن' : 'حان موعد الحصص الآن') : ($trial ? 'حان موعد الحصة التجريبية الآن' : 'حان موعد الحصة الآن')).'*'
                : '🔔 *'.($many ? ($trial ? 'Trial lessons starting now' : 'Lessons starting now') : ($trial ? 'Trial lesson starting now' : 'Lesson starting now')).'*';
        }

        $left = $many ? null : $this->timeLeft((string) ($payloads[0]['starts_at'] ?? ''), $now, $ar);
        if ($left === null) {
            return $ar
                ? '⏰ *'.($many ? ($trial ? 'تذكير بمواعيد الحصص التجريبية' : 'تذكير بمواعيد الحصص') : ($trial ? 'تذكير بموعد الحصة التجريبية' : 'تذكير بموعد الحصة')).'*'
                : '⏰ *'.($many ? ($trial ? 'Trial lesson reminders' : 'Lesson reminders') : ($trial ? 'Trial lesson reminder' : 'Lesson reminder')).'*';
        }

        return $ar
            ? '⏰ *تذكير: '.($trial ? 'الحصة التجريبية' : 'الحصة')." {$left}*"
            : '⏰ *'.($trial ? 'Trial lesson reminder' : 'Lesson reminder').": starts {$left}*";
    }

    /** The words an academy may put in its own reminder text, Arabic or English, in braces. */
    public const REMINDER_PLACEHOLDERS = [
        'student' => ['{الطالب}', '{student}'],
        'teacher' => ['{المعلم}', '{teacher}'],
        'time' => ['{الموعد}', '{time}'],
        'left' => ['{المتبقي}', '{left}'],
        'class' => ['{المجموعة}', '{class}'],
        'link' => ['{الرابط}', '{link}'],
    ];

    /**
     * The academy's own wording for a lesson reminder (أنا مسلم, support #8), once per lesson in the
     * message. Null when the academy wrote none, so the built-in message stands.
     *
     * @param  list<array<string,mixed>>  $payloads
     * @return list<string>|null
     */
    private function ownReminder(mixed $template, array $payloads, bool $ar, string $timezone, CarbonImmutable $now): ?array
    {
        if (! is_string($template) || trim($template) === '' || $payloads === []) {
            return null;
        }

        $blocks = [];
        foreach ($payloads as $p) {
            $startsAt = (string) ($p['starts_at'] ?? '');
            $values = [
                'student' => ($p['kind'] ?? 'LESSON') === 'CLASS' ? $this->name($p['class'] ?? null) : $this->name($p['student'] ?? null),
                'teacher' => $this->name($p['teacher'] ?? null),
                'time' => $this->when($startsAt, $timezone, $now, $ar),
                'left' => $this->timeLeft($startsAt, $now, $ar) ?? ($ar ? 'الآن' : 'now'),
                'class' => $this->name($p['class'] ?? null),
                'link' => trim((string) ($p['room'] ?? '')),
            ];
            $text = trim($template);
            foreach (self::REMINDER_PLACEHOLDERS as $key => $tokens) {
                $text = str_replace($tokens, $values[$key], $text);
            }
            $blocks[] = $text;
        }

        return [implode("\n\n", $blocks)];
    }

    /**
     * One short block per lesson for a family or a teacher: when, who, with whom, each on its own
     * line under a label, so nobody has to untangle a sentence. Unlike the staff lines it carries no
     * phone number.
     *
     * @param  list<array<string,mixed>>  $payloads
     * @return list<string>
     */
    private function reminderLines(array $payloads, bool $ar, string $timezone, CarbonImmutable $now, bool $countdown): array
    {
        $many = count($payloads) > 1;
        $mixed = count(array_unique(array_map(fn (array $p): string => (string) ($p['kind'] ?? 'LESSON'), $payloads))) > 1;

        $lines = [];
        foreach ($payloads as $p) {
            $startsAt = (string) ($p['starts_at'] ?? '');
            $kind = (string) ($p['kind'] ?? 'LESSON');

            // In a list, the time left sits beside each lesson's time; alone, the headline has it.
            $left = $countdown && $many ? $this->timeLeft($startsAt, $now, $ar) : null;
            $time = '*'.$this->when($startsAt, $timezone, $now, $ar).'*'.($left !== null ? " ({$left})" : '');

            $lines[] = '';
            if ($mixed && $kind === 'TRIAL') {
                $lines[] = $ar ? '🎯 حصة تجريبية' : '🎯 Trial lesson';
            }
            $lines[] = ($ar ? '🕒 الموعد: ' : '🕒 Time: ').$time;
            $lines[] = $kind === 'CLASS'
                ? ($ar ? '👥 المجموعة: *' : '👥 Group: *').$this->name($p['class'] ?? null).'*'
                : ($ar ? '👤 الطالب: *' : '👤 Student: *').$this->name($p['student'] ?? null).'*';
            $lines[] = ($ar ? '🧑‍🏫 المعلم: *' : '🧑‍🏫 Teacher: *').$this->name($p['teacher'] ?? null).'*';
        }

        return $lines;
    }

    /** "بعد 30 دقيقة" / "in 30 min" until the lesson starts; null once it has. */
    private function timeLeft(string $iso, CarbonImmutable $now, bool $ar): ?string
    {
        if ($iso === '') {
            return null;
        }

        $left = (int) ceil($now->diffInSeconds(CarbonImmutable::parse($iso), false) / 60);
        if ($left <= 0) {
            return null;
        }

        $hours = intdiv($left, 60);
        $minutes = $left % 60;

        if (! $ar) {
            return match (true) {
                $hours === 0 => "in {$minutes} min",
                $minutes === 0 => $hours === 1 ? 'in 1 hour' : "in {$hours} hours",
                default => "in {$hours} h {$minutes} min",
            };
        }

        // After «بعد» the dual is دقيقتين / ساعتين, not the nominative the other counters use.
        $arMinutes = $minutes === 2 ? 'دقيقتين' : $this->arMinutes($minutes);
        $arHours = match (true) {
            $hours === 1 => 'ساعة',
            $hours === 2 => 'ساعتين',
            default => $this->arHours($hours),
        };

        return match (true) {
            $hours === 0 => "بعد {$arMinutes}",
            $minutes === 0 => "بعد {$arHours}",
            $minutes === 30 => "بعد {$arHours} ونصف",
            default => "بعد {$arHours} و{$arMinutes}",
        };
    }

    /**
     * One block per trial for the staff group: when, who, with whom, and the prospect's number — a
     * trial is the one lesson whose student the supervisor may need to call on the spot ("are you
     * joining?").
     *
     * @param  list<array<string,mixed>>  $payloads
     * @return list<string>
     */
    private function trialBlocks(array $payloads, bool $ar, string $timezone, CarbonImmutable $now): array
    {
        $lines = [];
        foreach ($payloads as $p) {
            $lines[] = '';
            $lines[] = ($ar ? '🕒 الموعد: *' : '🕒 Time: *').$this->when((string) ($p['starts_at'] ?? ''), $timezone, $now, $ar).'*';
            $lines[] = ($ar ? '👤 الطالب: *' : '👤 Student: *').$this->name($p['student'] ?? null).'*';
            $lines[] = ($ar ? '🧑‍🏫 المعلم: *' : '🧑‍🏫 Teacher: *').$this->name($p['teacher'] ?? null).'*';

            $phone = trim((string) ($p['phone'] ?? ''));
            if ($phone !== '') {
                $lines[] = ($ar ? '📞 الهاتف: ' : '📞 Phone: ').$phone;
            }
        }

        return $lines;
    }

    /**
     * @param  list<array<string,mixed>>  $payloads
     * @return list<string>
     */
    private function trialLink(array $payloads): array
    {
        $link = trim((string) ($payloads[0]['link'] ?? ''));

        return $link !== '' ? [$link] : [];
    }

    /** @param array<string,mixed> $p */
    private function packageLowLine(array $p, bool $ar): string
    {
        $length = (int) ($p['lesson_minutes'] ?? 0);
        $left = $length > 0
            ? ($ar ? LessonCount::ar(LessonCount::whole((int) ($p['minutes_left'] ?? 0), $length)) : LessonCount::en(LessonCount::whole((int) ($p['minutes_left'] ?? 0), $length)))
            : $this->duration((int) ($p['minutes_left'] ?? 0), $ar);
        $line = $ar
            ? '• '.$this->name($p['student'] ?? null).' — «'.$this->name($p['label'] ?? null)."»: متبقٍ {$left}"
            : '• '.$this->name($p['student'] ?? null).' — "'.$this->name($p['label'] ?? null)."\": {$left} left";

        return $line.$this->guardianSuffix($p, $ar);
    }

    /** @param array<string,mixed> $p */
    private function subscriptionFinishedLine(array $p, bool $ar): string
    {
        $subject = trim((string) ($p['course'] ?? '')) !== '' ? ' ('.trim((string) $p['course']).')' : '';
        $sold = (int) ($p['lessons_sold'] ?? 0);
        $count = $sold > 0 ? ($ar ? LessonCount::ar($sold) : LessonCount::en($sold)) : null;
        $line = $ar
            ? '• '.$this->name($p['student'] ?? null).' — «'.$this->name($p['label'] ?? null).'»'.$subject.($count !== null ? ": استُهلكت {$count}" : '')
            : '• '.$this->name($p['student'] ?? null).' — "'.$this->name($p['label'] ?? null).'"'.$subject.($count !== null ? ": {$count} used up" : '');

        $line .= $this->guardianSuffix($p, $ar);
        if (! empty($p['invoice_url'])) {
            $line .= "\n  ".($ar ? 'الفاتورة (لم تُسدَّد): ' : 'Invoice (unpaid): ').$p['invoice_url'];
        }

        return $line;
    }

    /** @param array<string,mixed> $p */
    private function subscriptionUnpaidLine(array $p, bool $ar): string
    {
        $owed = isset($p['outstanding_minor']) && $p['outstanding_minor'] !== null
            ? number_format(((int) $p['outstanding_minor']) / 100, (int) $p['outstanding_minor'] % 100 === 0 ? 0 : 2).' '.trim((string) ($p['currency'] ?? ''))
            : null;
        $line = $ar
            ? '• '.$this->name($p['student'] ?? null).' — «'.$this->name($p['label'] ?? null).'»'.($owed !== null ? ": متبقٍ على اشتراك سابق {$owed}" : '')
            : '• '.$this->name($p['student'] ?? null).' — "'.$this->name($p['label'] ?? null).'"'.($owed !== null ? ": {$owed} still owed on an earlier subscription" : '');

        return $line.$this->guardianSuffix($p, $ar);
    }

    /** @param array<string,mixed> $p */
    private function packageEndedLine(array $p, bool $ar): string
    {
        $reason = (string) ($p['reason'] ?? '');
        $why = $reason === 'EXHAUSTED'
            ? ($ar ? 'استُهلكت بالكامل' : 'used up')
            : ($ar ? 'أُغلقت يدويًا' : 'closed by hand');

        $line = $ar
            ? '• '.$this->name($p['student'] ?? null).' — «'.$this->name($p['label'] ?? null)."» ({$why})"
            : '• '.$this->name($p['student'] ?? null).' — "'.$this->name($p['label'] ?? null)."\" ({$why})";

        $over = (int) ($p['minutes_overdrawn'] ?? 0);
        if ($over > 0) {
            $line .= $ar
                ? ' — تجاوز '.$this->duration($over, true)
                : ' — '.$this->duration($over, false).' over';
        }

        $line .= $this->guardianSuffix($p, $ar);

        if (! empty($p['invoice_url'])) {
            $line .= "\n  ".($ar ? 'الفاتورة: ' : 'Invoice: ').$p['invoice_url'];
        }

        return $line;
    }

    /** @param array<string,mixed> $p */
    private function paymentLine(array $p, bool $ar): string
    {
        $currency = (string) ($p['currency'] ?? '');
        $amount = $this->money((int) ($p['amount_minor'] ?? 0), $currency);
        $payer = $this->name($p['payer'] ?? null);
        $method = $this->method((string) ($p['method'] ?? ''), $ar);
        $period = (string) ($p['period'] ?? '');

        $line = "• {$amount} — {$payer}";
        if ($period !== '') {
            $line .= $ar ? " — فاتورة {$period}" : " — invoice {$period}";
        }
        if ($method !== '') {
            $line .= " — {$method}";
        }

        $paid = (int) ($p['paid_total_minor'] ?? 0);
        $total = (int) ($p['invoice_total_minor'] ?? 0);
        if (($p['status'] ?? '') === 'PAID' || ($total > 0 && $paid >= $total)) {
            $line .= $ar ? ' (مدفوعة بالكامل)' : ' (paid in full)';
        } elseif ($total > 0) {
            $line .= $ar
                ? ' (مدفوع '.$this->money($paid, $currency).' من '.$this->money($total, $currency).')'
                : ' ('.$this->money($paid, $currency).' of '.$this->money($total, $currency).' paid)';
        }

        return $line;
    }

    /**
     * One block per unpaid invoice: who owes, how much is left, which invoice and how late, then the
     * number to call and the link to send.
     *
     * @param  array<string,mixed>  $p
     * @return list<string>
     */
    private function overdueBlock(array $p, bool $ar): array
    {
        $currency = (string) ($p['currency'] ?? '');
        $period = (string) ($p['period'] ?? '');
        $days = (int) ($p['days_late'] ?? 0);

        $due = ($ar ? '💰 المتبقي: *' : '💰 Due: *').$this->money((int) ($p['remaining_minor'] ?? 0), $currency).'*';
        if ((int) ($p['paid_minor'] ?? 0) > 0) {
            $due .= ($ar ? ' من ' : ' of ').$this->money((int) ($p['total_minor'] ?? 0), $currency);
        }

        $lines = [
            '',
            ($ar ? '👤 الاسم: *' : '👤 Name: *').$this->name($p['payer'] ?? null).'*',
            $due,
        ];

        $facts = [];
        if ($period !== '') {
            $facts[] = $ar ? "فاتورة {$period}" : "Invoice {$period}";
        }
        if ($days > 0) {
            $facts[] = $ar ? 'متأخرة '.$this->arDays($days) : ($days === 1 ? '1 day late' : "{$days} days late");
        }
        if ($facts !== []) {
            $lines[] = '📅 '.implode(' · ', $facts);
        }

        $phone = trim((string) ($p['payer_phone'] ?? ''));
        if ($phone !== '') {
            $lines[] = ($ar ? '📞 الهاتف: ' : '📞 Phone: ').$phone;
        }
        if (! empty($p['invoice_url'])) {
            $lines[] = ($ar ? '🔗 رابط الفاتورة: ' : '🔗 Invoice link: ').$p['invoice_url'];
        }

        return $lines;
    }

    /**
     * @param  array<string,mixed>  $p
     * @return list<string>
     */
    private function testLines(array $p, bool $ar): array
    {
        $label = trim((string) ($p['label'] ?? ''));

        if (! empty($p['lesson_reminders'])) {
            return $ar
                ? ['✅ *رسالة تجريبية*', 'هذه المجموعة مربوطة بتذكيرات الحصص، وستصل التذكيرات هنا.']
                : ['✅ *Test message*', 'This group is linked to lesson reminders — they will arrive here.'];
        }

        return $ar
            ? ['✅ *رسالة تجريبية*', $label !== '' ? "هذه المجموعة مربوطة بتنبيهات «{$label}»، وستصل التنبيهات هنا." : 'هذه المجموعة مربوطة بالتنبيهات، وستصل هنا.']
            : ['✅ *Test message*', $label !== '' ? "This group is linked to the \"{$label}\" alerts — they will arrive here." : 'This group is linked to alerts — they will arrive here.'];
    }

    /** @param array<string,mixed> $p */
    private function guardianSuffix(array $p, bool $ar): string
    {
        $guardian = trim((string) ($p['guardian'] ?? ''));
        $phone = trim((string) ($p['guardian_phone'] ?? ''));
        if ($guardian === '' && $phone === '') {
            return '';
        }

        $who = trim($guardian.($phone !== '' ? ' '.$phone : ''));

        return $ar ? " — ولي الأمر: {$who}" : " — guardian: {$who}";
    }

    /** "4:05 م" today; "13/9 4:05 م" on any other day, in the academy's own clock. */
    private function when(string $iso, string $timezone, CarbonImmutable $now, bool $ar): string
    {
        if ($iso === '') {
            return '—';
        }

        $at = CarbonImmutable::parse($iso)->setTimezone($timezone);
        $time = $at->format('g:i').' '.($at->hour < 12 ? ($ar ? 'ص' : 'AM') : ($ar ? 'م' : 'PM'));

        return $at->isSameDay($now) ? $time : $at->format('j/n').' '.$time;
    }

    /** Minutes → "1h 30m" / "1 س 30 د". */
    private function duration(int $minutes, bool $ar): string
    {
        $h = intdiv(max(0, $minutes), 60);
        $m = max(0, $minutes) % 60;
        [$hu, $mu] = $ar ? ['س', 'د'] : ['h', 'm'];

        if ($h === 0) {
            return $ar ? "{$m} {$mu}" : "{$m}{$mu}";
        }
        if ($m === 0) {
            return $ar ? "{$h} {$hu}" : "{$h}{$hu}";
        }

        return $ar ? "{$h} {$hu} {$m} {$mu}" : "{$h}{$hu} {$m}{$mu}";
    }

    private function money(int $minor, string $currency): string
    {
        $amount = number_format($minor / 100, 2);
        if (str_ends_with($amount, '.00')) {
            $amount = substr($amount, 0, -3);
        }

        return trim($amount.' '.$currency);
    }

    private function method(string $method, bool $ar): string
    {
        return match ($method) {
            'CASH' => $ar ? 'نقدًا' : 'cash',
            'BANK_TRANSFER' => $ar ? 'تحويل بنكي' : 'bank transfer',
            'GATEWAY' => $ar ? 'دفع إلكتروني' : 'online',
            'OTHER' => $ar ? 'طريقة أخرى' : 'other',
            default => '',
        };
    }

    private function name(mixed $value): string
    {
        $name = trim((string) $value);

        return $name !== '' ? $name : '—';
    }

    /** Arabic counts agree with their noun: دقيقة، دقيقتان، ٣–١٠ دقائق، ١١+ دقيقة. */
    private function arMinutes(int $n): string
    {
        return match (true) {
            $n === 1 => 'دقيقة',
            $n === 2 => 'دقيقتان',
            $n >= 3 && $n <= 10 => "{$n} دقائق",
            default => "{$n} دقيقة",
        };
    }

    private function arDays(int $n): string
    {
        return match (true) {
            $n === 1 => 'يوم',
            $n === 2 => 'يومين',
            $n >= 3 && $n <= 10 => "{$n} أيام",
            default => "{$n} يومًا",
        };
    }

    private function arHours(int $n): string
    {
        return match (true) {
            $n === 1 => 'ساعة',
            $n === 2 => 'ساعتان',
            $n >= 3 && $n <= 10 => "{$n} ساعات",
            default => "{$n} ساعة",
        };
    }
}
