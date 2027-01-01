<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Ai\OwnerAutomation;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\DeskDaily;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\DeskWatch;
use App\Services\Whatsapp\HeardTriage;
use App\Services\Whatsapp\PaymentClaims;
use App\Services\Whatsapp\TeamMessage;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AcademyUrl;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\LeadWork;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * What the sales lines' books ({@see Inbox}) are for: telling the desk, in its own staff group,
 * what it would otherwise forget.
 *
 *   • A customer wrote and nobody answered for the desk's number of minutes → the section's group
 *     is told, once; and once more, and for the last time, if the wait goes on. Where the sales
 *     desk has its assistant, its groups are then reminded every hour of the day, for a day, until
 *     the customer is answered.
 *   • A linked number dropped → the group is told, so somebody links it again.
 *   • At the hour the desk picked → the day in a few lines: conversations, new leads, who is
 *     still waiting.
 *
 * It also has Claude read each conversation once it goes quiet ({@see InboxReader}), and throws
 * away messages older than the desk keeps. Where the sales desk has its assistant, a customer who is
 * still waiting is read within minutes, and what cannot wait is followed up ({@see UrgentMatters}).
 *
 * Every message here goes to the academy's own staff: a section's group, or — for an academy whose
 * desks are set up ({@see Desks}) — whichever group or person the desk chose, from the number that
 * desk sends from. Supervision's and payments' linked numbers are watched the same way, without
 * leads and without Claude. Nothing is ever sent from a linked line, and nothing to a customer.
 */
final class InboxAlerts
{
    /** A conversation is read once nobody has written in it for this long. */
    public const QUIET_MINUTES = 10;

    /** Conversations read for one academy in one sweep: each is a few seconds of Claude. */
    private const READS_PER_SWEEP = 4;

    /** The day's report, missed at its hour, is still sent this long after. */
    private const WINDOW_MINUTES = 60;

    /** Between two reminders of customers the group has been told of twice. */
    private const REPEAT_MINUTES = 60;

    /** The alert's title where the academy has the desks; its place in the log is known by it ({@see DeskLog}). */
    public const WAIT_TITLES = ['sales' => 'عملاء مستنيين رد', 'other' => 'رسائل مستنية رد'];

    /** Names listed in one message; the rest is a count. */
    private const LISTED = 12;

    /** @var array<string, list<array<string, mixed>>> a sweep's memo of each desk's destinations */
    private array $targets = [];

    /** @var array<string, bool> a sweep's memo of which sales group hears about which section */
    private array $reaches = [];

