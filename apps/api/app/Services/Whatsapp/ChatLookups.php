<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Ai\AssistantTools;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Support\AuthContext;
use App\Support\DataTable;
use App\Support\Entitlement;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * What was written on the academy's read-only WhatsApp numbers ({@see Inbox}, {@see GroupInbox}),
 * looked up: who was answered late, a conversation found by a person's name, what was said in it,
 * and the notes of عين المدير. All of it is READ ONLY.
 *
 * Two readers: the panel assistant ({@see AssistantTools}), for the owner alone,
 * across the three desks; and a desk's own assistant ({@see DeskAgentTools}), for its desk only
 * and never the notes.
 *
 * A phone number and a link never leave here: a contact nobody named is "the number ending 3334".
 * What cannot be seen is said with every answer (no number linked, one that dropped, how many days
 * are kept), so silence is never read as "nothing happened". Runs inside the academy's context, and
 * every query names the academy: a Super Admin inside one can read every academy's rows.
 */
final class ChatLookups
{
    /** The panel assistant's look-ups that read WhatsApp. */
    public const NAMES = ['whatsapp_replies', 'whatsapp_conversations', 'whatsapp_messages', 'whatsapp_payment_requests', 'whatsapp_notes'];

    public const FOUND = 15;

    private const LATE_LISTED = 40;

    private const BODY = 400;

    /** The owner and the Super Admin only: the team is not shown each other's conversations. */
    public static function offered(AuthContext $ctx): bool
    {
        return in_array($ctx->role, LeadWork::MANAGERS, true) && $ctx->can('settings.manage')
            && Desks::ready() && Entitlement::check($ctx, Desks::CAPABILITY);
    }

    // ── what can be seen at all ──────────────────────────────────────────────

    /**
     * The numbers whose messages are read, and what is therefore missing.
     *
     * @return array{numbers: list<array<string, mixed>>, messages_kept_days: int, note: ?string}
     */
    public static function coverage(string $academyId, ?string $desk = null): array
    {
        $zone = Inbox::timezone($academyId);
        $lines = self::lines($academyId, $desk);
        $down = $lines->filter(fn (object $l): bool => $l->status !== 'CONNECTED')->pluck('name');
        $notes = [];
        if ($lines->isEmpty()) {
            $notes[] = 'No WhatsApp number is linked for reading'.($desk !== null ? ' on this desk' : '').', so nothing written there can be seen. Say this plainly: it does not mean nobody wrote or nobody was late.';
        }
        if ($down->isNotEmpty()) {
            $notes[] = 'Not linked right now, so what is written on it is not seen: '.$down->implode(', ').'.';
        }

        return [
            'numbers' => $lines->map(fn (object $l): array => [
                'number' => (string) $l->name, 'desk' => Inbox::deskOf($l), 'used_by' => $l->rep,
                'linked_now' => $l->status === 'CONNECTED',
                'read_since' => CarbonImmutable::parse((string) $l->created_at)->setTimezone($zone)->format('Y-m-d H:i'),
            ])->values()->all(),
            'messages_kept_days' => Inbox::settings($academyId)['keep_days'],
            'note' => $notes === [] ? null : implode(' ', $notes),
        ];
    }

    // ── who was late ─────────────────────────────────────────────────────────

