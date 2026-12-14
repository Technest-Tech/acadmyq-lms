<?php

declare(strict_types=1);

namespace App\Http\Controllers\Scheduling;

use App\Domain\LessonPolicy;
use App\Domain\OutcomeLock;
use App\Domain\SessionClassifier;
use App\Domain\StudentCancelCharge;
use App\Enums\SessionStatus;
use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Services\AttendanceService;
use App\Services\LessonPackages;
use App\Services\Payroll;
use App\Support\AcademySettings;
use App\Support\Audit;
use App\Support\OfficeNote;
use App\Support\ReportContent;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Record a session's outcome (Sprint 6 §2, §8). This is the entry surface for both the Teacher
 * (own sessions, §3.6) and the Owner/support (any session, R-BIL-4): `session.mark_attendance`
 * gates it, RLS isolates the academy, and a TEACHER is additionally row-filtered to sessions
 * they teach (TC-6.22). The five billable/non-billable outcomes are set here; the heavy lifting
 * (classification → billing hook → audit) is delegated to {@see AttendanceService} (§5).
 *
 * The timing gate (§3.7, AC-6.9) prevents marking a future lesson attended; an Owner/Super Admin
 * may override with an audited correction. Non-billable cancels are ALSO settable via the
 * Sprint 5 cancel endpoint; this endpoint is the full outcome surface including the billable
 * ABSENT_* statuses Sprint 5 deliberately left untouched.
 */
final class AttendanceController extends Controller
{
    use InteractsWithScheduling;

    /** The outcomes a human records post-session. SCHEDULED/RESCHEDULED are never set here. The
     *  former ABSENT_* outcomes were retired: the academy now expresses "no-show but still charge"
     *  via a cancellation with a billing override instead — unless it wrote a lesson policy
     *  ({@see LessonPolicy}), which brings the two absences back as outcomes of their own. */
    private const OUTCOME_STATUSES = [
        'ATTENDED',
        'FREE',
        'CANCELLED_BY_TEACHER',
        'CANCELLED_BY_STUDENT',
    ];

    /**
     * Cancel outcomes. These are a CANCELLATION, not an attendance outcome: an actor who cannot
     * cancel directly (a Teacher, who holds session.cancel_request not session.cancel) must route
     * them through the approval flow (CancellationRequestController), never set them here —
     * otherwise the attendance page becomes a back door around owner approval. When an owner DOES
     * cancel here, they may attach a per-session billing override (charge_student / pay_teacher).
     */
    private const CANCEL_STATUSES = [
        'CANCELLED_BY_TEACHER',
        'CANCELLED_BY_STUDENT',
    ];

