<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Http\Controllers\Crm\LeadController;
use App\Http\Controllers\Crm\WorkController;
use App\Models\User;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\WasenderClient;
use App\Support\Audit;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/**
 * What the sales desk's assistant ({@see DeskAgent}) can do in one look, and the limits it cannot talk its way around.
 *
 *   by itself          say (a message on the team's group), note, plan (a follow-up date), result
 *                      (where a lead stands, when the chat or a team member's own words show it);
 *   with a person's yes propose → act_for: closing a lead as lost, moving it to another rep,
 *                      booking a trial. The yes is a message a member of staff typed on the group;
 *                      the change is then made AS that person, through the page's own controllers,
 *                      so their permissions and the page's rules decide, not the model;
 *   never              deleting a lead, confirming a payment, enrolling, writing to a customer:
 *                      there is no tool for any of them.
 *
 * In a dry run every tool answers "ok" and only writes its line in the log.
 */
final class SalesAgentTools
{
    public const RESULTS = ['CONTACTED', 'NO_REPLY', 'LATER', 'INTERESTED'];

    public const PROPOSALS = ['LOST', 'REASSIGN', 'TRIAL'];

    /** The same lead is not brought up again sooner than this, nor more often than this a day. */
    private const LEAD_GAP_MINUTES = 45;

    private const LEAD_A_DAY = 3;

    private const TEXT_MAX = 900;

    public ?string $summary = null;

    /** Set when a message could not be sent: its line stays in the log, and the model is told. */
    private bool $unsent = false;

    /** @var array<string, string> handle → teacher id */
    private array $teachers = [];

