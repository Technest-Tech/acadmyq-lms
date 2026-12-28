<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\Inbox;
use App\Services\Crm\UrgentMatters;
use App\Support\Entitlement;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Throwable;

/**
 * أقسام الواتساب (opt-in `whatsapp.desks`, Ahmed 2026-12-26, Alrayan first): the academy's three
 * desks — sales, supervision, payments — each with the number it sends its reminders from, the
 * places those reminders go (a staff group, or a person privately), and the read-only numbers it
 * is listened on.
 *
 * This class only answers questions for the engines that already send: "which number does this
 * desk send from?", "who hears this desk's notices?". It sends nothing itself. Every answer is
 * "the academy's own number, as before" for an academy that does not hold the feature or has set
 * nothing up, so no other academy's WhatsApp changes by a message.
 *
 * A desk's number that is not linked (never scanned, or logged out) does not hold its messages
 * back: they leave from the academy's own number until the desk's number is linked again.
 */
final class Desks
{
    public const CAPABILITY = 'whatsapp.desks';

    public const SALES = 'SALES';

    public const SUPERVISION = 'SUPERVISION';

    public const PAYMENTS = 'PAYMENTS';

    public const DESKS = [self::SALES, self::SUPERVISION, self::PAYMENTS];

    /** The staff alerts ({@see GroupAlertCatalog}) each desk may send to its destinations. */
    public const ALERTS = [
        self::SALES => [GroupAlertCatalog::TRIAL_STARTED, GroupAlertCatalog::TRIAL_NOT_MARKED],
        self::SUPERVISION => [
            GroupAlertCatalog::SESSION_STARTED, GroupAlertCatalog::SESSION_NOT_MARKED,
            GroupAlertCatalog::GROUP_LESSON_NOT_MARKED, GroupAlertCatalog::REPORT_OVERDUE,
        ],
        self::PAYMENTS => [
            GroupAlertCatalog::PAYMENT_RECEIVED, GroupAlertCatalog::PAYMENT_OVERDUE,
            GroupAlertCatalog::PACKAGE_LOW, GroupAlertCatalog::PACKAGE_ENDED,
            GroupAlertCatalog::SUBSCRIPTION_FINISHED, GroupAlertCatalog::SUBSCRIPTION_UNPAID,
        ],
    ];

    /** The sales desk's late follow-ups, at the hours the desk picked (CRM reminders). */
    public const FOLLOWUPS = 'FOLLOWUPS';

    /** Somebody wrote to one of the desk's read-only numbers and nobody has answered. */
    public const WAITING = 'WAITING';

    /** The day on the desk's read-only numbers, in a few lines. */
    public const DAILY_REPORT = 'DAILY_REPORT';

    /** One of the desk's numbers dropped and has to be linked again. */
    public const LINE_DOWN = 'LINE_DOWN';

    /**
     * A payment a customer reported on any read number ({@see PaymentClaims}): the ones recorded
     * by themselves, and the ones somebody has to record.
     */
    public const WA_PAYMENTS = 'WA_PAYMENTS';

    /**
     * What the review of the desk's conversations found ({@see DeskWatch}): an important note at
     * once, and the day's notes at the report's hour. For the owner, not for the team.
     */
    public const WATCH = 'WATCH';

    /**
     * A customer the sales desk left waiting too long, or something urgent nobody dealt with
     * ({@see UrgentMatters}): a private word to a person. A group that hears it is told nothing by it.
     */
    public const URGENT = 'URGENT';

    /** A desk's own notices: what its destinations may hear besides the staff alerts. */
    public const NOTICES = [
        self::SALES => [self::FOLLOWUPS, self::WAITING, self::DAILY_REPORT, self::LINE_DOWN, self::WATCH, self::URGENT],
        self::SUPERVISION => [self::WAITING, self::DAILY_REPORT, self::LINE_DOWN, self::WATCH],
        self::PAYMENTS => [self::WA_PAYMENTS, self::WAITING, self::DAILY_REPORT, self::LINE_DOWN, self::WATCH],
    ];

    /**
     * A private message to a family or a teacher belongs to the desk that owns its subject: bills
     * and statements are the payments desk's, lesson messages the supervision desk's. A caller may
     * also name the desk itself (`meta.desk`). Anything else leaves from the academy's own number.
     */
    private const SEND_DESK = [
        'TYPE1_BILLING' => self::PAYMENTS,
        'SUBSTITUTE_WEEKLY' => self::PAYMENTS,
        'TYPE2_LESSON' => self::SUPERVISION,
        'GROUP_ABSENCE' => self::SUPERVISION,
    ];

