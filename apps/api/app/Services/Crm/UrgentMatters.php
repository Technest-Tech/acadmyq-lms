<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\ChatLookups;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AcademyUrl;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * متابعة المستعجل: a customer who wants to subscribe or pay, who cannot get into a lesson, or whose
 * trial is about to start with something missing, followed up until somebody deals with it.
 *
 *   raised    the quick reading of the conversation says so ({@see InboxReader}), a couple of
 *             minutes after the customer wrote and got no answer; or the clock does, for a booked
 *             trial that is close with no link in the chat;
 *   told      the sales assistant looks at once and says it on the group, whatever it already said
 *             about that customer today. Where it could not look, the group is told all the same;
 *   reminded  ten minutes later, once, if nothing was done;
 *   owner     half an hour after the group was told: a private message to whoever hears the
 *             review's notes, never a group, and in the daytime only. What the night left
 *             unanswered he hears of in the morning.
 *
 * It ends when the customer is answered (a trial: when its link is sent, or its hour comes), or
 * when somebody says on the group that it is dealt with where we cannot see. At most two messages
 * on the group for one matter. The reminder and the owner's word are the clock's work:
 * no model is asked. Only for a sales desk whose assistant is on; in its trial run they are written
 * in its log and nobody is told. Runs inside the academy's context.
 */
final class UrgentMatters
{
    /** The flag a raised matter puts on its conversation, for the assistant to look at. */
    public const FLAG = 'URGENT';

    public const KINDS = ['SUBSCRIBE', 'CLASS', 'TRIAL'];

    /** A customer's message is read once it has waited this long with no answer. */
    public const WAIT_MINUTES = 2;

    private const REMIND_MINUTES = 10;

    private const OWNER_MINUTES = 30;

    /** The assistant did not get to it (Claude is not reachable, its look broke): told without it. */
    private const LOOK_MINUTES = 6;

    /** The same kind of thing in the same conversation is not raised again sooner than this. */
    private const AGAIN_MINUTES = 60;

    /** Nobody is told of something this old, and a trial is over long before. */
    private const LET_GO_HOURS = 24;

    private const TRIAL_HOURS = 2;

    /** An agreed trial is close when its hour is within this. */
    private const TRIAL_WITHIN = 65;

    /** A booked trial this close whose chat shows no link. */
    private const TRIAL_FROM = 10;

    private const TRIAL_TO = 40;

    /** Where a lesson is held online. */
    private const MEETING = '(meet\.google\.com|zoom\.(us|com)|teams\.(microsoft|live)\.com|webex\.com|whereby\.com|meet\.jit\.si|join\.skype\.com)/';

    private static bool $ready = false;

    public function __construct(private readonly WasenderClient $client, private readonly WhatsAppSender $sender) {}

    /** Is its table there? During a deploy the code runs for a few minutes before the migration does. */
    public static function ready(): bool
    {
        return self::$ready = self::$ready || (DeskAgent::scoped() && Schema::hasTable('crm_urgent_matters'));
    }

    /** Does this academy's sales desk follow urgent matters up? Its assistant does, or nobody. */
    public static function on(string $academyId): bool
    {
        return self::ready() && DeskAgent::state($academyId, Desks::SALES) !== null;
    }

    /** What is open. */
    private static function open(string $academyId): Builder
    {
        return DB::table('crm_urgent_matters')->where('crm_urgent_matters.academy_id', $academyId)->whereNull('crm_urgent_matters.closed_at');
    }

