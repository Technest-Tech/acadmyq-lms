<?php

declare(strict_types=1);

namespace App\Http\Controllers\Crm;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\Crm\LeadCommissions;
use App\Services\Crm\LeadReminders;
use App\Services\Whatsapp\DeskAgent;
use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\Audit;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class WorkController extends Controller
{
    use InteractsWithScheduling;

    public function settings(): JsonResponse
    {
        Gate::authorize('crm.read');
        $academy = $this->currentAcademyId();

        $mine = $this->sections();
        $departments = LeadWork::departments($academy);
        $team = LeadWork::team($academy);
        if ($mine !== null) {
            // A section's people hand leads to each other and to the managers, to nobody else.
            $allowed = [];
            foreach ($mine as $code) {
                $allowed += LeadWork::team($academy, $code);
            }
            $team = array_intersect_key($team, $allowed + [(string) $this->ctx()->userId => true]);
        }
        $manager = $mine === null && in_array($this->ctx()->role, LeadWork::MANAGERS, true);

        return response()->json([
            'team' => (object) $team,
            'delays' => LeadWork::delays($academy),
            // A rep gets the sections by name only (to pass a lead on); the manager gets the whole set-up.
            'departments' => array_map(fn (array $d): array => $manager ? $d : ['code' => $d['code'], 'name' => $d['name']], $departments),
            'my_departments' => $mine,
            'reminders' => $manager ? LeadReminders::settings($academy) : null,
            // The commission for a lead in no section; each section carries its own.
            'commission_minor' => $manager ? (int) (DB::table('crm_settings')->where('academy_id', $academy)->value('commission_minor') ?? 0) : null,
        ]);
    }

    /** PUT /api/crm/workspace/team — the sections, who is in each, and the WhatsApp reminders. */
    public function organise(Request $request): JsonResponse
    {
        Gate::authorize('crm.manage');
        abort_unless(in_array($this->ctx()->role, LeadWork::MANAGERS, true), 403);
        $academy = $this->currentAcademyId();
        $data = $request->validate([
            'departments' => ['present', 'array', 'max:12'],
            'departments.*.code' => ['required', 'string', 'regex:/^[a-z0-9_-]{1,40}$/', 'distinct'],
            'departments.*.name' => ['required', 'string', 'max:80'],
            'departments.*.members' => ['present', 'array', 'max:200'],
            'departments.*.members.*' => ['uuid'],
            'departments.*.group_jid' => ['nullable', 'string', 'regex:/^[0-9-]+@g\.us$/'],
            'departments.*.group_name' => ['nullable', 'string', 'max:120'],
            'departments.*.commission_minor' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:99999999'],
            'commission_minor' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:99999999'],
            'reminders' => ['present', 'array'],
            'reminders.enabled' => ['required', 'boolean'],
            'reminders.times' => ['present', 'array', 'max:6'],
            'reminders.times.*' => ['date_format:H:i', 'distinct'],
            'reminders.group_jid' => ['nullable', 'string', 'regex:/^[0-9-]+@g\.us$/'],
            'reminders.group_name' => ['nullable', 'string', 'max:120'],
        ]);
        $team = LeadWork::team($academy);
        $departments = [];
        foreach ($data['departments'] as $d) {
            $departments[] = [
                'code' => $d['code'],
                'name' => trim($d['name']),
                'members' => array_values(array_unique(array_filter($d['members'], fn (string $id): bool => isset($team[$id])))),
                'group_jid' => $d['group_jid'] ?? null,
                'group_name' => ($d['group_jid'] ?? null) ? ($d['group_name'] ?? null) : null,
                'commission_minor' => isset($d['commission_minor']) ? (int) $d['commission_minor'] : null,
            ];
        }
        $times = $data['reminders']['times'];
        sort($times);
        $reminders = [
            'enabled' => (bool) $data['reminders']['enabled'] && $times !== [],
            'times' => $times,
            'group_jid' => $data['reminders']['group_jid'] ?? null,
            'group_name' => ($data['reminders']['group_jid'] ?? null) ? ($data['reminders']['group_name'] ?? null) : null,
        ];
        DB::table('crm_settings')->upsert(
            [['academy_id' => $academy, 'departments' => json_encode($departments), 'reminders' => json_encode($reminders)]],
            ['academy_id'], ['departments', 'reminders'],
        );
        if (array_key_exists('commission_minor', $data)) {
            DB::table('crm_settings')->where('academy_id', $academy)->update(['commission_minor' => $data['commission_minor'] ?: null]);
        }
        // A lead filed under a section that no longer exists would be in nobody's list.
        $codes = array_column($departments, 'code');
        DB::table('crm_leads')->whereNotNull('department')->when($codes !== [], fn ($q) => $q->whereNotIn('department', $codes))
            ->update(['department' => null, 'updated_at' => now()]);
        // The sales assistant may be following a section up on its own group: it listens there from now on.
        if (DeskAgent::state($academy, Desks::SALES) !== null) {
            app(DeskAgent::class)->listen($academy, Desks::SALES);
        }
        Audit::log('crm.team', 'academy', $academy, $academy, $this->ctx()->userId, $this->ctx()->role, after: ['departments' => $departments, 'reminders' => $reminders]);

        return response()->json(['departments' => $departments, 'reminders' => $reminders]);
    }

    /**
     * GET /api/crm/workspace/commissions?year&month — the month's commissions. A manager sees
     * every rep's; anybody else sees their own.
     */
    public function commissions(Request $request): JsonResponse
    {
        Gate::authorize('crm.read');
        $data = $request->validate([
            'year' => ['required', 'integer', 'min:2000', 'max:2100'],
            'month' => ['required', 'integer', 'min:1', 'max:12'],
        ]);
        $manager = in_array($this->ctx()->role, LeadWork::MANAGERS, true);

        return response()->json(LeadCommissions::report((int) $data['year'], (int) $data['month'], $manager ? null : (string) $this->ctx()->userId)
            + ['can_void' => $manager]);
    }

    /** DELETE /api/crm/workspace/commissions/{id} — a manager takes a commission back. */
    public function voidCommission(string $id): JsonResponse
    {
        Gate::authorize('crm.manage');
        abort_unless(in_array($this->ctx()->role, LeadWork::MANAGERS, true), 403);
        $done = DB::transaction(fn (): bool => LeadCommissions::void($id, $this->currentAcademyId(), (string) $this->ctx()->userId, $this->ctx()->role));
        abort_unless($done, 404);

        return response()->json(['ok' => true]);
    }

    /** GET /api/crm/workspace/groups — the WhatsApp groups the academy's number is in. */
    public function groups(WhatsAppSender $sender, WasenderClient $client): JsonResponse
    {
        Gate::authorize('crm.manage');
        abort_unless(in_array($this->ctx()->role, LeadWork::MANAGERS, true), 403);
        $token = $sender->tokenFor($this->currentAcademyId());
        if ($token === null) {
            return response()->json(['error' => 'not_connected', 'groups' => []], 409);
        }
        $res = $client->listGroups($token);
        if (! $res['ok']) {
            $gone = str_starts_with((string) $res['error'], 'http_409') || str_starts_with((string) $res['error'], 'http_401');

            // Never a 502/504: Cloudflare swaps those for its own page.
            return response()->json(['error' => $gone ? 'not_connected' : 'gateway_unavailable', 'groups' => []], $gone ? 409 : 503);
        }

        return response()->json(['groups' => array_values(array_filter($res['groups'], fn (array $g): bool => $g['can_send']))]);
    }

    /** POST /api/crm/workspace/reminders/send — send the reminder now, to every linked group. */
    public function remindNow(LeadReminders $reminders): JsonResponse
    {
        Gate::authorize('crm.manage');
        abort_unless(in_array($this->ctx()->role, LeadWork::MANAGERS, true), 403);

        return response()->json($reminders->sendNow($this->currentAcademyId(), CarbonImmutable::now()));
    }

    private function sections(): ?array
    {
        return LeadWork::visible($this->currentAcademyId(), $this->ctx()->userId, (string) $this->ctx()->role);
    }

    public function configure(Request $request): JsonResponse
    {
        Gate::authorize('crm.manage');
        abort_unless(in_array($this->ctx()->role, ['ACADEMY_OWNER', 'SUPER_ADMIN'], true), 403);
        $academy = $this->currentAcademyId();
        $data = $request->validate(array_fill_keys(array_keys(LeadWork::DELAYS), ['required', 'integer', 'min:1', 'max:43200']));
        $delays = array_map('intval', $data);
        DB::table('crm_settings')->upsert([['academy_id' => $academy, 'delays' => json_encode($delays)]], ['academy_id'], ['delays']);
        Audit::log('crm.settings', 'academy', $academy, $academy, $this->ctx()->userId, $this->ctx()->role, after: $delays);

        return response()->json(['delays' => $delays]);
    }

    private function locked(string $id, int $version): object
    {
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->lockForUpdate()->first();
        abort_unless($lead && LeadWork::sees($this->sections(), $lead->department), 404);
        abort_if($lead->work_version !== $version, 409, 'CRM_STALE');

        return $lead;
    }

    public function assign(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');
        $data = $request->validate([
            'version' => ['required', 'integer', 'min:0'],
            'assignee_id' => ['present', 'nullable', 'uuid'],
        ]);
        $lead = $this->locked($id, (int) $data['version']);
        $to = $data['assignee_id'];
        $actor = $this->ctx()->userId;
        $team = LeadWork::team($lead->academy_id);
        if ($to !== null && ! isset(LeadWork::team($lead->academy_id, $lead->department)[$to])) {
            throw ValidationException::withMessages(['assignee_id' => ['CRM_INVALID_AGENT']]);
        }
        if ($lead->assignee_id !== null && $lead->assignee_id !== $actor
            && isset($team[$lead->assignee_id]) && ! in_array($this->ctx()->role, ['ACADEMY_OWNER', 'SUPER_ADMIN'], true)) {
            abort(403, 'CRM_ASSIGNED');
        }
        if ($lead->assignee_id !== $to) {
            LeadWork::write($lead, ['assignee_id' => $to], $actor, [
                'event' => 'ASSIGNED', 'previous' => $team[$lead->assignee_id] ?? null, 'agent' => $team[$to] ?? null,
            ]);
        }

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/crm/leads/{id}/follow-up — one save: where the lead stands now, the next date and a
     * note, any of the three.
     *
     * What is picked is what the page shows afterwards ({@see LeadWork::stage}). "No answer" is the
     * exception that adds to the rest: the payment or the trial behind the lead stays as it was.
     */
    public function followUp(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');
        $data = $request->validate([
            'version' => ['required', 'integer', 'min:0'],
            'result' => ['nullable', Rule::in(['CONTACTED', 'NO_REPLY', 'LATER', 'INTERESTED', 'TRIAL', 'TRIAL_DONE', 'PENDING', 'CONFIRMED', 'CANCEL_PAYMENT', 'LOST'])],
            'note' => ['nullable', 'string', 'max:2000'],
            'next_action' => ['nullable', Rule::in(LeadWork::ACTIONS)],
            // Left out = the date stays, or the desk's own delay once it has passed. Null = no date.
            'due' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'quote_minor' => ['nullable', 'integer', 'min:1', 'max:99999999999'],
            'quote_currency' => ['nullable', 'required_with:quote_minor', 'regex:/^[A-Z]{3}$/'],
        ]);
        $lead = $this->locked($id, (int) $data['version']);
        $actor = (string) $this->ctx()->userId;
        $role = (string) $this->ctx()->role;
        $manager = in_array($role, LeadWork::MANAGERS, true);
        abort_if(! $manager && $lead->assignee_id !== null && $lead->assignee_id !== $actor
            && isset(LeadWork::team($lead->academy_id)[$lead->assignee_id]), 409, 'CRM_ASSIGNED');

        $result = $data['result'] ?? null;
        $note = trim((string) ($data['note'] ?? '')) ?: null;
        $moves = array_key_exists('due', $data);
        if ($result === null && $note === null && ! $moves) {
            throw ValidationException::withMessages(['result' => ['CRM_NOTHING_TO_SAVE']]);
        }
        $pending = $lead->payment_state === 'PENDING';
        $paid = $lead->payment_state === 'CONFIRMED';
        $student = $lead->converted_student_id !== null || $lead->status === 'SUBSCRIBED';
        $refused = match (true) {
            $result === null => false,
            // A student can still owe the first payment; nothing else is left to sell them.
            $student => $pending ? in_array($result, ['LOST', 'INTERESTED', 'TRIAL', 'TRIAL_DONE'], true) : $result !== 'PENDING',
            // Paid, waiting to be enrolled: only a manager can say the payment was a mistake.
            $paid => ! $manager || $result === 'CONFIRMED',
            default => $result === 'CANCEL_PAYMENT' && ! $pending,
        };
        if ($refused) {
            throw ValidationException::withMessages(['result' => ['CRM_INVALID_RESULT']]);
        }

        $before = LeadWork::stageOf($id);
        $zone = $this->academyTimezone($lead->academy_id);
        $now = Carbon::now($zone);
        // Every refusal comes before the first write: the request's transaction keeps what was written.
        $due = isset($data['due']) ? Carbon::parse($data['due'], $zone) : null;
        if ($due !== null && ($due->lte($now) || $due->format('Y-m-d\TH:i') !== $data['due'])) {
            throw ValidationException::withMessages(['due' => ['CRM_FUTURE_REQUIRED']]);
        }
        $delays = LeadWork::delays($lead->academy_id);
        // The first rep to work a lead has it. A manager stepping in does not take it from the desk.
        $changes = $manager ? [] : ['assignee_id' => $actor];

        if ($result !== null && $result !== 'LOST' && ! $student) {
            $changes['lost_reason'] = null;
            if ($result === 'TRIAL' || $result === 'TRIAL_DONE') {
                $trial = $this->bookedTrial($lead, $result, $actor, $role);
                $changes['status'] = 'TRIAL';
            } elseif ($result === 'INTERESTED' && $lead->status !== 'TRIAL') {
                $changes['status'] = 'INTERESTED';
            } elseif ($lead->status === 'LOST' || ($lead->status === 'NEW' && $result !== 'NO_REPLY')
                || ($lead->status === 'TRIAL' && in_array($result, ['CONTACTED', 'LATER'], true))) {
                $changes['status'] = 'CONTACTED';
            }
        }
        if ($result === 'LOST') {
            $changes['status'] = 'LOST';
            $changes['lost_reason'] = $note === null ? null : mb_substr($note, 0, 500);
        }
        if ($result === 'PENDING') {
            $changes['payment_state'] = 'PENDING';
            if (isset($data['quote_minor'])) {
                $changes['quote_minor'] = (int) $data['quote_minor'];
                $changes['quote_currency'] = $data['quote_currency'];
            }
        } elseif ($result === 'CONFIRMED') {
            // A sales confirmation is not a ledger posting or a change to an invoice.
            $changes['payment_state'] = 'CONFIRMED';
        } elseif ($result === 'CANCEL_PAYMENT' || ($result !== null && ! $student && ($paid || ($pending && $result !== 'NO_REPLY')))) {
            $changes['payment_state'] = null;
        }
        if ($paid && $result !== null && ! $student) {
            LeadCommissions::voidFor($id, $lead->academy_id, $actor, $role);
        }

        $payment = array_key_exists('payment_state', $changes) ? $changes['payment_state'] : $lead->payment_state;
        // Paid is handed to the office, lost is over, a student is billed: nobody calls any of them again.
        $closed = ($changes['status'] ?? $lead->status) === 'LOST' || $payment === 'CONFIRMED' || ($student && $payment !== 'PENDING');
        if ($closed) {
            $changes += ['follow_up_at' => null, 'follow_up_time' => null, 'next_action' => null];
        } else {
            $changes['next_action'] = match (true) {
                $payment === 'PENDING' => 'PAYMENT',
                $result === 'TRIAL' => 'CONFIRM_TRIAL',
                $result === 'TRIAL_DONE' => 'TRIAL_FEEDBACK',
                // A date somebody chose is a plan: the message that was waiting has been seen.
                $result === null => $due !== null && $lead->next_action === 'REPLY' ? 'CONTACT' : ($lead->next_action ?? 'CONTACT'),
                $result === 'NO_REPLY' && ! in_array($lead->next_action, [null, 'REPLY', 'PAYMENT', 'ENROLL'], true) => $lead->next_action,
                in_array($data['next_action'] ?? null, [null, 'REPLY', 'PAYMENT', 'ENROLL'], true) => 'CONTACT',
                default => $data['next_action'],
            };
            $current = $lead->follow_up_at === null ? null
                : Carbon::parse($lead->follow_up_at.' '.($lead->follow_up_time ?? '23:59:59'), $zone);
            if ($moves && $data['due'] === null) {
                $changes += ['follow_up_at' => null, 'follow_up_time' => null];
            } elseif ($due !== null) {
                $changes += LeadWork::schedule($changes['next_action'], $due);
            } elseif ($result === 'TRIAL') {
                $changes += LeadWork::schedule('CONFIRM_TRIAL', Carbon::parse($trial->scheduled_at_utc)->setTimezone($zone)->subMinutes($delays['before'])->max($now));
            } elseif ($result !== null && ($current === null || $current->lte($now) || $lead->next_action === 'REPLY')) {
                $wait = match ($result) {
                    'PENDING' => $delays['payment'],
                    'TRIAL_DONE' => $delays['after'],
                    default => $delays['retry'],
                };
                $changes += LeadWork::schedule($changes['next_action'], $now->copy()->addMinutes($wait));
            }
        }

        LeadWork::write($lead, $changes, $actor, [
            'event' => $result === null ? 'PLAN' : 'CONTACT',
            'result' => $result,
            'from' => $before,
            // The date is part of this entry only when this save chose it.
            'planned' => $moves && ! $closed,
        ], $note);
        $after = LeadWork::stageOf($id);
        if ($result === 'CONFIRMED') {
            LeadCommissions::earn($lead, $actor, $role, $now);
        }
        Audit::log('crm_lead.follow_up', 'crm_lead', $id, $lead->academy_id, $actor, $role, after: $changes + ['stage' => $after], before: ['stage' => $before]);

        return response()->json(['ok' => true, 'stage' => $after]);
    }

    /**
     * The trial behind the stage picked: one still booked for TRIAL, one that has started for
     * TRIAL_DONE. Attended is written on the trial itself too, for the trials page and its numbers.
     */
    private function bookedTrial(object $lead, string $result, string $actor, string $role): object
    {
        $trial = DB::table('trials')->where('lead_id', $lead->id)->whereNull('deleted_at')
            ->where('status', '!=', 'CANCELLED')->orderByDesc('scheduled_at_utc')->lockForUpdate()->first();
        $fits = $trial !== null && ($result === 'TRIAL' ? $trial->status === 'SCHEDULED' : Carbon::parse($trial->scheduled_at_utc)->isPast());
        if (! $fits) {
            throw ValidationException::withMessages(['result' => ['CRM_NO_TRIAL_YET']]);
        }
        if ($result === 'TRIAL_DONE' && in_array($trial->status, ['SCHEDULED', 'NO_SHOW'], true)) {
            DB::table('trials')->where('id', $trial->id)->update(['status' => 'COMPLETED', 'updated_at' => now()]);
            Audit::log('trial.update', 'trial', $trial->id, $lead->academy_id, $actor, $role, after: ['status' => 'COMPLETED'], before: ['status' => $trial->status]);
        }

        return $trial;
    }

    /**
     * POST /api/crm/leads/{id}/contact — WhatsApp or the dialler was opened from the page. Written
     * down with who and when, so a colleague sees it; a second tap within two minutes is the same
     * attempt. It says nothing about the outcome: that is the follow-up.
     */
    public function contact(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');
        $via = $request->validate(['via' => ['required', Rule::in(['whatsapp', 'call'])]])['via'];
        $lead = DB::table('crm_leads')->where('id', $id)->whereNull('deleted_at')->first(['id', 'academy_id', 'department']);
        abort_unless($lead && LeadWork::sees($this->sections(), $lead->department), 404);
        $actor = (string) $this->ctx()->userId;
        $again = DB::table('crm_lead_activities')->where('lead_id', $id)->where('created_by', $actor)
            ->whereRaw("meta->>'event' = 'OPENED' and meta->>'via' = ?", [$via])
            ->where('created_at', '>', Carbon::now()->subMinutes(2)->utc()->format('Y-m-d H:i:sP'))->exists();
        if (! $again) {
            LeadTimeline::log($lead->academy_id, $id, LeadTimeline::NOTE, null, ['event' => 'OPENED', 'via' => $via], $actor);
        }

        return response()->json(['ok' => true]);
    }
}