    /** What the office sends by hand about money (a bill, a receipt, a balance) is the payments desk's too. */
    private const SEND_DESK_BY_REF = ['invoice' => self::PAYMENTS, 'receipt' => self::PAYMENTS, 'balance' => self::PAYMENTS];

    /** The sales desk's reminders of a trial lesson, to the family and the teacher. */
    public const TRIAL_DEFAULTS = ['enabled' => false, 'lead_minutes' => 30, 'at_start' => true, 'parent' => true, 'teacher' => true];

    /** A number that can be sent from: linked now, or linked and coming back. */
    private const USABLE = ['CONNECTED', 'DISCONNECTED'];

    private static bool $ready = false;

    /**
     * Are the tables there? During a deploy the code can run for a few minutes before the migration
     * does; until then every answer is "the academy's own number".
     */
    public static function ready(): bool
    {
        return self::$ready = self::$ready || Schema::hasTable('whatsapp_desks');
    }

    public static function on(string $academyId): bool
    {
        return self::ready() && Entitlement::hasCapability($academyId, self::CAPABILITY);
    }

    /**
     * The desk a private message belongs to, or null for the academy's own number.
     *
     * @param  array<string, mixed>  $meta
     */
    public static function deskOfSend(array $meta): ?string
    {
        $type = (string) ($meta['automation_type'] ?? '');
        $desk = $meta['desk'] ?? self::SEND_DESK[$type]
            ?? ($type === 'MANUAL' ? (self::SEND_DESK_BY_REF[(string) ($meta['ref_type'] ?? '')] ?? null) : null);

        return is_string($desk) && in_array($desk, self::DESKS, true) ? $desk : null;
    }

    /**
     * The number a desk sends from, when that is not the academy's own. Runs inside the academy's
     * context. Null means "the academy's own number": no desk row, no number chosen, the number not
     * linked, or the feature switched off.
     *
     * @return ?array{line_id: string, token: string}
     */
    public static function sender(string $academyId, string $desk): ?array
    {
        if (! self::ready()) {
            return null;
        }
        $line = DB::table('whatsapp_desks as d')
            ->join('whatsapp_send_lines as l', 'l.id', '=', 'd.send_line_id')
            ->where('d.academy_id', $academyId)->where('d.desk', $desk)
            ->whereNull('l.deleted_at')->whereIn('l.status', self::USABLE)
            ->first(['l.id', 'l.token']);
        $token = $line !== null ? self::decrypt($line->token) : null;
        if ($token === null || ! Entitlement::hasCapability($academyId, self::CAPABILITY)) {
            return null;
        }

        return ['line_id' => (string) $line->id, 'token' => $token];
    }

    /**
     * The academy's own number, when it can be sent from: linked now, or linked and coming back.
     * Runs inside the academy's context.
     */
    public static function ownToken(string $academyId): ?string
    {
        $row = DB::table('academy_automation_settings')->where('academy_id', $academyId)->first(['wasender_token', 'wasender_session_status']);

        return $row !== null && in_array(strtoupper((string) $row->wasender_session_status), self::USABLE, true)
            ? self::decrypt($row->wasender_token)
            : null;
    }

    /**
     * How the staff alerts and lesson reminders are split between numbers, or null when the
     * academy has one number only (every academy without the feature).
     *
     *   lines   the usable extra numbers: line id → its token;
     *   lesson  the number private lesson reminders leave from (the supervision desk's), null = own;
     *   trial   the number private trial reminders leave from (the sales desk's), null = own.
     *
     * A destination names its own number (`whatsapp_groups.send_line_id`); one that names no usable
     * number is posted to from the academy's own.
     *
     * @return ?array{lines: array<string, string>, lesson: ?string, trial: ?string}
     */
    public static function routes(string $academyId): ?array
    {
        if (! self::ready()) {
            return null;
        }
        $rows = DB::table('whatsapp_send_lines')->where('academy_id', $academyId)
            ->whereNull('deleted_at')->whereIn('status', self::USABLE)->get(['id', 'token']);
        if ($rows->isEmpty() || ! Entitlement::hasCapability($academyId, self::CAPABILITY)) {
            return null;
        }
        $lines = [];
        foreach ($rows as $row) {
            $token = self::decrypt($row->token);
            if ($token !== null) {
                $lines[(string) $row->id] = $token;
            }
        }
        if ($lines === []) {
            return null;
        }
        $desks = DB::table('whatsapp_desks')->where('academy_id', $academyId)->pluck('send_line_id', 'desk');
        $of = fn (string $desk): ?string => isset($desks[$desk], $lines[(string) $desks[$desk]]) ? (string) $desks[$desk] : null;

        return ['lines' => $lines, 'lesson' => $of(self::SUPERVISION), 'trial' => $of(self::SALES)];
    }

