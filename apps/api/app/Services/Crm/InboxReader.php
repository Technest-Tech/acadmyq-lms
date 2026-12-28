<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Ai\AiBudget;
use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Services\Ai\OwnerAutomation;
use App\Services\Whatsapp\ChatLookups;
use App\Services\Whatsapp\Handovers;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Claude reads one sales conversation and writes down what a careful supervisor would: two lines
 * of summary, where the sale stands, whether the customer is still owed an answer, and the next
 * step with its day when one was named ("I'll get back to you on Saturday").
 *
 * The reading is advice on the conversation's card. It moves a lead's follow-up day only while the
 * lead is as the inbox itself last left it: a day a rep chose by hand is never overwritten.
 * It never changes a lead's stage, never marks anybody lost and never sends anything. What it thinks
 * is wrong with our own answers it only flags, for the sales assistant to look at ({@see flag}); what
 * cannot wait, and what we promised and did not do, it raises, to be followed up until somebody acts
 * ({@see UrgentMatters}). What is about lessons a family already takes it passes to the supervision's assistant ({@see Handovers}).
 *
 * What goes to the model is the conversation's text and nothing else: no phone number, no name
 * from our records. Voice notes and pictures go as "[voice note]", "[picture]": they are not
 * heard or seen. Every call is metered on the academy ({@see AiBudget}, feature `crm_inbox`) and
 * runs on the cheapest model; an academy whose month is spent is simply not read until the next.
 */
final class InboxReader
{
    public const FEATURE = 'crm_inbox';

    public const STAGES = ['INQUIRY', 'DISCUSSING', 'TRIAL_AGREED', 'TRIAL_DONE', 'PAYMENT_PENDING', 'PAID', 'WILL_REPLY', 'NOT_INTERESTED', 'NOT_A_LEAD'];

    /** The latest messages read; older ones add cost, not understanding. */
    private const MESSAGES = 60;

    private const TOOL = 'record_reading';

    /** What may be wrong with OUR side of a conversation, worth telling the desk at once ({@see flag}). */
    public const CHECKS = ['LANGUAGE', 'UNANSWERED'];

    /** The most a reading may write, its thinking included. Cut short, it loses its last fields: what cannot wait. */
    private const ROOM = 4000;

    /** What we said we would do and did not, when it is anything: the lesson's link, or something else. */
    private const PROMISES = ['LINK', 'OTHER'];

    /** A trial agreed in the chat with none in the system. Read off the records, not asked of the model. */
    public const NO_BOOKING = 'NO_BOOKING';

    /** The same thing in the same conversation is not raised again sooner than this. */
    private const FLAG_HOURS = 24;

    public function __construct(private readonly Claude $claude, private readonly AiBudget $budget, private readonly Inbox $inbox) {}

