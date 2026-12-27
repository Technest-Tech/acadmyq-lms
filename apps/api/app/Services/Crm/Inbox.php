<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\DeskDaily;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\PaymentClaims;
use App\Support\Audit;
use App\Support\Entitlement;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * خطوط المبيعات (Ahmed 2026-12-23): a sales rep's own WhatsApp number, linked for READING only.
 * She keeps answering from her phone; the gateway passes each private message here, both ways, and
 * this keeps the books the desk never kept by hand:
 *
 *   • a number nobody knows writes → a lead is opened for it, in the line's section, as "answer now";
 *   • a customer writes → their lead comes back to the top of the queue, and the conversation is
 *     marked as waiting from that minute ({@see InboxAlerts} tells the section's group when the
 *     wait is too long);
 *   • the rep answers → the wait ends, the contact is written on the lead's timeline (a new lead
 *     becomes "contacted") and the next check is set for when the desk's own delay says.
 *
 * Nothing here sends anything, to a customer or to anyone. Messages are kept as text only and for
 * a limited time; a parent, a teacher or a colleague who writes to the line is recognised by their
 * number and is not turned into a lead.
 */
final class Inbox
{
    public const CAPABILITY = 'crm_inbox';

    public const SYSTEM_USER_ID = Audit::SYSTEM_ACTOR_ID;

    public const KINDS = ['text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contact', 'other'];

    private const BODY_MAX = 2000;

    /** The desk's choices, until it makes its own (CRM settings → خطوط الواتساب). */
    public const DEFAULTS = [
        // Minutes a customer may wait, inside working hours, before the group is told; and before
        // it is told a second and last time.
        'reply_minutes' => 15,
        'escalate_minutes' => 60,
        // Working hours on the academy's clock. A message that arrives outside them starts
        // waiting when they open.
        'from' => '10:00',
        'to' => '22:00',
        // The desks never close: alerts, the assistants and the review work at any hour, and
        // `from`–`to` is then only the daytime that routine reminders keep to.
        'all_day' => false,
        'alerts' => true,
        // Open a lead for a number nobody knows as soon as it writes.
        'auto_lead' => true,
        // Claude reads a conversation once it goes quiet: summary, stage, next step.
        'ai' => true,
        'report' => true,
        'report_time' => '22:00',
        'keep_days' => 30,
    ];

    /** @return array{reply_minutes: int, escalate_minutes: int, from: string, to: string, all_day: bool, alerts: bool, auto_lead: bool, ai: bool, report: bool, report_time: string, keep_days: int} */
    public static function settings(string $academyId): array
    {
        $raw = (array) json_decode((string) (DB::table('crm_settings')->where('academy_id', $academyId)->value('inbox') ?? '{}'), true);
        $time = fn (string $key): string => is_string($raw[$key] ?? null) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $raw[$key]) === 1 ? $raw[$key] : self::DEFAULTS[$key];
        $int = fn (string $key, int $min, int $max): int => max($min, min($max, (int) ($raw[$key] ?? self::DEFAULTS[$key])));
        $reply = $int('reply_minutes', 1, 720);

