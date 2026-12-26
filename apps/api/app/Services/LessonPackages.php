<?php

declare(strict_types=1);

namespace App\Services;

use App\Payroll\PayoutHook;
use App\Support\Audit;
use App\Support\Entitlement;
use App\Support\LessonCount;
use App\Support\ShortToken;
use App\Support\StudentStatus;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * The lesson-package engine (docs/lesson-packages). Owns the *balance*: how many minutes a
 * student has bought, how many each lesson burns, when the block runs out and what that costs.
 *
 * It is the second billing mode, and it is mutually exclusive with the monthly one. A student
 * whose subscription reads price_basis = PER_PACKAGE never gets an AUTO monthly invoice line —
 * {@see Invoicing::onSessionBillable} delegates here instead. Two billing clocks running on one
 * student is a double-bill, so the exclusivity is the whole point, not a detail.
 *
 * Three invariants, all of them load-bearing:
 *
 *  1. MINUTES. Everything is an integer minute count. Hours exist only in labels.
 *
 *  2. A LESSON NEVER SPLITS. 90 minutes against a 30-minute balance does not put 30 on the old
 *     package and 60 on the new one. It overdraws: the package closes at −60 and those minutes
 *     are charged at the package's own snapshotted hourly rate, as one line, on one invoice.
 *     `lesson_package_credits.session_id` is UNIQUE, so this is enforced by the database and
 *     not merely by this class.
 *
 *  3. CONSUMPTION IS NEVER GATED ON PAYMENT. {@see consume()} cannot fail because a parent owes
 *     money — a teacher marking attendance must never be blocked by the accounts. An unpaid
 *     previous package raises a notification and shows up in the attention queue; it does not
 *     stop a lesson from being recorded.
 *
 * Everything runs inside the caller's tenant transaction (GUCs already set by
 * TenantContextMiddleware), so every write here is RLS-scoped to the student's academy.
 */
final class LessonPackages
{
    /** The subscription price basis that puts a student on package billing. */
    public const BASIS = 'PER_PACKAGE';

    /** Balance at or below this many minutes fires the "running low" alert. */
    private const DEFAULT_LOW_MINUTES = 60;

    // =========================================================================
    // Reads
    // =========================================================================

    /** True when this student is billed by package rather than by month. */
    public function isPackageStudent(string $studentId): bool
    {
        return $this->activeSubscriptionBasis($studentId) === self::BASIS;
    }

    /**
     * The student's open package in one scope: tied to a subject's teacher (`$teacherId`), or the
     * untied one (null) — "any of the student's lessons", which is every package an academy that
     * never ties one has. One open package per (student, scope); null when there is none.
     */
    public function activeFor(string $studentId, ?string $teacherId = null): ?object
    {
        return self::inScope(DB::table('lesson_packages')->where('student_id', $studentId)->where('status', 'ACTIVE'), $teacherId)
            ->first();
    }

    /** Any open package the student holds, in any scope. */
    public function anyActiveFor(string $studentId): ?object
    {
        return DB::table('lesson_packages')->where('student_id', $studentId)->where('status', 'ACTIVE')->orderBy('sequence_no')->first();
    }

    /**
     * The student's open package for one subject: its teacher AND its course, since a teacher can
     * teach a student two subjects. Untied (null teacher) has no course.
     */
    public function activeIn(string $studentId, ?string $teacherId, ?string $course): ?object
    {
        return self::inSubject(DB::table('lesson_packages')->where('student_id', $studentId)->where('status', 'ACTIVE'), $teacherId, $course)
            ->first();
    }

    /** A subject's name as it is compared: blocks and lessons may spell it with other spacing or case. */
    public static function courseKey(?string $course): string
    {
        return mb_strtolower(trim((string) $course));
    }

    /** Narrow a lesson_packages query to one subject: {@see inScope()}, and its course when tied. */
    public static function inSubject($query, ?string $teacherId, ?string $course, string $prefix = '')
    {
        $query = self::inScope($query, $teacherId, $prefix.'teacher_id');

        return $teacherId === null ? $query : $query->whereRaw("lower(trim(coalesce({$prefix}course, ''))) = ?", [self::courseKey($course)]);
    }

    /**
     * The package a lesson draws from: the one tied to its teacher's subject, else the untied one.
     * The teacher is the TIMETABLE's (the student's teacher for that subject), so a substitute
     * taking a Maths lesson still spends Maths hours; a lesson with no timetable falls back to its
     * own teacher. With two subjects open under that teacher the lesson's own subject (from its
     * timetable slot) says which, and a lesson that names none goes on the older block.
     */
    public function forLesson(object $session): ?object
    {
        $teacherId = $this->lessonTeacher($session);
        if ($teacherId !== null) {
            $tied = DB::table('lesson_packages')
                ->where('student_id', $session->student_id)->where('status', 'ACTIVE')->where('teacher_id', $teacherId)
                ->orderBy('sequence_no')->get();
            if ($tied->isNotEmpty()) {
                $course = self::courseKey($session->course ?? null);

                return ($course !== '' ? $tied->first(fn ($p) => self::courseKey($p->course) === $course) : null) ?? $tied->first();
            }
        }

        return $this->activeFor((string) $session->student_id);
    }

    /** Whose subject a lesson is: its timetable's teacher, else its own. */
    public function lessonTeacher(object $session): ?string
    {
        $scheduleTeacher = isset($session->schedule_id) && $session->schedule_id !== null
            ? DB::table('schedules')->where('id', $session->schedule_id)->value('teacher_id')
            : null;
        // A substitute's lesson is still the replaced teacher's subject (sessions.original_teacher_id).
        $teacher = $scheduleTeacher ?? ($session->original_teacher_id ?? null) ?? ($session->teacher_id ?? null);

        return $teacher !== null ? (string) $teacher : null;
    }

    /** Narrow a lesson_packages query to one scope (`teacher_id`, or untied when null). */
    public static function inScope($query, ?string $teacherId, string $column = 'teacher_id')
    {
        return $teacherId === null ? $query->whereNull($column) : $query->where($column, $teacherId);
    }

    /**
     * Minutes still available on a package row: what they bought, plus anything carried over,
     * minus what has been burnt. Can be zero but is clamped, never negative — an overdraw is
     * recorded as `minutes_overdrawn`, which is a different fact from "balance".
     */
    public function remainingMinutes(object $package): int
    {
        $balance = (int) $package->minutes_total
            + (int) $package->carried_over_minutes
            - (int) $package->minutes_consumed;

        return max(0, $balance);
    }

    /**
     * The hourly rate a package student's lesson is billed at when no package carries it: the
     * student's most recent package's own snapshotted rate, in that currency.
     *
     * A student whose block ran out keeps coming, and those lessons are still bought on the terms
     * of the deal they were on. `subscriptions.price_minor` is NOT that deal — {@see
     * ensurePackageBilling()} deliberately never rewrites it once a student is on packages, so it
     * stays whatever the FIRST block implied. Pricing the gap from it billed lessons after a
     * re-priced second block at the first block's rate.
     *
     * Null when the student has no package in this currency (never sold one, or only in another
     * currency — §3.6, nothing is converted); the caller then falls back to the subscription rate.
     */
    public function lastPackageRate(string $studentId, string $currency): ?int
    {
        $rate = DB::table('lesson_packages')
            ->where('student_id', $studentId)
            ->whereIn('status', ['ACTIVE', 'COMPLETED'])
            ->where('currency', strtoupper($currency))
            ->orderByDesc('sequence_no')
            ->value('hourly_rate_minor');

        return $rate !== null ? (int) $rate : null;
    }

    // =========================================================================
    // Billing mode — the switch that used to live on the student's profile
    // =========================================================================

    /**
     * Put this student on package billing, creating a subscription if they have none.
     *
     * Selling someone a block of hours IS putting them on the hour clock, so {@see open()} calls
     * this rather than making the owner set it on the student's profile first. That two-step was
     * the single most confusing thing about the feature: the packages screen's student picker
     * only listed students who had already been flipped, so the step you had to do first was the
     * one you could not see from here.
     *
     * What it writes, and what it deliberately does not:
     *   - NO subscription → create one on PER_PACKAGE, priced at this package's derived hourly
     *     rate, in this package's currency, starting the day the package starts.
     *   - Subscription on another basis → flip `price_basis` IN PLACE (no new row: nothing keys
     *     off the subscription id, and churning it loses the student's start date for nothing),
     *     and adopt the derived hourly rate as their default. `sessions_per_month` is cleared —
     *     a monthly quota means nothing once the boundary is "N hours bought".
     *   - ALREADY on PER_PACKAGE → touch nothing. The running package carries its own snapshotted
     *     rate, so the subscription figure only prices the no-open-package fallback, and silently
     *     rewriting an agreed rate because one block was sold at a discount is worse than leaving
     *     it. The currency is never overwritten either: a package may be sold in another currency
     *     (§3.6) without that becoming the student's agreed one.
     *
     * @return array{switched:bool, created:bool, previous_basis:?string}
     */
    public function ensurePackageBilling(
        string $studentId,
        string $academyId,
        int $hourlyRateMinor,
        string $currency,
        string $startsOn,
        ?string $actorUserId,
        ?string $actorRole,
    ): array {
        $sub = DB::table('subscriptions')
            ->where('student_id', $studentId)
            ->where('status', 'ACTIVE')
            ->whereNull('deleted_at')
            ->orderByDesc('start_date')
            ->first();

        if ($sub !== null && (string) $sub->price_basis === self::BASIS) {
            return ['switched' => false, 'created' => false, 'previous_basis' => self::BASIS];
        }

        if ($sub === null) {
            $subId = (string) Str::uuid();
            DB::table('subscriptions')->insert([
                'id' => $subId,
                'academy_id' => $academyId,
                'student_id' => $studentId,
                'plan_label' => 'Package billing',
                'sessions_per_month' => null,
                'price_minor' => $hourlyRateMinor,
                'currency' => strtoupper($currency),
                'price_basis' => self::BASIS,
                'status' => 'ACTIVE',
                'start_date' => $startsOn,
            ]);

            Audit::log('subscription.set', 'subscription', $subId, $academyId, $actorUserId, $actorRole, after: [
                'price_basis' => self::BASIS,
                'price_minor' => $hourlyRateMinor,
                'currency' => strtoupper($currency),
                'reason' => 'package_opened',
            ]);

            return ['switched' => true, 'created' => true, 'previous_basis' => null];
        }

        $previous = (string) $sub->price_basis;

        DB::table('subscriptions')->where('id', $sub->id)->update([
            'price_basis' => self::BASIS,
            'price_minor' => $hourlyRateMinor,
            'sessions_per_month' => null,
            'updated_at' => now(),
        ]);

        Audit::log('subscription.moved_to_packages', 'subscription', (string) $sub->id, $academyId, $actorUserId, $actorRole,
            before: ['price_basis' => $previous, 'price_minor' => (int) $sub->price_minor, 'sessions_per_month' => $sub->sessions_per_month],
            after: ['price_basis' => self::BASIS, 'price_minor' => $hourlyRateMinor, 'sessions_per_month' => null],
        );

        return ['switched' => true, 'created' => false, 'previous_basis' => $previous];
    }

    /**
     * Put this student back on the monthly clock.
     *
     * Offered when a package is closed, because that is the moment an owner actually decides the
     * student is done buying blocks — and it is the one way back, so that every billing-mode
     * decision stays on the packages screen. Refuses while a package is still open: a PER_HOUR
     * student with a live balance would bill monthly AND hold hours, which is the double-bill the
     * two modes exist to prevent.
     *
     * The package's own derived rate stays as their hourly price — it is the last rate anyone
     * agreed with this family, and inventing a different one here would be a silent re-price.
     *
     * @return bool True when the student moved, false when they were not on package billing.
     */
    public function returnToMonthly(string $studentId, string $academyId, ?string $actorUserId, ?string $actorRole): bool
    {
        if ($this->anyActiveFor($studentId) !== null) {
            throw ValidationException::withMessages([
                'student_id' => ['Close the open package before returning this student to monthly billing. / أغلق الباقة المفتوحة قبل إعادة الطالب إلى الفوترة الشهرية.'],
            ]);
        }

        $sub = DB::table('subscriptions')
            ->where('student_id', $studentId)
            ->where('status', 'ACTIVE')
            ->whereNull('deleted_at')
            ->orderByDesc('start_date')
            ->first();

        if ($sub === null || (string) $sub->price_basis !== self::BASIS) {
            return false;
        }

        DB::table('subscriptions')->where('id', $sub->id)->update([
            'price_basis' => 'PER_HOUR',
            'updated_at' => now(),
        ]);

        Audit::log('subscription.left_packages', 'subscription', (string) $sub->id, $academyId, $actorUserId, $actorRole,
            before: ['price_basis' => self::BASIS],
            after: ['price_basis' => 'PER_HOUR'],
        );

        return true;
    }

    // =========================================================================
    // Consumption — driven by the attendance outcome, via Invoicing
    // =========================================================================

    /**
     * A lesson became billable to a package student → burn its full duration.
     *
     * Returns TRUE when the package engine has taken responsibility for this lesson, FALSE when
     * it has not and the caller must fall back to normal invoicing. The false case is deliberate
     * and important: a package student with no open package still had a lesson delivered, and
     * silently swallowing it would be lost revenue. The lesson bills by the hour on the student's
     * own monthly invoice, at {@see lastPackageRate()}, and the owner gets a NO_ACTIVE_PACKAGE
     * alert telling them to open the next block.
     */
    public function consume(object $session): bool
    {
        $studentId = (string) $session->student_id;

        if (! $this->isPackageStudent($studentId)) {
            return false;
        }

        $package = $this->forLesson($session);

        if ($package === null) {
            // Anchored to the block that ran out, not to the student. The dedupe index allows one
            // alert per (subject, type), so a student-anchored alert fired once in the student's
            // life: the second time they ran out of hours, nobody was told.
            $finished = $this->latestPackageFor($studentId);

            $this->notify(
                (string) $session->academy_id,
                'NO_ACTIVE_PACKAGE',
                $finished !== null ? (string) $finished->id : $studentId,
                [
                    'student_id' => $studentId,
                    'student_name' => $this->studentName($studentId),
                    'session_id' => (string) $session->id,
                    'package_id' => $finished !== null ? (string) $finished->id : null,
                    'label' => $finished !== null ? (string) $finished->label : null,
                ],
            );

            return false;
        }

        return $this->creditSession($package, $session);
    }

    /**
     * A curriculum centre sells lessons, so on a block sold in lessons a lesson is one lesson, however
     * long it ran (Ahmed, 2026-11-03): a family that bought 4 has 4, and neither a short lesson stretches
     * the block nor a long one eats two. Everywhere else a lesson burns its minutes. The teacher is paid
     * from the lesson's real length either way, so this is only about what the family's block counts.
     *
     * A Quran academy gets the same with `packages_in_lessons` (2026-11-15: minutes left blocks open on
     * a few stray minutes and a mistyped length closed them early). See {@see lessonsOn()}.
     */
    public static function countsLessons(object $package): bool
    {
        $length = self::lessonLength($package);

        return $length !== null && $length > 0 && self::lessonsOn((string) $package->academy_id);
    }

    /** The switch a Quran academy's blocks count lessons under; a centre always does. */
    public const LESSONS_CAPABILITY = 'packages_in_lessons';

    /** Whether this academy's blocks sold in lessons count lessons, not minutes. */
    public static function lessonsOn(string $academyId): bool
    {
        return Entitlement::hasCapability($academyId, 'centre')
            || Entitlement::hasCapability($academyId, self::LESSONS_CAPABILITY);
    }

    /**
     * What a lesson takes off a block counted in lessons. The last whole lesson takes any stray
     * remainder with it (a block of 200 minutes in 60s is 3 lessons), so the block ends on its last
     * lesson with nothing left over, and a remainder never turns into a free lesson or an overdraft.
     *
     * `$count` is how many lessons this one counts — 1, or 2 for a double lesson marked so on the
     * attendance popup (`sessions.package_lessons`). Whatever the block cannot cover is an overdraft
     * of whole lessons, as one lesson past the end is.
     */
    private function lessonTake(int $lessonMinutes, int $available, int $count = 1): int
    {
        // Lessons still on the block; a stray remainder rides with the last one.
        $left = $available <= 0 ? 0 : max(1, intdiv($available, $lessonMinutes));
        $covered = min($count, $left);
        $beyond = ($count - $covered) * $lessonMinutes;

        return ($covered === $left ? max(0, $available) : $covered * $lessonMinutes) + $beyond;
    }

    /**
     * A running block sold in hours, read again as lessons of `$lessonMinutes` — what it would show
     * had it counted lessons from its first day ({@see countsLessons()}). Reads only;
     * {@see convertToLessons()} writes it.
     *
     * How many lessons the block holds comes from what was sold: the label's "8 × 40" when it agrees
     * with the minutes sold, else the minutes sold over the lesson length, to the NEAREST lesson
     * (5.3 hours of 40-minute lessons is 8, not 7 and a stray 38 minutes). Minutes it took over from
     * the block before count only as whole lessons, rounding half down: in lessons that last lesson
     * finished the old block, so 20 stray minutes never cost the family a lesson (Alrayan, 2026-11-17).
     * The block's minutes are then restated as exactly that many lessons (`minutes_total_after`), and
     * the rate with them, so one lesson is the price over the lessons.
     *
     * Its lessons are replayed in date order, each taking one lesson (or what the popup marked).
     * With `$countStudentCancels`, the student's cancellations in the block's time that nothing
     * charged are counted too, in their place in that order (an academy where a lesson the student
     * cancels is a lesson taken). Whatever lands past the end is an overdraft of whole lessons.
     *
     * @return array{lesson_minutes: int, lessons_sold: int, lessons_by_minutes: ?int, lessons_used: int, cancels_counted: int, consumed_before: int, consumed_after: int, overdrawn_after: int, left_after: int, minutes_total_after: int, absorbed_after: int, hourly_rate_after: int, credits: list<array{id: ?string, session_id: string, minutes: int, overdrawn: int}>}
     */
    public function lessonReplay(object $package, int $lessonMinutes, bool $countStudentCancels = false): array
    {
        $carried = (int) $package->carried_over_minutes;
        $capacity = (int) $package->minutes_total + $carried;
        $terms = self::labelTerms($package);
        $byMinutes = max(1, (int) round($capacity / $lessonMinutes));
        // What the label says wins: "8 × 40", else a bare "16 حصة" (typed as 16 HOURS in the old
        // form, so its minutes would hold 24 lessons of 40), else the minutes over the length.
        $said = $terms === null ? self::labelLessonCount($package) : null;
        $lessonsSold = $terms !== null ? $terms['lessons'] : ($said ?? $byMinutes);
        $absorbed = $this->absorbedLessons($package, $lessonMinutes) * $lessonMinutes;
        $minutesTotal = max($lessonMinutes, $lessonsSold * $lessonMinutes - $carried);
        $available = $lessonsSold * $lessonMinutes - $absorbed;

        $events = DB::table('lesson_package_credits as c')
            ->join('sessions as se', 'se.id', '=', 'c.session_id')
            ->where('c.package_id', $package->id)
            ->get(['c.id', 'c.session_id', 'se.scheduled_at_utc', 'c.consumed_at', 'se.package_lessons'])
            ->map(fn ($r) => (object) ['id' => (string) $r->id, 'session_id' => (string) $r->session_id, 'at' => (string) $r->scheduled_at_utc, 'consumed_at' => (string) $r->consumed_at, 'package_lessons' => $r->package_lessons])
            ->all();
        $cancels = $countStudentCancels ? $this->uncountedStudentCancels($package) : [];
        foreach ($cancels as $cancel) {
            $events[] = (object) ['id' => null, 'session_id' => (string) $cancel->id, 'at' => (string) $cancel->scheduled_at_utc, 'consumed_at' => '', 'package_lessons' => $cancel->package_lessons];
        }
        usort($events, fn (object $a, object $b) => [strtotime($a->at), $a->consumed_at] <=> [strtotime($b->at), $b->consumed_at]);

        $out = [];
        $used = 0;
        $over = 0;
        $lessons = 0;
        foreach ($events as $event) {
            $count = self::lessonCountOf($event);
            $take = $this->lessonTake($lessonMinutes, $available, $count);
            $beyond = max(0, $take - max(0, $available));
            $available -= $take;
            $used += $take;
            $over += $beyond;
            $lessons += $count;
            $out[] = ['id' => $event->id, 'session_id' => $event->session_id, 'minutes' => $take, 'overdrawn' => $beyond];
        }

        return [
            'lesson_minutes' => $lessonMinutes,
            'lessons_sold' => $lessonsSold,
            // Set when a bare count on the label overruled the minutes: what the minutes would hold.
            'lessons_by_minutes' => $said !== null && $said !== $byMinutes ? $byMinutes : null,
            'lessons_used' => $lessons,
            'cancels_counted' => count($cancels),
            'consumed_before' => (int) $package->minutes_consumed,
            'consumed_after' => $absorbed + $used,
            'overdrawn_after' => $over,
            'left_after' => $lessonsSold * $lessonMinutes - $absorbed - $used,
            'minutes_total_after' => $minutesTotal,
            'absorbed_after' => $absorbed,
            'hourly_rate_after' => $this->deriveHourlyRate((int) $package->price_minor, $lessonsSold * $lessonMinutes),
            'credits' => $out,
        ];
    }

