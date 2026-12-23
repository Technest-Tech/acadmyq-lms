<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AcademyUrl;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\LeadWork;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * What the sales lines' books ({@see Inbox}) are for: telling the desk, in its own staff group,
 * what it would otherwise forget.
 *
 *   • A customer wrote and nobody answered for the desk's number of minutes → the section's group
 *     is told, once; and once more, and for the last time, if the wait goes on.
 *   • A linked number dropped → the group is told, so somebody links it again.
 *   • At the hour the desk picked → the day in a few lines: conversations, new leads, who is
 *     still waiting.
 *
 * It also has Claude read each conversation once it goes quiet ({@see InboxReader}), and throws
 * away messages older than the desk keeps.
 *
 * Every message here goes from the academy's own number to a staff group. Nothing is ever sent
 * from a sales line, and nothing to a customer.
 */
final class InboxAlerts
{
    /** A conversation is read once nobody has written in it for this long. */
    private const QUIET_MINUTES = 10;

    /** Conversations read for one academy in one sweep: each is a few seconds of Claude. */
    private const READS_PER_SWEEP = 4;

    /** The day's report, missed at its hour, is still sent this long after. */
    private const WINDOW_MINUTES = 60;

    /** Names listed in one message; the rest is a count. */
    private const LISTED = 12;

    public function __construct(
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
        private readonly InboxReader $reader,
    ) {}

