<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Http\Controllers\InvoiceController;
use App\Http\Controllers\LessonPackageController;
use App\Http\Controllers\Scheduling\SessionController;
use App\Jobs\FlagOverdueReportsJob;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Crm\SalesAgentBrief;
use App\Support\DoneBy;
use App\Support\Entitlement;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * What the supervision's and the payments desk's assistants ({@see DeskAgent}) are shown each time
 * they look: what on the desk may need somebody, the team, what was already said and what the team
 * typed on its group. The sales desk's is {@see SalesAgentBrief}.
 *
 * Every figure follows the rule of the page it comes from (the overdue lessons, the late bills, the
 * due packages), so the assistant never calls late what the panel does not. Everything is named by
 * a short handle (C2, T1, F3) instead of an id: a handle the model invents names nothing. No phone
 * number and no link is in it: the team's group is a place many people read.
 * Runs inside the academy's context.
 */
final class DeskAgentBrief
{
    /** Rows of one kind listed in one look, the most pressing first; the rest is a count. */
    private const LISTED = 25;

    /** Lessons forgotten longer than this are a backlog for the page, not news for the group. */
    private const LESSON_DAYS = 14;

    private const REPORT_DAYS = 7;

    /** Money late for longer than this is the owner's to decide on, not something to nag about. */
    private const MONEY_DAYS = 90;

    /** Days back it is told what it already brought up, so "once every three days" can be kept. */
    private const REMEMBERS_DAYS = 7;

    public string $text = '';

    public string $fingerprint = '';

    /** @var array<string, string> handle → user id */
    public array $people = [];

    /** @var array<string, string> user id → name */
    public array $names = [];

    /** @var array<string, object> handle → crm_agent_heard row */
    public array $messages = [];

    /** @var array<string, array{key: string, kind: string, name: string}> handle → what a message about it is filed under */
    public array $about = [];

    /** @var array<string, string> handle → conversation id */
    public array $chats = [];

    /** @var list<string> what another desk passed to this one, by its crm_agent_actions id */
    public array $handovers = [];

    /** @var list<string> what the team said to each other, not to the assistant */
    private array $among = [];

    /** @var list<string> the names of the desk's own read-only numbers */
    private array $numbers = [];

    /** @var array<string, array{n: int, at: string}> what was brought up lately, by its key */
    private array $mentions = [];

    /** @var list<mixed> */
    private array $prints = [];

    private string $academyId = '';

    private string $desk = '';

    private string $zone = 'UTC';

    private CarbonImmutable $now;

    /**
     * @param  array{desk: string, scope: string, group_jid: ?string, mode: string, instructions: string, hours: array{from: string, to: string, all_day: bool}}  $state
     */
    public function build(string $academyId, array $state, CarbonImmutable $now): self
    {
        $this->academyId = $academyId;
        $this->desk = $state['desk'];
        $this->zone = Inbox::timezone($academyId);
        $this->now = $now;
        $local = $now->setTimezone($this->zone);
        $dry = $state['mode'] === 'DRY';

        $team = $this->team();
        $said = $this->said($dry, DeskAgent::since($local, $state['hours']));
        $sections = $this->desk === Desks::SUPERVISION
            ? [...$this->waiting(), ...$this->lessons(), ...$this->requests(), ...$this->absences()]
            : [...$this->waiting(), ...$this->claims(), ...$this->money()];
        [$heard, $typed] = $this->heard($state);
        $passed = $this->passed($state['scope']);
        $seen = ChatLookups::coverage($academyId, $this->desk);

        $this->text = implode("\n", array_filter([
            'NOW: '.$local->format('Y-m-d l H:i')." ({$this->zone}). ".DeskAgent::hoursNow($local, $state['hours']),
            'DESK: '.$this->desk.' ('.Desks::label($this->desk).').',
            $dry ? 'MODE: DRY RUN. Nothing you say is sent; it is only shown to the owner. Act exactly as you would for real.' : 'MODE: LIVE.',
            $seen['note'] !== null ? 'NOT SEEN: '.$seen['note'] : null,
            '',
            'TEAM (the people on the group):',
            $team !== [] ? implode("\n", $team) : '- nobody is on file',
            '',
            ...$sections,
            'WHAT YOU SAID TODAY (latest first):',
            $said !== [] ? implode("\n", $said) : '- nothing yet',
            '',
            'NEW MESSAGES FROM THE TEAM ON THE GROUP (deal with each one):',
            $typed !== [] ? implode("\n", $typed) : '- none',
            '',
            ...($this->among !== [] ? ['WHAT THE TEAM SAID TO EACH OTHER ON THE GROUP (most likely not for you: use it as information, answer only what clearly is):', ...$this->among, ''] : []),
            ...($passed !== [] ? ['PASSED TO YOU BY ANOTHER DESK (tell the group what is needed, once, in your own words):', ...$passed, ''] : []),
            ...Handovers::offer($academyId, $this->desk, $state['scope']),
            "THE OWNER'S INSTRUCTIONS:",
            $state['instructions'],
        ], fn (?string $l): bool => $l !== null));

        $this->fingerprint = sha1((string) json_encode([$this->prints, $heard->reject(fn (object $m): bool => ($m->triage ?? null) === 'CHAT')->pluck('id')->values()->all(), $this->handovers, $state['mode'], sha1($state['instructions'])]));

        return $this;
    }