    /**
     * Read the conversation as it stands. Runs inside the academy's context.
     *
     * @return 'read'|'skipped'|'unavailable' `unavailable`: the model could not be reached or the
     *                                        month is spent; nothing was written, try later
     */
    public function read(string $academyId, string $chatId, ?CarbonImmutable $now = null): string
    {
        $now ??= CarbonImmutable::now();
        $chat = DB::table('crm_chats')->where('id', $chatId)->where('academy_id', $academyId)->first();
        if ($chat === null) {
            return 'skipped';
        }
        if ($this->budget->standing($academyId, $now)['state'] === 'capped') {
            return 'unavailable';
        }
        $messages = DB::table('crm_chat_messages')->where('chat_id', $chatId)
            ->orderByDesc('sent_at')->orderByDesc('id')->limit(self::MESSAGES)->get(['from_me', 'kind', 'body', 'sent_at'])->reverse()->values();
        if ($messages->isEmpty()) {
            return 'skipped';
        }

        $tz = Inbox::timezone($academyId);
        $lines = $messages->map(function (object $m) use ($tz): string {
            $at = CarbonImmutable::parse((string) $m->sent_at)->setTimezone($tz)->format('Y-m-d H:i');
            $said = match ((string) $m->kind) {
                'text' => (string) $m->body,
                'audio' => '[voice note]',
                'image' => '[picture]'.($m->body !== null ? ' '.$m->body : ''),
                'video' => '[video]'.($m->body !== null ? ' '.$m->body : ''),
                'document' => '[document]'.($m->body !== null ? ' '.$m->body : ''),
                'sticker' => '[sticker]',
                'location' => '[location]',
                'contact' => '[contact card]',
                default => '[other message]',
            };

            return "[{$at}] ".($m->from_me ? 'ACADEMY' : 'CUSTOMER').': '.$said;
        })->implode("\n");
        $local = $now->setTimezone($tz);
        $prompt = "[Today: {$local->format('l Y-m-d')}, {$local->format('H:i')} on the academy's clock]\n\nThe conversation, oldest first:\n".$lines;

        // What is asked of it beyond the ordinary reading, only where somebody follows it up.
        $follows = UrgentMatters::on($academyId);
        $model = AiBudget::cheapestModel();
        $reading = null;
        // An answer that is not a reading is asked for once more, with more thought: left at that,
        // the conversation would stay unread until somebody writes in it again.
        foreach (['low', 'medium'] as $effort) {
            try {
                $reply = OwnerAutomation::forTask($this->claude, $academyId, self::FEATURE)->message($model, self::instructions($follows), [['role' => 'user', 'content' => $prompt]], [self::tool($follows)], $follows ? self::ROOM : 1500, $effort);
            } catch (AiUnavailable $e) {
                Log::warning('crm inbox: Claude unavailable', ['academy' => $academyId, 'reason' => $e->reason]);

                return 'unavailable';
            }
            $this->budget->record($academyId, null, self::FEATURE, $model, $reply);
            foreach ($reply->toolCalls as $call) {
                if ($call['name'] === self::TOOL) {
                    $reading = self::clean($call['input'], $local);
                    break;
                }
            }
            if ($reading !== null) {
                break;
            }
        }
        // Somebody wrote while it was being read: what came back is about a conversation that has
        // moved on. It is read again once it goes quiet.
        if ((string) DB::table('crm_chats')->where('id', $chatId)->value('last_at') !== (string) $chat->last_at) {
            return 'skipped';
        }
        // Read up to here whatever came back: a conversation the model would not read is not asked
        // about again until somebody writes in it.
        $changes = ['read_upto' => $chat->last_at, 'read_at' => Inbox::ts($now), 'updated_at' => DB::raw('now()')];
        if ($reading === null) {
            DB::table('crm_chats')->where('id', $chatId)->update($changes);

            return 'skipped';
        }
        // "Ok" to a link we have just promised is no customer left outside: the promise has its own clock.
        if ($reading['urgent'] === 'CLASS' && $reading['promise'] === 'LINK' && ! $reading['awaiting_reply']) {
            $reading['urgent'] = null;
        }
        // While an answer is owed only an answer ends the wait: not a reading of what cannot be read,
        // nor of a question.
        if ($follows && ! $reading['awaiting_reply'] && $chat->waiting_since !== null
            && (($reading['urgent'] !== null && $reading['urgent'] !== 'TRIAL') || self::owed($chatId, (string) $chat->waiting_since))) {
            $reading['awaiting_reply'] = true;
        }
        DB::table('crm_chats')->where('id', $chatId)->update($changes + [
            'summary' => $reading['summary'], 'stage' => $reading['stage'], 'awaiting_reply' => $reading['awaiting_reply'],
            'next_step' => $reading['next_step'], 'next_on' => $reading['next_on'],
        ]);
        // The customer's last word closed the exchange: nobody is waiting.
        if (! $reading['awaiting_reply'] && $chat->waiting_since !== null) {
            Inbox::settle($chatId);
        }
        if ($chat->lead_id === null && $reading['stage'] !== 'NOT_A_LEAD') {
            $chat->lead_id = $this->inbox->leadWithoutNumber($academyId, $chat, $now);
            $chat->lead_version = $chat->lead_id !== null ? 0 : $chat->lead_version;
        }
        if ($chat->lead_id !== null) {
            $this->advise($academyId, $chat, $reading, $now);
        }
        $this->flag($academyId, $chat, $reading, $now);
        $handed = $reading['lessons_note'] !== null
            && Handovers::fromReading($academyId, $chat, ChatLookups::name($academyId, $chat), $reading['lessons_note'], $now);
        // A colleague, a wrong number: what we tell them is no promise to a customer. A family of ours is one.
        if ($reading['stage'] === 'NOT_A_LEAD' && ! in_array($chat->known_as, ['GUARDIAN', 'STUDENT'], true)) {
            $reading['promise'] = 'NONE';
        }
        if ($reading['promise'] === 'NONE') {
            UrgentMatters::kept($chatId, $now);
        }
        // What supervision's assistant was just handed is told on supervision's group.
        if (! $handed) {
            if ($reading['urgent'] !== null) {
                UrgentMatters::raise($academyId, $chat, $reading['urgent'], $reading['urgent_note'], $now, $reading['urgent_at']);
            }
            $promised = in_array($reading['promise'], self::PROMISES, true) ? self::saidAt($messages, $reading['promise_at'], $tz) : null;
            if ($promised !== null) {
                UrgentMatters::promised($academyId, $chat, $reading['promise_note'], $reading['promise'] === 'LINK', $promised, $now);
            }
        }

        return 'read';
    }

