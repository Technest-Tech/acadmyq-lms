<?php

declare(strict_types=1);

namespace App\Http\Controllers\Scheduling;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Groups\SubstituteController;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\Payroll;
use App\Services\SubstituteStatements;
use App\Support\Audit;
use App\Support\Substitutes;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * A substitute teacher on one private lesson (أنا مسلم, support request #2) — the private-lesson
 * twin of the group lessons' {@see SubstituteController}.
 *
 * POST /api/sessions/{id}/substitute `{teacher_id, kind}` puts another teacher on the lesson:
 * `teacher_id` becomes them, `original_teacher_id` remembers who was replaced, `substitute_kind`
 * says why (BACKUP / LEAVE). From then on the lesson is simply theirs: it shows on their day, they
 * enter, mark and report it, and payroll pays them — at the kind's hourly rate when the academy set
 * one ({@see Substitutes}). `teacher_id: null` hands it back.
 *
 * Only a lesson still to be marked, or one already marked held (ATTENDED): a held lesson's payout
 * line moves from one statement to the other, refused like any correction when the statement it sits
 * on is final. A cancelled lesson has nothing to cover — the office undoes the outcome first. The
 * office only (`session.cancel`): a teacher never hands their lesson to a colleague themselves.
 *
 * GET/PUT /api/substitutes/settings — the two hourly rates + the weekly WhatsApp (payroll managers).
 * GET /api/substitutes/report?from&to — the week's statement per substitute (payout.read).
 * POST /api/substitutes/rate — one substitute lesson's own hourly price (payout.adjust).
 */
final class SessionSubstituteController extends Controller
{
    use InteractsWithScheduling;

    public function __construct(
        private readonly Payroll $payroll,
        private readonly SubstituteStatements $statements,
    ) {}

    public function set(Request $request, string $id): JsonResponse
    {
        Gate::authorize('session.cancel');
        if ($this->ctx()->role === 'TEACHER') {
            abort(403, 'Only the office assigns a substitute.');
        }

        $session = $this->findOwnedSession($id);
        $data = $request->validate([
            'teacher_id' => ['present', 'nullable', 'uuid'],
            'kind' => ['nullable', Rule::in(Substitutes::KINDS), 'required_unless:teacher_id,null'],
            // This one lesson's own hourly price; null (or left out) = the kind's rate, else theirs.
            'rate_minor' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:100000000'],
        ]);

        if ($session->hidden_at !== null) {
            abort(404, 'Session not found.');
        }
        if (! in_array((string) $session->status, ['SCHEDULED', 'ATTENDED'], true)) {
            throw ValidationException::withMessages([
                'status' => ['Only a lesson still to be marked, or one held, takes a substitute: undo its outcome first. / لا يُضاف معلّم بديل إلا لحصة لم تُسجَّل بعد أو حصة حضرت: تراجع عن تسجيلها أولًا.'],
            ]);
        }

        $original = $session->original_teacher_id !== null ? (string) $session->original_teacher_id : (string) $session->teacher_id;
        $target = $data['teacher_id'] !== null ? (string) $data['teacher_id'] : $original;
        if ($target !== $original
            && DB::table('teachers')->where('id', $target)->whereNull('deleted_at')->doesntExist()) {
            throw ValidationException::withMessages(['teacher_id' => ['Unknown or inactive teacher. / معلّم غير موجود أو موقوف.']]);
        }

        $isSubstitute = $target !== $original;
        $kind = $isSubstitute ? (string) $data['kind'] : null;

        // The lesson's own price stays with the substitute it was typed for: a new substitute starts
        // without one, and handing the lesson back clears it. Typing one is a payroll decision.
        $storedRate = isset($session->substitute_rate_minor) ? (int) $session->substitute_rate_minor : null;
        $rate = $isSubstitute && $target === (string) $session->teacher_id ? $storedRate : null;
        if ($isSubstitute && array_key_exists('rate_minor', $data)) {
            $typed = $data['rate_minor'] !== null ? (int) $data['rate_minor'] : null;
            if ($typed !== $rate) {
                Gate::authorize('payout.adjust');
            }
            $rate = $typed;
        }

        $before = ['teacher_id' => (string) $session->teacher_id, 'original_teacher_id' => $session->original_teacher_id, 'substitute_kind' => $session->substitute_kind, 'substitute_rate_minor' => $storedRate];
        $after = ['teacher_id' => $target, 'original_teacher_id' => $isSubstitute ? $original : null, 'substitute_kind' => $kind, 'substitute_rate_minor' => $rate];

        if ($before !== $after) {
            DB::transaction(function () use ($session, $after): void {
                // A held lesson's pay follows its teacher: off the old statement (refused where it is
                // final, rolling this back), onto the new teacher's, at the new price.
                $held = $session->status === 'ATTENDED';
                if ($held) {
                    $this->payroll->onSessionUnattended($session);
                }

                DB::table('sessions')->where('id', $session->id)->update([...$after, 'updated_at' => now()]);

                if ($held) {
                    $this->payroll->onSessionAttended(DB::table('sessions')->where('id', $session->id)->first());
                }
            });

            Audit::log('session.substituted', 'session', (string) $session->id, (string) $session->academy_id, $this->ctx()->userId, $this->ctx()->role,
                before: $before, after: [...$after, 'status' => (string) $session->status]);
        }

        $fresh = DB::table('sessions as se')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->leftJoin('teachers as ot', 'ot.id', '=', 'se.original_teacher_id')
            ->where('se.id', $session->id)
            ->first(['se.id', 'se.teacher_id', 'te.full_name as teacher_name', 'se.original_teacher_id', 'ot.full_name as original_teacher_name', 'se.substitute_kind', 'se.substitute_rate_minor', 'se.scheduled_at_utc', 'se.duration_minutes']);

        $warnings = $isSubstitute
            ? $this->schedulingWarnings($target, Carbon::parse($fresh->scheduled_at_utc)->utc(), (int) $fresh->duration_minutes, $this->academyTimezone((string) $session->academy_id), (string) $session->id)
            : [];

        return response()->json([
            'session' => [
                'id' => (string) $fresh->id,
                'teacher_id' => (string) $fresh->teacher_id,
                'teacher_name' => $fresh->teacher_name,
                'original_teacher_id' => $fresh->original_teacher_id,
                'original_teacher_name' => $fresh->original_teacher_name,
                'substitute_kind' => $fresh->substitute_kind,
                'substitute_rate_minor' => $fresh->substitute_rate_minor !== null ? (int) $fresh->substitute_rate_minor : null,
            ],
            'warnings' => $warnings,
        ]);
    }

    public function settings(): JsonResponse
    {
        Gate::authorize('payout.read');

        return response()->json($this->settingsPayload($this->currentAcademyId()));
    }

    public function updateSettings(Request $request): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'backup_rate_minor' => ['present', 'nullable', 'integer', 'min:0', 'max:100000000'],
            'leave_rate_minor' => ['present', 'nullable', 'integer', 'min:0', 'max:100000000'],
            'weekly_whatsapp' => ['required', 'boolean'],
        ]);

        $before = Substitutes::settings($academyId);
        DB::table('academy_settings')->updateOrInsert(['academy_id' => $academyId], [
            'substitute_backup_rate_minor' => $data['backup_rate_minor'],
            'substitute_leave_rate_minor' => $data['leave_rate_minor'],
            // The rates are typed in the teachers' currency, the one the form showed.
            'substitute_rate_currency' => $this->teachersCurrency($academyId),
            'substitute_weekly_whatsapp' => (bool) $data['weekly_whatsapp'],
        ]);

        Audit::log('academy.substitute_settings_updated', 'academy', $academyId, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: $before, after: Substitutes::settings($academyId));

        return response()->json($this->settingsPayload($academyId));
    }

    public function report(Request $request): JsonResponse
    {
        Gate::authorize('payout.read');

        $data = $request->validate([
            'from' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'to' => ['sometimes', 'nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
        ]);

        $academyId = $this->currentAcademyId();
        if (empty($data['from']) || empty($data['to'])) {
            [$from, $to] = SubstituteStatements::weekOf(CarbonImmutable::now($this->academyTimezone($academyId)));
        } else {
            [$from, $to] = [(string) $data['from'], (string) $data['to']];
            if (CarbonImmutable::parse($from)->diffInDays(CarbonImmutable::parse($to)) > 62) {
                throw ValidationException::withMessages(['to' => ['Two months at most. / شهران كحد أقصى.']]);
            }
        }

        $report = $this->statements->report($academyId, $from, $to);
        $academyName = (string) (DB::table('academies')->where('id', $academyId)->value('name') ?? '');
        // Each substitute's week as the office would send it, for the row's "copy" button. A phone is
        // only needed to send; the page never shows it.
        $report['teachers'] = array_map(function (array $t) use ($from, $to, $academyName): array {
            $t['message'] = $this->statements->message($t, $from, $to, $academyName);
            unset($t['teacher_phone']);

            return $t;
        }, $report['teachers']);

        return response()->json($report);
    }

    /**
     * POST /api/substitutes/rate `{session_id, rate_minor}` — this one substitute lesson's own
     * hourly price; `rate_minor: null` puts it back on the kind's rate (or the substitute's own).
     *
     * A lesson already on a statement is re-priced there, a sealed month included
     * ({@see Payroll::correcting}); one paid out of the treasury refuses, as any correction does. A
     * lesson the office already paid by hand keeps the price it was paid at: undo that first.
     */
    public function rate(Request $request): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $data = $request->validate([
            'session_id' => ['required', 'uuid'],
            'rate_minor' => ['present', 'nullable', 'integer', 'min:0', 'max:100000000'],
        ]);

        $academyId = $this->currentAcademyId();
        $session = DB::table('sessions')
            ->where('academy_id', $academyId)
            ->where('id', $data['session_id'])
            ->whereNotNull('original_teacher_id')
            ->whereNull('hidden_at')
            ->first();
        if ($session === null) {
            abort(404, 'Substitute lesson not found.');
        }

        $old = $session->substitute_rate_minor !== null ? (int) $session->substitute_rate_minor : null;
        $new = $data['rate_minor'] !== null ? (int) $data['rate_minor'] : null;

        if ($new !== $old) {
            if (DB::table('payout_adjustments')->where('session_id', $session->id)->where('source', 'SUBSTITUTE_PAID')->exists()) {
                throw ValidationException::withMessages([
                    'rate_minor' => ['This lesson was already paid by hand. Undo that first, then change its price. / هذه الحصة تمّ حسابها يدويًا بالفعل. تراجع عن «تم الحساب» أولًا ثم غيّر السعر.'],
                ]);
            }

            $paid = (bool) $session->paid_to_teacher;
            $payoutId = $paid
                ? DB::table('payout_line_items')->where('session_id', $session->id)->orderByDesc('created_at')->value('payout_id')
                : null;

            $this->payroll->correcting($payoutId !== null ? (string) $payoutId : null, function () use ($session, $new, $paid): void {
                // A lesson already paid for leaves its statement at the old price and comes back at the new.
                if ($paid) {
                    $this->payroll->onSessionUnattended($session);
                }
                DB::table('sessions')->where('id', $session->id)->update(['substitute_rate_minor' => $new, 'updated_at' => now()]);
                if ($paid) {
                    $this->payroll->onSessionAttended(DB::table('sessions')->where('id', $session->id)->first());
                }
            });

            Audit::log('session.substitute_rate_set', 'session', (string) $session->id, $academyId, $this->ctx()->userId, $this->ctx()->role,
                before: ['substitute_rate_minor' => $old], after: ['substitute_rate_minor' => $new]);
        }

        $pay = DB::table('payout_line_items')->where('session_id', $session->id)->orderByDesc('created_at')->value('amount_minor');

        return response()->json(['ok' => true, 'rate_minor' => $new, 'pay_minor' => $pay !== null ? (int) $pay : null]);
    }

    /**
     * POST /api/substitutes/paid — these substitute lessons were paid by hand (the office pays its
     * substitutes weekly), so they come off the month's salary; `paid: false` puts them back.
     */
    public function markPaid(Request $request): JsonResponse
    {
        Gate::authorize('payout.adjust');

        $data = $request->validate([
            'session_ids' => ['required', 'array', 'min:1', 'max:200'],
            'session_ids.*' => ['uuid'],
            'paid' => ['sometimes', 'boolean'],
        ]);
        $paid = (bool) ($data['paid'] ?? true);

        $academyId = $this->currentAcademyId();
        $ctx = $this->ctx();

        $ids = DB::table('sessions')
            ->where('academy_id', $academyId)
            ->whereIn('id', $data['session_ids'])
            ->whereNotNull('original_teacher_id')
            ->pluck('id');

        $done = 0;
        DB::transaction(function () use ($ids, $paid, $academyId, $ctx, &$done): void {
            foreach ($ids as $id) {
                if ($paid) {
                    $done += $this->payroll->markSubstitutePaid((string) $id, $academyId, (string) $ctx->userId, $ctx->role) !== null ? 1 : 0;
                } else {
                    $this->payroll->unmarkSubstitutePaid((string) $id, $academyId, (string) $ctx->userId, $ctx->role);
                    $done++;
                }
            }
        });

        return response()->json(['ok' => true, 'count' => $done]);
    }

    /** @return array<string,mixed> */
    private function settingsPayload(string $academyId): array
    {
        $settings = Substitutes::settings($academyId);

        return [...$settings, 'currency' => $settings['rate_currency'] ?? $this->teachersCurrency($academyId)];
    }

    /** The currency most of the academy's teachers are paid in. */
    private function teachersCurrency(string $academyId): ?string
    {
        $currency = DB::table('teachers')->where('academy_id', $academyId)->whereNull('deleted_at')
            ->selectRaw('currency, count(*) as n')->groupBy('currency')->orderByDesc('n')->value('currency');

        return $currency !== null ? (string) $currency : null;
    }
}
