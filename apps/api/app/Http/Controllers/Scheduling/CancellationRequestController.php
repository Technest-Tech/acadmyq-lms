<?php

declare(strict_types=1);

namespace App\Http\Controllers\Scheduling;

use App\Domain\LessonPolicy;
use App\Domain\StudentCancelCharge;
use App\Enums\SessionStatus;
use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\AttendanceService;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Teacher cancellation requests + the owner's approval queue (the Notifications "Classes" tab).
 *
 * A TEACHER no longer cancels a class directly (they lost session.cancel): instead they raise a
 * PENDING request here while the session stays SCHEDULED. The OWNER approves it — which performs
 * the actual non-billable cancel (CANCELLED_BY_TEACHER/STUDENT, identical to SessionController::
 * cancel) — or rejects it, leaving the session untouched. Every transition is audited; RLS scopes
 * every row to the academy and a TEACHER is further row-filtered to their own sessions (§3.6).
 */
final class CancellationRequestController extends Controller
{
    use InteractsWithScheduling;

    /** cancel_type → the non-billable status an approval applies (mirrors SessionController). */
    private const CANCEL_STATUS = [
        'teacher' => 'CANCELLED_BY_TEACHER',
        'student' => 'CANCELLED_BY_STUDENT',
    ];

    /**
     * POST /api/sessions/{id}/cancellation-request — a teacher asks to cancel one occurrence
     * (by the teacher, or because the student cancelled). The session is NOT changed; a PENDING
     * request is created for the owner to decide. session.cancel_request (+ own-session filter).
     */
    public function store(Request $request, string $sessionId): JsonResponse
    {
        Gate::authorize('session.cancel_request');

        $academyId = $this->currentAcademyId();
        $session = $this->findOwnedSession($sessionId);

        if ($session->status !== 'SCHEDULED') {
            throw ValidationException::withMessages([
                'session' => ['Only a scheduled class can be requested for cancellation. / لا يمكن طلب إلغاء سوى حصة مجدولة.'],
            ]);
        }

        $data = $request->validate([
            'cancelled_by' => ['required', Rule::in(array_keys(self::CANCEL_STATUS))],
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);

        $teacherId = (string) $session->teacher_id;

        if (DB::table('session_cancellation_requests')
            ->where('session_id', $sessionId)->where('status', 'PENDING')->exists()) {
            throw ValidationException::withMessages([
                'session' => ['A cancellation request for this class is already pending. / يوجد طلب إلغاء معلّق لهذه الحصة بالفعل.'],
            ]);
        }

        $id = (string) Str::uuid();
        DB::table('session_cancellation_requests')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'session_id' => $sessionId,
            'teacher_id' => $teacherId,
            'requested_by_user_id' => $this->ctx()->userId,
            'cancel_type' => $data['cancelled_by'],
            'reason' => $data['reason'] ?? null,
            'status' => 'PENDING',
        ]);

        Audit::log('session.cancellation_requested', 'session_cancellation_request', $id, $academyId, $this->ctx()->userId, $this->ctx()->role, after: [
            'session_id' => $sessionId,
            'cancel_type' => $data['cancelled_by'],
            'reason' => $data['reason'] ?? null,
        ]);