    /** Is there anything among the customer's unanswered messages that no reading may call answered? */
    private static function owed(string $chatId, string $since): bool
    {
        return DB::table('crm_chat_messages')->where('chat_id', $chatId)->where('from_me', false)->where('sent_at', '>=', $since)->get(['kind', 'body'])
            ->contains(fn (object $m): bool => $m->kind !== 'text' || self::asks((string) $m->body));
    }

    /** A question: marked as one, or opening with a word that asks. A link's own "?" is not one. */
    private static function asks(string $text): bool
    {
        $text = trim((string) preg_replace('~https?://\S+~iu', ' ', $text));

        return preg_match('/[?؟？]/u', $text) === 1
            || preg_match('/^(?:(?:طيب|طب|تمام|اوك|أوك|ok|okay|and|so|et|و)[\s،,]+)?(?:هل|بكام|كام|امتى|إمتى|امتي|متى|فين|أين|ازاي|إزاي|كيف|how|when|where|what|which|who|why|combien|quand|comment|où)(?![\p{L}\p{M}])/iu', $text) === 1;
    }

    /**
     * When we wrote the message the reading points at: the last of ours in the minute it gives, or
     * our last message when it gives none we know.
     *
     * @param  Collection<int, object>  $messages
     */
    private static function saidAt(Collection $messages, string $minute, string $tz): ?CarbonImmutable
    {
        $ours = $messages->where('from_me', true)->map(fn (object $m): CarbonImmutable => CarbonImmutable::parse((string) $m->sent_at));

        return $ours->last(fn (CarbonImmutable $at): bool => $at->setTimezone($tz)->format('Y-m-d H:i') === $minute) ?? $ours->last();
    }

    /**
     * Note what the desk should hear of now rather than at the next look: an answer in a language
     * the customer does not use, a question answered with something else, a trial agreed and never
     * booked. It tells nobody by itself. The sales assistant looks at the conversation at once
     * ({@see SalesAgent}), on the stronger model, and speaks only if it is so.
     *
     * @param  array{stage: string, check: ?string, check_note: ?string}  $reading
     */
    private function flag(string $academyId, object $chat, array $reading, CarbonImmutable $now): void
    {
        if (! SalesAgent::ready()) {
            return;
        }
        $found = [];
        // Where the customer wrote last, nobody has answered at all: the waiting alert says that.
        $answered = $chat->lead_id !== null && $chat->last_out_at !== null;
        if ($answered && $reading['check'] !== null && ! ($reading['check'] === 'UNANSWERED' && $chat->waiting_since !== null)) {
            $found[$reading['check']] = $reading['check_note'];
        }
        if ($answered && $reading['stage'] === 'TRIAL_AGREED' && DB::table('trials')->where('lead_id', $chat->lead_id)->whereNull('deleted_at')
            ->where('status', '!=', 'CANCELLED')->doesntExist()) {
            $found[self::NO_BOOKING] = null;
        }

        $row = DB::table('crm_chats')->where('id', $chat->id)->first(['flags', 'flag_at']);
        $flags = json_decode((string) $row->flags, true) ?: [];
        // What was waiting to be looked at and is no longer so needs no look. An urgent matter ends by itself.
        $flags = array_filter($flags, fn (array $f, string $kind): bool => ($f['done'] ?? false) || $kind === UrgentMatters::FLAG || array_key_exists($kind, $found), ARRAY_FILTER_USE_BOTH);
        foreach ($found as $kind => $note) {
            $last = isset($flags[$kind]['at']) ? CarbonImmutable::parse((string) $flags[$kind]['at']) : null;
            if ($last === null || $last->lessThanOrEqualTo($now->subHours(self::FLAG_HOURS))) {
                $flags[$kind] = ['at' => $now->toIso8601String(), 'note' => $note, 'done' => false];
            }
        }
        $waiting = array_filter($flags, fn (array $f): bool => ! ($f['done'] ?? false)) !== [];
        DB::table('crm_chats')->where('id', $chat->id)->update([
            'flags' => json_encode((object) $flags), 'flag_at' => $waiting ? ($row->flag_at ?? Inbox::ts($now)) : null,
        ]);
    }