    /**
     * @param  array{mode: string, acts: bool, per_day: int, per_person_daily: int, token: ?string, group_jid: ?string}  $state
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
    ) {}

    /** @return list<array<string, mixed>> */
    public function definitions(): array
    {
        $lead = ['type' => 'string', 'description' => 'A lead handle from the list, like L3.'];
        $tool = fn (string $name, string $description, array $properties, array $required): array => [
            'name' => $name, 'description' => $description,
            'inputSchema' => ['type' => 'object', 'properties' => $properties === [] ? (object) [] : $properties, 'required' => $required],
        ];

        return [
            $tool('lead_details', 'One lead in full: its last WhatsApp messages with the customer, its history and its trial. Use it before you say something specific about a lead.', ['lead' => $lead], ['lead']),
            $tool('find_leads', 'Find leads by a part of the name or of the phone number, when a team member names one that is not in your list.', [
                'query' => ['type' => 'string'],
            ], ['query']),
            $tool('say', 'Post ONE message on the sales team\'s WhatsApp group. Name the person you mean. One message can cover several leads of the same person.', [
                'text' => ['type' => 'string', 'description' => 'The message, in the team\'s own language, short and plain. No emoji.'],
                'leads' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Every lead handle the message is about. Empty for a summary or a general answer.'],
                'people' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'The handles (U1…) of the people it is addressed to. Empty when it is for everybody.'],
                'reply_to' => ['type' => 'string', 'description' => 'The handle (M1…) of the team message this answers, when it is an answer.'],
                'why' => ['type' => 'string', 'description' => 'One line for the owner\'s log: which instruction or fact made you say it.'],
            ], ['text', 'leads', 'people', 'why']),
            $tool('note', 'Write a note on a lead\'s timeline: something a team member told you, or what the customer\'s chat shows.', [
                'lead' => $lead, 'text' => ['type' => 'string'], 'why' => ['type' => 'string'],
            ], ['lead', 'text', 'why']),
            $tool('plan', 'Set or move a lead\'s next follow-up date.', [
                'lead' => $lead,
                'due' => ['type' => 'string', 'description' => 'Local date and time, YYYY-MM-DDTHH:MM, in the future.'],
                'note' => ['type' => 'string'], 'why' => ['type' => 'string'],
            ], ['lead', 'due', 'why']),
            $tool('result', 'Record where a lead stands after a contact, ONLY when the customer\'s chat or a team member\'s own message shows it: CONTACTED (spoke with them), NO_REPLY (called/wrote, no answer), LATER (asked to be contacted later), INTERESTED.', [
                'lead' => $lead, 'result' => ['type' => 'string', 'enum' => self::RESULTS],
                'due' => ['type' => 'string', 'description' => 'Optional next follow-up, YYYY-MM-DDTHH:MM local.'],
                'note' => ['type' => 'string'], 'why' => ['type' => 'string'],
            ], ['lead', 'result', 'why']),
            $tool('propose', 'Ask the team on the group for a yes to something you may not do alone: LOST (close the lead), REASSIGN (move it to another person), TRIAL (book a trial lesson). Nothing changes until a member of staff answers.', [
                'kind' => ['type' => 'string', 'enum' => self::PROPOSALS], 'lead' => $lead,
                'text' => ['type' => 'string', 'description' => 'The question as it is posted on the group.'],
                'to' => ['type' => 'string', 'description' => 'REASSIGN: the handle (U2…) of the person to give it to.'],
                'reason' => ['type' => 'string', 'description' => 'LOST: the reason, as it will be saved on the lead.'],
                'why' => ['type' => 'string'],
            ], ['kind', 'lead', 'text', 'why']),
            $tool('act_for', 'Do a LOST / REASSIGN / TRIAL change because a member of staff said so on the group: either their yes to one of your proposals, or their own request. It is done under their name and with their permissions.', [
                'message' => ['type' => 'string', 'description' => 'The handle (M1…) of the team message that says to do it.'],
                'kind' => ['type' => 'string', 'enum' => self::PROPOSALS], 'lead' => $lead,
                'proposal' => ['type' => 'string', 'description' => 'The handle (P1…) of your proposal this answers, if any.'],
                'to' => ['type' => 'string', 'description' => 'REASSIGN: the person handle.'],
                'reason' => ['type' => 'string', 'description' => 'LOST: the reason.'],
                'teacher' => ['type' => 'string', 'description' => 'TRIAL: a teacher handle (T1…) from the teachers tool.'],
                'when' => ['type' => 'string', 'description' => 'TRIAL: local start, YYYY-MM-DDTHH:MM.'],
                'minutes' => ['type' => 'integer', 'description' => 'TRIAL: its length; 30 when nobody said.'],
            ], ['message', 'kind', 'lead']),
            $tool('decline', 'A member of staff said no to one of your proposals.', [
                'proposal' => ['type' => 'string'], 'message' => ['type' => 'string'],
            ], ['proposal', 'message']),
            $tool('teachers', 'The academy\'s teachers, for booking a trial.', [], []),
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
                'lead_details' => $this->inContext(fn (): string => $this->leadDetails($input)),
                'find_leads' => $this->inContext(fn (): string => $this->findLeads($input)),
                'say' => $this->inContext(fn (): string => $this->say($input)),
                'note' => $this->inContext(fn (): string => $this->note($input)),
                'plan' => $this->inContext(fn (): string => $this->plan($input)),
                'result' => $this->inContext(fn (): string => $this->result($input)),
                'propose' => $this->inContext(fn (): string => $this->propose($input)),
                'act_for' => $this->actFor($input), // opens its own transaction, as the person
                'decline' => $this->inContext(fn (): string => $this->decline($input)),
                'teachers' => $this->inContext(fn (): string => $this->listTeachers()),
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
        $zone = Inbox::timezone($this->academyId);
        $at = fn (mixed $ts): string => CarbonImmutable::parse((string) $ts)->setTimezone($zone)->format('m-d H:i');
        $l = DB::table('crm_leads as l')->where('l.id', $id)->selectRaw('l.*, '.LeadWork::stage().' as stage')->first();
        $messages = DB::table('crm_chat_messages as m')->join('crm_chats as c', 'c.id', '=', 'm.chat_id')->where('c.lead_id', $id)
            ->orderByDesc('m.sent_at')->orderByDesc('m.id')->limit(15)->get(['m.from_me', 'm.kind', 'm.body', 'm.sent_at'])->reverse();
        $history = DB::table('crm_lead_activities as a')->leftJoin('users as u', 'u.id', '=', 'a.created_by')->where('a.lead_id', $id)
            ->orderByDesc('a.created_at')->limit(10)->get(['a.type', 'a.body', 'a.meta', 'a.created_at', 'u.full_name'])->reverse();
        $out = [
            ($in['lead']).': '.$l->full_name.($l->prospect_name ? " (for {$l->prospect_name}".($l->prospect_age ? ", {$l->prospect_age}y" : '').')' : '')." · {$l->whatsapp_phone} · stage {$l->stage}",
            'wants: '.($l->interested_in ?: '—').' · source: '.($l->source ?: '—').($l->lost_reason ? ' · lost because: '.$l->lost_reason : ''),
            'LAST MESSAGES WITH THE CUSTOMER:',
        ];
        foreach ($messages as $m) {
            $out[] = '  '.$at($m->sent_at).' '.($m->from_me ? 'US' : 'CUSTOMER').': '.($m->kind === 'text' ? mb_substr((string) $m->body, 0, 400) : "[{$m->kind}]".($m->body ? ' '.mb_substr((string) $m->body, 0, 200) : ''));
        }
        if ($messages->isEmpty()) {
            $out[] = '  none (this lead\'s number is not on a read line, or nothing was written yet)';
        }
        $out[] = 'HISTORY:';
        foreach ($history as $h) {
            $meta = json_decode((string) $h->meta, true) ?: [];
            $what = trim(($meta['event'] ?? $h->type).(isset($meta['result']) ? ' '.$meta['result'] : ''));
            $out[] = '  '.$at($h->created_at).' '.($h->full_name ?? 'system').": {$what}".($h->body ? ' — '.mb_substr((string) $h->body, 0, 240) : '');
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
            ->orderByDesc('l.updated_at')->limit(8)
            ->selectRaw('l.id, l.full_name, l.whatsapp_phone, u.full_name as owner, '.LeadWork::stage().' as stage')->get();
        if ($rows->isEmpty()) {
            return 'No lead matches.';
        }

        return $rows->map(function (object $l): string {
            $handle = array_search((string) $l->id, $this->brief->leads, true);
            if ($handle === false) {
                $handle = 'L'.(count($this->brief->leads) + 1);
                $this->brief->leads[$handle] = (string) $l->id;
            }

            return "[{$handle}] {$l->full_name} · {$l->whatsapp_phone} · stage {$l->stage} · owner ".($l->owner ?? 'NOBODY');
        })->implode("\n");
    }

    private function listTeachers(): string
    {
        $rows = DB::table('teachers')->where('academy_id', $this->academyId)->whereNull('deleted_at')->orderBy('full_name')->limit(60)->get(['id', 'full_name']);
        $this->teachers = [];
        foreach ($rows->values() as $i => $t) {
            $this->teachers['T'.($i + 1)] = (string) $t->id;
        }

        return $rows->isEmpty() ? 'No teachers.' : $rows->values()->map(fn (object $t, int $i): string => '[T'.($i + 1)."] {$t->full_name}")->implode("\n");
    }

    // ── talking ──────────────────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function say(array $in): string
    {
        $text = $this->text($in['text'] ?? null);
        $leads = array_values(array_unique(array_map(fn (mixed $h): string => $this->lead($h), (array) ($in['leads'] ?? []))));
        $people = array_values(array_unique(array_map(fn (mixed $h): string => $this->person($h), (array) ($in['people'] ?? []))));
        $reply = isset($in['reply_to']) && $in['reply_to'] !== '' ? $this->message($in['reply_to']) : null;
        $this->mayPost($leads, $people, $reply !== null);

        return $this->post('SAY', $text, $leads, $people, ['reply_to' => $reply?->wa_id], (string) ($in['why'] ?? ''), 'DONE');
    }

    /** @param array<string, mixed> $in */
    private function propose(array $in): string
    {
        $kind = in_array($in['kind'] ?? null, self::PROPOSALS, true) ? (string) $in['kind'] : throw new Refused('kind must be LOST, REASSIGN or TRIAL.');
        $this->mayAct();
        $lead = $this->lead($in['lead'] ?? null);
        $text = $this->text($in['text'] ?? null);
        $payload = ['kind' => $kind];
        $people = [];
        if ($kind === 'REASSIGN') {
            $payload['to'] = $this->person($in['to'] ?? null);
            $people = [$payload['to']];
        }
        if ($kind === 'LOST') {
            $payload['reason'] = mb_substr(trim((string) ($in['reason'] ?? '')), 0, 500) ?: null;
        }
        if (DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES)->where('kind', 'PROPOSE')->where('status', 'PENDING')
            ->whereRaw('lead_ids @> ?::jsonb', [json_encode([$lead])])->whereRaw("payload->>'kind' = ?", [$kind])->exists()) {
            throw new Refused('You already asked this about this lead and nobody has answered yet. Wait for the answer.');
        }
        $this->mayPost([$lead], $people, false);

        return $this->post('PROPOSE', $text, [$lead], $people, $payload, (string) ($in['why'] ?? ''), 'PENDING');
    }