    /**
     * One day on the read-only numbers: each number's exact counts, and the people who waited past
     * the desk's own limit, answered in the end or still waiting. Minutes start when the desk opens
     * for a message that came outside its hours, as the alerts count them.
     *
     * @return array<string, mixed>
     */
    public static function replies(string $academyId, CarbonImmutable $day, ?string $desk, CarbonImmutable $now): array
    {
        $zone = Inbox::timezone($academyId);
        $settings = Inbox::settings($academyId);
        $rules = Desks::replyRules($academyId, $settings);
        $dayStart = $day->setTimezone($zone)->startOfDay();
        $today = $dayStart->equalTo($now->setTimezone($zone)->startOfDay());

        $late = [];
        $answered = 0;
        $seen = [];
        foreach (self::asks($academyId, $dayStart, $desk, $today) as $a) {
            // Two of the academy's numbers in one group see the same message.
            if ($a->jid !== null && isset($seen[$a->jid.'|'.$a->asked_at])) {
                continue;
            }
            $seen[$a->jid.'|'.$a->asked_at] = true;
            $asked = CarbonImmutable::parse((string) $a->asked_at)->setTimezone($zone);
            $end = $a->replied_at !== null ? CarbonImmutable::parse((string) $a->replied_at) : $now;
            $from = InboxAlerts::counted($asked, $settings);
            $minutes = $from->greaterThan($end) ? 0 : (int) $from->diffInMinutes($end, true);
            $rule = $rules[Inbox::deskOf($a)];
            if ($minutes < $rule['reply_minutes']) {
                $answered += $a->replied_at !== null ? 1 : 0;

                continue;
            }
            $late[] = [
                'who' => self::name($academyId, $a), 'where' => $a->source === 'GROUP' ? 'group' : 'private chat', 'desk' => Inbox::deskOf($a),
                'number' => (string) $a->line_name, 'whose_number' => $a->rep, 'wrote_at' => $asked->format('Y-m-d H:i'),
                'waited_minutes' => $minutes, 'answer' => $a->replied_at !== null ? 'answered late' : 'STILL WAITING',
                'missed' => $minutes >= $rule['escalate_minutes'],
                'first_words' => self::words($a->kind, $a->body, 160), 'conversation_id' => (string) $a->chat_id,
            ];
        }
        usort($late, fn (array $a, array $b): int => [$b['answer'] === 'STILL WAITING', $b['waited_minutes']] <=> [$a['answer'] === 'STILL WAITING', $a['waited_minutes']]);

        return [
            'day' => $dayStart->toDateString(),
            'working_hours' => $settings['all_day'] ? 'round the clock' : $settings['from'].'–'.$settings['to'],
            'late_after_minutes' => collect($rules)->when($desk !== null, fn ($r) => $r->only([$desk]))->map(fn (array $r): int => $r['reply_minutes'])->all(),
            'late_total' => count($late),
            'late' => array_slice($late, 0, self::LATE_LISTED),
            'answered_in_time' => $answered,
            'per_number' => array_values(array_map(fn (array $n): array => [
                'number' => $n['name'], 'desk' => $n['desk'], 'used_by' => $n['user_name'],
                'times_somebody_wrote' => $n['asks'], 'answered' => $n['answered'],
                'average_minutes_to_answer' => $n['avg_minutes'], 'slowest_minutes' => $n['worst_minutes'],
                'private_chats_waiting_now' => $n['waiting_now'],
            ], array_filter(DeskWatch::numbers($academyId, $dayStart), fn (array $n): bool => $desk === null || $n['desk'] === $desk))),
            'how_to_read' => 'waited_minutes is counted from the opening hour when somebody wrote outside working hours; average and slowest are plain clock minutes. A closing "thanks" or a remark between people in a group needs no answer: read first_words before calling somebody late. Phone calls are not seen.',
            'seen' => self::coverage($academyId, $desk),
        ];
    }

    /**
     * Each time somebody started waiting that day (and, today, who has been waiting since before),
     * with when they were answered.
     *
     * @return list<object>
     */
    private static function asks(string $academyId, CarbonImmutable $dayStart, ?string $desk, bool $today): array
    {
        $from = Inbox::ts($dayStart);
        $to = Inbox::ts($dayStart->addDay());
        $back = Inbox::ts($dayStart->subDays($today ? 7 : 1));
        $onDesk = $desk !== null ? "and coalesce(l.desk, 'SALES') = ?" : '';
        // Waiting since before that day still counts today; a day gone by is told by its own messages.
        $since = $today ? "(a.sent_at >= ? or (a.replied_at is null and a.sent_at >= '{$back}'))" : 'a.sent_at >= ?';
        $bind = [$academyId, $back, $to, ...($desk !== null ? [$desk] : []), $from];

        $part = fn (string $source, string $messages, string $chats, string $ours, string $contact, string $where): string => "
            select '{$source}' as source, a.chat_id, a.sent_at as asked_at, a.replied_at, a.kind, a.body, l.name as line_name, l.desk, u.full_name as rep, {$contact}
              from (
                select m.chat_id, m.sent_at, m.kind, m.body, {$ours} as ours,
                       lag({$ours}) over (partition by m.chat_id order by m.sent_at, m.id) as prev_ours,
                       (select min(x.sent_at) from {$messages} x where x.chat_id = m.chat_id and ".str_replace('m.', 'x.', $ours)." and x.sent_at > m.sent_at) as replied_at
                  from {$messages} m where m.academy_id = ? and m.sent_at >= ? and m.sent_at < ?) a
              join {$chats} c on c.id = a.chat_id
              join crm_inbox_lines l on l.id = c.line_id and l.deleted_at is null
              left join users u on u.id = l.user_id
             where not a.ours and (a.prev_ours is null or a.prev_ours) {$onDesk} and {$since}
               -- Settled by somebody as needing no answer, or older than the number itself: not a wait.
               and (a.replied_at is not null or c.waiting_since is not null) and a.sent_at >= l.created_at and {$where}";

        return DB::select(
            $part('CHAT', 'crm_chat_messages', 'crm_chats', 'm.from_me',
                'c.contact_name, c.contact_phone, c.known_as, c.lead_id, null::text as group_name, null::text as jid',
                "(c.known_as is null or (c.known_as <> 'STAFF' and (c.known_as <> 'TEACHER' or l.desk <> 'SALES')))")
            .' union all '
            .$part('GROUP', 'whatsapp_group_messages', 'whatsapp_group_chats', "(m.from_me or coalesce(m.known_as, '') = 'STAFF')",
                'null::text, null::text, null::text, null::uuid, c.name, c.jid',
                // The desks' own team groups: colleagues talking, nobody is owed an answer there.
                'not exists (select 1 from whatsapp_groups wg where wg.academy_id = c.academy_id and wg.jid = c.jid and wg.desk is not null)')
            .' order by asked_at desc limit 400',
            [...$bind, ...$bind],
        );
    }