    /**
     * Carry the reading to the lead: a note when the stage moved, and the follow-up day when the
     * customer named one and the task there now is the inbox's own.
     *
     * @param  array{summary: string, stage: string, awaiting_reply: bool, next_step: ?string, next_on: ?string}  $reading
     */
    private function advise(string $academyId, object $chat, array $reading, CarbonImmutable $now): void
    {
        $lead = DB::table('crm_leads')->where('id', $chat->lead_id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null) {
            return;
        }
        if ($chat->stage !== $reading['stage']) {
            LeadTimeline::log($academyId, (string) $lead->id, LeadTimeline::NOTE,
                mb_substr('قراءة واتساب: '.$reading['summary'].($reading['next_step'] !== null ? ' | الخطوة الجاية: '.$reading['next_step'] : ''), 0, 2000),
                ['event' => 'INBOX_READING', 'stage' => $reading['stage']], Inbox::SYSTEM_USER_ID);
        }

        $open = $lead->converted_student_id === null && $lead->payment_state === null && ! in_array($lead->status, ['SUBSCRIBED', 'LOST'], true);
        if (! $open || ! Inbox::owns($chat, $lead)) {
            return;
        }
        $clock = Inbox::clock($academyId, $now);
        $named = $reading['next_on'] === null ? null
            : $clock->copy()->setDateFrom(CarbonImmutable::parse($reading['next_on']))->setTimeFromTimeString(Inbox::settings($academyId)['from'].':00');
        if ($named !== null && $named->lessThanOrEqualTo($clock)) {
            $named = null;
        }
        $meta = $reading['stage'] === 'WILL_REPLY'
            ? ['event' => 'CONTACT', 'result' => 'LATER', 'via' => 'whatsapp_reading']
            : ['event' => 'INBOX_READING', 'via' => 'whatsapp_reading'];

        if ($lead->next_action === 'REPLY') {
            // "Answer now" stands while an answer is owed. The customer's last word closed the
            // exchange: nothing to answer, so look again on the day they named, or after the
            // desk's own delay.
            if ($reading['awaiting_reply']) {
                return;
            }
            $at = $named ?? $clock->copy()->addMinutes(LeadWork::delays($academyId)['retry']);
            Inbox::write((string) $chat->id, $lead, LeadWork::schedule('CONTACT', $at), Inbox::SYSTEM_USER_ID, $meta, $reading['next_step']);

            return;
        }
        if ($named === null || $named->toDateString() === (string) $lead->follow_up_at) {
            return;
        }
        Inbox::write((string) $chat->id, $lead, LeadWork::schedule('CONTACT', $named), Inbox::SYSTEM_USER_ID, $meta, $reading['next_step']);
    }