    /**
     * The quick reading says something in this conversation cannot wait.
     *
     * @param  ?CarbonImmutable  $due  a trial's hour; without one that is really close it is no such matter
     * @return bool whether it is a new matter
     */
    public static function raise(string $academyId, object $chat, string $kind, ?string $note, CarbonImmutable $now, ?CarbonImmutable $due = null): bool
    {
        if (! in_array($kind, self::KINDS, true) || ! self::on($academyId)) {
            return false;
        }
        $chat = DB::table('crm_chats')->where('id', $chat->id)->first();
        $waiting = $chat->waiting_since !== null ? CarbonImmutable::parse((string) $chat->waiting_since) : null;
        // Only an unanswered customer waits; a trial with its link sent lacks nothing we can see.
        if ($kind === 'TRIAL'
            ? $due === null || $due->lessThanOrEqualTo($now) || $due->greaterThan($now->addMinutes(self::TRIAL_WITHIN)) || self::linkSent((string) $chat->id, $now->subDay())
            : $waiting === null) {
            return false;
        }
        // Somebody who wants to pay, or stands outside the lesson, comes before a link still to be sent.
        $trial = $kind === 'TRIAL' ? null : DB::table('crm_urgent_matters')->where('chat_id', $chat->id)->whereNull('closed_at')->where('kind', 'TRIAL')->value('id');
        if ($trial !== null) {
            self::close([(string) $trial], 'LET_GO', $now);
            $chat = DB::table('crm_chats')->where('id', $chat->id)->first();
        }
        $since = $kind === 'TRIAL' ? $now : $waiting;
        $again = DB::table('crm_urgent_matters')->where('chat_id', $chat->id)
            ->where(fn ($q) => $q->whereNull('closed_at')
                ->orWhere(fn ($w) => $w->where('kind', $kind)->where(fn ($t) => $t
                    // Answered before anybody had to be told leaves nothing said twice.
                    ->where(fn ($x) => $x->where('raised_at', '>', Inbox::ts($now->subMinutes(self::AGAIN_MINUTES)))
                        ->where(fn ($y) => $y->whereNotNull('told_at')->orWhere('closed_why', '!=', 'DONE')))
                    // The same wait, judged once already.
                    ->when($kind !== 'TRIAL', fn ($x) => $x->orWhere('since', '>=', Inbox::ts($since))))))->exists();
        if ($again) {
            return false;
        }
        DB::table('crm_urgent_matters')->insert([
            'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'chat_id' => $chat->id, 'lead_id' => $chat->lead_id, 'kind' => $kind,
            'note' => $note, 'since' => Inbox::ts($since), 'due_at' => $kind === 'TRIAL' ? Inbox::ts($due) : null, 'raised_at' => Inbox::ts($now),
        ]);
        $flags = json_decode((string) $chat->flags, true) ?: [];
        $flags[self::FLAG] = ['at' => $now->toIso8601String(), 'note' => $note, 'done' => false];
        DB::table('crm_chats')->where('id', $chat->id)->update(['flags' => json_encode((object) $flags), 'flag_at' => Inbox::ts($now)]);

        return true;
    }

    /**
     * Is something urgent waiting for this group's assistant to look at it?
     *
     * @param  array{sections: list<string>, except: list<string>}  $state
     */
    public static function unseen(string $academyId, array $state): bool
    {
        return self::ready() && SalesSections::within(self::open($academyId)->join('crm_leads as l', 'l.id', '=', 'crm_urgent_matters.lead_id')
            ->join('crm_chats as c', 'c.id', '=', 'crm_urgent_matters.chat_id'), $state)
            ->whereNull('crm_urgent_matters.told_at')->whereRaw("(c.flags #>> '{".self::FLAG.",done}') = 'false'")->exists();
    }

    /**
     * The assistant has just told its group about these leads: what is urgent among them is told.
     *
     * @param  list<string>  $leadIds
     * @param  ?string  $jid  null in a trial run, where it is only written down
     */
    public static function told(string $academyId, array $leadIds, ?string $jid, CarbonImmutable $now): void
    {
        if ($leadIds !== [] && self::ready()) {
            self::open($academyId)->whereNull('told_at')->whereIn('lead_id', $leadIds)->update(['told_at' => Inbox::ts($now), 'told_jid' => $jid]);
        }
    }

    /**
     * The assistant looked at these conversations and said nothing of them: it did not find them urgent.
     *
     * @param  list<string>  $chatIds
     */
    public static function judged(string $academyId, array $chatIds, CarbonImmutable $now): void
    {
        if ($chatIds !== [] && self::ready()) {
            self::open($academyId)->whereNull('told_at')->whereIn('chat_id', $chatIds)->where('raised_at', '<=', Inbox::ts($now))
                ->update(['closed_at' => Inbox::ts($now), 'closed_why' => 'NOT_URGENT']);
        }
    }

