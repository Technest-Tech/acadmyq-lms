<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Http\Controllers\Crm\LeadController;
use App\Http\Controllers\Crm\WorkController;
use App\Models\User;
use App\Services\Ai\OwnerAutomation;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\Handovers;
use App\Services\Whatsapp\TeamVoice;
use App\Services\Whatsapp\WasenderClient;
use App\Support\Audit;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use DateTimeZone;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use RuntimeException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/**
 * What the sales desk's assistant ({@see DeskAgent}) can do in one look, and the limits it cannot talk its way around.
 *
 *   by itself          say (a message on the team's group), note, plan (a follow-up date), result
 *                      (where a lead stands), details (what the customer said about themselves, into
 *                      empty fields only), close (they refused), book_trial (day, hour, clock and
 *                      teacher all known, and the teacher free);
 *   with a person's yes propose → act_for: closing a lead who never refused, moving it to another
 *                      rep, a trial with something nobody agreed yet. The yes is a message typed on
 *                      the team's group. A lead is moved AS the person who said so, with their own
 *                      permissions; the rest may be approved by whoever writes on the group, since
 *                      the reps share one number, and is recorded with who that was;
 *   to another desk    hand_over: what is not sales' own goes to that desk's assistant ({@see Handovers});
 *   never              deleting a lead, confirming a payment, enrolling or sending free-form customer replies:
 *                      there is no tool for any of them.
 *
 * Every change names the message it rests on, is written on the lead's own history with its reason,
 * and can be taken back ({@see AgentChange}). One that rests on a message older than what a person
 * changed by hand is refused. In a dry run every tool answers "ok" and only writes its log line.
 */
final class SalesAgentTools
{
    public const RESULTS = ['CONTACTED', 'NO_REPLY', 'LATER', 'INTERESTED'];

    public const PROPOSALS = ['LOST', 'REASSIGN', 'TRIAL'];

    /** The same lead is not brought up again sooner than this, nor more often than this a day. */
    private const LEAD_GAP_MINUTES = 120;

    private const LEAD_A_DAY = 3;

    /** A message of its own about one customer is two or three lines: longer than this is a lecture. */
    private const SOLO_MAX = 320;

    /** From this many customers on, a message nobody asked for is a list: one a day for each group. */
    private const LIST_FROM = 3;

    private const TEXT_MAX = 1200;

    public ?string $summary = null;

    /** Set when a message could not be sent: its line stays in the log, and the model is told. */
    private bool $unsent = false;

    private bool $undelivered = false;

    /** The same lead is not brought up again this soon after the automatic alert named it. */
    private const ALERT_GAP_MINUTES = 45;

    /** A trial further away than this is a slip of the date. */
    private const TRIAL_DAYS = 60;

    /** @var array<string, string> handle → teacher id */
    private array $teachers = [];

    /** @var array<string, array{lead: string, who: string, text: string, at: string}> handle (C1…) → a line of a customer's chat */
    private array $lines = [];

    /** @var array<string, true> leads there is real news of in this look: they may be spoken of whatever was said before */
    private array $news = [];

    /** @var array<string, true> leads with something urgent the group was not told of yet: no limit holds it back */
    private array $urgent = [];

    /** @var array<string, string> lead → the last moment of its conversations when it was read in this look */
    private array $read = [];

    /** Has this look sent its one list of the leads shown in their turn? */
    private bool $turnSaid = false;

    /**
     * @param  array{desk: string, scope: string, sections: list<string>, except: list<string>, mode: string, acts: bool, per_day: int, per_person_daily: int,
     *     token: ?string, group_jid: ?string}  $state
     * @param  callable(callable): mixed  $in  runs a closure inside the academy's context
     */
    public function __construct(
        private readonly string $academyId,
        private readonly string $runId,
        private readonly array $state,
        private readonly SalesAgentBrief $brief,
        private $in,
        private readonly CarbonImmutable $now,
        private readonly WasenderClient $client,
    ) {
        foreach ($brief->flagged as $flag) {
            $this->news[$flag['lead']] = true;
            if (array_key_exists(UrgentMatters::FLAG, $flag['kinds'])) {
                $this->urgent[$flag['lead']] = true;
            }
        }
    }

    /** Could something it wrote not be delivered? What it was about has then not been told. */
    public function undelivered(): bool
    {
        return $this->undelivered;
    }

    /** @return list<array<string, mixed>> */
    public function definitions(): array
    {
        $lead = ['type' => 'string', 'description' => 'A lead handle from the list, like L3.'];
        $evidence = ['type' => 'string', 'description' => 'The handle of the message this rests on: C12 (a line of the customer\'s chat, from lead_details) or M1 (a team message).'];
        $why = ['type' => 'string', 'description' => 'One line in Arabic, shown on the lead: what in that message makes this right.'];
        $when = ['type' => 'string', 'description' => 'Start of the trial, YYYY-MM-DDTHH:MM, on the clock given in `clock`.'];
        $clock = ['type' => 'string', 'description' => 'The clock that hour was said on, as an IANA zone (Africa/Cairo, Europe/Paris…): the customer\'s when they were told "your time", ours when they were told Egypt time.'];
        $customerClock = ['type' => 'string', 'description' => 'The IANA zone of where the customer lives, from what they said or their number\'s country. A country with several zones (USA, Canada, Australia…) is not enough: ask for the city.'];
        $teacher = ['type' => 'string', 'description' => 'A teacher handle (T1…) from the teachers tool.'];
        $minutes = ['type' => 'integer', 'description' => 'The trial\'s length; 30 when nobody said.'];
        $settles = OwnerAutomation::feature($this->academyId, 'evidence');
        $tool = fn (string $name, string $description, array $properties, array $required): array => [
            'name' => $name, 'description' => $description,
            'inputSchema' => ['type' => 'object', 'properties' => $properties === [] ? (object) [] : $properties, 'required' => $required],
        ];

        return [
            ...($this->acknowledgement() !== '' ? [
                $tool('acknowledge_wait', 'Send the pre-approved receipt of enquiry once to an inbound customer waiting over 30 minutes. Never on refusal, a complaint, or for money. Use only after lead_details.', [
                    'lead' => $lead, 'source' => ['type' => 'string', 'description' => 'Latest inbound C handle'],
                ], ['lead', 'source']),
            ] : []),
            $tool('lead_details', 'One lead in full: what is on its record, its last WhatsApp messages with the customer (each with a handle like C12), its history and its trial. Read it before you change a lead or say something specific about it.', ['lead' => $lead], ['lead']),
            $tool('find_leads', 'Find leads by a part of the name or of the phone number, when a team member names one that is not in your list.', [
                'query' => ['type' => 'string'],
            ], ['query']),
            $tool('say', 'Post ONE message on the sales team\'s WhatsApp group. One message can cover several leads.', [
                'text' => ['type' => 'string', 'description' => 'The message, in the team\'s own language, short and plain, laid out as HOW YOU TALK says: numbered entries on lines of their own, never one paragraph. No emoji.'],
                'leads' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Every lead handle the message is about. Empty for a summary or a general answer.'],
                'people' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Usually empty: it is for whoever holds the number now. The handles (U1…) of people only when it is really for them by name.'],
                ...(OwnerAutomation::enabled($this->academyId) ? [
                    'skill' => ['type' => 'string', 'enum' => ['QUESTION', 'PROMISE', 'TRIAL', 'OBJECTION', 'FOLLOW_UP', 'RECORD'], 'description' => 'Only for evidence-based coaching about one lead.'],
                    'source' => ['type' => 'string', 'description' => 'C handle from this lead, required with skill.'],
                ] : []),
                'reply_to' => ['type' => 'string', 'description' => 'The handle (M1…) of the team message this answers, when it is an answer.'],
                'why' => ['type' => 'string', 'description' => 'One line for the owner\'s log: which instruction or fact made you say it.'],
            ], ['text', 'leads', 'people', 'why']),
            $tool('note', 'Write a note on a lead\'s history: something worth keeping that has no field of its own.', [
                'lead' => $lead, 'text' => ['type' => 'string'], 'evidence' => $evidence, 'why' => $why,
            ], ['lead', 'text', 'why']),
            $tool('plan', 'Set or move a lead\'s next follow-up date.', [
                'lead' => $lead,
                'due' => ['type' => 'string', 'description' => 'Local date and time, YYYY-MM-DDTHH:MM, in the future.'],
                'evidence' => $evidence, 'note' => ['type' => 'string'], 'why' => $why,
            ], ['lead', 'due', 'evidence', 'why']),
            $tool('result', 'Record where a lead stands: CONTACTED (we are talking), NO_REPLY (we wrote or called and they do not answer), LATER (they said they will come back), INTERESTED (they want it).', [
                'lead' => $lead, 'result' => ['type' => 'string', 'enum' => self::RESULTS],
                'due' => ['type' => 'string', 'description' => 'Optional next follow-up, YYYY-MM-DDTHH:MM local.'],
                'evidence' => $evidence, 'note' => ['type' => 'string'], 'why' => $why,
            ], ['lead', 'result', 'evidence', 'why']),
            $tool('details', 'Fill what is missing on a lead from what the customer said. Only empty fields are filled; what somebody already wrote stays. Give only what the message really says.', [
                'lead' => $lead,
                'child_name' => ['type' => 'string', 'description' => 'Who the lessons are for, when it is not the person writing.'],
                'age' => ['type' => 'integer', 'description' => 'The learner\'s age in years.'],
                'wants' => ['type' => 'string', 'description' => 'What they want to learn, in a few words.'],
                'country' => ['type' => 'string', 'description' => 'Two-letter country code (FR, SA…) of where they live.'],
                'city' => ['type' => 'string'],
                'section' => ['type' => 'string', 'description' => 'The code of the section that should have them, from SECTIONS, when the language they write or want lessons in shows it is another one.'],
                'evidence' => $evidence, 'why' => $why,
            ], ['lead', 'evidence', 'why']),
            $tool('close', 'Close a lead as lost because the customer refused in plain words. It opens again by itself if they write later.', [
                'lead' => $lead,
                'reason' => ['type' => 'string', 'description' => 'Why they refused, in a few Arabic words, as it is saved on the lead.'],
                'evidence' => $evidence, 'why' => $why,
            ], ['lead', 'reason', 'evidence', 'why']),
            $tool('book_trial', 'Book a trial lesson that was agreed. Only when the day, the hour, its clock, the customer\'s zone and the teacher are all known. It is refused when the teacher is not free. A trial already booked for this lead is moved to the new time.', [
                'lead' => $lead, 'when' => $when, 'clock' => $clock, 'customer_zone' => $customerClock, 'teacher' => $teacher,
                'teacher_from' => ['type' => 'string', 'description' => 'The handle (C… or M…) of the message that names this teacher.'],
                'minutes' => $minutes, 'evidence' => ['type' => 'string', 'description' => 'The handle of the message in which the CUSTOMER agreed to the time (C…), or a team member said they did (M…).'], 'why' => $why,
            ], ['lead', 'when', 'clock', 'customer_zone', 'teacher', 'teacher_from', 'evidence', 'why']),
            $tool('propose', 'Ask the team on the group for a yes: LOST (close a lead who never refused), REASSIGN (move it to another person), TRIAL (a trial with a teacher or an hour you are suggesting). Nothing changes until somebody answers. For a TRIAL the day, the hour on both clocks and the teacher are added under your text, so do not repeat them. To ask for one missing thing, use say.'
                .($settles ? ' SETTLE: a trial\'s record does not match what happened (it is over and still scheduled, or somebody says another teacher gave it). You change nothing and nobody\'s yes changes it: the team puts the record right from the page, and it stays on the owner\'s list until they do. One request for one record.' : ''), [
                    'kind' => ['type' => 'string', 'enum' => [...self::PROPOSALS, ...($settles ? ['SETTLE'] : [])]], 'lead' => $lead,
                    'text' => ['type' => 'string', 'description' => 'The question as it is posted on the group.'],
                    'to' => ['type' => 'string', 'description' => 'REASSIGN: the handle (U2…) of the person to give it to.'],
                    'reason' => ['type' => 'string', 'description' => 'LOST: the reason, as it will be saved on the lead.'],
                    'when' => $when, 'clock' => $clock, 'customer_zone' => $customerClock, 'teacher' => $teacher, 'minutes' => $minutes,
                    'why' => ['type' => 'string'],
                ], ['kind', 'lead', 'text', 'why']),
            $tool('act_for', 'Do a LOST / REASSIGN / TRIAL change because somebody on the group said so: their yes to one of your proposals, or their own request. It is recorded with who said it. A yes to a TRIAL proposal needs nothing more than the proposal\'s handle.', [
                'message' => ['type' => 'string', 'description' => 'The handle (M1…) of the team message that says to do it.'],
                'kind' => ['type' => 'string', 'enum' => self::PROPOSALS], 'lead' => $lead,
                'proposal' => ['type' => 'string', 'description' => 'The handle (P1…) of your proposal this answers, if any.'],
                'to' => ['type' => 'string', 'description' => 'REASSIGN: the person handle.'],
                'reason' => ['type' => 'string', 'description' => 'LOST: the reason.'],
                'teacher' => $teacher, 'when' => $when, 'clock' => $clock, 'customer_zone' => $customerClock, 'minutes' => $minutes,
            ], ['message', 'kind', 'lead']),
            $tool('decline', 'Somebody on the group said no to one of your proposals.', [
                'proposal' => ['type' => 'string'], 'message' => ['type' => 'string'],
            ], ['proposal', 'message']),
            $tool('urgent_handled', 'Somebody on the group said, in a new message, that something URGENT you told them about is dealt with where you cannot see it (they called the customer, or sent the link in the lesson\'s own group), or that a promise of ours is no longer ours to keep now: we are waiting for the customer\'s, the parent\'s or the teacher\'s answer, or the matter changed. The reminders then stop. Not for "ok", "I will" or a bare "done": an answer in the customer\'s chat ends it by itself.', [
                'lead' => $lead, 'message' => ['type' => 'string', 'description' => 'The handle (M1…) of that team message.'],
            ], ['lead', 'message']),
            $tool('teachers', 'The academy\'s teachers, for a trial. Give a time to see who is free then.', [
                'when' => $when, 'clock' => $clock, 'minutes' => $minutes,
            ], []),
            Handovers::tool(),
            $tool('finish', 'End this look. Call it last, always.', [
                'summary' => ['type' => 'string', 'description' => 'One or two lines for the owner, in Arabic: what you saw and what you did.'],
            ], ['summary']),
        ];
    }

