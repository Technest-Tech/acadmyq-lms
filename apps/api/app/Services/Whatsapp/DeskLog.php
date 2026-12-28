<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\InboxAlerts;
use App\Services\Crm\SalesSections;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * "آخر ما خرج من القسم": the last messages each desk sent, whoever sent them. The engines write
 * them down in different places (staff alerts and lesson reminders, the desks' own notices, bills
 * and receipts, the desks' assistants' words, payments read off WhatsApp); this reads those places
 * and tells them as one list: what it was, to whom, when, and whether it arrived.
 *
 * Only what left a linked number is here. A message somebody sent by hand from a WhatsApp link is
 * not the system's to report on.
 */
final class DeskLog
{
    private const SHOWN = 12;

    /** Rows read from each place before they are merged. */
    private const READ = 40;

    private const DAYS = 14;

    /**
     * @return array<string, list<array{id: string, at: ?string, kind: string, to: string, about: ?string, starts_at: ?string, status: string}>>
     */
    public static function recent(string $academyId, CarbonImmutable $now): array
    {
        $since = $now->subDays(self::DAYS)->utc()->format('Y-m-d H:i:s.uP');
        $rows = collect()
            ->concat(self::alerts($academyId, $since))
            ->concat(self::notices($academyId, $since))
            ->concat(self::bills($academyId, $since))
            ->concat(self::assistant($academyId, $since))
            ->concat(self::claims($academyId, $since))
            ->concat(self::notes($academyId, $since));

        return collect(Desks::DESKS)->mapWithKeys(fn (string $desk): array => [
            $desk => $rows->where('desk', $desk)->sortByDesc('at')->take(self::SHOWN)
                ->map(fn (array $r): array => array_diff_key($r, ['desk' => 1]))->values()->all(),
        ])->all();
    }

    /** Staff alerts to a desk's destinations, and the lesson and trial reminders to families and teachers. */
    private static function alerts(string $academyId, string $since): Collection
    {
        $reminders = GroupAlertCatalog::LESSON_REMINDERS;

        return DB::table('whatsapp_group_alerts as a')->leftJoin('whatsapp_groups as g', 'g.id', '=', 'a.group_id')
            ->where('a.academy_id', $academyId)->where('a.due_at', '>=', $since)
            ->whereNotIn('a.status', ['SKIPPED', 'EXPIRED'])
            ->where(fn ($q) => $q->whereNotNull('g.desk')->orWhereIn('a.event_type', $reminders))
            ->orderByDesc('a.due_at')->limit(self::READ * 3)
            ->get(['a.id', 'a.event_type', 'a.payload', 'a.status', 'a.due_at', 'a.queued_at', 'a.sent_at', 'a.read_at', 'a.recipient_name', 'a.recipient_phone', 'g.desk', 'g.name', 'g.label'])
            ->map(function (object $a) use ($reminders): array {
                $about = json_decode((string) $a->payload, true) ?: [];
                $lesson = in_array($a->event_type, $reminders, true);
                $trial = $lesson && ($about['kind'] ?? null) === 'TRIAL';

                return [
                    'desk' => $lesson ? ($trial ? Desks::SALES : Desks::SUPERVISION) : (string) $a->desk,
                    'id' => (string) $a->id, 'at' => self::iso($a->sent_at ?? $a->queued_at ?? $a->due_at),
                    'kind' => $trial ? str_replace('LESSON', 'TRIAL', (string) $a->event_type) : (string) $a->event_type,
                    'to' => (string) ($a->label ?? $a->name ?? $a->recipient_name ?? $a->recipient_phone ?? ''),
                    'about' => self::text($about['student'] ?? $about['class'] ?? $about['payer'] ?? null),
                    'starts_at' => $lesson ? self::iso($about['starts_at'] ?? null) : null,
                    'status' => match ((string) $a->status) {
                        'DELIVERED' => $a->read_at !== null ? 'READ' : 'DELIVERED',
                        'SENT' => 'SENT', 'FAILED' => 'FAILED', default => 'WAITING',
                    },
                ];
            });
    }