    /**
     * @param  array<string, mixed>  $in
     * @return ?array{summary: string, stage: string, awaiting_reply: bool, next_step: ?string, next_on: ?string, check: ?string, check_note: ?string,
     *     urgent: ?string, urgent_note: ?string, urgent_at: ?CarbonImmutable, promise: ?string, promise_note: ?string, promise_at: string, lessons_note: ?string}
     */
    private static function clean(array $in, CarbonImmutable $today): ?array
    {
        $summary = trim((string) ($in['summary'] ?? ''));
        $stage = (string) ($in['stage'] ?? '');
        if ($summary === '' || ! in_array($stage, self::STAGES, true) || ! is_bool($in['awaiting_reply'] ?? null)) {
            return null;
        }
        $step = trim((string) ($in['next_step'] ?? ''));
        $on = (string) ($in['next_date'] ?? '');
        // A day the model made up in the past, or years ahead, is no day at all.
        $valid = preg_match('/^\d{4}-\d{2}-\d{2}$/', $on) === 1
            && $on >= $today->toDateString() && $on <= $today->addDays(120)->toDateString();

        return [
            'summary' => mb_substr($summary, 0, 600),
            'stage' => $stage,
            'awaiting_reply' => (bool) $in['awaiting_reply'],
            'next_step' => $step !== '' ? mb_substr($step, 0, 200) : null,
            'next_on' => $valid ? $on : null,
            'check' => in_array($in['check'] ?? null, self::CHECKS, true) ? (string) $in['check'] : null,
            'check_note' => mb_substr(trim((string) ($in['check_note'] ?? '')), 0, 300) ?: null,
            'urgent' => in_array($in['urgent'] ?? null, UrgentMatters::KINDS, true) ? (string) $in['urgent'] : null,
            'urgent_note' => mb_substr(trim((string) ($in['urgent_note'] ?? '')), 0, 300) ?: null,
            'urgent_at' => self::hour((string) ($in['urgent_time'] ?? ''), $today),
            // Null when it did not say: nothing is known to be kept then.
            'promise' => in_array($in['promise'] ?? null, ['NONE', ...self::PROMISES], true) ? (string) $in['promise'] : null,
            'promise_note' => mb_substr(trim((string) ($in['promise_note'] ?? '')), 0, 300) ?: null,
            'promise_at' => str_replace('T', ' ', mb_substr(trim((string) ($in['promise_time'] ?? '')), 0, 16)),
            // Only from somebody who is not a new customer: a lead's questions are the sales desk's.
            'lessons_note' => $stage === 'NOT_A_LEAD' ? (mb_substr(trim((string) ($in['lessons_note'] ?? '')), 0, 300) ?: null) : null,
        ];
    }

    /** HH:MM on the academy's clock, the next time it comes. */
    private static function hour(string $raw, CarbonImmutable $local): ?CarbonImmutable
    {
        if (preg_match('/^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/', $raw, $m) !== 1) {
            return null;
        }
        $at = $local->setTime((int) $m[1], (int) $m[2]);

        // Just after midnight, said just before it.
        return $at->lessThan($local->subHours(12)) ? $at->addDay() : $at;
    }