    /**
     * Somebody on the group says it is dealt with where we cannot see: a phone call, a link sent in
     * the lesson's own group.
     *
     * @return bool whether anything was open
     */
    public static function handled(string $academyId, string $leadId, CarbonImmutable $now): bool
    {
        $ids = self::ready() ? self::open($academyId)->where('lead_id', $leadId)->whereNotNull('told_at')->pluck('id')->all() : [];
        self::close($ids, 'DONE', $now);

        return $ids !== [];
    }

    /**
     * What the group was told of and is not dealt with yet.
     *
     * @return array<string, string> lead → when the group was told
     */
    public static function toldOf(string $academyId): array
    {
        return self::ready() ? self::open($academyId)->whereNotNull('told_at')->whereNotNull('lead_id')->pluck('told_at', 'lead_id')->all() : [];
    }

    /**
     * The conversations a group already hears about from here, so the ordinary "customers waiting"
     * alert does not say it a second time. One the assistant is only about to look at holds that
     * alert back until it has.
     *
     * @return array<string, ?string> conversation → the group that was told; null = in a minute
     */
    public static function followed(string $academyId, CarbonImmutable $now): array
    {
        return self::ready() ? self::open($academyId)->where(fn ($q) => $q->whereNotNull('told_jid')
            ->orWhere(fn ($w) => $w->whereNull('told_at')->where('raised_at', '>', Inbox::ts($now->subMinutes(self::LOOK_MINUTES)))))
            ->pluck('told_jid', 'chat_id')->all() : [];
    }

    /**
     * On the minute: close what was dealt with, raise the trials that are close, remind, and tell
     * the owner.
     *
     * @return int messages sent
     */
    public function follow(string $academyId, CarbonImmutable $now): int
    {
        if (! self::ready()) {
            return 0;
        }
        $states = [];
        foreach (DeskAgent::scopes($academyId, Desks::SALES) as $scope) {
            $states[] = DeskAgent::state($academyId, Desks::SALES, $scope);
        }
        $states = array_values(array_filter($states));
        if ($states !== []) {
            $this->trials($academyId, $now);
        }
        $rows = DB::table('crm_urgent_matters as m')->join('crm_chats as c', 'c.id', '=', 'm.chat_id')->join('crm_inbox_lines as n', 'n.id', '=', 'c.line_id')
            ->leftJoin('crm_leads as l', fn ($j) => $j->on('l.id', '=', 'm.lead_id')->whereNull('l.deleted_at'))
            ->where('m.academy_id', $academyId)->whereNull('m.closed_at')->orderBy('m.raised_at')->limit(100)
            ->get(['m.*', 'c.waiting_since', 'c.contact_name', 'c.contact_phone', 'n.name as line_name', 'n.deleted_at as line_gone',
                'l.id as live_lead', 'l.full_name as lead_name', 'l.department as lead_section', 'n.department as line_section']);
        if ($rows->isEmpty()) {
            return 0;
        }
        $settings = Inbox::settings($academyId);
        $local = $now->setTimezone(Inbox::timezone($academyId));
        $first = $remind = $owner = [];
        foreach ($rows as $m) {
            // The group of the lead's section; of the number's, for somebody who is no lead.
            $section = $m->live_lead !== null ? $m->lead_section : $m->line_section;
            $at = collect($states)->first(fn (array $s): bool => SalesSections::has($s, $section));
            $why = $at === null || $m->line_gone !== null ? 'LET_GO' : $this->ended($m, $now);
            $why ??= match (true) {
                CarbonImmutable::parse((string) $m->raised_at)->lessThanOrEqualTo($now->subHours($m->kind === 'TRIAL' ? self::TRIAL_HOURS : self::LET_GO_HOURS)) => 'LET_GO',
                default => null,
            };
            if ($why !== null) {
                self::close([(string) $m->id], $why, $now);

                continue;
            }
            // Outside a desk's hours nobody is there to be told; it goes on when the desk opens.
            if ($at['blocked'] !== null || ! InboxAlerts::open($local, $settings)) {
                continue;
            }
            // What a trial run only wrote down, nobody heard: once it is live it is told.
            $told = $m->told_at !== null && ($m->told_jid !== null || $at['mode'] === 'DRY') ? CarbonImmutable::parse((string) $m->told_at) : null;
            if ($told === null) {
                // Somebody who is no lead of ours is not in the assistant's list: it is told from here.
                if ($m->live_lead === null || CarbonImmutable::parse((string) $m->raised_at)->lessThanOrEqualTo($now->subMinutes(self::LOOK_MINUTES))) {
                    $first[$at['scope']][] = $m;
                }

                continue;
            }
            if ($m->reminded_at === null && $told->lessThanOrEqualTo($now->subMinutes(self::REMIND_MINUTES))) {
                $remind[$at['scope']][] = $m;
            }
            if ($m->owner_at === null && $told->lessThanOrEqualTo($now->subMinutes(self::OWNER_MINUTES)) && InboxAlerts::daytime($local, $settings)) {
                $owner[$at['mode']][] = $m;
            }
        }
        $byScope = array_column($states, null, 'scope');
        $sent = 0;
        foreach ($first as $scope => $matters) {
            $sent += $this->tell($academyId, $byScope[$scope], $matters, 'FIRST', $now);
        }
        foreach ($remind as $scope => $matters) {
            $sent += $this->tell($academyId, $byScope[$scope], $matters, 'REMINDER', $now);
        }

        return $sent + $this->tellOwner($academyId, $owner['LIVE'] ?? [], $now);
    }