    /** What a desk is told by its own notices: who waits, late follow-ups, reports, a dropped number. */
    private static function notices(string $academyId, string $since): Collection
    {
        $places = DB::table('whatsapp_groups')->where('academy_id', $academyId)->whereNotNull('desk')->get(['jid', 'desk', 'name', 'label'])->keyBy('jid');
        $sections = collect(LeadWork::departments($academyId))->whereNotNull('group_jid')->pluck('group_name', 'group_jid');

        return DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('created_at', '>=', $since)
            ->whereIn('status', ['SENT', 'FAILED'])->orderByDesc('created_at')->limit(self::READ * 2)
            ->get(['id', 'dedupe_key', 'target', 'department', 'leads', 'body', 'status', 'created_at'])
            ->map(function (object $r) use ($places, $sections): array {
                $key = (string) $r->dedupe_key;
                $place = $places->get($r->target);

                return [
                    // A place no desk owns is one of the sales page's own groups.
                    'desk' => (string) ($place->desk ?? Desks::SALES),
                    'id' => (string) $r->id, 'at' => self::iso($r->created_at),
                    'kind' => match (true) {
                        str_starts_with($key, 'daily-report:') => 'DAILY',
                        str_starts_with($key, 'inbox-report:'), str_starts_with($key, 'watch-report:') => 'DAILY_REPORT',
                        str_starts_with($key, 'urgent-owner:') => 'URGENT',
                        str_starts_with($key, 'inbox-down:'), str_starts_with($key, 'sender-down:') => 'LINE_DOWN',
                        // Late follow-ups carry the day and hour they stand for; "send now" and the
                        // waits carry nothing, and only the waits speak of WhatsApp.
                        $key !== '', ! Str::startsWith((string) $r->body, ['*واتساب', ...array_map(fn (string $t): string => '*'.$t, InboxAlerts::WAIT_TITLES)]) => 'FOLLOWUPS',
                        default => 'WAITING',
                    },
                    'to' => (string) ($place->label ?? $place->name ?? $sections->get($r->target) ?? $r->department ?? Desks::personPhone((string) $r->target) ?? Desks::label(Desks::SALES)),
                    'about' => null, 'starts_at' => null, 'status' => (string) $r->status,
                ];
            });
    }

    /** Bills, receipts and the rest the office or a timer sent to a family from a desk's number. */
    private static function bills(string $academyId, string $since): Collection
    {
        $rows = DB::table('automation_send_log')->where('academy_id', $academyId)->where('created_at', '>=', $since)
            ->where('transport', 'WASENDER')->whereIn('automation_type', ['TYPE1_BILLING', 'SUBSTITUTE_WEEKLY', 'TYPE2_LESSON', 'GROUP_ABSENCE', 'MANUAL'])
            // The lesson reminders are counted with the alerts they come from.
            ->where(fn ($q) => $q->whereNull('ref_type')->orWhere('ref_type', '<>', 'lesson_reminder'))
            ->orderByDesc('created_at')->limit(self::READ * 2)
            ->get(['id', 'automation_type', 'ref_type', 'recipient_kind', 'recipient_id', 'recipient_phone', 'status', 'delivered_at', 'read_at', 'created_at']);
        $name = fn (string $kind, string $table): Collection => DB::table($table)
            ->whereIn('id', $rows->where('recipient_kind', $kind)->pluck('recipient_id')->filter()->unique()->values()->all())->pluck('full_name', 'id');
        $names = $name('GUARDIAN', 'guardians')->union($name('STUDENT', 'students'))->union($name('TEACHER', 'teachers'));

        return $rows->map(function (object $r) use ($names): ?array {
            $desk = Desks::deskOfSend(['automation_type' => $r->automation_type, 'ref_type' => $r->ref_type]);

            return $desk === null ? null : [
                'desk' => $desk, 'id' => (string) $r->id, 'at' => self::iso($r->created_at),
                'kind' => match (true) {
                    $r->automation_type === 'TYPE1_BILLING' => 'BILL_MONTHLY',
                    $r->automation_type === 'SUBSTITUTE_WEEKLY' => 'SUBSTITUTE',
                    $r->automation_type === 'GROUP_ABSENCE' => 'ABSENCE',
                    $r->ref_type === 'invoice' => 'INVOICE',
                    $r->ref_type === 'receipt' => 'RECEIPT',
                    $r->ref_type === 'balance' => 'BALANCE',
                    default => 'MESSAGE',
                },
                'to' => (string) ($names[(string) $r->recipient_id] ?? $r->recipient_phone ?? ''),
                'about' => null, 'starts_at' => null,
                'status' => match (true) {
                    $r->status === 'FAILED' => 'FAILED', $r->read_at !== null => 'READ', $r->delivered_at !== null => 'DELIVERED',
                    $r->status === 'SENT' => 'SENT', default => 'WAITING',
                },
            ];
        })->filter()->values();
    }