    // ── the team, and what was said ──────────────────────────────────────────

    /** @return list<string> */
    private function team(): array
    {
        $all = DB::table('crm_inbox_lines')->where('academy_id', $this->academyId)->whereNull('deleted_at')->where('desk', $this->desk)->get(['user_id', 'name']);
        $this->numbers = $all->pluck('name')->map(fn ($n): string => (string) $n)->all();
        $numbers = $all->whereNotNull('user_id')->groupBy('user_id');
        $lines = [];
        foreach (DoneBy::team($this->academyId)->where('is_active', true)->values() as $i => $u) {
            $handle = 'U'.($i + 1);
            $this->people[$handle] = $u['id'];
            $this->names[$u['id']] = $u['name'];
            $role = $u['role_name'] ?? match ($u['role']) {
                'ACADEMY_OWNER' => 'the owner: you work for them, do not chase them',
                default => strtolower(str_replace('_', ' ', $u['role'])),
            };
            $on = ($numbers[$u['id']] ?? collect())->pluck('name')->map(fn ($n): string => "\"{$n}\"")->implode(', ');
            $lines[] = "- {$handle} · {$u['name']} · {$role}".($on !== '' ? " · answers on {$on}" : '');
        }

        return $lines;
    }

    /** What it said today, and (for each thing) how often lately. @return list<string> */
    private function said(bool $dry, CarbonImmutable $since): array
    {
        $rows = DeskAgent::rows('crm_agent_actions', $this->academyId, $this->desk)->where('kind', 'SAY')
            ->whereIn('status', $dry ? ['DONE', 'DRY'] : ['DONE'])
            ->where('created_at', '>=', Inbox::ts($this->now->subDays(self::REMEMBERS_DAYS)))->orderByDesc('created_at')->limit(300)->get();
        $out = [];
        foreach ($rows as $a) {
            $about = json_decode((string) $a->payload, true)['about'] ?? [];
            foreach ($about as $x) {
                $key = (string) ($x['key'] ?? '');
                $this->mentions[$key] = ['n' => ($this->mentions[$key]['n'] ?? 0) + 1, 'at' => $this->mentions[$key]['at'] ?? (string) $a->created_at];
            }
            $at = CarbonImmutable::parse((string) $a->created_at)->setTimezone($this->zone);
            if ($at->lessThan($since) || count($out) >= self::LISTED) {
                continue;
            }
            $who = collect(json_decode((string) $a->user_ids, true) ?: [])->map(fn (string $id): string => $this->names[$id] ?? '')->filter()->implode('، ');
            $names = collect($about)->pluck('name')->filter()->implode('، ');
            $out[] = '- '.DeskAgent::at($at, $this->now->setTimezone($this->zone)).($who !== '' ? " to {$who}" : '').($names !== '' ? " about {$names}" : '').': "'.mb_substr((string) $a->text, 0, 200).'"';
        }

        return $out;
    }

    /** @return list<string> */
    private function passed(string $scope): array
    {
        $out = [];
        foreach (Handovers::waiting($this->academyId, $this->desk, $scope) as $i => $h) {
            $handle = 'H'.($i + 1);
            $this->handovers[] = (string) $h->id;
            $this->about[$handle] = ['key' => 'handover:'.$h->id, 'kind' => 'HANDOVER', 'name' => $h->who];
            $out[] = "- [{$handle}] from {$h->from_name}, ".$this->ago($h->created_at).", about {$h->who}: \"{$h->text}\"";
        }

        return $out;
    }