        return [
            'reply_minutes' => $reply,
            'escalate_minutes' => max($reply + 1, $int('escalate_minutes', 2, 1440)),
            'from' => $time('from'),
            'to' => $time('to'),
            'all_day' => (bool) ($raw['all_day'] ?? self::DEFAULTS['all_day']),
            'alerts' => (bool) ($raw['alerts'] ?? self::DEFAULTS['alerts']),
            'auto_lead' => (bool) ($raw['auto_lead'] ?? self::DEFAULTS['auto_lead']),
            'ai' => (bool) ($raw['ai'] ?? self::DEFAULTS['ai']),
            'report' => (bool) ($raw['report'] ?? self::DEFAULTS['report']),
            'report_time' => $time('report_time'),
            'keep_days' => $int('keep_days', 3, 180),
        ];
    }

    /**
     * The hours the desks keep, as their assistants and the review are given them.
     *
     * @param  array{from: string, to: string, all_day: bool}  $settings
     * @return array{from: string, to: string, all_day: bool}
     */
    public static function hours(array $settings): array
    {
        return ['from' => $settings['from'], 'to' => $settings['to'], 'all_day' => $settings['all_day']];
    }

    /**
     * Change some of the choices and keep the rest as they are, the ones another page owns included
     * (the WhatsApp page keeps its daily report in the same place, {@see DeskDaily}).
     *
     * @param  array<string, mixed>  $changes
     */
    public static function saveSettings(string $academyId, array $changes): void
    {
        $raw = (array) json_decode((string) (DB::table('crm_settings')->where('academy_id', $academyId)->lockForUpdate()->value('inbox') ?? '{}'), true);
        DB::table('crm_settings')->upsert([['academy_id' => $academyId, 'inbox' => json_encode($changes + $raw)]], ['academy_id'], ['inbox']);
    }

    /**
     * May this academy's linked numbers be read? The sales desk's own switch, or the desks feature
     * (whose supervision and payments numbers are read the same way).
     */
    public static function enabled(string $academyId): bool
    {
        return Entitlement::hasCapability($academyId, self::CAPABILITY) || Desks::on($academyId);
    }

    /** The desk a linked number belongs to: sales unless it was linked for another desk. */
    public static function deskOf(object $line): string
    {
        return in_array($line->desk ?? null, Desks::DESKS, true) ? (string) $line->desk : Desks::SALES;
    }

    /** A timestamp bound with its offset: a naive one lands hours off in a timestamptz column. */
    public static function ts(CarbonInterface $at): string
    {
        return $at->copy()->utc()->format('Y-m-d H:i:s.uP');
    }

    /**
     * One private message of a sales line (the gateway's `chat.message`). Runs inside the academy's
     * context. Sent twice it is kept once; arriving late or out of order, the conversation's times
     * are worked out again from what is stored, never from the order of arrival.
     *
     * @param  array<string, mixed>  $data  {lineId, msgId, fromMe, phone, lid, name, kind, text, sentAt}
     */
    public function receive(string $academyId, array $data, ?CarbonImmutable $now = null): void
    {
        $now ??= CarbonImmutable::now();
        $lineId = (string) ($data['lineId'] ?? '');
        $waId = mb_substr((string) ($data['msgId'] ?? ''), 0, 120);
        if (! Str::isUuid($lineId) || $waId === '' || ! self::enabled($academyId)) {
            return;
        }
        $line = DB::table('crm_inbox_lines')->where('id', $lineId)->where('academy_id', $academyId)->whereNull('deleted_at')->first();
        if ($line === null) {
            return;
        }

        $digits = preg_replace('/\D+/', '', (string) ($data['phone'] ?? '')) ?? '';
        $phone = preg_match('/^[1-9][0-9]{7,14}$/', $digits) === 1 ? '+'.$digits : null;
        $lid = preg_replace('/\D+/', '', (string) ($data['lid'] ?? '')) ?: null;
        // Nobody to file it under; or the rep's notes to herself.
        if (($phone === null && $lid === null) || ($phone !== null && $phone === $line->phone)) {
            return;
        }
        try {
            $sentAt = CarbonImmutable::parse((string) ($data['sentAt'] ?? ''));
        } catch (Throwable) {
            return;
        }
        if ($sentAt->greaterThan($now->addMinutes(5))) {
            $sentAt = $now;
        }
        $fromMe = (bool) ($data['fromMe'] ?? false);
        $kind = in_array($data['kind'] ?? null, self::KINDS, true) ? (string) $data['kind'] : 'other';
        $body = mb_substr(trim((string) ($data['text'] ?? '')), 0, self::BODY_MAX);
        $name = $fromMe ? null : (mb_substr(trim((string) ($data['name'] ?? '')), 0, 120) ?: null);
        $hasMedia = (bool) ($data['hasMedia'] ?? false);

        DB::transaction(function () use ($academyId, $line, $phone, $lid, $name, $sentAt, $waId, $fromMe, $kind, $body, $hasMedia, $now): void {
            DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$line->id.':chat:'.($phone ?? 'lid:'.$lid)]);
            $chat = $this->chatFor($academyId, $line, $phone, $lid, $name, $sentAt);

            $inserted = DB::table('crm_chat_messages')->insertOrIgnore([
                'academy_id' => $academyId, 'chat_id' => $chat->id, 'wa_id' => $waId, 'from_me' => $fromMe,
                'kind' => $kind, 'body' => $body !== '' ? $body : null, 'sent_at' => self::ts($sentAt),
            ]);
            if ($inserted === 0) {
                return; // the same message, sent again
            }
            $chat = self::recount((string) $chat->id);
            DB::table('crm_inbox_lines')->where('id', $line->id)->update([
                'last_message_at' => DB::raw("greatest(coalesce(last_message_at, '-infinity'), '".self::ts($sentAt)."'::timestamptz)"),
            ]);

            if ($chat->lead_id === null && $chat->known_as === null && $chat->contact_phone !== null) {
                $chat = $this->link($academyId, $line, $chat, $fromMe, $now);
            }
            // A word about paying, or a receipt's picture: the payments desk's to work out.
            // In a savepoint of its own: whatever goes wrong there, the message itself is kept.
            if (! $fromMe) {
                try {
                    DB::transaction(fn () => PaymentClaims::notice($academyId, $line, $chat, $waId, $kind, $body !== '' ? $body : null, $hasMedia, $sentAt, $now));
                } catch (Throwable $e) {
                    Log::error('wa payments: could not note a message', ['academy' => $academyId, 'chat' => $chat->id, 'err' => $e->getMessage()]);
                }
            }
            // Only the conversation's latest word moves the lead: a replayed old message says
            // nothing about where things stand now.
            if ($chat->lead_id !== null && CarbonImmutable::parse((string) $chat->last_at)->lessThanOrEqualTo($sentAt)) {
                $this->touchLead($academyId, $line, $chat, $fromMe, $now);
            }
        });
    }

    /**
     * A sales line's own connection changed (the gateway's `connection.update` carrying a line id).
     * Only the line's CURRENT session speaks for it: a replaced session's late "logged out" must not
     * paint a working line as down.
     *
     * @param  array<string, mixed>  $data
     * @return ?array{line: object, down: bool} null when no line listens to this session
     */
    public function connection(string $academyId, string $lineId, string $sessionId, array $data): ?array
    {
        if (! Str::isUuid($lineId)) {
            return null;
        }
        $line = DB::table('crm_inbox_lines')->where('id', $lineId)->where('academy_id', $academyId)
            ->whereNull('deleted_at')->where('wa_session_id', $sessionId)->first();
        if ($line === null) {
            return null;
        }
        $state = strtoupper((string) ($data['state'] ?? ''));
        $changes = match ($state) {
            'CONNECTED' => ['status' => 'CONNECTED', 'connected_at' => DB::raw('now()')] + self::phoneOf((string) ($data['phoneJid'] ?? '')),
            'DISCONNECTED' => ['status' => 'DISCONNECTED'],
            'LOGGED_OUT' => ['status' => 'LOGGED_OUT'],
            default => [],
        };
        if ($changes === []) {
            return null;
        }
        DB::table('crm_inbox_lines')->where('id', $line->id)->update($changes + ['updated_at' => DB::raw('now()')]);
        // A QR nobody scanned in time is an abandoned pairing, not a line that dropped.
        $down = $line->status === 'CONNECTED'
            && ($state === 'DISCONNECTED' || ($state === 'LOGGED_OUT' && ($data['reason'] ?? null) !== 'qr_timeout'));

        return ['line' => $line, 'down' => $down];
    }

    /**
     * The conversation's times, worked out from its stored messages: when each side last wrote, and
     * since when the customer has been waiting: their first message after our last one, or after
     * the moment somebody settled the exchange as needing no answer ({@see settle}).
     */
    public static function recount(string $chatId): object
    {
        $before = DB::table('crm_chats')->where('id', $chatId)->first();
        $m = DB::selectOne(
            'select max(sent_at) as last_at,
                    max(sent_at) filter (where not from_me) as last_in,
                    max(sent_at) filter (where from_me) as last_out,
                    min(sent_at) as first_at,
                    count(*) as n
               from crm_chat_messages where chat_id = ?',
            [$chatId],
        );
        if ($m === null || (int) $m->n === 0) {
            return $before;
        }
        $waiting = DB::selectOne(
            "select min(sent_at) as at from crm_chat_messages
              where chat_id = ? and not from_me
                and sent_at > coalesce(greatest(?::timestamptz, ?::timestamptz), '-infinity')",
            [$chatId, $m->last_out, $before->settled_at],
        )->at;
        $changes = [
            'first_at' => $m->first_at, 'last_at' => $m->last_at, 'last_in_at' => $m->last_in, 'last_out_at' => $m->last_out,
            'messages' => (int) $m->n, 'waiting_since' => $waiting, 'updated_at' => DB::raw('now()'),
        ];
        // A new wait (or none) starts its alerts from zero.
        if ((string) ($before->waiting_since ?? '') !== (string) ($waiting ?? '')) {
            $changes += ['alerts' => 0, 'alerted_at' => null];
        }
        DB::table('crm_chats')->where('id', $chatId)->update($changes);

        return DB::table('crm_chats')->where('id', $chatId)->first();
    }

    /**
     * Nothing is owed in this conversation as it stands: the customer's last word needs no answer
     * (a rep said so, or Claude read it as a closing "thanks"). Whatever they write next is a new wait.
     */
    public static function settle(string $chatId): object
    {
        DB::table('crm_chats')->where('id', $chatId)->update(['settled_at' => DB::raw('last_at')]);

        return self::recount($chatId);
    }

    /**
     * Somebody says a waiting conversation needs no answer (or has had one the system cannot see).
     * The wait ends; a lead that was "answer now" because of it goes back to an ordinary follow-up.
     */
    public static function noAnswerNeeded(string $academyId, object $chat, string $userId): void
    {
        if ($chat->waiting_since === null) {
            return;
        }
        self::settle((string) $chat->id);
        $lead = $chat->lead_id === null ? null
            : DB::table('crm_leads')->where('id', $chat->lead_id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead !== null && $lead->next_action === 'REPLY' && $lead->payment_state === null && $lead->converted_student_id === null) {
            $at = self::clock($academyId, CarbonImmutable::now())->addMinutes(LeadWork::delays($academyId)['retry']);
            self::write((string) $chat->id, $lead, LeadWork::schedule('CONTACT', $at), $userId, ['event' => 'INBOX_SETTLED', 'via' => 'whatsapp_settled']);
        }
    }

    /**
     * Take that back: the conversation waits again since the moment it was waiting from, and a lead
     * nobody has touched meanwhile is "answer now" again.
     *
     * @param  ?string  $settledAt  what `settled_at` was before
     */
    public static function waitAgain(string $academyId, string $chatId, ?string $settledAt, string $userId): void
    {
        DB::table('crm_chats')->where('id', $chatId)->update(['settled_at' => $settledAt]);
        $chat = self::recount($chatId);
        $lead = $chat->lead_id === null || $chat->waiting_since === null ? null
            : DB::table('crm_leads')->where('id', $chat->lead_id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead !== null && $lead->next_action === 'CONTACT' && $lead->payment_state === null && $lead->converted_student_id === null && self::owns($chat, $lead)) {
            self::write($chatId, $lead, LeadWork::schedule('REPLY', self::clock($academyId, CarbonImmutable::now())), $userId, ['event' => 'INBOX_IN', 'via' => 'whatsapp_reopened']);
        }
    }

    /** Find the conversation, or start it. A person first seen without a number is found again by their other id. */
    private function chatFor(string $academyId, object $line, ?string $phone, ?string $lid, ?string $name, CarbonImmutable $sentAt): object
    {
        $key = $phone ?? 'lid:'.$lid;
        $chats = fn () => DB::table('crm_chats')->where('line_id', $line->id);
        $chat = $chats()->where('contact_key', $key)->first();
        if ($chat === null && $lid !== null) {
            $chat = $chats()->where('contact_lid', $lid)->first();
        }
        if ($chat === null) {
            $id = (string) Str::uuid7();
            DB::table('crm_chats')->insert([
                'id' => $id, 'academy_id' => $academyId, 'line_id' => $line->id, 'contact_key' => $key,
                'contact_phone' => $phone, 'contact_lid' => $lid, 'contact_name' => $name,
                'first_at' => self::ts($sentAt), 'last_at' => self::ts($sentAt),
            ]);

            return DB::table('crm_chats')->where('id', $id)->first();
        }

        $changes = [];
        if ($phone !== null && $chat->contact_phone === null && ! $chats()->where('contact_key', $phone)->exists()) {
            $changes += ['contact_key' => $phone, 'contact_phone' => $phone];
        }
        if ($lid !== null && $chat->contact_lid === null) {
            $changes['contact_lid'] = $lid;
        }
        if ($name !== null && $chat->contact_name !== $name) {
            $changes['contact_name'] = $name;
        }
        if ($changes !== []) {
            DB::table('crm_chats')->where('id', $chat->id)->update($changes);
            $chat = DB::table('crm_chats')->where('id', $chat->id)->first();
            if (isset($changes['contact_phone']) && $chat->lead_id !== null) {
                self::givePhone($academyId, (string) $chat->lead_id, (string) $phone);
            }
        }

        return $chat;
    }

    /**
     * WhatsApp hides some people's numbers behind an id of its own, so a lead can be opened without
     * one ({@see leadWithoutNumber}). The day the number shows, the lead gets it, unless another
     * lead has it already.
     */
    private static function givePhone(string $academyId, string $leadId, string $phone): void
    {
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$academyId.':crm:'.$phone]);
        if (DB::table('crm_leads')->where('academy_id', $academyId)->whereNull('deleted_at')->where('whatsapp_phone', $phone)->doesntExist()) {
            DB::table('crm_leads')->where('id', $leadId)->whereNull('deleted_at')->whereNull('whatsapp_phone')->update(['whatsapp_phone' => $phone, 'updated_at' => now()]);
        }
    }

    /**
     * Whose conversation this is: a lead the desk already has, somebody the academy already knows
     * (a parent, a student, a teacher, a colleague), or a new lead, opened when the stranger writes.
     */
    private function link(string $academyId, object $line, object $chat, bool $fromMe, CarbonImmutable $now): object
    {
        $phone = (string) $chat->contact_phone;
        // Supervision's and payments' numbers talk to families and teachers the academy already
        // has: whoever writes is recognised when known, and nobody is made a lead.
        if (self::deskOf($line) !== Desks::SALES) {
            $known = self::knownAs($academyId, $phone);
            if ($known !== null) {
                DB::table('crm_chats')->where('id', $chat->id)->update(['known_as' => $known]);
                $chat->known_as = $known;
            }

            return $chat;
        }
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$academyId.':crm:'.$phone]);
        $leadId = DB::table('crm_leads')->where('academy_id', $academyId)->whereNull('deleted_at')
            ->where('whatsapp_phone', $phone)->orderByDesc('created_at')->value('id');
        $known = $leadId === null ? self::knownAs($academyId, $phone) : null;
        $opened = false;

        if ($leadId === null && $known === null) {
            // We wrote first to a number nobody knows: not a lead until they answer.
            if ($fromMe || ! self::settings($academyId)['auto_lead']) {
                return $chat;
            }
            $leadId = $this->openLead($academyId, $line, $chat, $now);
            $opened = true;
        }
        // A lead opened here starts with the inbox's own task ("answer now", version 0).
        DB::table('crm_chats')->where('id', $chat->id)->update(['lead_id' => $leadId, 'known_as' => $known, 'lead_version' => $opened ? 0 : null]);

        return DB::table('crm_chats')->where('id', $chat->id)->first();
    }

    /** Somebody the academy already has under this number, or null for a stranger. */
    public static function knownAs(string $academyId, string $phone): ?string
    {
        $staff = DB::table('users as u')->join('user_roles as ur', 'ur.user_id', '=', 'u.id')
            ->where('ur.academy_id', $academyId)->where('u.is_active', true)->where('u.phone', $phone)->exists();
        if ($staff) {
            return 'STAFF';
        }
        if (DB::table('teachers')->where('academy_id', $academyId)->whereNull('deleted_at')->where('phone', $phone)->exists()) {
            return 'TEACHER';
        }
        foreach (['guardians' => 'GUARDIAN', 'students' => 'STUDENT'] as $table => $kind) {
            $found = DB::table($table)->where('academy_id', $academyId)->whereNull('deleted_at')
                ->where(fn ($q) => $q->where('whatsapp_phone', $phone)->orWhere('secondary_phone', $phone))->exists();
            if ($found) {
                return $kind;
            }
        }

        return null;
    }

    /**
     * Open a lead for a customer whose number WhatsApp hides. Nobody can be recognised without a
     * number, so it is not done when they first write but once the conversation has been read and is
     * a sale ({@see InboxReader}): a colleague or a parent never becomes a lead by this door.
     */
    public function leadWithoutNumber(string $academyId, object $chat, CarbonImmutable $now): ?string
    {
        if ($chat->lead_id !== null || $chat->known_as !== null || $chat->contact_phone !== null || $chat->last_in_at === null
            || ! self::settings($academyId)['auto_lead']) {
            return null;
        }
        $line = DB::table('crm_inbox_lines')->where('id', $chat->line_id)->whereNull('deleted_at')->first();
        if ($line === null || self::deskOf($line) !== Desks::SALES) {
            return null;
        }
        $leadId = $this->openLead($academyId, $line, $chat, $now);
        if ($chat->last_out_at !== null) {
            DB::table('crm_leads')->where('id', $leadId)->update(['status' => 'CONTACTED']);
        }
        DB::table('crm_chats')->where('id', $chat->id)->update(['lead_id' => $leadId, 'lead_version' => 0]);

        return $leadId;
    }

    private function openLead(string $academyId, object $line, object $chat, CarbonImmutable $now): string
    {
        $department = $line->department !== null && in_array($line->department, array_column(LeadWork::departments($academyId), 'code'), true)
            ? (string) $line->department : null;
        $assignee = $line->user_id !== null && isset(LeadWork::team($academyId)[(string) $line->user_id]) ? (string) $line->user_id : null;
        $task = LeadWork::schedule('REPLY', self::clock($academyId, $now));
        $leadId = (string) Str::uuid();
        DB::table('crm_leads')->insert([
            'id' => $leadId,
            'academy_id' => $academyId,
            'full_name' => $chat->contact_name ?? $chat->contact_phone ?? 'عميل واتساب',
            'whatsapp_phone' => $chat->contact_phone,
            'source' => 'WHATSAPP',
            'department' => $department,
            'assignee_id' => $assignee,
            ...$task,
        ]);
        LeadTimeline::log($academyId, $leadId, LeadTimeline::CREATED, null, $task + ['event' => 'INBOX', 'line' => $line->name], self::actor($line));
        Audit::log('crm_lead.inbox', 'crm_lead', $leadId, $academyId, null, 'SYSTEM', after: [
            'full_name' => $chat->contact_name, 'line' => $line->name, 'department' => $department,
        ]);

        return $leadId;
    }

    /**
     * What the conversation's latest word means for the lead's place in the queue. A lead that is
     * already a student, or whose payment is being chased, keeps the task it has: the conversation's
     * own wait still shows on the inbox list.
     */
    private function touchLead(string $academyId, object $line, object $chat, bool $fromMe, CarbonImmutable $now): void
    {
        $lead = DB::table('crm_leads')->where('id', $chat->lead_id)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null || $lead->converted_student_id !== null || $lead->status === 'SUBSCRIBED' || $lead->payment_state !== null) {
            return;
        }
        $clock = self::clock($academyId, $now);
        $dueNow = $lead->follow_up_at !== null && (
            (string) $lead->follow_up_at < $clock->toDateString()
            || ((string) $lead->follow_up_at === $clock->toDateString() && (string) ($lead->follow_up_time ?? '23:59:59') <= $clock->format('H:i:s'))
        );

        if (! $fromMe) {
            if ($chat->waiting_since === null || ($lead->next_action === 'REPLY' && $dueNow)) {
                return;
            }
            $changes = LeadWork::schedule('REPLY', $clock);
            if ($lead->status === 'LOST') {
                $changes += ['status' => 'NEW', 'lost_reason' => null];
            }
            self::write((string) $chat->id, $lead, $changes, self::actor($line), ['event' => 'INBOX_IN', 'line' => $line->name]);

            return;
        }

        // The rep answered. Worth writing down only when it settles something: a customer who was
        // waiting, or a new lead nobody had contacted.
        if ($lead->status === 'LOST' || ($lead->next_action !== 'REPLY' && $lead->status !== 'NEW')) {
            return;
        }
        $changes = [];
        if ($lead->status === 'NEW') {
            $changes['status'] = 'CONTACTED';
        }
        if ($lead->assignee_id === null && $line->user_id !== null && isset(LeadWork::team($academyId)[(string) $line->user_id])) {
            $changes['assignee_id'] = (string) $line->user_id;
        }
        if ($lead->next_action === 'REPLY' || $lead->follow_up_at === null || $dueNow) {
            // Answered: look again when the desk's own "try again" delay has passed. If the customer
            // writes before that, they come back as "answer now" by themselves.
            $changes += LeadWork::schedule('CONTACT', $clock->copy()->addMinutes(LeadWork::delays($academyId)['retry']));
        }
        if ($changes !== []) {
            self::write((string) $chat->id, $lead, $changes, self::actor($line), ['event' => 'CONTACT', 'result' => 'CONTACTED', 'via' => 'whatsapp']);
        }
    }

    /**
     * Move a lead's task on the inbox's behalf, and remember the lead as it was left: while nobody
     * touches it after, the task is still the inbox's own ({@see owns}).
     *
     * @param  array<string, mixed>  $changes
     * @param  array<string, mixed>  $meta
     */
    public static function write(string $chatId, object $lead, array $changes, string $actor, array $meta, ?string $note = null): void
    {
        LeadWork::write($lead, $changes, $actor, $meta, $note);
        DB::table('crm_chats')->where('id', $chatId)->update(['lead_version' => $lead->work_version + 1]);
    }

    /**
     * Is the lead's task the inbox's own to move? Yes when there is none, or when the lead is
     * exactly as this conversation last left it. A day a person chose is never the inbox's.
     */
    public static function owns(object $chat, object $lead): bool
    {
        return $lead->follow_up_at === null
            || ($chat->lead_version !== null && (int) $chat->lead_version === (int) $lead->work_version);
    }

    public static function actor(object $line): string
    {
        return $line->user_id !== null ? (string) $line->user_id : self::SYSTEM_USER_ID;
    }

    /** Now, on the academy's own clock. */
    public static function clock(string $academyId, CarbonImmutable $now): Carbon
    {
        return Carbon::instance($now)->setTimezone(self::timezone($academyId));
    }

    public static function timezone(string $academyId): string
    {
        return (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC');
    }

    /** @return array{phone?: string} */
    private static function phoneOf(string $jid): array
    {
        $digits = preg_replace('/\D+/', '', explode(':', explode('@', $jid)[0])[0]) ?? '';

        return preg_match('/^[1-9][0-9]{7,14}$/', $digits) === 1 ? ['phone' => '+'.$digits] : [];
    }
}
