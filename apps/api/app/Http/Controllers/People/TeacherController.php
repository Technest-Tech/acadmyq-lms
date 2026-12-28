<?php

declare(strict_types=1);

namespace App\Http\Controllers\People;

use App\Http\Controllers\Controller;
use App\Http\Controllers\People\Concerns\InteractsWithPeople;
use App\Services\Payroll;
use App\Support\Audit;
use App\Support\DataTable;
use App\Support\DoneBy;
use App\Support\Entitlement;
use App\Support\PayoutDestination;
use App\Support\Phone;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Teachers — how they are paid (drives Sprint 8 payroll, R-PAY-1/3), plus weekly availability that
 * guides Sprint 5 scheduling. Pay is one of three types (see {@see Payroll::lessonPayMinor}): an
 * hourly rate for everyone, an hourly rate per student, or a fixed monthly salary. Editing pay is
 * forward-looking: it is audited and never rewrites a lesson already paid (AC-4.5) — the owner
 * applies new rates to an open month explicitly, from the statement.
 *
 * Teacher self-view (Sprint 2 §3.6): a TEACHER lacks `teacher.read` (the full list) but holds
 * `teacher.read_own`, so `show` lets them read ONLY their own teacher row — never list all
 * teachers, never read or edit another's (AC-4.10 / TC-4.27/4.28).
 */
final class TeacherController extends Controller
{
    use InteractsWithPeople;

    /** A teacher can be archived and brought back, or deleted for good with their history kept. */
    private const ARCHIVE_CAPABILITY = 'roster_archive';

    /** How a teacher is paid. Kept short on purpose — a bank transfer is not a thing anyone here does. */
    private const PAYOUT_METHODS = ['INSTAPAY', 'WALLET'];

    /**
     * The columns that say what a teacher is paid. teacher.read is everyday (a supervisor runs the
     * teachers); these are money, so they ride teacher.set_pay — redacted on the way out, refused
     * on the way in. (`student_rates` is the per-student override table, handled alongside.)
     */
    private const PAY_COLUMNS = ['session_rate_minor', 'pay_type', 'fixed_salary_minor', 'currency', 'lesson40_minor'];

    /** Whether the caller may see and set teacher pay. */
    private function seesPay(): bool
    {
        return Gate::allows('teacher.set_pay');
    }

    private function redactPay(object $row): object
    {
        foreach (self::PAY_COLUMNS as $col) {
            $row->{$col} = null;
        }

        return $row;
    }

    /**
     * Refuse a write that sets pay without teacher.set_pay. On create, the "nothing chosen" shape
     * (hourly, zero, no per-student rates, no currency) is not a pay decision, so a supervisor can
     * add a teacher and leave the pay to the owner; on update, naming any pay field at all is one.
     *
     * @param  array<string, mixed>  $data
     */
    private function authorizePayWrite(array $data, bool $creating): void
    {
        $touches = $creating
            ? ((int) ($data['session_rate_minor'] ?? 0) !== 0
                || (int) ($data['fixed_salary_minor'] ?? 0) !== 0
                || ($data['student_rates'] ?? []) !== []
                || ($data['pay_type'] ?? Payroll::PAY_HOURLY) !== Payroll::PAY_HOURLY
                || ($data['currency'] ?? null) !== null
                || ($data['lesson40_minor'] ?? null) !== null)
            : array_intersect(array_keys($data), [...self::PAY_COLUMNS, 'student_rates']) !== [];

        if ($touches) {
            Gate::authorize('teacher.set_pay');
        }
    }

    /**
     * A 40-minute price is for the academies with `lesson40_price` only (Lingo, 2026-11-26): anywhere
     * else a lesson keeps its share of the hour, so a price is refused rather than stored unseen.
     *
     * @param  array<string, mixed>  $data
     */
    private function guardLesson40(array $data, string $academyId): void
    {
        if (($data['lesson40_minor'] ?? null) !== null && ! Entitlement::hasCapability($academyId, Payroll::LESSON40_CAPABILITY)) {
            throw ValidationException::withMessages([
                'lesson40_minor' => ['A 40-minute price is not available for this academy. / سعر حصة الـ40 دقيقة غير متاح لهذه الأكاديمية.'],
            ]);
        }
    }

    /** GET /api/teachers — server-driven DataTable. */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('teacher.read');
        $seesPay = $this->seesPay();

        $query = DB::table('teachers')->select([
            'id', 'user_id', 'full_name', 'phone', 'specialization',
            'session_rate_minor', 'pay_type', 'fixed_salary_minor', 'currency', 'lesson40_minor', 'timezone', 'availability',
            'payout_method', 'payout_handle', 'meeting_url', 'meeting_url_2',
            'is_active', 'deleted_at', 'created_at',
        ]);
        // Deleted for good (`roster_archive`): in no list, the archive included.
        $query->whereNull('teachers.removed_at');
        // The levels each teacher takes, in the academy's order (the roster's chips).
        $query->selectSub(self::levelsJson('teachers.id'), 'levels');
        // Who added each teacher — the list's "Done by" column and its filter.
        DoneBy::joinCreator($query, 'teacher', 'teacher.create', 'teachers.id', 'teachers.academy_id');
        $this->applyActiveScope($query, $request);

        $result = DataTable::paginate($query, $request, [
            'searchable' => ['full_name', 'phone', 'specialization'],
            // Sorting by rate would rank the teachers by pay even with the column redacted.
            'sortable' => array_filter([
                'name' => 'full_name',
                'rate' => $seesPay ? 'session_rate_minor' : null,
                'created_at' => 'created_at',
            ]),
            'filters' => [
                'currency' => fn ($q, $value) => $q->where('currency', strtoupper((string) $value)),
                'specialization' => fn ($q, $value) => $q->where('specialization', (string) $value),
                // The teachers who take this level. Not a uuid: no filter rather than a 500.
                'level' => fn ($q, $value) => Str::isUuid((string) $value)
                    ? $q->whereExists(fn ($e) => $e->selectRaw('1')->from('teacher_levels as tl')
                        ->whereColumn('tl.teacher_id', 'teachers.id')
                        ->where('tl.level_id', (string) $value))
                    : null,
                'added_by' => DoneBy::addedByFilter(),
            ],
            'defaultSort' => 'name',
        ]);