    /** What each desk's assistant said on its team's group. */
    private static function assistant(string $academyId, string $since): Collection
    {
        return collect(Desks::DESKS)->flatMap(function (string $desk) use ($academyId, $since): Collection {
            $said = DeskAgent::rows('crm_agent_actions', $academyId, $desk)->where('kind', 'SAY')->whereIn('status', ['DONE', 'FAILED'])
                ->where('created_at', '>=', $since)->orderByDesc('created_at')->limit(self::READ)->get(['id', 'text', 'status', 'created_at', ...(DeskAgent::scoped() ? ['scope'] : [])]);
            if ($said->isEmpty()) {
                return $said;
            }
            $raw = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', $desk)->value('options');
            $groupId = is_string($raw) ? (json_decode($raw, true)['agent']['group_id'] ?? null) : null;
            $group = $groupId !== null ? DB::table('whatsapp_groups')->where('academy_id', $academyId)->where('id', $groupId)->first(['name', 'label']) : null;

            $sections = $desk === Desks::SALES ? SalesSections::own($academyId, SalesSections::main($academyId)) : [];

            return $said->map(fn (object $a): array => [
                'desk' => $desk, 'id' => (string) $a->id, 'at' => self::iso($a->created_at), 'kind' => 'ASSISTANT',
                'to' => (string) ($sections[$a->scope ?? '']['name'] ?? $group->label ?? $group->name ?? Desks::label($desk)), 'about' => self::text($a->text !== null ? mb_substr((string) $a->text, 0, 80) : null),
                'starts_at' => null, 'status' => $a->status === 'DONE' ? 'SENT' : 'FAILED',
            ]);
        });
    }

    /** The word the payments desk had about a transfer read off WhatsApp. */
    private static function claims(string $academyId, string $since): Collection
    {
        $to = collect(Desks::targets($academyId, Desks::PAYMENTS, Desks::WA_PAYMENTS))->pluck('name')->implode('، ');

        return DB::table('whatsapp_payment_claims')->where('academy_id', $academyId)->where('alerted_at', '>=', $since)
            ->orderByDesc('alerted_at')->limit(self::READ)->get(['id', 'contact_name', 'contact_phone', 'alerted_at'])
            ->map(fn (object $c): array => [
                'desk' => Desks::PAYMENTS, 'id' => (string) $c->id, 'at' => self::iso($c->alerted_at), 'kind' => 'WA_PAYMENTS',
                'to' => $to !== '' ? $to : Desks::label(Desks::PAYMENTS), 'about' => self::text($c->contact_name ?? $c->contact_phone), 'starts_at' => null, 'status' => 'SENT',
            ]);
    }

    /** An important note of the review, told at once to whoever hears the desk's notes. */
    private static function notes(string $academyId, string $since): Collection
    {
        $rows = DB::table('whatsapp_findings')->where('academy_id', $academyId)->where('notified_at', '>=', $since)
            ->orderByDesc('notified_at')->limit(self::READ)->get(['id', 'desk', 'title', 'notified_at']);
        $to = $rows->pluck('desk')->unique()->mapWithKeys(fn ($desk): array => [
            (string) $desk => collect(Desks::targets($academyId, (string) $desk, Desks::WATCH))->pluck('name')->implode('، '),
        ]);

        return $rows->map(fn (object $f): array => [
            'desk' => (string) $f->desk, 'id' => (string) $f->id, 'at' => self::iso($f->notified_at), 'kind' => 'WATCH',
            'to' => $to[(string) $f->desk] !== '' ? $to[(string) $f->desk] : Desks::label((string) $f->desk),
            'about' => self::text(mb_substr((string) $f->title, 0, 80)), 'starts_at' => null, 'status' => 'SENT',
        ]);
    }

    private static function text(mixed $value): ?string
    {
        $value = is_string($value) ? trim($value) : '';

        return $value !== '' ? $value : null;
    }

    private static function iso(mixed $at): ?string
    {
        return $at === null || $at === '' ? null : CarbonImmutable::parse((string) $at)->utc()->toIso8601ZuluString();
    }
}