    /** Has what it waited on been done, or passed? */
    private function ended(object $m, CarbonImmutable $now): ?string
    {
        $since = CarbonImmutable::parse((string) $m->since);
        if ($m->kind !== 'TRIAL') {
            // Answered, or said to need no answer; what the customer wrote after that is a wait of its own.
            return $m->waiting_since === null || CarbonImmutable::parse((string) $m->waiting_since)->greaterThan($since) ? 'DONE' : null;
        }
        if (self::linkSent((string) $m->chat_id, $since)) {
            return 'DONE';
        }
        $trials = $m->live_lead === null ? collect() : DB::table('trials')->where('lead_id', $m->live_lead)->whereNull('deleted_at')
            ->where('scheduled_at_utc', '>', Inbox::ts($now->subDay()))->get(['status', 'scheduled_at_utc', 'updated_at']);

        return match (true) {
            // Its hour came. Whoever stands outside then says so, and that is a matter of its own.
            $m->due_at !== null && CarbonImmutable::parse((string) $m->due_at)->lessThanOrEqualTo($now) => 'LET_GO',
            // It started, or it is off.
            $trials->contains(fn (object $t): bool => $t->status === 'CANCELLED'
                ? CarbonImmutable::parse((string) $t->updated_at)->greaterThanOrEqualTo($since)
                : CarbonImmutable::parse((string) $t->scheduled_at_utc)->lessThanOrEqualTo($now)) => 'LET_GO',
            default => null,
        };
    }

    /** Did we write a lesson's link in this conversation since then? A bill's or our site's is not one. */
    private static function linkSent(string $chatId, CarbonImmutable $since): bool
    {
        return DB::table('crm_chat_messages')->where('chat_id', $chatId)->where('from_me', true)->where('sent_at', '>=', Inbox::ts($since))
            ->whereRaw('body ~* ?', [self::MEETING])->exists();
    }

