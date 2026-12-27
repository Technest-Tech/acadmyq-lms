<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\Handovers;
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
 *
 * With a section that has a WhatsApp group of its own ({@see SalesSections}) a look is about ONE
 * group: its section's leads, its messages, what was said on it. The other section's leads are not
 * in it at all, so they cannot be spoken of there. Runs inside the academy's context.
 */
final class SalesAgentBrief
{
    /** Leads listed in one look, most urgent first. */
    public const LEADS = 40;

    /** Something raised on a conversation and not looked at for this long is let go. */
    public const FLAG_HOURS = 12;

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

    /** @var array<string, string> handle → who wrote it, as it is recorded when they approve something */
    public array $speakers = [];

    /** @var array<string, array{lead: string, kinds: array<string, ?string>}> conversation → what waits to be looked at in it */
    public array $flagged = [];

    /** @var array<string, object> handle → crm_agent_actions row */
    public array $proposals = [];

    /** @var list<string> what another desk passed to this one, by its crm_agent_actions id */
    public array $handovers = [];

    /**
     * A look started by a flag is shown the flagged conversations alone: it is quick, and cheap.
     *
     * @param  array{desk: string, scope: string, sections: list<string>, except: list<string>, label: ?string, group_jid: ?string, group_name: ?string,
     *     mode: string, acts: bool, instructions: string, hours: array{from: string, to: string, all_day: bool}}  $state
     */
    public function build(string $academyId, array $state, CarbonImmutable $now, string $trigger = 'PASS'): self
    {
        $narrow = $trigger === 'FLAG';
        $zone = Inbox::timezone($academyId);
        $local = $now->setTimezone($zone);
        $dry = $state['mode'] === 'DRY';

        // The team.
        $this->names = LeadWork::team($academyId);
        $sections = collect(LeadWork::departments($academyId));
        // The reps answer customers from the desk's own number, and write on the group from it too.
        $lines = DB::table('crm_inbox_lines')->where('academy_id', $academyId)->where('desk', Desks::SALES)->whereNull('deleted_at')
            ->whereNotNull('phone')->get(['name', 'phone', 'department']);
        $shared = $lines->pluck('name', 'phone');
        $numbers = $lines->filter(fn (object $n): bool => SalesSections::has($state, $n->department))->pluck('name');
        $team = [];
        foreach (array_keys($this->names) as $i => $userId) {
            $in = $sections->filter(fn (array $s): bool => in_array($userId, $s['members'] ?? [], true));
            // Whoever works in the other group's sections only is not on this one.
            if ($in->isNotEmpty() && $in->filter(fn (array $s): bool => SalesSections::has($state, $s['code']))->isEmpty()) {
                continue;
            }
            $handle = 'U'.($i + 1);
            $this->people[$handle] = (string) $userId;
            $team[] = "- {$handle} · {$this->names[$userId]}".($in->isNotEmpty() ? ' · '.$in->pluck('name')->implode('، ') : '');
        }

        // What it did today, the proposals that wait, and what the team typed.
        $seen = ['DONE', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED', 'UNDONE', ...($dry ? ['DRY'] : [])];
        $today = DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES, $state['scope'])->where('created_at', '>=', Inbox::ts(DeskAgent::since($local, $state['hours'])))
            ->whereIn('status', $seen)->orderByDesc('created_at')->limit(40)->get();
        $pending = DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES, $state['scope'])->where('kind', 'PROPOSE')->where('status', 'PENDING')
            ->orderBy('created_at')->limit(15)->get();
        // A look at one conversation leaves the team's messages to the look they start themselves.
        $heard = $narrow ? collect() : DeskAgent::typed($academyId, $state, $now);
        $passed = $narrow ? collect() : Handovers::waiting($academyId, Desks::SALES, $state['scope']);
        $this->handovers = $passed->pluck('id')->map(fn ($id): string => (string) $id)->all();
        $quoted = $heard->pluck('quoted_wa_id')->filter()->unique()->values();
        $answered = $quoted->isEmpty() ? collect() : DeskAgent::rows('crm_agent_actions', $academyId, Desks::SALES)->whereIn('wa_id', $quoted->all())->get()->keyBy('wa_id');