    /**
     * The limits on what reaches the group: the day's total, each person's share, and the same
     * lead brought up again and again. An answer to somebody's own message is held only by the
     * day's hard ceiling.
     *
     * @param  list<string>  $leads
     * @param  list<string>  $people
     */
    private function mayPost(array $leads, array $people, bool $isReply): void
    {
        $zone = Inbox::timezone($this->academyId);
        $dayStart = Inbox::ts($this->now->setTimezone($zone)->startOfDay());
        $counts = $this->state['mode'] === 'DRY' ? ['DRY'] : ['DONE', 'PENDING', 'APPROVED', 'DECLINED', 'EXPIRED'];
        $today = DeskAgent::rows('crm_agent_actions', $this->academyId, Desks::SALES)->whereIn('kind', ['SAY', 'PROPOSE'])
            ->whereIn('status', $counts)->where('created_at', '>=', $dayStart)->get(['lead_ids', 'user_ids', 'payload', 'created_at']);
        $replies = $today->filter(fn (object $a): bool => (json_decode((string) $a->payload, true)['reply_to'] ?? null) !== null)->count();
        $own = $today->count() - $replies;
        if ($isReply ? $today->count() >= $this->state['per_day'] * 2 : $own >= $this->state['per_day']) {
            throw new Refused("The day's limit of messages on the group is reached ({$this->state['per_day']}). Say nothing more today; you can still write notes and dates.");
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
            $about = $today->filter(fn (object $a): bool => in_array($leadId, json_decode((string) $a->lead_ids, true) ?: [], true));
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
        $row = [
            'id' => (string) Str::uuid7(), 'academy_id' => $this->academyId, 'run_id' => $this->runId, 'kind' => $kind,
            'lead_ids' => json_encode($leads), 'user_ids' => json_encode($people), 'payload' => json_encode($payload),
            'text' => $text, 'reason' => mb_substr($why, 0, 500) ?: null, 'created_at' => Inbox::ts($this->now),
        ];
        if ($this->state['mode'] === 'DRY') {
            DB::table('crm_agent_actions')->insert($row + ['status' => 'DRY']);

            return 'ok (dry run: logged, not sent)';
        }
        $sent = $this->client->sendMessage((string) $this->state['token'], (string) $this->state['group_jid'], $text);
        if (! ($sent['ok'] ?? false)) {
            // Not thrown: the line must stay in the log, and a throw would take it back.
            DB::table('crm_agent_actions')->insert($row + ['status' => 'FAILED']);
            $this->unsent = true;

            return '';
        }
        DB::table('crm_agent_actions')->insert($row + ['status' => $status, 'wa_id' => $sent['message_id'] ?? null]);

        return 'sent';
    }

    // ── the CRM, by itself ───────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function note(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $text = $this->text($in['text'] ?? null, 2000);
        if ($this->log('NOTE', [$id], ['text' => $text], $text, (string) ($in['why'] ?? ''))) {
            LeadTimeline::log($this->academyId, $id, LeadTimeline::NOTE, $text, ['event' => 'AGENT_NOTE'], Inbox::SYSTEM_USER_ID);
        }

        return $this->done();
    }