    /** Booked trials that are close, with a conversation we read and no link in it since they were booked. */
    private function trials(string $academyId, CarbonImmutable $now): void
    {
        $close = DB::table('trials as t')->join('crm_chats as c', 'c.lead_id', '=', 't.lead_id')->join('crm_inbox_lines as n', 'n.id', '=', 'c.line_id')
            ->where('t.academy_id', $academyId)->whereNull('t.deleted_at')->where('t.status', 'SCHEDULED')
            ->whereBetween('t.scheduled_at_utc', [Inbox::ts($now->addMinutes(self::TRIAL_FROM)), Inbox::ts($now->addMinutes(self::TRIAL_TO))])
            ->whereNull('n.deleted_at')->where('n.desk', Desks::SALES)->where('n.status', 'CONNECTED')
            ->orderBy('t.scheduled_at_utc')->limit(20)->get(['c.id', 't.id as trial', 't.scheduled_at_utc', 't.created_at']);
        foreach ($close as $t) {
            // Once for a trial, however it ended; and a link given while it was being agreed counts.
            $booked = CarbonImmutable::parse((string) $t->created_at)->subHours(self::TRIAL_HOURS);
            if (self::linkSent((string) $t->id, $booked) || DB::table('crm_urgent_matters')->where('chat_id', $t->id)->where('kind', 'TRIAL')
                ->where('raised_at', '>=', Inbox::ts(CarbonImmutable::parse((string) $t->scheduled_at_utc)->subMinutes(self::TRIAL_TO)))->exists()) {
                continue;
            }
            $due = CarbonImmutable::parse((string) $t->scheduled_at_utc);
            self::raise($academyId, $t, 'TRIAL', "الحصة التجريبية الساعة {$due->setTimezone(Inbox::timezone($academyId))->format('H:i')} ومفيش رابط ظاهر في المحادثة", $now, $due);
        }
    }

    /**
     * Said on the group by the clock: the first word when the assistant could not have it, and the
     * one reminder.
     *
     * @param  array<string, mixed>  $state
     * @param  list<object>  $matters
     * @param  'FIRST'|'REMINDER'  $step
     */
    private function tell(string $academyId, array $state, array $matters, string $step, CarbonImmutable $now): int
    {
        $lines = [$step === 'FIRST' ? '*محتاج حد دلوقتي*' : '*تذكير: لسه محتاج حد*'];
        foreach ($matters as $m) {
            array_push($lines, ...self::lines($m, $now));
        }
        $lines[] = '';
        $lines[] = 'اللي ماسك الرقم دلوقتي يتابعها.';
        $text = implode("\n", $lines);
        $dry = $state['mode'] === 'DRY';
        $sent = $dry ? ['ok' => true] : $this->client->sendMessage((string) $state['token'], (string) $state['group_jid'], $text);
        // A group that cannot be reached is tried again every minute: written down twice an hour.
        if ($sent['ok'] || $now->minute % 30 === 0) {
            DB::table('crm_agent_actions')->insert([
                'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'desk' => Desks::SALES, 'scope' => $state['scope'], 'kind' => 'SAY',
                'status' => $dry ? 'DRY' : ($sent['ok'] ? 'DONE' : 'FAILED'),
                'lead_ids' => json_encode(array_values(array_filter(array_map(fn (object $m): ?string => $m->live_lead, $matters)))), 'user_ids' => '[]',
                'payload' => json_encode(['urgent' => $step]), 'text' => $text, 'wa_id' => $sent['message_id'] ?? null, 'created_at' => Inbox::ts($now),
            ]);
        }
        if (! $sent['ok']) {
            return 0;
        }
        $ids = array_map(fn (object $m): string => (string) $m->id, $matters);
        DB::table('crm_urgent_matters')->whereIn('id', $ids)
            ->update($step === 'FIRST'
                ? ['told_at' => Inbox::ts($now), 'told_jid' => $dry ? null : $state['group_jid'], 'reminded_at' => null, 'owner_at' => null]
                : ['reminded_at' => Inbox::ts($now)]);
        if ($step === 'FIRST') {
            // Told: the assistant has nothing left to look at in them.
            DB::statement("update crm_chats set flags = jsonb_set(flags, '{".self::FLAG.",done}', 'true'), flag_at = case when exists (
                select 1 from jsonb_each(flags) f where f.key <> '".self::FLAG."' and coalesce(f.value ->> 'done', 'false') <> 'true') then flag_at end
                where id in (select chat_id from crm_urgent_matters where id in (".implode(',', array_fill(0, count($ids), '?')).")) and jsonb_exists(flags, '".self::FLAG."')", $ids);
        }

        return $dry ? 0 : 1;
    }