        $lastLook = DeskAgent::rows('crm_agent_runs', $academyId, Desks::SALES, $state['scope'])->where('status', 'OK')->where('steps', '>', 0)
            ->where('trigger', '!=', 'FLAG')->max('started_at');
        $lastLook = $lastLook !== null ? CarbonImmutable::parse((string) $lastLook)->max($now->subDay()) : $now->subDay();

        // Conversations the reading thinks need somebody at once.
        $check = [];
        $flagged = SalesSections::within(DB::table('crm_chats as c')->join('crm_leads as l', 'l.id', '=', 'c.lead_id')->where('c.academy_id', $academyId)
            ->where('c.flag_at', '>=', Inbox::ts($now->subHours(self::FLAG_HOURS))), $state)->orderBy('c.flag_at')->limit(10)->get(['c.id', 'c.lead_id', 'c.flags']);
        foreach ($flagged as $c) {
            $kinds = array_map(fn (array $f): ?string => $f['note'] ?? null,
                array_filter(json_decode((string) $c->flags, true) ?: [], fn (array $f): bool => ! ($f['done'] ?? false)));
            if ($kinds !== []) {
                $this->flagged[(string) $c->id] = ['lead' => (string) $c->lead_id, 'kinds' => $kinds];
                $check[(string) $c->lead_id] = ($check[(string) $c->lead_id] ?? []) + $kinds;
            }
        }

        // Leads that anything above talks about are shown whatever their state.
        $must = collect([$today, $pending, $answered->values(), $passed])->flatten(1)
            ->flatMap(fn (object $a): array => json_decode((string) $a->lead_ids, true) ?: [])
            ->merge(array_keys($check))->unique()->values()->all();