    /**
     * The sales desk's trial-lesson reminders, or null while they are off.
     *
     * @return ?array{enabled: bool, lead_minutes: int, at_start: bool, parent: bool, teacher: bool}
     */
    public static function trialReminders(string $academyId): ?array
    {
        if (! self::ready()) {
            return null;
        }
        $raw = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', self::SALES)->value('options');
        $trial = self::trialOptions(is_string($raw) ? (json_decode($raw, true)['trial'] ?? null) : null);
        if (! $trial['enabled'] || ! Entitlement::hasCapability($academyId, self::CAPABILITY)) {
            return null;
        }

        return $trial;
    }

    /**
     * Stored trial choices, read back safely.
     *
     * @return array{enabled: bool, lead_minutes: int, at_start: bool, parent: bool, teacher: bool}
     */
    public static function trialOptions(mixed $raw): array
    {
        $raw = is_array($raw) ? $raw : [];
        $lead = (int) ($raw['lead_minutes'] ?? self::TRIAL_DEFAULTS['lead_minutes']);
        $out = [
            'enabled' => (bool) ($raw['enabled'] ?? false),
            'lead_minutes' => in_array($lead, LessonGroupReminders::LEAD_CHOICES, true) ? $lead : self::TRIAL_DEFAULTS['lead_minutes'],
            'at_start' => (bool) ($raw['at_start'] ?? self::TRIAL_DEFAULTS['at_start']),
            'parent' => (bool) ($raw['parent'] ?? self::TRIAL_DEFAULTS['parent']),
            'teacher' => (bool) ($raw['teacher'] ?? self::TRIAL_DEFAULTS['teacher']),
        ];
        // Nobody to tell, or no moment to tell them at, is the same as off.
        if ((! $out['parent'] && ! $out['teacher']) || ($out['lead_minutes'] <= 0 && ! $out['at_start'])) {
            $out['enabled'] = false;
        }

        return $out;
    }

    /**
     * The desk's destinations that hear one of its notices: staff groups, and people written to
     * privately. Empty for an academy without the feature. Runs inside the academy's context.
     *
     * @return list<array{id: string, jid: string, name: string, person: bool, user_id: ?string}>
     */
    public static function targets(string $academyId, string $desk, string $notice): array
    {
        if (! self::ready()) {
            return [];
        }
        $rows = DB::table('whatsapp_groups')
            ->where('academy_id', $academyId)->where('desk', $desk)->where('is_active', true)
            ->whereRaw('desk_events @> ?::jsonb', [json_encode([$notice])])
            ->orderBy('created_at')->get(['id', 'jid', 'name', 'label', 'kind', 'user_id']);
        if ($rows->isEmpty() || ! Entitlement::hasCapability($academyId, self::CAPABILITY)) {
            return [];
        }

        return $rows->map(fn (object $g): array => [
            'id' => (string) $g->id,
            'jid' => (string) $g->jid,
            'name' => (string) ($g->label ?? $g->name),
            'person' => $g->kind === 'DIRECT',
            'user_id' => $g->user_id !== null ? (string) $g->user_id : null,
        ])->all();
    }

    /**
     * The token a destination is posted to with: its own number's when it names a usable one,
     * else the given token of the academy's own number.
     */
    public static function tokenForGroup(string $academyId, object $group, ?string $own): ?string
    {
        $lineId = $group->send_line_id ?? null;
        if ($lineId === null || ! self::ready()) {
            return $own;
        }

        return self::routes($academyId)['lines'][(string) $lineId] ?? $own;
    }

