<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\Inbox;
use App\Services\Crm\LeadReminders;
use App\Support\Entitlement;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * What each desk does on WhatsApp, as the page lists it: one switch per job ("tell the group about
 * lessons nobody marked"), instead of a tick on every destination for every alert.
 *
 * A job keeps nothing of its own. It is read from, and written to, what the engines already obey:
 * the alerts and notices a desk's destinations hear ({@see Desks}), the desk's options, the sales
 * follow-up hours ({@see LeadReminders}) and the monthly bill message. So a job is "on" exactly
 * when a message would really go out, and turning one on gives it to the desk's own group.
 *
 * The jobs with a screen of their own (the sales assistant, the review of conversations, the
 * lesson and trial reminders) are saved where they always were.
 */
final class DeskJobs
{
    /** The jobs that are staff alerts ({@see GroupAlertCatalog}), and the alerts each one is. */
    private const ALERTS = [
        Desks::SALES => ['trials' => [GroupAlertCatalog::TRIAL_STARTED, GroupAlertCatalog::TRIAL_NOT_MARKED]],
        Desks::SUPERVISION => ['marks' => [GroupAlertCatalog::SESSION_NOT_MARKED, GroupAlertCatalog::GROUP_LESSON_NOT_MARKED, GroupAlertCatalog::REPORT_OVERDUE]],
        Desks::PAYMENTS => ['money' => [
            GroupAlertCatalog::PAYMENT_RECEIVED, GroupAlertCatalog::PACKAGE_LOW, GroupAlertCatalog::PACKAGE_ENDED,
            GroupAlertCatalog::PAYMENT_OVERDUE, GroupAlertCatalog::SUBSCRIPTION_FINISHED, GroupAlertCatalog::SUBSCRIPTION_UNPAID,
        ]],
    ];

    /** Every job this class switches, by desk. */
    public const JOBS = [
        Desks::SALES => ['late', 'followups', 'trials'],
        Desks::SUPERVISION => ['late', 'marks'],
        Desks::PAYMENTS => ['late', 'money', 'claims', 'bills'],
    ];

    /** Alerts only a learning centre has anything to say with. */
    private const CENTRE_ONLY = [GroupAlertCatalog::GROUP_LESSON_NOT_MARKED, GroupAlertCatalog::SUBSCRIPTION_FINISHED, GroupAlertCatalog::SUBSCRIPTION_UNPAID];

    /**
     * Every job of every desk as it stands. Runs inside the academy's context.
     *
     * @return array<string, array<string, array<string, mixed>>> desk → job → its state
     */
    public static function states(string $academyId): array
    {
        $capabilities = Entitlement::resolve($academyId)['capabilities'];
        $targets = self::targets($academyId);
        $options = DB::table('whatsapp_desks')->where('academy_id', $academyId)->pluck('options', 'desk')
            ->map(fn ($raw): array => is_string($raw) ? (json_decode($raw, true) ?: []) : []);
        $rules = Desks::replyRules($academyId, Inbox::settings($academyId));
        $salesGroups = in_array('crm', $capabilities, true) ? self::salesGroups($academyId) : [];

        $out = [];
        foreach (Desks::DESKS as $desk) {
            $own = $targets->where('desk', $desk)->where('is_active', true)->values();
            $hears = fn (string $notice): array => $own->filter(fn (object $t): bool => in_array($notice, $t->notices, true))->map(fn (object $t): string => $t->shown)->values()->all();

            $waiting = [...($desk === Desks::SALES ? $salesGroups : []), ...$hears(Desks::WAITING)];
            $out[$desk]['late'] = [
                'on' => $rules[$desk]['alerts'] && $waiting !== [],
                'reply_minutes' => $rules[$desk]['reply_minutes'], 'escalate_minutes' => $rules[$desk]['escalate_minutes'],
                'hears' => array_values(array_unique($waiting)),
            ];

            foreach (self::ALERTS[$desk] as $job => $events) {
                $events = self::offered($events, $capabilities);
                $hearing = $own->filter(fn (object $t): bool => array_intersect($events, $t->alerts) !== [])->values();
                $settings = $hearing->first()->timings ?? GroupAlertCatalog::settings(null);
                $out[$desk][$job] = [
                    'on' => $hearing->isNotEmpty(),
                    'events' => array_values(array_intersect($events, $hearing->flatMap(fn (object $t): array => $t->alerts)->all())),
                    'choices' => $events,
                    ...$settings,
                    'hears' => $hearing->map(fn (object $t): string => $t->shown)->all(),
                ];
            }

            if ($desk === Desks::SALES && in_array('crm', $capabilities, true)) {
                $reminders = LeadReminders::settings($academyId);
                $told = [...$salesGroups, ...$hears(Desks::FOLLOWUPS)];
                $out[$desk]['followups'] = [
                    'on' => $reminders['enabled'] && $reminders['times'] !== [] && $told !== [],
                    'times' => $reminders['times'], 'hears' => array_values(array_unique($told)),
                ];
            }
            if ($desk === Desks::PAYMENTS) {
                $claims = PaymentClaims::options($options->get($desk)['payments'] ?? null);
                $out[$desk]['claims'] = ['on' => $claims['enabled'], 'mode' => $claims['mode'], 'hears' => $hears(Desks::WA_PAYMENTS)];
                $out[$desk]['bills'] = ['on' => (bool) DB::table('academy_automation_settings')->where('academy_id', $academyId)->value('type1_billing_enabled'), 'hears' => []];
            }
        }

        return $out;
    }

    /**
     * Switch a job on or off, with its choices. On, it goes to the destinations that already hear
     * it, or to the desk's group when none does; off, no destination of the desk hears it any more.
     *
     * @param  array<string, mixed>  $values  the job's own choices, already validated
     */
    public static function set(string $academyId, string $desk, string $job, bool $on, array $values, CarbonImmutable $now): void
    {
        if (isset(self::ALERTS[$desk][$job])) {
            $events = self::offered(self::ALERTS[$desk][$job], Entitlement::resolve($academyId)['capabilities']);
            $chosen = $on ? array_values(array_intersect($events, $values['events'] ?? $events)) : [];
            self::setAlerts($academyId, $desk, $events, $chosen, array_intersect_key($values, GroupAlertCatalog::DEFAULT_SETTINGS), $now);

            return;
        }

        if ($job === 'late') {
            if ($on && ! ($desk === Desks::SALES && self::salesGroups($academyId) !== [])) {
                abort_unless(self::hear($academyId, $desk, Desks::WAITING), 422, 'NO_GROUP');
            }
            $rule = Desks::replyRules($academyId, Inbox::settings($academyId))[$desk];
            $reply = (int) ($values['reply_minutes'] ?? $rule['reply_minutes']);
            Desks::saveOption($academyId, $desk, 'reply', [
                'enabled' => $on, 'reply_minutes' => $reply,
                'escalate_minutes' => max($reply + 1, (int) ($values['escalate_minutes'] ?? $rule['escalate_minutes'])),
            ]);
        } elseif ($job === 'followups') {
            if ($on && self::salesGroups($academyId) === []) {
                abort_unless(self::hear($academyId, $desk, Desks::FOLLOWUPS), 422, 'NO_GROUP');
            }
            $raw = (array) json_decode((string) (DB::table('crm_settings')->where('academy_id', $academyId)->lockForUpdate()->value('reminders') ?? '{}'), true);
            $times = array_values(array_unique($values['times'] ?? LeadReminders::settings($academyId)['times']));
            sort($times);
            DB::table('crm_settings')->upsert(
                [['academy_id' => $academyId, 'reminders' => json_encode(['enabled' => $on && $times !== [], 'times' => $times] + $raw)]],
                ['academy_id'], ['reminders'],
            );
        } elseif ($job === 'claims') {
            if ($on) {
                // Without a group it still works: what needs a person waits on the page.
                self::hear($academyId, $desk, Desks::WA_PAYMENTS);
            }
            $was = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', $desk)->value('options');
            $before = PaymentClaims::options(is_string($was) ? (json_decode($was, true)['payments'] ?? null) : null);
            Desks::saveOption($academyId, $desk, 'payments', PaymentClaims::options(['enabled' => $on, 'mode' => $values['mode'] ?? $before['mode']]));
        } elseif ($job === 'bills') {
            DB::table('academy_automation_settings')->updateOrInsert(['academy_id' => $academyId], ['type1_billing_enabled' => $on, 'updated_at' => now()]);
        }
    }

    /**
     * @param  list<string>  $events  every alert of the job
     * @param  list<string>  $chosen  the ones wanted; none = the job is off
     * @param  array<string, int>  $timings
     */
    private static function setAlerts(string $academyId, string $desk, array $events, array $chosen, array $timings, CarbonImmutable $now): void
    {
        $targets = self::targets($academyId)->where('desk', $desk)->values();
        $hearing = $targets->filter(fn (object $t): bool => array_intersect($events, $t->alerts) !== []);
        if ($chosen !== []) {
            $to = $hearing->where('is_active', true)->values();
            if ($to->isEmpty()) {
                $group = self::group($targets);
                abort_if($group === null, 422, 'NO_GROUP');
                $to = collect([$group]);
            }
        } else {
            $to = $hearing->values();
        }
        foreach ($to as $t) {
            $all = GroupAlertCatalog::normaliseEvents([...array_diff(GroupAlertCatalog::decodeEvents($t->events), $events), ...$chosen]);
            DB::table('whatsapp_groups')->where('id', $t->id)->update([
                'events' => json_encode($all), 'event_since' => json_encode((object) Desks::eventSince($t, $all, $now)),
                'settings' => json_encode(GroupAlertCatalog::settings($timings + $t->timings)), 'updated_at' => $now->toIso8601String(),
            ]);
        }
    }

    /** Make sure somebody on the desk hears a notice: its group, when nobody does. False = there is no group to tell. */
    private static function hear(string $academyId, string $desk, string $notice): bool
    {
        $targets = self::targets($academyId)->where('desk', $desk)->values();
        if ($targets->contains(fn (object $t): bool => $t->is_active && in_array($notice, $t->notices, true))) {
            return true;
        }
        $group = self::group($targets);
        if ($group === null) {
            return false;
        }
        DB::table('whatsapp_groups')->where('id', $group->id)->update([
            'desk_events' => json_encode(Desks::notices($desk, [...$group->notices, $notice])), 'updated_at' => now(),
        ]);

        return true;
    }

    /**
     * The desk's own group: the first one linked to it that is on.
     *
     * @param  Collection<int, object>  $targets
     */
    private static function group(Collection $targets): ?object
    {
        return $targets->first(fn (object $t): bool => $t->is_active && $t->kind !== 'DIRECT');
    }

    /** @return Collection<int, object> every desk's destinations, oldest first, with what they hear read out */
    private static function targets(string $academyId): Collection
    {
        return DB::table('whatsapp_groups')->where('academy_id', $academyId)->whereNotNull('desk')->orderBy('created_at')->orderBy('id')->get()
            ->each(function (object $t): void {
                $t->is_active = (bool) $t->is_active;
                $t->alerts = Desks::alerts((string) $t->desk, GroupAlertCatalog::decodeEvents($t->events));
                $t->notices = Desks::notices((string) $t->desk, is_string($t->desk_events) ? (json_decode($t->desk_events, true) ?: []) : []);
                $t->timings = GroupAlertCatalog::decodeSettings($t->settings);
                $t->shown = (string) ($t->label ?? $t->name);
            });
    }

    /**
     * The groups the sales page itself tells (each section's, and the general one): they hear who
     * is waiting and the late follow-ups whatever the desk's destinations are.
     *
     * @return list<string>
     */
    private static function salesGroups(string $academyId): array
    {
        $names = [];
        foreach (LeadWork::departments($academyId) as $d) {
            if ($d['group_jid'] !== null) {
                $names[] = (string) ($d['group_name'] ?? $d['name']);
            }
        }
        $general = LeadReminders::settings($academyId);
        if ($general['group_jid'] !== null) {
            $names[] = $general['group_name'] ?? 'المبيعات';
        }

        return array_values(array_unique($names));
    }

    /**
     * @param  list<string>  $events
     * @param  list<string>  $capabilities
     * @return list<string>
     */
    private static function offered(array $events, array $capabilities): array
    {
        return in_array('centre', $capabilities, true) ? $events : array_values(array_diff($events, self::CENTRE_ONLY));
    }
}