    /**
     * One sweep (every minute) over every academy with a sales line.
     *
     * @return array<string, array{read: int, alerts: int, report: int}> academy id → what was done
     */
    public function sweep(?CarbonImmutable $now = null): array
    {
        $now ??= CarbonImmutable::now();
        $done = [];
        foreach (DB::select('select app.crm_inbox_academies() as id') as $r) {
            $academyId = (string) $r->id;
            $in = fn (callable $do): mixed => Tenancy::withContext(
                new AuthContext(userId: Inbox::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []),
                $do,
            );
            try {
                $unread = $in(fn (): ?array => $this->unread($academyId, $now));
                if ($unread === null) {
                    continue; // the academy no longer has the feature
                }
                $read = 0;
                // Each reading in its own transaction: a conversation's row is not held while the
                // next one is being read.
                foreach ($unread as $chatId) {
                    try {
                        $state = $in(fn (): string => $this->reader->read($academyId, $chatId, $now));
                    } catch (Throwable $e) {
                        // Who is waiting is told by the clock alone: a reading that fails never
                        // holds the alerts back.
                        Log::error('crm inbox reading failed', ['academy' => $academyId, 'chat' => $chatId, 'err' => $e->getMessage()]);
                        break;
                    }
                    if ($state === 'unavailable') {
                        break;
                    }
                    $read += $state === 'read' ? 1 : 0;
                }
                $out = $in(function () use ($academyId, $now): array {
                    $settings = Inbox::settings($academyId);
                    if ($now->minute === 17) {
                        DB::table('crm_chat_messages')->where('academy_id', $academyId)
                            ->where('sent_at', '<', Inbox::ts($now->subDays($settings['keep_days'])))->delete();
                    }

                    return ['alerts' => $this->alert($academyId, $settings, $now), 'report' => $this->report($academyId, $settings, $now)];
                });
                if ($read + $out['alerts'] + $out['report'] > 0) {
                    $done[$academyId] = ['read' => $read] + $out;
                }
            } catch (Throwable $e) {
                // One academy's trouble never stops the others'.
                Log::error('crm inbox sweep failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
            }
        }

        return $done;
    }

    /**
     * The conversations to read now: a customer has written, nobody has for a while, and the last
     * reading is older than the last message.
     *
     * @return ?list<string> null when the academy does not have the feature
     */
    private function unread(string $academyId, CarbonImmutable $now): ?array
    {
        if (! Entitlement::hasCapability($academyId, Inbox::CAPABILITY)) {
            return null;
        }
        $settings = Inbox::settings($academyId);
        if (! $settings['ai']) {
            return [];
        }
        // Read before the group would be told, so a closing "thanks" is never announced as a wait.
        $quiet = min(self::QUIET_MINUTES, $settings['reply_minutes']);

        return DB::table('crm_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->where('c.academy_id', $academyId)->whereNull('l.deleted_at')
            ->whereNotNull('c.last_in_at')
            ->where('c.last_at', '<=', Inbox::ts($now->subMinutes($quiet)))
            ->where(fn ($q) => $q->whereNull('c.read_upto')->orWhereColumn('c.read_upto', '<', 'c.last_at'))
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhereNotIn('c.known_as', ['STAFF', 'TEACHER']))
            ->orderBy('c.last_at')->limit(self::READS_PER_SWEEP)
            ->pluck('c.id')->map(fn ($id): string => (string) $id)->all();
    }

    /**
     * Tell each section's group who has waited too long. A wait is counted on working hours only:
     * a message at midnight starts waiting when the desk opens.
     *
     * @param  array<string, mixed>  $settings
     */
    private function alert(string $academyId, array $settings, CarbonImmutable $now): int
    {
        $tz = Inbox::timezone($academyId);
        if (! $settings['alerts'] || ! self::open($now->setTimezone($tz), $settings)) {
            return 0;
        }
        $waiting = self::waiting($academyId)
            ->where('c.alerts', '<', 2)
            ->where('c.waiting_since', '<=', Inbox::ts($now->subMinutes($settings['reply_minutes'])))
            ->limit(200)->get();

        $byGroup = [];
        foreach ($waiting as $chat) {
            $since = self::counted(CarbonImmutable::parse((string) $chat->waiting_since)->setTimezone($tz), $settings);
            $minutes = $since->greaterThan($now) ? 0 : (int) $since->diffInMinutes($now, true);
            $level = match (true) {
                $minutes >= $settings['escalate_minutes'] => 2,
                $minutes >= $settings['reply_minutes'] && (int) $chat->alerts === 0 => 1,
                default => 0,
            };
            $group = $level > 0 ? $this->groupFor($academyId, $chat->department) : null;
            if ($group === null) {
                continue;
            }
            $chat->level = $level;
            $chat->minutes = $minutes;
            $byGroup[$group['jid']] ??= $group + ['chats' => []];
            $byGroup[$group['jid']]['chats'][] = $chat;
        }
        if ($byGroup === []) {
            return 0;
        }
        $token = $this->sender->tokenFor($academyId);
        if ($token === null) {
            return 0; // the academy's own number is not linked: nothing marked, tried again next minute
        }

        $sent = 0;
        foreach ($byGroup as $group) {
            $chats = collect($group['chats']);
            $lines = ['*واتساب المبيعات'.($group['label'] !== null ? ' · '.$group['label'] : '').'*'];
            foreach ([1 => 'عملاء كتبوا ومستنيين رد', 2 => 'لسه محدش رد عليهم'] as $level => $heading) {
                $part = $chats->where('level', $level);
                if ($part->isEmpty()) {
                    continue;
                }
                $lines[] = '';
                $lines[] = '*'.$heading.' ('.$part->count().')*';
                foreach ($part->take(self::LISTED) as $chat) {
                    $lines[] = '• '.self::who($chat).' · من '.LeadReminders::since(max(1, (int) $chat->minutes)).' · '.$chat->line_name;
                }
                if ($part->count() > self::LISTED) {
                    $lines[] = '+ '.($part->count() - self::LISTED).' كمان';
                }
            }
            $lines[] = '';
            $lines[] = rtrim(AcademyUrl::origin($academyId), '/').'/crm';
            $body = implode("\n", $lines);

            $res = $this->client->sendMessage($token, $group['jid'], $body);
            // A group that cannot be reached is tried again every minute: written down twice an hour.
            if ($res['ok'] || $now->minute % 30 === 0) {
                $this->log($academyId, null, $group, $body, $chats->count(), $res, $now);
            }
            if (! $res['ok']) {
                continue;
            }
            $sent++;
            foreach ($chats as $chat) {
                DB::table('crm_chats')->where('id', $chat->id)->update(['alerts' => $chat->level, 'alerted_at' => Inbox::ts($now)]);
            }
        }

        return $sent;
    }

    /**
     * The day in a few lines, at the desk's hour. A section's group hears about its own lines; the
     * general group about all of them.
     *
     * @param  array<string, mixed>  $settings
     */
    private function report(string $academyId, array $settings, CarbonImmutable $now): int
    {
        $tz = Inbox::timezone($academyId);
        $local = $now->setTimezone($tz);
        $slot = $local->setTimeFromTimeString($settings['report_time'].':00');
        if (! $settings['report'] || $local->lessThan($slot) || $local->greaterThanOrEqualTo($slot->addMinutes(self::WINDOW_MINUTES))) {
            return 0;
        }
        $token = $this->sender->tokenFor($academyId);
        if ($token === null) {
            return 0;
        }
        $lines = DB::table('crm_inbox_lines')->where('academy_id', $academyId)->whereNull('deleted_at')->get(['id', 'name', 'department']);
        $general = LeadReminders::settings($academyId)['group_jid'];
        $targets = [];
        foreach ($lines as $line) {
            $group = $this->groupFor($academyId, $line->department);
            if ($group !== null && $group['jid'] !== $general) {
                $targets[$group['jid']] ??= $group + ['lines' => []];
                $targets[$group['jid']]['lines'][] = $line;
            }
        }
        if ($general !== null) {
            $targets[$general] = ['jid' => $general, 'label' => null, 'lines' => $lines->all()];
        }

        $sent = 0;
        foreach ($targets as $target) {
            $key = 'inbox-report:'.$local->format('Y-m-d').':'.$target['jid'];
            $claimed = DB::table('crm_reminder_log')->insertOrIgnore([
                'academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $target['jid'],
                'department' => $target['label'], 'status' => 'CLAIMED', 'created_at' => Inbox::ts($now),
            ]);
            if ($claimed === 0) {
                continue; // this group already had today's
            }
            $claim = DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('dedupe_key', $key);
            $body = $this->day($academyId, $settings, $target, $local->startOfDay(), $now);
            if ($body === null) {
                $claim->update(['status' => 'EMPTY']);

                continue;
            }
            $res = $this->client->sendMessage($token, $target['jid'], $body);
            $claim->update(['status' => $res['ok'] ? 'SENT' : 'FAILED', 'error' => $res['ok'] ? null : (string) $res['error'], 'body' => $body]);
            $sent += $res['ok'] ? 1 : 0;
        }

        return $sent;
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array{jid: string, label: ?string, lines: list<object>}  $target
     */
    private function day(string $academyId, array $settings, array $target, CarbonImmutable $dayStart, CarbonImmutable $now): ?string
    {
        $lineIds = array_map(fn (object $l): string => (string) $l->id, $target['lines']);
        $customers = fn () => DB::table('crm_chats as c')->where('c.academy_id', $academyId)->whereIn('c.line_id', $lineIds)
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhereNotIn('c.known_as', ['STAFF', 'TEACHER']));
        $today = $customers()->where('c.last_at', '>=', Inbox::ts($dayStart))->get(['c.line_id', 'c.stage', 'c.lead_id']);
        $waiting = self::waiting($academyId)->whereIn('c.line_id', $lineIds)->limit(200)->get();
        if ($today->isEmpty() && $waiting->isEmpty()) {
            return null;
        }
        $newLeads = DB::table('crm_leads')->where('academy_id', $academyId)->whereNull('deleted_at')->where('source', 'WHATSAPP')
            ->where('created_at', '>=', Inbox::ts($dayStart))->whereIn('id', $today->pluck('lead_id')->filter()->all())->count();

        $out = [
            '*تقرير واتساب المبيعات'.($target['label'] !== null ? ' · '.$target['label'] : '').'*',
            'محادثات النهارده: '.$today->count(),
            'ليدز جديدة من الواتساب: '.$newLeads,
        ];
        if (count($target['lines']) > 1) {
            foreach ($target['lines'] as $line) {
                $out[] = '• '.$line->name.': '.$today->where('line_id', $line->id)->count().' محادثة، '.$waiting->where('line_id', $line->id)->count().' مستني رد';
            }
        }
        $stages = array_filter([
            'اتفقوا على تجريبي' => $today->where('stage', 'TRIAL_AGREED')->count(),
            'منتظرين الدفع' => $today->where('stage', 'PAYMENT_PENDING')->count(),
            'قالوا هيردوا' => $today->where('stage', 'WILL_REPLY')->count(),
            'مش مهتمين' => $today->where('stage', 'NOT_INTERESTED')->count(),
        ]);
        if ($stages !== []) {
            $out[] = '';
            foreach ($stages as $label => $n) {
                $out[] = $label.': '.$n;
            }
        }
        $out[] = '';
        if ($waiting->isEmpty()) {
            $out[] = 'مفيش حد مستني رد.';
        } else {
            $out[] = '*لسه مستنيين رد ('.$waiting->count().')*';
            foreach ($waiting->take(self::LISTED) as $chat) {
                $minutes = (int) CarbonImmutable::parse((string) $chat->waiting_since)->diffInMinutes($now, true);
                $out[] = '• '.self::who($chat).' · من '.LeadReminders::since(max(1, $minutes)).' · '.$chat->line_name;
            }
            if ($waiting->count() > self::LISTED) {
                $out[] = '+ '.($waiting->count() - self::LISTED).' كمان';
            }
        }
        $out[] = '';
        $out[] = rtrim(AcademyUrl::origin($academyId), '/').'/crm';

        return implode("\n", $out);
    }

    /**
     * A linked number dropped: tell its group, at most once an hour. Runs inside the academy's context.
     */
    public function lineDown(string $academyId, object $line, ?CarbonImmutable $now = null): void
    {
        $now ??= CarbonImmutable::now();
        $group = $this->groupFor($academyId, $line->department);
        $token = $this->sender->tokenFor($academyId);
        if ($group === null || $token === null) {
            return;
        }
        $key = 'inbox-down:'.$line->id.':'.$now->utc()->format('Y-m-d-H');
        $body = "*واتساب المبيعات*\nخط «{$line->name}» اتفصل عن السيستم، ورسائله مش بتتقرا دلوقتي.\nالمدير يفتح المبيعات ← الإعدادات ← خطوط الواتساب ويربطه من جديد.";
        $claimed = DB::table('crm_reminder_log')->insertOrIgnore([
            'academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $group['jid'], 'department' => $group['label'],
            'status' => 'CLAIMED', 'body' => $body, 'created_at' => Inbox::ts($now),
        ]);
        if ($claimed === 0) {
            return;
        }
        $res = $this->client->sendMessage($token, $group['jid'], $body);
        DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('dedupe_key', $key)
            ->update(['status' => $res['ok'] ? 'SENT' : 'FAILED', 'error' => $res['ok'] ? null : (string) $res['error']]);
    }

    /**
     * Customers who wrote last and are owed an answer, longest wait first, each with its line and
     * the name to call them by.
     */
    public static function waiting(string $academyId): Builder
    {
        return DB::table('crm_chats as c')
            ->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->leftJoin('crm_leads as d', fn ($j) => $j->on('d.id', '=', 'c.lead_id')->whereNull('d.deleted_at'))
            ->where('c.academy_id', $academyId)->whereNull('l.deleted_at')
            ->whereNotNull('c.waiting_since')
            // What was already unanswered when the number was linked is history, not a wait.
            ->whereColumn('c.waiting_since', '>=', 'l.created_at')
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhereNotIn('c.known_as', ['STAFF', 'TEACHER']))
            ->orderBy('c.waiting_since')
            ->select([
                'c.id', 'c.line_id', 'c.lead_id', 'c.contact_name', 'c.contact_phone', 'c.known_as', 'c.waiting_since', 'c.last_at',
                'c.alerts', 'c.summary', 'c.stage', 'c.next_step', 'l.name as line_name', 'l.department', 'l.user_id as line_user_id',
                'd.full_name as lead_name', 'd.assignee_id',
            ]);
    }

