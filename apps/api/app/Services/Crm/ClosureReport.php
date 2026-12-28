<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Ai\OwnerAutomation;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\DeskWatch;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * المتابعة لحد الإغلاق، for the owner alone (Ahmed 2026-12-28): what is still open and where it
 * stands, and the week's numbers with what they are out of. It reads what the desks already
 * keep ({@see UrgentMatters}, the assistant's log, {@see DeskWatch}'s
 * notes); it writes nothing and sends nothing.
 *
 * The week is the seven days from the day the follow-up went live (`ai.owner.since`); before
 * that day is set, the last seven days. Real figures of the desk, never of the tests.
 * Runs inside the academy's context.
 */
final class ClosureReport
{
    /** @return array<string, mixed>|null null for every academy but the owner's */
    public static function for(string $academyId, CarbonImmutable $now): ?array
    {
        if (! OwnerAutomation::enabled($academyId) || ! UrgentMatters::ready()) {
            return null;
        }
        $zone = Inbox::timezone($academyId);
        $since = self::since($zone);
        $from = $since ?? $now->subDays(7);
        $to = $since !== null ? $since->addDays(7)->min($now) : $now;
        $counted = Schema::hasColumn('crm_urgent_matters', 'again_count');

        // What is open, the oldest first, and how far up the steps it has gone.
        $open = DB::table('crm_urgent_matters as m')->join('crm_chats as c', 'c.id', '=', 'm.chat_id')->join('crm_inbox_lines as n', 'n.id', '=', 'c.line_id')
            ->leftJoin('crm_leads as l', fn ($j) => $j->on('l.id', '=', 'm.lead_id')->whereNull('l.deleted_at'))
            ->where('m.academy_id', $academyId)->whereNull('m.closed_at')->orderBy('m.raised_at')->limit(50)
            ->get(['m.*', 'l.full_name as lead_name', 'c.contact_name', 'c.waiting_since', 'n.status as line_status'])
            ->map(function (object $m) use ($counted): array {
                $again = $counted ? (int) $m->again_count : 0;

                return [
                    'id' => (string) $m->id, 'kind' => (string) $m->kind, 'who' => (string) ($m->lead_name ?? $m->contact_name ?? ''),
                    'lead_id' => $m->lead_id !== null ? (string) $m->lead_id : null, 'note' => $m->note,
                    'raised_at' => self::iso($m->raised_at), 'told_at' => self::iso($m->told_at),
                    'step' => match (true) {
                        $m->told_at === null => 'WAITING',
                        $m->reminded_at === null => 'TOLD',
                        $m->owner_at === null => 'ASKED',
                        $again < 3 => 'OWNER',
                        default => 'LISTED',
                    },
                    'reminders' => $again,
                    // Why it has not moved: what the conversation still shows, or that it cannot be seen.
                    'stuck' => match (true) {
                        $m->line_status !== 'CONNECTED' => 'LINE_DOWN',
                        $m->waiting_since !== null => 'NO_ANSWER',
                        $m->kind === 'TRIAL' => 'NO_LINK',
                        default => 'NOT_SEEN_DONE',
                    },
                ];
            })->all();

        // The week's matters, by how each ended.
        $week = DB::table('crm_urgent_matters')->where('academy_id', $academyId)->whereBetween('raised_at', [Inbox::ts($from), Inbox::ts($to)])
            ->get(['raised_at', 'closed_at', 'closed_why', ...($counted ? ['closed_ref'] : [])]);
        $ended = fn (string $why): int => $week->filter(fn (object $m): bool => $m->closed_at !== null && $m->closed_why === $why)->count();
        $word = $week->filter(fn (object $m): bool => $m->closed_at !== null && ($m->closed_ref ?? null) !== null)->count();
        $minutes = $week->filter(fn (object $m): bool => $m->closed_at !== null && $m->closed_why === 'DONE')
            ->map(fn (object $m): int => (int) CarbonImmutable::parse((string) $m->raised_at)->diffInMinutes(CarbonImmutable::parse((string) $m->closed_at)))->sort()->values();

        // What was said on the groups about them, by step; the same step for the same customer within the hour is a repeat.
        $said = DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES)->where('kind', 'SAY')->where('status', 'DONE')
            ->whereRaw("payload->>'urgent' is not null")->whereBetween('created_at', [Inbox::ts($from), Inbox::ts($to)])->orderBy('created_at')->get(['lead_ids', 'payload', 'created_at']);
        $steps = ['FIRST' => 0, 'ASK' => 0, 'STILL' => 0, 'REMINDER' => 0];
        $last = [];
        $repeats = 0;
        foreach ($said as $a) {
            $payload = json_decode((string) $a->payload, true) ?: [];
            $step = (string) ($payload['step'] ?? $payload['urgent'] ?? 'FIRST');
            $steps[$step] = ($steps[$step] ?? 0) + 1;
            $at = CarbonImmutable::parse((string) $a->created_at);
            foreach (json_decode((string) $a->lead_ids, true) ?: [] as $lead) {
                $key = $lead.'|'.$step;
                $repeats += isset($last[$key]) && $last[$key]->greaterThan($at->subMinutes(55)) ? 1 : 0;
                $last[$key] = $at;
            }
        }

        $findings = DB::table('whatsapp_findings')->where('academy_id', $academyId)->whereBetween('created_at', [Inbox::ts($from), Inbox::ts($to)])
            ->selectRaw('status, count(*) as n')->groupBy('status')->pluck('n', 'status');