    public function __construct(
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
        private readonly InboxReader $reader,
        private readonly PaymentClaims $payments,
        private readonly DeskAgent $agent,
        private readonly DeskWatch $watch,
        private readonly DeskDaily $daily,
        private readonly HeardTriage $triage,
        private readonly UrgentMatters $urgent,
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
        $desks = [];
        $this->targets = $this->reaches = [];
        foreach (DB::select('select app.crm_inbox_academies() as id') as $r) {
            $academyId = (string) $r->id;
            $in = fn (callable $do): mixed => Tenancy::withContext(
                new AuthContext(userId: Inbox::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []),
                $do,
            );
            $desks[$academyId] = $in;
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
                $paid = $this->payments($academyId, $in, $now);
                $urgent = $this->followUrgent($academyId, $in, $now);
                // The customers the desk forgot, six times an hour. Its trouble is its own.
                $auto = 0;
                if ($now->minute % 10 === 4) {
                    try {
                        $auto = (int) $in(fn (): int => AutoFollowUps::sweep($academyId, $now));
                    } catch (Throwable $e) {
                        Log::error('crm auto follow-ups failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
                    }
                }
                $out = $in(function () use ($academyId, $now): array {
                    $settings = Inbox::settings($academyId);
                    if ($now->minute === 17) {
                        DB::table('crm_chat_messages')->where('academy_id', $academyId)
                            ->where('sent_at', '<', Inbox::ts($now->subDays($settings['keep_days'])))->delete();
                        if (Desks::ready()) {
                            DB::table('whatsapp_group_messages')->where('academy_id', $academyId)
                                ->where('sent_at', '<', Inbox::ts($now->subDays($settings['keep_days'])))->delete();
                        }
                    }

                    return [
                        'alerts' => $this->alert($academyId, $settings, $now),
                        'report' => $this->report($academyId, $settings, $now) + $this->daily->run($academyId, $now),
                    ];
                });
                if ($read + $out['alerts'] + $out['report'] + $paid + $urgent + $auto > 0) {
                    $done[$academyId] = ['read' => $read, 'payments' => $paid] + $out + ($urgent > 0 ? ['urgent' => $urgent] : []) + ($auto > 0 ? ['auto' => $auto] : []);
                }
            } catch (Throwable $e) {
                // One academy's trouble never stops the others'.
                Log::error('crm inbox sweep failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
            }
        }

        // A desk's assistant thinks for a while: only once every academy's timed alerts are out, and
        // one group a minute.
        foreach ($desks as $academyId => $in) {
            try {
                $this->triage->run($academyId, $in, $now);
                $next = $in(fn (): ?array => DeskAgent::next($academyId, $now));
                if ($next !== null && $this->agent->run($academyId, $next['desk'], $next['trigger'], $in, $now, $next['scope']) === 'ran') {
                    $done[$academyId] = ($done[$academyId] ?? ['read' => 0, 'payments' => 0, 'alerts' => 0, 'report' => 0])
                        + ['agent' => $next['trigger'], 'agent_desk' => $next['desk'], ...($next['scope'] !== '' ? ['agent_scope' => $next['scope']] : [])];
                }
            } catch (Throwable $e) {
                Log::error('desk agent sweep failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
            }
        }

        // عين المدير: one desk's conversations reviewed for the owner, and what he is told of it.
        foreach ($desks as $academyId => $in) {
            try {
                $next = $in(fn (): ?array => DeskWatch::next($academyId, $now));
                $ran = $next !== null && $this->watch->run($academyId, $next['desk'], $next['trigger'], $in, $now) === 'ran';
                $told = $in(fn (): int => $this->watch->notify($academyId, $now));
                if ($ran || $told > 0) {
                    $done[$academyId] = ($done[$academyId] ?? ['read' => 0, 'payments' => 0, 'alerts' => 0, 'report' => 0])
                        + ['watch' => $ran ? $next['desk'] : null, 'watch_told' => $told];
                }
            } catch (Throwable $e) {
                Log::error('desk watch sweep failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
            }
        }

        return $done;
    }

    /**
     * The payments customers reported on the read numbers ({@see PaymentClaims}): each one read and
     * either recorded or handed to the payments desk, in its own transaction. Its trouble is its
     * own: who is waiting is still told.
     *
     * @param  callable(callable): mixed  $in  runs its argument inside the academy's context
     */
    private function payments(string $academyId, callable $in, CarbonImmutable $now): int
    {
        $settled = 0;
        try {
            foreach ($in(fn (): array => $this->payments->due($academyId, $now)) as $claimId) {
                $state = $in(fn (): string => $this->payments->process($academyId, $claimId, $now));
                $settled += in_array($state, ['recorded', 'review'], true) ? 1 : 0;
            }
            if ($now->minute % 5 === 0) {
                $in(fn (): int => $this->payments->closePaidElsewhere($academyId, $now));
            }
        } catch (Throwable $e) {
            Log::error('wa payments sweep failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
        }

        return $settled;
    }

    /**
     * What cannot wait, one minute further ({@see UrgentMatters}). Its trouble is its own too.
     *
     * @param  callable(callable): mixed  $in
     */
    private function followUrgent(string $academyId, callable $in, CarbonImmutable $now): int
    {
        try {
            return $in(fn (): int => $this->urgent->follow($academyId, $now));
        } catch (Throwable $e) {
            Log::error('crm urgent follow-up failed', ['academy' => $academyId, 'err' => $e->getMessage()]);

            return 0;
        }
    }

    /**
     * The conversations to read now: a customer has written, nobody has for a while, and the last
     * reading is older than the last message.
     *
     * Where the sales assistant is on, two more are read before they go quiet: one whose customer
     * has waited a couple of minutes for an answer, and one so busy that what was said in it ten
     * minutes ago has not been read yet.
     *
     * @return ?list<string> null when the academy does not have the feature
     */
    private function unread(string $academyId, CarbonImmutable $now): ?array
    {
        if (! Inbox::enabled($academyId)) {
            return null;
        }
        $settings = Inbox::settings($academyId);
        // Claude reads the sales desk's conversations: its readings are about leads.
        if (! $settings['ai'] || ! Entitlement::hasCapability($academyId, Inbox::CAPABILITY)) {
            return [];
        }
        // Read before the group would be told, so a closing "thanks" is never announced as a wait.
        $quiet = min(self::QUIET_MINUTES, Desks::replyRules($academyId, $settings)[Desks::SALES]['reply_minutes']);

        return DB::table('crm_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->where('c.academy_id', $academyId)->whereNull('l.deleted_at')->where('l.desk', Desks::SALES)
            ->whereNotNull('c.last_in_at')
            ->where(fn ($q) => $q->where('c.last_at', '<=', Inbox::ts($now->subMinutes($quiet)))
                ->when(UrgentMatters::on($academyId), fn ($w) => $w
                    ->orWhere(fn ($x) => $x->where('c.waiting_since', '<=', Inbox::ts($now->subMinutes(UrgentMatters::WAIT_MINUTES)))
                        // They write in bursts: read once they have finished.
                        ->where('c.last_at', '<=', Inbox::ts($now->subMinute())))
                    ->orWhereRaw("exists (select 1 from crm_chat_messages m where m.chat_id = c.id and m.sent_at <= ? and m.sent_at > coalesce(c.read_upto, '-infinity'))", [Inbox::ts($now->subMinutes($quiet))])))
            ->where(fn ($q) => $q->whereNull('c.read_upto')->orWhereColumn('c.read_upto', '<', 'c.last_at'))
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhereNotIn('c.known_as', ['STAFF', 'TEACHER']))
            // Whoever is still waiting for an answer comes first.
            ->orderByRaw('c.waiting_since nulls last')->orderBy('c.last_at')->limit(self::READS_PER_SWEEP)
            ->pluck('c.id')->map(fn ($id): string => (string) $id)->all();
    }

    /**
     * Tell each section's group who has waited too long. A wait is counted on working hours only:
     * a message at midnight starts waiting when the desk opens.
     *
     * Told twice and still unanswered, a sales customer is brought up again every hour
     * ({@see UrgentMatters::live}): in the daytime, for a day, and while their number shows us the
     * answers. Whoever is due brings along the others the same group was told of, so it hears of all
     * of them in one message an hour.
     *
     * @param  array<string, mixed>  $settings
     */
    private function alert(string $academyId, array $settings, CarbonImmutable $now): int
    {
        $tz = Inbox::timezone($academyId);
        $rules = Desks::replyRules($academyId, $settings);
        $watched = array_filter($rules, fn (array $rule): bool => $rule['alerts']);
        if ($watched === [] || ! self::open($now->setTimezone($tz), $settings)) {
            return 0;
        }
        $repeats = UrgentMatters::live($academyId) && self::daytime($now->setTimezone($tz), $settings);
        $waiting = self::waiting($academyId)->addSelect('c.alerted_at')
            ->where(fn ($q) => $q->where('c.alerts', '<', 2)->when($repeats, fn ($w) => $w->orWhere(fn ($x) => $x->where('l.desk', Desks::SALES)
                ->where('l.status', 'CONNECTED')->where('c.waiting_since', '>', Inbox::ts($now->subHours(UrgentMatters::LET_GO_HOURS)))
                ->whereNotIn('c.id', UrgentMatters::outOfSight($academyId)))))
            ->where('c.waiting_since', '<=', Inbox::ts($now->subMinutes(min(array_column($watched, 'reply_minutes')))))
            // Where a matter is followed to its end, what the team said is dealt with out of sight
            // (a call, the other side's turn) is not brought up by the first alerts either.
            ->when(OwnerAutomation::feature($academyId, 'ladder'), fn ($q) => $q->whereNotIn('c.id', UrgentMatters::outOfSight($academyId)))
            ->limit(200)->get();

        $followed = UrgentMatters::followed($academyId, $now);
        $readers = DeskAgent::readers($academyId);
        $byTarget = $again = $due = [];
        foreach ($waiting as $chat) {
            if (array_key_exists((string) $chat->id, $followed) && $followed[(string) $chat->id] === null) {
                continue; // the assistant is about to look at it
            }
            $rule = $rules[Inbox::deskOf($chat)];
            if (! $rule['alerts']) {
                continue;
            }
            $since = self::counted(CarbonImmutable::parse((string) $chat->waiting_since)->setTimezone($tz), $settings);
            $minutes = $since->greaterThan($now) ? 0 : (int) $since->diffInMinutes($now, true);
            // Where the desk's assistant reads its waits, the first word waits for its look: a closing
            // "thanks" is taken off the list there and never announced. Not for long, so that an
            // assistant that cannot look hides nobody.
            $desk = Inbox::deskOf($chat);
            if ((int) $chat->alerts === 0 && array_key_exists($desk, $readers) && $minutes < DeskAgent::HOLD_MINUTES
                && ($readers[$desk] === null || $readers[$desk]->lessThan(CarbonImmutable::parse((string) $chat->last_at)))) {
                continue;
            }
            $repeat = (int) $chat->alerts >= 2;
            $level = match (true) {
                $repeat,
                $minutes >= $rule['escalate_minutes'] => 2,
                $minutes >= $rule['reply_minutes'] && (int) $chat->alerts === 0 => 1,
                default => 0,
            };
            if ($level === 0) {
                continue;
            }
            $chat->level = $level;
            $chat->minutes = $minutes;
            foreach ($this->hearers($academyId, $chat) as $target) {
                if (($followed[(string) $chat->id] ?? null) === $target['jid']) {
                    continue; // it was told already, and is reminded
                }
                $key = $target['desk'].'|'.$target['jid'];
                if ($repeat) {
                    // The hourly word is for the team, never for a person's own phone.
                    if (str_ends_with($target['jid'], '@g.us')) {
                        $again[$key] ??= $target + ['chats' => []];
                        $again[$key]['chats'][] = $chat;
                        $due[$key] = ($due[$key] ?? false) || CarbonImmutable::parse((string) ($chat->alerted_at ?? $chat->waiting_since))->lessThanOrEqualTo($now->subMinutes(self::REPEAT_MINUTES));
                    }

                    continue;
                }
                $byTarget[$key] ??= $target + ['chats' => []];
                $byTarget[$key]['chats'][] = $chat;
            }
        }
        foreach (array_keys(array_filter($due)) as $key) {
            $byTarget[$key] ??= array_replace($again[$key], ['chats' => []]);
            $byTarget[$key]['chats'] = [...$again[$key]['chats'], ...$byTarget[$key]['chats']];
            $byTarget[$key]['again'] = true;
        }
        if ($byTarget === []) {
            return 0;
        }

        $said = self::lastWords(array_values(array_unique(array_merge(...array_map(
            fn (array $t): array => array_map(fn (object $c): string => (string) $c->id, $t['chats']), array_values($byTarget),
        )))));
        $sent = 0;
        $told = [];
        foreach ($byTarget as $target) {
            $token = $this->sender->tokenFor($academyId, $target['desk']);
            if ($token === null) {
                continue; // no number to send from: nothing marked, tried again next minute
            }
            $sales = $target['desk'] === Desks::SALES;
            $chats = collect($target['chats']);
            $lines = ['*واتساب '.Desks::label($target['desk']).($target['label'] !== null ? ' · '.$target['label'] : '').'*'];
            foreach ([1 => $sales ? 'عملاء كتبوا ومستنيين رد' : 'رسائل مستنية رد', 2 => 'لسه محدش رد عليهم'] as $level => $heading) {
                $part = $chats->where('level', $level);
                if ($part->isEmpty()) {
                    continue;
                }
                $lines[] = '';
                $lines[] = '*'.$heading.' ('.$part->count().')*';
                foreach ($part->take(self::LISTED) as $chat) {
                    $lines[] = '• '.self::who($chat).' · من '.LeadReminders::since(max(1, (int) $chat->minutes)).' · '.$chat->line_name;
                    if (isset($said[(string) $chat->id])) {
                        $lines[] = '   «'.$said[(string) $chat->id].'»';
                    }
                }
                if ($part->count() > self::LISTED) {
                    $lines[] = '+ '.($part->count() - self::LISTED).' كمان';
                }
            }
            $lines[] = '';
            if ($target['again'] ?? false) {
                $lines[] = 'اللي ماسك الرقم دلوقتي يرد عليهم.';
            }
            $lines[] = rtrim(AcademyUrl::origin($academyId), '/').($sales ? '/crm' : '/whatsapp');
            $body = Desks::on($academyId) ? self::waitMessage($academyId, $target, $chats, $said, $now->setTimezone($tz)) : implode("\n", $lines);

            $res = $this->client->sendMessage($token, $target['jid'], $body);
            // A group that cannot be reached is tried again every minute: written down twice an hour.
            if ($res['ok'] || $now->minute % 30 === 0) {
                $this->log($academyId, null, $target, $body, $chats->count(), $res, $now);
            }
            if (! $res['ok']) {
                continue;
            }
            $sent++;
            foreach ($chats as $chat) {
                $told[(string) $chat->id] = $chat->level;
            }
        }
        // Told once somebody heard: a second destination that failed does not ring the first again.
        foreach ($told as $chatId => $level) {
            DB::table('crm_chats')->where('id', $chatId)->update(['alerts' => $level, 'alerted_at' => Inbox::ts($now)]);
        }

        return $sent;
    }

    /**
     * The same alert where the academy has the desks, in the layout all their messages share.
     *
     * @param  array<string, mixed>  $target
     * @param  Collection<int, object>  $chats
     * @param  array<string, string>  $said
     */
    private static function waitMessage(string $academyId, array $target, Collection $chats, array $said, CarbonImmutable $local): string
    {
        $sales = $target['desk'] === Desks::SALES;
        // One number for all of them stands at the top once; more than one, on each.
        $lines = $chats->pluck('line_name')->unique();
        $message = new TeamMessage(self::WAIT_TITLES[$sales ? 'sales' : 'other'],
            [$target['label'] ?? Desks::label($target['desk']), $lines->count() === 1 ? 'رقم '.$lines->first() : null], $local);
        foreach ([2 => 'لسه محدش رد عليهم', 1 => 'كتبوا من شوية'] as $level => $heading) {
            $part = $chats->where('level', $level);
            if ($part->isEmpty()) {
                continue;
            }
            $message->section($heading.' ('.$part->count().')');
            foreach ($part->take(self::LISTED) as $chat) {
                $message->entry($sales ? 'العميل' : 'الاسم', self::who($chat), [
                    'الانتظار' => LeadReminders::since(max(1, (int) $chat->minutes)),
                    'الرقم' => $lines->count() > 1 ? $chat->line_name : null,
                    'آخر رسالة' => isset($said[(string) $chat->id]) ? '«'.$said[(string) $chat->id].'»' : null,
                ]);
            }
            $message->more($part->count() - self::LISTED);
        }

        return $message->ask('اللي ماسك الرقم دلوقتي يرد عليهم.')->link(rtrim(AcademyUrl::origin($academyId), '/').($sales ? '/crm' : '/whatsapp'))->text();
    }

    /**
     * The day in a few lines, at the desk's hour. A section's group hears about its own lines; the
     * general group about all the sales lines; a desk's destination about that desk's lines (a
     * person who has lines of her own, about hers).
     *
     * @param  array<string, mixed>  $settings
     */
    private function report(string $academyId, array $settings, CarbonImmutable $now): int
    {
        $tz = Inbox::timezone($academyId);
        $local = $now->setTimezone($tz);
        $slot = $local->setTimeFromTimeString($settings['report_time'].':00');
        // An academy that has the WhatsApp page's one daily report is told the day there, once.
        if (! $settings['report'] || DeskDaily::replaces($academyId) || $local->lessThan($slot) || $local->greaterThanOrEqualTo($slot->addMinutes(self::WINDOW_MINUTES))) {
            return 0;
        }
        $all = DB::table('crm_inbox_lines')->where('academy_id', $academyId)->whereNull('deleted_at')->get(['id', 'name', 'department', 'desk', 'user_id']);
        $targets = [];

        $lines = $all->where('desk', Desks::SALES)->values();
        $general = LeadReminders::settings($academyId)['group_jid'];
        foreach ($lines as $line) {
            $group = $this->groupFor($academyId, $line->department);
            if ($group !== null && $group['jid'] !== $general) {
                $targets[$group['jid']] ??= $group + ['desk' => Desks::SALES, 'lines' => []];
                $targets[$group['jid']]['lines'][] = $line;
            }
        }
        if ($general !== null && $lines->isNotEmpty()) {
            $targets[$general] = ['jid' => $general, 'label' => null, 'desk' => Desks::SALES, 'lines' => $lines->all()];
        }
        foreach (Desks::DESKS as $desk) {
            $lines = $all->where('desk', $desk)->values();
            if ($lines->isEmpty()) {
                continue;
            }
            foreach (Desks::targets($academyId, $desk, Desks::DAILY_REPORT) as $t) {
                $own = match (true) {
                    $t['person'] => $t['user_id'] !== null ? $lines->where('user_id', $t['user_id'])->values() : collect(),
                    $desk === Desks::SALES => $lines->filter(fn (object $l): bool => $this->reaches($academyId, $t['jid'], $l->department))->values(),
                    default => collect(),
                };
                $targets[$t['jid']] ??= ['jid' => $t['jid'], 'label' => null, 'desk' => $desk, 'lines' => ($own->isNotEmpty() ? $own : $lines)->all()];
            }
        }

        $sent = 0;
        foreach ($targets as $target) {
            $token = $this->sender->tokenFor($academyId, $target['desk']);
            if ($token === null) {
                continue;
            }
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
     * @param  array{jid: string, label: ?string, desk: string, lines: list<object>}  $target
     */
    private function day(string $academyId, array $settings, array $target, CarbonImmutable $dayStart, CarbonImmutable $now): ?string
    {
        $lineIds = array_map(fn (object $l): string => (string) $l->id, $target['lines']);
        $sales = $target['desk'] === Desks::SALES;
        // A teacher who writes to the sales line is a colleague; to supervision's, the one to answer.
        $customers = fn () => DB::table('crm_chats as c')->where('c.academy_id', $academyId)->whereIn('c.line_id', $lineIds)
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhereNotIn('c.known_as', $sales ? ['STAFF', 'TEACHER'] : ['STAFF']));
        $today = $customers()->where('c.last_at', '>=', Inbox::ts($dayStart))->get(['c.line_id', 'c.stage', 'c.lead_id']);
        $waiting = self::waiting($academyId)->whereIn('c.line_id', $lineIds)->limit(200)->get();
        if ($today->isEmpty() && $waiting->isEmpty()) {
            return null;
        }

        if (Desks::on($academyId)) {
            return $this->dayMessage($academyId, $target, $today, $waiting, $dayStart, $now);
        }

        $out = [
            '*تقرير واتساب '.Desks::label($target['desk']).($target['label'] !== null ? ' · '.$target['label'] : '').'*',
            'محادثات النهارده: '.$today->count(),
        ];
        if ($sales) {
            $out[] = 'ليدز جديدة من الواتساب: '.DB::table('crm_leads')->where('academy_id', $academyId)->whereNull('deleted_at')->where('source', 'WHATSAPP')
                ->where('created_at', '>=', Inbox::ts($dayStart))->whereIn('id', $today->pluck('lead_id')->filter()->all())->count();
        }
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
        $out[] = rtrim(AcademyUrl::origin($academyId), '/').($sales ? '/crm' : '/whatsapp');

        return implode("\n", $out);
    }

    /**
     * The same report where the academy has the desks, in the layout all their messages share.
     *
     * @param  array{jid: string, label: ?string, desk: string, lines: list<object>}  $target
     * @param  Collection<int, object>  $today
     * @param  Collection<int, object>  $waiting
     */
    private function dayMessage(string $academyId, array $target, Collection $today, Collection $waiting, CarbonImmutable $dayStart, CarbonImmutable $now): string
    {
        $sales = $target['desk'] === Desks::SALES;
        $several = count($target['lines']) > 1;
        $message = (new TeamMessage('تقرير اليوم: '.Desks::label($target['desk']), [$target['label']], $dayStart, false))
            ->section('أرقام اليوم')->line('المحادثات: '.$today->count());
        if ($sales) {
            $message->line('عملاء جدد: '.DB::table('crm_leads')->where('academy_id', $academyId)->whereNull('deleted_at')->where('source', 'WHATSAPP')
                ->where('created_at', '>=', Inbox::ts($dayStart))->whereIn('id', $today->pluck('lead_id')->filter()->all())->count());
        }
        foreach (['TRIAL_AGREED' => 'اتفقوا على تجريبي', 'PAYMENT_PENDING' => 'منتظرين الدفع', 'WILL_REPLY' => 'قالوا هيردوا', 'NOT_INTERESTED' => 'مش مهتمين'] as $stage => $label) {
            if (($n = $today->where('stage', $stage)->count()) > 0) {
                $message->line($label.': '.$n);
            }
        }
        if ($several) {
            $message->section('كل رقم');
            foreach ($target['lines'] as $line) {
                $message->line($line->name.': '.$today->where('line_id', $line->id)->count().' محادثة، '.$waiting->where('line_id', $line->id)->count().' مستني رد');
            }
        }
        $message->section('مستنيين رد دلوقتي ('.$waiting->count().')');
        if ($waiting->isEmpty()) {
            $message->line('مفيش، كله اترد عليه.');
        }
        foreach ($waiting->take(self::LISTED) as $chat) {
            $minutes = (int) CarbonImmutable::parse((string) $chat->waiting_since)->diffInMinutes($now, true);
            $message->item('من '.LeadReminders::since(max(1, $minutes)).': *'.TeamMessage::plain(self::who($chat)).'*'.($several ? ' · '.$chat->line_name : ''));
        }

        return $message->more($waiting->count() - self::LISTED)->link(rtrim(AcademyUrl::origin($academyId), '/').($sales ? '/crm' : '/whatsapp'))->text();
    }

    /**
     * A linked number dropped: tell its group, at most once an hour. Runs inside the academy's context.
     */
    public function lineDown(string $academyId, object $line, ?CarbonImmutable $now = null): void
    {
        $desk = Inbox::deskOf($line);
        // An academy with the desks links every number on the WhatsApp page; the rest on the sales page.
        $where = $desk === Desks::SALES && ! Desks::on($academyId)
            ? 'المدير يفتح المبيعات ← الإعدادات ← خطوط الواتساب ويربطه من جديد.'
            : 'المدير يفتح صفحة واتساب ← الأرقام والإعدادات ويربطه من جديد.';
        $targets = [];
        if ($desk === Desks::SALES && ($group = $this->groupFor($academyId, $line->department)) !== null) {
            $targets[$group['jid']] = $group;
        }
        $told = Desks::targets($academyId, $desk, Desks::LINE_DOWN);
        $near = array_filter($told, fn (array $t): bool => $desk !== Desks::SALES || $t['person'] || SalesSections::reaches($academyId, $t['jid'], $line->department));
        foreach ($near !== [] || $targets !== [] ? $near : $told as $t) {
            $targets[$t['jid']] ??= ['jid' => $t['jid'], 'label' => null];
        }
        $this->down($academyId, $desk, 'inbox-down:'.$line->id, array_values($targets),
            '*واتساب '.Desks::label($desk)."*\nخط «{$line->name}» اتفصل عن السيستم، ورسائله مش بتتقرا دلوقتي.\n".$where, $now);
    }

    /**
     * A desk's sending number dropped ({@see Desks}): whoever the desks using it chose to hear of
     * a dropped number is told, from the academy's own number, since the desk's own is the one that is down.
     */
    public function senderDown(string $academyId, object $line, ?CarbonImmutable $now = null): void
    {
        $desks = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('send_line_id', $line->id)->pluck('desk')->all();
        $targets = [];
        foreach ($desks as $desk) {
            foreach (Desks::targets($academyId, (string) $desk, Desks::LINE_DOWN) as $t) {
                $targets[$t['jid']] ??= ['jid' => $t['jid'], 'label' => null];
            }
        }
        $names = implode(' و', array_map(fn ($d): string => Desks::label((string) $d), $desks));
        $this->down($academyId, null, 'sender-down:'.$line->id, array_values($targets),
            "*واتساب الأكاديمية*\nرقم التذكيرات «{$line->name}»".($names !== '' ? ' ('.$names.')' : '')." اتفصل عن السيستم.\nالتذكيرات هتخرج من الرقم الرئيسي لحد ما يتربط من جديد من صفحة واتساب ← الأرقام والإعدادات.", $now);
    }

    /**
     * @param  ?string  $desk  the desk whose number sends the word; null = the academy's own number
     * @param  list<array{jid: string, label: ?string}>  $targets
     */
    private function down(string $academyId, ?string $desk, string $subject, array $targets, string $body, ?CarbonImmutable $now): void
    {
        $now ??= CarbonImmutable::now();
        $token = $this->sender->tokenFor($academyId, $desk);
        if ($token === null) {
            return;
        }
        foreach ($targets as $target) {
            $key = $subject.':'.$now->utc()->format('Y-m-d-H').':'.$target['jid'];
            $claimed = DB::table('crm_reminder_log')->insertOrIgnore([
                'academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $target['jid'], 'department' => $target['label'],
                'status' => 'CLAIMED', 'body' => $body, 'created_at' => Inbox::ts($now),
            ]);
            if ($claimed === 0) {
                continue;
            }
            $res = $this->client->sendMessage($token, $target['jid'], $body);
            DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('dedupe_key', $key)
                ->update(['status' => $res['ok'] ? 'SENT' : 'FAILED', 'error' => $res['ok'] ? null : (string) $res['error']]);
        }
    }

    /**
     * Customers who wrote last and are owed an answer, longest wait first, each with its line and
     * the name to call them by.
     */
    public static function waiting(string $academyId, ?string $desk = null): Builder
    {
        return DB::table('crm_chats as c')
            ->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->leftJoin('crm_leads as d', fn ($j) => $j->on('d.id', '=', 'c.lead_id')->whereNull('d.deleted_at'))
            ->where('c.academy_id', $academyId)->whereNull('l.deleted_at')
            ->whereNotNull('c.waiting_since')
            // What was already unanswered when the number was linked is history, not a wait.
            ->whereColumn('c.waiting_since', '>=', 'l.created_at')
            ->when($desk !== null, fn ($q) => $q->where('l.desk', $desk))
            // A colleague is never "a customer waiting". A teacher is one on the sales line only:
            // on supervision's or payments' number the teacher is exactly who is owed an answer.
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhere(fn ($k) => $k->where('c.known_as', '<>', 'STAFF')
                ->where(fn ($t) => $t->where('c.known_as', '<>', 'TEACHER')->orWhere('l.desk', '<>', Desks::SALES))))
            ->orderBy('c.waiting_since')
            ->select([
                'c.id', 'c.line_id', 'c.lead_id', 'c.contact_name', 'c.contact_phone', 'c.known_as', 'c.waiting_since', 'c.last_at',
                'c.alerts', 'c.summary', 'c.stage', 'c.next_step', 'l.name as line_name', 'l.department', 'l.desk', 'l.user_id as line_user_id',
                'd.full_name as lead_name', 'd.assignee_id',
            ]);
    }

    /** Is the desk open at this moment of the academy's clock? */
    public static function open(CarbonImmutable $local, array $settings): bool
    {
        return ($settings['all_day'] ?? false) || self::daytime($local, $settings);
    }

    /** Is it inside the hours the desk set, whether or not it also works outside them? */
    public static function daytime(CarbonImmutable $local, array $settings): bool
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
     * Everyone who hears that this conversation is waiting: the section's group as the sales desk
     * set it up, and the destinations the conversation's desk chose ({@see Desks}). A person who is
     * on the team hears about her own — her line's conversations, her leads — and not her colleagues'.
     *
     * @return list<array{jid: string, label: ?string, desk: string}>
     */
    private function hearers(string $academyId, object $chat): array
    {
        $desk = in_array($chat->desk ?? null, Desks::DESKS, true) ? (string) $chat->desk : Desks::SALES;
        $out = $all = [];
        if ($desk === Desks::SALES && ($group = $this->groupFor($academyId, $chat->department)) !== null) {
            $out[$group['jid']] = $group + ['desk' => $desk];
        }
        $this->targets[$academyId.$desk] ??= Desks::targets($academyId, $desk, Desks::WAITING);
        foreach ($this->targets[$academyId.$desk] as $t) {
            $owners = array_filter([$chat->line_user_id ?? null, $chat->assignee_id ?? null]);
            if ($t['person'] && $t['user_id'] !== null && $owners !== [] && ! in_array($t['user_id'], $owners, true)) {
                continue;
            }
            $all[$t['jid']] ??= ['jid' => $t['jid'], 'label' => null, 'desk' => $desk];
            // A sales group hears about its own section's numbers, not about another's.
            if ($desk !== Desks::SALES || $t['person'] || $this->reaches($academyId, $t['jid'], $chat->department)) {
                $out[$t['jid']] ??= $all[$t['jid']];
            }
        }

        // Better told on another section's group than on none.
        return array_values($out !== [] ? $out : $all);
    }

    /** {@see SalesSections::reaches()}, asked once a sweep for each group and section. */
    private function reaches(string $academyId, string $jid, ?string $section): bool
    {
        return $this->reaches[$academyId.'|'.$jid.'|'.$section] ??= SalesSections::reaches($academyId, $jid, $section);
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

    /**
     * The last thing each of these customers wrote, on one line: whoever holds the phone knows what
     * is asked without opening the chat.
     *
     * @param  list<string>  $chatIds
     * @return array<string, string> chat id → their words
     */
    public static function lastWords(array $chatIds): array
    {
        $kinds = ['audio' => 'رسالة صوتية', 'image' => 'صورة', 'video' => 'فيديو', 'document' => 'ملف', 'sticker' => 'ملصق', 'location' => 'موقع', 'contact' => 'جهة اتصال'];

        return DB::table('crm_chat_messages')->whereIn('chat_id', $chatIds)->where('from_me', false)
            ->selectRaw('distinct on (chat_id) chat_id, kind, body')->orderBy('chat_id')->orderByDesc('sent_at')->orderByDesc('id')->get()
            ->mapWithKeys(function (object $m) use ($kinds): array {
                $body = trim((string) preg_replace('/\s+/u', ' ', (string) $m->body));
                $words = $body !== '' ? Str::limit($body, 140, '…') : ($kinds[$m->kind] ?? null);

                return $words !== null ? [(string) $m->chat_id => $words] : [];
            })->all();
    }

    public static function who(object $chat): string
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
