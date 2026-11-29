<?php

declare(strict_types=1);

namespace App\Http\Controllers\Scheduling;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * "Excused — the new time comes later" (أنا مسلم, support request #4). A student excuses themselves
 * hours ahead, but the make-up time is only agreed after the original slot has passed. Left
 * SCHEDULED until then, the lesson reminded the student's group and sat in "not marked".
 *
 * POST /sessions/{id}/postpone        the lesson becomes RESCHEDULED now, with
 *                                     `awaiting_time_since` and no successor yet: no reminder, no
 *                                     alert, nothing billed or paid — exactly like a reschedule.
 * POST /sessions/{id}/pick-time       the agreed time: the successor is created, linked back through
 *                                     `original_session_id`, the same row a reschedule makes.
 * POST /sessions/{id}/postpone/undo   back to SCHEDULED at its own time (the office decided to mark
 *                                     or cancel it after all). Only while no time was picked.
 * GET  /sessions/awaiting-time        the lessons still waiting for a time.
 *
 * Same permission as a reschedule (`session.reschedule`); a teacher only ever touches their own.
 */
final class SessionPostponeController extends Controller
{
    use InteractsWithScheduling;

    private const LIST_LIMIT = 300;

    private const NOT_POSTPONED = 'This lesson is not waiting for a time. / هذه الحصة ليست بانتظار موعد.';

    public function index(): JsonResponse
    {
        Gate::authorize('session.read');

        $query = $this->awaiting(DB::table('sessions as se'))
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->whereNull('st.deleted_at')
            ->orderBy('se.scheduled_at_utc')
            ->orderBy('se.id')
            ->select([
                'se.id', 'se.student_id', 'se.teacher_id', 'se.scheduled_at_utc', 'se.duration_minutes',
                'se.status_reason', 'se.awaiting_time_since',
                'st.full_name as student_name', 'te.full_name as teacher_name',
            ]);

        if ($this->ctx()->role === 'TEACHER') {
            $own = $this->callerTeacherId();
            if ($own === null) {
                abort(403, 'No teacher record for this user.');
            }
            $query->where('se.teacher_id', $own);
        }

        $total = (clone $query)->count();
        $rows = $query->limit(self::LIST_LIMIT)->get()->map(function (object $r): object {
            $r->scheduled_at_utc = Carbon::parse($r->scheduled_at_utc)->utc()->toIso8601String();
            $r->awaiting_time_since = Carbon::parse($r->awaiting_time_since)->utc()->toIso8601String();

            return $r;
        });

        return response()->json(['sessions' => $rows, 'total' => $total]);
    }

    public function postpone(Request $request, string $id): JsonResponse
    {
        Gate::authorize('session.reschedule');

        $session = $this->findOwnedSession($id);
        $data = $request->validate(['reason' => ['sometimes', 'nullable', 'string', 'max:500']]);

        // Atomic like a reschedule: only the first of two racing submits moves it.
        $moved = DB::table('sessions')->where('id', $id)->where('status', 'SCHEDULED')->whereNull('hidden_at')->update([
            'status' => 'RESCHEDULED',
            'status_reason' => $data['reason'] ?? null,
            'awaiting_time_since' => now()->utc()->toIso8601String(),
            'updated_at' => now(),
        ]);
        if ($moved === 0) {
            throw ValidationException::withMessages([
                'session' => ['Only a lesson still to be marked can wait for a new time. / لا تنتظر موعدًا جديدًا إلا حصة لم تُسجَّل بعد.'],
            ]);
        }

        Audit::log('session.postponed', 'session', $id, (string) $session->academy_id, $this->ctx()->userId, $this->ctx()->role,
            before: ['status' => (string) $session->status, 'scheduled_at_utc' => Carbon::parse($session->scheduled_at_utc)->utc()->toIso8601String()],
            after: ['status' => 'RESCHEDULED', 'awaiting_time' => true, 'reason' => $data['reason'] ?? null]);

        return response()->json(['sessionId' => $id]);
    }

    public function pickTime(Request $request, string $id): JsonResponse
    {
        Gate::authorize('session.reschedule');

        $session = $this->findOwnedSession($id);
        $data = $request->validate([
            'scheduled_at_utc' => ['sometimes', 'nullable', 'date'],
            'local_datetime' => ['sometimes', 'nullable', 'string'],
            'timezone' => ['sometimes', 'nullable', 'string', 'timezone'],
            'duration_minutes' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:600'],
        ]);
        if (empty($data['scheduled_at_utc']) && empty($data['local_datetime'])) {
            throw ValidationException::withMessages(['local_datetime' => ['Pick the new time. / اختر الموعد الجديد.']]);
        }

        $academyId = (string) $session->academy_id;
        $timezone = $this->academyTimezone($academyId);
        $newStart = $this->resolveInstant($data, $timezone);
        $duration = (int) ($data['duration_minutes'] ?? $session->duration_minutes);

        $successorId = DB::transaction(function () use ($id, $academyId, $newStart, $duration): string {
            // Lock the waiting lesson so two submits can never mint two successors.
            $origin = DB::table('sessions')->where('id', $id)->lockForUpdate()->first();
            if ($origin === null || ! $this->isAwaiting($origin)) {
                throw ValidationException::withMessages(['session' => [self::NOT_POSTPONED]]);
            }

            $successorId = (string) Str::uuid();
            DB::table('sessions')->insert([
                'id' => $successorId,
                'academy_id' => $academyId,
                'student_id' => $origin->student_id,
                'teacher_id' => $origin->teacher_id,
                'schedule_id' => null,
                'slot_id' => null,
                'occurrence_local_date' => null,
                'scheduled_at_utc' => $newStart->format('Y-m-d H:i:sP'),
                'duration_minutes' => $duration,
                'status' => 'SCHEDULED',
                'original_session_id' => $id,
                'course' => $origin->course ?? null,
                'original_teacher_id' => $origin->original_teacher_id ?? null,
                'substitute_kind' => $origin->substitute_kind ?? null,
            ]);

            return $successorId;
        });

        Audit::log('session.rescheduled', 'session', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            before: ['scheduled_at_utc' => Carbon::parse($session->scheduled_at_utc)->utc()->toIso8601String(), 'status' => 'RESCHEDULED', 'awaiting_time' => true],
            after: ['successor_session_id' => $successorId, 'scheduled_at_utc' => $newStart->toIso8601String(), 'status' => 'RESCHEDULED']);

        return response()->json([
            'sessionId' => $successorId,
            'originalSessionId' => $id,
            'warnings' => $this->schedulingWarnings((string) $session->teacher_id, $newStart, $duration, $timezone, $successorId),
        ], 201);
    }

    public function undo(string $id): JsonResponse
    {
        Gate::authorize('session.reschedule');

        $session = $this->findOwnedSession($id);

        DB::transaction(function () use ($id): void {
            $origin = DB::table('sessions')->where('id', $id)->lockForUpdate()->first();
            if ($origin === null || ! $this->isAwaiting($origin)) {
                throw ValidationException::withMessages(['session' => [self::NOT_POSTPONED]]);
            }

            DB::table('sessions')->where('id', $id)->update([
                'status' => 'SCHEDULED',
                'status_reason' => null,
                'awaiting_time_since' => null,
                'updated_at' => now(),
            ]);
        });

        Audit::log('session.postpone_undone', 'session', $id, (string) $session->academy_id, $this->ctx()->userId, $this->ctx()->role,
            before: ['status' => 'RESCHEDULED', 'awaiting_time' => true], after: ['status' => 'SCHEDULED']);

        return response()->json(['sessionId' => $id]);
    }

    /** Narrow to lessons waiting for a time: moved with none, no successor yet, not deleted. */
    private function awaiting($query)
    {
        return $query
            ->where('se.status', 'RESCHEDULED')
            ->whereNotNull('se.awaiting_time_since')
            ->whereNull('se.hidden_at')
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('sessions as nx')->whereColumn('nx.original_session_id', 'se.id'));
    }

    private function isAwaiting(object $session): bool
    {
        return $session->status === 'RESCHEDULED'
            && $session->awaiting_time_since !== null
            && $session->hidden_at === null
            && DB::table('sessions')->where('original_session_id', $session->id)->doesntExist();
    }
}