    /**
     * @param  array{desk: string, group_jid: ?string}  $state
     * @return array{0: Collection<int, object>, 1: list<string>}
     */
    private function heard(array $state): array
    {
        $rows = DeskAgent::typed($this->academyId, $state, $this->now);
        $quoted = $rows->pluck('quoted_wa_id')->filter()->unique()->values();
        $answered = $quoted->isEmpty() ? collect()
            : DeskAgent::rows('crm_agent_actions', $this->academyId, $this->desk)->whereIn('wa_id', $quoted->all())->get()->keyBy('wa_id');
        // An answer to something else on the group, most often one of the desk's own alerts ("رسائل
        // مستنية رد"): what it said is what "this one" means. Known where a read-only number is in the group.
        $others = $quoted->diff($answered->keys());
        $alerts = $others->isEmpty() ? collect()
            : DB::table('whatsapp_group_messages as m')->join('whatsapp_group_chats as c', 'c.id', '=', 'm.chat_id')
                ->where('m.academy_id', $this->academyId)->where('c.jid', (string) $state['group_jid'])
                ->whereIn('m.wa_id', $others->all())->whereNotNull('m.body')->pluck('m.body', 'm.wa_id');
        $out = [];
        foreach ($rows->values() as $i => $m) {
            $handle = 'M'.($i + 1);
            $this->messages[$handle] = $m;
            $who = match (true) {
                $m->user_id !== null && isset($this->names[$m->user_id]) => $this->names[$m->user_id].' ('.array_search($m->user_id, $this->people, true).')',
                $this->onOwnNumber($m) => 'the team, on the desk\'s own number "'.ChatLookups::scrub((string) $m->from_name).'"',
                default => trim(($m->from_name ?? '') !== '' ? ChatLookups::scrub((string) $m->from_name) : 'somebody').' (NOT a team member on file)',
            };
            $a = $m->quoted_wa_id !== null ? ($answered[$m->quoted_wa_id] ?? null) : null;
            $alert = $a === null && $m->quoted_wa_id !== null ? ($alerts[$m->quoted_wa_id] ?? null) : null;
            $line = "- [{$handle}] ".CarbonImmutable::parse((string) $m->sent_at)->setTimezone($this->zone)->format('H:i')." {$who}"
                .($a !== null ? ' (replying to your message: "'.mb_substr((string) $a->text, 0, 120).'")' : '')
                .($alert !== null ? ' (replying to this message on the group: "'.ChatLookups::scrub(mb_substr(preg_replace('/\s+/u', ' ', (string) $alert) ?? '', 0, 400)).'")' : '')
                .': "'.ChatLookups::scrub(mb_substr((string) $m->text, 0, 600)).'"';
            ($m->triage ?? null) === 'CHAT' ? $this->among[] = $line : $out[] = $line;
        }

        return [$rows, $out];
    }

    /** Typed on one of the desk's own read-only phones: by whoever of the team carries it. */
    private function onOwnNumber(object $m): bool
    {
        return $m->user_id === null && $m->from_phone === null && ($m->from_name ?? '') !== '' && in_array((string) $m->from_name, $this->numbers, true);
    }

    // ── both desks: who is waiting ───────────────────────────────────────────

    /** @return list<string> */
    private function waiting(): array
    {
        $settings = Inbox::settings($this->academyId);
        $minutes = function (mixed $since) use ($settings): int {
            $from = InboxAlerts::counted(CarbonImmutable::parse((string) $since)->setTimezone($this->zone), $settings);

            return $from->greaterThan($this->now) ? 0 : (int) $from->diffInMinutes($this->now, true);
        };
        $names = DB::table('crm_inbox_lines as l')->leftJoin('users as u', 'u.id', '=', 'l.user_id')->where('l.academy_id', $this->academyId)
            ->where('l.desk', $this->desk)->pluck('u.full_name', 'l.id');

        $chats = InboxAlerts::waiting($this->academyId, $this->desk)->limit(200)->get();
        $lines = [];
        foreach ($chats->take(self::LISTED) as $c) {
            $c->source = 'CHAT';
            $wait = $minutes($c->waiting_since);
            $lines[] = $this->chatLine((string) $c->id, 'CHAT', ChatLookups::name($this->academyId, $c), $wait, implode(' · ', array_filter([
                match ($c->known_as) {
                    'GUARDIAN' => 'parent', 'STUDENT' => 'student', 'TEACHER' => 'teacher', default => 'not on file',
                },
                $this->on((string) $c->line_name, $names[$c->line_id] ?? null),
            ])), $this->firstWords('crm_chat_messages', (string) $c->id, (string) $c->waiting_since), (string) $c->waiting_since);
        }

        $groups = DB::table('whatsapp_group_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->where('c.academy_id', $this->academyId)->whereNull('l.deleted_at')->where('l.desk', $this->desk)
            ->where('c.waiting_since', '>=', Inbox::ts($this->now->subDays(2)))->whereColumn('c.waiting_since', '>=', 'l.created_at')
            // The desks' own team groups: colleagues talking, nobody is owed an answer there.
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('whatsapp_groups as wg')->whereColumn('wg.academy_id', 'c.academy_id')->whereColumn('wg.jid', 'c.jid')->whereNotNull('wg.desk'))
            ->orderBy('c.waiting_since')->limit(100)->get(['c.id', 'c.jid', 'c.name as group_name', 'c.waiting_since', 'c.line_id', 'l.name as line_name'])
            ->unique('jid')->values(); // two of the desk's numbers in one group see the same wait
        foreach ($groups->take(self::LISTED) as $g) {
            $lines[] = $this->chatLine((string) $g->id, 'GROUP', ChatLookups::name($this->academyId, $g), $minutes($g->waiting_since),
                'group · '.$this->on((string) $g->line_name, $names[$g->line_id] ?? null), $this->firstWords('whatsapp_group_messages', (string) $g->id, (string) $g->waiting_since), (string) $g->waiting_since);
        }

        $more = max(0, $chats->count() - self::LISTED) + max(0, $groups->count() - self::LISTED);

        return ['WAITING FOR AN ANSWER ON WHATSAPP (time counted from the opening hour; in a group not every message is a question):',
            $lines !== [] ? implode("\n", $lines) : '- none', ...($more > 0 ? ["- and {$more} more"] : []), ''];
    }

