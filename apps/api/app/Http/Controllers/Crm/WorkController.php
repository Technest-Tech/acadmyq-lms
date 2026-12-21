<?php

declare(strict_types=1);

namespace App\Http\Controllers\Crm;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\Crm\LeadCommissions;
use App\Services\Crm\LeadReminders;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\Audit;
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

    public function followUp(Request $request, string $id): JsonResponse
    {
        Gate::authorize('crm.manage');
        $data = $request->validate([
            'version' => ['required', 'integer', 'min:0'],
            'result' => ['required', Rule::in(['CONTACTED', 'NO_REPLY', 'LATER', 'INTERESTED', 'PENDING', 'CONFIRMED', 'CANCEL_PAYMENT', 'LOST'])],
            'note' => ['nullable', 'required_if:result,LOST,CANCEL_PAYMENT', 'string', 'max:500'],
            'next_action' => ['nullable', Rule::in(LeadWork::ACTIONS)],
            'due' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'quote_minor' => ['required_if:result,PENDING', 'integer', 'min:1', 'max:99999999999'],
            'quote_currency' => ['required_if:result,PENDING', 'regex:/^[A-Z]{3}$/'],
        ]);
        $lead = $this->locked($id, (int) $data['version']);
        $actor = $this->ctx()->userId;
        abort_if($lead->assignee_id !== null && $lead->assignee_id !== $actor, 409, 'CRM_ASSIGNED');
        $result = $data['result'];
        $pending = $lead->payment_state === 'PENDING';
        $converted = $lead->converted_student_id !== null || $lead->status === 'SUBSCRIBED';
        if (($converted && ((! $pending && $result !== 'PENDING') || in_array($result, ['LOST', 'INTERESTED'], true))) ||
            ($lead->status === 'LOST') ||
            (in_array($result, ['CONFIRMED', 'CANCEL_PAYMENT'], true) && ! $pending) ||
            ($lead->payment_state === 'CONFIRMED' && $result === 'PENDING')) {
            throw ValidationException::withMessages(['result' => ['CRM_INVALID_RESULT']]);
        }

        $zone = $this->academyTimezone($lead->academy_id);
        $now = Carbon::now($zone);
        $delays = LeadWork::delays($lead->academy_id);
        $changes = ['assignee_id' => $actor];
        if ($result === 'PENDING') {
            $changes += ['payment_state' => 'PENDING', 'quote_minor' => (int) $data['quote_minor'], 'quote_currency' => $data['quote_currency']];
        } elseif ($result === 'CONFIRMED' || $result === 'CANCEL_PAYMENT') {
            // A sales confirmation is not a ledger posting or a change to an invoice.
            $changes['payment_state'] = $result === 'CONFIRMED' ? 'CONFIRMED' : null;
        }
        if ($result === 'LOST') {
            $changes += ['status' => 'LOST', 'lost_reason' => $data['note']];
            if ($pending) {
                $changes['payment_state'] = null;
            }
        } elseif (! $converted && $result === 'INTERESTED' && $lead->status !== 'TRIAL') {
            $changes['status'] = 'INTERESTED';
        } elseif ($lead->status === 'NEW' && $result !== 'NO_REPLY') {
            $changes['status'] = 'CONTACTED';
        }

        $payment = array_key_exists('payment_state', $changes) ? $changes['payment_state'] : $lead->payment_state;
        // A confirmed payment ends the sales follow-up: the lead is handed to the office, which enrols the student.
        if ($result === 'LOST' || $result === 'CONFIRMED' || ($converted && $payment !== 'PENDING')) {
            $changes += ['follow_up_at' => null, 'follow_up_time' => null, 'next_action' => null];
        } else {
            $action = match ($payment) {
                'PENDING' => 'PAYMENT',
                'CONFIRMED' => 'ENROLL',
                default => $data['next_action'] ?? 'CONTACT',
            };
            if (in_array($action, ['PAYMENT', 'ENROLL'], true) && $payment === null) {
                throw ValidationException::withMessages(['next_action' => ['CRM_INVALID_RESULT']]);
            }
            $delay = $result === 'PENDING' ? $delays['payment'] : $delays['retry'];
            $due = ! empty($data['due']) ? Carbon::parse($data['due'], $zone) : $now->copy()->addMinutes($delay);
            if ($due->lte($now) || (! empty($data['due']) && $due->format('Y-m-d\TH:i') !== $data['due'])) {
                throw ValidationException::withMessages(['due' => ['CRM_FUTURE_REQUIRED']]);
            }
            $changes += LeadWork::schedule($action, $due);
        }

        LeadWork::write($lead, $changes, $actor, ['event' => 'CONTACT', 'result' => $result], $data['note'] ?? null);
        if ($result === 'CONFIRMED') {
            LeadCommissions::earn($lead, (string) $actor, $this->ctx()->role, $now);
        }
        Audit::log('crm_lead.follow_up', 'crm_lead', $id, $lead->academy_id, $actor, $this->ctx()->role, after: $changes);

        return response()->json(['ok' => true]);
    }
}