    // ── a conversation, found and read ───────────────────────────────────────

    /**
     * Conversations by a name (the contact's, a parent's, a student's, a teacher's, a group's), by
     * the last digits of a number, by the words in them, by desk or by day; the latest first.
     *
     * @param  array{name?: ?string, words?: ?string, desk?: ?string, day?: ?CarbonImmutable}  $by
     * @return list<array{source: string, id: string, name: string, known_as: ?string, desk: string, line: string, rep: ?string, last_at: string, waiting_since: ?string, match: ?string}>
     */
    public static function find(string $academyId, array $by, int $limit = self::FOUND): array
    {
        $name = trim((string) ($by['name'] ?? ''));
        $words = trim((string) ($by['words'] ?? ''));
        $digits = preg_replace('/\D+/', '', $name) ?? '';
        $numeric = strlen($digits) >= 4 && preg_match('/^[\d\s+().-]+$/', $name) === 1;

        $scope = function (Builder $q, string $messages) use ($by, $words, $academyId): Builder {
            return $q->where('c.academy_id', $academyId)->whereNull('l.deleted_at')
                ->when($by['desk'] ?? null, fn ($w, $desk) => $w->where('l.desk', $desk))
                ->when($by['day'] ?? null, fn ($w, CarbonImmutable $day) => $w->whereExists(fn ($e) => $e->select(DB::raw(1))->from("{$messages} as dm")
                    ->whereColumn('dm.chat_id', 'c.id')->where('dm.sent_at', '>=', Inbox::ts($day))->where('dm.sent_at', '<', Inbox::ts($day->addDay()))))
                ->when($words !== '', fn ($w) => $w->whereExists(function ($e) use ($messages, $words): void {
                    $e->select(DB::raw(1))->from("{$messages} as wm")->whereColumn('wm.chat_id', 'c.id');
                    DataTable::search($e, $words, ['wm.body']);
                }));
        };
        $base = ['c.id', 'l.name as line_name', 'l.desk', 'u.full_name as rep', 'c.last_at', 'c.waiting_since'];

        $chats = $scope(DB::table('crm_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')->leftJoin('users as u', 'u.id', '=', 'l.user_id'), 'crm_chat_messages')
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhere('c.known_as', '<>', 'STAFF'))
            ->when($numeric, fn ($q) => $q->where('c.contact_phone', 'like', '%'.$digits))
            ->when($name !== '' && ! $numeric, fn ($q) => $q->where(function ($w) use ($name, $academyId): void {
                $w->where(fn ($o) => DataTable::search($o, $name, ['c.contact_name']))
                    ->orWhereExists(fn ($e) => self::named($e, 'crm_leads as d', $name, ['d.full_name', 'd.prospect_name'])->whereColumn('d.id', 'c.lead_id'))
                    ->orWhereIn('c.contact_phone', self::phonesOf($academyId, $name));
            }))
            ->orderByDesc('c.last_at')->limit($limit)
            ->get([...$base, 'c.contact_name', 'c.contact_phone', 'c.known_as', 'c.lead_id'])
            ->each(fn (object $c) => $c->source = 'CHAT');

