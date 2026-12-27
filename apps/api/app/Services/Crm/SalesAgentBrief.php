<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * What the sales desk's assistant ({@see DeskAgent}) is shown each time it looks: the leads that may need somebody, the team,
 * what it said earlier today, the proposals still waiting and what the team typed on its group.
 *
 * Everything is named by a short handle (L3, U2, P1, M4) instead of an id: it is a third of the
 * tokens, and a handle the model invents names nothing — a made-up id could name a real lead.
 * Runs inside the academy's context.
 */
final class SalesAgentBrief
{
    /** Leads listed in one look, most urgent first. */
    public const LEADS = 40;

    public string $text = '';

    public string $fingerprint = '';

    /** @var array<string, string> handle → lead id */
    public array $leads = [];

    /** @var array<string, string> handle → user id */
    public array $people = [];

    /** @var array<string, string> user id → name */
    public array $names = [];

    /** @var array<string, object> handle → crm_agent_heard row */
    public array $messages = [];

    /** @var array<string, object> handle → crm_agent_actions row */
    public array $proposals = [];

    /**
     * @param  array{mode: string, instructions: string, hours: array{from: string, to: string}}  $state
     */
    public function build(string $academyId, array $state, CarbonImmutable $now): self
    {
        $zone = Inbox::timezone($academyId);
        $local = $now->setTimezone($zone);
        $dayStart = Inbox::ts($local->startOfDay());
        $dry = $state['mode'] === 'DRY';

        // The team.
        $this->names = LeadWork::team($academyId);
        $sections = collect(LeadWork::departments($academyId));
        $team = [];
        foreach (array_keys($this->names) as $i => $userId) {
            $handle = 'U'.($i + 1);
            $this->people[$handle] = (string) $userId;
            $in = $sections->filter(fn (array $s): bool => in_array($userId, $s['members'] ?? [], true))->pluck('name')->implode('، ');
            $team[] = "- {$handle} · {$this->names[$userId]}".($in !== '' ? " · {$in}" : '');
        }

        // What it did today, the proposals that wait, and what the team typed.
        $seen = $dry ? ['DONE', 'DRY', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED'] : ['DONE', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED'];
        $today = DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES)->where('created_at', '>=', $dayStart)
            ->whereIn('status', $seen)->orderByDesc('created_at')->limit(40)->get();
        $pending = DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES)->where('kind', 'PROPOSE')->where('status', 'PENDING')
            ->orderBy('created_at')->limit(15)->get();
        $heard = DeskAgent::rows('crm_agent_heard', $academyId, Desks::SALES)->whereNull('handled_at')
            ->where('sent_at', '<=', Inbox::ts($now))->orderBy('sent_at')->limit(20)->get();
        $quoted = $heard->pluck('quoted_wa_id')->filter()->unique()->values();
        $answered = $quoted->isEmpty() ? collect() : DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES)->whereIn('wa_id', $quoted->all())->get()->keyBy('wa_id');

        // Leads that anything above talks about are shown whatever their state.
        $must = collect([$today, $pending, $answered->values()])->flatten(1)
            ->flatMap(fn (object $a): array => json_decode((string) $a->lead_ids, true) ?: [])->unique()->values()->all();

        $rows = $this->candidates($academyId, $must);
        $mentions = [];
        foreach ($today as $a) {
            if (! in_array($a->kind, ['SAY', 'PROPOSE'], true)) {
                continue;
            }
            foreach (json_decode((string) $a->lead_ids, true) ?: [] as $id) {
                $mentions[$id]['n'] = ($mentions[$id]['n'] ?? 0) + 1;
                $mentions[$id]['at'] ??= $a->created_at; // latest first
            }
        }

        $open = 0;
        $listed = [];
        $prints = [];
        foreach ($rows as $l) {
            $isOpen = (bool) $l->is_open;
            $open += $isOpen ? 1 : 0;
            $f = $this->flags($l, $now, $local);
            if (! $isOpen && ! in_array($l->id, $must, true)) {
                continue;
            }
            if ($f['score'] === 0 && ! in_array($l->id, $must, true)) {
                continue;
            }
            $listed[] = ['l' => $l, 'f' => $f, 'score' => $f['score'] + (in_array($l->id, $must, true) ? 5 : 0)];
        }
        usort($listed, fn (array $a, array $b): int => $b['score'] <=> $a['score']);
        $more = max(0, count($listed) - self::LEADS);
        $listed = array_slice($listed, 0, self::LEADS);

        $lines = [];
        $handleOf = [];
        foreach ($listed as $i => $row) {
            $l = $row['l'];
            $f = $row['f'];
            $handle = 'L'.($i + 1);
            $this->leads[$handle] = (string) $l->id;
            $handleOf[(string) $l->id] = $handle;
            $parts = [
                "[{$handle}] ".trim((string) $l->full_name).($l->prospect_name ? ' ('.$l->prospect_name.')' : ''),
                'stage '.$l->stage,
                'owner '.($l->owner ?? 'NOBODY'),
            ];
            if ($l->department) {
                $parts[] = 'section '.$l->department;
            }
            $parts[] = 'created '.self::ago(CarbonImmutable::parse((string) $l->created_at), $now);
            if ($f['waiting'] !== null) {
                $parts[] = 'CUSTOMER WROTE '.self::span($f['waiting']).' ago and has no answer'.($l->line_name ? " (on {$l->line_name})" : '');
            } elseif ($l->last_in_at !== null) {
                $parts[] = 'customer last wrote '.self::ago(CarbonImmutable::parse((string) $l->last_in_at), $now);
            }
            if ($l->follow_up_at !== null) {
                $due = $l->follow_up_at.($l->follow_up_time ? ' '.substr((string) $l->follow_up_time, 0, 5) : '');
                $parts[] = 'follow-up '.($l->next_action ?? 'CONTACT')." {$due}".($f['overdue'] !== null ? ' (OVERDUE '.self::span($f['overdue']).')' : '');
            } else {
                $parts[] = 'no follow-up date';
            }
            if ($l->trial_at !== null) {
                $at = CarbonImmutable::parse((string) $l->trial_at)->setTimezone($zone);
                $parts[] = 'trial '.$l->trial_status.' '.$at->format('Y-m-d H:i').($l->teacher_name ? ' with '.$l->teacher_name : '');
            }
            if ($l->payment_state === 'PENDING') {
                $parts[] = 'payment link sent, not paid yet';
            }
            if ($l->no_reply) {
                $parts[] = 'last call: no answer';
            }
            if ($l->summary) {
                $parts[] = 'chat: '.mb_substr((string) $l->summary, 0, 220).($l->next_step ? ' → '.mb_substr((string) $l->next_step, 0, 100) : '').($l->next_on ? " on {$l->next_on}" : '');
            }
            if (isset($mentions[$l->id])) {
                $parts[] = 'you mentioned it '.$mentions[$l->id]['n'].'× today, last '.self::ago(CarbonImmutable::parse((string) $mentions[$l->id]['at']), $now);
            }
            $lines[] = '- '.implode(' · ', $parts);
            $prints[] = [$l->id, $l->stage, $l->assignee_id, $l->follow_up_at, $l->follow_up_time, $l->last_in_at, $l->last_out_at, $l->trial_status, $l->trial_at,
                $f['waiting'] !== null ? intdiv($f['waiting'], 30) : null, $f['overdue'] !== null ? intdiv($f['overdue'], 60) : null];
        }

        $did = [];
        foreach ($today->take(25) as $a) {
            $about = collect(json_decode((string) $a->lead_ids, true) ?: [])->map(fn (string $id): string => $handleOf[$id] ?? '')->filter()->implode(',');
            $who = collect(json_decode((string) $a->user_ids, true) ?: [])->map(fn (string $id): string => $this->names[$id] ?? '')->filter()->implode('، ');
            $at = CarbonImmutable::parse((string) $a->created_at)->setTimezone($zone)->format('H:i');
            $did[] = "- {$at} {$a->kind}".($a->status !== 'DONE' ? " ({$a->status})" : '').($about !== '' ? " about {$about}" : '').($who !== '' ? " to {$who}" : '')
                .($a->text ? ': "'.mb_substr((string) $a->text, 0, 160).'"' : '');
        }

        $waiting = [];
        foreach ($pending->values() as $i => $p) {
            $handle = 'P'.($i + 1);
            $this->proposals[$handle] = $p;
            $payload = json_decode((string) $p->payload, true) ?: [];
            $lead = $handleOf[(string) (json_decode((string) $p->lead_ids, true)[0] ?? '')] ?? '?';
            $waiting[] = "- [{$handle}] ".($payload['kind'] ?? '?')." for {$lead}, asked ".self::ago(CarbonImmutable::parse((string) $p->created_at), $now).' ago: "'.mb_substr((string) $p->text, 0, 160).'"';
        }

        $said = [];
        foreach ($heard->values() as $i => $m) {
            $handle = 'M'.($i + 1);
            $this->messages[$handle] = $m;
            $who = $m->user_id !== null && isset($this->names[$m->user_id])
                ? $this->names[$m->user_id].' ('.array_search($m->user_id, $this->people, true).')'
                : trim(($m->from_name ?? 'unknown').' '.($m->from_phone ?? '')).' (NOT a team member on file)';
            $re = '';
            if ($m->quoted_wa_id !== null && isset($answered[$m->quoted_wa_id])) {
                $a = $answered[$m->quoted_wa_id];
                $about = collect(json_decode((string) $a->lead_ids, true) ?: [])->map(fn (string $id): string => $handleOf[$id] ?? '')->filter()->implode(',');
                $p = array_search($a->id, array_map(fn (object $x): string => (string) $x->id, $this->proposals), true);
                $re = ' (replying to your '.($p !== false ? "proposal {$p}" : 'message').($about !== '' ? " about {$about}" : '').': "'.mb_substr((string) $a->text, 0, 100).'")';
            }
            $at = CarbonImmutable::parse((string) $m->sent_at)->setTimezone($zone)->format('H:i');
            $said[] = "- [{$handle}] {$at} {$who}{$re}: \"".mb_substr((string) $m->text, 0, 600).'"';
        }

        $this->text = implode("\n", array_filter([
            'NOW: '.$local->format('Y-m-d l H:i')." ({$zone}). Working hours {$state['hours']['from']}–{$state['hours']['to']}.",
            $dry ? 'MODE: DRY RUN. Nothing you do is sent or saved; it is only shown to the owner. Act exactly as you would for real.' : 'MODE: LIVE.',
            '',
            'TEAM (the people on the group):',
            $team !== [] ? implode("\n", $team) : '- nobody is on file',
            '',
            "LEADS THAT MAY NEED SOMEBODY (most urgent first; {$open} leads are open in all".($more > 0 ? ", {$more} more with something due are not listed" : '').'):',
            $lines !== [] ? implode("\n", $lines) : '- none',
            '',
            'WHAT YOU ALREADY DID TODAY (latest first):',
            $did !== [] ? implode("\n", $did) : '- nothing yet',
            '',
            'YOUR PROPOSALS STILL WAITING FOR A YES:',
            $waiting !== [] ? implode("\n", $waiting) : '- none',
            '',
            'NEW MESSAGES FROM THE TEAM ON THE GROUP (deal with each one):',
            $said !== [] ? implode("\n", $said) : '- none',
            '',
            "THE OWNER'S INSTRUCTIONS:",
            $state['instructions'],
        ], fn (?string $l): bool => $l !== null));

        $this->fingerprint = sha1(json_encode([$prints, $pending->pluck('id')->all(), $heard->pluck('id')->all(), $state['mode'], sha1($state['instructions'])]));

        return $this;
    }

    /**
     * Open leads, and the ones named in `$must` whatever their state.
     *
     * @param  list<string>  $must
     * @return list<object>
     */
    private function candidates(string $academyId, array $must): array
    {
        $stage = LeadWork::stage();
        $open = "(l.status != 'LOST' and l.payment_state is distinct from 'CONFIRMED' and (l.status != 'SUBSCRIBED' or l.payment_state = 'PENDING'))";
        $ids = $must !== [] ? "'".implode("','", array_filter($must, fn (string $id): bool => preg_match('/^[0-9a-f-]{36}$/i', $id) === 1))."'" : null;

        return DB::select("
            select l.id, l.full_name, l.prospect_name, l.whatsapp_phone, l.status, l.payment_state, l.no_reply, l.next_action,
                   l.follow_up_at, l.follow_up_time, l.assignee_id, l.department, l.created_at, l.work_version,
                   {$stage} as stage, {$open} as is_open, u.full_name as owner,
                   c.waiting_since, c.last_in_at, c.last_out_at, c.summary, c.next_step, c.next_on, c.line_name,
                   t.scheduled_at_utc as trial_at, t.status as trial_status, t.duration_minutes as trial_minutes, t.teacher_name
            from crm_leads l
            left join users u on u.id = l.assignee_id
            left join lateral (
              select ch.waiting_since, ch.last_in_at, ch.last_out_at, ch.summary, ch.next_step, ch.next_on, ln.name as line_name
              from crm_chats ch join crm_inbox_lines ln on ln.id = ch.line_id
              where ch.lead_id = l.id order by ch.last_at desc nulls last limit 1) c on true
            left join lateral (
              select tr.scheduled_at_utc, tr.status, tr.duration_minutes, te.full_name as teacher_name
              from trials tr left join teachers te on te.id = tr.teacher_id
              where tr.lead_id = l.id and tr.deleted_at is null
              order by (tr.status = 'CANCELLED') asc, tr.scheduled_at_utc desc limit 1) t on true
            where l.academy_id = ? and l.deleted_at is null and ({$open}".($ids !== null && $ids !== "''" ? " or l.id in ({$ids})" : '').')
            order by l.updated_at desc limit 500', [$academyId]);
    }

    /**
     * Why a lead may need somebody now, in minutes, and how much.
     *
     * @return array{waiting: ?int, overdue: ?int, score: int}
     */
    private function flags(object $l, CarbonImmutable $now, CarbonImmutable $local): array
    {
        $waiting = $l->waiting_since !== null ? max(0, (int) CarbonImmutable::parse((string) $l->waiting_since)->diffInMinutes($now)) : null;
        $overdue = null;
        $soon = false;
        if ($l->follow_up_at !== null) {
            $due = Carbon::parse($l->follow_up_at.' '.($l->follow_up_time ?? '23:59:59'), $local->getTimezone());
            $minutes = (int) $due->diffInMinutes($local, false);
            $overdue = $minutes > 0 ? $minutes : null;
            $soon = $minutes <= 0 && $minutes >= -120;
        }
        $trialSoon = $trialOver = false;
        if ($l->trial_at !== null && in_array($l->trial_status, ['SCHEDULED', 'COMPLETED', 'NO_SHOW'], true)) {
            $start = CarbonImmutable::parse((string) $l->trial_at);
            $end = $start->addMinutes((int) ($l->trial_minutes ?? 30));
            $trialSoon = $l->trial_status === 'SCHEDULED' && $start->greaterThan($now) && $start->lessThanOrEqualTo($now->addHours(26));
            $trialOver = $end->lessThanOrEqualTo($now) && $end->greaterThan($now->subDays(3)) && in_array($l->stage, ['TRIAL', 'TRIAL_DONE'], true);
        }
        $fresh = CarbonImmutable::parse((string) $l->created_at)->greaterThan($now->subDay());

        return [
            'waiting' => $waiting,
            'overdue' => $overdue,
            'score' => ($waiting !== null ? 1000 + min($waiting, 600) : 0)
                + ($overdue !== null ? 400 + min(intdiv($overdue, 10), 300) : 0)
                + ($l->assignee_id === null ? 300 : 0)
                + ($trialOver ? 350 : 0) + ($trialSoon ? 250 : 0) + ($fresh ? 100 : 0) + ($soon ? 50 : 0),
        ];
    }

    private static function ago(CarbonImmutable $at, CarbonImmutable $now): string
    {
        return self::span(max(0, (int) $at->diffInMinutes($now)));
    }

    public static function span(int $minutes): string
    {
        return match (true) {
            $minutes >= 2880 => intdiv($minutes, 1440).'d',
            $minutes >= 120 => intdiv($minutes, 60).'h',
            default => $minutes.'m',
        };
    }
}