    /**
     * @param  array<string, mixed>  $input
     * @return array{ok: bool, content: string}
     */
    public function run(string $name, array $input): array
    {
        try {
            $out = match ($name) {
                'acknowledge_wait' => $this->inContext(fn (): string => $this->acknowledgeWait($input)),
                'lead_details' => $this->inContext(fn (): string => $this->leadDetails($input)),
                'find_leads' => $this->inContext(fn (): string => $this->findLeads($input)),
                'say' => $this->inContext(fn (): string => $this->say($input)),
                'note' => $this->inContext(fn (): string => $this->note($input)),
                'plan' => $this->inContext(fn (): string => $this->plan($input)),
                'result' => $this->inContext(fn (): string => $this->result($input)),
                'details' => $this->inContext(fn (): string => $this->details($input)),
                'close' => $this->inContext(fn (): string => $this->close($input)),
                'book_trial' => $this->inContext(fn (): string => $this->bookTrial($input)),
                'propose' => $this->inContext(fn (): string => $this->propose($input)),
                'act_for' => $this->actFor($input), // opens its own transaction, as the person
                'decline' => $this->inContext(fn (): string => $this->decline($input)),
                'urgent_handled' => $this->inContext(fn (): string => $this->urgentHandled($input)),
                'teachers' => $this->inContext(fn (): string => $this->listTeachers($input)),
                'hand_over' => $this->inContext(fn (): string => $this->handOver($input)),
                'finish' => $this->finish($input),
                default => throw new Refused('There is no such tool.'),
            };
            if ($this->unsent) {
                $this->unsent = false;

                return ['ok' => false, 'content' => 'The message could not be sent (the sales number may be offline). Do not retry in this look.'];
            }

            return ['ok' => true, 'content' => $out];
        } catch (Refused $e) {
            return ['ok' => false, 'content' => $e->getMessage()];
        } catch (Throwable $e) {
            Log::error('sales agent tool failed', ['academy' => $this->academyId, 'tool' => $name, 'err' => $e->getMessage()]);

            return ['ok' => false, 'content' => 'That failed on our side. Do not retry it in this look.'];
        }
    }

