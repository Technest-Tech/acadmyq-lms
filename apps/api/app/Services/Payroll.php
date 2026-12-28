<?php

declare(strict_types=1);

namespace App\Services;

use App\Domain\SessionClassifier;
use App\Jobs\OpenFixedSalaryPayoutsJob;
use App\Payroll\PayoutHook;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\CentreBooks;
use App\Support\Entitlement;
use App\Support\Substitutes;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Sprint 8 real payroll implementation — the SECOND money document, structurally parallel to
 * {@see Invoicing}. Where invoicing bills the student, this pays the teacher, from the SAME
 * session data and the SAME {@see SessionClassifier} truth: only an ATTENDED session
 * pays, at the teacher's hourly rate pro-rated by the session length + currency, snapshotted at
 * attendance time (R-PAY-1/3, decision §2). One payout per teacher per period; totals maintained
 * transactionally; immutable after finalize.
 *
 * WHICH hourly rate depends on the teacher's `pay_type` (see {@see lessonPayMinor}): one rate for
 * everyone (HOURLY), the student's own rate with the teacher's as the fallback (PER_STUDENT), or
 * nothing per lesson at all (FIXED) — a fixed-salary teacher is paid `fixed_salary_minor` a month,
 * carried on the statement as `base_minor`. Net = base + Σ lines + rewards − deductions.
 *
 * Idempotency contract: the caller (AttendanceService) guards via `sessions.paid_to_teacher`; this
 * service also uses `insertOrIgnore` on the unique `(payout_id, session_id)` constraint as a
 * concurrency backstop so a duplicate line can never be created (R-PAY-2, decision §3.3).
 *
 * All writes run inside the caller's tenant transaction (GUCs already set), so every DB write is
 * RLS-scoped to the session's academy automatically.
 */
final class Payroll implements PayoutHook
{
    /** Rewards and deductions carry the day they are for, picked by the office. */
    public const REWARD_DATES_CAPABILITY = 'salary_rewards';

