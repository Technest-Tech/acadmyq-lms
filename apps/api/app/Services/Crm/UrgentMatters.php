<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Ai\OwnerAutomation;
use App\Services\Whatsapp\ChatLookups;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\TeamMessage;
use App\Services\Whatsapp\TeamVoice;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AcademyUrl;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * متابعة المستعجل: a customer who wants to subscribe or pay, who cannot get into a lesson, who has
 * answered us while a trial or a payment is being arranged, or whose trial is about to start with
 * something missing; and a promise of ours nobody kept. Followed up until somebody deals with it:
 * while the ball is on our side the clock runs, and what stops it is the customer's own chat.
 *
 *   raised    the quick reading of the conversation says so ({@see InboxReader}), a couple of
 *             minutes after the customer wrote and got no answer, or ten after we promised
 *             something; or the clock does, for a booked trial that is close with no link in the chat;
 *   told      the sales assistant looks at once and says it on the group, whatever it already said
 *             about that customer today. Where it could not look, the group is told all the same;
 *   reminded  ten minutes later, once, if nothing was done;
 *   owner     half an hour after the group was told: a private message to whoever chose to hear it
 *             ({@see Desks::URGENT}), never a group, and in the daytime only. What the night left
 *             unanswered he hears of in the morning;
 *   again     from then on the group is reminded every half hour, in the daytime, everything still
 *             open in one message.
 *
 * Where the owner's academy has the graded follow-up ({@see OwnerAutomation::feature} `ladder`,
 * Ahmed 2026-12-28) the same request is not said over and over: the reminder after ten minutes asks
 * who has the matter and what is in the way, and once the owner has heard, the group is reminded
 * three times at most, an hour, then two, then four apart ({@see LADDER}). After that the matter
 * stays open on the lists and in the morning's word to the owner until it is dealt with or let go.
 * One sweep at a time tells: a second worker on the same minute finds the academy's follow-up taken.
 *
 * It ends when the customer is answered (a trial: when its link is sent, or its hour comes; a
 * promise: when a later reading no longer finds it open, or the link it was is sent), or when
 * somebody says on the group that it is dealt with where we cannot see. A bare "done" there ends
 * nothing.
 *
 * The owner also hears, in the daytime, of an ordinary wait that reached the desk's second alert
 * ({@see InboxAlerts} tells the group), and once each morning of everything still open.
 *
 * The reminders and the owner's word are the clock's work: no model is asked. Only for a sales desk
 * whose assistant is on; in its trial run they are written in its log and nobody is told. Runs
 * inside the academy's context.
 */
final class UrgentMatters
{
    /** The flag a raised matter puts on its conversation, for the assistant to look at. */
    public const FLAG = 'URGENT';

    /** What the reading may call urgent. All but a trial are a customer's unanswered message. */
    public const KINDS = ['SUBSCRIBE', 'CLASS', 'ARRANGING', 'TRIAL'];

    /** Something we said we would send or do, and did not. */
    public const PROMISE = 'PROMISE';

    /** A customer's message is read once it has waited this long with no answer. */
    public const WAIT_MINUTES = 2;

    private const REMIND_MINUTES = 10;

    private const OWNER_MINUTES = 30;

    /** Between two reminders on the group once the owner has been told. */
    private const REPEAT_MINUTES = 30;

    /** With the graded follow-up: minutes between the owner hearing and each later reminder on the group. */
    private const LADDER = [60, 120, 240];

    /** A promise younger than this is still being kept. */
    private const PROMISE_MINUTES = 10;

    /** What is still open in the morning, missed at its hour, is still told this long after. */
    private const MORNING_MINUTES = 60;

    /** Names listed in one message to the owner; the rest is a count. */
    private const LISTED = 12;

    /** The assistant did not get to it (Claude is not reachable, its look broke): told without it. */
    private const LOOK_MINUTES = 6;

    /** The same kind of thing in the same conversation is not raised again sooner than this. */
    private const AGAIN_MINUTES = 60;

    /** But each answer to a question of ours is another thing to act on: only a quick exchange is spared. */
    private const ANSWER_AGAIN_MINUTES = 10;

    /** Nobody is told of something this old, and a trial is over long before. */
    public const LET_GO_HOURS = 24;

    private const TRIAL_HOURS = 2;

    /** An agreed trial is close when its hour is within this. */
    private const TRIAL_WITHIN = 65;

    /** A booked trial this close whose chat shows no link. */
    private const TRIAL_FROM = 10;

    private const TRIAL_TO = 40;

    /** Where a lesson is held online. */
    private const MEETING = '(meet\.google\.com|zoom\.(us|com)|teams\.(microsoft|live)\.com|webex\.com|whereby\.com|meet\.jit\.si|join\.skype\.com)/';