    /** POST /api/sessions/{id}/attendance — gated by session.mark_attendance (+ teacher filter). */
    public function store(Request $request, AttendanceService $service, string $sessionId): JsonResponse
    {
        Gate::authorize('session.mark_attendance');

        $academyId = $this->currentAcademyId();
        $session = $this->findOwnedSession($sessionId);

        $data = $request->validate([
            // The two absences are outcomes only where the academy wrote a lesson policy (below).
            'status' => ['required', Rule::in([...self::OUTCOME_STATUSES, ...LessonPolicy::ABSENCES])],
            'reason' => ['sometimes', 'nullable', 'string', 'max:500'],
            'override_timing' => ['sometimes', 'boolean'],
            // Per-cancellation billing decision (owner-only; ignored for non-cancel outcomes).
            'charge_student' => ['sometimes', 'boolean'],
            'pay_teacher' => ['sometimes', 'boolean'],
            // How much of the lesson the teacher is paid when pay_teacher is true: a quarter, a
            // half or the whole lesson (the default). Ignored when the teacher is not paid.
            'teacher_pay_percent' => ['sometimes', 'nullable', 'integer', Rule::in([25, 50, 100])],
            // A double lesson on a block counted in lessons: it takes two off the block, not one.
            'package_lessons' => ['sometimes', 'nullable', 'integer', Rule::in([1, 2])],
        ]);

        // An outcome the office recorded is final for the teacher: picking another card here would
        // be a revert by the back door.
        $this->assertNotLockedForTeacher($session);

        $isCancel = in_array($data['status'], self::CANCEL_STATUSES, true);
        $isFree = $data['status'] === 'FREE';
        $isAbsence = in_array($data['status'], LessonPolicy::ABSENCES, true);

        // An absence says nothing about money by itself; the academy's lesson policy does. Without
        // one, a no-show stays what it has been: a cancellation the office decides the billing of.
        if ($isAbsence && LessonPolicy::rules($academyId) === null) {
            throw ValidationException::withMessages([
                'status' => ['Absence is recorded once the academy sets its lesson policy in Settings; until then record it as a cancellation. / الغياب يُسجَّل بعد تفعيل سياسة الحصص من الإعدادات؛ وحتى ذلك سجّله كإلغاء.'],
            ]);
        }

        // A cancel is not an attendance outcome: an actor without session.cancel (a Teacher) may
        // not cancel directly here — they must raise a cancellation request for the owner to
        // approve (Sprint 9). Block the back door regardless of what the UI sends.
        if ($isCancel && ! Gate::allows('session.cancel')) {
            throw ValidationException::withMessages([
                'status' => ['You can’t cancel a class directly — send a cancellation request for the owner to approve. / لا يمكنك إلغاء الحصة مباشرة — أرسل طلب إلغاء ليوافق عليه المالك.'],
            ]);
        }

        // Marking a lesson FREE carries the same per-academy billing decision as a cancellation, so
        // it follows the same rule: a Teacher (session.free_request, not session.free) can't apply
        // it directly — they raise a free request for the owner to approve. Block the back door.
        if ($isFree && ! Gate::allows('session.free')) {
            throw ValidationException::withMessages([
                'status' => ['You can’t mark a lesson free directly — send a request for the owner to approve. / لا يمكنك جعل الحصة مجانية مباشرة — أرسل طلبًا ليوافق عليه المالك.'],
            ]);
        }

        $next = SessionStatus::from($data['status']);
        $this->assertTimingAllowed($session, (bool) ($data['override_timing'] ?? false), $academyId);

        // Settings → Controls "report required": a teacher records a delivered lesson only once its
        // report is written (the popup saves the report first). Re-saving the outcome the lesson
        // already has is not recording it, so a teacher is never stuck on their own old mark.
        $delivered = in_array($data['status'], ['ATTENDED', 'FREE'], true);
        if ($delivered && (string) $session->status !== $data['status']
            && AcademySettings::reportRequiredFor((string) $this->ctx()->role, $academyId)
            && ! ReportContent::written((string) $session->id)) {
            throw ValidationException::withMessages([
                'report' => ['Write the lesson report first, then record attendance. / اكتب تقرير الحصة الأول، وبعدين سجّل الحضور.'],
            ]);
        }

        // Charge-student / pay-teacher overrides apply to a cancellation OR a free lesson (both let
        // the academy decide the billing per occurrence); a plain ATTENDED outcome keeps the
        // status-derived verdict (null overrides).
        // The override itself is a money decision (session.bill_override): without it the outcome
        // is still recorded, with the standard verdict — neither charged nor paid.
        $overridable = $isCancel || $isFree;
        $mayBill = Gate::allows('session.bill_override');
        // A student's cancellation is charged by default where the academy counts it as a lesson taken.
        $billOverride = $overridable ? StudentCancelCharge::charge($academyId, $next, StudentCancelCharge::chosen($data, $mayBill)) : null;
        $teacherOverride = $overridable ? ($mayBill && (bool) ($data['pay_teacher'] ?? false)) : null;
        $shareBp = isset($data['teacher_pay_percent']) ? (int) $data['teacher_pay_percent'] * 100 : null;

        // Where the academy wrote a lesson policy, an absence or a cancellation follows it: whatever
        // the caller did not (or may not) answer is the policy's answer, stored on the lesson.
        $policy = $isCancel || $isAbsence ? LessonPolicy::decide($academyId, $next, $data, $mayBill) : null;
        if ($policy !== null) {
            ['bill' => $billOverride, 'teacher' => $teacherOverride, 'shareBp' => $shareBp] = $policy;
        }

        // One unit: a refusal from the books must not leave the lesson marked double.
        $result = DB::transaction(function () use ($service, $session, $next, $data, $billOverride, $teacherOverride, $shareBp): array {
            if (array_key_exists('package_lessons', $data)) {
                $this->setPackageLessons($session, (int) ($data['package_lessons'] ?? 1));
            }

            return $service->record($session, $next, $data['reason'] ?? null, $this->ctx()->userId, $this->ctx()->role, $billOverride, $teacherOverride, $shareBp);
        });

        return response()->json([
            'status' => $result['status'],
            'billed' => $result['billed'],
            'classification' => SessionClassifier::classify($next, $billOverride, $teacherOverride),
        ]);
    }

    /**
     * How many lessons this one counts on a block counted in lessons (1, or 2 for a double lesson),
     * set as it is recorded. It changes what the family's block counts, so it is the package
     * manager's call, never a teacher's. A lesson that has already counted keeps its count: undo the
     * attendance first, then record it again — the books are never re-cut under a recorded lesson.
     */
    private function setPackageLessons(object $session, int $count): void
    {
        if ($count === LessonPackages::lessonCountOf($session)) {
            return;
        }
        if (! Gate::allows('package.manage')) {
            throw ValidationException::withMessages(['package_lessons' => ['Only someone who manages packages can count a lesson as two. / احتساب الحصة حصتين لمن يدير الباقات فقط.']]);
        }
        if (DB::table('lesson_package_credits')->where('session_id', $session->id)->exists()) {
            throw ValidationException::withMessages(['package_lessons' => ['This lesson has already counted on its package. Undo its attendance, then record it again as a double lesson. / هذه الحصة احتُسبت على باقتها بالفعل. تراجع عن تسجيلها ثم سجّلها من جديد كحصة مزدوجة.']]);
        }

        DB::table('sessions')->where('id', $session->id)->update(['package_lessons' => $count > 1 ? $count : null, 'updated_at' => now()]);
        $session->package_lessons = $count > 1 ? $count : null;
    }