        return response()->json(['requestId' => $id, 'status' => 'PENDING'], 201);
    }

    /**
     * POST /api/sessions/{id}/free-request — a teacher asks to mark one occurrence FREE. Like a
     * cancellation the session is NOT changed; a PENDING request is created for the owner to decide
     * (the academy's free-lesson billing logic — charge the student? pay the teacher? — is the
     * owner's call, made in the approval popup). session.free_request (+ own-session filter).
     */
    public function storeFree(Request $request, string $sessionId): JsonResponse
    {
        Gate::authorize('session.free_request');

        $academyId = $this->currentAcademyId();
        $session = $this->findOwnedSession($sessionId);

        if ($session->status !== 'SCHEDULED') {
            throw ValidationException::withMessages([
                'session' => ['Only a scheduled class can be requested to be made free. / لا يمكن طلب جعل حصة مجانية سوى لحصة مجدولة.'],
            ]);
        }

        $data = $request->validate([
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);

        // One PENDING request per session at a time, across both types (a session shouldn't be both
        // pending-cancel and pending-free) — the partial unique index enforces this too.
        if (DB::table('session_cancellation_requests')
            ->where('session_id', $sessionId)->where('status', 'PENDING')->exists()) {
            throw ValidationException::withMessages([
                'session' => ['A request for this class is already pending. / يوجد طلب معلّق لهذه الحصة بالفعل.'],
            ]);
        }

        $id = (string) Str::uuid();
        DB::table('session_cancellation_requests')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'session_id' => $sessionId,
            'teacher_id' => (string) $session->teacher_id,
            'requested_by_user_id' => $this->ctx()->userId,
            'request_type' => 'FREE',
            'cancel_type' => null,               // meaningless for a free request
            'reason' => $data['reason'] ?? null,
            'status' => 'PENDING',
        ]);

        Audit::log('session.free_requested', 'session_cancellation_request', $id, $academyId, $this->ctx()->userId, $this->ctx()->role, after: [
            'session_id' => $sessionId,
            'reason' => $data['reason'] ?? null,
        ]);

        return response()->json(['requestId' => $id, 'status' => 'PENDING'], 201);
    }

    /**
     * GET /api/cancellation-requests — the owner's approval queue: every request in the academy
     * (both cancellation and free-lesson requests). Optional ?status= filter. notification.read
     * (owner-only — teachers have no Notifications page, they only raise requests).
     */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('notification.read');

        $data = $request->validate([
            'status' => ['sometimes', 'nullable', Rule::in(['PENDING', 'APPROVED', 'REJECTED'])],
        ]);

        $query = DB::table('session_cancellation_requests as r')
            ->join('sessions as se', 'se.id', '=', 'r.session_id')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'r.teacher_id')
            ->leftJoin('users as du', 'du.id', '=', 'r.decided_by_user_id')
            ->select([
                'r.id', 'r.session_id', 'r.teacher_id', 'r.request_type', 'r.cancel_type', 'r.reason',
                'r.status', 'r.decided_at', 'r.decision_note', 'r.seen_by_teacher_at', 'r.created_at',
                'se.scheduled_at_utc', 'se.duration_minutes', 'se.status as session_status',
                'st.full_name as student_name', 'te.full_name as teacher_name',
                'du.full_name as decided_by_name',
            ])
            ->orderByRaw("case when r.status = 'PENDING' then 0 else 1 end")
            ->orderByDesc('r.created_at');

        if (! empty($data['status'])) {
            $query->where('r.status', $data['status']);
        }

        $rows = $query->limit(200)->get()->map(function ($r) {
            $r->scheduled_at_utc = Carbon::parse($r->scheduled_at_utc)->utc()->toIso8601String();
            $r->created_at = Carbon::parse($r->created_at)->utc()->toIso8601String();
            $r->decided_at = $r->decided_at !== null ? Carbon::parse($r->decided_at)->utc()->toIso8601String() : null;
            $r->duration_minutes = (int) $r->duration_minutes;

            return $r;
        });

        return response()->json(['requests' => $rows]);
    }

    /**
     * POST /api/cancellation-requests/{id}/approve — the owner confirms the cancellation. This
     * performs the actual cancel on the session (status untouched until now) and seals the request
     * APPROVED. The owner decides here, per cancellation, whether to still charge the student
     * (`charge_student`, billed at the full session price) and/or pay the teacher (`pay_teacher`),
     * with an optional `reason` shown to the parent on the invoice line (defaults to the teacher's
     * original request reason). session.cancel_approve.
     */
    public function approve(Request $request, AttendanceService $service, string $requestId): JsonResponse
    {
        // Authorization depends on the request type (cancel vs free) and is enforced in decide()
        // once the row is loaded — the owner holds both approve capabilities.
        $data = $request->validate([
            'note' => ['sometimes', 'nullable', 'string', 'max:500'],
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
            'charge_student' => ['sometimes', 'boolean'],
            'pay_teacher' => ['sometimes', 'boolean'],
            // How much of the lesson the teacher is paid when pay_teacher is true: a quarter, a
            // half or the whole lesson (the default). Ignored when the teacher is not paid.
            'teacher_pay_percent' => ['sometimes', 'nullable', 'integer', Rule::in([25, 50, 100])],
        ]);

        // Approving is operational; choosing to charge / pay anyway is money (session.bill_override)
        // — without it the approval applies the standard verdict.
        $mayBill = Gate::allows('session.bill_override');

        return $this->decide(
            $requestId,
            approve: true,
            note: $data['note'] ?? null,
            service: $service,
            billOverride: StudentCancelCharge::chosen($data, $mayBill),
            teacherOverride: $mayBill && (bool) ($data['pay_teacher'] ?? false),
            reasonOverride: $data['reason'] ?? null,
            teacherShareBp: isset($data['teacher_pay_percent']) ? (int) $data['teacher_pay_percent'] * 100 : null,
            choices: $data,
            mayBill: $mayBill,
        );
    }

    /**
     * POST /api/cancellation-requests/{id}/reject — the owner declines; the class stays SCHEDULED.
     * session.cancel_approve.
     */
    public function reject(Request $request, string $requestId): JsonResponse
    {
        // Authorization (cancel vs free) is enforced in decide() once the row's type is known.
        $data = $request->validate(['note' => ['sometimes', 'nullable', 'string', 'max:500']]);

        return $this->decide($requestId, approve: false, note: $data['note'] ?? null);
    }

    // ── internals ────────────────────────────────────────────────────────────

    private function decide(
        string $requestId,
        bool $approve,
        ?string $note,
        ?AttendanceService $service = null,
        ?bool $billOverride = false,
        bool $teacherOverride = false,
        ?string $reasonOverride = null,
        ?int $teacherShareBp = null,
        array $choices = [],
        bool $mayBill = false,
    ): JsonResponse {
        $academyId = $this->currentAcademyId();

        return DB::transaction(function () use ($requestId, $approve, $note, $academyId, $service, $billOverride, $teacherOverride, $reasonOverride, $teacherShareBp, $choices, $mayBill) {
            $req = DB::table('session_cancellation_requests')->where('id', $requestId)->lockForUpdate()->first();
            if ($req === null) {
                abort(404, 'Request not found.');
            }
            if ($req->status !== 'PENDING') {
                throw ValidationException::withMessages([
                    'request' => ['This request has already been decided. / تم البتّ في هذا الطلب من قبل.'],
                ]);
            }

            // The two request types have distinct approve capabilities (the owner holds both).
            $isFree = ($req->request_type ?? 'CANCEL') === 'FREE';
            Gate::authorize($isFree ? 'session.free_approve' : 'session.cancel_approve');

            $status = $approve ? 'APPROVED' : 'REJECTED';
            DB::table('session_cancellation_requests')->where('id', $requestId)->update([
                'status' => $status,
                'decided_by_user_id' => $this->ctx()->userId,
                'decided_at' => now(),
                'decision_note' => $note,
                'seen_by_teacher_at' => null, // re-surface the fresh decision to the teacher
                'updated_at' => now(),
            ]);

            $sessionStatus = null;
            if ($approve) {
                // Perform the actual outcome through the billing engine — identical path to a direct
                // owner action (SessionController::cancel / AttendanceController FREE), but only ever
                // reached through owner approval. The owner's billing decision (charge_student /
                // pay_teacher) and reason apply here for both request types.
                $session = DB::table('sessions')->where('id', $req->session_id)->first();
                $sessionStatus = $isFree ? 'FREE' : self::CANCEL_STATUS[$req->cancel_type];
                $reason = $reasonOverride ?? $req->reason;

                // Nobody chose (null): a student's cancellation follows the academy's default.
                $billOverride = $isFree ? (bool) $billOverride : StudentCancelCharge::charge($academyId, SessionStatus::from($sessionStatus), $billOverride);
                // …and where the academy wrote a lesson policy, a cancellation follows it wherever
                // the approver left the money unanswered.
                $policy = $isFree ? null : LessonPolicy::decide($academyId, SessionStatus::from($sessionStatus), $choices, $mayBill);
                if ($policy !== null) {
                    ['bill' => $billOverride, 'teacher' => $teacherOverride, 'shareBp' => $teacherShareBp] = $policy;
                }
                $service?->record(
                    $session,
                    SessionStatus::from($sessionStatus),
                    $reason,
                    $this->ctx()->userId,
                    $this->ctx()->role,
                    $billOverride,
                    $teacherOverride,
                    $teacherShareBp,
                );

                Audit::log($isFree ? 'session.marked_free' : 'session.cancelled', 'session', (string) $req->session_id, $academyId, $this->ctx()->userId, $this->ctx()->role,
                    before: ['status' => $session?->status],
                    after: ['status' => $sessionStatus, 'cancelled_by' => $req->cancel_type, 'reason' => $reason, 'charge_student' => $billOverride, 'pay_teacher' => $teacherOverride, 'teacher_pay_percent' => $teacherOverride ? ($teacherShareBp !== null ? intdiv($teacherShareBp, 100) : 100) : null, 'via' => 'approval']);
            }

            Audit::log($approve ? 'session.cancellation_approved' : 'session.cancellation_rejected',
                'session_cancellation_request', $requestId, $academyId, $this->ctx()->userId, $this->ctx()->role,
                before: ['status' => 'PENDING'],
                after: ['status' => $status, 'note' => $note, 'session_id' => (string) $req->session_id]);

            return response()->json(['ok' => true, 'status' => $status, 'sessionStatus' => $sessionStatus]);
        });
    }
}
