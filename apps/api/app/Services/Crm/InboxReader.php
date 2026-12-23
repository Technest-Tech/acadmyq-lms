<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Ai\AiBudget;
use App\Services\Ai\AiUnavailable;
use App\Services\Ai\Claude;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Claude reads one sales conversation and writes down what a careful supervisor would: two lines
 * of summary, where the sale stands, whether the customer is still owed an answer, and the next
 * step with its day when one was named ("I'll get back to you on Saturday").
 *
 * The reading is advice on the conversation's card. It moves a lead's follow-up day only while the
 * lead is as the inbox itself last left it: a day a rep chose by hand is never overwritten.
 * It never changes a lead's stage, never marks anybody lost and never sends anything.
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

    public function __construct(private readonly Claude $claude, private readonly AiBudget $budget) {}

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

        $model = AiBudget::cheapestModel();
        try {
            $reply = $this->claude->message($model, self::instructions(), [['role' => 'user', 'content' => $prompt]], [self::tool()], 1200, 'low');
        } catch (AiUnavailable $e) {
            Log::warning('crm inbox: Claude unavailable', ['academy' => $academyId, 'reason' => $e->reason]);

            return 'unavailable';
        }
        $this->budget->record($academyId, null, self::FEATURE, $model, $reply);

        $reading = null;
        foreach ($reply->toolCalls as $call) {
            if ($call['name'] === self::TOOL) {
                $reading = self::clean($call['input'], $local);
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
        DB::table('crm_chats')->where('id', $chatId)->update($changes + [
            'summary' => $reading['summary'], 'stage' => $reading['stage'], 'awaiting_reply' => $reading['awaiting_reply'],
            'next_step' => $reading['next_step'], 'next_on' => $reading['next_on'],
        ]);
        // The customer's last word closed the exchange: nobody is waiting.
        if (! $reading['awaiting_reply'] && $chat->waiting_since !== null) {
            Inbox::settle($chatId);
        }
        if ($chat->lead_id !== null) {
            $this->advise($academyId, $chat, $reading, $now);
        }

        return 'read';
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
     * @return ?array{summary: string, stage: string, awaiting_reply: bool, next_step: ?string, next_on: ?string}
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
        ];
    }

    /** @return array<string, mixed> */
    private static function tool(): array
    {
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
                ],
                'required' => ['summary', 'stage', 'awaiting_reply', 'next_step', 'next_date'],
            ],
        ];
    }

    /** The fixed instructions. Byte-stable, so the prompt is cached across conversations. */
    public static function instructions(): string
    {
        return <<<'TXT'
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
        TXT;
    }
}