    /**
     * The minutes a block took over from the one before, as whole lessons. They count as a lesson
     * only when both say so: the minutes are most of a lesson (half rounds down — 20 of 40 is none),
     * AND the old block really took more lessons than it sold. Minutes ran past an old block's end
     * mostly because its lessons were entered a little long, while it took exactly the lessons it was
     * sold (Alrayan, 2026-11-17: all eight such blocks) — in lessons, that last lesson finished the old
     * block, and it is not the new one's to pay for.
     */
    private function absorbedLessons(object $package, int $lessonMinutes): int
    {
        $byMinutes = (int) ceil((int) $package->absorbed_overdraft_minutes / $lessonMinutes - 0.5);
        if ($byMinutes <= 0) {
            return 0;
        }

        $old = DB::table('lesson_packages')->where('overdraft_absorbed_by', $package->id)->orderByDesc('sequence_no')->first();
        if ($old === null) {
            return $byMinutes;
        }

        $lessons = DB::table('lesson_package_credits as c')
            ->join('sessions as se', 'se.id', '=', 'c.session_id')
            ->where('c.package_id', $old->id)
            ->get(['se.duration_minutes', 'se.package_lessons']);
        $taken = (int) $lessons->sum(fn ($l) => self::lessonCountOf($l));
        // What the old block sold: its label, else its minutes over the length its lessons ran.
        $usual = (int) ($lessons->map(fn ($l) => (int) $l->duration_minutes)->countBy()->sortDesc()->keys()->first() ?? $lessonMinutes);
        $sold = self::labelTerms($old)['lessons'] ?? self::labelLessonCount($old)
            ?? max(1, (int) round(((int) $old->minutes_total + (int) $old->carried_over_minutes) / max(5, $usual)));

        return max(0, min($byMinutes, $taken - $sold));
    }

    /**
     * The student's cancellations in a running block's time that nothing charged: from its first
     * lesson (or its start, whichever is earlier) on — but never before the last lesson an EARLIER
     * block of theirs counted, because a cancellation in an older block's time is not this one's to
     * pay for. Same subject, not hidden, not on any block.
     *
     * @return list<object>
     */
    private function uncountedStudentCancels(object $package): array
    {
        $firstLesson = DB::table('lesson_package_credits as c')
            ->join('sessions as se', 'se.id', '=', 'c.session_id')
            ->where('c.package_id', $package->id)
            ->min('se.scheduled_at_utc');
        $from = Carbon::parse((string) $package->starts_on, 'UTC')->startOfDay();
        if ($firstLesson !== null && Carbon::parse((string) $firstLesson)->lt($from)) {
            $from = Carbon::parse((string) $firstLesson);
        }
        $earlierLast = DB::table('lesson_package_credits as c')
            ->join('lesson_packages as p', 'p.id', '=', 'c.package_id')
            ->join('sessions as se', 'se.id', '=', 'c.session_id')
            ->where('p.student_id', $package->student_id)
            ->where('p.sequence_no', '<', (int) $package->sequence_no)
            ->when($package->teacher_id !== null, fn ($q) => $q->where('p.teacher_id', $package->teacher_id))
            ->max('se.scheduled_at_utc');
        if ($earlierLast !== null && Carbon::parse((string) $earlierLast)->gt($from)) {
            // Strictly after it: one second on, since the bound below is inclusive.
            $from = Carbon::parse((string) $earlierLast)->addSecond();
        }

        return DB::table('sessions as se')
            ->where('se.student_id', $package->student_id)
            ->where('se.status', 'CANCELLED_BY_STUDENT')
            ->where('se.billed', false)
            ->whereNull('se.hidden_at')
            ->where('se.scheduled_at_utc', '>=', $from->toIso8601String())
            ->when($package->teacher_id !== null, fn ($q) => $q->where('se.teacher_id', $package->teacher_id))
            ->whereNotExists(fn ($q) => $q->from('lesson_package_credits as x')->whereColumn('x.session_id', 'se.id'))
            ->orderBy('se.scheduled_at_utc')
            ->get()
            ->all();
    }

    /**
     * Turn a running block sold in hours into one counted in lessons ({@see lessonReplay()}): its
     * lessons counted again, its minutes restated as whole lessons, and — with
     * `$countStudentCancels` — the student's uncharged cancellations in its time charged onto it
     * (`billed`, `bill_override` on the lesson; the teacher's pay is not touched). A block the
     * replay finds finished closes the way a block that runs out always does — and renews, if it
     * renews. Only an ACTIVE block still in hours; anything else is left alone (null).
     *
     * @return array<string, mixed>|null the replay that was written
     */
    public function convertToLessons(string $packageId, int $lessonMinutes, ?string $actorUserId, ?string $actorRole, bool $countStudentCancels = false): ?array
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->lockForUpdate()->first();
        if ($package === null || $package->status !== 'ACTIVE' || $package->lesson_minutes !== null) {
            return null;
        }