        $groups = $scope(DB::table('whatsapp_group_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')->leftJoin('users as u', 'u.id', '=', 'l.user_id'), 'whatsapp_group_messages')
            ->when($numeric, fn ($q) => $q->whereExists(fn ($e) => $e->select(DB::raw(1))->from('whatsapp_group_messages as pm')
                ->whereColumn('pm.chat_id', 'c.id')->where('pm.from_phone', 'like', '%'.$digits)))
            ->when($name !== '' && ! $numeric, fn ($q) => $q->where(function ($w) use ($name, $academyId): void {
                $w->where(fn ($o) => DataTable::search($o, $name, ['c.name']))
                    ->orWhereExists(fn ($e) => self::named($e, 'whatsapp_group_messages as nm', $name, ['nm.from_name'])->whereColumn('nm.chat_id', 'c.id'))
                    ->orWhereExists(fn ($e) => $e->select(DB::raw(1))->from('whatsapp_group_messages as pm')
                        ->whereColumn('pm.chat_id', 'c.id')->whereIn('pm.from_phone', self::phonesOf($academyId, $name)));
            }))
            ->orderByDesc('c.last_at')->limit($limit)
            ->get([...$base, 'c.name as group_name'])
            ->each(fn (object $c) => $c->source = 'GROUP');