    /**
     * Known staff alerts of a desk only, in catalogue order.
     *
     * @param  array<mixed>  $events
     * @return list<string>
     */
    public static function alerts(string $desk, array $events): array
    {
        return array_values(array_intersect(self::ALERTS[$desk] ?? [], array_map('strval', $events)));
    }

    /**
     * @param  array<mixed>  $notices
     * @return list<string>
     */
    public static function notices(string $desk, array $notices): array
    {
        return array_values(array_intersect(self::NOTICES[$desk] ?? [], array_map('strval', $notices)));
    }

    /**
     * How long somebody may wait on each desk's numbers before its destinations are told: the
     * desk's own choice from the WhatsApp page, else the one set every desk shares.
     *
     * @param  array<string, mixed>  $shared  {@see Inbox::settings()}
     * @return array<string, array{alerts: bool, reply_minutes: int, escalate_minutes: int}>
     */
    public static function replyRules(string $academyId, array $shared): array
    {
        $all = ['alerts' => (bool) $shared['alerts'], 'reply_minutes' => (int) $shared['reply_minutes'], 'escalate_minutes' => (int) $shared['escalate_minutes']];
        $rules = array_fill_keys(self::DESKS, $all);
        if (! self::ready()) {
            return $rules;
        }
        $own = DB::table('whatsapp_desks')->where('academy_id', $academyId)->whereRaw("jsonb_exists(options, 'reply')")->pluck('options', 'desk');
        if ($own->isEmpty() || ! Entitlement::hasCapability($academyId, self::CAPABILITY)) {
            return $rules;
        }
        foreach ($own as $desk => $options) {
            $raw = (array) (json_decode((string) $options, true)['reply'] ?? []);
            $reply = max(1, min(720, (int) ($raw['reply_minutes'] ?? $all['reply_minutes'])));
            $rules[(string) $desk] = [
                'alerts' => (bool) ($raw['enabled'] ?? $all['alerts']),
                'reply_minutes' => $reply,
                'escalate_minutes' => max($reply + 1, min(1440, (int) ($raw['escalate_minutes'] ?? $all['escalate_minutes']))),
            ];
        }

        return $rules;
    }

    /** Change one of a desk's choices and keep the rest, its sending number included. */
    public static function saveOption(string $academyId, string $desk, string $key, mixed $value): void
    {
        $row = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', $desk)->lockForUpdate()->first();
        $options = is_string($row->options ?? null) ? (json_decode($row->options, true) ?: []) : [];
        $options[$key] = $value;
        DB::table('whatsapp_desks')->upsert(
            [['academy_id' => $academyId, 'desk' => $desk, 'send_line_id' => $row->send_line_id ?? null, 'options' => json_encode($options), 'updated_at' => now()]],
            ['academy_id', 'desk'], ['options', 'updated_at'],
        );
    }

    /**
     * When each alert was switched on: kept for one that stays, "now" for one just ticked, so a
     * newly ticked alert tells of what happens from now and never replays the past.
     *
     * @param  list<string>  $events
     * @return array<string, string>
     */
    public static function eventSince(object $row, array $events, CarbonImmutable $now): array
    {
        $before = is_string($row->event_since) ? (json_decode($row->event_since, true) ?: []) : [];
        $out = [];
        foreach ($events as $type) {
            $out[$type] = is_string($before[$type] ?? null) ? $before[$type] : $now->toIso8601String();
        }

        return $out;
    }

    /** "+201001234567" → the private chat's id. */
    public static function personJid(string $phone): string
    {
        return (preg_replace('/\D+/', '', $phone) ?? '').'@s.whatsapp.net';
    }

    /** The private chat's id → "+201001234567"; null for a group. */
    public static function personPhone(string $jid): ?string
    {
        return str_ends_with($jid, '@s.whatsapp.net') ? '+'.explode('@', $jid)[0] : null;
    }

    /** The desk's name as its messages say it. */
    public static function label(string $desk): string
    {
        return match ($desk) {
            self::SUPERVISION => 'الإشراف',
            self::PAYMENTS => 'المدفوعات',
            default => 'المبيعات',
        };
    }

    private static function decrypt(mixed $token): ?string
    {
        if (! is_string($token) || $token === '') {
            return null;
        }
        try {
            return Crypt::decryptString($token);
        } catch (Throwable) {
            return null; // encrypted under a rotated key: the number has to be linked again
        }
    }
}
