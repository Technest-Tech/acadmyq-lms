<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\Inbox;
use App\Support\AcademyUrl;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * التقرير اليومي (part of `whatsapp.desks`): the academy's day in ONE message, at the hour the
 * owner chose, to the one place he chose. It gathers what used to be told in pieces: the lessons
 * and who was absent, what was paid and what is late, how fast each number answered, and what the
 * review noted.
 *
 * Kept with the reading settings (`crm_settings.inbox.daily`). Once an academy has saved it, on or
 * off, the desks' separate day reports no longer go out ({@see replaces}): the page offers this one
 * only. Sent once a day; missed at its hour (number off, server down) it is still sent for an hour.
 */
final class DeskDaily
{
    public const PARTS = ['lessons', 'money', 'replies', 'notes'];

    private const WINDOW_MINUTES = 60;

    /** Names listed under one heading; the rest is a count. */
    private const LISTED = 8;

    public function __construct(
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
        private readonly AssistantReport $lessons,
    ) {}

    /**
     * @return array{enabled: bool, time: string, target_id: ?string, phone: ?string, parts: list<string>}
     */
    public static function options(string $academyId): array
    {
        $raw = self::raw($academyId) ?? [];
        $time = $raw['time'] ?? null;

        return [
            'enabled' => (bool) ($raw['enabled'] ?? false),
            'time' => is_string($time) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time) === 1 ? $time : '21:00',
            'target_id' => is_string($raw['target_id'] ?? null) ? $raw['target_id'] : null,
            'phone' => is_string($raw['phone'] ?? null) ? $raw['phone'] : null,
            'parts' => array_values(array_intersect(self::PARTS, is_array($raw['parts'] ?? null) ? $raw['parts'] : self::PARTS)),
        ];
    }

    /** Has this academy taken the one daily report in place of the desks' separate ones? */
    public static function replaces(string $academyId): bool
    {
        return self::raw($academyId) !== null && Desks::on($academyId);
    }

    /** @param  array{enabled: bool, time: string, target_id: ?string, phone: ?string, parts: list<string>}  $options */
    public static function save(string $academyId, array $options): void
    {
        Inbox::saveSettings($academyId, ['daily' => $options]);
    }

    /**
     * Send today's report if its hour has come and it has not gone out. Runs in the academy's context.
     *
     * @return int messages sent
     */
    public function run(string $academyId, CarbonImmutable $now): int
    {
        if (! self::replaces($academyId)) {
            return 0;
        }
        $options = self::options($academyId);
        $local = $now->setTimezone(Inbox::timezone($academyId));
        $slot = $local->setTimeFromTimeString($options['time'].':00');
        if (! $options['enabled'] || $options['parts'] === [] || $local->lessThan($slot) || $local->greaterThanOrEqualTo($slot->addMinutes(self::WINDOW_MINUTES))) {
            return 0;
        }
        $to = self::recipient($academyId, $options);
        $token = $to !== null ? $this->token($academyId, $to['desk']) : null;
        if ($token === null) {
            return 0; // nobody to tell, or no number to tell them from: tried again next minute
        }
        $key = 'daily-report:'.$local->toDateString();
        $claimed = DB::table('crm_reminder_log')->insertOrIgnore([
            'academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $to['jid'], 'status' => 'CLAIMED', 'created_at' => Inbox::ts($now),
        ]);
        if ($claimed === 0) {
            return 0; // today's is out already
        }
        $body = $this->compose($academyId, $options['parts'], $now);
        $res = $this->client->sendMessage($token, $to['jid'], $body);
        DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('dedupe_key', $key)
            ->update(['status' => $res['ok'] ? 'SENT' : 'FAILED', 'error' => $res['ok'] ? null : (string) $res['error'], 'body' => $body]);

        return $res['ok'] ? 1 : 0;
    }

    /**
     * @param  list<string>  $parts
     */
    public function compose(string $academyId, array $parts, CarbonImmutable $now): string
    {
        $local = $now->setTimezone(Inbox::timezone($academyId));
        $out = ['*تقرير اليوم · '.$local->locale('ar')->isoFormat('dddd D MMMM').'*'];
        foreach (self::PARTS as $part) {
            if (! in_array($part, $parts, true)) {
                continue;
            }
            $lines = match ($part) {
                'lessons' => $this->lessonLines($academyId, $now),
                'money' => $this->moneyLines($academyId, $local->startOfDay(), $now),
                'replies' => $this->replyLines($academyId, $local->startOfDay()),
                default => $this->noteLines($academyId, $local->toDateString()),
            };
            array_push($out, '', ...$lines);
        }
        $out[] = '';
        $out[] = rtrim(AcademyUrl::origin($academyId), '/').'/whatsapp';

        return implode("\n", $out);
    }

    /** @return list<string> */
    private function lessonLines(string $academyId, CarbonImmutable $now): array
    {
        $day = $this->lessons->counts($academyId, $now);
        $n = fn (array $by, string ...$statuses): int => array_sum(array_map(fn (string $s): int => $by[$s] ?? 0, $statuses));
        $held = $day['lessons'];
        $total = array_sum($held);
        $out = ['*الحصص ('.$total.')*'];
        if ($total === 0) {
            $out[] = 'لا توجد حصص اليوم.';
        } else {
            $out[] = self::counted([
                'حضر' => $n($held, 'ATTENDED', 'FREE'), 'غياب' => $n($held, 'ABSENT_UNEXCUSED', 'ABSENT_EXCUSED'),
                'ملغاة' => $n($held, 'CANCELLED_BY_TEACHER', 'CANCELLED_BY_STUDENT'), 'مؤجلة' => $n($held, 'RESCHEDULED'),
                'من الجدول' => $n($held, 'PLAN'), 'انتهت ولم تُسجَّل' => count($day['unmarked']),
                'لم تبدأ بعد' => max(0, $n($held, 'SCHEDULED') - count($day['unmarked'])),
            ]);
            array_push($out, ...self::listed($day['unmarked']));
        }
        $trials = $day['trials'];
        if ($trials !== []) {
            $out[] = 'التجريبية '.array_sum($trials).': '.self::counted([
                'تمت' => $n($trials, 'COMPLETED', 'CONVERTED'), 'لم يحضر' => $n($trials, 'NO_SHOW'),
                'ملغاة' => $n($trials, 'CANCELLED'), 'بدون نتيجة' => $n($trials, 'SCHEDULED'),
            ]);
        }

        return $out;
    }

    /** @return list<string> */
    private function moneyLines(string $academyId, CarbonImmutable $dayStart, CarbonImmutable $now): array
    {
        // What today's payments left on their bills: one undone today is no payment.
        $paid = collect(DB::select('
            select trim(p.currency) as currency, count(*) as n, sum(p.amount) as amount
              from (select i.currency, least(sum(e.amount_minor), max(i.amount_paid_minor)) as amount
                      from invoice_payment_events e join invoices i on i.id = e.invoice_id
                     where e.academy_id = ? and e.occurred_at >= ? and e.occurred_at <= ?
                     group by i.id, i.currency) p
             where p.amount > 0 group by trim(p.currency) order by sum(p.amount) desc', [$academyId, Inbox::ts($dayStart), Inbox::ts($now)]));
        // Late the way the staff alert counts it: closed or sent before today, and still owed.
        $late = DB::table('invoices')->where('academy_id', $academyId)->whereIn('status', ['OPEN', 'CLOSED', 'PARTIALLY_PAID'])
            ->whereColumn('total_minor', '>', 'amount_paid_minor')->whereRaw('least(closed_at, sent_at) < ?::timestamptz', [Inbox::ts($dayStart)])
            ->groupByRaw('trim(currency)')->orderByRaw('sum(total_minor - amount_paid_minor) desc')
            ->selectRaw('trim(currency) as currency, count(*) as n, sum(total_minor - amount_paid_minor) as amount')->get();
        $sum = fn ($rows): string => $rows->map(fn (object $r): string => PaymentClaims::money((int) $r->amount, $r->currency))->implode(' + ');

        return [
            '*الفلوس*',
            $paid->isEmpty() ? 'لم تُسجَّل مدفوعات اليوم.' : 'دُفع اليوم: '.$sum($paid).' (على '.$paid->sum('n').' فاتورة)',
            $late->isEmpty() ? 'لا توجد فواتير متأخرة.' : 'متأخر: '.$sum($late).' (على '.$late->sum('n').' فاتورة)',
        ];
    }

    /** @return list<string> */
    private function replyLines(string $academyId, CarbonImmutable $dayStart): array
    {
        $numbers = collect(DeskWatch::numbers($academyId, $dayStart))->filter(fn (array $l): bool => $l['asks'] > 0 || $l['waiting_now'] > 0)
            ->sortByDesc('avg_minutes')->values();
        $out = ['*سرعة الرد*'];
        if ($numbers->isEmpty()) {
            $out[] = 'لم يكتب أحد على أرقام القراءة اليوم.';
        }
        foreach ($numbers as $l) {
            $out[] = '• '.$l['name'].': رُدّ على '.$l['answered'].' من '.$l['asks']
                .($l['avg_minutes'] !== null ? '، المتوسط '.$l['avg_minutes'].' د' : '')
                .($l['waiting_now'] > 0 ? '، ينتظرون الآن '.$l['waiting_now'] : '');
        }

        return $out;
    }

    /** @return list<string> */
    private function noteLines(string $academyId, string $day): array
    {
        $rows = DB::table('whatsapp_findings')->where('academy_id', $academyId)->where('status', 'OPEN')
            ->orderByRaw("case severity when 'HIGH' then 0 when 'MEDIUM' then 1 else 2 end")->orderByDesc('created_at')
            ->limit(200)->get(['desk', 'title', 'severity', 'day']);
        if ($rows->isEmpty()) {
            return ['*ملاحظات المراجعة*', 'لا توجد ملاحظات مفتوحة.'];
        }

        return [
            '*ملاحظات المراجعة ('.$rows->count().' مفتوحة، '.$rows->filter(fn (object $f): bool => (string) $f->day === $day)->count().' اليوم)*',
            ...self::listed($rows->map(fn (object $f): string => Desks::label((string) $f->desk).': '.$f->title.($f->severity === 'HIGH' ? ' (مهمة)' : ''))->all()),
        ];
    }

    /**
     * Where the report goes: one of the desks' destinations, or a number typed for it.
     *
     * @param  array{target_id: ?string, phone: ?string}  $options
     * @return ?array{jid: string, desk: ?string}
     */
    private static function recipient(string $academyId, array $options): ?array
    {
        if ($options['target_id'] !== null) {
            $t = DB::table('whatsapp_groups')->where('academy_id', $academyId)->where('id', $options['target_id'])->whereNotNull('desk')->first(['jid', 'desk']);

            return $t !== null ? ['jid' => (string) $t->jid, 'desk' => (string) $t->desk] : null;
        }

        return $options['phone'] !== null ? ['jid' => Desks::personJid($options['phone']), 'desk' => null] : null;
    }

    /**
     * The number it leaves from: a group's is its desk's, the one that is in the group; a private
     * message may leave from whichever of the academy's numbers there is.
     */
    private function token(string $academyId, ?string $desk): ?string
    {
        if ($desk !== null) {
            return $this->sender->tokenFor($academyId, $desk);
        }
        foreach ([null, ...Desks::DESKS] as $any) {
            $token = $this->sender->tokenFor($academyId, $any);
            if ($token !== null) {
                return $token;
            }
        }

        return null;
    }

    /** @param  array<string, int>  $parts */
    private static function counted(array $parts): string
    {
        return collect($parts)->filter()->map(fn (int $n, string $label): string => $label.' '.$n)->implode(' · ');
    }

    /**
     * @param  list<string>  $rows
     * @return list<string>
     */
    private static function listed(array $rows): array
    {
        $out = array_map(fn (string $r): string => '• '.$r, array_slice($rows, 0, self::LISTED));
        if (count($rows) > self::LISTED) {
            $out[] = '+ '.(count($rows) - self::LISTED).' أخرى';
        }

        return $out;
    }

    /** @return ?array<string, mixed> null until the academy has saved it once */
    private static function raw(string $academyId): ?array
    {
        $daily = json_decode((string) (DB::table('crm_settings')->where('academy_id', $academyId)->value('inbox') ?? '{}'), true)['daily'] ?? null;

        return is_array($daily) ? $daily : null;
    }
}