    /**
     * POST /api/sessions/{id}/attendance/revert — take back a recorded outcome and put the lesson
     * back to SCHEDULED. Gated by `session.revert_attendance`, which a TEACHER does not hold:
     * reverting reverses money (the invoice line, the payout accrual) and would otherwise be a way
     * to undo a cancellation the owner had just approved.
     *
     * This is the ONLY way out of a wrongly-marked lesson, and the precondition for moving it:
     * {@see SessionController::reschedule} refuses anything that is not SCHEDULED.
     *
     * The reconciliation and its guards live in {@see AttendanceService::revert} — a closed invoice
     * or a finalized payout refuses the revert rather than silently leaving the money behind.
     */
    public function revert(AttendanceService $service, Payroll $payroll, string $sessionId): JsonResponse
    {
        Gate::authorize('session.revert_attendance');

        $session = $this->findOwnedSession($sessionId);
        $current = SessionStatus::from((string) $session->status);

        if ($current === SessionStatus::Scheduled) {
            throw ValidationException::withMessages([
                'status' => ['This lesson is already pending — there is nothing to undo. / هذه الحصة معلّقة بالفعل، لا يوجد ما يمكن التراجع عنه.'],
            ]);
        }

        // A RESCHEDULED row is not an outcome, it is a MOVED lesson: its replacement already exists
        // as a separate SCHEDULED occurrence. Putting this one back would leave the student with
        // two live lessons and let it be rescheduled a second time, minting a third.
        if ($current === SessionStatus::Rescheduled) {
            throw ValidationException::withMessages([
                'status' => ['This lesson was moved to a new time; undo it from the lesson that replaced it. / تم نقل هذه الحصة إلى موعد جديد؛ تراجع عنها من الحصة التي حلّت محلها.'],
            ]);
        }

        // Should an academy ever hand a teacher this capability, it still only reaches their own marks.
        $this->assertNotLockedForTeacher($session);

        // Read first: once reverted the lesson no longer says it was paid.
        $carried = $payroll->sealedLessonPay($session);
        $result = $service->revert($session, $this->ctx()->userId, $this->ctx()->role);

        return response()->json([
            'status' => $result['status'],
            'billed' => $result['billed'],
            'classification' => SessionClassifier::classify(SessionStatus::Scheduled),
            'carried' => $carried,
        ]);
    }

    private function assertNotLockedForTeacher(object $session): void
    {
        OutcomeLock::assertOpen(
            $this->ctx()->role,
            $this->ctx()->userId,
            (string) $session->status === SessionStatus::Scheduled->value,
            $session->outcome_set_by !== null ? (string) $session->outcome_set_by : null,
        );
    }

    /**
     * Block recording an outcome on a session still in the future beyond the configured grace
     * (§3.7). An Owner/Super Admin may override (`override_timing`), which is audited; a Teacher
     * cannot. The grace lets "now-ish" sessions be marked while keeping clearly-future ones safe.
     */
    private function assertTimingAllowed(object $session, bool $override, string $academyId): void
    {
        $grace = (int) config('attendance.grace_minutes', 0);
        $startUtc = Carbon::parse($session->scheduled_at_utc)->utc();
        $threshold = $startUtc->copy()->subMinutes($grace);

        if (now()->lt($threshold)) {
            $isOwner = in_array($this->ctx()->role, ['ACADEMY_OWNER', 'SUPER_ADMIN'], true);
            if (! ($override && $isOwner)) {
                throw ValidationException::withMessages([
                    'status' => ['This session has not started yet; attendance cannot be recorded. / لم تبدأ هذه الحصة بعد، لا يمكن تسجيل الحضور.'],
                ]);
            }

            Audit::log('session.attendance_override', 'session', (string) $session->id, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['scheduled_at_utc' => $startUtc->toIso8601String(), 'override' => true]);
        }
    }

    /**
     * PATCH /api/sessions/{id}/admin-note { admin_note } — the office's own note on a lesson, written
     * after its attendance (lingo, 2026-11-09). Never shown to the teacher or the family.
     */
    public function adminNote(Request $request, string $sessionId): JsonResponse
    {
        Gate::authorize('session.mark_attendance');
        if (! OfficeNote::visible($this->ctx()->role)) {
            abort(403, 'Office only.');
        }
        $data = $request->validate(['admin_note' => ['present', 'nullable', 'string', 'max:'.OfficeNote::MAX]]);
        $session = $this->findOwnedSession($sessionId);
        $note = OfficeNote::clean($data['admin_note']);
        DB::table('sessions')->where('id', $session->id)->update(['admin_note' => $note, 'updated_at' => now()]);
        Audit::log('session.admin_note', 'session', (string) $session->id, (string) $session->academy_id, $this->ctx()->userId, $this->ctx()->role,
            before: ['admin_note' => $session->admin_note ?? null], after: ['admin_note' => $note]);

        return response()->json(['admin_note' => $note]);
    }
}