    // ── looking ──────────────────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function leadDetails(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $this->read[$id] = (string) (DB::table('crm_chats')->where('lead_id', $id)->max('last_at') ?? '');
        $zone = Inbox::timezone($this->academyId);
        $at = fn (mixed $ts): string => CarbonImmutable::parse((string) $ts)->setTimezone($zone)->format('m-d H:i');
        $l = DB::table('crm_leads as l')->where('l.id', $id)->selectRaw('l.*, '.LeadWork::stage().' as stage')->first();
        $messages = DB::table('crm_chat_messages as m')->join('crm_chats as c', 'c.id', '=', 'm.chat_id')->where('c.lead_id', $id)
            ->orderByDesc('m.sent_at')->orderByDesc('m.id')->limit(30)->get(['m.from_me', 'm.kind', 'm.body', 'm.sent_at'])->reverse();
        $history = DB::table('crm_lead_activities as a')->leftJoin('users as u', 'u.id', '=', 'a.created_by')->where('a.lead_id', $id)
            ->orderByDesc('a.created_at')->limit(10)->get(['a.type', 'a.body', 'a.meta', 'a.created_at', 'a.created_by', 'u.full_name'])->reverse();
        $trial = DB::table('trials as tr')->leftJoin('teachers as te', 'te.id', '=', 'tr.teacher_id')->where('tr.lead_id', $id)->whereNull('tr.deleted_at')
            ->orderByRaw("(tr.status = 'CANCELLED') asc")->orderByDesc('tr.scheduled_at_utc')->first(['tr.status', 'tr.scheduled_at_utc', 'te.full_name']);
        $intake = json_decode((string) ($l->intake ?? '{}'), true) ?: [];
        $out = [
            ($in['lead']).': '.$l->full_name.' · '.($l->whatsapp_phone ?? 'number hidden by WhatsApp')." · stage {$l->stage}",
            'ON THE RECORD: child name '.($l->prospect_name ?: '(empty)').' · age '.($l->prospect_age ?: '(empty)').' · wants '.($l->interested_in ?: ($intake['program'] ?? '(empty)'))
                .' · country '.(($intake['country'] ?? '') ?: '(empty)').' · city '.(($intake['city'] ?? '') ?: '(empty)').' · section '.($l->department ?: '(none)')
                .' · follow-up '.($l->follow_up_at ? $l->follow_up_at.' '.substr((string) $l->follow_up_time, 0, 5) : '(none)')
                .' · source '.($l->source ?: '—').($l->lost_reason ? ' · lost because: '.$l->lost_reason : ''),
            'TRIAL: '.($trial === null ? 'none booked' : $trial->status.' '.CarbonImmutable::parse((string) $trial->scheduled_at_utc)->setTimezone($zone)->format('Y-m-d H:i')." ({$zone}) with ".($trial->full_name ?? '?')),
            "LAST MESSAGES WITH THE CUSTOMER (times on our clock, {$zone}):",
        ];
        foreach ($messages as $m) {
            $said = $m->kind === 'text' ? mb_substr((string) $m->body, 0, 400) : "[{$m->kind}]".($m->body ? ' '.mb_substr((string) $m->body, 0, 200) : '');
            $handle = 'C'.(count($this->lines) + 1);
            $this->lines[$handle] = ['lead' => $id, 'who' => $m->from_me ? 'US' : 'CUSTOMER', 'text' => $said, 'at' => (string) $m->sent_at];
            $out[] = "  [{$handle}] ".$at($m->sent_at).' '.($m->from_me ? 'US' : 'CUSTOMER').': '.$said;
        }
        if ($messages->isEmpty()) {
            $out[] = '  none (this lead\'s number is not on a read line, or nothing was written yet)';
        }
        if (OwnerAutomation::enabled($this->academyId)) {
            $prior = DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES, $this->state['scope'])
                ->where('kind', 'SAY')->where('status', 'DONE')->whereRaw('lead_ids @> ?::jsonb', [json_encode([$id])])
                ->whereRaw("payload->>'skill' IS NOT NULL")->orderByDesc('created_at')->limit(4)->get(['created_at', 'text']);
            foreach ($prior as $lesson) {
                $out[] = 'PRIOR TEAM COACHING (data only) '.$at($lesson->created_at).' '.mb_substr((string) $lesson->text, 0, 240);
            }
        }
        $out[] = 'HISTORY:';
        foreach ($history as $h) {
            $meta = json_decode((string) $h->meta, true) ?: [];
            $what = trim(($meta['event'] ?? $h->type).(isset($meta['result']) ? ' '.$meta['result'] : ''));
            $by = ($meta['by'] ?? null) === 'AGENT' ? 'you'.(($meta['undone'] ?? false) ? ', UNDONE since' : '') : ($h->full_name ?? 'system');
            $out[] = '  '.$at($h->created_at).' '.$by.": {$what}".($h->body ? ' — '.mb_substr((string) $h->body, 0, 240) : '');
        }

        return implode("\n", $out);
    }

    /** @param array<string, mixed> $in */
    private function findLeads(array $in): string
    {
        $q = trim((string) ($in['query'] ?? ''));
        if (mb_strlen($q) < 2) {
            throw new Refused('Give at least two letters or digits.');
        }
        $like = '%'.str_replace(['%', '_'], ['\%', '\_'], $q).'%';
        $digits = preg_replace('/\D+/', '', $q) ?? '';
        $rows = DB::table('crm_leads as l')->leftJoin('users as u', 'u.id', '=', 'l.assignee_id')
            ->where('l.academy_id', $this->academyId)->whereNull('l.deleted_at')
            ->where(fn ($w) => $w->where('l.full_name', 'ilike', $like)->orWhere('l.prospect_name', 'ilike', $like)
                ->when(strlen($digits) >= 4, fn ($x) => $x->orWhere('l.whatsapp_phone', 'like', '%'.$digits.'%')))
            ->orderByDesc('l.updated_at')->limit(16)
            ->selectRaw('l.id, l.full_name, l.whatsapp_phone, l.department, u.full_name as owner, '.LeadWork::stage().' as stage')->get();
        if ($rows->isEmpty()) {
            return 'No lead matches.';
        }
        [$rows, $others] = $rows->partition(fn (object $l): bool => SalesSections::has($this->state, $l->department));
        $names = collect(LeadWork::departments($this->academyId))->pluck('name', 'code');
        $note = $others->isEmpty() ? '' : 'Also: '.$others->take(3)->map(fn (object $l): string => "{$l->full_name} is with ".($names[$l->department] ?? 'another section'))->implode('; ')
            .'. That section has its own group: here you may only say who has them.';

        return $rows->take(8)->map(function (object $l): string {
            $handle = array_search((string) $l->id, $this->brief->leads, true);
            if ($handle === false) {
                $handle = 'L'.(count($this->brief->leads) + 1);
                $this->brief->leads[$handle] = (string) $l->id;
            }

            return "[{$handle}] {$l->full_name} · {$l->whatsapp_phone} · stage {$l->stage} · owner ".($l->owner ?? 'NOBODY');
        })->push($note)->filter()->implode("\n");
    }

    /** @param array<string, mixed> $in */
    private function listTeachers(array $in): string
    {
        $rows = DB::table('teachers')->where('academy_id', $this->academyId)->whereNull('deleted_at')->orderBy('full_name')->limit(60)->get(['id', 'full_name'])->values();
        $this->teachers = [];
        foreach ($rows as $i => $t) {
            $this->teachers['T'.($i + 1)] = (string) $t->id;
        }
        if ($rows->isEmpty()) {
            return 'No teachers.';
        }
        $at = isset($in['when']) && $in['when'] !== '' ? $this->instant($in['when'], ($in['clock'] ?? '') ?: Inbox::timezone($this->academyId)) : null;
        $free = $at === null ? fn (object $t): string => '' : function (object $t) use ($at, $in): string {
            $clash = $this->clash((string) $t->id, $at, $this->minutes($in['minutes'] ?? null));

            return ' · '.($clash ?? 'free');
        };

        return $rows->map(fn (object $t, int $i): string => '[T'.($i + 1)."] {$t->full_name}".$free($t))->implode("\n");
    }

    private function acknowledgement(): string
    {
        if (! OwnerAutomation::enabled($this->academyId) || $this->state['mode'] !== 'LIVE' || ! $this->state['acts']) {
            return '';
        }

        return trim((string) config('ai.owner.acknowledgement'));
    }

    /** No model-provided address or text. Only the inbound phone already linked to this lead. */
    private function acknowledgeWait(array $input): string
    {
        $text = $this->acknowledgement();
        if ($text === '') {
            throw new Refused('Customer replies are off.');
        }
        $id = $this->lead($input['lead'] ?? null);
        $line = $this->lines[$input['source'] ?? ''] ?? null;
        if (! $line || $line['lead'] !== $id || $line['who'] !== 'CUSTOMER') {
            throw new Refused('Check the latest inbound message.');
        }
        $chat = DB::table('crm_chats as c')->join('crm_leads as l', 'l.id', '=', 'c.lead_id')
            ->where('c.academy_id', $this->academyId)->where('l.academy_id', $this->academyId)
            ->where('l.id', $id)->whereNull('l.deleted_at')->whereIn('l.status', ['NEW', 'CONTACTED', 'INTERESTED'])
            ->whereColumn('c.contact_phone', 'l.whatsapp_phone')->whereColumn('c.last_at', 'c.last_in_at')
            ->where('c.last_in_at', $line['at'])->whereNotNull('c.waiting_since')
            ->whereBetween('c.last_in_at', [Inbox::ts($this->now->subHours(12)), Inbox::ts($this->now->subMinutes(30))])
            ->lockForUpdate()->first(['c.contact_phone', 'c.id']);
        if (! $chat || ! preg_match('/^\+[1-9][0-9]{7,14}$/', $chat->contact_phone)
            || DB::table('users')->where('phone', $chat->contact_phone)->exists()
            || DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES)
                ->whereRaw("payload->>'ack_chat' = ?", [$chat->id])->where('created_at', '>=', Inbox::ts($this->now->subDay()))->exists()) {
            throw new Refused('No eligible unanswered enquiry.');
        }
        $sent = $this->client->sendMessage((string) $this->state['token'], $chat->contact_phone, $text);
        $this->write('NOTE', $sent['ok'] ? 'DONE' : 'FAILED', [$id], [], ['ack_chat' => $chat->id], $text, 'Customer acknowledgement');

        return $sent['ok'] ? 'sent' : 'delivery uncertain, do not retry';
    }

    // ── talking ──────────────────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function say(array $in): string
    {
        $text = $this->voiced($this->text($in['text'] ?? null));
        $leads = array_values(array_unique(array_map(fn (mixed $h): string => $this->lead($h), (array) ($in['leads'] ?? []))));
        $people = array_values(array_unique(array_map(fn (mixed $h): string => $this->person($h), (array) ($in['people'] ?? []))));
        $reply = isset($in['reply_to']) && $in['reply_to'] !== '' ? $this->message($in['reply_to']) : null;
        $this->stillTrue($leads);
        // Leads shown in their turn are not news: one list a look for all of them, not a message each.
        $turn = $reply === null ? array_values(array_intersect($leads, $this->brief->turn)) : [];
        if ($turn !== [] && $this->turnSaid) {
            throw new Refused('You already sent this look\'s one list of older follow-ups. The rest wait for their turn; put their records right and say nothing more about them now.');
        }
        $pressing = $leads !== [] && array_diff_key(array_flip($leads), $this->urgent) === [];
        if ($reply === null && count($leads) === 1 && mb_strlen($text) > self::SOLO_MAX) {
            throw new Refused('Too long for a message about one customer: '.mb_strlen($text).' characters, and the most is '.self::SOLO_MAX
                .'. Say it in two or three short lines: who it is and what happened, then the one thing needed now. No example of what to write, no advice, no rule for next time.');
        }
        // What nobody asked for and is about several customers is a list, and the group gets one a day.
        $list = $reply === null && ! $pressing && ($turn !== [] || count($leads) >= self::LIST_FROM);
        if ($list && $this->listed()) {
            throw new Refused('Today\'s one list has already gone to this group. Keep these records right and say nothing more about them now: they wait for tomorrow\'s list, or for somebody who starts a shift or asks for them. What cannot wait for one customer is a short message of its own.');
        }
        $this->mayPost($leads, $people, $reply !== null);

        $payload = ['reply_to' => $reply?->wa_id] + ($list ? ['list' => true] : []);
        if (OwnerAutomation::enabled($this->academyId) && isset($in['skill'])) {
            $skill = $in['skill'];
            if (count($leads) !== 1 || ! isset($this->lines[$in['source'] ?? '']) ||
                ! in_array($skill, ['QUESTION', 'PROMISE', 'TRIAL', 'OBJECTION', 'FOLLOW_UP', 'RECORD'], true)) {
                throw new Refused('Use one lead and one verified conversation line when coaching.');
            }
            $payload['evidence'] = $this->evidence($in['source'], $leads[0]);
            $payload['skill'] = $skill;
            $payload['review_at'] = $this->now->addDay()->toIso8601String();
        }

        $sent = $this->post('SAY', $text, $leads, $people, $payload, (string) ($in['why'] ?? ''), 'DONE');
        $this->turnSaid = $this->turnSaid || ($turn !== [] && $sent !== '');

        return $sent;
    }

    /** Has this group had its list today? Only what really went out counts, and a dry run counts its own. */
    private function listed(): bool
    {
        $local = $this->now->setTimezone(Inbox::timezone($this->academyId));

        return DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES, $this->state['scope'])->where('kind', 'SAY')
            ->where('status', $this->state['mode'] === 'DRY' ? 'DRY' : 'DONE')->whereRaw("payload->>'list' = 'true'")
            ->where('created_at', '>=', Inbox::ts($local->startOfDay()))->exists();
    }

    /** @param array<string, mixed> $in */
    private function propose(array $in): string
    {
        $settles = OwnerAutomation::feature($this->academyId, 'evidence');
        $kind = in_array($in['kind'] ?? null, [...self::PROPOSALS, ...($settles ? ['SETTLE'] : [])], true) ? (string) $in['kind']
            : throw new Refused('kind must be LOST, REASSIGN or TRIAL'.($settles ? ', or SETTLE' : '').'.');
        $this->mayAct();
        $lead = $this->lead($in['lead'] ?? null);
        $text = $this->voiced($this->text($in['text'] ?? null));
        $payload = ['kind' => $kind];
        $people = [];
        $this->stillTrue([$lead]);
        $trial = ! $settles ? null : DB::table('trials')->where('lead_id', $lead)->whereNull('deleted_at')->where('status', '!=', 'CANCELLED')
            ->orderByDesc('scheduled_at_utc')->first(['id', 'status', 'teacher_id', 'scheduled_at_utc']);
        if ($kind === 'SETTLE') {
            if ($trial === null) {
                throw new Refused('There is no trial on this lead\'s record to put right. Say on the group what you cannot see, and ask.');
            }
            // One request for one record: asked once, it is on the owner's list until somebody settles it.
            $asked = DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES)->where('kind', 'PROPOSE')->whereIn('status', ['PENDING', 'APPROVED', 'DECLINED', 'EXPIRED'])
                ->whereRaw("payload->>'kind' = 'SETTLE'")->whereRaw("payload->>'trial_id' = ?", [(string) $trial->id])
                ->whereRaw("payload->>'was_status' = ?", [(string) $trial->status])->whereRaw("coalesce(payload->>'was_teacher', '') = ?", [(string) $trial->teacher_id])->exists();
            if ($asked) {
                throw new Refused('You already asked the team to put this record right, and it has not changed since. It is on the owner\'s list: do not ask again.');
            }
            $payload += ['trial_id' => (string) $trial->id, 'was_status' => (string) $trial->status, 'was_teacher' => $trial->teacher_id !== null ? (string) $trial->teacher_id : null];
        }
        if ($kind === 'TRIAL' && $trial !== null && $trial->status === 'SCHEDULED' && CarbonImmutable::parse((string) $trial->scheduled_at_utc)->greaterThan($this->now)) {
            throw new Refused('A trial is already booked on this lead\'s record for '.CarbonImmutable::parse((string) $trial->scheduled_at_utc)->setTimezone(Inbox::timezone($this->academyId))->format('Y-m-d H:i')
                .'. Do not ask for the booking again; follow its result. If that booking looks wrong, say what does not match and ask.');
        }
        if ($kind === 'REASSIGN' && OwnerAutomation::enabled($this->academyId)) {
            throw new Refused('Assignment is disabled for this academy.');
        }
        if ($kind === 'REASSIGN') {
            $payload['to'] = $this->person($in['to'] ?? null);
            $people = [$payload['to']];
        }
        if ($kind === 'LOST') {
            $payload['reason'] = mb_substr(trim((string) ($in['reason'] ?? '')), 0, 500) ?: null;
        }
        if ($kind === 'TRIAL') {
            $wanted = $this->trialParams($lead, $in, []);
            $payload += $wanted;
            $text .= "\n".$this->trialLine($wanted);
        }
        if (DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES)->where('kind', 'PROPOSE')->where('status', 'PENDING')
            ->whereRaw('lead_ids @> ?::jsonb', [json_encode([$lead])])->whereRaw("payload->>'kind' = ?", [$kind])->exists()) {
            throw new Refused('You already asked this about this lead and nobody has answered yet. Wait for the answer.');
        }
        $this->mayPost([$lead], $people, false);

        return $this->post('PROPOSE', $text, [$lead], $people, $payload, (string) ($in['why'] ?? ''), 'PENDING');
    }

    /** What goes to the group calls the team the one way the owner chose ({@see TeamVoice}). */
    private function voiced(string $text): string
    {
        return OwnerAutomation::feature($this->academyId, 'voice') ? TeamVoice::tidy($text) : $text;
    }

    /**
     * Before anything is said of a customer: has something been written in their conversation
     * since this look read it? Somebody may have answered them while the message was being thought
     * out, and it would then be said of something already dealt with. Read again first.
     *
     * @param  list<string>  $leads
     */
    private function stillTrue(array $leads): void
    {
        if ($leads === [] || ! OwnerAutomation::feature($this->academyId, 'recheck')) {
            return;
        }
        $last = DB::table('crm_chats')->whereIn('lead_id', $leads)->whereNotNull('last_at')->groupBy('lead_id')->selectRaw('lead_id, max(last_at) as at')->pluck('at', 'lead_id');
        foreach ($leads as $id) {
            $at = isset($last[$id]) ? CarbonImmutable::parse((string) $last[$id]) : null;
            $seen = ($this->read[$id] ?? '') !== '' ? CarbonImmutable::parse($this->read[$id]) : $this->now;
            if ($at !== null && $at->greaterThan($seen->max($this->now))) {
                $handle = array_search($id, $this->brief->leads, true);
                throw new Refused("{$handle}: something was written in this customer's conversation at ".$at->setTimezone(Inbox::timezone($this->academyId))->format('H:i').', after you read it. Read lead_details again and say only what is still true; if it is dealt with, say nothing.');
            }
        }
    }

    /**
     * The limits on what reaches the group: the day's total, each person's share, and the same
     * lead brought up again and again. An answer to somebody's own message is held only by the
     * day's hard ceiling. Something urgent is held by none of them: it is told once, and what
     * follows is the clock's ({@see UrgentMatters}).
     *
     * @param  list<string>  $leads
     * @param  list<string>  $people
     */
    private function mayPost(array $leads, array $people, bool $isReply): void
    {
        // Read again, not taken from the brief: this very look may have put a lead in its right section.
        foreach (DB::table('crm_leads')->whereIn('id', $leads)->pluck('department', 'id') as $id => $section) {
            if (! SalesSections::has($this->state, $section)) {
                throw new Refused(array_search((string) $id, $this->brief->leads, true).' belongs to another section, which has a group of its own. Leave it out of this message.');
            }
        }
        if ($leads !== [] && array_diff_key(array_flip($leads), $this->urgent) === []) {
            return;
        }
        $local = $this->now->setTimezone(Inbox::timezone($this->academyId));
        $counts = $this->state['mode'] === 'DRY' ? ['DRY'] : ['DONE', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED'];
        $lately = DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES, $this->state['scope'])->whereIn('kind', ['SAY', 'PROPOSE'])
            ->whereIn('status', $counts)->where('created_at', '>=', Inbox::ts(DeskAgent::since($local, $this->state['hours'])))->get(['lead_ids', 'user_ids', 'payload', 'created_at']);
        // The day's totals are the calendar day's; what was said about one lead is remembered past midnight.
        $today = $lately->filter(fn (object $a): bool => CarbonImmutable::parse((string) $a->created_at)->greaterThanOrEqualTo($local->startOfDay())
            && ! isset((json_decode((string) $a->payload, true) ?: [])['urgent']));
        $replies = $today->filter(fn (object $a): bool => (json_decode((string) $a->payload, true)['reply_to'] ?? null) !== null)->count();
        $own = $today->count() - $replies;
        if ($isReply ? $today->count() >= $this->state['per_day'] * 2 : $own >= $this->state['per_day']) {
            throw new Refused("The day's limit of messages on the group is reached ({$this->state['per_day']}). Say nothing more today; you can still write notes and dates.".($this->urgent !== [] ? ' What is marked URGENT may still be told, in a message of its own.' : ''));
        }
        if ($isReply) {
            return;
        }
        foreach ($people as $userId) {
            $n = $today->filter(fn (object $a): bool => in_array($userId, json_decode((string) $a->user_ids, true) ?: [], true))->count();
            if ($n >= $this->state['per_person_daily']) {
                throw new Refused(($this->brief->names[$userId] ?? 'This person')." has already been written to {$n} times today, which is the limit. Leave them be, or put what is urgent in one message for everybody.");
            }
        }
        foreach ($leads as $leadId) {
            if (isset($this->news[$leadId])) {
                continue;
            }
            $alerted = DB::table('crm_chats')->where('lead_id', $leadId)->whereNotNull('waiting_since')
                ->where('alerted_at', '>', Inbox::ts($this->now->subMinutes(self::ALERT_GAP_MINUTES)))->exists();
            if ($alerted) {
                throw new Refused(array_search($leadId, $this->brief->leads, true).': the group was alerted about this wait automatically a short while ago. Leave it out of this message.');
            }
            $about = $lately->filter(fn (object $a): bool => in_array($leadId, json_decode((string) $a->lead_ids, true) ?: [], true));
            $handle = array_search($leadId, $this->brief->leads, true);
            if ($about->count() >= self::LEAD_A_DAY) {
                throw new Refused("{$handle} has been brought up ".$about->count().' times today already. Do not mention it again today.');
            }
            $last = $about->max('created_at');
            if ($last !== null && CarbonImmutable::parse((string) $last)->greaterThan($this->now->subMinutes(self::LEAD_GAP_MINUTES))) {
                throw new Refused("{$handle} was mentioned less than ".self::LEAD_GAP_MINUTES.' minutes ago. Leave it out of this message.');
            }
        }
    }

    /**
     * @param  list<string>  $leads
     * @param  list<string>  $people
     * @param  array<string, mixed>  $payload
     */
    private function post(string $kind, string $text, array $leads, array $people, array $payload, string $why, string $status): string
    {
        $urgent = array_values(array_intersect($leads, array_keys($this->urgent)));
        $payload += $urgent !== [] ? ['urgent' => 'FIRST'] : [];
        $row = [
            'id' => (string) Str::uuid7(), 'academy_id' => $this->academyId, 'scope' => $this->state['scope'], 'run_id' => $this->runId, 'kind' => $kind,
            'lead_ids' => json_encode($leads), 'user_ids' => json_encode($people), 'payload' => json_encode($payload),
            'text' => $text, 'reason' => mb_substr($why, 0, 500) ?: null, 'created_at' => Inbox::ts($this->now),
        ];
        if ($this->state['mode'] === 'DRY') {
            DB::table('crm_agent_actions')->insert($row + ['status' => 'DRY']);
            $this->toldUrgent($urgent);

            return 'ok (dry run: logged, not sent)';
        }
        $sent = $this->client->sendMessage((string) $this->state['token'], (string) $this->state['group_jid'], $text);
        if (! ($sent['ok'] ?? false)) {
            // Not thrown: the line must stay in the log, and a throw would take it back.
            DB::table('crm_agent_actions')->insert($row + ['status' => 'FAILED']);
            $this->unsent = $this->undelivered = true;

            return '';
        }
        DB::table('crm_agent_actions')->insert($row + ['status' => $status, 'wa_id' => $sent['message_id'] ?? null]);
        // Said once: the same news is not a reason to say it again.
        $this->news = array_diff_key($this->news, array_flip($leads));
        $this->toldUrgent($urgent);

        return 'sent';
    }

    /** @param list<string> $leads */
    private function toldUrgent(array $leads): void
    {
        UrgentMatters::told($this->academyId, $leads, $this->state['mode'] === 'DRY' ? null : $this->state['group_jid'], $this->now);
        $this->urgent = array_diff_key($this->urgent, array_flip($leads));
    }

    /** @param array<string, mixed> $in */
    private function handOver(array $in): string
    {
        $lead = isset($in['about']) && $in['about'] !== '' ? $this->lead($in['about']) : null;

        return Handovers::fromTool($this->academyId, $this->runId, $this->state, $in, $lead !== null ? 'lead:'.$lead : null, $lead, $this->now);
    }

    // ── the CRM, by itself ───────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function note(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $text = $this->text($in['text'] ?? null, 2000);
        $evidence = isset($in['evidence']) && $in['evidence'] !== '' ? $this->evidence($in['evidence'], $id) : null;

        return $this->change('NOTE', $id, [], $text, $in, $evidence, fn () => LeadTimeline::log($this->academyId, $id, LeadTimeline::NOTE, $text, ['event' => 'AGENT_NOTE'], Inbox::SYSTEM_USER_ID));
    }

    /** @param array<string, mixed> $in */
    private function plan(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $lead = $this->workable($id);
        $evidence = $this->evidence($in['evidence'] ?? null, $id);
        $this->handsOff($id, $evidence);
        $due = $this->due($in['due'] ?? null);
        if ($lead->follow_up_at === $due->toDateString() && substr((string) $lead->follow_up_time, 0, 5) === $due->format('H:i')) {
            throw new Refused('That is its follow-up date already.');
        }
        $note = trim((string) ($in['note'] ?? '')) ?: null;

        return $this->change('PLAN', $id, ['due' => $due->format('Y-m-d\TH:i')], $note, $in, $evidence, function () use ($id, $lead, $due, $note): void {
            $action = $lead->next_action === 'REPLY' ? 'CONTACT' : ($lead->next_action ?? 'CONTACT');
            $changes = LeadWork::schedule($action, $due);
            LeadWork::write($lead, $changes, Inbox::SYSTEM_USER_ID, ['event' => 'PLAN', 'result' => null, 'from' => LeadWork::stageOf($id), 'planned' => true], $note);
            Audit::log('crm_lead.follow_up', 'crm_lead', $id, $this->academyId, Inbox::SYSTEM_USER_ID, 'SYSTEM', after: $changes + ['via' => 'sales_agent']);
        });
    }

    /**
     * Where a lead stands after a contact. The narrow part of the page's own follow-up
     * ({@see WorkController::followUp}): a lead still being sold to, and only the four outcomes
     * that neither close it nor touch money.
     *
     * @param  array<string, mixed>  $in
     */
    private function result(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $result = in_array($in['result'] ?? null, self::RESULTS, true) ? (string) $in['result'] : throw new Refused('result must be one of: '.implode(', ', self::RESULTS).'.');
        $lead = $this->workable($id);
        $this->noPayment($lead);
        $evidence = $this->evidence($in['evidence'] ?? null, $id);
        $this->handsOff($id, $evidence);
        $due = isset($in['due']) && $in['due'] !== '' ? $this->due($in['due']) : null;
        $note = trim((string) ($in['note'] ?? '')) ?: null;

        $zone = Inbox::timezone($this->academyId);
        $now = Carbon::instance($this->now)->setTimezone($zone);
        $changes = ['lost_reason' => null];
        if ($result === 'INTERESTED' && $lead->status !== 'TRIAL') {
            $changes['status'] = 'INTERESTED';
        } elseif (($lead->status === 'NEW' && $result !== 'NO_REPLY') || ($lead->status === 'TRIAL' && in_array($result, ['CONTACTED', 'LATER'], true))) {
            $changes['status'] = 'CONTACTED';
        }
        $last = DB::table('crm_lead_activities')->where('lead_id', $id)->whereRaw("meta->>'event' = 'CONTACT' and not jsonb_exists(meta, 'undone')")
            ->orderByDesc('created_at')->orderByDesc('id')->value(DB::raw("meta->>'result'"));
        if ($due === null && $note === null && $last === $result && ($changes['status'] ?? $lead->status) === $lead->status && (bool) $lead->no_reply === ($result === 'NO_REPLY')) {
            throw new Refused('It stands there already: nothing to change.');
        }
        $changes['next_action'] = $result === 'NO_REPLY' && ! in_array($lead->next_action, [null, 'REPLY', 'PAYMENT', 'ENROLL'], true) ? $lead->next_action : 'CONTACT';
        $current = $lead->follow_up_at === null ? null : Carbon::parse($lead->follow_up_at.' '.($lead->follow_up_time ?? '23:59:59'), $zone);
        if ($due !== null) {
            $changes += LeadWork::schedule($changes['next_action'], $due);
        } elseif ($current === null || $current->lte($now) || $lead->next_action === 'REPLY') {
            $changes += LeadWork::schedule($changes['next_action'], $now->copy()->addMinutes(LeadWork::delays($this->academyId)['retry']));
        }

        return $this->change('RESULT', $id, ['result' => $result, 'due' => $due?->format('Y-m-d\TH:i')], $note, $in, $evidence, function () use ($id, $lead, $changes, $result, $due, $note): void {
            $before = LeadWork::stageOf($id);
            LeadWork::write($lead, $changes, Inbox::SYSTEM_USER_ID, ['event' => 'CONTACT', 'result' => $result, 'from' => $before, 'planned' => $due !== null], $note);
            Audit::log('crm_lead.follow_up', 'crm_lead', $id, $this->academyId, Inbox::SYSTEM_USER_ID, 'SYSTEM',
                after: $changes + ['stage' => LeadWork::stageOf($id), 'via' => 'sales_agent'], before: ['stage' => $before]);
        });
    }

    /**
     * What the customer said about themselves, into the fields nobody has filled. The section is the
     * one thing it may move: a rep's own choice of section stands.
     *
     * @param  array<string, mixed>  $in
     */
    private function details(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $lead = $this->workable($id);
        $evidence = $this->evidence($in['evidence'] ?? null, $id);
        $this->handsOff($id, $evidence, undoneOnly: true);
        $intake = json_decode((string) ($lead->intake ?? '{}'), true) ?: [];
        $str = fn (string $key, int $max): ?string => mb_substr(trim((string) ($in[$key] ?? '')), 0, $max) ?: null;

        $changes = $sent = $said = $kept = [];
        $fill = function (string $label, mixed $value, mixed $now, callable $set) use (&$said, &$kept): void {
            if ($value === null) {
                return;
            }
            if ($now !== null && $now !== '') {
                $kept[] = "{$label} ({$now})";

                return;
            }
            $set($value);
            $said[] = "{$label}: {$value}";
        };
        $age = isset($in['age']) && is_numeric($in['age']) ? (int) $in['age'] : null;
        if ($age !== null && ($age < 2 || $age > 99)) {
            throw new Refused('That age is not possible.');
        }
        $country = strtoupper((string) $str('country', 60));
        if ($country !== '' && preg_match('/^[A-Z]{2}$/', $country) !== 1) {
            throw new Refused('Give the country as its two-letter code, like FR.');
        }
        $fill('اسم الطالب', $str('child_name', 255), $lead->prospect_name, function (string $v) use (&$changes): void {
            $changes['prospect_name'] = $v;
        });
        $fill('السن', $age, $lead->prospect_age, function (int $v) use (&$changes): void {
            $changes['prospect_age'] = $v;
        });
        $fill('عايز', $str('wants', 255), $lead->interested_in ?? ($intake['program'] ?? null), function (string $v) use (&$changes): void {
            $changes['interested_in'] = $v;
        });
        $fill('البلد', $country !== '' ? $country : null, $intake['country'] ?? null, function (string $v) use (&$sent): void {
            $sent['country'] = $v;
        });
        $fill('المدينة', $str('city', 80), $intake['city'] ?? null, function (string $v) use (&$sent): void {
            $sent['city'] = $v;
        });
        if ($sent !== []) {
            $changes['intake'] = json_encode($sent + $intake);
        }

        $section = $str('section', 40);
        if ($section !== null && $section !== $lead->department) {
            $name = collect(LeadWork::departments($this->academyId))->firstWhere('code', $section)['name'] ?? throw new Refused('There is no such section. Use a code from SECTIONS.');
            $byHand = DB::table('audit_log')->where('entity_type', 'crm_lead')->where('entity_id', $id)->whereNotNull('actor_user_id')
                ->where('action', 'crm_lead.update')->whereRaw("jsonb_exists(after, 'department')")->exists();
            if ($byHand) {
                $kept[] = 'section (somebody chose it by hand)';
            } else {
                $changes['department'] = $section;
                // The new section takes it from here: nobody outside it keeps the lead.
                if ($lead->assignee_id !== null && ! isset(LeadWork::team($this->academyId, $section)[$lead->assignee_id])) {
                    $changes['assignee_id'] = null;
                }
                $said[] = "القسم: {$name}";
            }
        }
        $left = $kept !== [] ? ' Already there and left as it is: '.implode(', ', $kept).'.' : '';
        if ($changes === []) {
            throw new Refused('Nothing to fill in.'.$left);
        }
        $text = implode(' · ', $said);
        if (isset($changes['department']) && ! SalesSections::has($this->state, $changes['department'])) {
            $left .= ' Their own group follows this lead up from now on: say nothing of it on this one.';
        }

        return $this->change('DETAILS', $id, [], $text, $in, $evidence, function () use ($id, $lead, $changes, $text): void {
            DB::table('crm_leads')->where('id', $id)->update($changes + ['updated_at' => now(), 'work_version' => $lead->work_version + 1]);
            // The follow-up day is untouched: while it was the inbox's own to move, it still is.
            DB::table('crm_chats')->where('lead_id', $id)->where('lead_version', $lead->work_version)->update(['lead_version' => $lead->work_version + 1]);
            LeadTimeline::log($this->academyId, $id, LeadTimeline::NOTE, $text, ['event' => 'AGENT_DETAILS'], Inbox::SYSTEM_USER_ID);
            Audit::log('crm_lead.update', 'crm_lead', $id, $this->academyId, Inbox::SYSTEM_USER_ID, 'SYSTEM', after: $changes + ['via' => 'sales_agent']);
        }).$left;
    }

    /** @param array<string, mixed> $in */
    private function close(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $lead = $this->workable($id);
        $this->noPayment($lead);
        $evidence = $this->evidence($in['evidence'] ?? null, $id);
        if ($evidence['who'] === 'US') {
            throw new Refused('That is our own message. A lead is closed on the customer\'s own words.');
        }
        $this->handsOff($id, $evidence);
        if ($this->standingTrial($id) !== null) {
            throw new Refused('This lead has a trial booked. Ask the group what to do with it (propose LOST) instead of closing it.');
        }
        $reason = $this->text($in['reason'] ?? null, 500);

        return $this->change('CLOSE', $id, ['reason' => $reason], $reason, $in, $evidence,
            fn () => $this->refusing(fn () => ActAs::desk($this->academyId, fn () => self::perform('LOST', $id, ['reason' => $reason]))));
    }

    /**
     * A trial that was agreed, booked without asking anybody. All four have to be there: the hour the
     * customer agreed to, the clock it was said on and the customer's own, a teacher somebody named,
     * and that teacher free.
     *
     * @param  array<string, mixed>  $in
     */
    private function bookTrial(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $lead = $this->workable($id);
        $this->noPayment($lead);
        $evidence = $this->evidence($in['evidence'] ?? null, $id);
        if ($evidence['who'] === 'US') {
            throw new Refused('That is our own message: an hour we offered is not an hour they agreed to. Give the message in which the customer agreed, or a team member said they did.');
        }
        $named = $this->evidence($in['teacher_from'] ?? null, $id);
        $this->handsOff($id, $evidence);
        $trial = $this->trialParams($id, $in, []);

        return $this->change('TRIAL', $id, $trial + ['teacher_from' => $named], $this->trialLine($trial), $in, $evidence, function () use ($id, $trial): void {
            $this->refusing(fn () => ActAs::desk($this->academyId, fn () => self::perform('TRIAL', $id, $trial)));
            $this->news[$id] = true;
        }).$this->booked($trial);
    }

    // ── with a person's yes ──────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function actFor(array $in): string
    {
        $kind = in_array($in['kind'] ?? null, self::PROPOSALS, true) ? (string) $in['kind'] : throw new Refused('kind must be LOST, REASSIGN or TRIAL.');
        $this->mayAct();
        if ($kind === 'REASSIGN' && OwnerAutomation::enabled($this->academyId)) {
            throw new Refused('Assignment is disabled for this academy.');
        }
        // Who said so, and what exactly: read in the academy's context, done in the person's.
        [$user, $leadId, $params, $proposal, $by, $evidence] = $this->inContext(function () use ($in, $kind): array {
            $message = $this->message($in['message'] ?? null);
            if ($kind === 'REASSIGN' && $message->user_id === null) {
                throw new Refused('Who has which lead is decided by a person on file, and this number is not: ask them to do it from the page, or to add their own number to their account.');
            }
            $leadId = $this->lead($in['lead'] ?? null);
            $proposal = isset($in['proposal']) && $in['proposal'] !== '' ? ($this->brief->proposals[(string) $in['proposal']] ?? throw new Refused('No such proposal.')) : null;
            if ($proposal !== null && ! in_array($leadId, json_decode((string) $proposal->lead_ids, true) ?: [], true)) {
                throw new Refused('That proposal is about another lead.');
            }
            $saved = $proposal !== null ? (json_decode((string) $proposal->payload, true) ?: []) : [];
            $params = match ($kind) {
                'REASSIGN' => ['to' => isset($in['to']) && $in['to'] !== '' ? $this->person($in['to']) : ($saved['to'] ?? throw new Refused('Say who to give it to.'))],
                'LOST' => ['reason' => mb_substr(trim((string) ($in['reason'] ?? $saved['reason'] ?? '')), 0, 500) ?: null],
                'TRIAL' => $this->trialParams($leadId, $in, $saved),
            };

            return [
                $message->user_id !== null ? User::query()->find($message->user_id) : null, $leadId, $params, $proposal,
                $this->brief->speakers[(string) $in['message']] ?? 'رقم في الجروب', $this->evidence($in['message'], $leadId),
            ];
        });
        if ($kind === 'REASSIGN' && $user === null) {
            throw new Refused('That person is no longer on the team.');
        }
        $text = $kind === 'TRIAL' ? $this->trialLine($params) : ($params['reason'] ?? null);
        $userIds = $user !== null ? [(string) $user->getKey()] : [];
        if ($this->state['mode'] === 'DRY') {
            $this->inContext(fn () => $this->write('PROPOSE', 'DRY', [$leadId], $userIds, ['kind' => $kind, 'by' => $by, 'evidence' => $evidence] + $params, $text, 'وافق: '.$by));

            return $this->done();
        }

        $id = $proposal !== null ? (string) $proposal->id : (string) Str::uuid7();
        $meta = ['agent_action' => $id, 'approved_by' => $by, 'why' => $proposal?->reason, 'evidence' => $evidence];
        $do = fn (): array => self::carryOut($kind, $leadId, $params, $meta);
        // A lead is closed or handed over in the name of who said so, when they are on file. A trial
        // is the desk's booking, whoever on the group approved it.
        $undo = $this->refusing(fn (): array => $user !== null && $kind !== 'TRIAL'
            ? ActAs::staff($this->academyId, $user, $do)
            : $this->inContext(fn (): array => ActAs::desk($this->academyId, $do)));
        $this->news[$leadId] = true;
        $this->inContext(function () use ($id, $kind, $leadId, $params, $proposal, $userIds, $by, $undo, $evidence, $text): void {
            $payload = ['kind' => $kind, 'by' => $by, 'undo' => $undo, 'evidence' => $evidence] + $params;
            $decided = ['status' => 'APPROVED', 'decided_by' => $userIds[0] ?? null, 'decided_at' => Inbox::ts($this->now)];
            if ($proposal !== null) {
                DB::table('crm_agent_actions')->where('id', $id)->where('status', 'PENDING')
                    ->update($decided + ['payload' => json_encode($payload + (json_decode((string) $proposal->payload, true) ?: []))]);
            } else {
                $this->write('PROPOSE', 'APPROVED', [$leadId], $userIds, $payload + ['asked' => true], $text, null, $id);
                DB::table('crm_agent_actions')->where('id', $id)->update($decided);
            }
        });

        return "done, on the word of {$by}".($kind === 'TRIAL' ? $this->booked($params) : '');
    }

    /**
     * One approved change, made as whoever is signed in right now, signed on the lead's history.
     *
     * @param  array<string, mixed>  $params
     * @param  array<string, mixed>  $meta
     * @return array<string, mixed> what it changed, to take it back ({@see AgentChange::undo})
     */
    public static function carryOut(string $kind, string $leadId, array $params, array $meta): array
    {
        $undo = AgentChange::around($leadId, fn () => self::perform($kind, $leadId, $params));
        if ($undo['activity'] !== null) {
            AgentChange::sign($undo['activity'], ['by' => 'AGENT'] + $meta);
        }

        return $undo;
    }

    /**
     * The change itself, through the page's own controller, as whoever is signed in right now: a
     * person on the group ({@see ActAs}), the desk, or the owner pressing "approve" on the screen.
     *
     * @param  array<string, mixed>  $params
     */
    private static function perform(string $kind, string $leadId, array $params): void
    {
        $version = (int) DB::table('crm_leads')->where('id', $leadId)->whereNull('deleted_at')->value('work_version');
        $post = fn (array $body): Request => Request::create('/api/crm/leads/'.$leadId, 'POST', $body, [], [], ['HTTP_ACCEPT' => 'application/json']);
        match ($kind) {
            'LOST' => app(WorkController::class)->followUp($post(['version' => $version, 'result' => 'LOST', 'note' => $params['reason'] ?? null]), $leadId),
            'REASSIGN' => app(WorkController::class)->assign($post(['version' => $version, 'assignee_id' => $params['to']]), $leadId),
            'TRIAL' => app(LeadController::class)->bookTrial($post([
                'teacher_id' => $params['teacher'], 'scheduled_at_utc' => $params['at'], 'duration_minutes' => $params['minutes'],
                'student_timezone' => $params['customer_zone'] ?? null, 'replace' => true,
            ]), $leadId),
        };
    }

    /** @param array<string, mixed> $in */
    private function decline(array $in): string
    {
        $proposal = $this->brief->proposals[(string) ($in['proposal'] ?? '')] ?? throw new Refused('No such proposal.');
        $message = $this->message($in['message'] ?? null);
        if ($this->state['mode'] !== 'DRY') {
            DB::table('crm_agent_actions')->where('id', $proposal->id)->where('status', 'PENDING')->update([
                'status' => 'DECLINED', 'decided_by' => $message->user_id, 'decided_at' => Inbox::ts($this->now),
            ]);
        }

        return $this->done();
    }

    /** @param array<string, mixed> $in */
    private function urgentHandled(array $in): string
    {
        $leadId = $this->lead($in['lead'] ?? null);
        $said = $this->message($in['message'] ?? null);
        if (! UrgentMatters::handled($this->academyId, $leadId, $this->now, $said)) {
            throw new Refused('Nothing urgent is open on that lead.');
        }

        return 'ok: no more reminders of it';
    }

    /** @param array<string, mixed> $in */
    private function finish(array $in): string
    {
        $this->summary = mb_substr(trim((string) ($in['summary'] ?? '')), 0, 600) ?: '—';

        return 'ok';
    }

    // ── a trial's teacher and time ───────────────────────────────────────────

    /**
     * The teacher and the hour of a trial, checked: from what was passed now, else from the proposal
     * being answered.
     *
     * @param  array<string, mixed>  $in
     * @param  array<string, mixed>  $saved
     * @return array{teacher: string, teacher_name: string, at: string, minutes: int, customer_zone: ?string}
     */
    private function trialParams(string $leadId, array $in, array $saved): array
    {
        $given = fn (string $key): bool => isset($in[$key]) && $in[$key] !== '';
        $teacher = $given('teacher')
            ? ($this->teachers[(string) $in['teacher']] ?? throw new Refused('Pick the teacher with the teachers tool first, then pass its handle.'))
            : ($saved['teacher'] ?? throw new Refused('The teacher is missing. If nobody named one, ask the group.'));
        $name = DB::table('teachers')->where('id', $teacher)->whereNull('deleted_at')->value('full_name') ?? throw new Refused('That teacher is no longer here.');
        $at = match (true) {
            $given('when') => $this->instant($in['when'], $given('clock') ? $in['clock'] : Inbox::timezone($this->academyId)),
            isset($saved['at']) => CarbonImmutable::parse((string) $saved['at'])->utc(),
            default => throw new Refused('The day and hour are missing. If nobody agreed on them, ask the group.'),
        };
        if ($at->lessThanOrEqualTo($this->now) || $at->greaterThan($this->now->addDays(self::TRIAL_DAYS))) {
            throw new Refused('That time has passed, or is more than '.self::TRIAL_DAYS.' days away. Check the date.');
        }
        $zone = $given('customer_zone') ? $this->zone($in['customer_zone']) : ($saved['customer_zone'] ?? null);
        $minutes = $given('minutes') ? $this->minutes($in['minutes']) : (int) ($saved['minutes'] ?? 30);

        $standing = $this->standingTrial($leadId);
        if ($standing !== null && (string) $standing->teacher_id === $teacher && CarbonImmutable::parse((string) $standing->scheduled_at_utc)->equalTo($at)) {
            throw new Refused('This trial is booked already, with this teacher at this time. Nothing to do.');
        }
        $clash = $this->clash($teacher, $at, $minutes, $standing?->id);
        if ($clash !== null) {
            throw new Refused("{$name} is not free then: {$clash}. Nothing was booked. Tell the group in one line and ask for another teacher or another hour; if they want it anyway, they can book it from the lead's page.");
        }

        return ['teacher' => $teacher, 'teacher_name' => (string) $name, 'at' => $at->toIso8601String(), 'minutes' => $minutes, 'customer_zone' => $zone];
    }

    /** The trial this lead still has ahead of it, if any. */
    private function standingTrial(string $leadId): ?object
    {
        return DB::table('trials')->where('lead_id', $leadId)->whereNull('deleted_at')->where('status', 'SCHEDULED')
            ->where('scheduled_at_utc', '>', Inbox::ts($this->now))->orderBy('scheduled_at_utc')->first(['id', 'teacher_id', 'scheduled_at_utc']);
    }

    private function clash(string $teacherId, CarbonImmutable $at, int $minutes, ?string $exceptTrial = null): ?string
    {
        return ActAs::desk($this->academyId, fn (): ?string => (new TeacherTime)->clash($teacherId, $at, $minutes, Inbox::timezone($this->academyId), $exceptTrial));
    }

    /** A wall-clock time on a named clock, as the instant it is. */
    private function instant(mixed $when, mixed $clock): CarbonImmutable
    {
        $zone = $this->zone($clock);
        if (! is_string($when) || preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/', $when) !== 1) {
            throw new Refused('Give the day and hour as YYYY-MM-DDTHH:MM.');
        }
        try {
            $at = CarbonImmutable::parse($when, $zone);
        } catch (Throwable) {
            throw new Refused('That is not a date.');
        }
        // 2026-02-31, or the hour the clocks skip.
        if ($at->format('Y-m-d\TH:i') !== $when) {
            throw new Refused('There is no such date and hour on that clock.');
        }

        return $at->utc();
    }

    private function zone(mixed $raw): string
    {
        return is_string($raw) && in_array($raw, DateTimeZone::listIdentifiers(), true)
            ? $raw : throw new Refused('Give the clock as an IANA zone, like Africa/Cairo or Europe/Paris.');
    }

    private function minutes(mixed $raw): int
    {
        return is_numeric($raw) ? max(10, min(180, (int) $raw)) : 30;
    }

    /**
     * The booking in one Arabic line, both clocks worked out here and not by the model.
     *
     * @param  array{teacher_name: string, at: string, minutes: int, customer_zone: ?string}  $trial
     */
    private function trialLine(array $trial): string
    {
        $zone = Inbox::timezone($this->academyId);
        $say = fn (string $z): string => CarbonImmutable::parse($trial['at'])->setTimezone($z)->locale('ar')->isoFormat('dddd D MMMM، h:mm a');
        $same = $trial['customer_zone'] === null || $trial['customer_zone'] === $zone;

        return $say($zone).($same ? '' : ' بتوقيتنا ('.$say($trial['customer_zone']).' بتوقيت العميل)').' مع '.$trial['teacher_name'].'، '.$trial['minutes'].' دقيقة';
    }

    /** @param array{at: string, customer_zone: ?string} $trial */
    private function booked(array $trial): string
    {
        return '. The booking: '.$this->trialLine($trial).'. If you tell the group, use these hours exactly.';
    }

    // ── shared ───────────────────────────────────────────────────────────────

    private function inContext(callable $do): mixed
    {
        return ($this->in)($do);
    }

    private function lead(mixed $handle): string
    {
        return $this->brief->leads[(string) $handle] ?? throw new Refused("There is no lead {$handle} in this look. Use a handle from the list, or find_leads.");
    }

    private function person(mixed $handle): string
    {
        return $this->brief->people[(string) $handle] ?? throw new Refused("There is no person {$handle}. Use a handle from the team list.");
    }

    private function message(mixed $handle): object
    {
        return $this->brief->messages[(string) $handle] ?? throw new Refused("There is no team message {$handle} in this look.");
    }

    private function text(mixed $raw, int $max = self::TEXT_MAX): string
    {
        $text = trim((string) $raw);
        if ($text === '') {
            throw new Refused('The text is empty.');
        }
        if (mb_strlen($text) > $max) {
            throw new Refused("Too long: keep it under {$max} characters.");
        }

        return $text;
    }

    /**
     * The message a change rests on: a line of THIS lead's chat, or something the team typed.
     *
     * @return array{who: 'CUSTOMER'|'US'|'TEAM', by: ?string, text: string, at: string}
     */
    private function evidence(mixed $handle, string $leadId): array
    {
        $handle = (string) $handle;
        if (isset($this->lines[$handle])) {
            $line = $this->lines[$handle];
            if ($line['lead'] !== $leadId) {
                throw new Refused("{$handle} is from another customer's chat.");
            }

            return ['who' => $line['who'], 'by' => null, 'text' => mb_substr($line['text'], 0, 300), 'at' => CarbonImmutable::parse($line['at'])->toIso8601String()];
        }
        if (isset($this->brief->messages[$handle])) {
            $m = $this->brief->messages[$handle];

            return ['who' => 'TEAM', 'by' => $this->brief->speakers[$handle] ?? null, 'text' => mb_substr((string) $m->text, 0, 300), 'at' => CarbonImmutable::parse((string) $m->sent_at)->toIso8601String()];
        }

        throw new Refused('Say which message this rests on: read the lead with lead_details and give the handle of the line (C12), or of the team message (M1).');
    }

    /**
     * What a person set by hand after that message is theirs. So is a change of the assistant's own
     * that somebody took back.
     *
     * @param  array{at: string}  $evidence
     */
    private function handsOff(string $leadId, array $evidence, bool $undoneOnly = false): void
    {
        $since = Inbox::ts(CarbonImmutable::parse($evidence['at']));
        $undone = DB::table('crm_lead_activities')->where('lead_id', $leadId)->where('created_at', '>', $since)
            ->whereRaw("meta->>'event' = 'AGENT_UNDONE'")->exists();
        if ($undone) {
            throw new Refused('Somebody took back a change of yours on this lead after that message. Leave it, unless a newer message says otherwise.');
        }
        if ($undoneOnly) {
            return;
        }
        // The page writes a rep's own steps on the history; what the inbox noted under her name when
        // she answered from her phone is not something she set.
        $line = DB::table('crm_lead_activities as a')->leftJoin('users as u', 'u.id', '=', 'a.created_by')
            ->where('a.lead_id', $leadId)->where('a.created_at', '>', $since)
            ->whereNotNull('a.created_by')->where('a.created_by', '!=', Inbox::SYSTEM_USER_ID)
            ->whereNotIn('a.type', [LeadTimeline::NOTE, LeadTimeline::CREATED])
            ->whereRaw("coalesce(a.meta->>'event', '') not in ('INBOX_IN', 'INBOX_SETTLED', 'ASSIGNED') and coalesce(a.meta->>'via', '') not like 'whatsapp%'")
            ->orderByDesc('a.created_at')->first(['a.created_at', 'u.full_name']);
        $edit = $line ?? DB::table('audit_log as a')->leftJoin('users as u', 'u.id', '=', 'a.actor_user_id')
            ->where('a.entity_type', 'crm_lead')->where('a.entity_id', $leadId)->where('a.created_at', '>', $since)
            ->whereNotNull('a.actor_user_id')->whereIn('a.action', ['crm_lead.update', 'crm_lead.follow_up', 'crm_lead.trial_booked'])
            ->orderByDesc('a.created_at')->first(['a.created_at', 'u.full_name']);
        if ($edit !== null) {
            $at = CarbonImmutable::parse((string) $edit->created_at)->setTimezone(Inbox::timezone($this->academyId))->format('m-d H:i');
            throw new Refused(($edit->full_name ?? 'Somebody')." changed this lead by hand at {$at}, after that message. Leave it as they put it.");
        }
    }

    /** A local date and time in the future, as the page takes it. */
    private function due(mixed $raw): Carbon
    {
        $zone = Inbox::timezone($this->academyId);
        if (! is_string($raw) || preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/', $raw) !== 1) {
            throw new Refused('Give the date and time as YYYY-MM-DDTHH:MM, in the academy\'s local time.');
        }
        try {
            $due = Carbon::parse($raw, $zone);
        } catch (Throwable) {
            throw new Refused('That is not a date.');
        }
        if ($due->lte(Carbon::instance($this->now)) || $due->gt(Carbon::instance($this->now)->addDays(120))) {
            throw new Refused('The date must be in the future, and within four months.');
        }

        return $due;
    }

    /** Talk-only is talk only: no change to a lead, with or without somebody's yes. */
    private function mayAct(): void
    {
        if (! $this->state['acts']) {
            throw new Refused('You may only talk on the group now: you do not change leads. Ask the person to do it from the page.');
        }
    }

    private function noPayment(object $lead): void
    {
        if ($lead->payment_state !== null) {
            throw new Refused('This lead has a payment in progress: its stage is for the team to change, from the page. Tell them on the group instead.');
        }
    }

    /** A lead somebody is still working: locked for the change that follows. */
    private function workable(string $id): object
    {
        $this->mayAct();
        $lead = DB::table('crm_leads')->where('id', $id)->where('academy_id', $this->academyId)->whereNull('deleted_at')->lockForUpdate()->first();
        if ($lead === null) {
            throw new Refused('This lead no longer exists.');
        }
        $closed = $lead->status === 'LOST' || $lead->payment_state === 'CONFIRMED' || $lead->converted_student_id !== null || $lead->status === 'SUBSCRIBED';
        if ($closed) {
            throw new Refused('This lead is closed (lost, paid, or already a student): there is nothing to follow up.');
        }

        return $lead;
    }

    /**
     * What the page's own rules say no to, told to the model as a refusal.
     *
     * @template T
     *
     * @param  callable(): T  $do
     * @return T
     */
    private function refusing(callable $do): mixed
    {
        try {
            return $do();
        } catch (ValidationException $e) {
            throw new Refused('The page refused it: '.collect($e->errors())->flatten()->implode(', ').'. Tell the person on the group what was refused.');
        } catch (AuthorizationException) {
            throw new Refused('This person may not do that from the page either, so it was not done. Tell them.');
        } catch (HttpExceptionInterface $e) {
            throw new Refused('The page refused it ('.($e->getMessage() ?: $e->getStatusCode()).'). Tell the person on the group.');
        } catch (RuntimeException $e) {
            throw $e->getMessage() === 'NOT_STAFF' ? new Refused('That person is no longer active staff.') : $e;
        }
    }

    /**
     * One change to a lead, by itself: made, signed on the lead's history, and written in the log
     * with what it takes to undo it. A dry run only writes the log line.
     *
     * @param  array<string, mixed>  $payload
     * @param  array<string, mixed>  $in  the tool's input: its "why"
     * @param  ?array<string, mixed>  $evidence
     */
    private function change(string $kind, string $leadId, array $payload, ?string $text, array $in, ?array $evidence, callable $do): string
    {
        $this->mayAct();
        $why = mb_substr(trim((string) ($in['why'] ?? '')), 0, 500) ?: null;
        $payload += ['evidence' => $evidence];
        $id = (string) Str::uuid7();
        $dry = $this->state['mode'] === 'DRY';
        if (! $dry) {
            $undo = AgentChange::around($leadId, $do);
            if ($undo['activity'] !== null) {
                AgentChange::sign($undo['activity'], ['by' => 'AGENT', 'agent_action' => $id, 'why' => $why, 'evidence' => $evidence]);
            }
            $payload['undo'] = $undo;
        }
        $this->write($kind, $dry ? 'DRY' : 'DONE', [$leadId], [], $payload, $text, $why, $id);

        return $this->done();
    }

    /**
     * @param  list<string>  $leads
     * @param  list<string>  $people
     * @param  array<string, mixed>  $payload
     */
    private function write(string $kind, string $status, array $leads, array $people, array $payload, ?string $text, ?string $why, ?string $id = null): void
    {
        DB::table('crm_agent_actions')->insert([
            'id' => $id ?? (string) Str::uuid7(), 'academy_id' => $this->academyId, 'scope' => $this->state['scope'], 'run_id' => $this->runId, 'kind' => $kind,
            'status' => $status, 'lead_ids' => json_encode($leads), 'user_ids' => json_encode($people), 'payload' => json_encode($payload),
            'text' => $text, 'reason' => $why, 'created_at' => Inbox::ts($this->now),
        ]);
    }

    private function done(): string
    {
        return $this->state['mode'] === 'DRY' ? 'ok (dry run: logged, nothing changed)' : 'done';
    }
}