        // `availability` is a json column: the driver hands it back as a STRING, while every
        // consumer (the roster's weekly-hours column, the calendar's availability bands) types it
        // as AvailabilityWindow[]. show() has always decoded it; index() never did, so list
        // consumers silently iterated a string's characters — and threw outright the moment one
        // called an array method on it. Decode here so a single shape leaves this controller.
        $result['rows'] = $result['rows']->map(function (object $r) use ($seesPay): object {
            $r->availability = is_string($r->availability)
                ? (json_decode($r->availability, true) ?: [])
                : ($r->availability ?? []);
            $r->levels = self::decodeLevels($r->levels ?? null);

            return $seesPay ? $r : $this->redactPay($r);
        });

        return response()->json($result);
    }

    /** POST /api/teachers — create teacher (+ optional login: users row + user_roles(TEACHER)). */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('teacher.create');

        $academyId = $this->currentAcademyId();

        // Plan limit: BASIC caps teachers (AC-9.2). Enforced before any write.
        $this->enforceLimit($academyId, 'teachers', 'maxTeachers', 'teachers');

        $data = $this->validatePayload($request, creating: true);
        $this->authorizePayWrite($data, creating: true);
        $this->guardLesson40($data, $academyId);
        $payout = $this->resolvePayout($data, null) ?? ['payout_method' => null, 'payout_handle' => null];
        $meetingUrl = $this->cleanMeetingUrl($data['meeting_url'] ?? null);
        $meetingUrl2 = $this->cleanMeetingUrl($data['meeting_url_2'] ?? null);

        $teacherId = (string) Str::uuid();
        $userId = null;

        // Optional teacher login: a brand-new account for a brand-new teacher, always role TEACHER.
        // teacher.create_login (owner, manager, supervisor) — it cannot take over anyone's login.
        if (($data['create_login'] ?? false) === true) {
            Gate::authorize('teacher.create_login');
            $userId = $this->provisionLogin($academyId, $data['full_name'], strtolower((string) $data['email']), $data['password'] ?? null);
        }

        $payType = $data['pay_type'] ?? Payroll::PAY_HOURLY;
        $studentRates = $this->normalizeStudentRates($data['student_rates'] ?? []);
        // Checked before anything is written: a refused level must not leave a teacher behind.
        $levelIds = $this->normalizeLevelIds($data['level_ids'] ?? []);

        DB::table('teachers')->insert([
            'id' => $teacherId,
            'academy_id' => $academyId,
            'user_id' => $userId,
            'full_name' => $data['full_name'],
            'phone' => Phone::normalize($data['phone'] ?? null, 'phone'),
            'specialization' => $data['specialization'] ?? null,
            // A fixed-salary teacher has no per-lesson rate to give; 0 keeps the column honest.
            'session_rate_minor' => $data['session_rate_minor'] ?? 0,
            'pay_type' => $payType,
            'fixed_salary_minor' => $data['fixed_salary_minor'] ?? 0,
            'lesson40_minor' => $data['lesson40_minor'] ?? null,
            'currency' => strtoupper($data['currency'] ?? $this->academyDefaultCurrency($academyId)),
            'timezone' => $data['timezone'] ?? null,
            'availability' => json_encode($data['availability'] ?? []),
            'payout_method' => $payout['payout_method'],
            'payout_handle' => $payout['payout_handle'],
            'meeting_url' => $meetingUrl,
            'meeting_url_2' => $meetingUrl2,
            // Explicit offset: a naive Carbon bind lands hours off in a timestamptz.
            'join_tracking_since' => ($meetingUrl ?? $meetingUrl2) !== null ? now()->toIso8601String() : null,
            'is_active' => true,
        ]);

        $this->writeStudentRates($academyId, $teacherId, $studentRates);
        $this->writeLevels($academyId, $teacherId, $levelIds);

        Audit::log('teacher.create', 'teacher', $teacherId, $academyId, $this->ctx()->userId, $this->ctx()->role, after: [
            'full_name' => $data['full_name'],
            'pay_type' => $payType,
            'session_rate_minor' => $data['session_rate_minor'] ?? 0,
            'fixed_salary_minor' => $data['fixed_salary_minor'] ?? 0,
            'lesson40_minor' => $data['lesson40_minor'] ?? null,
            'student_rates' => $studentRates,
            'currency' => strtoupper($data['currency'] ?? $this->academyDefaultCurrency($academyId)),
            'has_login' => $userId !== null,
            'level_ids' => $levelIds,
        ]);

        // A salaried teacher is owed this month from today: open their statement now so they are on
        // payroll before their first lesson, not after it.
        app(Payroll::class)->syncFixedSalary($teacherId, $this->ctx()->userId, $this->ctx()->role);

        return response()->json(['teacherId' => $teacherId, 'userId' => $userId], 201);
    }

    /** GET /api/teachers/{id} — detail (rate, availability, current students). */
    public function show(Request $request, string $id): JsonResponse
    {
        $ctx = $this->ctx();

        $teacher = DB::table('teachers')->where('id', $id)->first();
        if ($teacher === null) {
            abort(404, 'Teacher not found.');
        }

        // Capability: full read, OR a teacher reading strictly their own record (§3.6).
        $canReadAll = $ctx->can('teacher.read');
        $ownsRecord = $ctx->can('teacher.read_own') && $teacher->user_id === $ctx->userId;
        if (! $canReadAll && ! $ownsRecord) {
            abort(403, 'You may only view your own teacher record.');
        }

        $teacher->availability = json_decode((string) $teacher->availability, true);
        $teacher->levels = self::decodeLevels(
            DB::table('teachers as t')->where('t.id', $id)->selectSub(self::levelsJson('t.id'), 'levels')->first()?->levels,
        );

        // Each current student carries the teacher's rate for them (null = the teacher's default).
        $students = DB::table('student_teacher_assignments as a')
            ->join('students as s', 's.id', '=', 'a.student_id')
            ->leftJoin('teacher_student_rates as r', function ($j) {
                $j->on('r.student_id', '=', 'a.student_id')->on('r.teacher_id', '=', 'a.teacher_id');
            })
            ->where('a.teacher_id', $id)
            ->whereNull('a.ended_at')
            ->whereNull('s.deleted_at')
            ->orderBy('s.full_name')
            ->get(['s.id', 's.full_name', 'a.started_at', 'r.rate_minor']);

        // Every rate on file, including students no longer assigned (a rate outlives the
        // assignment — see the teacher_pay_types migration) and students this teacher covers
        // without being their teacher of record.
        $currentIds = $students->pluck('id')->map(fn ($v) => (string) $v)->all();
        $studentRates = DB::table('teacher_student_rates as r')
            ->join('students as s', 's.id', '=', 'r.student_id')
            ->where('r.teacher_id', $id)
            ->orderBy('s.full_name')
            ->get(['r.student_id', 's.full_name', 'r.rate_minor'])
            ->map(fn (object $r): array => [
                'student_id' => (string) $r->student_id,
                'full_name' => $r->full_name,
                'rate_minor' => (int) $r->rate_minor,
                'is_current' => in_array((string) $r->student_id, $currentIds, true),
            ]);

        // Students this teacher has actually taught but no longer holds: their lessons are still on
        // the salary statements, so the pay editor must be able to price them (a teacher who lost
        // every student would otherwise have an empty list and a month to recalculate).
        $listed = [...$currentIds, ...$studentRates->pluck('student_id')->all()];
        $pastStudents = $this->seesPay()
            ? DB::table('payout_line_items as li')
                ->join('payouts as p', 'p.id', '=', 'li.payout_id')
                ->join('sessions as se', 'se.id', '=', 'li.session_id')
                ->join('students as s', 's.id', '=', 'se.student_id')
                ->where('p.teacher_id', $id)
                ->whereNotIn('s.id', $listed)
                ->distinct()
                ->orderBy('s.full_name')
                ->get(['s.id', 's.full_name'])
            : collect();

        // The teacher's linked sign-in login (optional). Surfaced so the detail page can show the
        // current email and let an owner set/change the account (see updateLogin).
        $login = ['has_login' => false, 'email' => null, 'is_active' => null];
        if ($teacher->user_id !== null) {
            $user = DB::table('users')->where('id', $teacher->user_id)->first(['email', 'is_active']);
            if ($user !== null) {
                $login = ['has_login' => true, 'email' => $user->email, 'is_active' => (bool) $user->is_active];
            }
        }

        // A teacher always sees their own pay; anyone else needs teacher.set_pay.
        if (! $ownsRecord && ! $this->seesPay()) {
            $teacher = $this->redactPay($teacher);
            $students = $students->map(function (object $s): object {
                $s->rate_minor = null;

                return $s;
            });
            $studentRates = collect();
        }

        return response()->json([
            'teacher' => $teacher,
            'students' => $students,
            'student_rates' => $studentRates,
            'past_students' => $pastStudents,
            'login' => $login,
        ]);
    }

    /**
     * PATCH /api/teachers/{id}/login — set or change a teacher's sign-in login (email + password).
     *
     * A teacher's login is optional. When one does NOT exist yet, this provisions it (email +
     * password both required) — teacher.create_login, the same capability as creating a teacher
     * login on the create form. When one DOES exist, it updates the email and/or password directly
     * (at least one required, user.invite), mirroring the academy-owner editor.
     */
    public function updateLogin(Request $request, string $id): JsonResponse
    {
        Gate::authorize('teacher.update');

        $teacher = DB::table('teachers')->where('id', $id)->first();
        if ($teacher === null) {
            abort(404, 'Teacher not found.');
        }

        $academyId = $this->currentAcademyId();
        $creating = $teacher->user_id === null;
        $req = $creating ? 'required' : 'sometimes';

        $data = $request->validate([
            'email' => [$req, 'email', 'max:255'],
            'password' => [$req, 'string', 'min:8', 'max:255'],
        ]);

        if ($creating) {
            // A teacher with no sign-in yet gets their first one: the same authority as ticking
            // "create login" on the add-teacher form. Nobody uses this account yet, so it hands
            // over nothing — unlike re-issuing an existing one, below.
            Gate::authorize('teacher.create_login');

            $userId = $this->provisionLogin($academyId, (string) $teacher->full_name, strtolower((string) $data['email']), (string) $data['password']);
            DB::table('teachers')->where('id', $id)->update(['user_id' => $userId, 'updated_at' => now()]);

            Audit::log('teacher.login_created', 'teacher', $id, $academyId, $this->ctx()->userId, $this->ctx()->role, after: [
                'user_id' => $userId,
                'email' => strtolower((string) $data['email']),
            ]);

            return response()->json(['ok' => true, 'created' => true, 'changed' => ['email', 'password']], 201);
        }

        if (! array_key_exists('email', $data) && ! array_key_exists('password', $data)) {
            throw ValidationException::withMessages([
                'email' => ['Provide a new email or password to update. / أدخل بريدًا أو كلمة مرور جديدة للتحديث.'],
            ]);
        }

        // Re-issuing someone's credentials IS handing out a login, so it takes the same capability
        // as creating one. teacher.update alone let a SUPERVISOR — a role built to hold no login
        // authority at all — reset any teacher's password and sign in as them.
        Gate::authorize('user.invite');

        $update = [];
        $changed = [];
        if (array_key_exists('email', $data)) {
            $update['email'] = strtolower((string) $data['email']);
            $changed[] = 'email';
        }
        if (array_key_exists('password', $data)) {
            $update['password'] = Hash::make((string) $data['password']);
            $changed[] = 'password';
        }
        $update['updated_at'] = now();

        try {
            DB::table('users')->where('id', $teacher->user_id)->update($update);
        } catch (\Throwable $e) {
            if (($e->getCode() === '23505') || ($e->getPrevious() !== null && $e->getPrevious()->getCode() === '23505')) {
                throw ValidationException::withMessages(['email' => ['That email is already in use.']]);
            }
            throw $e;
        }

        Audit::log('user.update', 'user', (string) $teacher->user_id, $academyId, $this->ctx()->userId, $this->ctx()->role, after: [
            'changed' => $changed,
            'email' => $update['email'] ?? null,
        ]);

        return response()->json(['ok' => true, 'created' => false, 'changed' => $changed]);
    }

    /** PATCH /api/teachers/{id} — edit; a rate change is captured in the before/after audit. */
    public function update(Request $request, string $id): JsonResponse
    {
        // A pay-only edit (the Salary tab) is teacher.set_pay's alone — the accountant sets rates
        // without holding the power to rename or reschedule a teacher. Anything else on the
        // payload is the ordinary teacher.update; pay on top of it still needs set_pay below.
        $payKeys = [...self::PAY_COLUMNS, 'student_rates'];
        $payOnly = $request->keys() !== [] && array_diff($request->keys(), $payKeys) === [];
        Gate::authorize($payOnly ? 'teacher.set_pay' : 'teacher.update');

        $existing = DB::table('teachers')->where('id', $id)->first();
        if ($existing === null) {
            abort(404, 'Teacher not found.');
        }

        $data = $this->validatePayload($request, creating: false);
        $this->authorizePayWrite($data, creating: false);
        $this->guardLesson40($data, $this->currentAcademyId());
        // Checked before anything is written (a refused level must not leave half an edit behind).
        $newLevels = array_key_exists('level_ids', $data) ? $this->normalizeLevelIds($data['level_ids'] ?? []) : null;
        if (array_key_exists('phone', $data)) {
            $data['phone'] = Phone::normalize($data['phone'], 'phone');
        }
        if (array_key_exists('currency', $data) && $data['currency'] !== null) {
            $data['currency'] = strtoupper($data['currency']);
        }
        if (array_key_exists('meeting_url', $data)) {
            $data['meeting_url'] = $this->cleanMeetingUrl($data['meeting_url']);
        }
        if (array_key_exists('meeting_url_2', $data)) {
            $data['meeting_url_2'] = $this->cleanMeetingUrl($data['meeting_url_2']);
        }

        $before = [];
        $after = [];
        foreach (['full_name', 'phone', 'specialization', 'session_rate_minor', 'pay_type', 'fixed_salary_minor', 'lesson40_minor', 'currency', 'timezone', 'meeting_url', 'meeting_url_2'] as $col) {
            if (array_key_exists($col, $data) && (string) $data[$col] !== (string) $existing->{$col}) {
                $before[$col] = $existing->{$col};
                $after[$col] = $data[$col];
            }
        }
        if (array_key_exists('availability', $data)
            && json_encode($data['availability']) !== (string) $existing->availability) {
            $before['availability'] = json_decode((string) $existing->availability, true);
            $after['availability'] = json_encode($data['availability']);
        }

        // The destination and how to read it move together — see resolvePayout().
        $payout = $this->resolvePayout($data, $existing);
        if ($payout !== null) {
            foreach ($payout as $col => $value) {
                if ((string) $value !== (string) $existing->{$col}) {
                    $before[$col] = $existing->{$col};
                    $after[$col] = $value;
                }
            }
        }

        // Per-student rates: the payload is the WHOLE set (a student left out goes back to the
        // default rate), diffed against what is on file so the audit shows only what moved.
        if (array_key_exists('student_rates', $data)) {
            $academyId = $this->currentAcademyId();
            $newRates = $this->normalizeStudentRates($data['student_rates'] ?? []);
            $oldRates = DB::table('teacher_student_rates')
                ->where('teacher_id', $id)
                ->pluck('rate_minor', 'student_id')
                ->map(fn ($v) => (int) $v)
                ->all();
            ksort($oldRates);
            ksort($newRates);
            if ($oldRates !== $newRates) {
                $before['student_rates'] = $oldRates;
                $after['student_rates'] = $newRates;
                $this->writeStudentRates($academyId, $id, $newRates);
            }
        }

        // The levels: the payload is the WHOLE set, like the student rates.
        if ($newLevels !== null) {
            $oldLevels = DB::table('teacher_levels')->where('teacher_id', $id)->pluck('level_id')->map(fn ($v) => (string) $v)->sort()->values()->all();
            if ($oldLevels !== $newLevels) {
                $before['level_ids'] = $oldLevels;
                $after['level_ids'] = $newLevels;
                $this->writeLevels($this->currentAcademyId(), $id, $newLevels);
            }
        }

        if ($after === []) {
            return response()->json(['ok' => true, 'changed' => []]);
        }

        // The first link this teacher ever gets starts the punctuality clock. A later change or
        // removal leaves it alone — see the 2026_09_26 teacher_meeting_links migration.
        $extra = ['updated_at' => now()];
        if ((($after['meeting_url'] ?? null) !== null || ($after['meeting_url_2'] ?? null) !== null) && $existing->join_tracking_since === null) {
            $extra['join_tracking_since'] = now()->toIso8601String();
        }

        // `student_rates` and `level_ids` live in their own tables (written above) — everything else is a column.
        $columns = $after;
        unset($columns['student_rates'], $columns['level_ids']);
        DB::table('teachers')->where('id', $id)->update($columns + $extra);
        Audit::log('teacher.update', 'teacher', $id, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role, after: $after, before: $before);

        // A move onto, off or within a fixed salary lands on this month's statement right away;
        // lesson rates only reach lessons marked from now on (AC-4.5).
        if (array_intersect(array_keys($after), ['pay_type', 'fixed_salary_minor', 'currency']) !== []) {
            app(Payroll::class)->syncFixedSalary($id, $this->ctx()->userId, $this->ctx()->role);
        }

        // The one exception: lessons at zero because this teacher had no price yet. A teacher coming
        // off a fixed salary is not one of them: that salary was their pay.
        if (array_intersect(array_keys($after), ['session_rate_minor', 'student_rates', 'pay_type', 'lesson40_minor']) !== []
            && (int) $existing->session_rate_minor === 0
            && $existing->pay_type !== Payroll::PAY_FIXED) {
            $pricedBefore = $existing->pay_type === Payroll::PAY_PER_STUDENT
                ? ($before['student_rates'] ?? DB::table('teacher_student_rates')->where('teacher_id', $id)->pluck('rate_minor', 'student_id')->all())
                : [];
            app(Payroll::class)->priceUnpricedLessons(
                $id,
                array_map(strval(...), array_keys($pricedBefore)),
                (string) $this->ctx()->userId,
                $this->ctx()->role,
            );
        }

        return response()->json(['ok' => true, 'changed' => array_keys($after)]);
    }

    /** POST /api/teachers/{id}/deactivate — blocked while the teacher has active students. */
    public function deactivate(string $id): JsonResponse
    {
        Gate::authorize('teacher.deactivate');

        $teacher = DB::table('teachers')->where('id', $id)->whereNull('deleted_at')->first();
        if ($teacher === null) {
            abort(404, 'Teacher not found.');
        }

        // With the archive on, the refusal also counts groups and lessons to come, and says how many.
        if ($this->archives() && ($refused = $this->stillTeaching($id)) !== null) {
            return $refused;
        }

        $activeStudents = DB::table('student_teacher_assignments as a')
            ->join('students as s', 's.id', '=', 'a.student_id')
            ->where('a.teacher_id', $id)
            ->whereNull('a.ended_at')
            ->whereNull('s.deleted_at')
            ->count();
        if ($activeStudents > 0) {
            abort(422, 'Reassign this teacher\'s active students before deactivating them.');
        }

        // A deactivated teacher loses their sign-in as well: until now only the teachers row was
        // touched, so they kept a working login to the academy they had been removed from.
        DB::transaction(function () use ($id, $teacher): void {
            DB::table('teachers')->where('id', $id)->update([
                'is_active' => false,
                'deleted_at' => now(),
                'updated_at' => now(),
            ]);
            if ($teacher->user_id !== null) {
                DB::table('users')->where('id', $teacher->user_id)->update(['is_active' => false, 'updated_at' => now()]);
            }
        });
        Audit::log('teacher.deactivate', 'teacher', $id, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role, after: [
            'deleted_at' => now()->toIso8601String(),
            'login_disabled' => $teacher->user_id !== null,
        ]);

        return response()->json(['ok' => true]);
    }

    /** Archive and delete for good, kept apart (`roster_archive`, 2026-12-24 and 12-26). */
    private function archives(): bool
    {
        return Entitlement::hasCapability($this->currentAcademyId(), self::ARCHIVE_CAPABILITY);
    }

    /**
     * What a teacher still has ahead of them, as a refusal in words: running groups in their name and
     * lessons to come. Taking them off the list under those would leave a group with nobody to teach it.
     */
    private function stillTeaching(string $id): ?JsonResponse
    {
        $groups = DB::table('class_groups')->where('teacher_id', $id)->where('status', 'ACTIVE')->count();
        $upcoming = DB::table('sessions')->where('teacher_id', $id)->where('status', 'SCHEDULED')
            ->whereNull('hidden_at')->where('scheduled_at_utc', '>', now())->count()
            + DB::table('class_group_lessons')->where('teacher_id', $id)->where('status', 'SCHEDULED')
                ->where('scheduled_at_utc', '>', now())->count();
        $students = DB::table('student_teacher_assignments as a')->join('students as s', 's.id', '=', 'a.student_id')
            ->where('a.teacher_id', $id)->whereNull('a.ended_at')->whereNull('s.deleted_at')->count();

        return $groups + $upcoming + $students === 0 ? null : response()->json([
            'message' => 'This teacher still has groups, students or lessons to come. Move them to another teacher first.',
            'code' => 'teacher_still_teaching',
            'groups' => $groups,
            'students' => $students,
            'upcoming' => $upcoming,
        ], 422);
    }

    /**
     * POST /api/teachers/{id}/reactivate — back from the archive, sign-in included. Their old students
     * and groups are not handed back: somebody else teaches them now.
     */
    public function reactivate(string $id): JsonResponse
    {
        Gate::authorize('teacher.deactivate');
        abort_unless($this->archives(), 403, 'The archive is not available for this academy.');

        $teacher = DB::table('teachers')->where('id', $id)->whereNotNull('deleted_at')->whereNull('removed_at')->first();
        if ($teacher === null) {
            abort(404, 'Teacher not found in the archive.');
        }
        $this->enforceLimit($this->currentAcademyId(), 'teachers', 'maxTeachers', 'teachers');

        DB::transaction(function () use ($id, $teacher): void {
            DB::table('teachers')->where('id', $id)->update(['is_active' => true, 'deleted_at' => null, 'updated_at' => now()]);
            if ($teacher->user_id !== null) {
                DB::table('users')->where('id', $teacher->user_id)->update(['is_active' => true, 'updated_at' => now()]);
            }
        });
        Audit::log('teacher.reactivate', 'teacher', $id, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role, after: [
            'is_active' => true,
            'login_restored' => $teacher->user_id !== null,
        ]);

        return response()->json(['ok' => true]);
    }

    /**
     * Deleted for good where the archive is on: off every list and signed out, with the row and what
     * they taught kept — those lessons are the families' bills and the salaries already paid. One added
     * by mistake, with nothing behind it, goes entirely through the old path.
     */
    private function removeForGood(object $teacher): JsonResponse
    {
        $id = (string) $teacher->id;
        if ($teacher->removed_at !== null) {
            abort(404, 'Teacher not found.');
        }
        if (($refused = $this->stillTeaching($id)) !== null) {
            return $refused;
        }

        $email = DB::transaction(function () use ($id, $teacher): ?string {
            DB::table('teachers')->where('id', $id)->update([
                'is_active' => false,
                'deleted_at' => $teacher->deleted_at ?? now(),
                'removed_at' => now(),
                'updated_at' => now(),
            ]);

            return $teacher->user_id !== null ? $this->closeLoginForGood((string) $teacher->user_id) : null;
        });
        Audit::log('teacher.remove', 'teacher', $id, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role,
            after: ['removed_at' => now()->toIso8601String(), 'login_disabled' => $teacher->user_id !== null],
            before: ['full_name' => $teacher->full_name, 'archived' => $teacher->deleted_at !== null, 'email' => $email]);

        return response()->json(['ok' => true, 'kept' => true]);
    }

    /**
     * DELETE /api/teachers/{id} — PERMANENT hard delete. Removes the teacher and ALL of their
     * history in one cascade: schedule, sessions + lesson reports, payroll (payouts and their
     * lines/adjustments), student assignments, and performance reports. This is irreversible
     * and destroys financial/audit data — it is the explicit "remove from the system" action.
     *
     * Guardian invoices survive: line items that referenced a deleted session are detached
     * (session_id nulled) rather than removed, so billing totals stay intact. The teacher's
     * login is deleted too; if it ever wrote an append-only audit entry (which cannot be
     * unlinked under RLS) the account is disabled instead so audit attribution is preserved.
     *
     * Refused (422, `code`) when part of that history belongs to others as well: a group's lessons
     * are its students' attendance and their families' charges, and a student's package holds the
     * lessons taken off it. Such a teacher is taken off the list instead ({@see deactivate()}).
     */
    public function destroy(string $id): JsonResponse
    {
        Gate::authorize('teacher.deactivate');

        $teacher = DB::table('teachers')->where('id', $id)->first();
        if ($teacher === null) {
            abort(404, 'Teacher not found.');
        }

        if ($this->archives() && $this->hasHistory($id)) {
            return $this->removeForGood($teacher);
        }

        $leads = DB::table('class_groups')->where('teacher_id', $id)->where('status', 'ACTIVE')->count();
        $groupLessons = DB::table('class_group_lessons')
            ->where(fn ($q) => $q->where('teacher_id', $id)->orWhere('original_teacher_id', $id))->count();
        if ($leads > 0 || $groupLessons > 0) {
            return response()->json([
                'message' => 'This teacher has group lessons, which are the group\'s own record. Take them off the list instead.',
                'code' => 'teacher_has_group_lessons',
                'groups' => $leads,
                'lessons' => $groupLessons,
            ], 422);
        }

        $sessionIds = DB::table('sessions')->where('teacher_id', $id)->pluck('id')->all();
        $scheduleIds = DB::table('schedules')->where('teacher_id', $id)->pluck('id')->all();

        $removed = [
            'sessions' => count($sessionIds),
            'schedules' => count($scheduleIds),
            'payouts' => DB::table('payouts')->where('teacher_id', $id)->count(),
            'assignments' => DB::table('student_teacher_assignments')->where('teacher_id', $id)->count(),
            'reports' => DB::table('teacher_reports')->where('teacher_id', $id)->count(),
        ];

        $delete = function () use ($teacher, $id, $sessionIds, $scheduleIds): void {
            // Requests to cancel or free their lessons, asked by them or for a lesson of theirs.
            DB::table('session_cancellation_requests')
                ->where(fn ($q) => $q->where('teacher_id', $id)->orWhereIn('session_id', $sessionIds))->delete();
            if ($sessionIds !== []) {
                // Keep the guardian's invoice intact — just unlink the deleted session.
                DB::table('invoice_line_items')->whereIn('session_id', $sessionIds)->update(['session_id' => null]);
                DB::table('session_reports')->whereIn('session_id', $sessionIds)->delete();
                DB::table('payout_line_items')->whereIn('session_id', $sessionIds)->delete();
                // Report-overdue and attended-lesson alerts point at these sessions (no cascade).
                DB::table('notifications')->whereIn('session_id', $sessionIds)->delete();
                // Break the self-reference from any reschedule that points at these sessions.
                DB::table('sessions')->whereIn('original_session_id', $sessionIds)->update(['original_session_id' => null]);
            }

            // Payroll: cascades payout_line_items + payout_adjustments for this teacher.
            DB::table('payouts')->where('teacher_id', $id)->delete();

            DB::table('sessions')->where('teacher_id', $id)->delete();

            if ($scheduleIds !== []) {
                // Detach any stray (cross-teacher reschedule) session still pointing at this
                // teacher's schedule/slots before the schedule cascade removes the slots.
                $slotIds = DB::table('schedule_slots')->whereIn('schedule_id', $scheduleIds)->pluck('id')->all();
                if ($slotIds !== []) {
                    DB::table('sessions')->whereIn('slot_id', $slotIds)->update(['slot_id' => null]);
                }
                DB::table('sessions')->whereIn('schedule_id', $scheduleIds)->update(['schedule_id' => null]);
            }
            DB::table('schedules')->where('teacher_id', $id)->delete(); // cascades schedule_slots

            DB::table('student_teacher_assignments')->where('teacher_id', $id)->delete();
            DB::table('teacher_reports')->where('teacher_id', $id)->delete();
            DB::table('teachers')->where('id', $id)->delete();

            if ($teacher->user_id !== null) {
                DB::table('user_roles')->where('user_id', $teacher->user_id)->delete();
                try {
                    // Savepoint: a login that authored audit entries can't be hard-deleted
                    // (audit_log is append-only under RLS); fall back to disabling it.
                    DB::transaction(function () use ($teacher) {
                        DB::table('users')->where('id', $teacher->user_id)->delete();
                    });
                } catch (\Throwable) {
                    DB::table('users')->where('id', $teacher->user_id)->update([
                        'is_active' => false,
                        'updated_at' => now(),
                    ]);
                }
            }
        };

        try {
            DB::transaction($delete);
        } catch (QueryException $e) {
            // Something of someone else's still points at them (a package's lessons, a trial). It
            // stays, so they do: nothing was deleted.
            if ((string) $e->getCode() !== '23503') {
                throw $e;
            }
            if ($this->archives()) {
                return $this->removeForGood($teacher);
            }

            return response()->json([
                'message' => 'Other records still depend on this teacher. Take them off the list instead.',
                'code' => 'teacher_has_records',
            ], 422);
        }

        Audit::log('teacher.delete', 'teacher', $id, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role, before: [
            'full_name' => $teacher->full_name,
            'had_login' => $teacher->user_id !== null,
            'removed' => $removed,
        ]);

        return response()->json(['ok' => true]);
    }

    /** Whether anything at all is on file for this teacher: a lesson, a group, a student or a salary. */
    private function hasHistory(string $id): bool
    {
        return DB::table('sessions')->where('teacher_id', $id)->orWhere('original_teacher_id', $id)->exists()
            || DB::table('class_groups')->where('teacher_id', $id)->exists()
            || DB::table('class_group_lessons')->where('teacher_id', $id)->orWhere('original_teacher_id', $id)->exists()
            || DB::table('student_teacher_assignments')->where('teacher_id', $id)->exists()
            || DB::table('schedules')->where('teacher_id', $id)->exists()
            || DB::table('payouts')->where('teacher_id', $id)->exists()
            || DB::table('teacher_reports')->where('teacher_id', $id)->exists();
    }

    /**
     * Create a TEACHER login (users row + role) inside the current academy context. When the
     * owner supplies a password the teacher can sign in immediately with it; otherwise a random
     * one is set and the account waits on a set-password flow (parallel to owner provisioning).
     */
    private function provisionLogin(string $academyId, string $fullName, string $email, ?string $password = null): string
    {
        $userId = (string) Str::uuid();

        try {
            DB::table('users')->insert([
                'id' => $userId,
                'academy_id' => $academyId,
                'full_name' => $fullName,
                'email' => $email,
                'password' => Hash::make($password !== null && $password !== '' ? $password : Str::random(40)),
                'is_active' => true,
                'invited_at' => now(),
            ]);
        } catch (\Throwable $e) {
            if (($e->getCode() === '23505') || ($e->getPrevious() !== null && $e->getPrevious()->getCode() === '23505')) {
                throw ValidationException::withMessages(['email' => ['That email is already in use.']]);
            }
            throw $e;
        }

        DB::table('user_roles')->insert([
            'id' => (string) Str::uuid(),
            'user_id' => $userId,
            'academy_id' => $academyId,
            'role' => 'TEACHER',
        ]);

        Audit::log('user.invite', 'user', $userId, $academyId, $this->ctx()->userId, $this->ctx()->role, after: ['email' => $email]);
        Audit::log('role.assign', 'user_role', $userId, $academyId, $this->ctx()->userId, $this->ctx()->role, after: ['role' => 'TEACHER']);

        return $userId;
    }

    /**
     * Force the payout pair into the both-or-neither state the DB CHECK requires, so a half-filled
     * form comes back as a field error rather than a constraint violation.
     *
     * `$existing` is the current row on update (null when creating): a PATCH naming only one half
     * of the pair is resolved against what the teacher already has, not against nothing.
     *
     * @param  array<string,mixed>  $data
     * @return array{payout_method: string|null, payout_handle: string|null}|null null = untouched
     */
    private function resolvePayout(array $data, ?object $existing): ?array
    {
        return PayoutDestination::resolve($data, $existing);
    }

    /**
     * The wire's `[{student_id, rate_minor}]` as a `student_id => rate_minor` map, refusing any
     * student this academy does not have (RLS scopes the lookup, so another academy's student
     * reads as unknown too).
     *
     * @param  list<array{student_id: string, rate_minor: int}>  $rows
     * @return array<string, int>
     */
    private function normalizeStudentRates(array $rows): array
    {
        $rates = [];
        foreach ($rows as $row) {
            $rates[strtolower((string) $row['student_id'])] = (int) $row['rate_minor'];
        }

        if ($rates !== []) {
            $known = DB::table('students')->whereIn('id', array_keys($rates))->count();
            if ($known !== count($rates)) {
                throw ValidationException::withMessages([
                    'student_rates' => ['One of these students was not found. / أحد هؤلاء الطلاب غير موجود.'],
                ]);
            }
        }

        return $rates;
    }

    /**
     * Replace this teacher's per-student rates with `$rates` (a student absent from it goes back
     * to the teacher's default rate).
     *
     * @param  array<string, int>  $rates
     */
    private function writeStudentRates(string $academyId, string $teacherId, array $rates): void
    {
        DB::table('teacher_student_rates')
            ->where('teacher_id', $teacherId)
            ->when($rates !== [], fn ($q) => $q->whereNotIn('student_id', array_keys($rates)))
            ->delete();

        if ($rates === []) {
            return;
        }

        DB::table('teacher_student_rates')->upsert(
            array_map(fn (string $studentId, int $rate): array => [
                'academy_id' => $academyId,
                'teacher_id' => $teacherId,
                'student_id' => $studentId,
                'rate_minor' => $rate,
                'created_at' => now(),
                'updated_at' => now(),
            ], array_keys($rates), array_values($rates)),
            ['teacher_id', 'student_id'],
            ['rate_minor', 'updated_at'],
        );
    }

    /** An empty meeting-link field means "no link", never an empty string in the column. */
    private function cleanMeetingUrl(mixed $value): ?string
    {
        $url = trim((string) ($value ?? ''));

        return $url === '' ? null : $url;
    }

    /**
     * The levels a teacher takes as a json array of {id, name}, in the academy's order — a subquery
     * on the teacher id column given, so the list and the profile read them the same way.
     */
    private static function levelsJson(string $teacherIdColumn): Builder
    {
        return DB::table('teacher_levels as tl')
            ->join('academy_levels as al', 'al.id', '=', 'tl.level_id')
            ->whereColumn('tl.teacher_id', $teacherIdColumn)
            ->selectRaw("coalesce(json_agg(json_build_object('id', al.id, 'name', al.name, 'is_active', al.is_active) order by al.sort_order, al.name), '[]'::json)");
    }

    /** @return list<array{id:string,name:string,is_active:bool}> */
    private static function decodeLevels(mixed $raw): array
    {
        $rows = is_string($raw) ? (json_decode($raw, true) ?: []) : (is_array($raw) ? $raw : []);

        return array_values(array_map(fn (array $l): array => [
            'id' => (string) $l['id'],
            'name' => (string) $l['name'],
            'is_active' => (bool) ($l['is_active'] ?? true),
        ], $rows));
    }

    /**
     * The level ids sent, sorted, each one checked against this academy's list (RLS keeps another
     * academy's levels out of sight, so a foreign id reads as unknown).
     *
     * @param  array<int,mixed>|null  $ids
     * @return list<string>
     */
    private function normalizeLevelIds(?array $ids): array
    {
        $ids = array_values(array_unique(array_map('strval', $ids ?? [])));
        sort($ids);
        if ($ids === []) {
            return [];
        }
        $known = DB::table('academy_levels')->whereIn('id', $ids)->count();
        if ($known !== count($ids)) {
            throw ValidationException::withMessages([
                'level_ids' => 'Pick levels from the academy\'s list. / اختر المستويات من قائمة الأكاديمية.',
            ]);
        }

        return $ids;
    }

    /** @param  list<string>  $levelIds */
    private function writeLevels(string $academyId, string $teacherId, array $levelIds): void
    {
        DB::table('teacher_levels')->where('teacher_id', $teacherId)->delete();
        if ($levelIds === []) {
            return;
        }
        DB::table('teacher_levels')->insert(array_map(fn (string $levelId): array => [
            'academy_id' => $academyId,
            'teacher_id' => $teacherId,
            'level_id' => $levelId,
        ], $levelIds));
    }

    /** @return array<string,mixed> */
    private function validatePayload(Request $request, bool $creating): array
    {
        $req = $creating ? 'required' : 'sometimes';

        $rules = [
            'full_name' => [$req, 'string', 'max:255'],
            'phone' => ['nullable', 'string', 'max:32'],
            'specialization' => ['nullable', 'string', 'max:255'],
            // Not needed by a fixed-salary teacher — their lessons pay nothing individually.
            'session_rate_minor' => [$creating ? 'required_unless:pay_type,'.Payroll::PAY_FIXED : 'sometimes', 'integer', 'min:0'],
            'pay_type' => ['sometimes', Rule::in(Payroll::PAY_TYPES)],
            'fixed_salary_minor' => [$creating ? 'required_if:pay_type,'.Payroll::PAY_FIXED : 'sometimes', 'integer', 'min:0'],
            // A fixed price for a 40-minute lesson (`lesson40_price` academies only); null = two thirds of the hour.
            'lesson40_minor' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'student_rates' => ['sometimes', 'array', 'max:1000'],
            'student_rates.*.student_id' => ['required', 'uuid', 'distinct'],
            'student_rates.*.rate_minor' => ['required', 'integer', 'min:0'],
            'currency' => ['sometimes', 'nullable', 'string', 'size:3'],
            'timezone' => ['nullable', 'string', 'max:64'],
            'availability' => ['sometimes', 'array'],
            'availability.*.weekday' => ['required_with:availability', 'integer', 'between:0,6'],
            'availability.*.start_local' => ['required_with:availability', 'string', 'regex:/^\d{2}:\d{2}$/'],
            'availability.*.end_local' => ['required_with:availability', 'string', 'regex:/^\d{2}:\d{2}$/'],
            // Free text on purpose: a wallet is a mobile number, an InstaPay destination is an
            // address or a share link. Normalising one shape would corrupt the other.
            'payout_method' => ['sometimes', 'nullable', Rule::in(self::PAYOUT_METHODS)],
            'payout_handle' => ['sometimes', 'nullable', 'string', 'max:255'],
            // Any provider's room — Zoom, Meet, Teams… — as long as a browser can open it.
            'meeting_url' => ['sometimes', 'nullable', 'string', 'max:2048', 'url:http,https'],
            // A second room (Meet beside Zoom, say): the Enter button offers both.
            'meeting_url_2' => ['sometimes', 'nullable', 'string', 'max:2048', 'url:http,https'],
            // The levels this teacher takes — the WHOLE set; [] clears it.
            'level_ids' => ['sometimes', 'nullable', 'array', 'max:100'],
            'level_ids.*' => ['uuid', 'distinct'],
        ];

        if ($creating) {
            $rules['create_login'] = ['sometimes', 'boolean'];
            $rules['email'] = ['required_if:create_login,true', 'nullable', 'email', 'max:255'];
            $rules['password'] = ['required_if:create_login,true', 'nullable', 'string', 'min:8', 'max:255'];
        }

        return $request->validate($rules);
    }
}