    private function chatLine(string $id, string $kind, string $name, int $wait, string $where, string $words, string $since): string
    {
        $handle = $this->chat($id, $kind, $name);
        // Since when, too: the same person waiting again after an answer is a new thing to read.
        $this->prints[] = [$id, $since, intdiv($wait, 30)];

        return "- [{$handle}] {$name} · {$where} · waiting ".SalesAgentBrief::span($wait).($words !== '' ? " · \"{$words}\"" : '').$this->mentioned($handle);
    }

    /** The handle of a conversation, given the first time it is shown. */
    public function chat(string $id, string $kind, string $name): string
    {
        $handle = array_search($id, $this->chats, true);
        if ($handle !== false) {
            return $handle;
        }
        $handle = 'C'.(count($this->chats) + 1);
        $this->chats[$handle] = $id;
        $this->about[$handle] = ['key' => 'chat:'.$id, 'kind' => $kind, 'name' => $name];

        return $handle;
    }

    private function firstWords(string $table, string $chatId, string $since): string
    {
        $m = DB::table($table)->where('chat_id', $chatId)->where('from_me', false)->where('sent_at', '>=', $since)
            ->orderBy('sent_at')->orderBy('id')->first(['kind', 'body']);

        return $m === null ? '' : ChatLookups::words($m->kind, $m->body, 160);
    }

    // ── supervision ──────────────────────────────────────────────────────────

