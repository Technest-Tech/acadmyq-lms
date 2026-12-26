<?php

declare(strict_types=1);

namespace App\Support;

use App\Services\Crm\LeadReminders;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** One next task per contact. These changes never dispatch a message or a notification. */
final class LeadWork
{
    public const DELAYS = ['retry' => 1440, 'payment' => 1440, 'before' => 60, 'after' => 30];

    public const ACTIONS = ['REPLY', 'CONTACT', 'CONFIRM_TRIAL', 'TRIAL_FEEDBACK', 'REBOOK', 'PAYMENT', 'ENROLL', 'DECISION'];

    /** Where a lead stands, in the words of the page: one of these at a time. */
    public const STAGES = ['NEW', 'NO_REPLY', 'CONTACTED', 'TRIAL', 'TRIAL_DONE', 'PAYMENT', 'SUBSCRIBED', 'LOST'];

    /**
     * The stage as SQL over `crm_leads as l`. It is read from the records behind it (the payment,
     * the trial, the student), so the list, its counts and one lead's page can never disagree.
     */
    public static function stage(): string
    {
        $trial = "(select tr.status from trials tr where tr.lead_id = l.id and tr.deleted_at is null order by (tr.status = 'CANCELLED') asc, tr.scheduled_at_utc desc limit 1)";

        return "(case
            when l.status = 'LOST' then 'LOST'
            when l.payment_state = 'CONFIRMED' or (l.status = 'SUBSCRIBED' and l.payment_state is null) then 'SUBSCRIBED'
            when l.no_reply then 'NO_REPLY'
            when l.payment_state = 'PENDING' then 'PAYMENT'
            when l.status = 'TRIAL' and {$trial} = 'SCHEDULED' then 'TRIAL'
            when l.status = 'TRIAL' and {$trial} in ('COMPLETED', 'CONVERTED') then 'TRIAL_DONE'
            when l.status = 'NEW' then 'NEW'
            else 'CONTACTED' end)";
    }

    public static function stageOf(string $leadId): string
    {
        return (string) DB::table('crm_leads as l')->where('l.id', $leadId)->selectRaw(self::stage().' as stage')->value('stage');
    }

    public static function delays(string $academyId): array
    {
        $json = DB::table('crm_settings')->where('academy_id', $academyId)->value('delays');

        return (json_decode($json ?? '{}', true) ?: []) + self::DELAYS;
    }

    /** Roles that see every section and set the desk up. */
    public const MANAGERS = ['ACADEMY_OWNER', 'SUPER_ADMIN'];

    /** Who sees every section: the managers, and the office that enrols a lead once sales hands it over. */
    public const OFFICE = ['ACADEMY_OWNER', 'SUPER_ADMIN', 'SUPERVISOR', 'MANAGER'];

    /**
     * The sales sections: code, name, who is in it and the WhatsApp group that is reminded.
     *
     * @return list<array{code: string, name: string, members: list<string>, group_jid: ?string, group_name: ?string, commission_minor: ?int}>
     */
    public static function departments(string $academyId): array
    {
        $json = DB::table('crm_settings')->where('academy_id', $academyId)->value('departments');
        $out = [];
        foreach ((array) json_decode($json ?? '[]', true) as $d) {
            if (is_array($d) && isset($d['code'], $d['name'])) {
                $out[] = [
                    'code' => (string) $d['code'],
                    'name' => (string) $d['name'],
                    'members' => array_values(array_map('strval', (array) ($d['members'] ?? []))),
                    'group_jid' => isset($d['group_jid']) && $d['group_jid'] !== '' ? (string) $d['group_jid'] : null,
                    'group_name' => isset($d['group_name']) && $d['group_name'] !== '' ? (string) $d['group_name'] : null,
                    // What a confirmed lead of this section pays its rep (App\Services\Crm\LeadCommissions).
                    'commission_minor' => isset($d['commission_minor']) ? max(0, (int) $d['commission_minor']) : null,
                ];
            }
        }

        return $out;
    }

    /**
     * The sections this person works in. Null = every section: a manager, or a desk with no
     * sections at all. A person in no section sees only the leads that are in no section.
     *
     * @return list<string>|null
     */
    public static function visible(string $academyId, ?string $userId, string $role): ?array
    {
        $departments = self::departments($academyId);
        if ($departments === [] || in_array($role, self::OFFICE, true)) {
            return null;
        }

        return array_values(array_map(
            fn (array $d): string => $d['code'],
            array_filter($departments, fn (array $d): bool => $userId !== null && in_array($userId, $d['members'], true)),
        ));
    }

    /** Keep a query to these sections; a lead in no section is everybody's. */
    public static function scope(Builder $query, ?array $codes, string $column = 'l.department'): Builder
    {
        return $codes === null ? $query : $query->where(fn ($q) => $q->whereNull($column)->orWhereIn($column, $codes));
    }

    public static function sees(?array $codes, ?string $department): bool
    {
        return $codes === null || $department === null || in_array($department, $codes, true);
    }

    public static function open(Builder $query): Builder
    {
        // Paid and handed to the office: no longer in anybody's follow-up list.
        return $query->where('l.status', '!=', 'LOST')
            ->whereRaw("l.payment_state is distinct from 'CONFIRMED'")
            ->where(fn ($q) => $q->where('l.status', '!=', 'SUBSCRIBED')->orWhere('l.payment_state', 'PENDING'));
    }

    /** Same predicates for the tab counts and the list, including legacy day-only leads. */
    public static function due(Builder $query, string $filter, Carbon $now): Builder
    {
        $day = $now->toDateString();
        $time = $now->format('H:i');
        self::open($query);

        return match ($filter) {
            'open' => $query,
            'unscheduled' => $query->whereNull('l.follow_up_at'),
            'upcoming' => $query->where('l.follow_up_at', '>', $day),
            'today' => $query->where('l.follow_up_at', $day)
                ->where(fn ($q) => $q->whereNull('l.follow_up_time')->orWhere('l.follow_up_time', '>=', $time)),
            'overdue' => $query->where(fn ($q) => $q->where('l.follow_up_at', '<', $day)
                ->orWhere(fn ($q) => $q->where('l.follow_up_at', $day)->where('l.follow_up_time', '<', $time))),
            // The page's "today" tab: what was planned for today or earlier. A request nobody has
            // answered yet is not a plan; it has its own tab.
            'planned' => $query->where('l.follow_up_at', '<=', $day)
                ->whereRaw("not (l.status = 'NEW' and l.next_action is not distinct from 'REPLY' and not l.no_reply)"),
            default => $query->where('l.follow_up_at', '<=', $day),
        };
    }

    /**
     * Who can be given a lead. With `$department`, only that section's people and the managers.
     *
     * @return array<string, string> user id → name
     */
    public const CASES = ['new', 'later', 'trial', 'payment'];

    /**
     * The four kinds of waiting a desk forgets, the same four the WhatsApp reminder names
     * ({@see LeadReminders}): a payment link out, a trial that is over, "we'll get
     * back to you", and a new lead nobody answered. Each open lead is in at most one.
     */
    public static function waiting(Builder $query, string $case, Carbon $now): Builder
    {
        self::open($query);
        $last = "(select a.meta->>'result' from crm_lead_activities a where a.lead_id = l.id and a.meta->>'event' = 'CONTACT' order by a.created_at desc, a.id desc limit 1)";
        $trialEnd = "(select tr.scheduled_at_utc + make_interval(mins => tr.duration_minutes) from trials tr where tr.lead_id = l.id and tr.deleted_at is null order by (tr.status = 'CANCELLED') asc, tr.scheduled_at_utc desc limit 1)";
        $unpaid = fn ($q) => $q->whereNull('l.payment_state')->orWhere('l.payment_state', '!=', 'PENDING');
        $trialOver = fn ($q) => $q->where('l.status', 'TRIAL')->whereRaw("coalesce({$trialEnd} <= ?, true)", [$now->copy()->utc()->format('Y-m-d H:i:sP')]);

        return match ($case) {
            'payment' => $query->where('l.payment_state', 'PENDING'),
            'trial' => $query->where($unpaid)->where($trialOver),
            'later' => $query->where($unpaid)->whereNot($trialOver)->whereRaw("{$last} = 'LATER'"),
            'new' => $query->where($unpaid)->where('l.status', 'NEW')->whereRaw("{$last} is null"),
            default => $query,
        };
    }

    public static function team(string $academyId, ?string $department = null): array
    {
        $roles = [];
        $members = [];
        $managers = [];
        $rows = DB::table('user_roles as ur')->join('users as u', 'u.id', '=', 'ur.user_id')
            ->where('ur.academy_id', $academyId)->where('u.is_active', true)
            ->orderBy('u.full_name')->get(['u.id', 'u.full_name', 'ur.role']);
        foreach ($rows as $row) {
            $roles[$row->role] ??= PermissionResolver::isActive($row->role)
                ? PermissionResolver::forRoleIn($row->role, $academyId) : [];
            if (! array_diff(['crm.read', 'crm.manage'], $roles[$row->role])) {
                $members[$row->id] = $row->full_name;
                $managers[$row->id] = ($managers[$row->id] ?? false) || in_array($row->role, self::MANAGERS, true);
            }
        }
        if ($department === null) {
            return $members;
        }
        $section = collect(self::departments($academyId))->firstWhere('code', $department);
        if ($section === null) {
            return $members;
        }

        return array_filter($members, fn (string $name, string $id): bool => $managers[$id] || in_array($id, $section['members'], true), ARRAY_FILTER_USE_BOTH);
    }

    /** Serialise concurrent adds, without making old duplicates break the migration. */
    public static function checkPhone(string $academyId, ?string $phone, ?string $except = null): void
    {
        if (! $phone) {
            return;
        }
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$academyId.':crm:'.$phone]);
        if (DB::table('crm_leads')->where('academy_id', $academyId)->whereNull('deleted_at')
            ->where('whatsapp_phone', $phone)->when($except, fn ($q) => $q->where('id', '!=', $except))->exists()) {
            throw ValidationException::withMessages(['whatsapp_phone' => ['CRM_DUPLICATE_PHONE']]);
        }
    }

    public static function schedule(string $action, Carbon $at): array
    {
        return ['next_action' => $action, 'follow_up_at' => $at->toDateString(), 'follow_up_time' => $at->format('H:i')];
    }

    public static function trial(string $academyId, string $leadId, string $trialId, string $userId): void
    {
        $lead = DB::table('crm_leads')->where('id', $leadId)->whereNull('deleted_at')->lockForUpdate()->first();
        if (! $lead || $lead->payment_state !== null || in_array($lead->status, ['SUBSCRIBED', 'LOST'], true)) {
            return;
        }
        $trial = DB::table('trials')->where('lead_id', $leadId)->whereNull('deleted_at')
            ->orderByRaw("(status = 'CANCELLED') asc")->orderByDesc('scheduled_at_utc')->first();
        // Replaying a change to an earlier appointment must not replace a newer booking's task.
        if ($trial && $trial->id !== $trialId && $trial->status === 'SCHEDULED') {
            $changed = DB::table('trials')->where('id', $trialId)->first();
            if ($changed && $changed->scheduled_at_utc < $trial->scheduled_at_utc) {
                return;
            }
        }
        $back = [];
        if ($lead->status !== 'TRIAL') {
            // Somebody logged a call in between: a trial that is on, or that took place, brings the
            // lead back to it. One that fell through leaves the lead where the desk put it.
            if (! in_array($trial?->status, ['SCHEDULED', 'COMPLETED'], true)) {
                return;
            }
            $back = ['status' => 'TRIAL'];
        }
        $zone = DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC';
        $now = Carbon::now($zone);
        $delays = self::delays($academyId);
        $start = $trial ? Carbon::parse($trial->scheduled_at_utc)->setTimezone($zone) : $now;
        $task = match ($trial?->status) {
            'SCHEDULED' => self::schedule('CONFIRM_TRIAL', $start->copy()->subMinutes($delays['before'])->max($now)),
            'COMPLETED' => self::schedule('TRIAL_FEEDBACK', $start->copy()->addMinutes($trial->duration_minutes + $delays['after'])->max($now)),
            default => self::schedule('REBOOK', $now),
        };
        self::write($lead, $task + $back, $userId, ['event' => 'TRIAL_TASK']);
    }

    /** Called under the tenant transaction, with the lead row locked. */
    public static function write(object $lead, array $changes, string $actor, array $meta, ?string $note = null): void
    {
        // "No answer" stands until something else happens: an answer, a trial, the customer writing.
        if (in_array($meta['event'] ?? null, ['CONTACT', 'TRIAL_TASK', 'INBOX_IN'], true)) {
            DB::table('crm_leads')->where('id', $lead->id)->update(['no_reply' => ($meta['result'] ?? null) === 'NO_REPLY']);
        }
        DB::table('crm_leads')->where('id', $lead->id)->update($changes + [
            'updated_at' => now(), 'work_version' => $lead->work_version + 1,
        ]);
        LeadTimeline::log($lead->academy_id, $lead->id, LeadTimeline::FOLLOW_UP_SET, $note,
            $meta + $changes + [
                'follow_up_at' => $lead->follow_up_at,
                'follow_up_time' => $lead->follow_up_time,
                'next_action' => $lead->next_action,
            ], $actor);
    }
}