    /** What is said of a matter the reading left no note on. */
    private const WHAT = [
        'SUBSCRIBE' => 'عايز يشترك', 'CLASS' => 'مش عارف يدخل الحصة', 'ARRANGING' => 'رد علينا واحنا بنرتب معاه، لازم حد يشوفه',
        'TRIAL' => 'حصة تجريبية قربت وناقصها حاجة', self::PROMISE => 'وعدناه بحاجة ولسه متعملتش',
    ];

    private static bool $ready = false;

    private static bool $counted = false;

    public function __construct(private readonly WasenderClient $client, private readonly WhatsAppSender $sender) {}

    /** Is its table there? During a deploy the code runs for a few minutes before the migration does. */
    public static function ready(): bool
    {
        return self::$ready = self::$ready || (DeskAgent::scoped() && Schema::hasTable('crm_urgent_matters'));
    }

    /** Has the table what the graded follow-up counts with? The code is live minutes before the migration. */
    private static function graded(string $academyId): bool
    {
        return OwnerAutomation::feature($academyId, 'ladder')
            && (self::$counted = self::$counted || Schema::hasColumn('crm_urgent_matters', 'again_count'));
    }

    /** Does this academy's sales desk follow urgent matters up? Its assistant does, or nobody. */
    public static function on(string $academyId): bool
    {
        return self::ready() && DeskAgent::state($academyId, Desks::SALES) !== null;
    }

    /** And does it tell people, or is it only on trial? In a trial run the ordinary alerts stay as they are. */
    public static function live(string $academyId): bool
    {
        return self::ready() && (DeskAgent::state($academyId, Desks::SALES)['mode'] ?? null) === 'LIVE';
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
        // Somebody who wants to pay, or stands outside the lesson, comes before a link still to be
        // sent, and a trial that is close before anything else we promised.
        $open = DB::table('crm_urgent_matters')->where('chat_id', $chat->id)->whereNull('closed_at')->first(['id', 'kind', 'link']);
        $less = $open !== null && ($kind === 'TRIAL' ? $open->kind === self::PROMISE && ! $open->link : in_array($open->kind, ['TRIAL', self::PROMISE], true)) ? $open : null;
        $since = $kind === 'TRIAL' ? $now : $waiting;
        $again = DB::table('crm_urgent_matters')->where('chat_id', $chat->id)->when($less !== null, fn ($q) => $q->where('id', '!=', $less->id))
            ->where(fn ($q) => $q->whereNull('closed_at')
                ->orWhere(fn ($w) => $w->where('kind', $kind)->where(fn ($t) => $t
                    // Answered before anybody had to be told leaves nothing said twice.
                    ->where(fn ($x) => $x->where('raised_at', '>', Inbox::ts($now->subMinutes($kind === 'ARRANGING' ? self::ANSWER_AGAIN_MINUTES : self::AGAIN_MINUTES)))
                        ->where(fn ($y) => $y->whereNotNull('told_at')->orWhere('closed_why', '!=', 'DONE')))
                    // The same wait, judged once already.
                    ->when($kind !== 'TRIAL', fn ($x) => $x->orWhere('since', '>=', Inbox::ts($since))))))->exists();
        if ($again) {
            return false;
        }
        if ($less !== null) {
            // A promise is not forgotten for it: the next reading finds it again if it is still open.
            self::close([(string) $less->id], $less->kind === self::PROMISE ? 'REPLACED' : 'LET_GO', $now);
            $chat = DB::table('crm_chats')->where('id', $chat->id)->first();
        }
        DB::table('crm_urgent_matters')->insert([
            'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'chat_id' => $chat->id, 'lead_id' => $chat->lead_id, 'kind' => $kind,
            'note' => $note, 'since' => Inbox::ts($since), 'due_at' => $kind === 'TRIAL' ? Inbox::ts($due) : null, 'raised_at' => Inbox::ts($now),
        ]);
        self::flag($chat, $note, $now);

        return true;
    }