        return $chats->concat($groups)->sortByDesc('last_at')->take($limit)->values()->map(fn (object $c): array => [
            'source' => (string) $c->source, 'id' => (string) $c->id, 'name' => self::name($academyId, $c),
            'known_as' => $c->known_as ?? null, 'desk' => Inbox::deskOf($c), 'line' => (string) $c->line_name, 'rep' => $c->rep,
            'last_at' => (string) $c->last_at, 'waiting_since' => $c->waiting_since !== null ? (string) $c->waiting_since : null,
            'match' => $words === '' ? null : self::match($c->source, (string) $c->id, $words),
        ])->all();
    }

    /**
     * What was written in one conversation, oldest first: the latest messages, or those of a
     * stretch of days. Null when it is not one of the academy's (or not one of that desk's).
     *
     * @return ?array{name: string, source: string, desk: string, line: string, rep: ?string, waiting_since: ?string, more_before: bool,
     *     messages: list<array{at: CarbonImmutable, who: string, text: string}>}
     */
    public static function thread(string $academyId, string $id, int $limit, ?CarbonImmutable $from = null, ?CarbonImmutable $to = null, ?string $desk = null): ?array
    {
        if (! Str::isUuid($id)) {
            return null;
        }
        $zone = Inbox::timezone($academyId);
        foreach (['CHAT' => ['crm_chats', 'crm_chat_messages'], 'GROUP' => ['whatsapp_group_chats', 'whatsapp_group_messages']] as $source => [$chats, $table]) {
            $chat = DB::table("{$chats} as c")->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')->leftJoin('users as u', 'u.id', '=', 'l.user_id')
                ->where('c.id', $id)->where('c.academy_id', $academyId)->whereNull('l.deleted_at')
                ->when($desk !== null, fn ($q) => $q->where('l.desk', $desk))
                ->when($source === 'CHAT', fn ($q) => $q->where(fn ($k) => $k->whereNull('c.known_as')->orWhere('c.known_as', '<>', 'STAFF')))
                ->first(['c.*', 'l.name as line_name', 'l.desk', 'u.full_name as rep', ...($source === 'GROUP' ? ['c.name as group_name'] : [])]);
            if ($chat === null) {
                continue;
            }
            $chat->source = $source;
            $rows = DB::table($table)->where('chat_id', $id)
                ->when($from !== null, fn ($q) => $q->where('sent_at', '>=', Inbox::ts($from)))
                ->when($to !== null, fn ($q) => $q->where('sent_at', '<', Inbox::ts($to)))
                ->orderByDesc('sent_at')->orderByDesc('id')->limit($limit + 1)->get();
            $more = $rows->count() > $limit;
            $names = [];
            $other = $source === 'CHAT' ? self::name($academyId, $chat) : null;

            return [
                'name' => self::name($academyId, $chat), 'source' => $source, 'desk' => Inbox::deskOf($chat), 'line' => (string) $chat->line_name,
                'rep' => $chat->rep, 'waiting_since' => $chat->waiting_since !== null ? (string) $chat->waiting_since : null, 'more_before' => $more,
                'messages' => $rows->take($limit)->reverse()->values()->map(function (object $m) use ($academyId, $zone, $chat, $other, &$names): array {
                    if ($m->from_me) {
                        $who = 'US'.($chat->rep !== null ? " ({$chat->rep})" : " ({$chat->line_name})");
                    } elseif ($other !== null) {
                        $who = $other;
                    } else {
                        $key = (string) ($m->from_phone ?? $m->from_name ?? '');
                        $who = $names[$key] ??= self::member($academyId, $m);
                    }

                    return ['at' => CarbonImmutable::parse((string) $m->sent_at)->setTimezone($zone), 'who' => $who, 'text' => self::words($m->kind, $m->body, self::BODY)];
                })->all(),
            ];
        }

        return null;
    }

    // ── عين المدير's notes ───────────────────────────────────────────────────

    /**
     * What the review noted for the owner: a stretch of days, or everything he has not dealt with.
     *
     * @return array<string, mixed>
     */
    public static function notes(string $academyId, ?CarbonImmutable $from, ?CarbonImmutable $to, ?string $desk): array
    {
        $rows = DB::table('whatsapp_findings as f')->leftJoin('users as u', 'u.id', '=', 'f.user_id')
            ->where('f.academy_id', $academyId)->where('f.status', '!=', 'WRONG')
            ->when($from === null, fn ($q) => $q->where('f.status', 'OPEN'))
            ->when($from !== null, fn ($q) => $q->where('f.day', '>=', $from->toDateString())->where('f.day', '<=', ($to ?? $from)->toDateString()))
            ->when($desk !== null, fn ($q) => $q->where('f.desk', $desk))
            ->orderByRaw("case f.severity when 'HIGH' then 0 when 'MEDIUM' then 1 else 2 end")->orderByDesc('f.created_at')->limit(41)
            ->get(['f.day', 'f.desk', 'f.kind', 'f.severity', 'f.title', 'f.detail', 'f.advice', 'f.contact', 'f.status', 'f.chat_id', 'u.full_name']);
        $on = collect(Desks::DESKS)->filter(fn (string $d): bool => ($desk === null || $d === $desk) && DeskWatch::state($academyId, $d) !== null)->values()->all();

        return array_filter([
            'listed' => $from === null ? 'every note still open' : $from->toDateString().' to '.($to ?? $from)->toDateString(),
            'notes' => $rows->take(40)->map(fn (object $f): array => [
                'day' => (string) $f->day, 'desk' => $f->desk, 'kind' => $f->kind, 'importance' => $f->severity, 'state' => $f->status === 'DONE' ? 'dealt with' : 'open',
                'title' => self::scrub((string) $f->title), 'detail' => self::scrub((string) $f->detail), 'what_to_do' => self::scrub((string) $f->advice),
                'with' => self::scrub((string) $f->contact), 'staff' => $f->full_name, 'conversation_id' => (string) $f->chat_id,
            ])->all(),
            'reviewed_desks' => $on,
            'note' => trim(($on === [] ? 'The review of conversations is switched off, so no new notes are being written. ' : '')
                .($rows->count() > 40 ? 'Only the first 40 are listed.' : '')) ?: null,
        ], fn (mixed $v): bool => $v !== null);
    }

    // ── shared ───────────────────────────────────────────────────────────────

    /** The other side of a conversation, called what the academy's own records call them. */
    public static function name(string $academyId, object $c): string
    {
        if (($c->source ?? null) === 'GROUP' || isset($c->group_name)) {
            return self::scrub(trim((string) ($c->group_name ?? '')) ?: 'a group with no name');
        }
        $lead = isset($c->lead_id) ? DB::table('crm_leads')->where('academy_id', $academyId)->where('id', $c->lead_id)->whereNull('deleted_at')->value('full_name') : null;

        return self::called(DeskWatch::personName($academyId, $c->known_as ?? null, $c->contact_phone ?? null) ?? $lead ?? $c->contact_name ?? null, $c->contact_phone ?? null);
    }

    /** Message text as it may be handed on: no links, no phone or account numbers. */
    public static function scrub(string $text): string
    {
        $text = preg_replace('~\b(?:https?://|www\.)\S+|\b[\w-]+\.(?:com|net|org|me|app|io|link|ly)/\S+~iu', '[link]', $text) ?? '';

        return preg_replace_callback('/\+?[0-9٠-٩](?:[\s().-]?[0-9٠-٩]){8,}/u', function (array $m): string {
            // A date with its hour is as long as a phone number and is not one.
            if (preg_match('/^(?:(?:19|20)\d\d[ .-]\d{1,2}[ .-]\d{1,2}|\d{1,2}[ .-]\d{1,2}[ .-](?:19|20)\d\d)(?:\s\d{1,2})?$/', $m[0]) === 1) {
                return $m[0];
            }

            return '[…'.mb_substr(preg_replace('/[^0-9٠-٩]+/u', '', $m[0]) ?? '', -4).']';
        }, $text) ?? '';
    }

    /** One message's words; a picture or a voice note is said to be one. */
    public static function words(?string $kind, ?string $body, int $max): string
    {
        $text = self::scrub(mb_substr(trim((string) $body), 0, $max));

        return $kind === null || $kind === 'text' ? $text : trim("[{$kind}] {$text}");
    }

    private static function called(?string $name, ?string $phone): string
    {
        $name = trim((string) $name);
        // A contact whose only name is their number.
        if ($name === '' || preg_match('/^[\d\s+().-]+$/', $name) === 1) {
            return $phone !== null && $phone !== '' ? 'the number ending '.substr($phone, -4) : 'an unknown number';
        }

        return self::scrub($name);
    }

    /** Somebody writing in a group. */
    private static function member(string $academyId, object $m): string
    {
        $kind = match ($m->known_as ?? null) {
            'STAFF' => 'STAFF', 'TEACHER' => 'TEACHER', 'GUARDIAN' => 'PARENT', 'STUDENT' => 'STUDENT', default => 'MEMBER',
        };
        $name = $kind === 'STAFF' && $m->from_phone !== null
            ? DB::table('users as u')->join('user_roles as r', 'r.user_id', '=', 'u.id')->where('r.academy_id', $academyId)->where('u.phone', $m->from_phone)->value('u.full_name')
            : DeskWatch::personName($academyId, $m->known_as ?? null, $m->from_phone);

        return $kind.' '.self::called($name ?? $m->from_name, $m->from_phone);
    }

    /** @return Collection<int, object> */
    private static function lines(string $academyId, ?string $desk): Collection
    {
        return DB::table('crm_inbox_lines as l')->leftJoin('users as u', 'u.id', '=', 'l.user_id')
            ->where('l.academy_id', $academyId)->whereNull('l.deleted_at')
            // A number that was added and never scanned has never been read.
            ->whereNotNull('l.connected_at')
            ->when($desk !== null, fn ($q) => $q->where('l.desk', $desk))
            ->orderBy('l.created_at')->get(['l.id', 'l.name', 'l.desk', 'l.status', 'l.created_at', 'u.full_name as rep']);
    }

    /** The first line of a conversation that has the words asked for. */
    private static function match(string $source, string $chatId, string $words): ?string
    {
        $q = DB::table($source === 'GROUP' ? 'whatsapp_group_messages' : 'crm_chat_messages')->where('chat_id', $chatId);
        DataTable::search($q, $words, ['body']);
        $m = $q->orderByDesc('sent_at')->first(['kind', 'body']);

        return $m !== null ? self::words($m->kind, $m->body, 200) : null;
    }

    /** @param list<string> $columns */
    private static function named(Builder $e, string $table, string $name, array $columns): Builder
    {
        $e->select(DB::raw(1))->from($table);
        DataTable::search($e, $name, $columns);

        return $e;
    }

    /**
     * The numbers of everybody on file under a name: a parent by theirs or by a child's, a student,
     * a teacher. That is how "what was said to Yusuf's mother" finds her chat.
     *
     * @return list<string>
     */
    private static function phonesOf(string $academyId, string $name): array
    {
        $guardians = DB::table('guardians as g')->where('g.academy_id', $academyId)->whereNull('g.deleted_at')
            ->where(fn ($q) => $q->where(fn ($o) => DataTable::search($o, $name, ['g.full_name']))
                ->orWhereExists(fn ($e) => self::named($e, 'students as s', $name, ['s.full_name'])->whereColumn('s.guardian_id', 'g.id')->whereNull('s.deleted_at')))
            ->limit(50)->get(['g.whatsapp_phone', 'g.secondary_phone']);
        $students = DB::table('students as s')->where('s.academy_id', $academyId)->whereNull('s.deleted_at');
        DataTable::search($students, $name, ['s.full_name']);
        $teachers = DB::table('teachers as t')->where('t.academy_id', $academyId)->whereNull('t.deleted_at');
        DataTable::search($teachers, $name, ['t.full_name']);

        return $guardians->concat($students->limit(50)->get(['s.whatsapp_phone', 's.secondary_phone']))
            ->flatMap(fn (object $p): array => [$p->whatsapp_phone, $p->secondary_phone])
            ->concat($teachers->limit(50)->pluck('phone'))
            ->filter()->unique()->values()->all();
    }
}