    /** @param array<string, mixed> $in */
    private function plan(array $in): string
    {
        $id = $this->lead($in['lead'] ?? null);
        $lead = $this->workable($id);
        $due = $this->due($in['due'] ?? null);
        $note = trim((string) ($in['note'] ?? '')) ?: null;
        if ($this->log('PLAN', [$id], ['due' => $due->format('Y-m-d\TH:i')], $note, (string) ($in['why'] ?? ''))) {
            $action = $lead->next_action === 'REPLY' ? 'CONTACT' : ($lead->next_action ?? 'CONTACT');
            $changes = LeadWork::schedule($action, $due);
            LeadWork::write($lead, $changes, Inbox::SYSTEM_USER_ID, ['event' => 'PLAN', 'result' => null, 'from' => LeadWork::stageOf($id), 'planned' => true, 'by' => 'AGENT'], $note);
            Audit::log('crm_lead.follow_up', 'crm_lead', $id, $this->academyId, Inbox::SYSTEM_USER_ID, 'SYSTEM', after: $changes + ['via' => 'sales_agent']);
        }

        return $this->done();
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
        if ($lead->payment_state !== null) {
            throw new Refused('This lead has a payment in progress: its stage is for the team to change, from the page. Tell them on the group instead.');
        }
        $due = isset($in['due']) && $in['due'] !== '' ? $this->due($in['due']) : null;
        $note = trim((string) ($in['note'] ?? '')) ?: null;
        if (! $this->log('RESULT', [$id], ['result' => $result, 'due' => $due?->format('Y-m-d\TH:i')], $note, (string) ($in['why'] ?? ''))) {
            return $this->done();
        }

        $zone = Inbox::timezone($this->academyId);
        $now = Carbon::instance($this->now)->setTimezone($zone);
        $changes = ['lost_reason' => null];
        if ($result === 'INTERESTED' && $lead->status !== 'TRIAL') {
            $changes['status'] = 'INTERESTED';
        } elseif (($lead->status === 'NEW' && $result !== 'NO_REPLY') || ($lead->status === 'TRIAL' && in_array($result, ['CONTACTED', 'LATER'], true))) {
            $changes['status'] = 'CONTACTED';
        }
        $changes['next_action'] = $result === 'NO_REPLY' && ! in_array($lead->next_action, [null, 'REPLY', 'PAYMENT', 'ENROLL'], true) ? $lead->next_action : 'CONTACT';
        $current = $lead->follow_up_at === null ? null : Carbon::parse($lead->follow_up_at.' '.($lead->follow_up_time ?? '23:59:59'), $zone);
        if ($due !== null) {
            $changes += LeadWork::schedule($changes['next_action'], $due);
        } elseif ($current === null || $current->lte($now) || $lead->next_action === 'REPLY') {
            $changes += LeadWork::schedule($changes['next_action'], $now->copy()->addMinutes(LeadWork::delays($this->academyId)['retry']));
        }
        $before = LeadWork::stageOf($id);
        LeadWork::write($lead, $changes, Inbox::SYSTEM_USER_ID, ['event' => 'CONTACT', 'result' => $result, 'from' => $before, 'planned' => $due !== null, 'by' => 'AGENT'], $note);
        Audit::log('crm_lead.follow_up', 'crm_lead', $id, $this->academyId, Inbox::SYSTEM_USER_ID, 'SYSTEM',
            after: $changes + ['stage' => LeadWork::stageOf($id), 'via' => 'sales_agent'], before: ['stage' => $before]);

        return $this->done();
    }