        $rows = $this->candidates($academyId, $state, $must);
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
            $f = $this->flags($l, $now, $local, $lastLook);
            if ($narrow ? ! isset($check[$l->id]) : (! $isOpen && ! in_array($l->id, $must, true))) {
                continue;
            }
            if ($f['score'] === 0 && ! in_array($l->id, $must, true)) {
                continue;
            }
            $listed[] = ['l' => $l, 'f' => $f, 'score' => $f['score'] + (in_array($l->id, $must, true) ? 5 : 0) + (isset($check[$l->id]) ? 5000 : 0)];
        }
        usort($listed, fn (array $a, array $b): int => $b['score'] <=> $a['score']);
        $more = max(0, count($listed) - self::LEADS);
        $listed = array_slice($listed, 0, self::LEADS);

        // At night nothing is said about a late follow-up, so one growing later is not news.
        $night = $state['hours']['all_day'] && ! InboxAlerts::daytime($local, $state['hours']);
        $told = UrgentMatters::toldOf($academyId);
        $lines = [];
        $handleOf = [];
        foreach ($listed as $i => $row) {
            $l = $row['l'];
            $f = $row['f'];
            $handle = 'L'.($i + 1);
            $this->leads[$handle] = (string) $l->id;
            $handleOf[(string) $l->id] = $handle;
            $parts = [
                ...(isset($check[$l->id]) ? ['CHECK THIS NOW: '.implode('; ', array_map(
                    fn (string $kind, ?string $note): string => $kind.($note !== null ? " ({$note})" : ''), array_keys($check[$l->id]), $check[$l->id],
                ))] : []),
                "[{$handle}] ".trim((string) $l->full_name).($l->prospect_name ? ' ('.$l->prospect_name.')' : ''),
                'stage '.$l->stage,
                'owner '.($l->owner ?? 'NOBODY'),
            ];
            if ($l->department) {
                $parts[] = 'section '.$l->department;
            }
            $parts[] = 'created '.self::ago(CarbonImmutable::parse((string) $l->created_at), $now).' ago';
            if ($f['waiting'] !== null) {
                $parts[] = 'CUSTOMER WROTE '.self::span($f['waiting']).' ago and has no answer'
                    .($l->alerted_at !== null ? ' (the group was alerted '.self::ago(CarbonImmutable::parse((string) $l->alerted_at), $now).' ago)' : '');
            } elseif ($l->last_in_at !== null) {
                $parts[] = 'customer last wrote '.self::ago(CarbonImmutable::parse((string) $l->last_in_at), $now).' ago';
            }
            if (isset($told[(string) $l->id])) {
                $parts[] = 'URGENT, the group was told '.self::ago(CarbonImmutable::parse((string) $told[(string) $l->id]), $now).' ago and it is not dealt with yet';
            }
            if ($f['moved']) {
                $parts[] = 'NEW MESSAGES SINCE YOUR LAST LOOK';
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
            if ($l->chat_stage === 'TRIAL_AGREED' && ($l->trial_at === null || $l->trial_status === 'CANCELLED')) {
                $parts[] = 'A TRIAL SEEMS AGREED IN THE CHAT AND NONE IS BOOKED';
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
                $parts[] = 'you mentioned it '.$mentions[$l->id]['n'].'× today, last '.self::ago(CarbonImmutable::parse((string) $mentions[$l->id]['at']), $now).' ago';
            }
            $lines[] = '- '.implode(' · ', $parts);
            $prints[] = [$l->id, $l->stage, $l->assignee_id, $l->follow_up_at, $l->follow_up_time, $l->last_in_at, $l->last_out_at, $l->trial_status, $l->trial_at,
                $f['waiting'] !== null ? intdiv($f['waiting'], $night ? 120 : 30) : null, $f['overdue'] !== null && ! $night ? intdiv($f['overdue'], 60) : null, array_keys($check[$l->id] ?? [])];
        }

        $did = [];
        foreach ($today->take(25) as $a) {
            $about = collect(json_decode((string) $a->lead_ids, true) ?: [])->map(fn (string $id): string => $handleOf[$id] ?? '')->filter()->implode(',');
            $who = collect(json_decode((string) $a->user_ids, true) ?: [])->map(fn (string $id): string => $this->names[$id] ?? '')->filter()->implode('، ');
            $at = DeskAgent::at(CarbonImmutable::parse((string) $a->created_at)->setTimezone($zone), $local);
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

        $said = $among = [];
        foreach ($heard->values() as $i => $m) {
            $handle = 'M'.($i + 1);
            $this->messages[$handle] = $m;
            $known = $m->user_id !== null && isset($this->names[$m->user_id]);
            $line = $m->from_phone !== null ? ($shared[$m->from_phone] ?? null) : null;
            $tail = $m->from_phone !== null ? ' (…'.substr((string) $m->from_phone, -4).')' : '';
            $this->speakers[$handle] = $known ? $this->names[$m->user_id] : ($line !== null ? "«{$line}»" : ($m->from_name ?? 'رقم في الجروب')).$tail;
            $who = match (true) {
                $known => $this->names[$m->user_id].' ('.array_search($m->user_id, $this->people, true).')',
                $line !== null => "the shared sales number «{$line}», whoever is holding it now",
                default => trim(($m->from_name ?? 'unknown').' '.($m->from_phone ?? '')).' (on the group, not on file)',
            };
            $re = '';
            if ($m->quoted_wa_id !== null && isset($answered[$m->quoted_wa_id])) {
                $a = $answered[$m->quoted_wa_id];
                $about = collect(json_decode((string) $a->lead_ids, true) ?: [])->map(fn (string $id): string => $handleOf[$id] ?? '')->filter()->implode(',');
                $p = array_search($a->id, array_map(fn (object $x): string => (string) $x->id, $this->proposals), true);
                $re = ' (replying to your '.($p !== false ? "proposal {$p}" : 'message').($about !== '' ? " about {$about}" : '').': "'.mb_substr((string) $a->text, 0, 100).'")';
            }
            $at = CarbonImmutable::parse((string) $m->sent_at)->setTimezone($zone)->format('H:i');
            $typed = "- [{$handle}] {$at} {$who}{$re}: \"".mb_substr((string) $m->text, 0, 600).'"';
            ($m->triage ?? null) === 'CHAT' ? $among[] = $typed : $said[] = $typed;
        }
        $handed = $passed->map(fn (object $h): string => '- from '.$h->from_name.', '.self::ago(CarbonImmutable::parse((string) $h->created_at), $now)." ago, about {$h->who}"
            .(($handleOf[(string) (json_decode((string) $h->lead_ids, true)[0] ?? '')] ?? null) !== null ? ' ['.$handleOf[(string) json_decode((string) $h->lead_ids, true)[0]].']' : '').": \"{$h->text}\"")->all();
        $elsewhere = $sections->filter(fn (array $d): bool => ! SalesSections::has($state, $d['code']));

        $this->text = implode("\n", array_filter([
            'NOW: '.$local->format('Y-m-d l H:i')." ({$zone}). ".DeskAgent::hoursNow($local, $state['hours']),
            $dry ? 'MODE: DRY RUN. Nothing you do is sent or saved; it is only shown to the owner. Act exactly as you would for real.' : 'MODE: LIVE.',
            $state['acts'] ? null : 'TALK ONLY: you may not change any lead now.',
            $elsewhere->isEmpty() ? null : 'THIS LOOK IS ABOUT ONE GROUP: «'.$state['group_name'].'»'.($state['label'] !== null ? ' ('.$state['label'].($state['scope'] === '' ? ', and leads in no section yet' : '').')' : '')
                .'. Everything below is its own. '.$elsewhere->pluck('name')->implode('، ').' has a group of its own, where you follow it up separately: never speak of its leads here.',
            // Nothing of theirs is read yet: a lead nobody seems to have answered may have been answered.
            $state['scope'] !== '' && $numbers->isEmpty() ? 'NOT SEEN: no number of this section is linked yet, so you see the records and not what its customers write. Never say a customer has no answer; ask.' : null,
            '',
            'TEAM (people on file who work the leads; which of them is on shift is not known):',
            $team !== [] ? implode("\n", $team) : '- nobody is on file',
            $numbers->isNotEmpty() ? 'The sales number customers write to, shared by whoever is on shift: '.$numbers->map(fn (string $name): string => "«{$name}»")->implode(', ') : null,
            $sections->isNotEmpty() ? 'SECTIONS: '.$sections->map(fn (array $d): string => "{$d['code']} = {$d['name']}")->implode(', ') : null,
            '',
            $narrow
                ? 'THIS LOOK IS ONLY ABOUT THESE CONVERSATIONS. The rest of the desk is looked at on its own time; the owner\'s instructions about other leads do not apply now.'
                : "LEADS THAT MAY NEED SOMEBODY (most urgent first; {$open} leads are open in all".($more > 0 ? ", {$more} more with something due are not listed" : '').'):',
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
            ...($among !== [] ? ['WHAT THE TEAM SAID TO EACH OTHER ON THE GROUP (most likely not for you: use it as information, answer only what clearly is):', ...$among, ''] : []),
            ...($handed !== [] ? ['PASSED TO YOU BY ANOTHER DESK (tell the group what is needed, once, in your own words):', ...$handed, ''] : []),
            ...($narrow ? [] : Handovers::offer($academyId, Desks::SALES, $state['scope'])),
            "THE OWNER'S INSTRUCTIONS:",
            $state['instructions'],
        ], fn (?string $l): bool => $l !== null));

        $this->fingerprint = sha1(json_encode([$prints, $pending->pluck('id')->all(), $heard->reject(fn (object $m): bool => ($m->triage ?? null) === 'CHAT')->pluck('id')->values()->all(), $this->handovers, $state['mode'], sha1($state['instructions'])]));

        return $this;
    }

    /**
     * This group's open leads, and the ones of them named in `$must` whatever their state.
     *
     * @param  array{sections: list<string>, except: list<string>}  $state
     * @param  list<string>  $must
     * @return list<object>
     */
    private function candidates(string $academyId, array $state, array $must): array
    {
        $codes = $state['sections'] !== [] ? $state['sections'] : $state['except'];
        $marks = implode(', ', array_fill(0, count($codes), '?'));
        $within = match (true) {
            $state['sections'] !== [] => "and l.department in ({$marks})",
            $state['except'] !== [] => "and (l.department is null or l.department not in ({$marks}))",
            default => '',
        };
        $stage = LeadWork::stage();
        $open = "(l.status != 'LOST' and l.payment_state is distinct from 'CONFIRMED' and (l.status != 'SUBSCRIBED' or l.payment_state = 'PENDING'))";
        $ids = $must !== [] ? "'".implode("','", array_filter($must, fn (string $id): bool => preg_match('/^[0-9a-f-]{36}$/i', $id) === 1))."'" : null;

        return DB::select("
            select l.id, l.full_name, l.prospect_name, l.whatsapp_phone, l.status, l.payment_state, l.no_reply, l.next_action,
                   l.follow_up_at, l.follow_up_time, l.assignee_id, l.department, l.created_at, l.work_version,
                   {$stage} as stage, {$open} as is_open, u.full_name as owner,
                   c.waiting_since, c.last_in_at, c.last_out_at, c.last_at, c.alerted_at, c.stage as chat_stage, c.summary, c.next_step, c.next_on,
                   t.scheduled_at_utc as trial_at, t.status as trial_status, t.duration_minutes as trial_minutes, t.teacher_name
            from crm_leads l
            left join users u on u.id = l.assignee_id
            left join lateral (
              select ch.waiting_since, ch.last_in_at, ch.last_out_at, ch.last_at, ch.alerted_at, ch.stage, ch.summary, ch.next_step, ch.next_on
              from crm_chats ch
              where ch.lead_id = l.id order by ch.last_at desc nulls last limit 1) c on true
            left join lateral (
              select tr.scheduled_at_utc, tr.status, tr.duration_minutes, te.full_name as teacher_name
              from trials tr left join teachers te on te.id = tr.teacher_id
              where tr.lead_id = l.id and tr.deleted_at is null
              order by (tr.status = 'CANCELLED') asc, tr.scheduled_at_utc desc limit 1) t on true
            where l.academy_id = ? and l.deleted_at is null {$within} and ({$open}".($ids !== null && $ids !== "''" ? " or l.id in ({$ids})" : '').')
            order by l.updated_at desc limit 500', [$academyId, ...$codes]);
    }

    /**
     * Why a lead may need somebody now, in minutes, and how much.
     *
     * @return array{waiting: ?int, overdue: ?int, moved: bool, score: int}
     */
    private function flags(object $l, CarbonImmutable $now, CarbonImmutable $local, CarbonImmutable $lastLook): array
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
        // The record may have fallen behind the conversation.
        $moved = $l->last_at !== null && CarbonImmutable::parse((string) $l->last_at)->greaterThan($lastLook);

        return [
            'waiting' => $waiting,
            'overdue' => $overdue,
            'moved' => $moved,
            'score' => ($waiting !== null ? 1000 + min($waiting, 600) : 0)
                + ($overdue !== null ? 400 + min(intdiv($overdue, 10), 300) : 0)
                + ($trialOver ? 350 : 0) + ($trialSoon ? 250 : 0) + ($moved ? 200 : 0) + ($fresh ? 100 : 0) + ($soon ? 50 : 0),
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