        $plan = $this->lessonReplay($package, $lessonMinutes, $countStudentCancels);
        $priced = (object) ['hourly_rate_minor' => $plan['hourly_rate_after']];
        foreach ($plan['credits'] as $credit) {
            if ($credit['id'] !== null) {
                DB::table('lesson_package_credits')->where('id', $credit['id'])->update([
                    'minutes' => $credit['minutes'],
                    'minutes_overdrawn' => $credit['overdrawn'],
                    'amount_minor' => $this->rateFor($priced, $credit['overdrawn']),
                ]);

                continue;
            }

            // A cancellation the student made, counted as a lesson taken.
            $session = DB::table('sessions')->where('id', $credit['session_id'])->first();
            DB::table('lesson_package_credits')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $package->academy_id,
                'package_id' => $package->id,
                'student_id' => $package->student_id,
                'session_id' => $credit['session_id'],
                'minutes' => $credit['minutes'],
                'minutes_overdrawn' => $credit['overdrawn'],
                'amount_minor' => $this->rateFor($priced, $credit['overdrawn']),
                'currency' => $package->currency,
                'description' => $this->creditDescription($session, (int) $session->duration_minutes, $credit['overdrawn']),
                'consumed_at' => now(),
                'created_at' => now(),
            ]);
            DB::table('sessions')->where('id', $credit['session_id'])->update([
                'billed' => true,
                'bill_override' => true,
                'updated_at' => now(),
            ]);
            Audit::log('session.student_cancel_counted', 'session', $credit['session_id'], (string) $package->academy_id, $actorUserId, $actorRole,
                before: ['billed' => false, 'bill_override' => $session->bill_override],
                after: ['billed' => true, 'bill_override' => true, 'package_id' => (string) $package->id]);
        }

        DB::table('lesson_packages')->where('id', $packageId)->update([
            'lesson_minutes' => $lessonMinutes,
            'minutes_total' => $plan['minutes_total_after'],
            'absorbed_overdraft_minutes' => $plan['absorbed_after'],
            'hourly_rate_minor' => $plan['hourly_rate_after'],
            'minutes_consumed' => $plan['consumed_after'],
            'minutes_overdrawn' => $plan['overdrawn_after'],
            'updated_at' => now(),
        ]);

        Audit::log('lesson_package.counted_in_lessons', 'lesson_package', $packageId, (string) $package->academy_id, $actorUserId, $actorRole,
            before: ['minutes_consumed' => $plan['consumed_before'], 'lesson_minutes' => null, 'minutes_total' => (int) $package->minutes_total,
                'absorbed_overdraft_minutes' => (int) $package->absorbed_overdraft_minutes, 'hourly_rate_minor' => (int) $package->hourly_rate_minor],
            after: ['lesson_minutes' => $lessonMinutes, 'minutes_consumed' => $plan['consumed_after'], 'minutes_overdrawn' => $plan['overdrawn_after'],
                'minutes_total' => $plan['minutes_total_after'], 'absorbed_overdraft_minutes' => $plan['absorbed_after'], 'hourly_rate_minor' => $plan['hourly_rate_after'],
                'lessons_sold' => $plan['lessons_sold'], 'lessons_used' => $plan['lessons_used'], 'cancels_counted' => $plan['cancels_counted']]);

        if ($plan['left_after'] <= 0) {
            $this->complete($packageId, 'EXHAUSTED', $actorUserId, $actorRole);
        }

        return $plan;
    }

    /**
     * A running block's books, read as lessons: each lesson on it counts one of `$lessonMinutes`.
     * For a block whose lessons were counted by their minutes, or whose length just changed. Only
     * what the block counts moves, never money. Returns the minutes it now has used.
     */
    public function recountLessons(string $packageId, int $lessonMinutes): int
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first(['absorbed_overdraft_minutes']);
        $lessons = $this->lessonsTaught($packageId);
        $consumed = $lessons * $lessonMinutes + (int) ($package->absorbed_overdraft_minutes ?? 0);

        DB::table('lesson_package_credits')->where('package_id', $packageId)->update([
            'minutes' => $lessonMinutes,
            'minutes_overdrawn' => 0,
            'amount_minor' => 0,
        ]);
        DB::table('lesson_packages')->where('id', $packageId)->update([
            'minutes_consumed' => $consumed,
            'minutes_overdrawn' => 0,
            'updated_at' => now(),
        ]);

        return $consumed;
    }

    /**
     * Burn one lesson out of ONE NAMED package — the single consumption rule set.
     *
     * Split out of {@see consume()} so a hand-made attachment ({@see attachSession()}) and the
     * automatic path can never drift apart: the overdraft arithmetic, the exhaustion close and
     * the low-balance warning live here and nowhere else. Only the GATES differ — automatic
     * consumption first asks whether the student is on package billing at all, while a manual
     * attach is the owner deliberately overriding exactly that question — and what happens to
     * the minutes afterwards is identical either way.
     */
    private function creditSession(object $package, object $session): bool
    {
        $studentId = (string) $session->student_id;

        $length = max(1, (int) $session->duration_minutes);
        $available = $this->remainingMinutes($package);
        $minutes = self::countsLessons($package)
            ? $this->lessonTake((int) $package->lesson_minutes, $available, self::lessonCountOf($session))
            : $length;

        // The whole lesson lands on THIS package. Whatever part of it exceeds the balance is an
        // overdraw, priced at the package's snapshotted hourly rate — never a second package.
        $overdrawn = max(0, $minutes - $available);
        $overdraftAmount = $this->rateFor($package, $overdrawn);

        $inserted = DB::table('lesson_package_credits')->insertOrIgnore([
            'id' => (string) Str::uuid(),
            'academy_id' => $session->academy_id,
            'package_id' => $package->id,
            'student_id' => $studentId,
            'session_id' => $session->id,
            'minutes' => $minutes,
            'minutes_overdrawn' => $overdrawn,
            'amount_minor' => $overdraftAmount,
            'currency' => $package->currency,
            'description' => $this->creditDescription($session, $length, $overdrawn),
            'consumed_at' => now(),
            'created_at' => now(),
        ]);

        if (! $inserted) {
            // Already recorded (concurrency backstop on the unique session_id) — nothing to do.
            return true;
        }

        DB::table('lesson_packages')->where('id', $package->id)->update([
            'minutes_consumed' => DB::raw("minutes_consumed + {$minutes}"),
            'minutes_overdrawn' => DB::raw("minutes_overdrawn + {$overdrawn}"),
            'updated_at' => now(),
        ]);

        Audit::log(
            'lesson_package.consumed',
            'lesson_package',
            (string) $package->id,
            (string) $session->academy_id,
            null,
            'SUPER_ADMIN',
            after: [
                'session_id' => (string) $session->id,
                'minutes' => $minutes,
                'minutes_overdrawn' => $overdrawn,
                'overdraft_minor' => $overdraftAmount,
            ],
        );

        $left = $available - $minutes;

        if ($left <= 0) {
            $this->complete((string) $package->id, 'EXHAUSTED', null, null);
        } elseif ($left <= max(self::DEFAULT_LOW_MINUTES, $minutes)) {
            // "Low" is measured against the lesson the student actually takes: the meaningful
            // moment is when the NEXT lesson of this size will overdraw, not some fixed number.
            $this->notify(
                (string) $session->academy_id,
                'PACKAGE_LOW',
                (string) $package->id,
                [
                    'package_id' => (string) $package->id,
                    'student_id' => $studentId,
                    'student_name' => $this->studentName($studentId),
                    'label' => (string) $package->label,
                    'minutes_left' => $left,
                    'lesson_minutes' => self::lessonLength($package),
                ],
            );
        }

        return true;
    }

    /**
     * A lesson stopped being billable (an outcome corrected before the money was settled) →
     * hand the minutes back.
     *
     * Refuses once the package has been closed AND its bill is no longer OPEN, mirroring the
     * closed-invoice immutability guard in AttendanceService: you cannot un-consume minutes a
     * parent has already been billed for. The throw rolls back the whole attendance change.
     */
    public function release(object $session): bool
    {
        $credit = DB::table('lesson_package_credits')
            ->where('session_id', $session->id)
            ->first();

        if ($credit === null) {
            return false;
        }

        $package = DB::table('lesson_packages')->where('id', $credit->package_id)->first();

        if ($package !== null && $package->status !== 'ACTIVE' && $this->packageIsSettled($package)) {
            throw ValidationException::withMessages([
                'status' => ["This lesson's package is already closed and billed, so it can no longer be changed. / باقة هذه الحصة مُقفلة وتمّت فوترتها ولا يمكن تعديلها."],
            ]);
        }

        DB::table('lesson_package_credits')->where('id', $credit->id)->delete();

        if ($package !== null) {
            $minutes = (int) $credit->minutes;
            $overdrawn = (int) $credit->minutes_overdrawn;

            // Giving minutes back re-opens a package that closed only because it ran out — but such
            // a package has usually renewed itself, and a student never holds two open blocks. A
            // renewal nobody has used yet is undone so this one can re-open; one already being
            // taught from stays, and this block takes its minutes back without re-opening.
            $reopen = $package->status === 'COMPLETED' && $package->closed_reason === 'EXHAUSTED';
            if ($reopen) {
                $next = $this->activeIn((string) $package->student_id, $package->teacher_id !== null ? (string) $package->teacher_id : null, $package->course);
                if ($next !== null && (string) $next->id !== (string) $package->id) {
                    if ((bool) $next->opened_automatically && (int) $next->minutes_consumed <= (int) $next->absorbed_overdraft_minutes) {
                        $this->cancel((string) $next->id, 'RENEWAL_UNDONE', null, null);
                        $package = DB::table('lesson_packages')->where('id', $package->id)->first();
                    } else {
                        $reopen = false;
                    }
                }
            }

            // The overdrawn slice of this lesson may already be sitting inside the next block.
            // Taking the lesson back takes that slice back out of it as well.
            if ($overdrawn > 0 && $package->overdraft_absorbed_by !== null) {
                DB::table('lesson_packages')->where('id', $package->overdraft_absorbed_by)->update([
                    'minutes_consumed' => DB::raw("greatest(0, minutes_consumed - least(absorbed_overdraft_minutes, {$overdrawn}))"),
                    'absorbed_overdraft_minutes' => DB::raw("greatest(0, absorbed_overdraft_minutes - {$overdrawn})"),
                    'updated_at' => now(),
                ]);
            }

            DB::table('lesson_packages')->where('id', $package->id)->update([
                'minutes_consumed' => DB::raw("greatest(0, minutes_consumed - {$minutes})"),
                'minutes_overdrawn' => DB::raw("greatest(0, minutes_overdrawn - {$overdrawn})"),
                'overdraft_absorbed_by' => (int) $package->minutes_overdrawn - $overdrawn > 0 ? $package->overdraft_absorbed_by : null,
                'status' => $reopen ? 'ACTIVE' : $package->status,
                'closed_at' => $reopen ? null : $package->closed_at,
                'closed_reason' => $reopen ? null : $package->closed_reason,
                'updated_at' => now(),
            ]);

            Audit::log(
                'lesson_package.released',
                'lesson_package',
                (string) $package->id,
                (string) $session->academy_id,
                null,
                'SUPER_ADMIN',
                after: ['session_id' => (string) $session->id, 'minutes' => $minutes],
            );
        }

        return true;
    }

    /**
     * What correcting a lesson's length does to the finished block it sits on. The preview and the
     * write share this one answer, so the owner confirms exactly what runs.
     *
     * A block that "ran out" because a lesson was recorded too long never really ran out (رند,
     * Alrayan, 2026-11-05: a 30-minute lesson entered as 60 ended the block and lessons went on to the
     * next one). So the books are put back as if the length had been right from the start: the next
     * block's lessons come back in date order until this one is full, a lesson that does not fit runs
     * over rather than splits, and if that empties the next block and this one still has room, it
     * re-opens and takes back what the false ending set off: an automatic renewal nobody has paid
     * towards, and a bill raised only because the block ended.
     *
     * Refused only where the money has already gone somewhere this cannot follow: a block closed by
     * hand (its bill and any settlement were worked out from what it had used then), and extra
     * minutes that are on a bill or that the next block cannot hold. A chain is left alone: with a
     * finished block in between, this one stays finished and the freed minutes go unused.
     *
     * `$wholeLessons` — a whole lesson leaves the block (a cancellation set to not count, a lesson
     * corrected or deleted from the package log: PackageLessonCounting), so lessons come back from the
     * next block even where blocks count lessons, and through a chain of finished blocks
     * ({@see chainedPlan()}). A length correction does not pass it: there a length moves only the
     * teacher's pay.
     *
     * @return array{blocker:?string, reopens:bool, renewal:?object, own_bill:?object, stays_closed:?string, absorbs_into:?object, moves:list<array{credit_id:string, session_id:?string, minutes:int, overdrawn:int}>, moved_from:?object, consumed_after:int, overdrawn_after:int, chain:?array}
     */
    public function finishedBlockPlan(object $package, int $consumedAfter, int $overdrawnAfter, bool $wholeLessons = false): array
    {
        $plan = [
            'blocker' => null, 'reopens' => false, 'renewal' => null, 'own_bill' => null, 'stays_closed' => null, 'absorbs_into' => null,
            'moves' => [], 'moved_from' => null, 'consumed_after' => $consumedAfter, 'overdrawn_after' => $overdrawnAfter, 'chain' => null,
        ];

        if ($package->status !== 'COMPLETED' || $package->closed_reason !== 'EXHAUSTED') {
            return ['blocker' => 'PACKAGE_CLOSED'] + $plan;
        }

        $growth = $overdrawnAfter - (int) $package->minutes_overdrawn;
        if ($growth !== 0 && $package->overdraft_invoice_id !== null) {
            return ['blocker' => 'PACKAGE_OVERDRAFT_SETTLED'] + $plan;
        }

        // Only the block right behind this one can take its minutes or be undone for it.
        $teacherId = $package->teacher_id !== null ? (string) $package->teacher_id : null;
        $later = self::inSubject(DB::table('lesson_packages'), $teacherId, $package->course)
            ->where('student_id', $package->student_id)
            ->where('status', '!=', 'CANCELLED')
            ->where('sequence_no', '>', $package->sequence_no)
            ->orderBy('sequence_no')
            ->get();
        $next = $later->count() === 1 && $later->first()->status === 'ACTIVE' ? $later->first() : null;

        if ($growth > 0) {
            if ($package->overdraft_absorbed_by !== null) {
                $holder = DB::table('lesson_packages')->where('id', $package->overdraft_absorbed_by)->first();
                if ($holder === null || $holder->status !== 'ACTIVE' || $this->remainingMinutes($holder) <= $growth) {
                    return ['blocker' => 'PACKAGE_OVERDRAFT_SETTLED'] + $plan;
                }
            } elseif ($next !== null && $this->remainingMinutes($next) > $overdrawnAfter) {
                $plan['absorbs_into'] = $next;
            }
        }

        $capacity = (int) $package->minutes_total + (int) $package->carried_over_minutes;

        // Still full, so it stays finished: only its overdraft moved.
        if ($consumedAfter >= $capacity) {
            return $plan;
        }

        if ($wholeLessons && $next === null && $later->isNotEmpty()) {
            $chained = $this->chainedPlan($package, $later->first(), $plan, $capacity, $consumedAfter);
            if ($chained !== null) {
                return $chained;
            }
        }

        if ($later->isNotEmpty() && ($next === null || (! $wholeLessons && self::countsLessons($next)))) {
            return ['stays_closed' => 'NEXT_BLOCK_RUNNING'] + $plan;
        }

        $nextOwn = 0;
        if ($next !== null) {
            $plan['moves'] = $this->lessonsToPullBack($next, $capacity - $consumedAfter);
            $plan['moved_from'] = $plan['moves'] !== [] ? $next : null;
            $moved = array_sum(array_column($plan['moves'], 'minutes'));
            $plan['consumed_after'] = $consumedAfter + $moved;
            $plan['overdrawn_after'] = max(0, $plan['consumed_after'] - $capacity);
            $nextOwn = (int) $next->minutes_consumed - $moved - (int) $next->absorbed_overdraft_minutes;

            // Full again: exactly where it would have ended. The next block carries the lesson that ran over.
            if ($plan['consumed_after'] >= $capacity) {
                $left = (int) $next->minutes_total + (int) $next->carried_over_minutes - (int) $next->minutes_consumed + $moved;
                if ($plan['overdrawn_after'] > 0 && $package->overdraft_absorbed_by === null && $left > $plan['overdrawn_after']) {
                    $plan['absorbs_into'] = $next;
                }

                return $plan;
            }
        }

        // Room left and nothing more to bring back: the next block has to go for this one to run again.
        $renewal = null;
        if ($next !== null) {
            if ($nextOwn > 0) {
                return ['stays_closed' => 'NEXT_BLOCK_RUNNING'] + $plan;
            }
            if (! (bool) $next->opened_automatically) {
                return ['stays_closed' => 'NEXT_BLOCK_BY_HAND'] + $plan;
            }
            $bill = $next->invoice_id !== null ? DB::table('invoices')->where('id', $next->invoice_id)->first() : null;
            if ($bill !== null && $this->billHasMoney($bill)) {
                return ['stays_closed' => 'NEXT_BLOCK_PAID'] + $plan;
            }
            $renewal = $next;
        }

        // Billed at the end: the ending just came undone, and the real one raises the bill again.
        $ownBill = null;
        if ($package->bill_timing === 'ON_COMPLETION' && $package->invoice_id !== null) {
            $bill = DB::table('invoices')->where('id', $package->invoice_id)->first();
            if ($bill !== null && $bill->status !== 'VOID') {
                if ($this->billHasMoney($bill)) {
                    return ['stays_closed' => 'OWN_BILL_PAID'] + $plan;
                }
                $ownBill = $bill;
            }
        }

        return ['reopens' => true, 'renewal' => $renewal, 'own_bill' => $ownBill] + $plan;
    }

    /**
     * A whole lesson left a block, and the block behind it finished too — a chain (#2 and #3 used
     * up, #4 running). Ahmed 2026-11-26: a lesson taken off an old block moves every block after it.
     * So the books go back as if the lesson had never counted: the block behind gives this one its
     * first lessons back until it is full again, which leaves that one short, so it takes the first
     * lessons of the block behind it in turn — down to the running block, which ends with that much
     * more left, or a finished last block that re-opens ({@see finishedBlockPlan()} at each step).
     *
     * Only where the lessons fit whole: a lesson that would run over, or an overdraft already on this
     * block, stops the chain here, and the block stays finished with its minutes free, as before.
     *
     * @param  array<string,mixed>  $plan
     * @return array<string,mixed>|null null when the chain cannot follow from here
     */
    private function chainedPlan(object $package, object $following, array $plan, int $capacity, int $consumedAfter): ?array
    {
        if ($following->status !== 'COMPLETED' || $following->closed_reason !== 'EXHAUSTED') {
            return null;
        }
        if ((int) $package->minutes_overdrawn !== 0 || $package->overdraft_absorbed_by !== null || (int) $following->absorbed_overdraft_minutes !== 0) {
            return null;
        }

        $moves = $this->lessonsToPullBack($following, $capacity - $consumedAfter);
        $moved = array_sum(array_column($moves, 'minutes'));
        if ($moves === [] || $consumedAfter + $moved !== $capacity) {
            return null; // a lesson would run over, or the block behind has too few to give
        }

        // The block behind, short by what it gave: the same question one step further down.
        $rest = $this->finishedBlockPlan($following, (int) $following->minutes_consumed - $moved, 0, wholeLessons: true);
        if ($rest['blocker'] !== null) {
            return null;
        }

        return ['moves' => $moves, 'moved_from' => $following, 'consumed_after' => $capacity, 'overdrawn_after' => 0, 'chain' => $rest] + $plan;
    }

    /**
     * Every block a {@see finishedBlockPlan()} touches, as the owner reads it before confirming: what
     * each had used and will have used, its state before and after, and the lessons it takes back or
     * gives back. `$usedBefore` is the first block's use before the lesson came off it.
     *
     * @param  array<string,mixed>  $plan
     * @return list<array<string,mixed>>
     */
    public function planBlocks(object $block, int $usedBefore, array $plan): array
    {
        $rows = [];
        $this->collectPlanBlocks($block, $usedBefore, $plan, 0, $rows);

        return $rows;
    }

    /**
     * @param  array<string,mixed>  $plan
     * @param  list<array<string,mixed>>  $rows
     */
    private function collectPlanBlocks(object $block, int $usedBefore, array $plan, int $gaveBack, array &$rows): void
    {
        $tookBack = count($plan['moves']);
        $voided = $plan['own_bill'] !== null
            ? ['amount_minor' => (int) $plan['own_bill']->total_minor, 'currency' => trim((string) $plan['own_bill']->currency)]
            : null;
        $rows[] = self::blockRow($block, $usedBefore, (int) $plan['consumed_after'], $plan['reopens'] ? 'ACTIVE' : (string) $block->status, $tookBack, $gaveBack, $voided)
            + ['stays_closed' => $plan['stays_closed']];

        $from = $plan['moved_from'];
        if ($plan['chain'] !== null && $from !== null) {
            $this->collectPlanBlocks($from, (int) $from->minutes_consumed, $plan['chain'], $tookBack, $rows);

            return;
        }

        // The running block behind it: the lessons it gave back, the overdraft it holds for this one.
        $behind = $from ?? $plan['renewal'];
        if ($behind === null) {
            return;
        }
        $moved = array_sum(array_column($plan['moves'], 'minutes'));
        $absorbed = 0;
        if ($block->overdraft_absorbed_by !== null && (string) $block->overdraft_absorbed_by === (string) $behind->id) {
            $absorbed = (int) $plan['overdrawn_after'] - (int) $block->minutes_overdrawn;
        } elseif ($plan['absorbs_into'] !== null && (string) $plan['absorbs_into']->id === (string) $behind->id) {
            $absorbed = (int) $plan['overdrawn_after'];
        }
        $undone = $plan['renewal'] !== null && (string) $plan['renewal']->id === (string) $behind->id;
        $bill = $undone && $behind->invoice_id !== null ? DB::table('invoices')->where('id', $behind->invoice_id)->first(['total_minor', 'currency', 'status']) : null;
        $rows[] = self::blockRow(
            $behind,
            (int) $behind->minutes_consumed,
            max(0, (int) $behind->minutes_consumed - $moved + $absorbed),
            $undone ? 'CANCELLED' : (string) $behind->status,
            0,
            $tookBack,
            $bill !== null && $bill->status !== 'VOID' ? ['amount_minor' => (int) $bill->total_minor, 'currency' => trim((string) $bill->currency)] : null,
        ) + ['stays_closed' => null];
    }

    /**
     * One block in a preview of what moves.
     *
     * @param  array{amount_minor:int, currency:string}|null  $billVoided
     * @return array<string,mixed>
     */
    public static function blockRow(object $block, int $usedBefore, int $usedAfter, string $statusAfter, int $tookBack, int $gaveBack, ?array $billVoided = null): array
    {
        return [
            'id' => (string) $block->id,
            'sequence_no' => (int) $block->sequence_no,
            'label' => (string) $block->label,
            'capacity' => (int) $block->minutes_total + (int) $block->carried_over_minutes,
            // Set only where the block counts lessons: the screen then says "7 of 8 lessons", else hours.
            'lesson_minutes' => self::countsLessons($block) ? self::lessonLength($block) : null,
            'counts_lessons' => self::countsLessons($block),
            'used_before' => $usedBefore,
            'used_after' => $usedAfter,
            'status_before' => (string) $block->status,
            'status_after' => $statusAfter,
            'took_back' => $tookBack,
            'gave_back' => $gaveBack,
            'bill_voided' => $billVoided,
        ];
    }

    /**
     * The next block's lessons that belong on the block before it, oldest first, until `$room` is
     * used. A whole lesson moves or none does, so the last may run over by `overdrawn`.
     *
     * @return list<array{credit_id:string, session_id:?string, minutes:int, overdrawn:int}>
     */
    private function lessonsToPullBack(object $next, int $room): array
    {
        $credits = DB::table('lesson_package_credits as c')
            ->leftJoin('sessions as s', 's.id', '=', 'c.session_id')
            ->where('c.package_id', $next->id)
            ->orderByRaw('s.scheduled_at_utc asc nulls last')
            ->orderBy('c.consumed_at')
            ->get(['c.id', 'c.session_id', 'c.minutes']);

        $moves = [];
        foreach ($credits as $credit) {
            if ($room <= 0) {
                break;
            }
            $minutes = (int) $credit->minutes;
            $moves[] = [
                'credit_id' => (string) $credit->id,
                'session_id' => $credit->session_id !== null ? (string) $credit->session_id : null,
                'minutes' => $minutes,
                'overdrawn' => max(0, $minutes - $room),
            ];
            $room -= $minutes;
        }

        return $moves;
    }

    /**
     * Carry out {@see finishedBlockPlan()}, once the corrected lesson's minutes are on the block and
     * the block carries the plan's final numbers.
     *
     * @param  array<string,mixed>  $plan
     */
    public function applyFinishedBlockPlan(object $package, array $plan, ?string $actorUserId, ?string $actorRole): void
    {
        $id = (string) $package->id;
        $academyId = (string) $package->academy_id;
        $overdrawnAfter = (int) $plan['overdrawn_after'];

        if ($plan['moves'] !== []) {
            $this->pullLessonsBack($package, $plan['moved_from'], $plan['moves'], $actorUserId, $actorRole);
        }

        if ($plan['renewal'] !== null) {
            $this->cancel((string) $plan['renewal']->id, 'RENEWAL_UNDONE', $actorUserId, $actorRole, voidClosedBill: true);
        }

        // cancel() has just let go of anything the renewal had absorbed from this block.
        $holderId = DB::table('lesson_packages')->where('id', $id)->value('overdraft_absorbed_by');
        if ($holderId !== null) {
            $this->moveAbsorbed((string) $holderId, $overdrawnAfter - (int) $package->minutes_overdrawn);
        } elseif ($plan['absorbs_into'] !== null) {
            $holderId = (string) $plan['absorbs_into']->id;
            $this->moveAbsorbed($holderId, $overdrawnAfter);
        }

        $changes = ['overdraft_absorbed_by' => $overdrawnAfter > 0 ? $holderId : null, 'updated_at' => now()];

        if ($plan['own_bill'] !== null) {
            $billId = (string) $plan['own_bill']->id;
            DB::table('invoices')->where('id', $billId)->update(['status' => 'VOID', 'updated_at' => now()]);
            DB::table('lesson_packages')->where('overdraft_invoice_id', $billId)->update(['overdraft_invoice_id' => null, 'updated_at' => now()]);
            $changes['invoice_id'] = null;
            Audit::log('invoice.voided', 'invoice', $billId, $academyId, $actorUserId, $actorRole,
                after: ['status' => 'VOID', 'reason' => 'PACKAGE_REOPENED'],
                before: ['status' => (string) $plan['own_bill']->status, 'total_minor' => (int) $plan['own_bill']->total_minor]);
        }

        if ($plan['reopens']) {
            $changes += ['status' => 'ACTIVE', 'closed_at' => null, 'closed_reason' => null, 'renewal_held_at' => null];
        }

        DB::table('lesson_packages')->where('id', $id)->update($changes);

        if ($plan['reopens']) {
            // These are one per block for good: left behind, its real ending would tell nobody.
            DB::table('notifications')->where('subject_id', $id)->whereIn('type', ['PACKAGE_COMPLETED', 'NO_ACTIVE_PACKAGE'])->delete();
            Audit::log('lesson_package.reopened', 'lesson_package', $id, $academyId, $actorUserId, $actorRole,
                after: [
                    'status' => 'ACTIVE',
                    'renewal_undone' => $plan['renewal'] !== null ? (string) $plan['renewal']->id : null,
                    'bill_voided' => $plan['own_bill'] !== null ? (string) $plan['own_bill']->id : null,
                ],
                before: ['status' => (string) $package->status, 'closed_reason' => $package->closed_reason]);
        } else {
            // Staying closed with minutes free on a bill paid up front: same question as closing it early.
            app(PackageSettlement::class)->markIfOwed($id);
        }

        // A chain: the block that gave its first lessons back now takes the next block's, and so on.
        if (($plan['chain'] ?? null) !== null) {
            $following = $plan['moved_from'];
            DB::table('lesson_packages')->where('id', $following->id)->update([
                'minutes_consumed' => (int) $plan['chain']['consumed_after'],
                'minutes_overdrawn' => (int) $plan['chain']['overdrawn_after'],
                'updated_at' => now(),
            ]);
            $this->applyFinishedBlockPlan($following, $plan['chain'], $actorUserId, $actorRole);
        }
    }

    /** Put these lessons on the block before the one they sit on. The teacher's pay never moves: it follows the lesson. */
    private function pullLessonsBack(object $package, object $from, array $moves, ?string $actorUserId, ?string $actorRole): void
    {
        foreach ($moves as $move) {
            $changes = ['package_id' => $package->id, 'minutes_overdrawn' => $move['overdrawn'], 'amount_minor' => $this->rateFor($package, $move['overdrawn'])];
            $session = $move['overdrawn'] > 0 && $move['session_id'] !== null ? DB::table('sessions')->where('id', $move['session_id'])->first() : null;
            if ($session !== null) {
                $changes['description'] = $this->creditDescription($session, max(1, (int) $session->duration_minutes), $move['overdrawn']);
            }
            DB::table('lesson_package_credits')->where('id', $move['credit_id'])->update($changes);
        }

        $minutes = array_sum(array_column($moves, 'minutes'));
        DB::table('lesson_packages')->where('id', $from->id)->update([
            'minutes_consumed' => DB::raw("greatest(0, minutes_consumed - {$minutes})"),
            'updated_at' => now(),
        ]);

        Audit::log('lesson_package.lessons_moved_back', 'lesson_package', (string) $package->id, (string) $package->academy_id, $actorUserId, $actorRole,
            after: ['from_package_id' => (string) $from->id, 'session_ids' => array_column($moves, 'session_id'), 'minutes' => $minutes]);
    }

    /**
     * A block counted in lessons takes its lessons again in date order, after a lesson moved onto or
     * off it ({@see PackageLessonMove}): each takes one lesson (a double two, the last any stray
     * remainder), exactly as consumption would have. Returns the minutes it has used.
     */
    public function restackLessons(string $packageId): int
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first();
        $lessonMinutes = max(1, (int) $package->lesson_minutes);
        $absorbed = (int) $package->absorbed_overdraft_minutes;
        $available = (int) $package->minutes_total + (int) $package->carried_over_minutes - $absorbed;
        $consumed = $absorbed;
        $overdrawn = 0;

        $credits = DB::table('lesson_package_credits as c')
            ->join('sessions as s', 's.id', '=', 'c.session_id')
            ->where('c.package_id', $packageId)
            ->orderBy('s.scheduled_at_utc')->orderBy('c.consumed_at')->orderBy('c.id')
            ->get(['c.id', 's.package_lessons']);

        foreach ($credits as $credit) {
            $take = $this->lessonTake($lessonMinutes, $available, max(1, (int) ($credit->package_lessons ?? 1)));
            $over = max(0, $take - max(0, $available));
            DB::table('lesson_package_credits')->where('id', $credit->id)->update([
                'minutes' => $take,
                'minutes_overdrawn' => $over,
                'amount_minor' => $this->rateFor($package, $over),
                'currency' => $package->currency,
            ]);
            $available -= $take;
            $consumed += $take;
            $overdrawn += $over;
        }

        DB::table('lesson_packages')->where('id', $packageId)->update([
            'minutes_consumed' => $consumed,
            'minutes_overdrawn' => $overdrawn,
            'updated_at' => now(),
        ]);

        return $consumed;
    }

    /**
     * A finished block sold `$lessons` lessons more (or fewer, negative) than it says, because a lesson
     * moved across its edge ({@see PackageLessonMove}): 9 × 40 typed for an 8-lesson block. The size,
     * the label's count and the bill line's words follow; the price does not — the money was agreed
     * (and is often paid), and a size typed wrong is the usual story.
     */
    public function resizeInLessons(object $package, int $lessons, ?string $actorUserId, ?string $actorRole): void
    {
        $lessonMinutes = (int) $package->lesson_minutes;
        $minutes = (int) $package->minutes_total + $lessons * $lessonMinutes;
        $stated = self::labelTerms($package)['lessons'] ?? self::labelLessonCount($package) ?? intdiv((int) $package->minutes_total, $lessonMinutes);
        $label = self::relabelLessons((string) $package->label, $stated, $stated + $lessons);

        if ($package->invoice_id !== null) {
            $this->renamePackageInvoiceLine((string) $package->invoice_id, $package, $label, $minutes, (int) $package->carried_over_minutes, $lessonMinutes, $actorUserId, $actorRole);
        }

        $after = [
            'minutes_total' => $minutes,
            'label' => $label,
            'hourly_rate_minor' => $this->deriveHourlyRate((int) $package->price_minor, $minutes),
        ];
        DB::table('lesson_packages')->where('id', $package->id)->update($after + ['updated_at' => now()]);

        Audit::log('lesson_package.edited', 'lesson_package', (string) $package->id, (string) $package->academy_id, $actorUserId, $actorRole,
            after: $after + ['mode' => 'LESSON_MOVED'],
            before: ['minutes_total' => (int) $package->minutes_total, 'label' => (string) $package->label, 'hourly_rate_minor' => (int) $package->hourly_rate_minor]);
    }

    /**
     * The label's lesson count from `$from` to `$to` — "9 × 40" → "8 × 40", "٩ حصص" → "٨ حصص", in the
     * digits it was written in. A label that does not state `$from` is left as it is.
     */
    public static function relabelLessons(string $label, int $from, int $to): string
    {
        $digits = '[0-9٠-٩]+';
        foreach ([
            "/({$digits})(\s*(?:حصص|حصة|حصه|lessons?)?\s*[×xX*]\s*{$digits})/u",
            "/({$digits})(\s*(?:حصص|حصة|حصه|lessons?))/u",
        ] as $pattern) {
            if (preg_match($pattern, $label, $m) !== 1) {
                continue;
            }
            $ascii = strtr($m[1], self::ARABIC_DIGITS);
            if ((int) $ascii !== $from) {
                return $label;
            }
            $number = $ascii === $m[1] ? (string) $to : strtr((string) $to, array_flip(self::ARABIC_DIGITS));

            return (string) preg_replace_callback($pattern, fn (array $hit): string => $number.$hit[2], $label, 1);
        }

        return $label;
    }

    /** Move the next block's share of a finished block's overdraft, by a signed number of minutes. */
    private function moveAbsorbed(string $holderId, int $minutes): void
    {
        $holder = DB::table('lesson_packages')->where('id', $holderId)->first();
        if ($holder === null) {
            return;
        }

        $minutes = max(-(int) $holder->absorbed_overdraft_minutes, $minutes);
        if ($minutes === 0) {
            return;
        }

        DB::table('lesson_packages')->where('id', $holderId)->update([
            'minutes_consumed' => max(0, (int) $holder->minutes_consumed + $minutes),
            'absorbed_overdraft_minutes' => (int) $holder->absorbed_overdraft_minutes + $minutes,
            'updated_at' => now(),
        ]);
    }

    // =========================================================================
    // Manual control — the owner moving lessons on and off a package by hand
    // =========================================================================

    /**
     * Put an already-taught lesson onto THIS package by hand.
     *
     * The automatic path only ever credits the student's *active* package, and only while their
     * subscription says PER_PACKAGE. Both of those are the right default and both are wrong at
     * least once per academy: a lesson taught before the block was sold, a lesson that landed on
     * the wrong sibling, a student moved onto package billing halfway through a month. This is
     * that correction, and it is deliberately an explicit act rather than a rule — the owner is
     * naming the package, so no gate about billing mode applies.
     *
     * The lesson must still be one that HAPPENED (a scheduled lesson has no minutes to give) and
     * must not already be on a package — {@see lesson_package_credits.session_id} is unique, and
     * this refuses loudly rather than letting insertOrIgnore swallow a double-attach. Any invoice
     * line the lesson was carrying is removed first: a lesson is billed by the package or by the
     * invoice, never by both, which is the whole reason the two modes are exclusive.
     *
     * @return array{minutes:int, minutes_overdrawn:int, invoice_id:?string}
     */
    public function attachSession(string $packageId, string $sessionId, ?string $actorUserId, ?string $actorRole): array
    {
        return DB::transaction(function () use ($packageId, $sessionId, $actorUserId, $actorRole): array {
            $package = DB::table('lesson_packages')->where('id', $packageId)->lockForUpdate()->first();

            if ($package === null) {
                throw ValidationException::withMessages([
                    'package_id' => ['Package not found. / الباقة غير موجودة.'],
                ]);
            }

            if ($package->status !== 'ACTIVE') {
                throw ValidationException::withMessages([
                    'package_id' => ['Only an open package can take another lesson. / لا يمكن إضافة حصة إلا إلى باقة مفتوحة.'],
                ]);
            }

            $session = DB::table('sessions')->where('id', $sessionId)->first();

            if ($session === null || (string) $session->academy_id !== (string) $package->academy_id) {
                throw ValidationException::withMessages([
                    'session_id' => ['Lesson not found. / الحصة غير موجودة.'],
                ]);
            }

            if ((string) $session->student_id !== (string) $package->student_id) {
                throw ValidationException::withMessages([
                    'session_id' => ['That lesson belongs to a different student. / هذه الحصة تخص طالبًا آخر.'],
                ]);
            }

            if ((string) $session->status !== 'ATTENDED') {
                throw ValidationException::withMessages([
                    'session_id' => ['Only an attended lesson consumes hours. / لا تُحتسب الساعات إلا لحصة تم حضورها.'],
                ]);
            }

            $existing = DB::table('lesson_package_credits')->where('session_id', $sessionId)->first();

            if ($existing !== null) {
                throw ValidationException::withMessages([
                    'session_id' => ['That lesson is already on a package. / هذه الحصة مُضافة إلى باقة بالفعل.'],
                ]);
            }

            // A lesson is billed by the package OR by the invoice, never by both. Drop the line
            // and recompute the invoice from what is left, rather than subtracting blindly —
            // safe under retries and it preserves a sibling's lines on a shared invoice.
            $line = DB::table('invoice_line_items as li')
                ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
                ->where('li.session_id', $sessionId)
                ->first(['li.id', 'li.invoice_id', 'i.status as invoice_status']);

            $invoiceId = null;

            if ($line !== null) {
                $invoiceId = (string) $line->invoice_id;
                $standIn = null;

                if ((string) $line->invoice_status !== 'OPEN') {
                    $standIn = $this->reopenUnpaidBill($invoiceId, $actorUserId, $actorRole);
                    if ($standIn === null) {
                        throw ValidationException::withMessages([
                            'session_id' => ['That lesson is on a bill that has already been paid or settled, so it cannot move onto a package. / هذه الحصة على فاتورة تم دفعها أو تسويتها، لذا لا يمكن نقلها إلى باقة.'],
                        ]);
                    }
                    $invoiceId = $standIn;
                }

                DB::table('invoice_line_items')->where('id', $line->id)->delete();
                $this->resettleInvoice($invoiceId);
                app(Ledger::class)->afterLinesChanged($invoiceId);

                if ($standIn !== null) {
                    $invoiceId = $this->closeStandIn($standIn, (string) $package->academy_id, $actorUserId, $actorRole);
                }
            }

            $before = (int) $package->minutes_consumed;
            $this->creditSession($package, $session);
            $after = (int) DB::table('lesson_packages')->where('id', $packageId)->value('minutes_consumed');

            Audit::log(
                'lesson_package.lesson_attached',
                'lesson_package',
                $packageId,
                (string) $package->academy_id,
                $actorUserId,
                $actorRole,
                before: ['minutes_consumed' => $before],
                after: [
                    'session_id' => $sessionId,
                    'minutes_consumed' => $after,
                    'invoice_id' => $invoiceId,
                ],
            );

            $credit = DB::table('lesson_package_credits')->where('session_id', $sessionId)->first();

            return [
                'minutes' => (int) ($credit->minutes ?? 0),
                'minutes_overdrawn' => (int) ($credit->minutes_overdrawn ?? 0),
                'invoice_id' => $invoiceId,
            ];
        });
    }

    /**
     * Take a lesson back off this package.
     *
     * Two honest outcomes, and the caller must choose — silently picking either one would be a
     * money decision made behind the owner's back:
     *   - $rebill TRUE  → the lesson still happened, so it goes back onto the student's open
     *     invoice priced the ordinary way. This is the reversible one: {@see syncBackdatedLessons()}
     *     can pull it back in later, because that sweep looks for billed lessons with no credit.
     *   - $rebill FALSE → the lesson leaves the ledger entirely and nobody is charged for it.
     *     This is the "it was never this student's lesson" case (a shared record split between
     *     siblings, a mis-clicked attendance) and it stays out of the sync sweep precisely
     *     because it has no invoice line to be found by.
     *
     * The minutes come back through {@see release()}, which is also what an attendance reversal
     * uses — so a package re-opens if it had closed only because it ran out, and refuses if its
     * bill has already been settled.
     *
     * The teacher's pay is a separate, equally explicit choice. Taking a lesson off the package
     * only ever touched the student's side, so an owner dropping an extra lesson the teacher
     * should not have given saw the hours come back while the salary kept it. $payTeacher FALSE
     * reverses the payout line (refused once the statement is finalized, like any attendance
     * correction) and records the decision as `teacher_override = false`, so the classifier
     * agrees with the payout instead of contradicting it.
     *
     * @return array{minutes_returned:int, rebilled:bool, teacher_paid:bool}
     */
    public function detachCredit(string $packageId, string $creditId, bool $rebill, ?string $actorUserId, ?string $actorRole, bool $payTeacher = true): array
    {
        return DB::transaction(function () use ($packageId, $creditId, $rebill, $actorUserId, $actorRole, $payTeacher): array {
            $credit = DB::table('lesson_package_credits')
                ->where('id', $creditId)
                ->where('package_id', $packageId)
                ->first();

            if ($credit === null) {
                throw ValidationException::withMessages([
                    'credit_id' => ['That lesson is not on this package. / هذه الحصة ليست ضمن هذه الباقة.'],
                ]);
            }

            $session = DB::table('sessions')->where('id', $credit->session_id)->first();

            if ($session === null) {
                throw ValidationException::withMessages([
                    'credit_id' => ['Lesson not found. / الحصة غير موجودة.'],
                ]);
            }

            $minutes = (int) $credit->minutes;

            // release() owns the give-back arithmetic and the closed-and-billed guard.
            $this->release($session);

            if ($rebill) {
                // Bill it the ordinary way. The package path is switched OFF for this call or
                // consume() would simply put the lesson straight back where it came from.
                app(Invoicing::class)->onSessionBillable($session, allowPackage: false);
            }

            $wasPaid = (bool) $session->paid_to_teacher;
            if (! $payTeacher && $wasPaid) {
                app(PayoutHook::class)->onSessionUnattended($session);
                DB::table('sessions')->where('id', $session->id)->update([
                    'paid_to_teacher' => false,
                    'teacher_override' => false,
                    'updated_at' => now(),
                ]);
            }

            Audit::log(
                'lesson_package.lesson_detached',
                'lesson_package',
                $packageId,
                (string) $session->academy_id,
                $actorUserId,
                $actorRole,
                before: ['session_id' => (string) $session->id, 'minutes' => $minutes],
                after: ['rebilled' => $rebill, 'teacher_paid' => $payTeacher && $wasPaid],
            );

            return ['minutes_returned' => $minutes, 'rebilled' => $rebill, 'teacher_paid' => $payTeacher && $wasPaid];
        });
    }

    /** Recompute an invoice from the lines it still has. Never subtract a delta blindly. */
    private function resettleInvoice(string $invoiceId): void
    {
        $total = (int) DB::table('invoice_line_items')->where('invoice_id', $invoiceId)->sum('amount_minor');

        DB::table('invoices')->where('id', $invoiceId)->update([
            'subtotal_minor' => $total,
            'total_minor' => $total,
            'updated_at' => now(),
        ]);
    }

    /**
     * Let a month's bill that closed with nothing paid on it give lessons up to a package.
     *
     * A student moved onto a package with a start date in an earlier month (فتحية, Alrayan,
     * 2026-10-31: package from 18 Sep, entered after September's bill had closed) had those
     * lessons left behind, because the database freezes a closed bill's totals. A closed bill
     * nobody paid is still just a claim, so it is voided and every line moves, as is, onto an OPEN
     * stand-in for the same payer and month; the caller takes the package's lessons off that, and
     * {@see closeStandIn()} closes what is left.
     *
     * Money anywhere on it — paid, a receipt allocated, a line let go — and it stays exactly as it
     * is: null.
     */
    private function reopenUnpaidBill(string $invoiceId, ?string $actorUserId, ?string $actorRole): ?string
    {
        $bill = DB::table('invoices')->where('id', $invoiceId)->lockForUpdate()->first();

        if ($bill === null || (string) $bill->status !== 'CLOSED' || ! $this->isUnpaidBill($bill)) {
            return null;
        }

        $standIn = (string) Str::uuid();
        // MANUAL: the month's AUTO slot is the voided bill's for good (unique per payer and month),
        // and a MANUAL bill is never picked up by new lessons either.
        DB::table('invoices')->insert([
            'id' => $standIn,
            'academy_id' => $bill->academy_id,
            'kind' => 'MANUAL',
            'guardian_id' => $bill->guardian_id,
            'student_id' => $bill->student_id,
            'payer_name' => $bill->payer_name,
            'period_year' => $bill->period_year,
            'period_month' => $bill->period_month,
            'status' => 'OPEN',
            'currency' => $bill->currency,
            'subtotal_minor' => 0,
            'total_minor' => 0,
            'public_token' => ShortToken::make(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('invoice_line_items')->where('invoice_id', $invoiceId)->update(['invoice_id' => $standIn]);
        $this->resettleInvoice($standIn);
        DB::table('invoices')->where('id', $invoiceId)->update(['status' => 'VOID', 'updated_at' => now()]);

        Audit::log('invoice.voided', 'invoice', $invoiceId, (string) $bill->academy_id, $actorUserId, $actorRole,
            after: ['status' => 'VOID', 'reason' => 'LESSONS_MOVED_TO_PACKAGE', 'replaced_by' => $standIn],
            before: ['status' => 'CLOSED', 'total_minor' => (int) $bill->total_minor]);

        return $standIn;
    }

    /**
     * Whether a lesson on this bill can still move onto a package: the bill is OPEN, or it closed
     * with no money anywhere on it ({@see reopenUnpaidBill()}).
     */
    public function canReleaseLessons(string $invoiceId): bool
    {
        $bill = DB::table('invoices')->where('id', $invoiceId)->first();

        return $bill !== null && ((string) $bill->status === 'OPEN' || ((string) $bill->status === 'CLOSED' && $this->isUnpaidBill($bill)));
    }

    /** Nothing paid, no receipt on it, no line let go, and not a package's own bill. */
    private function isUnpaidBill(object $bill): bool
    {
        $id = (string) $bill->id;

        return ! $this->billHasMoney($bill)
            && ! DB::table('lesson_packages')->where(fn ($q) => $q->where('invoice_id', $id)->orWhere('overdraft_invoice_id', $id))->exists();
    }

    /** Anything paid, a receipt on it, or a line let go: past that point a bill is not simply voided. */
    private function billHasMoney(object $bill): bool
    {
        $id = (string) $bill->id;

        return (int) $bill->amount_paid_minor !== 0
            || $bill->paid_at !== null
            || DB::table('receipt_allocations')->where('invoice_id', $id)->exists()
            || DB::table('invoice_line_items')->where('invoice_id', $id)->whereNotNull('cancelled_at')->exists();
    }

    /**
     * Close the stand-in once the package has taken its lessons: CLOSED again with what is left, or
     * gone when the package took every line. Returns the bill that remains, if any.
     */
    private function closeStandIn(string $invoiceId, string $academyId, ?string $actorUserId, ?string $actorRole): ?string
    {
        if (! DB::table('invoice_line_items')->where('invoice_id', $invoiceId)->exists()) {
            DB::table('invoices')->where('id', $invoiceId)->delete();

            return null;
        }

        $this->resettleInvoice($invoiceId);
        DB::table('invoices')->where('id', $invoiceId)->update(['status' => 'CLOSED', 'closed_at' => now(), 'updated_at' => now()]);
        // A receipt-kept academy closes it onto what the payer's credit already covers.
        DB::select('select app.ledger_refresh_invoice(?)', [$invoiceId]);
        app(Ledger::class)->afterLinesChanged($invoiceId);

        $total = (int) DB::table('invoices')->where('id', $invoiceId)->value('total_minor');
        Audit::log('invoice.created', 'invoice', $invoiceId, $academyId, $actorUserId, $actorRole,
            after: ['kind' => 'MANUAL', 'mode' => 'REISSUED_WITHOUT_PACKAGE_LESSONS', 'status' => 'CLOSED', 'total_minor' => $total]);

        return $invoiceId;
    }

    // =========================================================================
    // Lifecycle — open, close, bill
    // =========================================================================

    /**
     * Open a new package for a student.
     *
     * The hourly rate is DERIVED from the agreed total and the size, then SNAPSHOTTED onto the
     * row — the same discipline as invoice_line_items.amount_minor. Changing the student's
     * default rate later never re-prices a package that is already running.
     *
     * Opening a package also PUTS the student on package billing ({@see ensurePackageBilling}),
     * creating their subscription if they have none. That is what lets the packages screen be the
     * only place a package is set up — and it means a package can never sit on a student whom
     * Invoicing still bills monthly.
     *
     * Two things happen here that answer the "he started a new package without paying the old
     * one" case, and neither of them blocks anything:
     *   - an unpaid previous package raises a PACKAGE_UNPAID alert;
     *   - the previous package's unbilled overdraft is ABSORBED: this package starts with those
     *     minutes already used ({@see absorbableOverdraft()}), so nobody bills "extra hours" for a
     *     block the family is renewing. Only an overdraft too big to absorb still rolls onto THIS
     *     package's invoice as money (the ON_START case, where the previous bill is immutable).
     *
     * `auto_renew` (default true) is whether THIS package opens the next one when it runs out
     * ({@see renew()}); `opened_automatically` and `sync` are set only by that renewal.
     *
     * `paid_invoice_id`: the family already paid for this block on a hand-made bill, raised before
     * the student was on file. That bill BECOMES the package's bill ({@see adoptPaidBill()}) and no
     * second one is raised — so the block is never listed as due, and the money is counted once.
     *
     * @param  array{student_id:string,label:string,minutes_total:int,price_minor:int,currency?:?string,bill_timing?:?string,starts_on?:?string,expires_on?:?string,carry_over?:bool,auto_renew?:bool,opened_automatically?:bool,sync?:bool}  $data
     * @return array{package_id:string, invoice_id:?string, carried_over_minutes:int, imported_lessons:int, skipped_locked_lessons:int, switched_to_package_billing:bool}
     */
    public function open(array $data, ?string $actorUserId, ?string $actorRole): array
    {
        $studentId = (string) $data['student_id'];
        $student = DB::table('students')->where('id', $studentId)->first(['id', 'academy_id', 'full_name']);

        if ($student === null) {
            throw ValidationException::withMessages([
                'student_id' => ['Student not found. / الطالب غير موجود.'],
            ]);
        }

        $academyId = (string) $student->academy_id;

        // Tied to a subject: the teacher must be one the student is taking a subject with now, and
        // only a centre sells per subject (every other academy keeps one block per student).
        $teacherId = ($data['teacher_id'] ?? null) !== null && $data['teacher_id'] !== '' ? (string) $data['teacher_id'] : null;
        $course = null;
        if ($teacherId !== null) {
            if (! in_array('centre', Entitlement::resolve($academyId)['capabilities'], true)) {
                throw ValidationException::withMessages([
                    'teacher_id' => ['A subscription per subject is for centres. / الاشتراك لكل مادة متاح للمراكز فقط.'],
                ]);
            }
            $link = DB::table('student_teacher_assignments')
                ->where('student_id', $studentId)->where('teacher_id', $teacherId)->whereNull('ended_at')
                ->first(['course']);
            // A subject new to this student (`new_subject`): the link is made with the block — the
            // desk sells "Maths with Ms Rahma" before any timetable exists. Written further down,
            // once every check has passed.
            $newSubject = $link === null && ($data['new_subject'] ?? false) === true;
            if ($link === null && ! $newSubject) {
                throw ValidationException::withMessages([
                    'teacher_id' => ['This student is not taking a subject with that teacher. / الطالب لا يدرس مادة مع هذا المعلم.'],
                ]);
            }
            if ($newSubject && ! DB::table('teachers')->where('id', $teacherId)->whereNull('deleted_at')->exists()) {
                throw ValidationException::withMessages(['teacher_id' => ['Unknown or inactive teacher. / معلم غير موجود أو غير نشط.']]);
            }
            // Named by the desk (or a renewal), else the subject the student's link with them says.
            $asked = trim((string) ($data['course'] ?? '')) !== '' ? mb_substr(trim((string) $data['course']), 0, 80) : null;
            $course = $asked ?? (! $newSubject && $link->course !== null && trim((string) $link->course) !== '' ? trim((string) $link->course) : null);
            // The link with this teacher had no subject yet: this is its first.
            if ($link !== null && trim((string) $link->course) === '' && $course !== null
                && ! DB::table('lesson_packages')->where('student_id', $studentId)->where('teacher_id', $teacherId)->where('status', 'ACTIVE')->exists()) {
                DB::table('student_teacher_assignments')
                    ->where('student_id', $studentId)->where('teacher_id', $teacherId)->whereNull('ended_at')
                    ->update(['course' => $course]);
            }
        }

        if ($this->activeIn($studentId, $teacherId, $course) !== null) {
            throw ValidationException::withMessages([
                'student_id' => [$teacherId === null
                    ? 'This student already has an open package. Close it before opening another. / لدى هذا الطالب باقة مفتوحة بالفعل. أغلقها قبل فتح باقة جديدة.'
                    : 'This student already has an open subscription for that subject. / لدى الطالب اشتراك مفتوح لهذه المادة بالفعل.'],
            ]);
        }

        // Pay first: a family that pays before it renews settles the last package bill first.
        if (RenewalPolicy::paysFirst($academyId, $studentId) && RenewalPolicy::packagesOwe($studentId, $teacherId, $teacherId !== null ? self::courseKey($course) : null)) {
            throw ValidationException::withMessages([
                'student_id' => ['This family pays first: the last package bill must be paid before a new package opens. / هذه الأسرة تدفع أولًا: يجب سداد فاتورة الباقة السابقة قبل فتح باقة جديدة.'],
            ]);
        }

        $academy = DB::table('academies')->where('id', $academyId)->first();
        $minutesTotal = (int) $data['minutes_total'];
        $priceMinor = (int) $data['price_minor'];
        $currency = strtoupper((string) ($data['currency'] ?? $this->studentCurrency($studentId, $academy)));
        $billTiming = (string) ($data['bill_timing'] ?? $academy->package_bill_timing ?? 'ON_START');
        $startsOn = (string) ($data['starts_on'] ?? Carbon::now($academy->timezone ?: 'UTC')->toDateString());

        // Paid before the student existed: the bill is there from the first day, which is what
        // ON_START means — whatever the academy's usual timing, nothing more is billed at the end.
        // On the hand-made bill the desk raised for it when one is named, else on a new bill; either
        // way it is marked paid below, so the block never shows as due.
        $paidBill = ($data['paid_invoice_id'] ?? null) !== null && $data['paid_invoice_id'] !== ''
            ? $this->adoptableFirstBill($academyId, (string) $data['paid_invoice_id'], $studentId, $currency)
            : null;
        $paidFirst = $paidBill !== null || (bool) ($data['paid_first'] ?? false);

        // The desk was asked and said a hand-made bill it already raised IS this package's money: the
        // package opens on that bill as it stands. Paid, the block never shows as due; unpaid, it is
        // owed once and not twice.
        if ($paidBill === null && ($data['link_invoice_id'] ?? null) !== null && $data['link_invoice_id'] !== '') {
            $paidBill = $this->adoptableFirstBill($academyId, (string) $data['link_invoice_id'], $studentId, $currency);
        }
        if ($paidFirst || $paidBill !== null) {
            $billTiming = 'ON_START';
        }

        $previous = $this->latestClosedFor($studentId, $teacherId, $course);

        // Carry-over is deliberately an explicit choice, never automatic: unused minutes are the
        // academy's money to forgive or keep, and silently moving them is how disputes start.
        $carried = 0;
        // A block whose unused part was already given back as money has nothing left to carry.
        if (($data['carry_over'] ?? false) === true && $previous !== null && ! in_array($previous->settlement ?? null, ['CREDIT', 'REFUND'], true)) {
            $carried = $this->remainingMinutes($previous);
        }

        if ($teacherId !== null && ($newSubject ?? false)) {
            DB::table('student_teacher_assignments')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'student_id' => $studentId,
                'teacher_id' => $teacherId,
                'course' => $course,
                'started_at' => now(),
                'ended_at' => null,
            ]);
            Audit::log('student.teacher_added', 'student', $studentId, $academyId, $actorUserId, $actorRole,
                after: ['teacher_id' => $teacherId, 'course' => $course, 'effective_date' => now()->toDateString(), 'with_package' => true]);
        }

        // Selling a block IS putting this student on the hour clock. Doing it here, before the
        // row is written, is what makes the packages screen the single place a package is set
        // up: the owner never has to go and flip a basis on the student's profile first, and a
        // package can therefore never exist on a student the invoicing engine still bills
        // monthly — which would be the double-bill the two modes exist to prevent.
        $billing = $this->ensurePackageBilling(
            $studentId,
            $academyId,
            $this->deriveHourlyRate($priceMinor, $minutesTotal),
            $currency,
            $startsOn,
            $actorUserId,
            $actorRole,
        );

        // Buying a block ends the trial. A student left on TRIAL is never billed (a trial is a free
        // taster), so nothing burnt their package either: ميرنا (Alrayan) took 18 lessons on a
        // block that stayed at zero. A booked trial still to come is left alone — that one is free.
        if (DB::table('students')->where('id', $studentId)->value('status') === StudentStatus::TRIAL) {
            DB::table('students')->where('id', $studentId)->update(['status' => StudentStatus::REGULAR, 'updated_at' => now()]);
            Audit::log('student.update', 'student', $studentId, $academyId, $actorUserId, $actorRole,
                after: ['status' => StudentStatus::REGULAR, 'reason' => 'PACKAGE_OPENED'], before: ['status' => StudentStatus::TRIAL]);
        }

        $packageId = (string) Str::uuid();
        $sequenceNo = ((int) DB::table('lesson_packages')->where('student_id', $studentId)->max('sequence_no')) + 1;

        $absorbFrom = $this->absorbableOverdraft($studentId, $minutesTotal + $carried, $teacherId, $course);
        $absorbed = $absorbFrom !== null ? (int) $absorbFrom->minutes_overdrawn : 0;

        DB::table('lesson_packages')->insert([
            'id' => $packageId,
            'academy_id' => $academyId,
            'student_id' => $studentId,
            'teacher_id' => $teacherId,
            'course' => $course,
            'label' => (string) $data['label'],
            'minutes_total' => $minutesTotal,
            // The length of one lesson it was sold in (null = read in hours). {@see countsLessons()}
            'lesson_minutes' => isset($data['lesson_minutes']) ? (int) $data['lesson_minutes'] : null,
            // The previous block's last lesson ran past its end; those minutes are this block's.
            'minutes_consumed' => $absorbed,
            'absorbed_overdraft_minutes' => $absorbed,
            'carried_over_minutes' => $carried,
            'minutes_overdrawn' => 0,
            'price_minor' => $priceMinor,
            'currency' => $currency,
            'hourly_rate_minor' => $this->deriveHourlyRate($priceMinor, $minutesTotal),
            'bill_timing' => $billTiming,
            'status' => 'ACTIVE',
            'sequence_no' => $sequenceNo,
            'starts_on' => $startsOn,
            'expires_on' => $data['expires_on'] ?? null,
            'auto_renew' => (bool) ($data['auto_renew'] ?? true),
            'opened_automatically' => (bool) ($data['opened_automatically'] ?? false),
            'opened_by_user_id' => $actorUserId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($absorbFrom !== null) {
            DB::table('lesson_packages')->where('id', $absorbFrom->id)->update([
                'overdraft_absorbed_by' => $packageId,
                'updated_at' => now(),
            ]);

            Audit::log('lesson_package.overdraft_absorbed', 'lesson_package', (string) $absorbFrom->id, $academyId, $actorUserId, $actorRole, after: [
                'absorbed_by' => $packageId,
                'minutes' => $absorbed,
            ]);
        }

        if ($carried > 0 && $previous !== null) {
            DB::table('lesson_packages')->where('id', $previous->id)->update([
                'closed_reason' => 'CARRIED_OVER',
                // The minutes went on with the student: nothing is owed back for them.
                'settlement' => ($previous->settlement ?? null) === 'PENDING' ? null : ($previous->settlement ?? null),
                'updated_at' => now(),
            ]);
        }

        $invoiceId = null;
        if ($paidBill !== null) {
            $invoiceId = $this->adoptPaidBill($paidBill, $academy, $studentId, $packageId, $actorUserId, $actorRole);

            DB::table('lesson_packages')->where('id', $packageId)->update([
                'invoice_id' => $invoiceId,
                'updated_at' => now(),
            ]);
        } elseif ($billTiming === 'ON_START') {
            $lines = [[
                'description' => $this->packageLineDescription($data['label'], $minutesTotal, $carried, isset($data['lesson_minutes']) ? (int) $data['lesson_minutes'] : null),
                'amount_minor' => $priceMinor,
            ]];

            // Roll the previous package's unbilled overdraft onto this bill. Its own invoice was
            // raised (and possibly paid) up front and is immutable — the debt has to travel.
            $overdraft = $this->pendingOverdraft($studentId, $currency, $teacherId, $course);
            if ($overdraft !== null) {
                $lines[] = [
                    'description' => $overdraft['description'],
                    'amount_minor' => $overdraft['amount_minor'],
                ];
            }

            $invoiceId = $this->raiseInvoice($academyId, $studentId, $currency, $lines, $startsOn, $actorUserId, $actorRole, $teacherId);

            if ($overdraft !== null) {
                DB::table('lesson_packages')->where('id', $overdraft['package_id'])->update([
                    'overdraft_invoice_id' => $invoiceId,
                    'updated_at' => now(),
                ]);
            }

            DB::table('lesson_packages')->where('id', $packageId)->update([
                'invoice_id' => $invoiceId,
                'updated_at' => now(),
            ]);
        }

        if ($paidFirst && $invoiceId !== null) {
            $this->settleFirstPackageBill($invoiceId, $academyId, (string) ($data['paid_method'] ?? 'CASH'), $actorUserId, $actorRole);
        }

        $this->flagUnpaidPredecessors($academyId, $studentId, $packageId);

        Audit::log(
            'lesson_package.opened',
            'lesson_package',
            $packageId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: [
                'student_id' => $studentId,
                'teacher_id' => $teacherId,
                'minutes_total' => $minutesTotal,
                'carried_over_minutes' => $carried,
                'absorbed_overdraft_minutes' => $absorbed,
                'price_minor' => $priceMinor,
                'currency' => $currency,
                'bill_timing' => $billTiming,
                'invoice_id' => $invoiceId,
                'paid_before_enrolment' => $paidFirst,
                'paid_on_hand_made_bill' => $paidBill !== null,
                'opened_automatically' => (bool) ($data['opened_automatically'] ?? false),
            ],
        );

        // A package may deliberately start before the day it is entered. Move lessons already
        // billed on monthly invoices nobody has paid onto this package immediately, so a package that
        // starts on 24 Aug and is entered on 6 Sep does not misleadingly begin at zero. Paid
        // invoices are never touched and are reported back instead. A renewal skips
        // it: it opens the instant the last block ran out, so there is nothing behind it to import.
        $sync = ($data['sync'] ?? true)
            ? $this->syncBackdatedLessons($packageId, $actorUserId, $actorRole)
            : ['imported' => 0, 'skipped_locked' => 0];
        $invoiceId = DB::table('lesson_packages')->where('id', $packageId)->value('invoice_id');

        return [
            'package_id' => $packageId,
            'invoice_id' => $invoiceId !== null ? (string) $invoiceId : null,
            'carried_over_minutes' => $carried,
            'imported_lessons' => $sync['imported'],
            'skipped_locked_lessons' => $sync['skipped_locked'],
            // Reported back so the form can say what else it just did. A billing mode changing
            // underneath someone is only acceptable when they are told it changed.
            'switched_to_package_billing' => $billing['switched'],
        ];
    }

    /**
     * Move already-billed lessons between this package's start and now from unpaid monthly bills
     * into the package ledger. This is both the creation-time backfill and the repair action for
     * packages created before that behavior existed.
     *
     * An OPEN bill gives its lines up in place; a CLOSED one nobody paid is voided and reissued
     * without them ({@see reopenUnpaidBill()}). A bill with money on it is never modified. A lesson without an invoice line is also left alone:
     * `sessions.billed` is only an idempotency flag, while the line/credit ledger is the financial
     * evidence needed to move it safely.
     *
     * @return array{imported:int, skipped_locked:int}
     */
    public function syncBackdatedLessons(string $packageId, ?string $actorUserId, ?string $actorRole): array
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first();

        if ($package === null) {
            throw ValidationException::withMessages([
                'package_id' => ['Package not found. / الباقة غير موجودة.'],
            ]);
        }

        if ($package->status !== 'ACTIVE') {
            return ['imported' => 0, 'skipped_locked' => 0];
        }

        if (! $this->isPackageStudent((string) $package->student_id)) {
            throw ValidationException::withMessages([
                'student_id' => ['The student is no longer on package billing. / لم يعد نظام فوترة الطالب بنظام الباقات.'],
            ]);
        }

        $timezone = (string) (DB::table('academies')->where('id', $package->academy_id)->value('timezone') ?: 'UTC');
        // Query Builder serializes Carbon values without their offset. PostgreSQL then interprets
        // that wall-clock string in the connection timezone, which made a just-finished Cairo
        // lesson appear two hours *after* "now" and excluded it from the backfill. Keep an
        // explicit offset at the SQL boundary so the selected start date really owns every
        // billable lesson from its local midnight through the current instant.
        $from = Carbon::parse((string) $package->starts_on, $timezone)
            ->startOfDay()
            ->utc()
            ->toIso8601String();
        $through = Carbon::now()->utc()->toIso8601String();

        $sessions = DB::table('sessions as sess')
            ->join('invoice_line_items as li', 'li.session_id', '=', 'sess.id')
            ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->leftJoin('lesson_package_credits as credit', 'credit.session_id', '=', 'sess.id')
            ->leftJoin('session_reports as report', 'report.session_id', '=', 'sess.id')
            ->where('sess.student_id', $package->student_id)
            // A block tied to a subject takes only that subject's lessons (the timetable's teacher).
            ->when($package->teacher_id !== null, fn ($q) => $q
                ->leftJoin('schedules as sch', 'sch.id', '=', 'sess.schedule_id')
                ->whereRaw('coalesce(sch.teacher_id, sess.teacher_id) = ?', [(string) $package->teacher_id])
                // A lesson naming its subject belongs to that subject's block only.
                ->whereRaw('(sess.course is null or lower(trim(sess.course)) = ?)', [self::courseKey($package->course)]))
            ->where('sess.billed', true)
            ->whereBetween('sess.scheduled_at_utc', [$from, $through])
            ->whereNull('credit.id')
            // A free trial intentionally carries a zero invoice line for visibility but must not
            // burn paid package minutes.
            ->whereRaw("coalesce((report.values->>'is_free_trial')::boolean, false) = false")
            ->orderBy('sess.scheduled_at_utc')
            ->select('sess.*', 'li.id as line_id', 'li.invoice_id', 'i.status as invoice_status')
            ->get();

        $imported = 0;
        $skippedLocked = 0;

        // One unit: a bill voided and reissued must never be left half-moved.
        DB::transaction(function () use ($sessions, $packageId, $package, $timezone, $actorUserId, $actorRole, &$imported, &$skippedLocked): void {
            // A month's bill that closed with nothing paid on it → the OPEN stand-in its lines moved to.
            // null = that bill holds money and stays as it is.
            $reopened = [];

            foreach ($sessions as $session) {
                // An imported lesson exhausted the package. If it renewed itself, the later lessons
                // are the renewal's, exactly as if they had been marked live (انفال, Alrayan,
                // 2026-11-01: block 1 filled on 11 Oct, block 2 opened empty and the rest of
                // October stayed on the monthly bill). The renewal then starts at the first lesson
                // it takes. No renewal (switched off, held for payment) → they stay where they are.
                if ((string) (DB::table('lesson_packages')->where('id', $packageId)->value('status') ?? '') !== 'ACTIVE') {
                    $renewal = $this->forLesson($session);
                    if ($renewal === null || ! (bool) $renewal->opened_automatically) {
                        break;
                    }
                    $packageId = (string) $renewal->id;
                    $day = Carbon::parse((string) $session->scheduled_at_utc)->setTimezone($timezone)->toDateString();
                    DB::table('lesson_packages')->where('id', $packageId)->where('starts_on', '>', $day)
                        ->update(['starts_on' => $day, 'updated_at' => now()]);
                }

                $invoiceId = (string) $session->invoice_id;

                if ($session->invoice_status !== 'OPEN') {
                    if (! array_key_exists($invoiceId, $reopened)) {
                        $reopened[$invoiceId] = $this->reopenUnpaidBill($invoiceId, $actorUserId, $actorRole);
                    }
                    if ($reopened[$invoiceId] === null) {
                        $skippedLocked++;

                        continue;
                    }
                    $invoiceId = $reopened[$invoiceId];
                }

                DB::table('invoice_line_items')->where('id', $session->line_id)->delete();

                // Recalculate from the remaining ledger rather than subtracting blindly. It is safe
                // under retries and preserves unrelated children on a guardian's shared invoice.
                $newTotal = (int) DB::table('invoice_line_items')
                    ->where('invoice_id', $invoiceId)
                    ->sum('amount_minor');
                DB::table('invoices')->where('id', $invoiceId)->update([
                    'subtotal_minor' => $newTotal,
                    'total_minor' => $newTotal,
                    'updated_at' => now(),
                ]);
                app(Ledger::class)->afterLinesChanged($invoiceId);

                $before = DB::table('lesson_package_credits')->where('session_id', $session->id)->exists();
                $this->consume($session);
                $after = DB::table('lesson_package_credits')->where('session_id', $session->id)->exists();
                if (! $before && $after) {
                    $imported++;
                }
            }

            foreach (array_filter($reopened) as $standIn) {
                $this->closeStandIn($standIn, (string) $package->academy_id, $actorUserId, $actorRole);
            }
        });

        if ($imported > 0 || $skippedLocked > 0) {
            Audit::log(
                'lesson_package.lessons_synced',
                'lesson_package',
                $packageId,
                (string) $package->academy_id,
                $actorUserId,
                $actorRole,
                after: ['imported' => $imported, 'skipped_locked' => $skippedLocked, 'from' => (string) $package->starts_on],
            );
        }

        return ['imported' => $imported, 'skipped_locked' => $skippedLocked];
    }

    /**
     * Correct a package that was entered wrong.
     *
     * Four facts only — the label, the hours sold, the price and the expiry — plus whether it
     * renews itself when it runs out, and only while the package is still ACTIVE. Everything else
     * about a package is a record of things that already
     * happened (which lessons burnt it, what was paid), and an edit form is the wrong instrument
     * for history: a package that should end is CLOSED, one that should never have existed is
     * CANCELLED. An ACTIVE package also always has `minutes_overdrawn = 0` — the engine completes
     * a package the moment it overdraws — so an edit can never have to unpick an overdraft.
     *
     * The hourly rate stays DERIVED, never typed, recomputed from whichever of price/hours moved.
     * An edited package and a freshly opened one with the same terms are then indistinguishable.
     *
     * The bill is the hard edge. An ON_START package raised its invoice the moment it opened; if
     * money has moved against that invoice, or it has left OPEN, the price is settled and this
     * refuses rather than let the package and the bill quietly disagree. While the invoice is
     * still OPEN and untouched, its package line moves with the package.
     *
     * `$nextOnly` answers the question the edit form asks when the block renews itself: do the new
     * label / hours / price apply to THIS block (and so, through the renewal, to the next ones), or
     * only from the next renewal? Next-only parks them in `next_terms` ({@see setNextTerms()}): the
     * running block and its bill are left exactly as they are, so none of the bill's edges apply.
     * The expiry and the renewal switch are always about this block.
     *
     * @param  array{label?:string, minutes_total?:int, price_minor?:int, expires_on?:?string, auto_renew?:bool}  $changes
     * @return array{changed: list<string>, invoice_id: ?string, next_terms?: ?array<string,mixed>}
     */
    public function edit(string $packageId, array $changes, ?string $actorUserId, ?string $actorRole, bool $nextOnly = false): array
    {
        if ($nextOnly) {
            $terms = array_intersect_key($changes, array_flip(['label', 'minutes_total', 'lesson_minutes', 'price_minor']));
            $result = $this->edit($packageId, array_diff_key($changes, $terms), $actorUserId, $actorRole);

            return $result + ['next_terms' => $this->setNextTerms($packageId, $terms, $actorUserId, $actorRole)];
        }

        $package = DB::table('lesson_packages')->where('id', $packageId)->first();

        if ($package === null) {
            throw ValidationException::withMessages([
                'package_id' => ['Package not found. / الباقة غير موجودة.'],
            ]);
        }

        if ((string) $package->status !== 'ACTIVE') {
            throw ValidationException::withMessages([
                'package_id' => ['Only an open package can be edited. / لا يمكن تعديل سوى باقة مفتوحة.'],
            ]);
        }

        $label = array_key_exists('label', $changes)
            ? (string) $changes['label']
            : (string) $package->label;
        $minutes = array_key_exists('minutes_total', $changes)
            ? (int) $changes['minutes_total']
            : (int) $package->minutes_total;
        $price = array_key_exists('price_minor', $changes)
            ? (int) $changes['price_minor']
            : (int) $package->price_minor;
        $expires = array_key_exists('expires_on', $changes)
            ? $changes['expires_on']
            : $package->expires_on;
        $autoRenew = array_key_exists('auto_renew', $changes)
            ? (bool) $changes['auto_renew']
            : (bool) $package->auto_renew;
        $lessonMinutes = array_key_exists('lesson_minutes', $changes)
            ? $changes['lesson_minutes']
            : $package->lesson_minutes;

        $carried = (int) $package->carried_over_minutes;
        $consumed = (int) $package->minutes_consumed;
        // A new length on a block counted in lessons: the lessons taught are still that many lessons.
        $recount = $lessonMinutes !== null
            && (int) $lessonMinutes !== (int) $package->lesson_minutes
            && self::countsLessons((object) ['academy_id' => $package->academy_id, 'lesson_minutes' => $lessonMinutes]);
        if ($recount) {
            $consumed = $this->lessonsTaught($packageId) * (int) $lessonMinutes
                + (int) $package->absorbed_overdraft_minutes;
        }

        // Below what has been taught is refused: the lessons past the new size would belong to a
        // block that does not exist yet, and an edit is not the place to re-home lessons.
        if ($minutes + $carried < $consumed) {
            throw ValidationException::withMessages([
                'hours' => [
                    'This package has already used '.$this->humanHours($consumed).', so that is the smallest it can be — and at that size it finishes now.'
                    .' / استُهلك من هذه الباقة '.$this->humanHours($consumed).' بالفعل، فأصغر حجم لها هو ذلك — وعنده تنتهي الباقة الآن.',
                ],
            ]);
        }
        // Exactly what has been taught (Alrayan, ولاء عمر 2026-11-24: supervisors typed 9 lessons
        // for an 8-lesson block, 8 taught): the block was sold that size, so it finishes now, the
        // same way its last lesson would have finished it — renewal and all. An ACTIVE block with
        // no balance is never left behind.
        $finishes = $minutes + $carried === $consumed;

        $before = [];
        $after = [];
        foreach ([
            'label' => $label,
            'minutes_total' => $minutes,
            'price_minor' => $price,
            'expires_on' => $expires,
            'auto_renew' => $autoRenew,
            'lesson_minutes' => $lessonMinutes,
        ] as $col => $value) {
            if ((string) $value !== (string) $package->{$col}) {
                $before[$col] = $package->{$col};
                $after[$col] = $value;
            }
        }

        if ($after === []) {
            return ['changed' => [], 'invoice_id' => $package->invoice_id !== null ? (string) $package->invoice_id : null];
        }

        // The rate is a function of the other two, so it follows them rather than being asked for.
        if (array_key_exists('minutes_total', $after) || array_key_exists('price_minor', $after)) {
            $after['hourly_rate_minor'] = $this->deriveHourlyRate($price, $minutes);
            $before['hourly_rate_minor'] = (int) $package->hourly_rate_minor;
        }

        $invoiceId = $package->invoice_id !== null ? (string) $package->invoice_id : null;
        // The invoice line spells out the label, the hours AND the price, so any of the three
        // moving makes the bill stale.
        $billStale = $invoiceId !== null && (
            array_key_exists('label', $after)
            || array_key_exists('minutes_total', $after)
            || array_key_exists('price_minor', $after)
            || array_key_exists('lesson_minutes', $after)
        );
        $bill = [];

        $finished = null;
        DB::transaction(function () use ($packageId, $package, $after, $before, $invoiceId, $billStale, $label, $minutes, $carried, $price, $lessonMinutes, $recount, $finishes, $actorUserId, $actorRole, &$bill, &$finished): void {
            if ($billStale) {
                $bill = $this->rewritePackageInvoiceLine(
                    (string) $invoiceId,
                    $package,
                    $label,
                    $minutes,
                    $carried,
                    $price,
                    $lessonMinutes !== null ? (int) $lessonMinutes : null,
                    $actorUserId,
                    $actorRole,
                );
            }

            // New terms on this block are the terms the renewal copies — anything parked for "the
            // next one" is superseded by them.
            $termsMoved = array_intersect_key($after, array_flip(['label', 'minutes_total', 'lesson_minutes', 'price_minor'])) !== [];
            // Edited terms replace what was parked for the renewal — except a currency move, which
            // the family made and an edit of this block's size or price does not undo.
            $parkedCurrency = $package->next_terms !== null ? (((array) json_decode((string) $package->next_terms, true))['currency'] ?? null) : null;
            DB::table('lesson_packages')->where('id', $packageId)->update($after + ['updated_at' => now()]
                + ($termsMoved ? ['next_terms' => $parkedCurrency !== null ? json_encode(['currency' => $parkedCurrency]) : null] : []));
            if ($recount) {
                $this->recountLessons($packageId, (int) $lessonMinutes);
            }

            Audit::log(
                'lesson_package.edited',
                'lesson_package',
                $packageId,
                (string) $package->academy_id,
                $actorUserId,
                $actorRole,
                after: $after + ($finishes ? ['finished' => true] : []),
                before: $before,
            );

            // Used up at its corrected size: finished as if by its last lesson, in the same
            // transaction, so a renewal that cannot open leaves the edit undone too.
            if ($finishes) {
                $finished = $this->complete($packageId, 'EXHAUSTED', $actorUserId, $actorRole);
            }
        });

        return ['changed' => array_keys($after), 'invoice_id' => $invoiceId] + $bill
            + ($finished !== null ? ['finished' => true, 'renewed_package_id' => $finished['renewed_package_id']] : []);
    }

    /**
     * A curriculum centre sells more lessons on a block still running. A subject holds one open block,
     * so this is how a family buys ahead with the same teacher without closing what they have (lingo,
     * 2026-11-03). The added lessons land on the block's own bill, so its receipts stay and the
     * difference is what is due. It is a one-off: a block that renews itself renews at the size it
     * had, which is parked as the next terms.
     *
     * @return array{changed: list<string>, invoice_id: ?string, lessons_added: int, lessons_total: int, added_minor: int}
     */
    public function topUp(string $packageId, int $lessons, int $lessonPriceMinor, ?string $actorUserId, ?string $actorRole): array
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first();

        if ($package === null) {
            throw ValidationException::withMessages(['package_id' => ['Package not found. / الباقة غير موجودة.']]);
        }

        $lessonMinutes = self::lessonLength($package);

        if ($lessonMinutes === null || $lessonMinutes <= 0 || ! Entitlement::hasCapability((string) $package->academy_id, 'centre')) {
            throw ValidationException::withMessages(['lessons' => ['Adding lessons is for a subscription sold in lessons. / إضافة الحصص متاحة لاشتراك مبيع بالحصة فقط.']]);
        }

        $added = $lessons * $lessonPriceMinor;
        $minutes = (int) $package->minutes_total + $lessons * $lessonMinutes;

        return DB::transaction(function () use ($packageId, $package, $lessons, $added, $minutes, $lessonMinutes, $actorUserId, $actorRole): array {
            $result = $this->edit($packageId, [
                'minutes_total' => $minutes,
                'price_minor' => (int) $package->price_minor + $added,
            ], $actorUserId, $actorRole);

            // edit() drops parked terms, since new terms normally are the next ones. These are not.
            if ((bool) $package->auto_renew) {
                $parked = $package->next_terms !== null ? (array) json_decode((string) $package->next_terms, true) : [];
                $this->setNextTerms($packageId, $parked + [
                    'minutes_total' => (int) $package->minutes_total,
                    'price_minor' => (int) $package->price_minor,
                ], $actorUserId, $actorRole);
            }

            Audit::log('lesson_package.topped_up', 'lesson_package', $packageId, (string) $package->academy_id, $actorUserId, $actorRole,
                after: ['lessons' => $lessons, 'added_minor' => $added, 'minutes_total' => $minutes],
                before: ['minutes_total' => (int) $package->minutes_total, 'price_minor' => (int) $package->price_minor]);

            return $result + [
                'lessons_added' => $lessons,
                'lessons_total' => LessonCount::whole($minutes + (int) $package->carried_over_minutes, $lessonMinutes),
                'added_minor' => $added,
            ];
        });
    }

    /**
     * The student's packages a new hourly rate could still re-price: open or finished, with nothing
     * paid toward them. Each says what it costs now; `blocked` names the ones that cannot move and
     * why — money already paid on the bill, or a bill that also carries another package's hours.
     *
     * @return array{packages: list<array<string,mixed>>, blocked: list<array<string,mixed>>}
     */
    public function unpaidForReprice(string $studentId): array
    {
        $rows = DB::table('lesson_packages as p')
            ->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->where('p.student_id', $studentId)
            ->whereIn('p.status', ['ACTIVE', 'COMPLETED'])
            ->orderBy('p.sequence_no')
            ->get(['p.*', 'i.status as invoice_status', 'i.amount_paid_minor as invoice_paid_minor', 'i.total_minor as invoice_total_minor']);

        $packages = [];
        $blocked = [];
        foreach ($rows as $p) {
            $summary = [
                'id' => (string) $p->id,
                'sequence_no' => (int) $p->sequence_no,
                'label' => (string) $p->label,
                'status' => (string) $p->status,
                'minutes_total' => (int) $p->minutes_total,
                'price_minor' => (int) $p->price_minor,
                'hourly_rate_minor' => (int) $p->hourly_rate_minor,
                'currency' => (string) $p->currency,
            ];
            if ($p->invoice_id === null) {
                // Not billed yet (pay at the end, or used and never billed): the bill it gets later
                // is priced from the package, so the package is all there is to move. A finished
                // one with nothing used owes nothing.
                if ((string) $p->status === 'ACTIVE' || (int) $p->minutes_consumed > 0) {
                    $packages[] = $summary;
                }

                continue;
            }
            // A bill the academy let go (إلغاء المستحق) is settled as it stands — never priced back up.
            if (DB::table('invoice_line_items')->where('invoice_id', $p->invoice_id)->whereNotNull('cancelled_at')->exists()) {
                continue;
            }
            if (! in_array((string) $p->invoice_status, ['OPEN', 'CLOSED'], true)) {
                continue; // paid, part-paid or void: settled, not due
            }
            if ((int) $p->invoice_paid_minor > 0) {
                $blocked[] = $summary + ['reason' => 'PARTLY_PAID'];

                continue;
            }
            if (DB::table('lesson_packages')->where('overdraft_invoice_id', $p->invoice_id)->where('id', '!=', $p->id)->exists()) {
                $blocked[] = $summary + ['reason' => 'SHARED_BILL'];

                continue;
            }
            $packages[] = $summary;
        }

        return ['packages' => $packages, 'blocked' => $blocked];
    }

    /**
     * Move a student's unpaid packages to a new hourly rate — the "also the old due packages" answer
     * when their rate changes. Each package becomes rate × its hours, and its bill follows:
     *
     *   • an OPEN bill is re-priced in place — every line scaled by the same new ÷ old price, a
     *     family discount scaled with it, the total recomputed from the lines;
     *   • a CLOSED bill cannot change (the database freezes its totals once the month closed), so it
     *     is voided and the same lines are raised again at the new price, on a fresh bill for the
     *     package's own month — the link the family had now shows "void", the package points at the
     *     new one;
     *   • no bill yet → only the package moves; the bill it gets later is priced from it.
     *
     * Only what {@see unpaidForReprice()} allows: nothing paid on it, a bill that is its alone.
     *
     * `$currency` — the student's money moved to another currency (Ahmed 2026-11-17: "a client's
     * currency change must reach their open and due packages"). Each unpaid block then takes the
     * new currency with its new price, and its bill — OPEN or CLOSED alike, since a bill's lines
     * carry their currency too — is voided and raised again in the new currency, every line scaled
     * by new ÷ old price. A running block that is already paid keeps its money, and is told to
     * renew in the new currency at the new rate ({@see moveRenewalCurrency()}).
     *
     * @return list<array{id:string, sequence_no:int, before_minor:int, after_minor:int, currency?:string}>
     */
    public function repriceUnpaid(string $studentId, int $hourlyRate, ?string $actorUserId, ?string $actorRole, ?string $currency = null): array
    {
        $currency = $currency !== null ? strtoupper(trim($currency)) : null;
        $done = [];
        foreach ($this->unpaidForReprice($studentId)['packages'] as $candidate) {
            $package = DB::table('lesson_packages')->where('id', $candidate['id'])->first();
            if ($package === null) {
                continue;
            }
            $moving = $currency !== null && $currency !== trim((string) $package->currency);
            if (! $moving && (int) $package->hourly_rate_minor === $hourlyRate) {
                continue;
            }

            $oldPrice = (int) $package->price_minor;
            $newPrice = (int) round($hourlyRate * (int) $package->minutes_total / 60);
            $newCurrency = $moving ? $currency : trim((string) $package->currency);

            DB::transaction(function () use ($package, $hourlyRate, $oldPrice, $newPrice, $newCurrency, $moving, $actorUserId, $actorRole): void {
                $invoiceId = $package->invoice_id !== null ? (string) $package->invoice_id : null;
                $newInvoiceId = $invoiceId;

                if ($invoiceId !== null && $oldPrice > 0) {
                    $invoice = DB::table('invoices')->where('id', $invoiceId)->lockForUpdate()->first();
                    $lines = DB::table('invoice_line_items')->where('invoice_id', $invoiceId)->orderBy('created_at')->get();
                    $scale = static fn (?int $minor): ?int => $minor === null ? null : (int) round($minor * $newPrice / $oldPrice);

                    if ((string) $invoice->status === 'OPEN' && ! $moving) {
                        foreach ($lines as $line) {
                            $list = $scale($line->list_amount_minor !== null ? (int) $line->list_amount_minor : null);
                            $discount = (int) $scale((int) $line->discount_minor);
                            DB::table('invoice_line_items')->where('id', $line->id)->update([
                                'amount_minor' => $list !== null ? $list - $discount : $scale((int) $line->amount_minor),
                                'list_amount_minor' => $list,
                                'discount_minor' => $discount,
                            ]);
                        }
                        $total = (int) DB::table('invoice_line_items')->where('invoice_id', $invoiceId)->sum('amount_minor');
                        DB::table('invoices')->where('id', $invoiceId)->update(['subtotal_minor' => $total, 'total_minor' => $total, 'updated_at' => now()]);
                        app(Ledger::class)->afterLinesChanged($invoiceId);
                    } else {
                        DB::table('invoices')->where('id', $invoiceId)->update(['status' => 'VOID', 'updated_at' => now()]);
                        // raiseInvoice() takes each charge before any family discount and applies it again.
                        $newInvoiceId = $this->raiseInvoice(
                            (string) $package->academy_id,
                            (string) $package->student_id,
                            $newCurrency,
                            $lines->map(fn ($line) => [
                                'description' => (string) $line->description,
                                'amount_minor' => (int) $scale((int) ($line->list_amount_minor ?? $line->amount_minor)),
                            ])->all(),
                            (string) $package->starts_on,
                            $actorUserId,
                            $actorRole,
                            $package->teacher_id !== null ? (string) $package->teacher_id : null,
                        );
                        DB::table('lesson_packages')->where('overdraft_invoice_id', $invoiceId)->update(['overdraft_invoice_id' => $newInvoiceId, 'updated_at' => now()]);
                    }
                }

                // Terms parked for its renewal were priced in the old currency: re-priced at the new rate.
                $next = $package->next_terms !== null ? (array) json_decode((string) $package->next_terms, true) : [];
                if ($moving && isset($next['price_minor'])) {
                    $next['price_minor'] = (int) round($hourlyRate * (int) ($next['minutes_total'] ?? $package->minutes_total) / 60);
                    unset($next['currency']);
                }

                DB::table('lesson_packages')->where('id', $package->id)->update([
                    'price_minor' => $newPrice,
                    'hourly_rate_minor' => $hourlyRate,
                    'currency' => $newCurrency,
                    'invoice_id' => $newInvoiceId,
                    'updated_at' => now(),
                ] + ($moving ? ['next_terms' => $next === [] ? null : json_encode($next)] : []));

                Audit::log('lesson_package.repriced', 'lesson_package', (string) $package->id, (string) $package->academy_id, $actorUserId, $actorRole,
                    after: ['price_minor' => $newPrice, 'hourly_rate_minor' => $hourlyRate, 'currency' => $newCurrency, 'invoice_id' => $newInvoiceId],
                    before: ['price_minor' => $oldPrice, 'hourly_rate_minor' => (int) $package->hourly_rate_minor, 'currency' => trim((string) $package->currency), 'invoice_id' => $package->invoice_id]);
            });

            $done[] = ['id' => (string) $package->id, 'sequence_no' => (int) $package->sequence_no, 'before_minor' => $oldPrice, 'after_minor' => $newPrice]
                + ($moving ? ['currency' => $newCurrency] : []);
        }

        if ($currency !== null) {
            $this->moveRenewalCurrency($studentId, $currency, $hourlyRate, $actorUserId, $actorRole);
        }

        return $done;
    }

    /**
     * A running block still in the old currency — paid, so its own money stays as it is — renews in
     * the new one: the currency and the price at the new rate are parked for its renewal
     * ({@see setNextTerms()}, read by {@see renew()}).
     */
    private function moveRenewalCurrency(string $studentId, string $currency, int $hourlyRate, ?string $actorUserId, ?string $actorRole): void
    {
        $running = DB::table('lesson_packages')
            ->where('student_id', $studentId)
            ->where('status', 'ACTIVE')
            ->whereRaw('trim(currency) <> ?', [$currency])
            ->get();

        foreach ($running as $package) {
            $next = $package->next_terms !== null ? (array) json_decode((string) $package->next_terms, true) : [];
            $this->setNextTerms((string) $package->id, [
                'currency' => $currency,
                'price_minor' => (int) round($hourlyRate * (int) ($next['minutes_total'] ?? $package->minutes_total) / 60),
            ], $actorUserId, $actorRole);
        }
    }

    /**
     * Park new terms for the NEXT block: kept on the running one as `next_terms`, holding only what
     * differs from it, and read by {@see renew()}. Merged over anything already parked, so two edits
     * in a row both count; terms equal to the running block's drop out (and none left = null).
     *
     * @param  array{label?:string, minutes_total?:int, price_minor?:int, currency?:string}  $terms
     * @return ?array<string,mixed> what is parked now
     */
    private function setNextTerms(string $packageId, array $terms, ?string $actorUserId, ?string $actorRole): ?array
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first();
        if ($package === null) {
            return null;
        }

        $before = $package->next_terms !== null ? (array) json_decode((string) $package->next_terms, true) : [];
        $next = array_merge($before, array_map(fn ($v) => is_string($v) ? trim($v) : ($v === null ? null : (int) $v), $terms));
        $next = array_filter($next, fn ($v, $k) => (string) $v !== (string) $package->{$k}, ARRAY_FILTER_USE_BOTH);
        if (isset($next['minutes_total']) && (int) $next['minutes_total'] < 30) {
            throw ValidationException::withMessages(['hours' => ['A package is at least half an hour. / الباقة نصف ساعة على الأقل.']]);
        }
        $next = $next === [] ? null : $next;

        if ($next !== ($before === [] ? null : $before)) {
            DB::table('lesson_packages')->where('id', $packageId)->update([
                'next_terms' => $next === null ? null : json_encode($next),
                'updated_at' => now(),
            ]);
            Audit::log('lesson_package.next_terms_set', 'lesson_package', $packageId, (string) $package->academy_id, $actorUserId, $actorRole,
                after: ['next_terms' => $next], before: ['next_terms' => $before === [] ? null : $before]);
        }

        return $next;
    }

    /**
     * Move a package's own invoice line to match the edited package, and recompute the invoice
     * total from its lines.
     *
     * The line is found by the exact description open() wrote for it, which is the only handle
     * that exists — `invoice_line_items` carries no package id. That is a feature here: if the
     * invoice has been reworked by hand the match fails and this refuses, rather than guessing at
     * which line is the package's and silently rewriting the wrong one.
     *
     * A bill with money on it stays frozen — except a curriculum centre's on receipts, where nearly
     * every block is prepaid, so "frozen once paid" meant no subscription could be corrected at all
     * (lingo, 2026-11-01). There the receipts stay as they are and the ledger follows the line: a
     * dearer block leaves the difference to pay; a cheaper one frees what was paid beyond it as the
     * family's credit, exactly as a settlement does. A standing discount keeps applying.
     *
     * @return array{credited_minor?: int, due_minor?: int} what the edit did to the money, on such a bill
     */
    private function rewritePackageInvoiceLine(
        string $invoiceId,
        object $package,
        string $label,
        int $minutes,
        int $carried,
        int $price,
        ?int $lessonMinutes,
        ?string $actorUserId,
        ?string $actorRole,
    ): array {
        $invoice = DB::table('invoices')->where('id', $invoiceId)->first();

        if ($invoice === null) {
            return [];
        }

        $centre = PackageSettlement::availableFor((string) $package->academy_id);

        $settled = (string) $invoice->status !== 'OPEN' || ((int) $invoice->amount_paid_minor > 0 && ! $centre);
        if ($settled && $price === (int) $package->price_minor) {
            // The money is settled and is not moving (a size or a name typed wrong, the same price):
            // only the line's words follow the block, so the bill reads what was sold.
            return $this->renamePackageInvoiceLine($invoiceId, $package, $label, $minutes, $carried, $lessonMinutes, $actorUserId, $actorRole);
        }

        if ($settled) {
            throw ValidationException::withMessages([
                'price_minor' => [
                    'This package has already been billed and settled. Correct the invoice itself.'
                    .' / تم إصدار فاتورة هذه الباقة وتسويتها. عدّل الفاتورة نفسها.',
                ],
            ]);
        }

        $line = DB::table('invoice_line_items')
            ->where('invoice_id', $invoiceId)
            ->whereNull('session_id')
            ->whereIn('description', $this->packageLineDescriptions(
                (string) $package->label,
                (int) $package->minutes_total,
                $carried,
                self::lessonLength($package),
            ))
            ->first();

        if ($line === null) {
            throw ValidationException::withMessages([
                'price_minor' => [
                    "This package's invoice line has been changed by hand. Edit the invoice directly."
                    .' / تم تعديل بند هذه الباقة في الفاتورة يدويًا. عدّل الفاتورة مباشرة.',
                ],
            ]);
        }

        $amount = ['amount_minor' => $price];
        if ($centre) {
            // The same price is the same charge (its discount included); a new one is priced afresh.
            $amount = $price === (int) $package->price_minor
                ? []
                : array_intersect_key(
                    app(PayerDiscounts::class)->apply((string) $package->academy_id, (string) $package->student_id, PayerDiscounts::SCOPE_PRIVATE, null, $price, (string) $line->session_date, $package->teacher_id !== null ? (string) $package->teacher_id : null),
                    array_flip(['amount_minor', 'list_amount_minor', 'discount_minor', 'discount_label']),
                );
        }
        $paidBefore = $this->allocatedToLine((string) $line->id);

        DB::table('invoice_line_items')->where('id', $line->id)->update([
            'description' => $this->packageLineDescription($label, $minutes, $carried, $lessonMinutes),
        ] + $amount);

        // Recomputed from the lines, never adjusted by a delta — a total that is derived cannot
        // drift away from what the invoice actually says.
        $total = (int) DB::table('invoice_line_items')->where('invoice_id', $invoiceId)->sum('amount_minor');

        DB::table('invoices')->where('id', $invoiceId)->update([
            'subtotal_minor' => $total,
            'total_minor' => $total,
            'updated_at' => now(),
        ]);

        $moved = [];
        if ($centre) {
            DB::select('select app.ledger_refresh_invoice(?)', [$invoiceId]);
            $credited = $paidBefore - $this->allocatedToLine((string) $line->id);
            app(Ledger::class)->afterLinesChanged($invoiceId);
            $moved = [
                'credited_minor' => max(0, $credited),
                'due_minor' => max(0, $total - (int) DB::table('invoices')->where('id', $invoiceId)->value('amount_paid_minor')),
            ];
        } else {
            app(Ledger::class)->afterLinesChanged($invoiceId);
        }

        Audit::log(
            'invoice.updated',
            'invoice',
            $invoiceId,
            (string) $package->academy_id,
            $actorUserId,
            $actorRole,
            after: ['total_minor' => $total, 'mode' => 'PACKAGE_EDITED'],
            before: ['total_minor' => (int) $invoice->total_minor],
        );

        return $moved;
    }

    /**
     * A settled bill whose package was corrected without its price moving: the line's description
     * follows the block (so later lookups by description still find it), not one figure changes.
     * A line rewritten by hand is left as it is — there is nothing owed to correct on it.
     *
     * @return array{}
     */
    private function renamePackageInvoiceLine(
        string $invoiceId,
        object $package,
        string $label,
        int $minutes,
        int $carried,
        ?int $lessonMinutes,
        ?string $actorUserId,
        ?string $actorRole,
    ): array {
        $line = DB::table('invoice_line_items')
            ->where('invoice_id', $invoiceId)
            ->whereNull('session_id')
            ->whereIn('description', $this->packageLineDescriptions(
                (string) $package->label,
                (int) $package->minutes_total,
                $carried,
                self::lessonLength($package),
            ))
            ->first();

        $description = $this->packageLineDescription($label, $minutes, $carried, $lessonMinutes);
        if ($line === null || (string) $line->description === $description) {
            return [];
        }

        DB::table('invoice_line_items')->where('id', $line->id)->update(['description' => $description]);

        Audit::log('invoice.updated', 'invoice', $invoiceId, (string) $package->academy_id, $actorUserId, $actorRole,
            after: ['description' => $description, 'mode' => 'PACKAGE_EDITED_WORDING'],
            before: ['description' => (string) $line->description]);

        return [];
    }

    private function allocatedToLine(string $lineId): int
    {
        return (int) DB::table('receipt_allocations')->where('invoice_line_id', $lineId)->sum('amount_minor');
    }

    /**
     * Close a package: exhausted by its last lesson, or closed early by the owner.
     *
     * ON_COMPLETION packages are billed HERE, from what was actually consumed — a package closed
     * early bills pro-rata at the snapshotted rate rather than the full agreed block, which is
     * the only fair reading of "pay at the end". A package that ran its full course bills exactly
     * the agreed price, so full consumption never drifts by a rounding unit.
     *
     * A package that ran OUT (never one closed by hand) renews itself when it is set to
     * ({@see renew()}). The renewal absorbs the overdraft, so an ON_COMPLETION bill then leaves the
     * "extra hours" line off — those minutes are paid for by the next block, not billed twice.
     *
     * @return array{package_id:string, invoice_id:?string, renewed_package_id:?string}
     */
    public function complete(string $packageId, string $reason, ?string $actorUserId, ?string $actorRole): array
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first();

        if ($package === null) {
            throw ValidationException::withMessages([
                'package_id' => ['Package not found. / الباقة غير موجودة.'],
            ]);
        }

        if ($package->status !== 'ACTIVE') {
            return ['package_id' => $packageId, 'invoice_id' => $package->invoice_id !== null ? (string) $package->invoice_id : null, 'renewed_package_id' => null];
        }

        $invoiceId = $package->invoice_id !== null ? (string) $package->invoice_id : null;
        // Decided before the bill, because it changes the bill.
        $renews = $reason === 'EXHAUSTED' && $this->renewable($package);

        if ($package->bill_timing === 'ON_COMPLETION') {
            $lines = [];
            $sold = (int) $package->minutes_total + (int) $package->carried_over_minutes;
            $insideMinutes = min((int) $package->minutes_consumed, $sold);
            $overdrawn = (int) $package->minutes_overdrawn;

            // Full block → the agreed price verbatim. Partial → pro-rata at the snapshot rate.
            $base = $insideMinutes >= $sold
                ? (int) $package->price_minor
                : $this->rateFor($package, $insideMinutes);

            if ($base > 0 || $insideMinutes > 0) {
                $lines[] = [
                    'description' => $this->packageLineDescription($package->label, (int) $package->minutes_total, (int) $package->carried_over_minutes, self::lessonLength($package))
                        .' — '.$this->amountText($insideMinutes, self::lessonLength($package)).' used',
                    'amount_minor' => $base,
                ];
            }

            if ($overdrawn > 0 && ! $renews) {
                $lines[] = [
                    'description' => 'Extra '.$this->humanHours($overdrawn).' beyond the package',
                    'amount_minor' => $this->rateFor($package, $overdrawn),
                ];
            }

            if ($lines !== []) {
                $invoiceId = $this->raiseInvoice(
                    (string) $package->academy_id,
                    (string) $package->student_id,
                    (string) $package->currency,
                    $lines,
                    (string) $package->starts_on,
                    $actorUserId,
                    $actorRole,
                    $package->teacher_id !== null ? (string) $package->teacher_id : null,
                );
            }
        }

        DB::table('lesson_packages')->where('id', $packageId)->update([
            'status' => 'COMPLETED',
            'closed_at' => now(),
            'closed_reason' => $reason,
            'invoice_id' => $invoiceId,
            // ON_COMPLETION settles the overdraft on the same bill; ON_START — and any block that
            // renews — leaves it pending so the next package can absorb it.
            'overdraft_invoice_id' => $package->bill_timing === 'ON_COMPLETION' && ! $renews
                ? $invoiceId
                : $package->overdraft_invoice_id,
            'updated_at' => now(),
        ]);

        // Pay first: the next block waits until the family's package bills are paid — asked now that
        // this block's own bill exists (ON_COMPLETION raised it just above; credit may have paid it).
        // The bill was written as if renewing, so a held overdraft stays for the renewal to absorb.
        $held = $renews
            && RenewalPolicy::paysFirst((string) $package->academy_id, (string) $package->student_id)
            && RenewalPolicy::packagesOwe((string) $package->student_id, $package->teacher_id !== null ? (string) $package->teacher_id : null, $package->teacher_id !== null ? self::courseKey($package->course) : null);
        if ($held) {
            DB::table('lesson_packages')->where('id', $packageId)->update(['renewal_held_at' => now()]);
        }

        $renewedId = $renews && ! $held ? $this->renew($package, $actorUserId, $actorRole) : null;

        // Closed because the student was removed: nobody is waiting on a renewal, so no alert (the
        // bell and the staff WhatsApp group were told "package ended" about someone just deleted).
        if ($reason !== 'STUDENT_REMOVED') {
            $this->notify(
                (string) $package->academy_id,
                'PACKAGE_COMPLETED',
                $packageId,
                [
                    'package_id' => $packageId,
                    'student_id' => (string) $package->student_id,
                    'student_name' => $this->studentName((string) $package->student_id),
                    'label' => (string) $package->label,
                    'reason' => $reason,
                    'minutes_consumed' => (int) $package->minutes_consumed,
                    'minutes_overdrawn' => (int) $package->minutes_overdrawn,
                    'invoice_id' => $invoiceId,
                    'currency' => (string) $package->currency,
                    'renewed_package_id' => $renewedId,
                ],
            );
        }

        Audit::log(
            'lesson_package.completed',
            'lesson_package',
            $packageId,
            (string) $package->academy_id,
            $actorUserId,
            $actorRole,
            after: ['reason' => $reason, 'invoice_id' => $invoiceId, 'renewed_package_id' => $renewedId, 'renewal_held' => $held],
            before: ['status' => (string) $package->status],
        );
        // Closed with lessons left on a bill paid up front: what becomes of them waits on a decision.
        app(PackageSettlement::class)->markIfOwed($packageId);

        return ['package_id' => $packageId, 'invoice_id' => $invoiceId, 'renewed_package_id' => $renewedId];
    }

    /**
     * Open the renewal pay-first held back, once the family's package bills are paid (or the policy
     * was relaxed): the student's latest block, finished and waiting, still set to renew, nothing
     * opened since. Returns the new package, or null when there is nothing (yet) to release.
     */
    public function releaseHeldRenewal(string $studentId, ?string $actorUserId, ?string $actorRole): ?string
    {
        // One subject at a time: each held block is the latest of its own scope.
        $renewed = null;
        foreach (DB::table('lesson_packages')->where('student_id', $studentId)->whereNotNull('renewal_held_at')->get(['teacher_id', 'course']) as $held) {
            $renewed = $this->releaseHeldRenewalIn($studentId, $held->teacher_id !== null ? (string) $held->teacher_id : null, $held->course, $actorUserId, $actorRole) ?? $renewed;
        }

        return $renewed;
    }

    private function releaseHeldRenewalIn(string $studentId, ?string $teacherId, ?string $course, ?string $actorUserId, ?string $actorRole): ?string
    {
        $latest = self::inSubject(DB::table('lesson_packages')->where('student_id', $studentId), $teacherId, $course)->orderByDesc('sequence_no')->first();
        if ($latest === null || $latest->renewal_held_at === null || $latest->status !== 'COMPLETED' || $this->activeIn($studentId, $teacherId, $course) !== null) {
            return null;
        }
        if (RenewalPolicy::paysFirst((string) $latest->academy_id, $studentId) && RenewalPolicy::packagesOwe($studentId, $teacherId, $teacherId !== null ? self::courseKey($course) : null)) {
            return null;
        }

        DB::table('lesson_packages')->where('id', $latest->id)->update(['renewal_held_at' => null, 'updated_at' => now()]);
        if (! $this->renewable($latest)) {
            return null; // moved to monthly, removed, or renewal switched off meanwhile: nothing to open
        }

        $renewedId = $this->renew($latest, $actorUserId, $actorRole);
        Audit::log('lesson_package.renewal_released', 'lesson_package', (string) $latest->id, (string) $latest->academy_id, $actorUserId, $actorRole,
            after: ['renewed_package_id' => $renewedId]);

        return $renewedId;
    }

    /**
     * Whether a package that just ran out should open the next one: it is set to renew, the
     * student is still with the academy, and they are still billed by package (an owner who moved
     * them to monthly has already answered "what comes next").
     */
    private function renewable(object $package): bool
    {
        return (bool) $package->auto_renew
            && DB::table('students')->where('id', $package->student_id)->whereNull('deleted_at')->exists()
            && $this->isPackageStudent((string) $package->student_id);
    }

    /**
     * Open the next block on the finished one's terms — same label, hours, price, currency and
     * billing moment, from today, for the same length of validity if it had one — unless new terms
     * were parked for it ({@see setNextTerms()}), which win for label, hours and price. It goes through
     * {@see open()} like any other package, so it is billed, numbered and flagged exactly as if
     * the owner had opened it by hand; the only differences are that it says it was automatic and
     * skips the backdated-lesson import (it opens the instant the last one ran out).
     */
    private function renew(object $finished, ?string $actorUserId, ?string $actorRole): string
    {
        $timezone = (string) (DB::table('academies')->where('id', $finished->academy_id)->value('timezone') ?: 'UTC');
        $startsOn = Carbon::now($timezone)->toDateString();

        $expiresOn = null;
        if ($finished->expires_on !== null) {
            $days = (int) abs(Carbon::parse((string) $finished->starts_on)->diffInDays(Carbon::parse((string) $finished->expires_on)));
            $expiresOn = Carbon::parse($startsOn)->addDays($days)->toDateString();
        }

        $next = $finished->next_terms !== null ? (array) json_decode((string) $finished->next_terms, true) : [];

        // An academy that switched to lessons: a block still sold in hours renews in lessons.
        $lessonMinutes = $next['lesson_minutes'] ?? ($finished->lesson_minutes !== null ? (int) $finished->lesson_minutes : null);
        if ($lessonMinutes === null && self::lessonsOn((string) $finished->academy_id)) {
            $lessonMinutes = $this->detectLessonLength($finished);
        }

        $renewedId = $this->open([
            'student_id' => (string) $finished->student_id,
            // The same subject: a Maths block renews as Maths.
            'teacher_id' => $finished->teacher_id !== null ? (string) $finished->teacher_id : null,
            'course' => $finished->course,
            'label' => (string) ($next['label'] ?? $finished->label),
            'minutes_total' => (int) ($next['minutes_total'] ?? $finished->minutes_total),
            'lesson_minutes' => $lessonMinutes,
            'price_minor' => (int) ($next['price_minor'] ?? $finished->price_minor),
            // A family that moved to another currency renews in it (moveRenewalCurrency).
            'currency' => (string) ($next['currency'] ?? trim((string) $finished->currency)),
            'bill_timing' => (string) $finished->bill_timing,
            'starts_on' => $startsOn,
            'expires_on' => $expiresOn,
            'carry_over' => false,
            'auto_renew' => true,
            'opened_automatically' => true,
            'sync' => false,
        ], $actorUserId, $actorRole)['package_id'];

        // Paid ahead (PackagePrepayments): the renewal opens already paid, so it is never due.
        app(PackagePrepayments::class)->settle($renewedId, $actorUserId, $actorRole);

        return $renewedId;
    }

    /**
     * Void a package that was opened by mistake — or renewed for a family that is not coming
     * back. Only possible while none of its OWN lessons have been taught: once one has burnt
     * minutes the package has to be CLOSED (and billed for what was used), never made to
     * disappear underneath a delivered lesson.
     *
     * Minutes it absorbed from the previous block's last lesson go back to that block, where
     * they are an overdraft to bill again, and its own bill is voided if nobody has paid toward
     * it — a cancelled package must not leave a debt behind it.
     */
    public function cancel(string $packageId, ?string $note, ?string $actorUserId, ?string $actorRole, bool $voidClosedBill = false): void
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first();

        if ($package === null) {
            throw ValidationException::withMessages([
                'package_id' => ['Package not found. / الباقة غير موجودة.'],
            ]);
        }

        if ((int) $package->minutes_consumed - (int) $package->absorbed_overdraft_minutes > 0) {
            throw ValidationException::withMessages([
                'package_id' => ['This package has already been used. Close it instead so the used hours are billed. / تم استخدام هذه الباقة بالفعل. أغلقها بدلًا من ذلك ليتم احتساب الساعات المستهلكة.'],
            ]);
        }

        DB::table('lesson_packages')->where('id', $packageId)->update([
            'status' => 'CANCELLED',
            'closed_at' => now(),
            'closed_reason' => $note ?? 'CANCELLED',
            'minutes_consumed' => 0,
            'absorbed_overdraft_minutes' => 0,
            'updated_at' => now(),
        ]);

        DB::table('lesson_packages')->where('overdraft_absorbed_by', $packageId)->update([
            'overdraft_absorbed_by' => null,
            'updated_at' => now(),
        ]);

        // A renewal paid from a prepayment hands its block back, and its bill becomes unpaid again so
        // it is voided below like any other.
        app(PackagePrepayments::class)->giveBack($package, $actorUserId, $actorRole);

        // A curriculum centre's bill is voided even once its month closed: a subscription deleted
        // must not leave its charge on the family (every other academy as it always was, unless the
        // caller is undoing a renewal that should never have opened, month closed or not).
        $voidable = $voidClosedBill || Entitlement::hasCapability((string) $package->academy_id, 'centre') ? ['OPEN', 'CLOSED'] : ['OPEN'];
        $voided = $package->invoice_id !== null && DB::table('invoices')
            ->where('id', $package->invoice_id)
            ->whereIn('status', $voidable)
            ->where('amount_paid_minor', 0)
            ->update(['status' => 'VOID', 'updated_at' => now()]) > 0;

        if ($voided) {
            // An older overdraft that rode along on that bill is owed again.
            DB::table('lesson_packages')->where('overdraft_invoice_id', $package->invoice_id)->update([
                'overdraft_invoice_id' => null,
                'updated_at' => now(),
            ]);
        }

        Audit::log(
            'lesson_package.cancelled',
            'lesson_package',
            $packageId,
            (string) $package->academy_id,
            $actorUserId,
            $actorRole,
            after: ['note' => $note, 'invoice_voided' => $voided],
            before: ['status' => (string) $package->status],
        );
        app(PackageSettlement::class)->markIfOwed($packageId);
    }

    /**
     * Bill a completed package's leftover overdraft on its own invoice — the escape hatch for
     * when no next package will ever absorb it (the student left package billing, or the
     * renewal was cancelled), so the debt would otherwise sit pending forever. Idempotent: an
     * overdraft already on an invoice, or already absorbed by the next block, is left alone.
     */
    public function billOverdraft(string $packageId, ?string $actorUserId, ?string $actorRole): ?string
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->first();

        if ($package === null
            || (int) $package->minutes_overdrawn <= 0
            || $package->overdraft_invoice_id !== null
            || $package->overdraft_absorbed_by !== null) {
            return null;
        }

        $amount = $this->rateFor($package, (int) $package->minutes_overdrawn);

        $invoiceId = $this->raiseInvoice(
            (string) $package->academy_id,
            (string) $package->student_id,
            (string) $package->currency,
            [[
                'description' => 'Extra '.$this->humanHours((int) $package->minutes_overdrawn).' beyond package "'.$package->label.'"',
                'amount_minor' => $amount,
            ]],
            (string) ($package->closed_at ?? $package->starts_on),
            $actorUserId,
            $actorRole,
            $package->teacher_id !== null ? (string) $package->teacher_id : null,
        );

        DB::table('lesson_packages')->where('id', $packageId)->update([
            'overdraft_invoice_id' => $invoiceId,
            'updated_at' => now(),
        ]);

        Audit::log(
            'lesson_package.overdraft_billed',
            'lesson_package',
            $packageId,
            (string) $package->academy_id,
            $actorUserId,
            $actorRole,
            after: ['invoice_id' => $invoiceId, 'amount_minor' => $amount],
        );

        return $invoiceId;
    }

    /**
     * The family of a pay-at-the-end block paid early (Sobol, 2026-12-05): raise the block's bill
     * now, for the whole agreed price, so the payment has a bill to land on. From here it is a
     * block paid up front — nothing more is billed when it finishes, and a last lesson that runs
     * over is taken by the next block, as for any up-front block.
     *
     * Only a running block with no bill yet: a finished one already has its bill.
     */
    public function billNow(string $packageId, ?string $actorUserId, ?string $actorRole): string
    {
        $package = DB::table('lesson_packages')->where('id', $packageId)->lockForUpdate()->first();

        if ($package === null) {
            throw ValidationException::withMessages([
                'package_id' => ['Package not found. / الباقة غير موجودة.'],
            ]);
        }

        if ($package->status !== 'ACTIVE' || $package->bill_timing !== 'ON_COMPLETION' || $package->invoice_id !== null) {
            throw ValidationException::withMessages([
                'package_id' => ['Only a running package paid at the end, with no bill yet, can be billed now. / يمكن إصدار الفاتورة الآن لباقة جارية تُدفع في النهاية ولم تصدر فاتورتها بعد فقط.'],
            ]);
        }

        $invoiceId = $this->raiseInvoice(
            (string) $package->academy_id,
            (string) $package->student_id,
            trim((string) $package->currency),
            [[
                'description' => $this->packageLineDescription((string) $package->label, (int) $package->minutes_total, (int) $package->carried_over_minutes, self::lessonLength($package)),
                'amount_minor' => (int) $package->price_minor,
            ]],
            (string) $package->starts_on,
            $actorUserId,
            $actorRole,
            $package->teacher_id !== null ? (string) $package->teacher_id : null,
        );

        DB::table('lesson_packages')->where('id', $packageId)->update([
            'bill_timing' => 'ON_START',
            'invoice_id' => $invoiceId,
            'updated_at' => now(),
        ]);

        Audit::log(
            'lesson_package.billed_now',
            'lesson_package',
            $packageId,
            (string) $package->academy_id,
            $actorUserId,
            $actorRole,
            after: ['invoice_id' => $invoiceId, 'bill_timing' => 'ON_START', 'amount_minor' => (int) $package->price_minor],
            before: ['bill_timing' => 'ON_COMPLETION'],
        );

        return $invoiceId;
    }

    // =========================================================================
    // Private helpers
    // =========================================================================

    /** price for N minutes at the package's snapshotted hourly rate. */
    private function rateFor(object $package, int $minutes): int
    {
        if ($minutes <= 0) {
            return 0;
        }

        return (int) round((int) $package->hourly_rate_minor * $minutes / 60);
    }

    /** The agreed total spread over the block, expressed per hour. */
    private function deriveHourlyRate(int $priceMinor, int $minutesTotal): int
    {
        return $minutesTotal > 0 ? (int) round($priceMinor * 60 / $minutesTotal) : $priceMinor;
    }

    private function activeSubscriptionBasis(string $studentId): ?string
    {
        $basis = DB::table('subscriptions')
            ->where('student_id', $studentId)
            ->where('status', 'ACTIVE')
            ->whereNull('deleted_at')
            ->orderByDesc('start_date')
            ->value('price_basis');

        return $basis !== null ? (string) $basis : null;
    }

    private function studentCurrency(string $studentId, ?object $academy): string
    {
        $currency = DB::table('subscriptions')
            ->where('student_id', $studentId)
            ->where('status', 'ACTIVE')
            ->whereNull('deleted_at')
            ->orderByDesc('start_date')
            ->value('currency');

        return (string) ($currency ?? $academy?->default_currency ?? 'EGP');
    }

    private function studentName(string $studentId): string
    {
        return (string) (DB::table('students')->where('id', $studentId)->value('full_name') ?? '');
    }

    /** The student's most recently closed package in a scope (the one a carry-over would come from). */
    private function latestClosedFor(string $studentId, ?string $teacherId = null, ?string $course = null): ?object
    {
        return self::inSubject(DB::table('lesson_packages')->where('student_id', $studentId)->where('status', 'COMPLETED'), $teacherId, $course)
            ->orderByDesc('sequence_no')
            ->first();
    }

    /** The student's most recent package, whatever its state. */
    private function latestPackageFor(string $studentId): ?object
    {
        return DB::table('lesson_packages')
            ->where('student_id', $studentId)
            ->orderByDesc('sequence_no')
            ->first();
    }

    /** Whether {@see release()} would refuse this session: its package is closed and already billed. */
    public function releaseRefused(string $sessionId): bool
    {
        $package = DB::table('lesson_package_credits as c')
            ->join('lesson_packages as p', 'p.id', '=', 'c.package_id')
            ->where('c.session_id', $sessionId)
            ->first(['p.status', 'p.invoice_id']);

        return $package !== null && $package->status !== 'ACTIVE' && $this->packageIsSettled($package);
    }

    /** Whether a package's bill has moved past OPEN (and so can no longer be edited). */
    private function packageIsSettled(object $package): bool
    {
        if ($package->invoice_id === null) {
            return false;
        }

        $status = DB::table('invoices')->where('id', $package->invoice_id)->value('status');

        return $status !== null && $status !== 'OPEN';
    }

    /**
     * A previous package's overdraft that has been recorded but never put on a bill, in the same
     * currency as the package about to be opened. Cross-currency debt is deliberately left alone
     * rather than converted (§3.6: no FX inside invoicing).
     *
     * @return array{package_id:string, description:string, amount_minor:int}|null
     */
    private function pendingOverdraft(string $studentId, string $currency, ?string $teacherId = null, ?string $course = null): ?array
    {
        $package = self::inSubject(DB::table('lesson_packages'), $teacherId, $course)
            ->where('student_id', $studentId)
            ->where('status', 'COMPLETED')
            ->where('bill_timing', 'ON_START')
            ->where('minutes_overdrawn', '>', 0)
            ->whereNull('overdraft_invoice_id')
            ->whereNull('overdraft_absorbed_by')
            ->where('currency', $currency)
            ->orderByDesc('sequence_no')
            ->first();

        if ($package === null) {
            return null;
        }

        return [
            'package_id' => (string) $package->id,
            'description' => 'Extra '.$this->humanHours((int) $package->minutes_overdrawn).' beyond package "'.$package->label.'"',
            'amount_minor' => $this->rateFor($package, (int) $package->minutes_overdrawn),
        ];
    }

    /**
     * The student's last finished block, when its final lesson ran past the end and nothing has
     * settled those minutes yet — the overdraft a new package takes over as already-used minutes.
     *
     * Only the LAST finished block, and only when the new one is bigger than the overdraft: a new
     * block born already empty would close the moment it opened. That rare case keeps the old
     * money path ({@see pendingOverdraft()}).
     */
    private function absorbableOverdraft(string $studentId, int $capacity, ?string $teacherId = null, ?string $course = null): ?object
    {
        $last = $this->latestClosedFor($studentId, $teacherId, $course);

        if ($last === null
            || (int) $last->minutes_overdrawn <= 0
            || $last->overdraft_invoice_id !== null
            || $last->overdraft_absorbed_by !== null
            || (int) $last->minutes_overdrawn >= $capacity) {
            return null;
        }

        return $last;
    }

    /**
     * Raise the alert when a student starts a new block while an earlier one is still unpaid.
     * Visibility, not enforcement: the lessons keep running, the owner gets told.
     */
    private function flagUnpaidPredecessors(string $academyId, string $studentId, string $newPackageId): void
    {
        $unpaid = DB::table('lesson_packages as p')
            ->join('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->where('p.student_id', $studentId)
            ->where('p.id', '!=', $newPackageId)
            ->whereIn('i.status', ['OPEN', 'CLOSED', 'PARTIALLY_PAID'])
            ->select(['p.id', 'p.label', 'p.sequence_no', 'i.total_minor', 'i.amount_paid_minor', 'i.currency'])
            ->get();

        if ($unpaid->isEmpty()) {
            return;
        }

        $outstanding = $unpaid->sum(fn ($row) => (int) $row->total_minor - (int) $row->amount_paid_minor);

        if ($outstanding <= 0) {
            return;
        }

        $this->notify($academyId, 'PACKAGE_UNPAID', $newPackageId, [
            'package_id' => $newPackageId,
            'student_id' => $studentId,
            'student_name' => $this->studentName($studentId),
            'unpaid_packages' => $unpaid->map(fn ($row) => [
                'id' => (string) $row->id,
                'label' => (string) $row->label,
                'sequence_no' => (int) $row->sequence_no,
            ])->values()->all(),
            'outstanding_minor' => (int) $outstanding,
            'currency' => (string) $unpaid->first()->currency,
        ]);
    }

    /**
     * The hand-made bills a first package may stand on: typed at the desk (`hand_made`) before the
     * student was on file — under a typed name, or on the student's own family — and nobody
     * else's: not a lesson's, a group's, a subscription's or another package's bill. Paid or not:
     * ticking "first package already paid" says the money came in, so an unpaid one is marked paid
     * when the package opens on it ({@see settleFirstPackageBill()}).
     *
     * With `$studentId` (a student on file) their own hand-made bills count too: those are the ones
     * nobody used to be asked about, so the family's money sat on one bill and the package raised
     * another ({@see PackageBillTwins}).
     *
     * @return Builder rows of `invoices` aliased `inv`
     */
    public function firstPackageBills(string $academyId, ?string $guardianId, ?string $studentId = null)
    {
        return DB::table('invoices as inv')
            ->where('inv.academy_id', $academyId)
            ->where('inv.kind', 'MANUAL')
            ->where('inv.hand_made', true)
            ->where('inv.status', '!=', 'VOID')
            ->where('inv.total_minor', '>', 0)
            ->where(fn ($q) => $q
                ->where(fn ($free) => $free->whereNull('inv.student_id')->where(fn ($who) => $who
                    ->where(fn ($typed) => $typed->whereNull('inv.guardian_id')->whereNotNull('inv.payer_name'))
                    ->when($guardianId !== null, fn ($own) => $own->orWhere('inv.guardian_id', $guardianId))))
                ->when($studentId !== null, fn ($own) => $own->orWhere('inv.student_id', $studentId)))
            ->whereNotExists(fn ($e) => $e->selectRaw('1')->from('invoice_line_items as dl')
                ->whereColumn('dl.invoice_id', 'inv.id')
                ->where(fn ($l) => $l->whereNotNull('dl.session_id')
                    ->orWhere(fn ($other) => $other->whereNotNull('dl.student_id')
                        ->when($studentId !== null, fn ($mine) => $mine->where('dl.student_id', '!=', $studentId)))
                    ->orWhereNotNull('dl.class_group_id')->orWhereNotNull('dl.class_group_lesson_id')
                    ->orWhereNotNull('dl.group_cycle')->orWhereNotNull('dl.cancelled_at')))
            ->whereNotExists(fn ($e) => $e->selectRaw('1')->from('lesson_packages as lp')
                ->where(fn ($l) => $l->whereColumn('lp.invoice_id', 'inv.id')->orWhereColumn('lp.overdraft_invoice_id', 'inv.id')))
            ->whereNotExists(fn ($e) => $e->selectRaw('1')->from('centre_subscriptions as cs')->whereColumn('cs.invoice_id', 'inv.id'));
    }

    /**
     * The bills "first package already paid" finds by itself (Ahmed, 2026-11-22): one typed under
     * the student's name or the parent's — the same name once spacing, case, tashkeel and the
     * alef / taa marbuta / alef maqsura spellings are set aside — and the chosen parent's own
     * hand-made bills. `match` says which; name matches first, then the newest.
     *
     * @param  list<string>  $names  the student's name, the parent's
     * @param  ?string  $studentId  a student on file: their own hand-made bills as well
     * @param  ?string  $since  only bills raised from this moment on
     * @return Collection<int, object>
     */
    public function firstPackageMatches(string $academyId, ?string $guardianId, array $names, ?string $currency, ?string $studentId = null, ?string $since = null)
    {
        $names = array_values(array_filter(array_map(static fn ($n) => trim((string) $n), $names), static fn ($n) => $n !== ''));
        $nameKey = self::nameKeySql('inv.payer_name');
        $nameIn = $names === [] ? 'false' : "{$nameKey} in (".implode(', ', array_fill(0, count($names), self::nameKeySql('?'))).')';

        return $this->firstPackageBills($academyId, $guardianId, $studentId)
            ->where(fn ($q) => $q
                ->where(fn ($typed) => $typed->whereNull('inv.guardian_id')->whereRaw($nameIn, $names))
                ->when($guardianId !== null, fn ($own) => $own->orWhere('inv.guardian_id', $guardianId))
                ->when($studentId !== null, fn ($own) => $own->orWhere('inv.student_id', $studentId)))
            ->when($since !== null, fn ($q) => $q->where('inv.created_at', '>=', $since))
            ->when($currency !== null && $currency !== '', fn ($q) => $q->where('inv.currency', strtoupper((string) $currency)))
            ->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')
            ->leftJoin('students as bs', 'bs.id', '=', 'inv.student_id')
            ->orderByRaw('(inv.guardian_id is null) desc')
            ->orderByDesc('inv.created_at')
            ->limit(20)
            ->get([
                'inv.id', 'inv.total_minor', 'inv.amount_paid_minor', 'inv.currency', 'inv.created_at', 'inv.guardian_id',
                DB::raw('coalesce(inv.payer_name, g.full_name, bs.full_name) as payer_name'),
                DB::raw('(select li.description from invoice_line_items li where li.invoice_id = inv.id order by li.created_at, li.id limit 1) as description'),
            ]);
    }

    /**
     * A person's name as one comparable key, in SQL: trimmed, lower-cased, tashkeel and tatweel
     * dropped, runs of spaces made one, and أ/إ/آ/ٱ → ا, ة → ه, ى → ي. `$expr` is a column or `?`.
     */
    public static function nameKeySql(string $expr): string
    {
        return "translate(regexp_replace(regexp_replace(lower(btrim({$expr})), '[\u064B-\u0652\u0640]', '', 'g'), '\s+', ' ', 'g'), 'أإآٱةى', 'ااااهي')";
    }

    /** The hand-made bill named for a new package, or a 422 saying why it cannot be the one. */
    private function adoptableFirstBill(string $academyId, string $invoiceId, string $studentId, string $currency): object
    {
        $guardianId = DB::table('students')->where('id', $studentId)->value('guardian_id');
        $bill = $this->firstPackageBills($academyId, $guardianId !== null ? (string) $guardianId : null, $studentId)
            ->where('inv.id', $invoiceId)
            ->first(['inv.id', 'inv.guardian_id', 'inv.payer_name', 'inv.currency', 'inv.total_minor']);

        if ($bill === null) {
            throw ValidationException::withMessages([
                'package.paid_invoice_id' => ['Choose a hand-made bill that is not tied to anyone else. / اختر فاتورة يدوية غير مرتبطة بطالب آخر.'],
            ]);
        }
        if (strtoupper((string) $bill->currency) !== $currency) {
            throw ValidationException::withMessages([
                'package.paid_invoice_id' => ["That bill is in {$bill->currency}, not {$currency}. / هذه الفاتورة بعملة {$bill->currency} وليست {$currency}."],
            ]);
        }

        return $bill;
    }

    /**
     * "First package already paid": whatever the package's bill still owes is recorded as paid —
     * a receipt where the academy keeps receipts, the classic mark-paid everywhere else — so the
     * block never reaches the Due page. Nothing owed (paid already, or a free block): nothing done.
     *
     * @param  'CASH'|'BANK_TRANSFER'|'OTHER'  $method
     */
    private function settleFirstPackageBill(string $invoiceId, string $academyId, string $method, ?string $actorUserId, ?string $actorRole): void
    {
        $bill = DB::table('invoices')->where('id', $invoiceId)->lockForUpdate()->first();
        $owed = (int) $bill->total_minor - (int) $bill->amount_paid_minor;
        if ($owed <= 0) {
            return;
        }

        $note = 'First package paid before the student was added / الباقة الأولى مدفوعة قبل إضافة الطالب';

        if (Ledger::enabledFor($academyId)) {
            app(Ledger::class)->record($academyId, [], $owed, (string) $bill->currency, [
                'invoice_id' => $invoiceId,
                'method' => $method,
                'note' => $note,
                'received_by' => $actorUserId,
                'actor_role' => $actorRole,
            ]);

            return;
        }

        DB::table('invoices')->where('id', $invoiceId)->update([
            'status' => 'PAID',
            'amount_paid_minor' => (int) $bill->total_minor,
            'paid_at' => now(),
            'payment_method' => $method,
            'payment_reason' => $note,
            'updated_at' => now(),
        ]);
        Audit::log('invoice.marked_paid', 'invoice', $invoiceId, $academyId, $actorUserId, $actorRole, after: [
            'status' => 'PAID',
            'payment_method' => $method,
            'amount_paid_minor' => (int) $bill->total_minor,
            'first_package_paid' => true,
        ]);
    }

    /**
     * Make a bill paid before enrolment the package's own bill. A bill under a typed name moves to
     * whoever the student's bills go to, and the receipts that paid only it move with it, so the
     * family's account shows the charge and its payment together. Totals are never touched.
     */
    private function adoptPaidBill(object $bill, object $academy, string $studentId, string $packageId, ?string $actorUserId, ?string $actorRole): string
    {
        $invoiceId = (string) $bill->id;
        $academyId = (string) $academy->id;

        if ($bill->guardian_id === null) {
            [$guardianId, $payerStudentId] = Ledger::enabledFor($academyId)
                ? app(Invoicing::class)->payerOf($academy, $studentId)
                : [null, $studentId];

            DB::table('invoices')->where('id', $invoiceId)->update([
                'guardian_id' => $guardianId,
                'student_id' => $payerStudentId,
                'payer_name' => null,
                'updated_at' => now(),
            ]);

            DB::table('receipts as r')
                ->whereNull('r.guardian_id')->whereNull('r.student_id')
                ->whereExists(fn ($e) => $e->selectRaw('1')->from('receipt_allocations as ra')
                    ->whereColumn('ra.receipt_id', 'r.id')->where('ra.invoice_id', $invoiceId))
                ->whereNotExists(fn ($e) => $e->selectRaw('1')->from('receipt_allocations as other')
                    ->whereColumn('other.receipt_id', 'r.id')->where('other.invoice_id', '!=', $invoiceId))
                ->update([
                    'guardian_id' => $guardianId,
                    'student_id' => $payerStudentId,
                    'payer_name' => null,
                    'updated_at' => now(),
                ]);
        }

        DB::table('invoice_line_items')->where('invoice_id', $invoiceId)->whereNull('student_id')->update(['student_id' => $studentId]);

        Audit::log('invoice.adopted_by_package', 'invoice', $invoiceId, $academyId, $actorUserId, $actorRole,
            before: ['payer_name' => $bill->payer_name, 'guardian_id' => $bill->guardian_id],
            after: ['student_id' => $studentId, 'package_id' => $packageId]);

        return $invoiceId;
    }

    /**
     * A package raised its own bill while the family's money is on a hand-made one: make the
     * hand-made bill the package's, and void the package's own, so the same money is counted once.
     * Only while nothing is paid on the package's own bill, and only when no other block leans on it
     * (an earlier block's extra minutes are billed there too).
     */
    public function linkHandMadeBill(string $packageId, string $handBillId, ?string $actorUserId, ?string $actorRole): void
    {
        DB::transaction(function () use ($packageId, $handBillId, $actorUserId, $actorRole): void {
            $package = DB::table('lesson_packages')->where('id', $packageId)->lockForUpdate()->first();
            if ($package === null) {
                abort(404, 'Package not found.');
            }

            $own = $package->invoice_id !== null ? DB::table('invoices')->where('id', $package->invoice_id)->lockForUpdate()->first() : null;
            if ($own === null || $package->status === 'CANCELLED' || ! in_array((string) $own->status, ['OPEN', 'CLOSED', 'PARTIALLY_PAID'], true) || (int) $own->amount_paid_minor > 0) {
                throw ValidationException::withMessages(['package' => [
                    'The package bill already has a payment on it, so another bill cannot take its place. / فاتورة الباقة عليها دفعة مسجلة، فلا يمكن أن تحل محلها فاتورة أخرى.',
                ]]);
            }
            if (self::billCarriesOthers((string) $own->id, $packageId)) {
                throw ValidationException::withMessages(['package' => [
                    'This package bill also carries another package’s charge, so it cannot be replaced. / فاتورة هذه الباقة عليها مبلغ يخص باقة أخرى، فلا يمكن استبدالها.',
                ]]);
            }

            DB::table('invoices')->where('id', $handBillId)->lockForUpdate()->first();
            $academy = DB::table('academies')->where('id', $package->academy_id)->first();
            $bill = $this->adoptableFirstBill((string) $package->academy_id, $handBillId, (string) $package->student_id, strtoupper(trim((string) $own->currency)));

            $this->adoptPaidBill($bill, $academy, (string) $package->student_id, $packageId, $actorUserId, $actorRole);
            DB::table('lesson_packages')->where('id', $packageId)->update(['invoice_id' => $handBillId, 'updated_at' => now()]);
            DB::table('invoices')->where('id', $own->id)->update(['status' => 'VOID', 'updated_at' => now()]);

            Audit::log('lesson_package.bill_linked', 'lesson_package', $packageId, (string) $package->academy_id, $actorUserId, $actorRole,
                after: ['invoice_id' => $handBillId, 'total_minor' => (int) $bill->total_minor, 'voided_invoice_id' => (string) $own->id],
                before: ['invoice_id' => (string) $own->id, 'total_minor' => (int) $own->total_minor]);
        });
    }

    /** Is any other block's money on this package's bill: a shared bill, or an earlier block's extra minutes? */
    public static function billCarriesOthers(string $invoiceId, string $packageId): bool
    {
        return DB::table('lesson_packages')
            ->where(fn ($q) => $q->where('overdraft_invoice_id', $invoiceId)
                ->orWhere(fn ($shared) => $shared->where('invoice_id', $invoiceId)->where('id', '!=', $packageId)))
            ->exists();
    }

    /**
     * Create the MANUAL, per-student invoice a package bills onto.
     *
     * Always PER_STUDENT even in a PER_GUARDIAN academy: a package belongs to one child, so
     * folding it into a shared guardian invoice would make "which of my kids used their hours"
     * unanswerable. Lines carry no session_id — manual invoices allow that since Sprint 9 — the
     * per-lesson breakdown lives on the package page, where it belongs.
     *
     * @param  list<array{description:string, amount_minor:int}>  $lines
     * @param  ?string  $teacherId  the package's subject teacher (null = untied), for a discount on one subscription
     */
    private function raiseInvoice(
        string $academyId,
        string $studentId,
        string $currency,
        array $lines,
        string $periodDate,
        ?string $actorUserId,
        ?string $actorRole,
        ?string $teacherId = null,
    ): string {
        $invoiceId = (string) Str::uuid();
        $period = Carbon::parse($periodDate);
        $total = array_sum(array_map(static fn (array $l): int => (int) $l['amount_minor'], $lines));

        // An academy kept by receipts files the bill under whoever the student's bills go to — their
        // guardian, unless it invoices each student — so a family's dues sit on one account. Every
        // other academy keeps the package bill addressed to the child, as it always was.
        [$guardianId, $payerStudentId] = Ledger::enabledFor($academyId)
            ? app(Invoicing::class)->payerOf(DB::table('academies')->where('id', $academyId)->first(), $studentId)
            : [null, $studentId];

        DB::table('invoices')->insert([
            'id' => $invoiceId,
            'academy_id' => $academyId,
            'kind' => 'MANUAL',
            'guardian_id' => $guardianId,
            'student_id' => $payerStudentId,
            'period_year' => (int) $period->year,
            'period_month' => (int) $period->month,
            'status' => 'OPEN',
            'currency' => $currency,
            'subtotal_minor' => $total,
            'total_minor' => $total,
            'public_token' => ShortToken::make(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $discounted = 0;
        foreach ($lines as $line) {
            // A family's standing discount on private lessons comes off a package too.
            $priced = app(PayerDiscounts::class)->apply($academyId, $studentId, PayerDiscounts::SCOPE_PRIVATE, null, (int) $line['amount_minor'], $period->toDateString(), $teacherId);
            DB::table('invoice_line_items')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'invoice_id' => $invoiceId,
                'session_id' => null,
                'student_id' => $studentId,
                'description' => (string) $line['description'],
                'amount_minor' => $priced['amount_minor'],
                'list_amount_minor' => $priced['list_amount_minor'],
                'discount_minor' => $priced['discount_minor'],
                'discount_label' => $priced['discount_label'],
                'currency' => $currency,
                'session_date' => $period->toDateString(),
                'created_at' => now(),
            ]);
            $discounted += $priced['discount_minor'];
        }
        if ($discounted > 0) {
            DB::table('invoices')->where('id', $invoiceId)->update([
                'subtotal_minor' => DB::raw("subtotal_minor - {$discounted}"),
                'total_minor' => DB::raw("total_minor - {$discounted}"),
                'updated_at' => now(),
            ]);
        }
        app(Ledger::class)->afterLinesChanged($invoiceId);

        Audit::log(
            'invoice.created',
            'invoice',
            $invoiceId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: ['kind' => 'MANUAL', 'mode' => 'PACKAGE', 'total_minor' => $total, 'currency' => $currency],
        );

        return $invoiceId;
    }

    /**
     * Write an owner alert, deduped on (subject_id, type) by the partial unique index — the same
     * one-alert-per-subject guarantee the overdue-report job gets per session.
     *
     * @param  array<string,mixed>  $data
     */
    private function notify(string $academyId, string $type, string $subjectId, array $data): void
    {
        DB::table('notifications')->insertOrIgnore([
            'id' => (string) Str::uuid(),
            'academy_id' => $academyId,
            'type' => $type,
            'category' => 'PACKAGES',
            'audience_role' => 'ACADEMY_OWNER',
            'recipient_user_id' => null,
            'session_id' => null,
            'subject_id' => $subjectId,
            'data' => json_encode($data),
            // An explicit offset: a naive bind is read in the Postgres session's zone, which put these
            // rows hours in the past — and WhatsApp group alerts select them by this instant.
            'created_at' => now()->toIso8601String(),
        ]);
    }

    private function creditDescription(object $session, int $minutes, int $overdrawn): string
    {
        $date = Carbon::parse($session->scheduled_at_utc)->toDateString();
        $label = $this->humanHours($minutes).' — '.$date;
        if (self::lessonCountOf($session) > 1) {
            $label .= ' (×'.self::lessonCountOf($session).')';
        }

        return $overdrawn > 0
            ? $label.' ('.$this->humanHours($overdrawn).' beyond the package)'
            : $label;
    }

    /**
     * What a block's bill line says. A block sold in lessons (a centre) says so in its own words —
     * families read this line, and those academies have no hours.
     */
    public function packageLineDescription(string $label, int $minutesTotal, int $carried, ?int $lessonMinutes = null): string
    {
        if ($lessonMinutes !== null && $lessonMinutes > 0) {
            $text = 'اشتراك: '.$label.' — '.LessonCount::ar(LessonCount::whole($minutesTotal, $lessonMinutes));

            return $carried > 0 ? $text.' (+'.$this->amountText($carried, $lessonMinutes).' مُرحَّلة)' : $text;
        }

        $text = 'Package: '.$label.' — '.$this->humanHours($minutesTotal);

        return $carried > 0 ? $text.' (+'.$this->humanHours($carried).' carried over)' : $text;
    }

    /**
     * Every way this block's line may read: bills raised before a centre's lines went to lessons
     * still say hours, and the line is only ever found by what it says.
     *
     * @return list<string>
     */
    public function packageLineDescriptions(string $label, int $minutesTotal, int $carried, ?int $lessonMinutes): array
    {
        return array_values(array_unique([
            $this->packageLineDescription($label, $minutesTotal, $carried, $lessonMinutes),
            $this->packageLineDescription($label, $minutesTotal, $carried),
        ]));
    }

    /** An amount of a block in its own unit: lessons when it was sold in lessons, else hours. */
    public function amountText(int $minutes, ?int $lessonMinutes): string
    {
        return $lessonMinutes !== null && $lessonMinutes > 0
            ? LessonCount::ar(LessonCount::whole($minutes, $lessonMinutes))
            : $this->humanHours($minutes);
    }

    private static function lessonLength(object $package): ?int
    {
        return isset($package->lesson_minutes) ? (int) $package->lesson_minutes : null;
    }

    /** The lessons taught on a block, a double lesson counting two. */
    private function lessonsTaught(string $packageId): int
    {
        return (int) DB::table('lesson_package_credits as c')
            ->join('sessions as se', 'se.id', '=', 'c.session_id')
            ->where('c.package_id', $packageId)
            ->sum(DB::raw('coalesce(se.package_lessons, 1)'));
    }

    /** How many lessons a lesson counts on a block counted in lessons: 1, or what the popup marked. */
    public static function lessonCountOf(object $session): int
    {
        return max(1, (int) ($session->package_lessons ?? 1));
    }

    /** Eastern Arabic digits → ASCII. An array, so `strtr` swaps whole characters, not bytes. */
    private const ARABIC_DIGITS = ['٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4', '٥' => '5', '٦' => '6', '٧' => '7', '٨' => '8', '٩' => '9'];

    /**
     * What a block's label says it sold — "8 × 40", "8 حصص × 30", "٨ × ٤٠" — as lessons and their
     * length, when that agrees with the minutes it was sold within one lesson. "4 × 20" on a block of
     * 240 minutes is three children in one hour-long lesson, not twelve lessons: it does not count.
     *
     * (The digits used to be swapped with a byte-wise `strtr`, which broke every label with an Arabic
     * word in it, so "8 × 45 د — أكتوبر" was never read and the length fell to the timetable.)
     *
     * @return array{lessons: int, minutes: int}|null
     */
    public static function labelTerms(object $package): ?array
    {
        $label = strtr((string) $package->label, self::ARABIC_DIGITS);
        if (preg_match('/(\d+)\s*(?:حصص|حصة|حصه|lessons?)?\s*[×xX*]\s*(\d+)/u', $label, $m) !== 1) {
            return null;
        }
        $lessons = (int) $m[1];
        $minutes = (int) $m[2];
        if ($lessons < 1 || $minutes < 5 || $minutes > 600) {
            return null;
        }

        return abs($lessons * $minutes - (int) $package->minutes_total) < $minutes
            ? ['lessons' => $lessons, 'minutes' => $minutes]
            : null;
    }

    /**
     * A lesson count a label states with no length — "باقه ١٦ حصة", "12 lessons" — or null. A label
     * that also gives the length ("8 × 40") is {@see labelTerms()}'s.
     */
    public static function labelLessonCount(object $package): ?int
    {
        $label = strtr((string) $package->label, self::ARABIC_DIGITS);
        if (preg_match('/[×xX*]\s*\d/u', $label) === 1 || preg_match('/(\d+)\s*(?:حصص|حصة|حصه|lessons?)/u', $label, $m) !== 1) {
            return null;
        }
        $lessons = (int) $m[1];

        return $lessons >= 1 && $lessons <= 200 ? $lessons : null;
    }

    /**
     * The length of one lesson for a block that never said (sold in hours), so it can count lessons:
     * the "N × M" its label was written as, else the student's timetable for that subject, else the
     * length most of its own lessons ran, else most of the student's lessons. Null when nothing says.
     */
    public function detectLessonLength(object $package): ?int
    {
        $terms = self::labelTerms($package);
        if ($terms !== null) {
            return $terms['minutes'];
        }

        $usual = fn ($durations): ?int => $durations->isEmpty()
            ? null
            : (int) $durations->countBy()->sortDesc()->keys()->first();

        $slots = DB::table('schedules as sc')
            ->join('schedule_slots as sl', 'sl.schedule_id', '=', 'sc.id')
            ->where('sc.student_id', $package->student_id)
            ->where('sc.is_active', true)
            ->whereNull('sc.deleted_at')
            ->when($package->teacher_id !== null, fn ($q) => $q->where('sc.teacher_id', $package->teacher_id))
            ->pluck('sl.duration_minutes')
            ->map(fn ($d) => (int) $d)
            ->filter(fn (int $d) => $d >= 5 && $d <= 600);
        if (($fromTimetable = $usual($slots)) !== null) {
            return $fromTimetable;
        }

        // What its lessons ran, else what the student's lessons ran on any block.
        $taught = fn (string $column, string $value) => DB::table('lesson_package_credits as c')
            ->join('sessions as se', 'se.id', '=', 'c.session_id')
            ->where($column, $value)
            ->pluck('se.duration_minutes')
            ->map(fn ($d) => (int) $d)
            ->filter(fn (int $d) => $d >= 5 && $d <= 600);

        return $usual($taught('c.package_id', (string) $package->id))
            ?? $usual($taught('c.student_id', (string) $package->student_id));
    }

    /** Minutes → "2h 30m" / "45m". Display only; the stored quantity is always minutes. */
    public function humanHours(int $minutes): string
    {
        $h = intdiv($minutes, 60);
        $m = $minutes % 60;

        if ($h === 0) {
            return $m.'m';
        }

        return $m === 0 ? $h.'h' : $h.'h '.$m.'m';
    }
}