    // ── with a person's yes ──────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function actFor(array $in): string
    {
        $kind = in_array($in['kind'] ?? null, self::PROPOSALS, true) ? (string) $in['kind'] : throw new Refused('kind must be LOST, REASSIGN or TRIAL.');
        $this->mayAct();
        // Who said so, and what exactly: read in the academy's context, done in the person's.
        [$user, $leadId, $params, $proposal] = $this->inContext(function () use ($in, $kind): array {
            $message = $this->message($in['message'] ?? null);
            if ($message->user_id === null) {
                throw new Refused('This message is from a number that is not on file as a member of staff, so it cannot approve anything. Ask them to do it from the page, or to add their number to their account.');
            }
            $leadId = $this->lead($in['lead'] ?? null);
            $proposal = isset($in['proposal']) && $in['proposal'] !== '' ? ($this->brief->proposals[(string) $in['proposal']] ?? throw new Refused('No such proposal.')) : null;
            $saved = $proposal !== null ? (json_decode((string) $proposal->payload, true) ?: []) : [];
            $params = match ($kind) {
                'REASSIGN' => ['to' => isset($in['to']) && $in['to'] !== '' ? $this->person($in['to']) : ($saved['to'] ?? throw new Refused('Say who to give it to.'))],
                'LOST' => ['reason' => mb_substr(trim((string) ($in['reason'] ?? $saved['reason'] ?? '')), 0, 500) ?: null],
                'TRIAL' => [
                    'teacher' => $this->teachers[(string) ($in['teacher'] ?? '')] ?? throw new Refused('Pick the teacher with the teachers tool first, then pass its handle.'),
                    'when' => $this->due($in['when'] ?? null)->format('Y-m-d\TH:i'),
                    'minutes' => max(10, min(180, (int) ($in['minutes'] ?? 30))),
                ],
            };

            return [User::query()->find($message->user_id), $leadId, $params, $proposal];
        });
        if ($user === null) {
            throw new Refused('That person is no longer on the team.');
        }
        if ($this->state['mode'] === 'DRY') {
            $this->inContext(fn () => $this->log('PROPOSE', [$leadId], ['kind' => $kind] + $params + ['by' => (string) $user->getKey()], null, 'act_for'));

            return $this->done();
        }

        try {
            ActAs::staff($this->academyId, $user, fn () => self::perform($kind, $leadId, $params));
        } catch (ValidationException $e) {
            throw new Refused('The page refused it: '.collect($e->errors())->flatten()->implode(', ').'. Tell the person on the group what was refused.');
        } catch (AuthorizationException) {
            throw new Refused('This person may not do that from the page either, so it was not done. Tell them.');
        } catch (HttpExceptionInterface $e) {
            throw new Refused('The page refused it ('.($e->getMessage() ?: $e->getStatusCode()).'). Tell the person on the group.');
        } catch (\RuntimeException $e) {
            throw new Refused($e->getMessage() === 'NOT_STAFF' ? 'That person is no longer active staff.' : 'It could not be done.');
        }
        $this->inContext(function () use ($kind, $leadId, $params, $proposal, $user): void {
            $by = (string) $user->getKey();
            if ($proposal !== null) {
                DB::table('crm_agent_actions')->where('id', $proposal->id)->where('status', 'PENDING')->update([
                    'status' => 'APPROVED', 'decided_by' => $by, 'decided_at' => Inbox::ts($this->now),
                ]);
            } else {
                DB::table('crm_agent_actions')->insert([
                    'id' => (string) Str::uuid7(), 'academy_id' => $this->academyId, 'run_id' => $this->runId, 'kind' => 'PROPOSE', 'status' => 'APPROVED',
                    'lead_ids' => json_encode([$leadId]), 'user_ids' => json_encode([$by]), 'payload' => json_encode(['kind' => $kind] + $params + ['asked' => true]),
                    'decided_by' => $by, 'decided_at' => Inbox::ts($this->now), 'created_at' => Inbox::ts($this->now),
                ]);
            }
        });

        return 'done, under '.$user->full_name.'\'s name';
    }