        // Requests to put a record right that nobody has yet.
        $settle = DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES)->where('kind', 'PROPOSE')->whereIn('status', ['PENDING', 'EXPIRED'])
            ->whereRaw("payload->>'kind' = 'SETTLE'")->whereRaw("payload->>'closed' is null")->where('created_at', '>=', Inbox::ts($now->subDays(14)))
            ->orderBy('created_at')->limit(30)->get(['id', 'lead_ids', 'text', 'created_at']);
        $names = DB::table('crm_leads')->whereIn('id', $settle->map(fn (object $a): string => (string) (json_decode((string) $a->lead_ids, true)[0] ?? ''))->filter()->all())->pluck('full_name', 'id');

        // Late follow-ups, and how many of them were put in front of the assistant in the last day.
        $late = DB::table('crm_leads as l')->where('l.academy_id', $academyId)->whereNull('l.deleted_at')->where('l.status', '!=', 'LOST')
            ->whereRaw("l.payment_state is distinct from 'CONFIRMED'")->whereNotNull('l.follow_up_at')->where('l.follow_up_at', '<=', $now->setTimezone($zone)->toDateString());
        $covering = Schema::hasTable('crm_agent_coverage');
        $shown = ! $covering ? null : (clone $late)->whereExists(fn ($q) => $q->selectRaw('1')->from('crm_agent_coverage as v')
            ->whereColumn('v.lead_id', 'l.id')->where('v.shown_at', '>=', Inbox::ts($now->subDay())))->count();

        // Coaching on the group, each with the conversation line it rested on. A person is named only when the message was to them.
        $team = LeadWork::team($academyId);
        $coaching = DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES)->where('kind', 'SAY')->where('status', 'DONE')
            ->whereRaw("payload->>'skill' is not null")->whereBetween('created_at', [Inbox::ts($from), Inbox::ts($to)])->orderByDesc('created_at')->limit(40)
            ->get(['id', 'user_ids', 'payload', 'text', 'created_at'])->map(function (object $a) use ($team): array {
                $payload = json_decode((string) $a->payload, true) ?: [];

                return [
                    'id' => (string) $a->id, 'at' => self::iso($a->created_at), 'skill' => (string) $payload['skill'],
                    'to' => array_values(array_filter(array_map(fn (string $id): ?string => $team[$id] ?? null, json_decode((string) $a->user_ids, true) ?: []))),
                    'text' => mb_substr((string) $a->text, 0, 300), 'evidence' => mb_substr((string) ($payload['evidence']['text'] ?? ''), 0, 200) ?: null,
                    'review_at' => $payload['review_at'] ?? null,
                ];
            })->all();
        $bySkill = array_count_values(array_column($coaching, 'skill'));

        $usage = DB::table('ai_usage')->where('academy_id', $academyId)->whereIn('feature', ['sales_agent', 'wa_watch', 'agent_triage'])
            ->whereBetween('created_at', [Inbox::ts($from), Inbox::ts($to)])->selectRaw('coalesce(sum(cost_micros), 0) as micros, count(*) as calls, count(*) filter (where cost_micros = 0) as plan')->first();
        $closed = $ended('DONE');

        return [
            'since' => $since?->toDateString(), 'from' => $from->toIso8601String(), 'to' => $to->toIso8601String(),
            'week_done' => $since !== null && $now->greaterThanOrEqualTo($since->addDays(7)),
            'features' => array_map(fn (string $name): array => [
                'name' => $name, 'on' => OwnerAutomation::feature($academyId, $name), 'locked' => in_array($name, (array) config('ai.owner.off', []), true),
            ], OwnerAutomation::FEATURES),
            'open' => $open,
            'settle' => $settle->map(fn (object $a): array => [
                'id' => (string) $a->id, 'who' => (string) ($names[(string) (json_decode((string) $a->lead_ids, true)[0] ?? '')] ?? ''),
                'text' => mb_substr((string) $a->text, 0, 400), 'at' => self::iso($a->created_at),
            ])->all(),
            'week' => [
                'raised' => $week->count(),
                'closed_seen' => $closed - $word,           // the conversation itself shows it was done
                'closed_word' => $word,                     // on the team's word, kept with the matter
                'not_urgent' => $ended('NOT_URGENT'),
                'let_go' => $ended('LET_GO'),               // ran out of time with nothing to show for it
                'replaced' => $ended('REPLACED'),
                'open' => $week->whereNull('closed_at')->count(),
                'median_minutes' => $minutes->isEmpty() ? null : $minutes[intdiv($minutes->count() - 1, 2)],
                'said' => $steps, 'said_total' => array_sum($steps), 'repeats' => $repeats,
                'notes' => ['total' => (int) $findings->sum(), 'done' => (int) ($findings['DONE'] ?? 0), 'wrong' => (int) ($findings['WRONG'] ?? 0), 'open' => (int) ($findings['OPEN'] ?? 0)],
                'late' => ['due' => (clone $late)->count(), 'shown_24h' => $shown],
                'coaching' => ['total' => count($coaching), 'by_skill' => $bySkill],
                'cost' => ['usd' => round(((int) $usage->micros) / 1_000_000, 2), 'calls' => (int) $usage->calls, 'plan_calls' => (int) $usage->plan,
                    'per_closed_usd' => $closed > 0 ? round(((int) $usage->micros) / 1_000_000 / $closed, 2) : null],
            ],
            'coaching' => $coaching,
        ];
    }

    /** The day the follow-up went live, as the academy's own midnight. */
    private static function since(string $zone): ?CarbonImmutable
    {
        $day = (string) config('ai.owner.since', '');

        return preg_match('/^\d{4}-\d{2}-\d{2}$/', $day) === 1 ? CarbonImmutable::createFromFormat('Y-m-d', $day, $zone)->startOfDay() : null;
    }

    private static function iso(mixed $at): ?string
    {
        return $at === null ? null : CarbonImmutable::parse((string) $at)->toIso8601String();
    }
}