    /**
     * The quick reading finds something we said we would do, and nothing after it that shows it done.
     * Nobody is told before it is ten minutes old: they may be doing it right now.
     *
     * @param  bool  $link  what was promised is the lesson's link
     * @param  CarbonImmutable  $since  our message that promised it
     * @return bool whether it is a new matter
     */
    public static function promised(string $academyId, object $chat, ?string $note, bool $link, CarbonImmutable $since, CarbonImmutable $now): bool
    {
        if ($since->lessThanOrEqualTo($now->subHours(self::LET_GO_HOURS)) || ! self::on($academyId)) {
            return false;
        }
        $from = $now->max($since->addMinutes(self::PROMISE_MINUTES));
        $mine = fn () => DB::table('crm_urgent_matters')->where('chat_id', $chat->id);
        $open = $mine()->whereNull('closed_at')->first();
        if ($open !== null) {
            // The same one, or another made after it: one clock runs, from the first.
            if ($open->kind === self::PROMISE) {
                $mine()->where('id', $open->id)->update([
                    'note' => $note ?? $open->note, 'link' => $link, 'since' => Inbox::ts($since->max(CarbonImmutable::parse((string) $open->since))),
                    ...($open->told_at === null ? ['raised_at' => Inbox::ts($from)] : []),
                ]);
            }

            return false;
        }
        // Dealt with already: kept, let go, or said on the group to be done where we cannot see.
        if (($link && self::linkSent((string) $chat->id, $since))
            || $mine()->where('kind', self::PROMISE)->where('closed_why', '!=', 'REPLACED')->where('closed_at', '>=', Inbox::ts($since))->exists()) {
            return false;
        }
        DB::table('crm_urgent_matters')->insert([
            'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'chat_id' => $chat->id, 'lead_id' => DB::table('crm_chats')->where('id', $chat->id)->value('lead_id'),
            'kind' => self::PROMISE, 'note' => $note, 'link' => $link, 'since' => Inbox::ts($since), 'raised_at' => Inbox::ts($from),
        ]);

        return true;
    }

    /** The reading finds nothing of ours left undone in this conversation. */
    public static function kept(string $chatId, CarbonImmutable $now): void
    {
        if (self::ready()) {
            self::close(DB::table('crm_urgent_matters')->where('chat_id', $chatId)->whereNull('closed_at')->where('kind', self::PROMISE)->pluck('id')->all(), 'DONE', $now);
        }
    }