    /** Is the desk open at this moment of the academy's clock? */
    public static function open(CarbonImmutable $local, array $settings): bool
    {
        $t = $local->format('H:i');
        [$from, $to] = [$settings['from'], $settings['to']];

        return $from < $to ? ($t >= $from && $t < $to) : ($from === $to || $t >= $from || $t < $to);
    }

    /** The moment a wait starts to count: its own, or the desk's next opening when it began outside hours. */
    public static function counted(CarbonImmutable $local, array $settings): CarbonImmutable
    {
        if (self::open($local, $settings)) {
            return $local;
        }
        $opens = $local->setTimeFromTimeString($settings['from'].':00');

        return $opens->greaterThan($local) ? $opens : $opens->addDay();
    }

    /**
     * The staff group that hears about a line: its section's own, else the desk's general one.
     *
     * @return ?array{jid: string, label: ?string}
     */
    private function groupFor(string $academyId, ?string $department): ?array
    {
        if ($department !== null) {
            foreach (LeadWork::departments($academyId) as $d) {
                if ($d['code'] === $department && $d['group_jid'] !== null) {
                    return ['jid' => (string) $d['group_jid'], 'label' => (string) $d['name']];
                }
            }
        }
        $general = LeadReminders::settings($academyId)['group_jid'];

        return $general !== null ? ['jid' => $general, 'label' => null] : null;
    }

    private static function who(object $chat): string
    {
        return trim((string) ($chat->lead_name ?? $chat->contact_name ?? $chat->contact_phone ?? 'رقم غير معروف'));
    }

    /**
     * @param  array{jid: string, label: ?string}  $group
     * @param  array{ok: bool, error?: mixed}  $res
     */
    private function log(string $academyId, ?string $key, array $group, string $body, int $count, array $res, CarbonImmutable $now): void
    {
        DB::table('crm_reminder_log')->insert([
            'academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $group['jid'], 'department' => $group['label'],
            'body' => $body, 'leads' => $count, 'status' => $res['ok'] ? 'SENT' : 'FAILED',
            'error' => $res['ok'] ? null : (string) ($res['error'] ?? 'send_failed'), 'created_at' => Inbox::ts($now),
        ]);
    }
}