    /**
     * The academy-local day a reward or deduction counts on, over `payout_adjustments as adj`,
     * `payouts as p`, `academies as a` and the lesson `sessions as se`:
     *
     *   1. the lesson it is about (the unmarked-lesson sweep, a substitute paid by hand);
     *   2. the day the office gave it — empty everywhere but where `salary_rewards` is on;
     *   3. the day it was typed, held inside the month of the statement it sits on: November's bonuses
     *      typed on 3 December are November's (support #12/#13).
     */
    public const ADJUSTMENT_DAY_SQL = "coalesce(
        (se.scheduled_at_utc at time zone a.timezone)::date,
        adj.effective_on,
        least(
            greatest((adj.created_at at time zone a.timezone)::date, make_date(p.period_year, p.period_month, 1)),
            (make_date(p.period_year, p.period_month, 1) + interval '1 month - 1 day')::date
        )
    )";

    /** What a correction meets on a sealed statement: every other one lifts its seal ({@see correcting()}). */
    private const PAID_OUT_MESSAGE = 'This statement was paid out from the treasury: void that payment first. / هذا الكشف مصروف من الخزنة: ألغِ الصرف أولًا.';

    // -------------------------------------------------------------------------
    // PayoutHook
    // -------------------------------------------------------------------------

    /**
     * A session became ATTENDED → snapshot the teacher's rate and ensure exactly one line item
     * exists on the teacher's OPEN payout for the period — or, when that month's statement is
     * already finalized, on the next one still open ({@see openPayoutForLesson()}).
     */
    public function onSessionAttended(object $session): void
    {
        $academy = DB::table('academies')->where('id', $session->academy_id)->first();
        if ($academy === null) {
            return;
        }

        // Attribution follows the session's teacher — the actual deliverer (decision §4),
        // already reflecting any reschedule/reassignment captured at generation time.
        $teacher = DB::table('teachers')->where('id', $session->teacher_id)->first();
        if ($teacher === null) {
            return; // Defensive: a session with no resolvable teacher cannot accrue pay.
        }

        $tz = $academy->timezone ?: 'UTC';
        $local = Carbon::parse($session->scheduled_at_utc)->setTimezone($tz);
        $year = (int) $local->year;
        $month = (int) $local->month;

        // Snapshot NOW — later rate edits (Sprint 4) must not rewrite this line (R-PAY-1/3).
        $amountMinor = $this->linePayMinor($teacher, $session);
        $currency = (string) $teacher->currency;

        $payoutId = $this->openPayoutForLesson($academy, $teacher, $year, $month);
        $carried = DB::table('payouts')->where('id', $payoutId)
            ->whereRaw('(period_year, period_month) <> (?, ?)', [$year, $month])->exists();

        // Idempotency: if a line already exists for this session, do nothing.
        $exists = DB::table('payout_line_items')
            ->where('payout_id', $payoutId)
            ->where('session_id', $session->id)
            ->exists();

        if ($exists) {
            return;
        }

        $sessionDate = $local->format('Y-m-d');

        // insertOrIgnore is the concurrency backstop for the unique (payout_id, session_id)
        // constraint — even in a race a duplicate line cannot be created (R-PAY-2).
        $inserted = DB::table('payout_line_items')->insertOrIgnore([
            'id' => (string) Str::uuid(),
            'academy_id' => $session->academy_id,
            'payout_id' => $payoutId,
            'session_id' => $session->id,
            'amount_minor' => $amountMinor,
            'currency' => $currency,
            'session_date' => $sessionDate,
            'created_at' => now(),
        ]);

        if ($inserted) {
            DB::table('payouts')
                ->where('id', $payoutId)
                ->update([
                    'total_minor' => DB::raw("total_minor + {$amountMinor}"),
                    'updated_at' => now(),
                ]);

            Audit::log(
                'payout.line_accrued',
                'payout',
                $payoutId,
                (string) $session->academy_id,
                null,
                'SUPER_ADMIN',
                after: [
                    'session_id' => $session->id,
                    'teacher_id' => $session->teacher_id,
                    'amount_minor' => $amountMinor,
                    'currency' => $currency,
                    // The lesson's own month, when its statement was finalized and it was paid on a later one.
                    ...($carried ? ['carried_from' => sprintf('%04d-%02d', $year, $month)] : []),
                ],
            );

            // The month's gross just moved, so any percent-based quality deduction hanging off
            // this statement is now stale — a MONTHLY report docks a % of exactly this total.
            $this->quality()->syncPayout($payoutId);
        }
    }

    /**
     * A session is no longer ATTENDED (corrected before the payout was finalized) → remove its
     * pending line item and reverse the payout total. Rejects if the payout is finalized.
     *
     * Except a curriculum centre on receipts (lingo, 2026-11-03): a lesson recorded on the wrong day
     * is found after the 3rd, and refusing left it stuck on the wrong day for good. There the sealed
     * statement is corrected in place, like every payroll-page correction ({@see correcting()}); only
     * a statement paid from the treasury stays as it was paid, its pay coming off the teacher's open
     * one. Carrying from a statement nobody paid kept the deleted lesson on the salary of the window
     * it was taught in and docked the next one instead (lingo 2026-11-26: "محسوبه من ضمن الراتب").
     * Marking the lesson again pays it on the open statement.
     */
    public function onSessionUnattended(object $session): void
    {
        $line = $this->lessonLine((string) $session->id);

        if ($line === null) {
            return; // Already gone — idempotent.
        }

        $payoutId = (string) $line->payout_id;
        $academyId = (string) $line->academy_id;

        $payout = DB::table('payouts')->where('id', $payoutId)->first();

        if ($payout !== null && $payout->finalized_at !== null) {
            $ctx = app()->bound(AuthContext::class) ? app(AuthContext::class) : null;
            if ($ctx !== null && CentreBooks::enabledFor($academyId)) {
                if ($this->carriesCorrections($payoutId)) {
                    $this->carryLessonDifference($payoutId, -(int) $line->amount_minor, $this->lessonUndoneReason($session), (string) $ctx->userId, (string) $ctx->role);
                } else {
                    $this->correcting($payoutId, fn () => $this->reverseLine($line, $session));
                }

                return;
            }

            // R-PAY immutability: a finalized payout reflects money paid in the real world.
            throw ValidationException::withMessages([
                'payout' => [
                    'Cannot reverse: this teacher\'s payout is already finalized. / لا يمكن التراجع: كشف راتب هذا المدرس نهائي بالفعل.',
                ],
            ]);
        }

        $this->reverseLine($line, $session);
    }

    /**
     * Take this one line off its (open, or being corrected) statement and its amount off the total.
     * Public for repairs that must name the exact line: {@see lessonLine()} prefers an open one.
     */
    public function reverseLine(object $line, object $session): void
    {
        $payoutId = (string) $line->payout_id;
        $amountMinor = (int) $line->amount_minor;

        DB::table('payout_line_items')->where('id', $line->id)->delete();

        DB::table('payouts')
            ->where('id', $payoutId)
            ->update([
                'total_minor' => DB::raw("total_minor - {$amountMinor}"),
                'updated_at' => now(),
            ]);

        Audit::log(
            'payout.line_reversed',
            'payout',
            $payoutId,
            (string) $line->academy_id,
            null,
            'SUPER_ADMIN',
            before: [
                'session_id' => $session->id,
                'amount_minor' => $amountMinor,
            ],
        );

        // A substitute's lesson marked "paid by hand" took its own amount off this statement; with
        // the line gone that deduction has nothing to stand on.
        $this->dropSubstitutePaid((string) $session->id);

        // The month's gross shrank — re-derive the percent-based quality deductions against it.
        $this->quality()->syncPayout($payoutId);
    }

    /**
     * Mark a substitute's lesson as paid by hand: its amount comes off the statement holding its
     * line, as one deduction tied to the lesson. Idempotent. Null when the lesson has no line yet.
     *
     * @throws ValidationException a statement paid from the treasury is refused
     */
    public function markSubstitutePaid(string $sessionId, string $academyId, string $actorUserId, string $actorRole): ?string
    {
        $existing = DB::table('payout_adjustments')->where('session_id', $sessionId)->where('source', 'SUBSTITUTE_PAID')->value('id');
        if ($existing !== null) {
            return (string) $existing;
        }

        $line = $this->lessonLine($sessionId);
        if ($line === null || (int) $line->amount_minor <= 0) {
            return null;
        }

        $session = DB::table('sessions as se')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->where('se.id', $sessionId)
            ->first(['st.full_name as student_name']);

        $reason = 'حصة بديل دُفعت خارج الراتب — '.$line->session_date
            .($session?->student_name ? ' — '.$session->student_name : '');

        return $this->correcting((string) $line->payout_id, function () use ($line, $sessionId, $academyId, $reason, $actorUserId, $actorRole): string {
            $id = $this->addAdjustment(
                payoutId: (string) $line->payout_id,
                academyId: $academyId,
                type: 'DEDUCTION',
                amountMinor: (int) $line->amount_minor,
                reason: mb_substr($reason, 0, 200),
                details: null,
                actorUserId: $actorUserId,
                actorRole: $actorRole,
            );
            DB::table('payout_adjustments')->where('id', $id)->update(['source' => 'SUBSTITUTE_PAID', 'session_id' => $sessionId]);

            return $id;
        });
    }

    /** Undo {@see markSubstitutePaid}: the lesson is owed on its statement again. Idempotent. */
    public function unmarkSubstitutePaid(string $sessionId, string $academyId, string $actorUserId, string $actorRole): void
    {
        $adjustment = DB::table('payout_adjustments')->where('session_id', $sessionId)->where('source', 'SUBSTITUTE_PAID')->first(['id', 'payout_id']);
        if ($adjustment === null) {
            return;
        }

        $this->correcting((string) $adjustment->payout_id, fn () => $this->removeAdjustment((string) $adjustment->id, $academyId, $actorUserId, $actorRole));
    }

    /** The lesson's line is leaving its statement: its "paid by hand" deduction leaves with it. */
    private function dropSubstitutePaid(string $sessionId): void
    {
        $rows = DB::table('payout_adjustments')->where('session_id', $sessionId)->where('source', 'SUBSTITUTE_PAID')->get(['id', 'payout_id', 'amount_minor']);
        foreach ($rows as $row) {
            DB::table('payout_adjustments')->where('id', $row->id)->delete();
            $amount = (int) $row->amount_minor;
            DB::table('payouts')->where('id', $row->payout_id)->update([
                'deductions_minor' => DB::raw("deductions_minor - {$amount}"),
                'total_minor' => DB::raw("total_minor + {$amount}"),
                'updated_at' => now(),
            ]);
        }
    }

    // -------------------------------------------------------------------------
    // Public management operations
    // -------------------------------------------------------------------------

    /**
     * Finalize a single OPEN payout, verifying its total integrity first. Idempotent — an
     * already-finalized payout is a no-op (no double audit, no change).
     *
     * @throws \RuntimeException if total_minor ≠ sum of line items (integrity, AC-8.7)
     */
    public function finalizePayout(
        string $payoutId,
        string $academyId,
        string $actorUserId,
        string $actorRole,
    ): void {
        $payout = DB::table('payouts')
            ->where('id', $payoutId)
            ->where('academy_id', $academyId)
            ->first();

        if ($payout === null) {
            return;
        }

        // Idempotent — already finalized.
        if ($payout->finalized_at !== null) {
            return;
        }

        // Settle the derived quality deductions against the period's FINAL gross before sealing:
        // a MONTHLY report docks a % of the month's total pay, and this is the last moment that
        // total can still move. After finalize the DB triggers freeze the row for good.
        $this->quality()->syncPayout($payoutId);
        $payout = DB::table('payouts')->where('id', $payoutId)->first();
        if ($payout === null) {
            return;
        }

        // Integrity check: net total must equal base + sessions + rewards − deductions (AC-8.7,
        // extended for adjustments and the fixed salary). sessions = sum of per-session lines.
        $lineSum = (int) DB::table('payout_line_items')
            ->where('payout_id', $payoutId)
            ->sum('amount_minor');

        $expected = (int) $payout->base_minor + $lineSum + (int) $payout->rewards_minor - (int) $payout->deductions_minor;

        if ((int) $payout->total_minor !== $expected) {
            throw new \RuntimeException(
                "Payout {$payoutId} integrity failure: total_minor={$payout->total_minor} but "
                ."base({$payout->base_minor}) + sessions({$lineSum}) + rewards({$payout->rewards_minor}) − deductions({$payout->deductions_minor}) = {$expected}."
            );
        }

        $finalizedAt = now();

        DB::table('payouts')
            ->where('id', $payoutId)
            ->update([
                'finalized_at' => $finalizedAt,
                'updated_at' => $finalizedAt,
            ]);

        Audit::log(
            'payout.finalized',
            'payout',
            $payoutId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: [
                'finalized_at' => $finalizedAt->toIso8601String(),
                'total_minor' => (int) $payout->total_minor,
            ],
        );
    }

    /**
     * What was actually paid out of this statement through the treasury. A statement with money out
     * of it is the one thing a correction does not rewrite: its difference carries to an open one.
     */
    public function paidOutMinor(string $payoutId): int
    {
        return (int) DB::table('expenses')->where('payout_id', $payoutId)->whereNull('voided_at')->sum('amount_minor');
    }

    /**
     * Whether a correction to this statement carries forward instead of changing it: sealed, and
     * paid from the treasury. Any other sealed statement is corrected in place ({@see correcting()}).
     */
    public function carriesCorrections(string $payoutId): bool
    {
        return DB::table('payouts')->where('id', $payoutId)->whereNotNull('finalized_at')->exists()
            && $this->paidOutMinor($payoutId) > 0;
    }

    /**
     * Run a correction on a statement, sealed or not. The seal is lifted for `$change` and put back
     * with its own date, so the statement reads as it did, with the corrected figures, and every open
     * statement's rules apply inside: lines and totals move on it, not on next month (Alrayan,
     * 2026-11-03). A statement paid from the treasury keeps its seal, so `$change` meets it as sealed.
     *
     * @template T
     *
     * @param  callable(): T  $change
     * @return T
     */
    public function correcting(?string $payoutId, callable $change): mixed
    {
        return DB::transaction(function () use ($payoutId, $change) {
            $payout = $payoutId !== null
                ? DB::table('payouts')->where('id', $payoutId)->lockForUpdate()->first(['id', 'academy_id', 'finalized_at', 'total_minor'])
                : null;

            if ($payout === null || $payout->finalized_at === null || $this->paidOutMinor((string) $payoutId) > 0) {
                return $change();
            }

            $this->unseal((string) $payoutId);
            $result = $change();

            DB::table('payouts')->where('id', $payoutId)->update(['finalized_at' => $payout->finalized_at, 'updated_at' => now()]);

            $ctx = app()->bound(AuthContext::class) ? app(AuthContext::class) : null;
            Audit::log('payout.corrected_after_seal', 'payout', (string) $payoutId, (string) $payout->academy_id, $ctx?->userId, $ctx?->role ?? 'SUPER_ADMIN',
                after: ['total_minor' => (int) DB::table('payouts')->where('id', $payoutId)->value('total_minor')],
                before: ['total_minor' => (int) $payout->total_minor]);

            return $result;
        });
    }

    private function unseal(string $payoutId): void
    {
        DB::statement("select set_config('app.correcting_payout_id', ?, true)", [$payoutId]);
        DB::table('payouts')->where('id', $payoutId)->update(['finalized_at' => null, 'updated_at' => now()]);
        DB::statement("select set_config('app.correcting_payout_id', '', true)");
    }

    /**
     * Delete a teacher's statement for a month, open or sealed: its lessons stay as they were taught
     * and earn nothing until counted again. The lines and adjustments are kept in the audit row, the
     * only way back. Refused while treasury money is out of it: void that payment first.
     *
     * @throws ValidationException
     */
    public function deleteStatement(string $payoutId, string $academyId, string $actorUserId, string $actorRole): void
    {
        DB::transaction(function () use ($payoutId, $academyId, $actorUserId, $actorRole): void {
            $payout = DB::table('payouts')->where('id', $payoutId)->where('academy_id', $academyId)->lockForUpdate()->first();
            if ($payout === null) {
                throw ValidationException::withMessages(['payout' => ['Payout not found.']]);
            }
            if ($this->paidOutMinor($payoutId) > 0) {
                throw ValidationException::withMessages(['payout' => [self::PAID_OUT_MESSAGE]]);
            }
            // The tick is the only record that this money went out; it should not vanish with the statement.
            if ($payout->transferred_at !== null) {
                throw ValidationException::withMessages(['payout' => ['This salary is marked as transferred: remove the mark first. / هذا المرتب مُعلَّم بأنه تم تحويله: ألغِ العلامة أولًا.']]);
            }

            $lines = DB::table('payout_line_items')->where('payout_id', $payoutId)->get(['id', 'session_id', 'amount_minor', 'session_date', 'description']);
            $adjustments = DB::table('payout_adjustments')->where('payout_id', $payoutId)->get(['id', 'type', 'source', 'amount_minor', 'reason', 'session_id']);

            $this->dropCarriedFrom($payoutId, $academyId, $actorUserId, $actorRole);
            if ($payout->finalized_at !== null) {
                $this->unseal($payoutId);
            }
            // A voided payment keeps its row; it no longer points at anything.
            DB::table('expenses')->where('payout_id', $payoutId)->update(['payout_id' => null]);
            DB::table('payouts')->where('id', $payoutId)->delete();

            Audit::log('payout.deleted', 'payout', $payoutId, $academyId, $actorUserId, $actorRole, before: [
                'teacher_id' => (string) $payout->teacher_id,
                'period' => sprintf('%04d-%02d', $payout->period_year, $payout->period_month),
                'finalized_at' => $payout->finalized_at,
                'total_minor' => (int) $payout->total_minor,
                'base_minor' => (int) $payout->base_minor,
                'lines' => $lines->all(),
                'adjustments' => $adjustments->all(),
            ]);
        });
    }

    /** Differences carried from this statement, on open ones: once it is itself corrected they would count twice. */
    private function dropCarriedFrom(string $payoutId, string $academyId, string $actorUserId, string $actorRole): void
    {
        $carried = DB::table('payout_adjustments as a')
            ->join('payouts as p', 'p.id', '=', 'a.payout_id')
            ->where('a.repriced_payout_id', $payoutId)
            ->whereNull('p.finalized_at')
            ->pluck('a.id');

        foreach ($carried as $id) {
            $this->removeAdjustment((string) $id, $academyId, $actorUserId, $actorRole);
        }
    }

    /**
     * Finalize all OPEN payouts for an academy in the given period.
     *
     * @return int number of payouts actually finalized
     */
    public function finalizePeriodPayouts(
        string $academyId,
        int $year,
        int $month,
        string $actorUserId,
        string $actorRole,
    ): int {
        $payouts = DB::table('payouts')
            ->where('academy_id', $academyId)
            ->where('period_year', $year)
            ->where('period_month', $month)
            ->whereNull('finalized_at')
            ->get(['id']);

        $finalized = 0;
        foreach ($payouts as $payout) {
            $this->finalizePayout((string) $payout->id, $academyId, $actorUserId, $actorRole);
            $finalized++;
        }

        return $finalized;
    }

    // -------------------------------------------------------------------------
    // Adjustments — owner-entered REWARDS (bonuses) and DEDUCTIONS
    // -------------------------------------------------------------------------

    /**
     * Add a REWARD or DEDUCTION to an OPEN payout, with a required reason and optional details.
     * The amount is stored positive; the type decides the sign applied to the running subtotals
     * and the net total. Rejected if the payout is finalized (immutability).
     *
     * @return string the new adjustment UUID
     *
     * @throws ValidationException if the payout is missing/finalized, the type is invalid, or
     *                             the amount is non-positive.
     */
    public function addAdjustment(
        string $payoutId,
        string $academyId,
        string $type,
        int $amountMinor,
        string $reason,
        ?string $details,
        string $actorUserId,
        string $actorRole,
        ?string $repricedPayoutId = null,
        ?string $effectiveOn = null,
    ): string {
        $type = strtoupper($type);

        if (! in_array($type, ['REWARD', 'DEDUCTION'], true)) {
            throw ValidationException::withMessages(['type' => ['Adjustment type must be REWARD or DEDUCTION.']]);
        }
        if ($amountMinor <= 0) {
            throw ValidationException::withMessages(['amount_minor' => ['Amount must be greater than zero.']]);
        }
        if (trim($reason) === '') {
            throw ValidationException::withMessages(['reason' => ['A reason is required.']]);
        }

        $payout = DB::table('payouts')
            ->where('id', $payoutId)
            ->where('academy_id', $academyId)
            ->first();

        if ($payout === null) {
            throw ValidationException::withMessages(['payout' => ['Payout not found.']]);
        }
        if ($payout->finalized_at !== null) {
            throw ValidationException::withMessages(['payout' => [self::PAID_OUT_MESSAGE]]);
        }

        $id = (string) Str::uuid();

        DB::table('payout_adjustments')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'payout_id' => $payoutId,
            'type' => $type,
            'amount_minor' => $amountMinor,
            'currency' => $payout->currency,   // inherit the statement currency (no FX)
            'reason' => $reason,
            'details' => $details,
            'repriced_payout_id' => $repricedPayoutId,
            'effective_on' => $effectiveOn,
            'created_by' => $actorUserId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $delta = $type === 'REWARD' ? 'rewards_minor' : 'deductions_minor';
        $totalOp = $type === 'REWARD' ? '+' : '-';

        DB::table('payouts')
            ->where('id', $payoutId)
            ->update([
                $delta => DB::raw("{$delta} + {$amountMinor}"),
                'total_minor' => DB::raw("total_minor {$totalOp} {$amountMinor}"),
                'updated_at' => now(),
            ]);

        Audit::log(
            'payout.adjustment_added',
            'payout',
            $payoutId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: [
                'adjustment_id' => $id,
                'type' => $type,
                'amount_minor' => $amountMinor,
                'reason' => $reason,
            ] + ($effectiveOn !== null ? ['effective_on' => $effectiveOn] : []),
        );

        return $id;
    }

    /**
     * Change the day a hand-typed reward or deduction is for (`salary_rewards`). Inside the same month
     * only the day moves; a day in another month moves the money to that month's statement as well,
     * both in one transaction. A statement paid from the treasury refuses, as it does everywhere.
     *
     * @return string the adjustment's id: a new one when it changed statements
     *
     * @throws ValidationException
     */
    public function redateAdjustment(string $adjustmentId, string $academyId, string $effectiveOn, string $actorUserId, string $actorRole): string
    {
        return DB::transaction(function () use ($adjustmentId, $academyId, $effectiveOn, $actorUserId, $actorRole): string {
            $row = DB::table('payout_adjustments as adj')
                ->join('payouts as p', 'p.id', '=', 'adj.payout_id')
                ->where('adj.id', $adjustmentId)
                ->where('adj.academy_id', $academyId)
                ->first(['adj.*', 'p.teacher_id', 'p.period_year', 'p.period_month']);
            if ($row === null) {
                throw ValidationException::withMessages(['effective_on' => ['Adjustment not found.']]);
            }

            [$year, $month] = array_map('intval', explode('-', $effectiveOn));
            $from = (string) $row->payout_id;

            if ($year === (int) $row->period_year && $month === (int) $row->period_month) {
                $this->correcting($from, function () use ($from, $adjustmentId, $effectiveOn): void {
                    $this->refuseSealed($from);
                    DB::table('payout_adjustments')->where('id', $adjustmentId)->update(['effective_on' => $effectiveOn, 'updated_at' => now()]);
                });
                $id = $adjustmentId;
            } else {
                $this->correcting($from, fn () => $this->removeAdjustment($adjustmentId, $academyId, $actorUserId, $actorRole));
                $to = $this->ensureOpenPayoutFor($academyId, (string) $row->teacher_id, $year, $month);
                if ($to === null) {
                    throw ValidationException::withMessages(['effective_on' => ['Teacher not found.']]);
                }
                $id = $this->correcting($to, fn (): string => $this->addAdjustment(
                    payoutId: $to,
                    academyId: $academyId,
                    type: (string) $row->type,
                    amountMinor: (int) $row->amount_minor,
                    reason: (string) $row->reason,
                    details: $row->details,
                    actorUserId: $actorUserId,
                    actorRole: $actorRole,
                    effectiveOn: $effectiveOn,
                ));
            }

            Audit::log('payout.adjustment_redated', 'payout', $from, $academyId, $actorUserId, $actorRole,
                after: ['adjustment_id' => $id, 'effective_on' => $effectiveOn],
                before: ['adjustment_id' => $adjustmentId, 'effective_on' => $row->effective_on, 'created_at' => (string) $row->created_at]);

            return $id;
        });
    }

    /**
     * A day on a reward is for the academies with `salary_rewards` only: anywhere else it is refused
     * rather than stored unseen. On a statement already chosen it must fall inside that month, or the
     * money would sit on one month and count in another.
     *
     * @throws ValidationException
     */
    public function guardRewardDate(string $academyId, ?string $effectiveOn, ?string $payoutId = null): void
    {
        if ($effectiveOn === null) {
            return;
        }
        if (! Entitlement::hasCapability($academyId, self::REWARD_DATES_CAPABILITY)) {
            throw ValidationException::withMessages([
                'effective_on' => ['A date on a reward is not available for this academy. / تاريخ المكافأة غير متاح لهذه الأكاديمية.'],
            ]);
        }
        $payout = $payoutId !== null ? DB::table('payouts')->where('id', $payoutId)->first(['period_year', 'period_month']) : null;
        if ($payout !== null && substr($effectiveOn, 0, 7) !== sprintf('%04d-%02d', $payout->period_year, $payout->period_month)) {
            throw ValidationException::withMessages([
                'effective_on' => ['Pick a day inside this statement\'s month. / اختر يومًا داخل شهر هذا الكشف.'],
            ]);
        }
    }

    private function refuseSealed(string $payoutId): void
    {
        if (DB::table('payouts')->where('id', $payoutId)->whereNotNull('finalized_at')->exists()) {
            throw ValidationException::withMessages(['payout' => [self::PAID_OUT_MESSAGE]]);
        }
    }

    /**
     * Remove an adjustment from an OPEN payout, reversing its effect on the subtotals and the net
     * total. Rejected if the payout is finalized. Idempotent — a missing adjustment is a no-op.
     */
    public function removeAdjustment(
        string $adjustmentId,
        string $academyId,
        string $actorUserId,
        string $actorRole,
    ): void {
        $adjustment = DB::table('payout_adjustments')
            ->where('id', $adjustmentId)
            ->where('academy_id', $academyId)
            ->first();

        if ($adjustment === null) {
            return; // Already gone — idempotent.
        }

        $payout = DB::table('payouts')->where('id', $adjustment->payout_id)->first();

        if ($payout !== null && $payout->finalized_at !== null) {
            throw ValidationException::withMessages(['payout' => [self::PAID_OUT_MESSAGE]]);
        }

        $amountMinor = (int) $adjustment->amount_minor;
        $isReward = $adjustment->type === 'REWARD';

        DB::table('payout_adjustments')->where('id', $adjustmentId)->delete();

        $delta = $isReward ? 'rewards_minor' : 'deductions_minor';
        $totalOp = $isReward ? '-' : '+';

        DB::table('payouts')
            ->where('id', $adjustment->payout_id)
            ->update([
                $delta => DB::raw("{$delta} - {$amountMinor}"),
                'total_minor' => DB::raw("total_minor {$totalOp} {$amountMinor}"),
                'updated_at' => now(),
            ]);

        Audit::log(
            'payout.adjustment_removed',
            'payout',
            (string) $adjustment->payout_id,
            $academyId,
            $actorUserId,
            $actorRole,
            before: [
                'adjustment_id' => $adjustmentId,
                'type' => $adjustment->type,
                'amount_minor' => $amountMinor,
                'reason' => $adjustment->reason,
            ],
        );
    }

    // -------------------------------------------------------------------------
    // Group classes (docs/groups) — lesson-less lines on the same statements
    // -------------------------------------------------------------------------

    /**
     * Make the teacher's statement for `$year-$month` carry exactly one group line under `$anchor`
     * — `['class_group_lesson_id' => …]` for a held lesson, or `['class_group_id' => …,
     * 'group_period' => …]` for a month's revenue share — worth `$amountMinor`. Creates it, moves it
     * by the delta, or leaves it; the partial unique indexes make a second line impossible.
     *
     * A FINALIZED statement is money already paid: a needed change there is refused (the throw rolls
     * the caller back) unless `$quietWhenFinalized`, which the revenue-share sync uses so billing a
     * late member never fails because last month's salaries are sealed. A lesson's caller lifts the
     * seal first ({@see correcting()}), so what still arrives sealed was paid from the treasury: a
     * lesson with no line yet goes on the next open statement, as a late private lesson does.
     *
     * @param  array<string, string>  $anchor
     */
    public function upsertGroupLine(string $academyId, string $teacherId, int $year, int $month, array $anchor, int $amountMinor, string $description, string $sessionDate, bool $quietWhenFinalized = false): void
    {
        $existing = DB::table('payout_line_items')->where($anchor)->first();
        $payoutId = $this->ensureOpenPayoutFor($academyId, $teacherId, $year, $month);
        if ($payoutId === null) {
            return;
        }

        // The line lives on another statement (the lesson changed hands, or months) — move it.
        if ($existing !== null && (string) $existing->payout_id !== $payoutId) {
            if (! $this->removeGroupLine($existing, $quietWhenFinalized)) {
                return;
            }
            $existing = null;
        }

        $finalized = DB::table('payouts')->where('id', $payoutId)->value('finalized_at') !== null;
        $delta = $amountMinor - (int) ($existing->amount_minor ?? 0);

        if ($existing !== null && $delta === 0) {
            if ((string) $existing->description !== $description && ! $finalized) {
                DB::table('payout_line_items')->where('id', $existing->id)->update(['description' => $description]);
            }

            return;
        }

        if ($finalized) {
            // Nothing owed and nothing recorded: a sealed statement has nothing to say about it.
            if ($quietWhenFinalized || ($existing === null && $amountMinor === 0)) {
                return;
            }
            if ($existing !== null) {
                throw ValidationException::withMessages([
                    'payout' => [$this->paidOutMinor($payoutId) > 0 ? self::PAID_OUT_MESSAGE : 'This teacher\'s statement for that month is already finalized. / كشف راتب المدرس لهذا الشهر نهائي بالفعل.'],
                ]);
            }
            $payoutId = $this->openPayoutForLesson(DB::table('academies')->where('id', $academyId)->first(), DB::table('teachers')->where('id', $teacherId)->first(), $year, $month);
        }

        $currency = (string) DB::table('payouts')->where('id', $payoutId)->value('currency');

        if ($existing === null) {
            DB::table('payout_line_items')->insert($anchor + [
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'payout_id' => $payoutId,
                'session_id' => null,
                'amount_minor' => $amountMinor,
                'currency' => $currency,
                'session_date' => $sessionDate,
                'description' => $description,
                'created_at' => now(),
            ]);
        } else {
            DB::table('payout_line_items')->where('id', $existing->id)->update([
                'amount_minor' => $amountMinor,
                'description' => $description,
            ]);
        }

        DB::table('payouts')->where('id', $payoutId)->update([
            'total_minor' => DB::raw("total_minor + {$delta}"),
            'updated_at' => now(),
        ]);

        Audit::log($existing === null ? 'payout.line_accrued' : 'payout.line_repriced', 'payout', $payoutId, $academyId, null, 'SUPER_ADMIN', after: $anchor + [
            'teacher_id' => $teacherId,
            'amount_minor' => $amountMinor,
        ], before: $existing !== null ? ['amount_minor' => (int) $existing->amount_minor] : null);

        $this->quality()->syncPayout($payoutId);
    }

    /**
     * The pay that undoing this lesson would carry to the teacher's open statement, or null when it
     * would simply reverse (or refuse): the amount the undo dialog reports back.
     *
     * @return array{amount_minor: int, currency: string}|null
     */
    public function sealedLessonPay(object $session): ?array
    {
        if (! (bool) $session->paid_to_teacher || ! CentreBooks::enabledFor((string) $session->academy_id)) {
            return null;
        }
        $line = $this->lessonLine((string) $session->id);

        // Only a statement paid from the treasury carries; any other sealed one is corrected in place.
        return $line !== null && $line->finalized_at !== null && $this->carriesCorrections((string) $line->payout_id)
            ? ['amount_minor' => (int) $line->amount_minor, 'currency' => (string) $line->currency]
            : null;
    }

    /** The lesson's line that still counts: an open statement's first, then the latest sealed one. */
    private function lessonLine(string $sessionId): ?object
    {
        return DB::table('payout_line_items as li')
            ->join('payouts as p', 'p.id', '=', 'li.payout_id')
            ->where('li.session_id', $sessionId)
            ->orderByRaw('p.finalized_at is not null')
            ->orderByDesc('li.created_at')
            ->first(['li.*', 'p.finalized_at']);
    }

    private function lessonUndoneReason(object $session): string
    {
        $timezone = (string) (DB::table('academies')->where('id', $session->academy_id)->value('timezone') ?: 'UTC');
        $name = DB::table('students')->where('id', $session->student_id)->value('full_name') ?? '—';
        $text = Carbon::parse($session->scheduled_at_utc)->setTimezone($timezone)->format('d/m/Y').' · '.$name;

        return "Lesson undone: {$text} / تراجع عن حصة: {$text}";
    }

    /**
     * Take a group line off its statement. Refused on a finalized statement (or, when `$quiet`,
     * skipped) — returns whether it was removed.
     */
    public function removeGroupLine(object $line, bool $quiet = false): bool
    {
        if (DB::table('payouts')->where('id', $line->payout_id)->value('finalized_at') !== null) {
            if ($quiet) {
                return false;
            }
            throw ValidationException::withMessages([
                'payout' => [$this->paidOutMinor((string) $line->payout_id) > 0 ? self::PAID_OUT_MESSAGE : 'Cannot reverse: this teacher\'s payout is already finalized. / لا يمكن التراجع: كشف راتب هذا المدرس نهائي بالفعل.'],
            ]);
        }

        $amountMinor = (int) $line->amount_minor;
        DB::table('payout_line_items')->where('id', $line->id)->delete();
        DB::table('payouts')->where('id', $line->payout_id)->update([
            'total_minor' => DB::raw("total_minor - {$amountMinor}"),
            'updated_at' => now(),
        ]);

        Audit::log('payout.line_reversed', 'payout', (string) $line->payout_id, (string) $line->academy_id, null, 'SUPER_ADMIN', before: [
            'class_group_lesson_id' => $line->class_group_lesson_id,
            'class_group_id' => $line->class_group_id,
            'amount_minor' => $amountMinor,
        ]);

        $this->quality()->syncPayout((string) $line->payout_id);

        return true;
    }

    // -------------------------------------------------------------------------
    // Pay types — HOURLY, PER_STUDENT, FIXED
    // -------------------------------------------------------------------------

    public const PAY_HOURLY = 'HOURLY';

    public const PAY_PER_STUDENT = 'PER_STUDENT';

    public const PAY_FIXED = 'FIXED';

    public const PAY_TYPES = [self::PAY_HOURLY, self::PAY_PER_STUDENT, self::PAY_FIXED];

    /** The academy switch that lets a teacher carry a fixed 40-minute price ({@see lesson40Price()}). */
    public const LESSON40_CAPABILITY = 'lesson40_price';

    /**
     * The fixed price an HOURLY teacher earns for a lesson of exactly 40 minutes, when one is set
     * (`teachers.lesson40_minor`, Lingo 2026-11-26) — instead of two thirds of the hour. Null: no
     * such price, the lesson is pro-rated like any other. Only the switch's academies can set one.
     */
    public static function lesson40Price(object $teacher, int $durationMinutes): ?int
    {
        if ($durationMinutes !== 40 || ($teacher->pay_type ?? self::PAY_HOURLY) !== self::PAY_HOURLY) {
            return null;
        }
        $price = $teacher->lesson40_minor ?? null;

        return $price !== null ? (int) $price : null;
    }

    /**
     * What one lesson with this student pays the teacher, before any free-trial zeroing — THE
     * pricing rule, shared by attendance, re-pricing and the unmarked-lesson sweep so the three
     * can never disagree about what a lesson is worth.
     *
     * Every rate is HOURLY and pro-rated by the lesson's length (a 30-min lesson at 50/hr pays
     * 25). PER_STUDENT takes the student's own rate when one is set and the teacher's rate
     * otherwise. FIXED pays nothing per lesson: the month's salary is the pay. An hourly teacher
     * with a 40-minute price earns that price for a 40-minute lesson ({@see lesson40Price()}).
     */
    public function lessonPayMinor(object $teacher, ?string $studentId, int $durationMinutes): int
    {
        $payType = (string) ($teacher->pay_type ?? self::PAY_HOURLY);

        if ($payType === self::PAY_FIXED) {
            return 0;
        }

        $forty = self::lesson40Price($teacher, $durationMinutes);
        if ($forty !== null) {
            return $forty;
        }

        $hourlyRateMinor = (int) $teacher->session_rate_minor;

        if ($payType === self::PAY_PER_STUDENT && $studentId !== null) {
            $own = DB::table('teacher_student_rates')
                ->where('teacher_id', $teacher->id)
                ->where('student_id', $studentId)
                ->value('rate_minor');
            if ($own !== null) {
                $hourlyRateMinor = (int) $own;
            }
        }

        return (int) round($hourlyRateMinor * $durationMinutes / 60);
    }

    /** The month's fixed salary a teacher is owed — 0 for anyone paid by the lesson. */
    public static function baseSalaryMinor(object $teacher): int
    {
        return ($teacher->pay_type ?? self::PAY_HOURLY) === self::PAY_FIXED
            ? (int) $teacher->fixed_salary_minor
            : 0;
    }

    /**
     * Bring the teacher's CURRENT month's statement in line with their fixed salary, after their
     * pay setup changed (switched to/from FIXED, or the salary itself moved).
     *
     * Only the current month: last month's statement, still open until the 3rd, was earned under
     * the old terms. When a salary is owed and there is no statement yet, one is opened — so a
     * fixed-salary teacher shows on payroll from day one instead of from their first lesson.
     * Moves the net by the DELTA, never by restating it (the finalize integrity check).
     */
    public function syncFixedSalary(string $teacherId, ?string $actorUserId = null, string $actorRole = 'SUPER_ADMIN'): void
    {
        $teacher = DB::table('teachers')->where('id', $teacherId)->first();
        if ($teacher === null || $teacher->deleted_at !== null) {
            return;
        }

        $academy = DB::table('academies')->where('id', $teacher->academy_id)->first();
        if ($academy === null) {
            return;
        }

        [$year, $month] = $this->currentPeriod($academy);
        $base = self::baseSalaryMinor($teacher);

        $payout = DB::table('payouts')
            ->where('teacher_id', $teacherId)
            ->where('period_year', $year)
            ->where('period_month', $month)
            ->first();

        if ($payout === null) {
            if ($base > 0) {
                $this->ensureOpenPayout($academy, $teacher, $year, $month);
            }

            return;
        }

        // A sealed statement is money already paid; a statement in another currency cannot take
        // a salary quoted in this one without inventing an exchange rate.
        if ($payout->finalized_at !== null || $payout->currency !== $teacher->currency) {
            return;
        }

        $this->moveBase($payout, $base, $actorUserId, $actorRole);
    }

    /**
     * Open this month's statement for every active fixed-salary teacher who has none yet. Run
     * daily by {@see OpenFixedSalaryPayoutsJob}: a salaried teacher is owed their pay
     * whether or not they taught, so their statement cannot wait for an attended lesson to exist.
     *
     * @return int statements opened
     */
    public function openFixedSalaryPayouts(string $academyId): int
    {
        $academy = DB::table('academies')->where('id', $academyId)->first();
        if ($academy === null) {
            return 0;
        }

        [$year, $month] = $this->currentPeriod($academy);

        $teachers = DB::table('teachers as t')
            ->where('t.pay_type', self::PAY_FIXED)
            ->where('t.fixed_salary_minor', '>', 0)
            ->where('t.is_active', true)
            ->whereNull('t.deleted_at')
            ->whereNotExists(function ($q) use ($year, $month) {
                $q->select(DB::raw(1))
                    ->from('payouts as p')
                    ->whereColumn('p.teacher_id', 't.id')
                    ->where('p.period_year', $year)
                    ->where('p.period_month', $month);
            })
            ->get(['t.*']);

        foreach ($teachers as $teacher) {
            $this->ensureOpenPayout($academy, $teacher, $year, $month);
        }

        return $teachers->count();
    }

    /**
     * Re-price an OPEN statement against the teacher's CURRENT pay setup: every lesson line at
     * today's rate for its student, and the fixed salary at today's amount.
     *
     * Lines are snapshotted at attendance on purpose (R-PAY-1/3), so a rate set AFTER lessons were
     * marked — the common case when an academy configures pay mid-month — would otherwise never
     * reach them. This is the owner's explicit "apply the new rates to this month", never an
     * automatic side effect of editing a teacher (a FIRST price is the exception, and only for
     * lessons at zero: {@see priceUnpricedLessons()}). Each line moves by its own delta and the net by
     * their sum, so the finalize integrity check still means something.
     *
     * @return int the net change applied to the statement (may be negative or zero)
     *
     * @throws ValidationException missing/finalized statement, or a currency that no longer matches
     */
    public function repricePayout(string $payoutId, string $academyId, string $actorUserId, string $actorRole): int
    {
        $payout = DB::table('payouts')
            ->where('id', $payoutId)
            ->where('academy_id', $academyId)
            ->first();

        if ($payout === null) {
            throw ValidationException::withMessages(['payout' => ['Payout not found.']]);
        }
        if ($payout->finalized_at !== null) {
            throw ValidationException::withMessages(['payout' => [self::PAID_OUT_MESSAGE]]);
        }

        $teacher = $this->teacherForReprice($payout);
        $this->dropCarriedFrom($payoutId, $academyId, $actorUserId, $actorRole);

        $linesDelta = 0;
        $linesChanged = 0;
        foreach ($this->repricedLines($payoutId, $teacher) as $line) {
            DB::table('payout_line_items')->where('id', $line['id'])->update(['amount_minor' => $line['fresh']]);
            $linesDelta += $line['delta'];
            $linesChanged++;
        }

        $baseBefore = (int) $payout->base_minor;
        $baseAfter = self::baseSalaryMinor($teacher);

        if ($linesDelta === 0 && $baseAfter === $baseBefore) {
            return 0;
        }

        DB::table('payouts')
            ->where('id', $payoutId)
            ->update([
                'base_minor' => DB::raw('base_minor + '.($baseAfter - $baseBefore)),
                'total_minor' => DB::raw('total_minor + '.($linesDelta + $baseAfter - $baseBefore)),
                'updated_at' => now(),
            ]);

        Audit::log(
            'payout.repriced',
            'payout',
            $payoutId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: [
                'pay_type' => $teacher->pay_type,
                'lines_changed' => $linesChanged,
                'lines_delta_minor' => $linesDelta,
                'base_minor' => $baseAfter,
                'total_minor' => (int) $payout->total_minor + $linesDelta + $baseAfter - $baseBefore,
            ],
            before: [
                'base_minor' => $baseBefore,
                'total_minor' => (int) $payout->total_minor,
            ],
        );

        // The gross moved — re-derive the percent-based quality deductions against it.
        $this->quality()->syncPayout($payoutId);

        return $linesDelta + $baseAfter - $baseBefore;
    }

    /**
     * A teacher who had no price has just been given one: price the lessons that sit at zero on the
     * statements still open. Nobody agreed on that zero, it only means the lessons were marked before
     * the price was typed, and an office that types it on the 12th expects the 3rd to be paid too
     * (الإحسان, December 2026: a month of salaries at zero, twice, until someone pressed recalculate).
     *
     * Only lines at zero move, so a changed price still reaches nothing already priced
     * ({@see repricePayout()} is the explicit way). Left alone: a sealed statement, one whose money
     * has gone out, one in another currency, a free lesson, and a student priced at zero on purpose
     * (`$zeroOnPurpose`).
     *
     * @param  list<string>  $zeroOnPurpose  students who had a price of their own before this change
     * @return int what the statements gained
     */
    public function priceUnpricedLessons(string $teacherId, array $zeroOnPurpose, string $actorUserId, string $actorRole): int
    {
        $teacher = DB::table('teachers')->where('id', $teacherId)->first();
        if ($teacher === null || $teacher->pay_type === self::PAY_FIXED) {
            return 0;
        }

        $gained = 0;
        $open = DB::table('payouts')->where('teacher_id', $teacherId)->whereNull('finalized_at')
            ->whereNull('transferred_at')->where('currency', $teacher->currency)->get();
        foreach ($open as $payout) {
            if ($this->paidOutMinor((string) $payout->id) > 0) {
                continue;
            }

            $zero = DB::table('payout_line_items as li')
                ->join('sessions as se', 'se.id', '=', 'li.session_id')
                ->where('li.payout_id', $payout->id)
                ->where('li.amount_minor', 0)
                ->whereNotIn('se.student_id', $zeroOnPurpose)
                ->pluck('li.id')->map(static fn ($id): string => (string) $id)->all();
            $lines = array_values(array_filter(
                $this->repricedLines((string) $payout->id, $teacher),
                static fn (array $line): bool => $line['fresh'] > 0 && in_array($line['id'], $zero, true),
            ));
            if ($lines === []) {
                continue;
            }

            $delta = array_sum(array_column($lines, 'fresh'));
            DB::transaction(function () use ($lines, $delta, $payout, $teacher, $actorUserId, $actorRole): void {
                foreach ($lines as $line) {
                    DB::table('payout_line_items')->where('id', $line['id'])->update(['amount_minor' => $line['fresh']]);
                }
                DB::table('payouts')->where('id', $payout->id)->update([
                    'total_minor' => DB::raw('total_minor + '.$delta),
                    'updated_at' => now(),
                ]);
                Audit::log('payout.repriced', 'payout', (string) $payout->id, (string) $payout->academy_id, $actorUserId, $actorRole,
                    after: [
                        'pay_type' => $teacher->pay_type,
                        'first_price' => true,
                        'lines_changed' => count($lines),
                        'lines_delta_minor' => $delta,
                        'total_minor' => (int) $payout->total_minor + $delta,
                    ],
                    before: ['total_minor' => (int) $payout->total_minor],
                );
                $this->quality()->syncPayout((string) $payout->id);
            });
            $gained += $delta;
        }

        return $gained;
    }

    /**
     * What re-pricing this statement would change, without changing it. On a finalized statement
     * the difference already carried forward is taken off, so a second run owes only what moved since.
     *
     * @return array{lines_changed: int, delta_minor: int, carried_minor: int}
     */
    public function repriceQuote(object $payout, object $teacher): array
    {
        $lines = $this->repricedLines((string) $payout->id, $teacher);
        $gross = array_sum(array_column($lines, 'delta'))
            + self::baseSalaryMinor($teacher) - (int) $payout->base_minor;

        $carried = (int) DB::table('payout_adjustments')
            ->where('repriced_payout_id', $payout->id)
            ->selectRaw("coalesce(sum(case when type = 'REWARD' then amount_minor else -amount_minor end), 0) as net")
            ->value('net');

        return ['lines_changed' => count($lines), 'delta_minor' => $gross - $carried, 'carried_minor' => $carried];
    }

    /**
     * Re-price a FINALIZED statement: it stays exactly as it was paid, and the difference lands on
     * the teacher's first open statement as a reward (underpaid) or a deduction (overpaid). Without
     * this "recalculate last month" would stop working on the 3rd, when the month is sealed.
     *
     * @return int the difference carried (may be negative or zero)
     *
     * @throws ValidationException missing statement, one still open, or a currency that no longer matches
     */
    public function carryReprice(string $payoutId, string $academyId, string $actorUserId, string $actorRole): int
    {
        $payout = DB::table('payouts')->where('id', $payoutId)->where('academy_id', $academyId)->first();

        if ($payout === null) {
            throw ValidationException::withMessages(['payout' => ['Payout not found.']]);
        }
        if ($payout->finalized_at === null) {
            throw ValidationException::withMessages([
                'payout' => ['This statement is still open: recalculate it directly. / هذا الكشف ما زال مفتوحًا: أعد حسابه مباشرة.'],
            ]);
        }

        $delta = $this->repriceQuote($payout, $this->teacherForReprice($payout))['delta_minor'];
        $period = sprintf('%02d/%d', $payout->period_month, $payout->period_year);

        $this->carryLessonDifference(
            $payoutId,
            $delta,
            "Salary recalculated for {$period} / فرق إعادة حساب راتب {$period}",
            $actorUserId,
            $actorRole,
        );

        return $delta;
    }

    /**
     * Put a difference owed on a FINALIZED statement onto the teacher's first open one, as a reward
     * (underpaid) or a deduction (overpaid). `repriced_payout_id` ties it to the sealed statement, so
     * {@see repriceQuote()} nets it off and a later recalculation does not owe it a second time.
     *
     * @throws ValidationException the teacher is gone, or now paid in another currency
     */
    public function carryLessonDifference(string $sealedPayoutId, int $deltaMinor, string $reason, string $actorUserId, string $actorRole): void
    {
        if ($deltaMinor === 0) {
            return;
        }

        $payout = DB::table('payouts')->where('id', $sealedPayoutId)->first();
        $teacher = $this->teacherForReprice($payout);
        $academy = DB::table('academies')->where('id', $payout->academy_id)->first();
        [$year, $month] = $this->currentPeriod($academy);

        // One unit: a statement opened here must not outlive a refused adjustment.
        DB::transaction(fn () => $this->addAdjustment(
            $this->openPayoutForLesson($academy, $teacher, $year, $month),
            (string) $payout->academy_id,
            $deltaMinor > 0 ? 'REWARD' : 'DEDUCTION',
            abs($deltaMinor),
            $reason,
            null,
            $actorUserId,
            $actorRole,
            $sealedPayoutId,
        ));
    }

    /**
     * The teacher to re-price a statement against; refused when their pay moved to another currency.
     *
     * @throws ValidationException
     */
    private function teacherForReprice(object $payout): object
    {
        $teacher = DB::table('teachers')->where('id', $payout->teacher_id)->first();
        if ($teacher === null) {
            throw ValidationException::withMessages(['payout' => ['The teacher on this statement no longer exists.']]);
        }
        if ($teacher->currency !== $payout->currency) {
            throw ValidationException::withMessages([
                'payout' => [
                    "This statement is in {$payout->currency} but the teacher is now paid in {$teacher->currency}; it cannot be recalculated. / "
                    ."هذا الكشف بعملة {$payout->currency} بينما أجر المعلم الآن بعملة {$teacher->currency}؛ لا يمكن إعادة حسابه.",
                ],
            ]);
        }

        return $teacher;
    }

    /**
     * The statement's lesson lines whose price differs from what the teacher's pay says today.
     *
     * @return list<array{id: string, fresh: int, delta: int}>
     */
    private function repricedLines(string $payoutId, object $teacher): array
    {
        $lines = DB::table('payout_line_items as li')
            ->join('sessions as se', 'se.id', '=', 'li.session_id')
            ->where('li.payout_id', $payoutId)
            ->get(['li.id', 'li.amount_minor', 'se.id as session_id', 'se.student_id', 'se.duration_minutes', 'se.status', 'se.bill_override', 'se.teacher_override', 'se.teacher_pay_share_bp', 'se.substitute_kind',
                // Undone on a sealed statement and marked again: its pay now lives on the later line.
                DB::raw('exists (select 1 from payout_line_items later where later.session_id = li.session_id and later.created_at > li.created_at) as paid_later')]);

        $changed = [];
        foreach ($lines as $line) {
            // A lesson removed from a sealed statement keeps its line there but no longer earns it;
            // the deduction already carried for it is netted off by repriceQuote().
            $fresh = PayrollLessonCorrection::paysTeacher($line) && ! $line->paid_later
                ? $this->linePayMinor($teacher, (object) [
                    'id' => $line->session_id,
                    'student_id' => $line->student_id,
                    'duration_minutes' => $line->duration_minutes,
                    'teacher_pay_share_bp' => $line->teacher_pay_share_bp,
                    'substitute_kind' => $line->substitute_kind,
                ])
                : 0;
            $delta = $fresh - (int) $line->amount_minor;
            if ($delta !== 0) {
                $changed[] = ['id' => (string) $line->id, 'fresh' => $fresh, 'delta' => $delta];
            }
        }

        return [...$changed, ...$this->repricedLesson40GroupLines($payoutId, $teacher)];
    }

    /**
     * A group's 40-minute lessons on this statement, priced again — where the academy has the
     * 40-minute price (`lesson40_price`), so setting or clearing a teacher's price reaches the group
     * lessons of the month like the private ones. Only groups paid by the hour or on the teacher's
     * own terms: the others never price by length. Every other academy's re-pricing is unchanged.
     *
     * @return list<array{id: string, fresh: int, delta: int}>
     */
    private function repricedLesson40GroupLines(string $payoutId, object $teacher): array
    {
        if (! Entitlement::hasCapability((string) $teacher->academy_id, self::LESSON40_CAPABILITY)) {
            return [];
        }

        $lines = DB::table('payout_line_items as li')
            ->join('class_group_lessons as l', 'l.id', '=', 'li.class_group_lesson_id')
            ->join('class_groups as g', 'g.id', '=', 'l.group_id')
            ->where('li.payout_id', $payoutId)
            ->where('l.status', 'HELD')
            ->where('l.duration_minutes', 40)
            ->where(fn ($q) => $q->whereNull('g.teacher_pay_mode')->orWhere('g.teacher_pay_mode', 'PER_HOUR'))
            ->get(['li.id', 'li.amount_minor', 'l.id as lesson_id', 'g.id as group_id']);

        $groupPayroll = app(GroupPayroll::class);
        $changed = [];
        foreach ($lines as $line) {
            $group = DB::table('class_groups')->where('id', $line->group_id)->first();
            $came = DB::table('class_group_attendance')->where('lesson_id', $line->lesson_id)
                ->whereIn('status', ClassGroups::ATTENDED_STATUSES)->count();
            $fresh = $groupPayroll->lessonAmount($group, $teacher, 40, $came);
            $delta = $fresh - (int) $line->amount_minor;
            if ($delta !== 0) {
                $changed[] = ['id' => (string) $line->id, 'fresh' => $fresh, 'delta' => $delta];
            }
        }

        return $changed;
    }

    // -------------------------------------------------------------------------
    // Derived-adjustment support (teacher quality + the auto-deduction sweep)
    // -------------------------------------------------------------------------

    /**
     * Find or open the OPEN monthly payout for a teacher/period, resolving the academy and the
     * teacher's currency itself.
     *
     * Attendance is normally what brings a statement into being ({@see onSessionAttended}), but the
     * two automatic writers need one BEFORE any pay has accrued — and the sharpest case is exactly
     * that: the auto-deduction sweep fires because a teacher never marked a session, so that
     * teacher may have no line items and therefore no statement at all to hang the deduction on.
     * Returns null when the academy or teacher can't be resolved.
     */
    public function ensureOpenPayoutFor(string $academyId, string $teacherId, int $year, int $month): ?string
    {
        $academy = DB::table('academies')->where('id', $academyId)->first();
        $teacher = DB::table('teachers')->where('id', $teacherId)->first();

        if ($academy === null || $teacher === null) {
            return null;
        }

        return $this->ensureOpenPayout($academy, $teacher, $year, $month);
    }

    /**
     * What one session pays the teacher on this statement — the snapshotted line, or 0 when no line
     * exists (the session isn't ATTENDED, so it earned nothing). A SESSION-scoped quality report
     * bites into exactly this: dock a % of what the lesson paid, and a lesson that paid nothing
     * costs nothing. If it is marked ATTENDED later the line appears and the refresh picks it up.
     */
    public function sessionLineAmountMinor(string $payoutId, string $sessionId): int
    {
        return (int) DB::table('payout_line_items')
            ->where('payout_id', $payoutId)
            ->where('session_id', $sessionId)
            ->value('amount_minor');
    }

    /**
     * The period's GROSS pay, before rewards/deductions: the fixed salary (0 unless the teacher is
     * on one) plus Σ of the per-session lines. This is the base a MONTHLY quality report docks its
     * percent from ("% of the total salary at the end of the month") — for a fixed-salary teacher
     * that IS the salary, since their lessons each pay 0 — and it moves until the statement is
     * finalized.
     */
    public function grossMinor(string $payoutId): int
    {
        $base = (int) DB::table('payouts')->where('id', $payoutId)->value('base_minor');

        return $base + (int) DB::table('payout_line_items')
            ->where('payout_id', $payoutId)
            ->sum('amount_minor');
    }

    /** Resolved lazily: TeacherQuality depends on Payroll, so a constructor edge would cycle. */
    private function quality(): TeacherQuality
    {
        return app(TeacherQuality::class);
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /**
     * Re-derive a session's payout line from current truth — used when the free-trial flag is
     * toggled AFTER attendance was already recorded (the UI records attendance first, then saves
     * the report carrying `is_free_trial`). Remove + re-add reuses the normal rate snapshot logic
     * and picks up the now-current trial flag via {@see onSessionAttended}. No-op if the session
     * has no payout line yet, or if its payout is already finalized — money already paid out
     * cannot be retroactively unpaid by a later report edit.
     */
    public function repriceFreeTrial(object $session): void
    {
        $line = DB::table('payout_line_items')->where('session_id', $session->id)->first();
        if ($line === null) {
            return;
        }

        $payout = DB::table('payouts')->where('id', $line->payout_id)->first();
        if ($payout !== null && $payout->finalized_at !== null) {
            return;
        }

        $this->onSessionUnattended($session);
        $this->onSessionAttended($session);
    }

    /**
     * What an ATTENDED session's payout line is worth: the lesson's price under the teacher's pay
     * type, or 0 for a free trial — a trial is unpaid demo time for the academy AND the teacher
     * (decision). The line is still recorded at zero so the delivered session shows on the
     * statement; the same goes for every lesson of a fixed-salary teacher.
     */
    private function linePayMinor(object $teacher, object $session): int
    {
        if ($this->isFreeTrial((string) $session->id)) {
            return 0;
        }

        $durationMinutes = $session->duration_minutes ?? null;
        $studentId = $session->student_id ?? null;
        if ($durationMinutes === null || $studentId === null) {
            $row = DB::table('sessions')->where('id', $session->id)->first(['duration_minutes', 'student_id']);
            $durationMinutes ??= $row?->duration_minutes;
            $studentId ??= $row?->student_id;
        }

        // A substitute's lesson pays the price the office typed for that one lesson, when it did;
        // else by why they covered it, when the academy set that kind's rate ({@see Substitutes});
        // otherwise their own rate, like any lesson of theirs. Read whole from the row when the
        // caller's object does not carry them.
        if (property_exists($session, 'substitute_kind') && property_exists($session, 'substitute_rate_minor')) {
            $kind = $session->substitute_kind;
            $ownRate = $session->substitute_rate_minor;
        } else {
            $row = DB::table('sessions')->where('id', $session->id)->first();
            $kind = $row?->substitute_kind ?? null;
            $ownRate = $row?->substitute_rate_minor ?? null;
        }
        $substitute = $kind !== null && $ownRate !== null
            ? (int) round((int) $ownRate * (int) ($durationMinutes ?? 0) / 60)
            : Substitutes::lessonPayMinor((string) $teacher->academy_id, $kind !== null ? (string) $kind : null, (int) ($durationMinutes ?? 0), (string) ($teacher->currency ?? ''));

        $full = $substitute ?? $this->lessonPayMinor(
            $teacher,
            $studentId !== null ? (string) $studentId : null,
            (int) ($durationMinutes ?? 0),
        );

        // A cancelled lesson paid at a quarter or a half (sessions.teacher_pay_share_bp); NULL is
        // the whole lesson. Read from the row when the caller's object does not carry it.
        $shareBp = property_exists($session, 'teacher_pay_share_bp')
            ? $session->teacher_pay_share_bp
            : DB::table('sessions')->where('id', $session->id)->value('teacher_pay_share_bp');

        return $shareBp === null ? $full : (int) round($full * (int) $shareBp / 10000);
    }

    /** Set an open statement's fixed salary to `$base`, moving the net by the difference. */
    private function moveBase(object $payout, int $base, ?string $actorUserId, string $actorRole): void
    {
        $delta = $base - (int) $payout->base_minor;
        if ($delta === 0) {
            return;
        }

        DB::table('payouts')
            ->where('id', $payout->id)
            ->update([
                'base_minor' => DB::raw("base_minor + {$delta}"),
                'total_minor' => DB::raw("total_minor + {$delta}"),
                'updated_at' => now(),
            ]);

        Audit::log(
            'payout.base_synced',
            'payout',
            (string) $payout->id,
            (string) $payout->academy_id,
            $actorUserId,
            $actorRole,
            after: ['base_minor' => $base],
            before: ['base_minor' => (int) $payout->base_minor],
        );

        // A MONTHLY quality report docks a % of the gross, and the salary is part of it.
        $this->quality()->syncPayout((string) $payout->id);
    }

    /**
     * The academy-local month it is right now — the period a fixed salary is being earned in.
     *
     * @return array{0: int, 1: int} [year, month]
     */
    private function currentPeriod(object $academy): array
    {
        $local = now()->setTimezone($academy->timezone ?: 'UTC');

        return [(int) $local->year, (int) $local->month];
    }

    /**
     * Whether the session's report flags it as a free trial (reserved JSONB key written by the
     * report endpoint). A trial pays the teacher nothing — it mirrors the same zeroing the
     * student invoice applies, so the lesson is free for the teacher and the academy alike.
     */
    private function isFreeTrial(string $sessionId): bool
    {
        $values = DB::table('session_reports')->where('session_id', $sessionId)->value('values');
        if ($values === null) {
            return false;
        }

        $decoded = is_string($values) ? json_decode($values, true) : (array) $values;

        return (bool) ($decoded['is_free_trial'] ?? false);
    }

    /**
     * Find or open the OPEN monthly payout for the given teacher/period (one per teacher per
     * period — unique(academy_id, teacher_id, period_year, period_month), Sprint 1).
     *
     * A new statement is born carrying the teacher's fixed salary (0 for anyone paid by the
     * lesson), so the net already includes it and finalize's integrity sum holds from row one.
     *
     * @return string the payout UUID
     */
    /**
     * The statement a lesson's pay goes on: its own month's — unless that one is already finalized,
     * i.e. paid in the real world. A finalized statement is never reopened (the DB refuses the line
     * outright, which used to surface as a 500 on every lesson marked after its month closed), and
     * the lesson is still owed, so it goes on the teacher's first statement that is still open, from
     * the current month on. The line keeps the lesson's own date, so it reads as a late lesson.
     */
    private function openPayoutForLesson(object $academy, object $teacher, int $year, int $month): string
    {
        $payoutId = $this->ensureOpenPayout($academy, $teacher, $year, $month);
        if (DB::table('payouts')->where('id', $payoutId)->value('finalized_at') === null) {
            return $payoutId;
        }

        // From the current month — or the lesson's own, for a future lesson in a month finalized early.
        $cursor = Carbon::now($academy->timezone ?: 'UTC')->startOfMonth()
            ->max(Carbon::create($year, $month, 1, 0, 0, 0, $academy->timezone ?: 'UTC'));

        for ($i = 0; $i < 24; $i++, $cursor->addMonthNoOverflow()) {
            $payoutId = $this->ensureOpenPayout($academy, $teacher, (int) $cursor->year, (int) $cursor->month);
            if (DB::table('payouts')->where('id', $payoutId)->value('finalized_at') === null) {
                return $payoutId;
            }
        }

        throw ValidationException::withMessages([
            'payout' => ['This teacher has no open salary statement to pay this lesson on. / لا يوجد كشف راتب مفتوح للمدرس لاحتساب هذه الحصة.'],
        ]);
    }

    private function ensureOpenPayout(object $academy, object $teacher, int $year, int $month): string
    {
        $existing = DB::table('payouts')
            ->where('academy_id', $academy->id)
            ->where('teacher_id', $teacher->id)
            ->where('period_year', $year)
            ->where('period_month', $month)
            ->first();

        if ($existing !== null) {
            return (string) $existing->id;
        }

        $id = (string) Str::uuid();
        $base = self::baseSalaryMinor($teacher);

        DB::table('payouts')->insert([
            'id' => $id,
            'academy_id' => $academy->id,
            'teacher_id' => $teacher->id,
            'period_year' => $year,
            'period_month' => $month,
            'base_minor' => $base,
            'total_minor' => $base,
            'currency' => (string) $teacher->currency,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }
}