    /** Ask the assistant to look at this conversation now. */
    private static function flag(object $chat, ?string $note, CarbonImmutable $now): void
    {
        $flags = json_decode((string) $chat->flags, true) ?: [];
        $flags[self::FLAG] = ['at' => $now->toIso8601String(), 'note' => $note, 'done' => false];
        DB::table('crm_chats')->where('id', $chat->id)->update(['flags' => json_encode((object) $flags), 'flag_at' => Inbox::ts($now)]);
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
    public static function handled(string $academyId, string $leadId, CarbonImmutable $now, ?object $said = null): bool
    {
        $ids = self::ready() ? self::open($academyId)->where('lead_id', $leadId)->whereNotNull('told_at')->pluck('id')->all() : [];
        self::close($ids, 'DONE', $now);
        // What they said is the proof it was closed on: kept with the matter.
        if ($ids !== [] && $said !== null && self::graded($academyId)) {
            DB::table('crm_urgent_matters')->whereIn('id', $ids)->update([
                'closed_ref' => mb_substr((string) ($said->wa_id ?? ''), 0, 120) ?: null,
                'closed_note' => mb_substr(ChatLookups::scrub((string) ($said->text ?? '')), 0, 500) ?: null,
            ]);
        }

        return $ids !== [];
    }

    /**
     * Conversations that still show a wait, of which somebody said that it is dealt with where we
     * cannot see. Nobody is reminded of them until the customer writes again.
     *
     * @return list<string>
     */
    public static function outOfSight(string $academyId): array
    {
        return self::ready() ? DB::table('crm_urgent_matters as m')->join('crm_chats as c', 'c.id', '=', 'm.chat_id')->where('m.academy_id', $academyId)
            ->where('m.closed_why', 'DONE')->whereNotIn('m.kind', ['TRIAL', self::PROMISE])
            ->whereColumn('m.since', '>=', 'c.waiting_since')->whereColumn('m.closed_at', '>=', 'c.last_in_at')->distinct()->pluck('m.chat_id')->all() : [];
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
     * alert back until it has. A promise in a conversation nobody could read since says nothing of
     * what the customer wrote after it: that is left to the alert.
     *
     * @return array<string, ?string> conversation → the group that was told; null = in a minute
     */
    public static function followed(string $academyId, CarbonImmutable $now): array
    {
        return self::ready() ? self::open($academyId)->join('crm_chats as c', 'c.id', '=', 'crm_urgent_matters.chat_id')
            ->where(fn ($q) => $q->where('kind', '!=', self::PROMISE)->orWhereColumn('c.read_upto', '>=', 'c.last_at'))
            ->where(fn ($q) => $q->whereNotNull('told_jid')->orWhere(fn ($w) => $w->whereNull('told_at')
                ->where('raised_at', '>', Inbox::ts($now->subMinutes(self::LOOK_MINUTES)))->where('raised_at', '<=', Inbox::ts($now))))
            ->pluck('told_jid', 'chat_id')->all() : [];
    }

    /**
     * On the minute: close what was dealt with, raise the trials that are close, remind, and tell
     * the owner; of the ordinary waits too.
     *
     * @return int messages sent
     */
    public function follow(string $academyId, CarbonImmutable $now): int
    {
        if (! self::ready()) {
            return 0;
        }
        $graded = self::graded($academyId);
        // Two workers on the same minute: the second leaves it to the first. Held until this
        // academy's transaction ends, so nothing is said twice.
        if ($graded && ! DB::selectOne('select pg_try_advisory_xact_lock(hashtext(?)) as ok', ['urgent-follow:'.$academyId])->ok) {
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
            ->get(['m.*', 'c.waiting_since', 'c.last_out_at', 'c.read_upto', 'c.flags', 'c.contact_name', 'c.contact_phone',
                'n.name as line_name', 'n.deleted_at as line_gone', 'n.status as line_status',
                'l.id as live_lead', 'l.full_name as lead_name', 'l.department as lead_section', 'n.department as line_section']);
        $live = $states !== [] && self::live($academyId);
        if ($rows->isEmpty() && ! $live) {
            return 0;
        }
        $settings = Inbox::settings($academyId);
        $local = $now->setTimezone(Inbox::timezone($academyId));
        $day = InboxAlerts::daytime($local, $settings);
        $alone = self::owners($academyId) === [];
        $first = $remind = $past = $due = $owner = $still = [];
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
            $raised = CarbonImmutable::parse((string) $m->raised_at);
            // Outside a desk's hours nobody is there to be told; it goes on when the desk opens. And
            // a promise waits while they are writing: what they wrote since may be the thing itself.
            if ($at['blocked'] !== null || ! InboxAlerts::open($local, $settings) || $raised->greaterThan($now) || self::writing($m)) {
                continue;
            }
            // What a trial run only wrote down, nobody heard: once it is live it is told.
            $told = $m->told_at !== null && ($m->told_jid !== null || $at['mode'] === 'DRY') ? CarbonImmutable::parse((string) $m->told_at) : null;
            $looked = $raised->lessThanOrEqualTo($now->subMinutes(self::LOOK_MINUTES));
            if ($told !== null || $looked) {
                $still[] = $m;
            }
            if ($told === null) {
                // Somebody who is no lead of ours is not in the assistant's list: it is told from here.
                if ($m->live_lead === null || $looked) {
                    $first[$at['scope']][] = $m;
                } elseif ($m->kind === self::PROMISE && ! self::flagged($m, $raised)) {
                    self::flag((object) ['id' => $m->chat_id, 'flags' => $m->flags], 'we promised something and it is not done: '.($m->note ?? self::WHAT[self::PROMISE]), $now);
                }

                continue;
            }
            if ($m->reminded_at === null && $told->lessThanOrEqualTo($now->subMinutes(self::REMIND_MINUTES))) {
                $remind[$at['scope']][] = $m;
            }
            if (! $day || $told->greaterThan($now->subMinutes(self::OWNER_MINUTES))) {
                continue;
            }
            if ($m->owner_at === null) {
                $owner[$at['mode']][] = $m;
            }
            // From here on every half hour. A number that dropped shows us no answer: it waits.
            if (($m->owner_at !== null || $alone || $at['mode'] === 'DRY') && $m->line_status === 'CONNECTED') {
                // Graded: a few times, further and further apart, and then it only stays on the lists.
                $gap = $graded ? (self::LADDER[(int) ($m->again_count ?? 0)] ?? null) : self::REPEAT_MINUTES;
                if ($gap === null) {
                    continue;
                }
                $past[$at['scope']][] = $m;
                $last = CarbonImmutable::parse((string) ($m->again_at ?? $m->owner_at ?? $told->addMinutes(self::OWNER_MINUTES)));
                $due[$at['scope']] = ($due[$at['scope']] ?? false) || $last->lessThanOrEqualTo($now->subMinutes($gap));
            }
        }
        $byScope = array_column($states, null, 'scope');
        $sent = 0;
        $listed = [];
        if ($live && $day) {
            [$sent, $listed] = $this->morning($academyId, $still, $settings, $local, $now);
            $sent += $this->tellWaits($academyId, $settings, $now);
        }
        foreach ($first as $scope => $matters) {
            $sent += $this->tell($academyId, $byScope[$scope], $matters, 'FIRST', $now);
        }
        foreach ($byScope as $scope => $state) {
            if ($graded) {
                // Two different things to say, so two messages: who has it, and what is still open
                // after the owner heard.
                foreach (['ASK' => $remind[$scope] ?? [], 'STILL' => ($due[$scope] ?? false) ? $past[$scope] : []] as $step => $matters) {
                    $sent += $matters !== [] ? $this->tell($academyId, $state, array_values($matters), $step, $now) : 0;
                }

                continue;
            }
            // One message for a group: what is due brings along all it has been reminded of before.
            $matters = array_values(array_column([...($remind[$scope] ?? []), ...(($due[$scope] ?? false) ? $past[$scope] : [])], null, 'id'));
            $sent += $matters !== [] ? $this->tell($academyId, $state, $matters, 'REMINDER', $now) : 0;
        }

        return $sent + $this->tellOwner($academyId, array_values(array_filter($owner['LIVE'] ?? [], fn (object $m): bool => ! in_array((string) $m->id, $listed, true))), $now);
    }

    /** Has the academy written in this conversation since it was last read? Only a promise asks. */
    private static function writing(object $m): bool
    {
        return $m->kind === self::PROMISE && $m->last_out_at !== null
            && ($m->read_upto === null || CarbonImmutable::parse((string) $m->last_out_at)->greaterThan(CarbonImmutable::parse((string) $m->read_upto)));
    }

    /** Was the assistant asked to look at it since it came up? */
    private static function flagged(object $m, CarbonImmutable $raised): bool
    {
        $at = (json_decode((string) $m->flags, true) ?: [])[self::FLAG]['at'] ?? null;

        return $at !== null && CarbonImmutable::parse((string) $at)->greaterThanOrEqualTo($raised->startOfSecond());
    }

    /** Has what it waited on been done, or passed? */
    private function ended(object $m, CarbonImmutable $now): ?string
    {
        $since = CarbonImmutable::parse((string) $m->since);
        if ($m->kind === self::PROMISE) {
            // Anything but a link only the next reading can tell ({@see kept}).
            return $m->link && self::linkSent((string) $m->chat_id, $since) ? 'DONE' : null;
        }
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
     * reminders.
     *
     * @param  array<string, mixed>  $state
     * @param  list<object>  $matters
     * @param  'FIRST'|'REMINDER'|'ASK'|'STILL'  $step
     */
    private function tell(string $academyId, array $state, array $matters, string $step, CarbonImmutable $now): int
    {
        $text = in_array($step, ['ASK', 'STILL'], true) || self::graded($academyId)
            ? self::gradedText($academyId, $state, $matters, $step, $now)
            : (function () use ($academyId, $state, $matters, $step, $now): string {
                $message = new TeamMessage($step === 'FIRST' ? 'مستعجل: محتاج تصرف دلوقتي' : 'تذكير: مستعجل ولسه مفتوح', [$state['label'] ?? null], $now->setTimezone(Inbox::timezone($academyId)));
                foreach ($matters as $m) {
                    self::entry($message, $m, $now);
                }

                return $message->ask('اللي ماسك الرقم دلوقتي يتابع ويرد في الشات نفسه.')->text();
            })();
        $dry = $state['mode'] === 'DRY';
        $sent = $dry ? ['ok' => true] : $this->client->sendMessage((string) $state['token'], (string) $state['group_jid'], $text);
        // A group that cannot be reached is tried again every minute: written down twice an hour.
        if ($sent['ok'] || $now->minute % 30 === 0) {
            DB::table('crm_agent_actions')->insert([
                'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'desk' => Desks::SALES, 'scope' => $state['scope'], 'kind' => 'SAY',
                'status' => $dry ? 'DRY' : ($sent['ok'] ? 'DONE' : 'FAILED'),
                'lead_ids' => json_encode(array_values(array_filter(array_map(fn (object $m): ?string => $m->live_lead, $matters)))), 'user_ids' => '[]',
                'payload' => json_encode(['urgent' => $step === 'FIRST' ? 'FIRST' : 'REMINDER'] + ($step === 'FIRST' || $step === 'REMINDER' ? [] : ['step' => $step])),
                'text' => $text, 'wa_id' => $sent['message_id'] ?? null, 'created_at' => Inbox::ts($now),
            ]);
        }
        if (! $sent['ok']) {
            return 0;
        }
        $ids = array_map(fn (object $m): string => (string) $m->id, $matters);
        $open = fn () => DB::table('crm_urgent_matters')->whereIn('id', $ids);
        if ($step === 'FIRST') {
            $open()->update(['told_at' => Inbox::ts($now), 'told_jid' => $dry ? null : $state['group_jid'], 'reminded_at' => null, 'again_at' => null]
                + (self::graded($academyId) ? ['again_count' => 0] : []));
        } elseif ($step === 'ASK') {
            $open()->whereNull('reminded_at')->update(['reminded_at' => Inbox::ts($now)]);
        } elseif ($step === 'STILL') {
            $open()->update(['again_at' => Inbox::ts($now), 'again_count' => DB::raw('again_count + 1')]);
        } else {
            $open()->whereNull('reminded_at')->update(['reminded_at' => Inbox::ts($now)]);
            $open()->where('told_at', '<=', Inbox::ts($now->subMinutes(self::OWNER_MINUTES)))->update(['again_at' => Inbox::ts($now)]);
        }
        if ($step === 'FIRST') {
            // Told: the assistant has nothing left to look at in them.
            DB::statement("update crm_chats set flags = jsonb_set(flags, '{".self::FLAG.",done}', 'true'), flag_at = case when exists (
                select 1 from jsonb_each(flags) f where f.key <> '".self::FLAG."' and coalesce(f.value ->> 'done', 'false') <> 'true') then flag_at end
                where id in (select chat_id from crm_urgent_matters where id in (".implode(',', array_fill(0, count($ids), '?')).")) and jsonb_exists(flags, '".self::FLAG."')", $ids);
        }

        return $dry ? 0 : 1;
    }

    /**
     * The graded follow-up's words. One matter is a few plain lines, the fact first; several are a
     * list. Each step says something the one before did not: what is needed, then who has it and
     * what is in the way, then that the owner knows and what would settle it.
     *
     * @param  array<string, mixed>  $state
     * @param  list<object>  $matters
     * @param  'FIRST'|'ASK'|'STILL'|'REMINDER'  $step
     */
    private static function gradedText(string $academyId, array $state, array $matters, string $step, CarbonImmutable $now): string
    {
        $step = $step === 'REMINDER' ? 'ASK' : $step;
        if (count($matters) === 1) {
            $m = $matters[0];
            $who = '*'.TeamMessage::plain((string) ($m->lead_name ?? $m->contact_name ?? $m->contact_phone ?? 'رقم غير معروف')).'*';
            $what = rtrim(ChatLookups::scrub($m->note ?? self::WHAT[$m->kind]), " .\u{060C}");
            $since = LeadReminders::since(max(1, (int) CarbonImmutable::parse((string) $m->since)->diffInMinutes($now, true)));
            $wait = $m->kind === 'TRIAL' ? '' : ($m->kind === self::PROMISE ? " الوعد من {$since}." : " مستني من {$since}.");
            $about = $m->kind === self::PROMISE ? 'بخصوص' : 'العميل';

            return implode("\n", match ($step) {
                'FIRST' => ["{$about} {$who}: {$what}.{$wait}", "على رقم {$m->line_name}. المطلوب حد يتابعه دلوقتي ويرد في الشات نفسه."],
                'ASK' => [TeamVoice::ADDRESS."، {$who} لسه من غير تصرف ظاهر: {$what}.{$wait}", 'مين متابع الحالة؟ ولو فيه حاجة معطلاها اكتبوها هنا.'],
                default => ["لسه مفتوح: {$who}، {$what}.{$wait}", 'المدير اتبلّغ بالحالة. لو اتحلت من مكان مش ظاهر هنا اكتبوا اتحلت إزاي، ولو لسه قولوا إيه اللي ناقص.'
                    // The last one says so: after it the matter only stays on the lists.
                    .((int) ($m->again_count ?? 0) >= count(self::LADDER) - 1 ? ' ده آخر تذكير بيها هنا، وهتفضل في قايمة المدير لحد ما تتقفل.' : '')],
            });
        }
        $message = new TeamMessage(match ($step) {
            'FIRST' => 'مستعجل: محتاج تصرف دلوقتي', 'ASK' => 'لسه من غير تصرف: مين متابع؟', default => 'لسه مفتوح بعد إبلاغ المدير',
        }, [$state['label'] ?? null], $now->setTimezone(Inbox::timezone($academyId)));
        foreach ($matters as $m) {
            self::entry($message, $m, $now);
        }

        return $message->ask(match ($step) {
            'FIRST' => 'حد يتابع كل حالة ويرد في الشات نفسه.',
            'ASK' => 'اكتبوا هنا مين متابع كل حالة، ولو فيه حاجة معطلاها.',
            default => 'لو حالة اتحلت من مكان مش ظاهر هنا اكتبوا اتحلت إزاي، ولو لسه قولوا إيه اللي ناقص.',
        })->text();
    }

    /**
     * The owner's own word, privately: whoever chose to hear it ({@see Desks::URGENT}) and is a
     * person. With nobody there it stays unsaid, and is said if he adds himself while it still waits.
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
        $ids = array_map(fn (object $m): string => (string) $m->id, $matters);
        $zone = Inbox::timezone($academyId);
        $message = new TeamMessage('مستعجل ولسه محدش اتصرف', ['المبيعات'], $now->setTimezone($zone));
        foreach ($matters as $m) {
            self::entry($message, $m, $now);
        }
        $told = collect($matters)->map(fn (object $m): string => TeamMessage::clock(CarbonImmutable::parse((string) $m->told_at)->setTimezone($zone)))->unique()->implode('، ');
        $text = $message->line('')->line("الجروب اتبلّغ الساعة {$told}".(collect($matters)->every(fn (object $m): bool => $m->reminded_at !== null) ? ' واتفكّر بعدها.' : '.'))
            ->link(rtrim(AcademyUrl::origin($academyId), '/').'/crm')->text();
        $sent = $this->toOwner($academyId, $people, $token, sha1(implode(',', $ids)), $text, count($matters), $now);
        // Tried once for everybody: a private number that cannot be reached does not ring every minute.
        DB::table('crm_urgent_matters')->whereIn('id', $ids)->update(['owner_at' => Inbox::ts($now)]);

        return $sent;
    }

    /**
     * An ordinary wait that reached the desk's second alert is told to the owner too, once.
     *
     * @param  array<string, mixed>  $settings
     */
    private function tellWaits(string $academyId, array $settings, CarbonImmutable $now): int
    {
        // Who hears of every wait on this desk hears of this one from the alert itself.
        $told = array_column(Desks::targets($academyId, Desks::SALES, Desks::WAITING), 'jid');
        $people = array_values(array_filter(self::owners($academyId), fn (array $p): bool => ! in_array($p['jid'], $told, true)));
        if ($people === []) {
            return 0;
        }
        $followed = self::followed($academyId, $now);
        $chats = array_values(array_filter(self::waits($academyId, $settings, $now), fn (object $c): bool => ! array_key_exists((string) $c->id, $followed) && $c->line_status === 'CONNECTED'
            && ($c->owner_told_at === null || CarbonImmutable::parse((string) $c->owner_told_at)->lessThan(CarbonImmutable::parse((string) $c->waiting_since)))));
        $token = $chats === [] ? null : $this->sender->tokenFor($academyId, Desks::SALES);
        if ($token === null) {
            return 0;
        }
        $message = new TeamMessage('عملاء لسه محدش رد عليهم', ['المبيعات'], $now->setTimezone(Inbox::timezone($academyId)));
        self::waitEntries($message, $chats);
        $text = $message->line('')->line('الجروب بيتفكّر بيهم كل ساعة بالنهار لحد ما حد يرد.')->link(rtrim(AcademyUrl::origin($academyId), '/').'/crm')->text();
        $key = 'waits:'.sha1(implode(',', array_map(fn (object $c): string => $c->id.$c->waiting_since, $chats)));
        $sent = $this->toOwner($academyId, $people, $token, $key, $text, count($chats), $now);
        DB::table('crm_chats')->whereIn('id', array_column($chats, 'id'))->update(['owner_told_at' => Inbox::ts($now)]);

        return $sent;
    }

    /**
     * When the day begins, the owner hears once of everything still open: what the night was not to
     * wake him for, and what yesterday left.
     *
     * @param  list<object>  $matters
     * @param  array<string, mixed>  $settings
     * @return array{0: int, 1: list<string>} messages sent, and the matters he has now heard of
     */
    private function morning(string $academyId, array $matters, array $settings, CarbonImmutable $local, CarbonImmutable $now): array
    {
        $from = $local->setTimeFromTimeString($settings['from'].':00');
        if ($local->lessThan($from) || $local->greaterThanOrEqualTo($from->addMinutes(self::MORNING_MINUTES))) {
            return [0, []];
        }
        $day = 'morning:'.$local->format('Y-m-d');
        $people = self::owners($academyId);
        $heard = DB::table('crm_reminder_log')->where('academy_id', $academyId)
            ->whereIn('dedupe_key', array_map(fn (array $p): string => "urgent-owner:{$day}:{$p['jid']}", $people))->pluck('target')->all();
        $people = array_values(array_filter($people, fn (array $p): bool => ! in_array($p['jid'], $heard, true)));
        $token = $people === [] ? null : $this->sender->tokenFor($academyId, Desks::SALES);
        if ($token === null) {
            return [0, []];
        }
        $open = self::open($academyId)->pluck('chat_id')->all();
        $chats = array_values(array_filter(self::waits($academyId, $settings, $now), fn (object $c): bool => ! in_array($c->id, $open, true)));
        if ($matters === [] && $chats === []) {
            foreach ($people as $person) {
                DB::table('crm_reminder_log')->insertOrIgnore(['academy_id' => $academyId, 'dedupe_key' => "urgent-owner:{$day}:{$person['jid']}", 'target' => $person['jid'],
                    'status' => 'EMPTY', 'created_at' => Inbox::ts($now)]);
            }

            return [0, []];
        }
        $message = new TeamMessage('اللي لسه مفتوح في المبيعات', ['ملخص الصبح'], $local);
        if ($matters !== []) {
            $message->section('مستعجل ('.count($matters).')');
            foreach (array_slice($matters, 0, self::LISTED) as $m) {
                self::entry($message, $m, $now);
            }
            $message->more(count($matters) - self::LISTED);
        }
        if ($chats !== []) {
            self::waitEntries($message->section('مستنيين رد ('.count($chats).')'), $chats);
        }
        $text = $message->link(rtrim(AcademyUrl::origin($academyId), '/').'/crm')->text();
        $sent = $this->toOwner($academyId, $people, $token, $day, $text, count($matters) + count($chats), $now);
        if ($sent === 0) {
            return [0, []]; // it did not reach him: each is told on its own
        }
        $ids = array_map(fn (object $m): string => (string) $m->id, $matters);
        DB::table('crm_urgent_matters')->whereIn('id', $ids)->update(['owner_at' => Inbox::ts($now)]);
        DB::table('crm_chats')->whereIn('id', array_column($chats, 'id'))->update(['owner_told_at' => Inbox::ts($now)]);

        return [$sent, $ids];
    }

    /**
     * The sales desk's customers whose wait has reached its second alert, longest first. A wait is
     * counted on the desk's hours, and one older than a day is let go.
     *
     * @param  array<string, mixed>  $settings
     * @return list<object>
     */
    private static function waits(string $academyId, array $settings, CarbonImmutable $now): array
    {
        $rule = Desks::replyRules($academyId, $settings)[Desks::SALES];
        if (! $rule['alerts']) {
            return [];
        }
        $zone = Inbox::timezone($academyId);

        return InboxAlerts::waiting($academyId, Desks::SALES)->addSelect(['l.status as line_status', 'c.owner_told_at'])
            ->whereNotIn('c.id', self::outOfSight($academyId))
            ->where('c.waiting_since', '>', Inbox::ts($now->subHours(self::LET_GO_HOURS)))->limit(200)->get()
            ->filter(function (object $c) use ($settings, $zone, $rule, $now): bool {
                $since = InboxAlerts::counted(CarbonImmutable::parse((string) $c->waiting_since)->setTimezone($zone), $settings);
                $c->minutes = $since->greaterThan($now) ? 0 : (int) $since->diffInMinutes($now, true);

                return $c->minutes >= $rule['escalate_minutes'];
            })->values()->all();
    }

    /** @param list<object> $chats */
    private static function waitEntries(TeamMessage $message, array $chats): void
    {
        $shown = array_slice($chats, 0, self::LISTED);
        $said = InboxAlerts::lastWords(array_map(fn (object $c): string => (string) $c->id, $shown));
        foreach ($shown as $c) {
            $message->entry('العميل', InboxAlerts::who($c), [
                'الانتظار' => LeadReminders::since(max(1, $c->minutes)),
                'الرقم' => $c->line_name,
                'آخر رسالة' => isset($said[(string) $c->id]) ? '«'.$said[(string) $c->id].'»' : null,
            ]);
        }
        $message->more(count($chats) - self::LISTED);
    }

    /**
     * One private message to each of them, never the same one twice.
     *
     * @param  list<array{jid: string, name: string}>  $people
     * @return int how many it reached
     */
    private function toOwner(string $academyId, array $people, string $token, string $about, string $text, int $count, CarbonImmutable $now): int
    {
        $sent = 0;
        foreach ($people as $person) {
            $key = "urgent-owner:{$about}:{$person['jid']}";
            if (DB::table('crm_reminder_log')->insertOrIgnore(['academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $person['jid'], 'status' => 'CLAIMED',
                'body' => $text, 'leads' => $count, 'created_at' => Inbox::ts($now)]) === 0) {
                continue;
            }
            $res = $this->client->sendMessage($token, $person['jid'], $text);
            DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('dedupe_key', $key)
                ->update(['status' => $res['ok'] ? 'SENT' : 'FAILED', 'error' => $res['ok'] ? null : (string) $res['error']]);
            $sent += $res['ok'] ? 1 : 0;
        }

        return $sent;
    }

    /**
     * Who is told privately when nobody has acted.
     *
     * @return list<array{jid: string, name: string}>
     */
    public static function owners(string $academyId): array
    {
        return array_values(array_filter(Desks::targets($academyId, Desks::SALES, Desks::URGENT), fn (array $t): bool => $t['person']));
    }

    private static function entry(TeamMessage $message, object $m, CarbonImmutable $now): void
    {
        $who = trim((string) ($m->lead_name ?? $m->contact_name ?? $m->contact_phone ?? 'رقم غير معروف'));
        $since = LeadReminders::since(max(1, (int) CarbonImmutable::parse((string) $m->since)->diffInMinutes($now, true)));
        $message->entry('الاسم', $who, [
            'الموضوع' => ChatLookups::scrub($m->note ?? self::WHAT[$m->kind]),
            // It is not always a customer: a teacher may be promised something on the sales number.
            $m->kind === self::PROMISE ? 'الوعد من' : 'الانتظار' => $m->kind === 'TRIAL' ? null : $since,
            'الرقم' => $m->line_name,
        ]);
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
