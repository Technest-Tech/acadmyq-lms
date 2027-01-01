<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\DeskAgentTools;
use App\Support\Audit;
use App\Support\LeadTimeline;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * One change the sales assistant made to a lead: what the lead was before and after it, written with
 * the action so anybody on the desk can take it back ("تراجع" beside it), and signed on the lead's own
 * history with why and from which message.
 *
 * Taking it back puts back only what is still exactly as the assistant left it. Something a person
 * (or the customer's next message) moved since is theirs: it stays.
 */
final class AgentChange
{
    /** The parts of a lead a change can touch. Each group goes back together or not at all. */
    private const GROUPS = [
        ['status', 'lost_reason', 'no_reply', 'payment_state'],
        ['follow_up_at', 'follow_up_time', 'next_action'],
        ['department', 'assignee_id'],
        ['prospect_name'],
        ['prospect_age'],
        ['interested_in'],
        ['intake'],
    ];

    /** What on the lead's history best stands for the change, when it wrote more than one line. */
    private const MAIN = [LeadTimeline::TRIAL_BOOKED, LeadTimeline::FOLLOW_UP_SET, LeadTimeline::STATUS_CHANGE, LeadTimeline::NOTE];

    /**
     * Make a change and say what it did to the lead. Runs inside the academy's context.
     *
     * @param  callable(): mixed  $do
     * @return array{before: array<string, mixed>, after: array<string, mixed>, activity: ?string, trial: ?string, moved: list<string>}
     */
    public static function around(string $leadId, callable $do): array
    {
        $was = (array) DB::table('crm_leads')->where('id', $leadId)->first(array_merge(...self::GROUPS));
        $lines = DB::table('crm_lead_activities')->where('lead_id', $leadId)->pluck('id')->all();
        $trials = DB::table('trials')->where('lead_id', $leadId)->pluck('status', 'id')->all();
        $do();
        $is = (array) DB::table('crm_leads')->where('id', $leadId)->first(array_merge(...self::GROUPS));
        $changed = array_keys(array_filter($is, fn (mixed $v, string $k): bool => $v !== ($was[$k] ?? null), ARRAY_FILTER_USE_BOTH));
        $new = DB::table('crm_lead_activities')->where('lead_id', $leadId)->whereNotIn('id', $lines)->get(['id', 'type'])
            ->sortBy(fn (object $a): int => ($i = array_search($a->type, self::MAIN, true)) === false ? 99 : $i)->first();
        $now = DB::table('trials')->where('lead_id', $leadId)->pluck('status', 'id')->all();

        return [
            'before' => array_intersect_key($was, array_flip($changed)),
            'after' => array_intersect_key($is, array_flip($changed)),
            'activity' => $new?->id,
            'trial' => array_key_first(array_diff_key($now, $trials)),
            // A trial that was standing and gave way to the new one.
            'moved' => array_keys(array_filter($trials, fn (string $s, string $id): bool => $s === 'SCHEDULED' && ($now[$id] ?? null) === 'CANCELLED', ARRAY_FILTER_USE_BOTH)),
        ];
    }

    /**
     * Put the assistant's name and reasons on the history line of its change.
     *
     * @param  array<string, mixed>  $meta
     */
    public static function sign(string $activityId, array $meta): void
    {
        DB::update("update crm_lead_activities set meta = coalesce(meta, '{}'::jsonb) || ?::jsonb where id = ?", [json_encode($meta), $activityId]);
    }

    /** Can this line of the assistant's log be taken back? */
    public static function undoable(object $action): bool
    {
        return in_array($action->status, ['DONE', 'APPROVED'], true)
            && is_array((json_decode((string) $action->payload, true) ?: [])['undo'] ?? null);
    }

    /**
     * Take one change back. Runs inside the academy's context.
     *
     * @return bool false when nothing of it is still as the assistant left it
     */
    public static function undo(string $academyId, object $action, ?string $userId, ?string $role): bool
    {
        $undo = (json_decode((string) $action->payload, true) ?: [])['undo'] ?? [];
        if ($action->kind === DeskAgentTools::NO_ANSWER) {
            return self::waitAgain($academyId, $action, $undo, $userId);
        }
        $leadId = (string) (json_decode((string) $action->lead_ids, true)[0] ?? '');
        $lead = DB::table('crm_leads')->where('id', $leadId)->where('academy_id', $academyId)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null) {
            return false;
        }

        $did = false;
        if (($undo['trial'] ?? null) !== null) {
            $trial = DB::table('trials')->where('id', $undo['trial'])->whereNull('deleted_at')->lockForUpdate()->first();
            // Attended, missed or already cancelled: that is what happened now, not the booking.
            if ($trial === null || $trial->status !== 'SCHEDULED') {
                return false;
            }
            self::trial($academyId, (string) $trial->id, 'SCHEDULED', 'CANCELLED', $userId, $role);
            foreach ((array) ($undo['moved'] ?? []) as $old) {
                $back = DB::table('trials')->where('id', $old)->whereNull('deleted_at')->where('status', 'CANCELLED')
                    ->where('scheduled_at_utc', '>', Inbox::ts(CarbonImmutable::now()))->exists();
                if ($back) {
                    self::trial($academyId, (string) $old, 'CANCELLED', 'SCHEDULED', $userId, $role);
                }
            }
            $did = true;
        }

        $changes = [];
        foreach (self::GROUPS as $group) {
            $mine = array_intersect($group, array_keys((array) ($undo['after'] ?? [])));
            $still = array_filter($mine, fn (string $c): bool => $lead->{$c} === $undo['after'][$c]);
            if ($mine !== [] && count($still) === count($mine)) {
                foreach ($mine as $c) {
                    $changes[$c] = $undo['before'][$c] ?? null;
                }
            }
        }
        if ($changes !== []) {
            DB::table('crm_leads')->where('id', $leadId)->update($changes + ['updated_at' => now(), 'work_version' => $lead->work_version + 1]);
            Audit::log('crm_lead.agent_undone', 'crm_lead', $leadId, $academyId, $userId, $role, after: $changes, before: array_intersect_key((array) $lead, $changes));
            $did = true;
        }
        // A note changes nothing on the lead itself: it is crossed out on the history.
        $did = $did || ($action->kind === 'NOTE' && ($undo['activity'] ?? null) !== null);
        if (! $did) {
            return false;
        }

        if (($undo['activity'] ?? null) !== null) {
            self::sign((string) $undo['activity'], ['undone' => true]);
        }
        LeadTimeline::log($academyId, $leadId, LeadTimeline::NOTE, $action->text !== null ? mb_substr((string) $action->text, 0, 500) : null,
            ['event' => 'AGENT_UNDONE', 'agent_action' => (string) $action->id], $userId);
        DB::table('crm_agent_actions')->where('id', $action->id)->update(['status' => 'UNDONE', 'decided_by' => $userId, 'decided_at' => now()]);

        return true;
    }

    /**
     * A conversation a desk's assistant took off the waiting list waits again, since when it did.
     * Not once the person has written again, or somebody settled it since: that is how it stands now.
     *
     * @param  array<string, mixed>  $undo
     */
    private static function waitAgain(string $academyId, object $action, array $undo, ?string $userId): bool
    {
        $chat = DB::table('crm_chats')->where('id', (string) ($undo['chat'] ?? ''))->where('academy_id', $academyId)->lockForUpdate()->first();
        if ($chat === null || $chat->waiting_since !== null || $chat->settled_at === null || (string) $chat->settled_at !== (string) ($undo['at'] ?? '')) {
            return false;
        }
        Inbox::waitAgain($academyId, (string) $chat->id, $undo['before'] ?? null, $userId ?? Inbox::SYSTEM_USER_ID);
        DB::table('crm_agent_actions')->where('id', $action->id)->update(['status' => 'UNDONE', 'decided_by' => $userId, 'decided_at' => now()]);

        return true;
    }

    private static function trial(string $academyId, string $id, string $from, string $to, ?string $userId, ?string $role): void
    {
        DB::table('trials')->where('id', $id)->update(['status' => $to, 'updated_at' => now()]);
        Audit::log($to === 'CANCELLED' ? 'trial.cancel' : 'trial.update', 'trial', $id, $academyId, $userId, $role,
            after: ['status' => $to, 'via' => 'sales_agent_undo'], before: ['status' => $from]);
    }
}