    /**
     * @param  bool  $follows  is what cannot wait followed up in this academy ({@see UrgentMatters::on})?
     * @return array<string, mixed>
     */
    private static function tool(bool $follows = true): array
    {
        $kinds = $follows ? UrgentMatters::KINDS : array_values(array_diff(UrgentMatters::KINDS, ['ARRANGING']));
        $promise = $follows ? [
            'promise' => ['type' => 'string', 'enum' => ['NONE', ...self::PROMISES], 'description' => 'Something the ACADEMY said it would send or do now, and nothing after it shows it done. NONE when there is not.'],
            'promise_note' => ['type' => 'string', 'description' => 'When promise is not NONE: what we said we would do, in one short line of simple Egyptian Arabic. Empty otherwise.'],
            'promise_time' => ['type' => 'string', 'description' => 'When promise is not NONE: the date and hour of the ACADEMY message that said it, copied from its line as YYYY-MM-DD HH:MM. Empty otherwise.'],
        ] : [];

        return [
            'name' => self::TOOL,
            'description' => 'Record your reading of this conversation. Call it exactly once.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'summary' => ['type' => 'string', 'description' => 'One or two short lines in simple Egyptian Arabic: what the customer wants and where things stand now.'],
                    'stage' => ['type' => 'string', 'enum' => self::STAGES],
                    'awaiting_reply' => ['type' => 'boolean', 'description' => 'True when the customer is still owed an answer from the academy.'],
                    'next_step' => ['type' => 'string', 'description' => 'What the rep should do next, a few words in simple Egyptian Arabic. Empty when nothing is needed.'],
                    'next_date' => ['type' => 'string', 'description' => 'YYYY-MM-DD of the next step, only when a day was named or clearly implied in the conversation. Empty otherwise.'],
                    'check' => ['type' => 'string', 'enum' => ['NONE', ...self::CHECKS], 'description' => 'Something wrong with the ACADEMY side\'s latest answers. NONE when there is not.'],
                    'check_note' => ['type' => 'string', 'description' => 'When check is not NONE: what is wrong, in a few words of simple Egyptian Arabic. Empty otherwise.'],
                    'urgent' => ['type' => 'string', 'enum' => ['NONE', ...$kinds], 'description' => 'Something somebody has to deal with in the next few minutes. NONE when there is not.'],
                    'urgent_note' => ['type' => 'string', 'description' => 'When urgent is not NONE: what they need now, in one short line of simple Egyptian Arabic. Empty otherwise.'],
                    'urgent_time' => ['type' => 'string', 'description' => 'When urgent is TRIAL: the hour of that trial as HH:MM (24 hours) on the academy\'s clock. Empty otherwise.'],
                    ...$promise,
                    'lessons_note' => ['type' => 'string', 'description' => 'When an existing family needs something about the lessons they already take: what, in one line of simple Egyptian Arabic. Empty otherwise.'],
                ],
                'required' => ['summary', 'stage', 'awaiting_reply', 'next_step', 'next_date', 'check', 'check_note', 'urgent', 'urgent_note', 'urgent_time', ...array_keys($promise), 'lessons_note'],
            ],
        ];
    }

    /**
     * The fixed instructions. Byte-stable, so the prompt is cached across conversations.
     *
     * @param  bool  $follows  {@see tool}
     */
    public static function instructions(bool $follows = true): string
    {
        return strtr(self::TEXT, $follows
            ? ['{only}' => 'SUBSCRIBE, CLASS and ARRANGING', '{arranging}' => "\n".self::ARRANGING, '{promise}' => "\n\n".self::PROMISE]
            : ['{only}' => 'SUBSCRIBE and CLASS', '{arranging}' => '', '{promise}' => '']);
    }

    private const TEXT = <<<'TXT'
        You read WhatsApp conversations between a sales rep of an online academy (Quran, languages, tutoring) and one customer, usually a parent asking about lessons for a child or an adult asking for themselves. Your reading goes on the customer's card in the academy's follow-up page, where the rep and her manager see it. They use it to know, at a glance, what this person wants and what has to happen next, without opening WhatsApp and scrolling.

        You are given the conversation's text, oldest message first. Each line starts with its date and hour on the academy's clock, then ACADEMY (the sales rep) or CUSTOMER. Voice notes, pictures and files appear only as a tag such as [voice note]: you cannot hear or see them, so do not guess what they contain.

        Record your reading with the record_reading tool, once, and write nothing else.

        summary: one or two short lines, in simple Egyptian Arabic, the way a colleague would brief another. Who the lessons are for and what they asked about if it was said, then where things stand. Only what the conversation says: no guesses, no advice to the customer. Write it all in Arabic letters: call the customer "العميل" (or "ولي الأمر" when the lessons are for their child) and the academy's side "إحنا", as in "قلناله السعر 800".

        stage, the one that fits where the conversation stands now. It is decided by how the conversation ends, not by what was discussed on the way: a customer who ends with "I'll ask and come back to you" is WILL_REPLY even after a long talk about prices.
        - INQUIRY: they asked, and nothing is settled yet.
        - DISCUSSING: details, times or prices are being discussed.
        - TRIAL_AGREED: a trial lesson was agreed or booked and has not happened yet.
        - TRIAL_DONE: the trial lesson happened and the decision is still open.
        - PAYMENT_PENDING: the price was accepted or a payment link or transfer details were sent, and the money has not arrived.
        - PAID: the customer says they paid, or sent a receipt.
        - WILL_REPLY: the customer said they will think, ask someone, or come back later.
        - NOT_INTERESTED: the customer clearly declined.
        - NOT_A_LEAD: this is not a sale: an existing family's question, a wrong number, an advertisement, a personal chat.

        awaiting_reply: true when the customer's latest messages still need an answer from the academy: a question, a request, a complaint, or a voice note or file the academy has not responded to. False when the last word that needed an answer was answered, or when the customer's last message closes the exchange by itself (thanks, ok, see you, an emoji) and nothing is left open. When the academy wrote last, it is false.

        next_step: what the rep should do next, in a few words of simple Egyptian Arabic ("تبعتله مواعيد المدرسات", "تسأله عن التجريبي", "تتابع الدفع"). Empty when nothing is needed.

        next_date: the day of that next step as YYYY-MM-DD, only when the conversation names or clearly implies one ("هرد عليكم بكرة", "كلموني يوم السبت", a trial booked for a date). Work it out from the date of the message that said it and from today's date, given at the top. When no day was named, leave it empty: the academy's own follow-up rules will set one.

        check: is something wrong with the academy's own latest answers that somebody should put right now? Look only at the ACADEMY messages since the customer's last few messages.
        - LANGUAGE: the academy answered in a language other than the one this customer writes in, and the customer has not shown that they understand it. A ready-made welcome or price list sent in the wrong language counts. Two languages in one message, one of them the customer's, do not.
        - UNANSWERED: the customer asked a clear question or made a clear request, the academy wrote after it, and what it wrote does not answer it (a greeting, a ready-made message, or an answer to something else). It does not count when the academy said it will check and come back.
        - NONE: neither. This is the usual answer; when in doubt, it is NONE.

        check_note: when check is not NONE, what is wrong in a few words, as you would tell the rep: "بيكتب بالفارسي واتبعتله الرد بالعربي", "سأل عن السعر واتبعتله رسالة الترحيب". Empty otherwise.

        urgent: is there something here that somebody has to deal with in the next few minutes? For {only} look only at what the customer wrote last and the academy has not answered yet.
        - SUBSCRIBE: the customer says they want to register, start or pay, or asks for the payment link or how to send the money. Asking about prices, times, teachers or how the lessons work is not this, and neither is wanting a trial lesson.
        - CLASS: they cannot get into a lesson that is on now or about to start: the link does not work, they were sent no link and are waiting for it, nobody is there, the teacher has not come.{arranging}
        - TRIAL: a trial lesson was agreed for an hour that is less than one hour from now, and the conversation shows no link for it. Work the hour out from the time at the top, which is the academy's clock; the customer may have named it on their own. When you cannot tell which clock it is on, it is not this. Give the hour in urgent_time.
        - NONE: none of these. This is the usual answer.

        urgent_note: when urgent is not NONE, what they need now, in one short line of simple Egyptian Arabic, as you would call it out to a colleague: "عايزة تبدأ من بكرة وبتسأل تحوّل المبلغ إزاي", "مستني رابط الحصة ومحدش بعته". No phone numbers and no links. Empty otherwise.{promise}

        lessons_note: this number is for new customers, but a family whose child already takes lessons sometimes writes to it. When the stage is NOT_A_LEAD and their latest messages are about those lessons and still need somebody (a complaint, a teacher who did not come or came late, a lesson to move or cancel, a wish to change the teacher), say what they need in one line of simple Egyptian Arabic: "بتشتكي إن المعلمة اتأخرت حصتين ورا بعض وعايزة حد يكلمها". No amounts of money and no phone numbers. Empty for anything else: a new customer, a payment, a thank-you, or something already settled in the conversation.
        TXT;

    private const ARRANGING = <<<'TXT'
        - ARRANGING: we are arranging a trial lesson or a payment with them and they have just come back to us on it: the ACADEMY's last messages asked when, whether an hour or a day suits them, whether they are ready now, or to send the transfer, and the customer has replied and nobody has answered. Any reply counts, and a [voice note] or a [picture] above all: you cannot hear or see it, so somebody has to open it now. When the customer's unanswered messages after such a question hold a [voice note] or a [picture], it is this. It is not this when all they wrote closes it by itself (ok, thanks) and leaves us nothing to do, or when they said they will come back later.
        A lesson's link that we have only just said we would send is not CLASS: it is a promise, below. It is CLASS once the hour of the lesson has come, or when the customer writes that they are waiting for it or cannot get in.
        TXT;

    private const PROMISE = <<<'TXT'
        promise: did the ACADEMY say it would send or do something for this customer (not for a colleague), with nothing after it that shows it done? Look at the academy's latest messages: "I will send you the lesson link", "هبعتلك الأسعار", "هشوف المعلمة وأرد عليكِ", "I will call you". The customer saying ok or thanks does not do it, and neither does another message of ours about something else.
        - LINK: what we said we would send is the link of a lesson.
        - OTHER: anything else we said we would send, find out or do.
        - NONE: nothing of the kind, or it was done after it was said: the thing was sent (text, [picture], [document], [voice note]), the question was answered, the hour was given. It is also NONE when it now waits on the customer ("send me his age and I will find you a teacher" and they have not), when it was said for a later day or hour that has not come, when it is only an offer or a general politeness ("we are here for any question", "we will be happy to have you"), and when the customer has since refused or it no longer matters. This is the usual answer; when in doubt, it is NONE.

        promise_note: when promise is not NONE, what we said we would do, in one short line of simple Egyptian Arabic, as you would call it out to a colleague: "قلنا هنبعت رابط الحصة ولسه متبعتش", "وعدناها بالأسعار ومحدش بعتها". No phone numbers and no links. Empty otherwise.

        promise_time: when promise is not NONE, the date and hour at the start of the ACADEMY line that said it, copied exactly as YYYY-MM-DD HH:MM. Empty otherwise.
        TXT;
}