    /**
     * The owner's own word, privately: whoever hears the review's notes ({@see Desks::WATCH}) and is
     * a person. With nobody there it stays unsaid, and is said if he adds himself while it still waits.
     *
     * @param  list<object>  $matters
     */
    private function tellOwner(string $academyId, array $matters, CarbonImmutable $now): int
    {
        if ($matters === []) {
            return 0;
        }
        $people = self::owners($academyId);
        $token = $people === [] ? null : $this->sender->tokenFor($academyId, Desks::SALES);
        if ($token === null) {
            return 0;
        }
        $lines = ['*مستعجل ولسه محدش اتصرف*'];
        foreach ($matters as $m) {
            array_push($lines, ...self::lines($m, $now));
        }
        $zone = Inbox::timezone($academyId);
        $told = collect($matters)->map(fn (object $m): string => CarbonImmutable::parse((string) $m->told_at)->setTimezone($zone)->format('H:i'))->unique()->implode('، ');
        array_push($lines, '', "الجروب اتبلّغ الساعة {$told}".(collect($matters)->every(fn (object $m): bool => $m->reminded_at !== null) ? ' واتفكّر بعدها.' : '.'), rtrim(AcademyUrl::origin($academyId), '/').'/crm');
        $text = implode("\n", $lines);
        $sent = 0;
        foreach ($people as $person) {
            $key = 'urgent-owner:'.sha1(implode(',', array_map(fn (object $m): string => (string) $m->id, $matters))).':'.$person['jid'];
            if (DB::table('crm_reminder_log')->insertOrIgnore(['academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $person['jid'], 'status' => 'CLAIMED',
                'body' => $text, 'leads' => count($matters), 'created_at' => Inbox::ts($now)]) === 0) {
                continue;
            }
            $res = $this->client->sendMessage($token, $person['jid'], $text);
            DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('dedupe_key', $key)
                ->update(['status' => $res['ok'] ? 'SENT' : 'FAILED', 'error' => $res['ok'] ? null : (string) $res['error']]);
            $sent += $res['ok'] ? 1 : 0;
        }
        // Tried once for everybody: a private number that cannot be reached does not ring every minute.
        DB::table('crm_urgent_matters')->whereIn('id', array_map(fn (object $m): string => (string) $m->id, $matters))->update(['owner_at' => Inbox::ts($now)]);

        return $sent;
    }

    /**
     * Who is told privately when half an hour has gone by.
     *
     * @return list<array{jid: string, name: string}>
     */
    public static function owners(string $academyId): array
    {
        return array_values(array_filter(Desks::targets($academyId, Desks::SALES, Desks::WATCH), fn (array $t): bool => $t['person']));
    }

    /** @return list<string> */
    private static function lines(object $m, CarbonImmutable $now): array
    {
        $who = trim((string) ($m->lead_name ?? $m->contact_name ?? $m->contact_phone ?? 'رقم غير معروف'));
        $since = $m->kind === 'TRIAL' ? '' : ' · من '.LeadReminders::since(max(1, (int) CarbonImmutable::parse((string) $m->since)->diffInMinutes($now, true)));
        $what = $m->note ?? ['SUBSCRIBE' => 'عايز يشترك', 'CLASS' => 'مش عارف يدخل الحصة', 'TRIAL' => 'حصة تجريبية قربت وناقصها حاجة'][$m->kind];

        return ['', "• {$who}{$since} · {$m->line_name}", '   '.ChatLookups::scrub($what)];
    }

    /** @param list<string> $ids */
    private static function close(array $ids, string $why, CarbonImmutable $now): void
    {
        DB::table('crm_urgent_matters')->whereIn('id', $ids)->update(['closed_at' => Inbox::ts($now), 'closed_why' => $why]);
        // What is dealt with needs no look either.
        foreach (DB::table('crm_chats')->whereIn('id', DB::table('crm_urgent_matters')->whereIn('id', $ids)->pluck('chat_id'))->get(['id', 'flags', 'flag_at']) as $chat) {
            $flags = json_decode((string) $chat->flags, true) ?: [];
            if (! isset($flags[self::FLAG]) || ($flags[self::FLAG]['done'] ?? false)) {
                continue;
            }
            $flags[self::FLAG]['done'] = true;
            $left = array_filter($flags, fn (array $f): bool => ! ($f['done'] ?? false)) !== [];
            DB::table('crm_chats')->where('id', $chat->id)->update(['flags' => json_encode((object) $flags), 'flag_at' => $left ? $chat->flag_at : null]);
        }
    }
}