    /** Lessons nobody marked and reports nobody wrote, one line per teacher. @return list<string> */
    private function lessons(): array
    {
        $ended = fn (int $hours): string => Inbox::ts($this->now->subHours($hours));
        $base = fn () => DB::table('sessions as se')->leftJoin('students as st', 'st.id', '=', 'se.student_id')->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->where('se.academy_id', $this->academyId)->whereNull('se.hidden_at')->whereRaw(SessionController::STUDENT_NOT_REMOVED);
        // The overdue page's own rule, without what waits for a decision (listed apart) and what a
        // supervisor pressed "following" on in the last day: somebody is on it.
        $unmarked = $base()->where('se.status', 'SCHEDULED')
            ->whereRaw('se.scheduled_at_utc + make_interval(mins => se.duration_minutes) <= ?', [$ended(SessionController::OVERDUE_GRACE_HOURS)])
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('session_cancellation_requests as r')->whereColumn('r.session_id', 'se.id')->where('r.status', 'PENDING'))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('session_follow_ups as f')->whereColumn('f.session_id', 'se.id')
                ->where('f.followed_at', '>=', Inbox::ts($this->now->subDay())));
        $from = Inbox::ts($this->now->subDays(self::LESSON_DAYS));
        $older = (clone $unmarked)->where('se.scheduled_at_utc', '<', $from)->count();
        $columns = ['se.id', 'se.teacher_id', 'se.scheduled_at_utc', 'st.full_name as student', 'te.full_name as teacher'];
        $rows = (clone $unmarked)->where('se.scheduled_at_utc', '>=', $from)->orderBy('se.scheduled_at_utc')->limit(500)->select($columns);
        $lessons = DoneBy::joinCreator($rows, 'student', 'student.create', 'se.student_id', 'se.academy_id')->get()->groupBy('teacher_id');

        // Only where reports are really written: an academy that never writes them owes none.
        $reports = collect();
        $wrote = FlagOverdueReportsJob::wantsLessonReports(Entitlement::resolve($this->academyId)['capabilities'])
            && DB::table('session_reports as r')->join('sessions as x', 'x.id', '=', 'r.session_id')->where('x.academy_id', $this->academyId)
                ->where('x.scheduled_at_utc', '>=', $from)->exists();
        if ($wrote) {
            $reports = $base()->whereIn('se.status', ['ATTENDED', 'FREE'])
                ->whereRaw('se.scheduled_at_utc + make_interval(mins => se.duration_minutes) <= ?', [$ended(FlagOverdueReportsJob::GRACE_HOURS)])
                ->where('se.scheduled_at_utc', '>=', Inbox::ts($this->now->subDays(self::REPORT_DAYS)))
                ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('session_reports as r')->whereColumn('r.session_id', 'se.id'))
                ->orderBy('se.scheduled_at_utc')->limit(1000)->get($columns)->groupBy('teacher_id');
        }

        $lines = [];
        $teachers = $lessons->keys()->concat($reports->keys())->unique()
            ->sortByDesc(fn ($id): int => ($lessons[$id] ?? collect())->count() * 100 + ($reports[$id] ?? collect())->count())->values();
        foreach ($teachers->take(self::LISTED) as $i => $id) {
            $mine = $lessons[$id] ?? collect();
            $owed = $reports[$id] ?? collect();
            $handle = 'T'.($i + 1);
            $name = (string) (($mine->first() ?? $owed->first())->teacher ?? 'no teacher');
            $this->about[$handle] = ['key' => 'lessons:'.$id, 'kind' => 'LESSONS', 'name' => $name];
            $parts = ["[{$handle}] teacher {$name}"];
            if ($mine->isNotEmpty()) {
                $parts[] = $mine->count().' lesson(s) not marked: '.$mine->take(6)->map(fn (object $s): string => trim((string) $s->student).' '.$this->at($s->scheduled_at_utc)
                    .' (responsible: '.$this->person($s->added_by_user_id ?? null, $s->added_by_name ?? null).')')->implode('; ').($mine->count() > 6 ? '; …' : '');
            }
            if ($owed->isNotEmpty()) {
                $parts[] = $owed->count().' report(s) not written, the oldest for '.$owed->first()->student.' '.$this->at($owed->first()->scheduled_at_utc);
            }
            $lines[] = '- '.implode(' · ', $parts).$this->mentioned($handle);
            $this->prints[] = [$id, $mine->pluck('id')->all(), $owed->count()];
        }
        $more = max(0, $teachers->count() - self::LISTED);

        return ['TEACHERS WITH LESSONS NOT MARKED ('.SessionController::OVERDUE_GRACE_HOURS.' hours or more after the end)'.($wrote ? ' OR REPORTS NOT WRITTEN' : '').':',
            $lines !== [] ? implode("\n", $lines) : '- none',
            ...($more > 0 ? ["- and {$more} more teachers"] : []),
            ...($older > 0 ? ["- ({$older} lessons older than ".self::LESSON_DAYS.' days are not marked either: an old backlog on the overdue page, not for the group)'] : []), ''];
    }

    /** What teachers asked for and nobody has decided. @return list<string> */
    private function requests(): array
    {
        $rows = DB::table('session_cancellation_requests as r')->join('sessions as se', 'se.id', '=', 'r.session_id')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')->leftJoin('teachers as te', 'te.id', '=', 'r.teacher_id')
            ->where('r.academy_id', $this->academyId)->where('r.status', 'PENDING')->whereNull('se.hidden_at')->whereRaw(SessionController::STUDENT_NOT_REMOVED)
            ->orderBy('r.created_at')->limit(self::LISTED + 1)
            ->get(['r.id', 'r.request_type', 'r.cancel_type', 'r.reason', 'r.created_at', 'se.scheduled_at_utc', 'st.full_name as student', 'te.full_name as teacher']);
        $lines = [];
        foreach ($rows->take(self::LISTED) as $i => $r) {
            $handle = 'R'.($i + 1);
            $this->about[$handle] = ['key' => 'request:'.$r->id, 'kind' => 'REQUEST', 'name' => trim($r->teacher.' / '.$r->student, ' /')];
            $asks = $r->request_type === 'FREE' ? 'to make free of charge'
                : 'to cancel ('.($r->cancel_type === 'student' ? 'the student apologised' : 'the teacher cannot come').')';
            $lines[] = "- [{$handle}] teacher {$r->teacher} asks {$asks} the lesson of {$r->student} ".$this->at($r->scheduled_at_utc).' · asked '.$this->ago($r->created_at)
                .($r->reason ? ' · reason: "'.ChatLookups::scrub(mb_substr((string) $r->reason, 0, 160)).'"' : '').$this->mentioned($handle);
            $this->prints[] = [$r->id];
        }

        return ['REQUESTS FROM TEACHERS WAITING FOR A DECISION:', $lines !== [] ? implode("\n", $lines) : '- none', ''];
    }

    /** Students whose last lessons, two or more in a row, were all missed. @return list<string> */
    private function absences(): array
    {
        $rows = DB::query()->fromRaw("(select se.student_id, se.teacher_id, se.scheduled_at_utc, se.status::text as status,
                   row_number() over (partition by se.student_id order by se.scheduled_at_utc desc, se.id desc) as n
              from sessions se
             where se.academy_id = ? and se.hidden_at is null and se.status in ('ATTENDED', 'FREE', 'ABSENT_UNEXCUSED', 'ABSENT_EXCUSED')
               and se.scheduled_at_utc >= ? and se.scheduled_at_utc <= ?) as m",
            [$this->academyId, Inbox::ts($this->now->subDays(45)), Inbox::ts($this->now)])
            ->join('students as st', 'st.id', '=', 'm.student_id')->leftJoin('teachers as te', 'te.id', '=', 'm.teacher_id')->leftJoin('guardians as g', 'g.id', '=', 'st.guardian_id')
            ->whereNull('st.deleted_at')->where('m.n', '<=', 6)->orderBy('m.student_id')->orderBy('m.n')
            ->select(['m.student_id', 'm.scheduled_at_utc', 'm.status', 'st.full_name as student', 'te.full_name as teacher', 'g.full_name as parent'])
            ->get()->groupBy('student_id');
        $missing = [];
        foreach ($rows as $id => $last) {
            $run = $last->takeWhile(fn (object $s): bool => str_starts_with((string) $s->status, 'ABSENT'));
            // The last one lately: a student who stopped weeks ago is another conversation.
            if ($run->count() >= 2 && CarbonImmutable::parse((string) $run->first()->scheduled_at_utc)->greaterThan($this->now->subDays(8))) {
                $missing[(string) $id] = $run;
            }
        }
        uasort($missing, fn (Collection $a, Collection $b): int => $b->count() <=> $a->count());
        $responsible = [];
        if ($missing !== []) {
            $q = DB::table('students as st')->whereIn('st.id', array_slice(array_keys($missing), 0, self::LISTED))->select(['st.id']);
            $responsible = DoneBy::joinCreator($q, 'student', 'student.create', 'st.id', 'st.academy_id')->get()->keyBy('id')->all();
        }
        $lines = [];
        foreach (array_slice($missing, 0, self::LISTED, true) as $id => $run) {
            $s = $run->first();
            $handle = 'S'.(count($lines) + 1);
            $this->about[$handle] = ['key' => 'absent:'.$id, 'kind' => 'ABSENCE', 'name' => (string) $s->student];
            $lines[] = "- [{$handle}] {$s->student}".($s->parent && $s->parent !== $s->student ? " (parent {$s->parent})" : '').' · missed the last '.$run->count().($run->count() >= 6 ? ' or more' : '')
                .' lessons in a row, the latest '.$this->at($s->scheduled_at_utc)." with {$s->teacher}".($run->every(fn (object $x): bool => $x->status === 'ABSENT_EXCUSED') ? ', all excused' : '')
                .' · responsible: '.$this->person($responsible[$id]->added_by_user_id ?? null, $responsible[$id]->added_by_name ?? null).$this->mentioned($handle);
            $this->prints[] = [$id, $run->count()];
        }
        $more = max(0, count($missing) - self::LISTED);

        return ['STUDENTS WHO KEEP MISSING LESSONS:', $lines !== [] ? implode("\n", $lines) : '- none', ...($more > 0 ? ["- and {$more} more"] : []), ''];
    }

    // ── payments ─────────────────────────────────────────────────────────────

    /** Transfers reported on WhatsApp that a person has to look at. @return list<string> */
    private function claims(): array
    {
        $rows = DB::table('whatsapp_payment_claims as c')->leftJoin('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->leftJoin('guardians as g', 'g.id', '=', 'c.guardian_id')->leftJoin('students as s', 's.id', '=', 'c.student_id')->leftJoin('crm_leads as d', 'd.id', '=', 'c.lead_id')
            ->where('c.academy_id', $this->academyId)->where('c.status', 'REVIEW')->where('c.last_at', '>=', Inbox::ts($this->now->subDays(30)))
            ->orderBy('c.last_at')->limit(100)
            ->get(['c.id', 'c.contact_name', 'c.contact_phone', 'c.amount_minor', 'c.currency', 'c.reason', 'c.last_at', 'l.name as line_name', DB::raw('coalesce(g.full_name, s.full_name, d.full_name) as payer')]);
        $lines = [];
        foreach ($rows->take(self::LISTED) as $i => $c) {
            $handle = 'W'.($i + 1);
            $name = ChatLookups::name($this->academyId, (object) ['source' => 'CHAT', 'contact_name' => $c->payer ?? $c->contact_name, 'contact_phone' => $c->contact_phone]);
            $this->about[$handle] = ['key' => 'claim:'.$c->id, 'kind' => 'CLAIM', 'name' => $name];
            $lines[] = "- [{$handle}] {$name} reported a transfer".($c->amount_minor !== null ? ' of '.PaymentClaims::money((int) $c->amount_minor, trim((string) $c->currency)) : ' (amount not read)')
                .($c->line_name ? " on \"{$c->line_name}\"" : '').' '.$this->ago($c->last_at).' · not recorded by itself because: '.(PaymentClaims::REASON_LABEL[(string) $c->reason] ?? 'it needs somebody to look')
                .$this->mentioned($handle);
            $this->prints[] = [$c->id, intdiv((int) CarbonImmutable::parse((string) $c->last_at)->diffInMinutes($this->now, true), 120)];
        }
        $more = max(0, $rows->count() - self::LISTED);

        return ['TRANSFERS REPORTED ON WHATSAPP, WAITING TO BE CHECKED (on the WhatsApp page):', $lines !== [] ? implode("\n", $lines) : '- none', ...($more > 0 ? ["- and {$more} more"] : []), ''];
    }

    /** Families with a late bill or a package not paid for, one line each, the longest late first. @return list<string> */
    private function money(): array
    {
        $payers = [];
        $add = function (object $r, string $what, CarbonImmutable $since) use (&$payers): void {
            $key = $r->guardian_id !== null ? 'guardian:'.$r->guardian_id : ($r->student_id !== null ? 'student:'.$r->student_id : 'name:'.sha1((string) $r->payer_name));
            $days = (int) $since->diffInDays($this->now, false);
            $payers[$key] ??= ['name' => trim((string) ($r->guardian_name ?? $r->student_name ?? $r->payer_name)) ?: 'a payer with no name', 'phones' => [], 'owes' => [], 'days' => 0];
            $payers[$key]['owes'][] = $what.', '.($days < 1 ? 'since today' : "late {$days}d");
            $payers[$key]['days'] = max($payers[$key]['days'], $days);
            $payers[$key]['phones'] = array_values(array_unique(array_filter([...$payers[$key]['phones'], $r->phone1, $r->phone2, $r->phone3])));
        };
        $oldest = $this->now->subDays(self::MONEY_DAYS);
        $older = 0;

        [$late, $bindings] = InvoiceController::lateWhere($this->zone);
        $bills = DB::table('invoices as inv')->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')->leftJoin('students as s', 's.id', '=', 'inv.student_id')
            ->where('inv.academy_id', $this->academyId)->whereRaw($late, $bindings)->whereNull('g.deleted_at')->whereNull('s.deleted_at')
            ->orderBy('inv.created_at')->limit(1000)
            ->get(['inv.guardian_id', 'inv.student_id', 'inv.payer_name', 'inv.period_year', 'inv.period_month', 'inv.hand_made', 'inv.due_on', 'inv.created_at', 'inv.currency',
                DB::raw('inv.total_minor - inv.amount_paid_minor as remaining'), 'g.full_name as guardian_name', 's.full_name as student_name',
                'g.whatsapp_phone as phone1', 'g.secondary_phone as phone2', 's.whatsapp_phone as phone3']);
        foreach ($bills as $b) {
            $since = match (true) {
                $b->due_on !== null => CarbonImmutable::parse((string) $b->due_on, $this->zone),
                (bool) $b->hand_made => CarbonImmutable::parse((string) $b->created_at),
                default => CarbonImmutable::create((int) $b->period_year, (int) $b->period_month, 1, 0, 0, 0, $this->zone)->addMonth(),
            };
            if ($since->lessThan($oldest)) {
                $older++;

                continue;
            }
            $add($b, 'bill '.sprintf('%04d-%02d', (int) $b->period_year, (int) $b->period_month).' '.PaymentClaims::money((int) $b->remaining, trim((string) $b->currency)), $since);
        }

        $packages = LessonPackageController::onDueList(DB::table('lesson_packages as p')->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id'))
            ->join('students as s', 's.id', '=', 'p.student_id')->leftJoin('guardians as g', 'g.id', '=', 's.guardian_id')
            ->where('p.academy_id', $this->academyId)->orderBy('p.created_at')->limit(1000)
            ->get(['s.guardian_id', 'p.student_id', DB::raw('null::text as payer_name'), 'p.currency', 'p.created_at', 'p.closed_at', 'p.invoice_id', 'i.created_at as billed_at',
                DB::raw('coalesce(i.total_minor, 0) - coalesce(i.amount_paid_minor, 0) as remaining'), 'g.full_name as guardian_name', 's.full_name as student_name',
                'g.whatsapp_phone as phone1', 'g.secondary_phone as phone2', 's.whatsapp_phone as phone3']);
        foreach ($packages as $p) {
            $since = CarbonImmutable::parse((string) ($p->billed_at ?? $p->closed_at ?? $p->created_at));
            if ($since->greaterThan($this->now->subDay())) {
                continue; // opened today: nobody is late yet
            }
            if ($since->lessThan($oldest)) {
                $older++;

                continue;
            }
            $add($p, 'package of '.trim((string) $p->student_name).' '.((int) $p->remaining > 0 ? PaymentClaims::money((int) $p->remaining, trim((string) $p->currency)) : '(not billed yet)'), $since);
        }

        uasort($payers, fn (array $a, array $b): int => $b['days'] <=> $a['days']);
        $listed = array_slice($payers, 0, self::LISTED, true);
        $chats = $this->chatsOf(array_merge(...array_values(array_map(fn (array $p): array => $p['phones'], $listed)) ?: [[]]));
        $lines = [];
        foreach ($listed as $key => $p) {
            $handle = 'F'.(count($lines) + 1);
            $this->about[$handle] = ['key' => 'payer:'.$key, 'kind' => 'PAYER', 'name' => $p['name']];
            $chat = collect($p['phones'])->map(fn (string $phone): ?object => $chats[$phone] ?? null)->filter()->sortByDesc('last_at')->first();
            $talk = 'no chat with them on this desk\'s numbers';
            if ($chat !== null) {
                $theirs = $chat->last_in_at !== null && ($chat->last_out_at === null || $chat->last_in_at > $chat->last_out_at);
                $talk = 'chat '.$this->chat((string) $chat->id, 'CHAT', $p['name']).', last written by '.($theirs ? 'them' : 'us').' '.$this->ago($chat->last_at);
            }
            $lines[] = "- [{$handle}] {$p['name']} · ".implode('; ', array_slice($p['owes'], 0, 5)).(count($p['owes']) > 5 ? '; …' : '')." · {$talk}".$this->mentioned($handle);
            $this->prints[] = [$key, count($p['owes']), $p['days'], $chat->last_at ?? null];
        }
        $more = max(0, count($payers) - self::LISTED);

        return ['FAMILIES WITH MONEY LATE (the longest first):', $lines !== [] ? implode("\n", $lines) : '- none',
            ...($more > 0 ? ["- and {$more} more families"] : []),
            ...($older > 0 ? ["- ({$older} bills or packages have been late for more than ".self::MONEY_DAYS.' days: old debts for the owner to decide on, not for the group)'] : []), ''];
    }

    /**
     * The desk's private chats with these numbers. @param list<string> $phones
     *
     * @return array<string, object>
     */
    private function chatsOf(array $phones): array
    {
        return $phones === [] ? [] : DB::table('crm_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->where('c.academy_id', $this->academyId)->whereNull('l.deleted_at')->where('l.desk', $this->desk)->whereIn('c.contact_phone', $phones)
            ->orderBy('c.last_at')->get(['c.id', 'c.contact_phone', 'c.last_at', 'c.last_in_at', 'c.last_out_at'])->keyBy('contact_phone')->all();
    }

    // ── shared ───────────────────────────────────────────────────────────────

    private function mentioned(string $handle): string
    {
        $m = $this->mentions[$this->about[$handle]['key']] ?? null;

        return $m === null ? '' : " · you brought it up {$m['n']}× in the last ".self::REMEMBERS_DAYS.' days, last '.$this->ago($m['at']);
    }

    private function person(?string $id, ?string $name): string
    {
        $handle = $id !== null ? array_search($id, $this->people, true) : false;

        return $handle !== false ? "{$this->names[$id]} ({$handle})" : ($name !== null && trim($name) !== '' ? trim($name).' (no longer on the team)' : 'nobody on file');
    }

    private function on(string $line, ?string $rep): string
    {
        return "on \"{$line}\"".($rep !== null ? " of {$rep}" : '');
    }

    private function at(mixed $ts): string
    {
        return CarbonImmutable::parse((string) $ts)->setTimezone($this->zone)->format('D m-d H:i');
    }

    private function ago(mixed $ts): string
    {
        return SalesAgentBrief::span(max(0, (int) CarbonImmutable::parse((string) $ts)->diffInMinutes($this->now))).' ago';
    }
}