    /**
     * One approved change, made through the page's own controller as whoever is signed in right
     * now: the person on the group ({@see ActAs}), or the owner pressing "approve" on the screen.
     *
     * @param  array<string, mixed>  $params
     */
    public static function perform(string $kind, string $leadId, array $params): void
    {
        $version = (int) DB::table('crm_leads')->where('id', $leadId)->whereNull('deleted_at')->value('work_version');
        $post = fn (array $body): Request => Request::create('/api/crm/leads/'.$leadId, 'POST', $body, [], [], ['HTTP_ACCEPT' => 'application/json']);
        match ($kind) {
            'LOST' => app(WorkController::class)->followUp($post(['version' => $version, 'result' => 'LOST', 'note' => $params['reason'] ?? null]), $leadId),
            'REASSIGN' => app(WorkController::class)->assign($post(['version' => $version, 'assignee_id' => $params['to']]), $leadId),
            'TRIAL' => app(LeadController::class)->bookTrial($post([
                'teacher_id' => $params['teacher'], 'local_datetime' => $params['when'], 'duration_minutes' => $params['minutes'], 'replace' => true,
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
    private function finish(array $in): string
    {
        $this->summary = mb_substr(trim((string) ($in['summary'] ?? '')), 0, 600) ?: '—';

        return 'ok';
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
            throw new Refused('The owner lets you talk on the group only: you do not change leads. Ask the person to do it from the page.');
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
     * Write the action in the log. False in a dry run: the caller then changes nothing.
     *
     * @param  list<string>  $leads
     * @param  array<string, mixed>  $payload
     */
    private function log(string $kind, array $leads, array $payload, ?string $text, string $why): bool
    {
        $this->mayAct();
        $dry = $this->state['mode'] === 'DRY';
        DB::table('crm_agent_actions')->insert([
            'id' => (string) Str::uuid7(), 'academy_id' => $this->academyId, 'run_id' => $this->runId, 'kind' => $kind,
            'status' => $dry ? 'DRY' : 'DONE', 'lead_ids' => json_encode($leads), 'user_ids' => '[]', 'payload' => json_encode($payload),
            'text' => $text, 'reason' => mb_substr($why, 0, 500) ?: null, 'created_at' => Inbox::ts($this->now),
        ]);

        return ! $dry;
    }

    private function done(): string
    {
        return $this->state['mode'] === 'DRY' ? 'ok (dry run: logged, nothing changed)' : 'done';
    }
}
