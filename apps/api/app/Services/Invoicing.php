<?php

declare(strict_types=1);

namespace App\Services;

use App\Billing\BillingHook;
use App\Support\Audit;
use App\Support\CentreBooks;
use App\Support\MoneyPolicy;
use App\Support\PublicInvoiceToken;
use App\Support\StudentStatus;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Sprint 7 real billing implementation (replaces the MVP InvoiceBillingHook zero-amount
 * placeholder). Snapshots the subscription price at billing time (R-INV-3), handles
 * PER_SESSION and PER_MONTH price bases with remainder absorption on the last session of
 * the month, multi-currency safety (§3.6), and maintains invoice subtotal/total correctly.
 *
 * Idempotency contract: the caller (AttendanceService) guards via `sessions.billed`; this
 * service also uses `insertOrIgnore` on the unique `(invoice_id, session_id)` constraint as
 * a concurrency backstop so a duplicate line can never be created (R-BIL-1).
 *
 * All writes run inside the caller's tenant transaction (GUCs already set), so every DB
 * write is RLS-scoped to the session's academy automatically.
 */
final class Invoicing implements BillingHook
{
    /** subscriptions.price_basis of a student taught for nothing — never billed. */
    public const FREE = 'FREE';

    public function __construct(private readonly LessonPackages $packages) {}

    // -------------------------------------------------------------------------
    // BillingHook
    // -------------------------------------------------------------------------

    /**
     * A session became billable → snapshot the price and ensure exactly one line item exists.
     *
     * `$allowPackage` is FALSE only when the caller has just deliberately taken this lesson OFF a
     * package ({@see LessonPackages::detachCredit()}) and wants it billed the ordinary way. Left
     * TRUE — every automatic caller — the package clock still gets first refusal, which is what
     * keeps the two billing modes mutually exclusive.
     */
    public function onSessionBillable(object $session, bool $allowPackage = true): void
    {
        $academy = DB::table('academies')->where('id', $session->academy_id)->first();
        if ($academy === null) {
            return;
        }

        // A trial is a free taster — never billed. Skipping here, BEFORE any invoice is opened,
        // is what stops a TRIAL/TRIAL_BOOKED learner's attended session from spinning up a
        // spurious, subscription-less invoice in the academy's default currency. Once the student
        // converts to REGULAR their real sessions bill under the subscription currency into a
        // single invoice, so the parent never sees the trial split off as a second row (R-BIL-1).
        $studentStatus = DB::table('students')->where('id', $session->student_id)->value('status');
        if (in_array($studentStatus, [StudentStatus::TRIAL, StudentStatus::TRIAL_BOOKED], true)) {
            return;
        }

        // The OTHER billing clock. A student who bought a block of hours burns this lesson's
        // minutes out of that block instead of collecting a monthly invoice line. Delegating here
        // — BEFORE any invoice is opened — is what keeps the two modes mutually exclusive, so a
        // package student can never be billed twice for one lesson (the whole reason packages are
        // a mode and not an addition). A free trial is skipped: it is on the house, so it must not
        // eat paid-for minutes either. consume() returns false when it declines the lesson (the
        // student is on package billing but has no open package) and the monthly path below takes
        // over, because a delivered lesson still has to be billed to somebody.
        //
        // Which clock that is — the hour block, or a centre's subscription counted in lessons — is
        // the academy's policy ({@see MoneyPolicy}), resolved from its switches and never asked here.
        if ($allowPackage && ! $this->isFreeTrial((string) $session->id) && MoneyPolicy::for((string) $session->academy_id)->onBillable($session)) {
            return;
        }

        // A free student is taught, marked and paid for to the teacher like anyone else, but never
        // billed. Returning BEFORE an invoice is opened is the point: a 0.00 line would still open
        // a 0.00 bill every month, and that bill would be sent to the family and listed as unpaid.
        $subscription = $this->getActiveSubscription((string) $session->student_id);
        if ($subscription !== null && $subscription->price_basis === self::FREE) {
            return;
        }

        // An academy that bills by the month IN ADVANCE ({@see PrepaidMonthly}, its own choice in
        // Settings): this lesson's month is already on the student's monthly bill, so attendance adds
        // nothing. A lesson that ends not charged comes off next month's bill instead. Every academy
        // billing "after the lessons" — the default — never gets past the first, cheap check inside.
        if (app(PrepaidMonthly::class)->coversLesson($session)) {
            return;
        }

        $tz = $academy->timezone ?: 'UTC';
        $local = Carbon::parse($session->scheduled_at_utc)->setTimezone($tz);
        $year = (int) $local->year;
        $month = (int) $local->month;

        [$guardianId, $studentId, $currency] = $this->resolvePayerAndCurrency($academy, $session);
        $invoiceId = $this->openInvoiceForLesson($academy, $guardianId, $studentId, $year, $month, $currency);

        // Idempotency: if a line already exists for this session, do nothing.
        $exists = DB::table('invoice_line_items')
            ->where('invoice_id', $invoiceId)
            ->where('session_id', $session->id)
            ->exists();

        if ($exists) {
            return;
        }

        // A free-trial lesson is on the house: the student is never charged for it (the academy
        // absorbs it as customer acquisition). The line is still recorded — at zero — so the
        // trial appears on the invoice as "Free trial" rather than vanishing silently.
        $isFreeTrial = $this->isFreeTrial((string) $session->id);
        $amountMinor = $isFreeTrial
            ? 0
            : ($subscription !== null
                ? $this->resolvePerSessionAmount($subscription, $year, $month, (string) $session->student_id, (int) $session->duration_minutes)
                : 0);
        $description = $isFreeTrial
            ? 'Free trial — '.$local->format('Y-m-d')
            : $this->buildDescription($session, $academy);
        $sessionDate = $local->format('Y-m-d');
        // A family's standing discount comes off here; the net is what the line has always carried.
        $priced = app(PayerDiscounts::class)->apply((string) $session->academy_id, (string) $session->student_id, PayerDiscounts::SCOPE_PRIVATE, null, $amountMinor, $sessionDate, fn () => $this->packages->lessonTeacher($session));
        $amountMinor = $priced['amount_minor'];

        // insertOrIgnore is the concurrency backstop for the unique (invoice_id, session_id)
        // constraint — even in a race condition a duplicate line cannot be created (R-BIL-1).
        $inserted = DB::table('invoice_line_items')->insertOrIgnore([
            'id' => (string) Str::uuid(),
            'academy_id' => $session->academy_id,
            'invoice_id' => $invoiceId,
            'session_id' => $session->id,
            'student_id' => $session->student_id,
            'description' => $description,
            'amount_minor' => $amountMinor,
            'list_amount_minor' => $priced['list_amount_minor'],
            'discount_minor' => $priced['discount_minor'],
            'discount_label' => $priced['discount_label'],
            'currency' => $currency,
            'session_date' => $sessionDate,
            'created_at' => now(),
        ]);

        if ($inserted) {
            DB::table('invoices')
                ->where('id', $invoiceId)
                ->update([
                    'subtotal_minor' => DB::raw("subtotal_minor + {$amountMinor}"),
                    'total_minor' => DB::raw("subtotal_minor + {$amountMinor}"),
                    'updated_at' => now(),
                ]);

            Audit::log(
                'invoice.line_added',
                'invoice',
                $invoiceId,
                (string) $session->academy_id,
                null,
                'SUPER_ADMIN',
                after: [
                    'session_id' => $session->id,
                    'amount_minor' => $amountMinor,
                    'currency' => $currency,
                ],
            );

            // Receipt-kept academies (Ledger): money the payer already holds covers the new line.
            app(Ledger::class)->afterLinesChanged($invoiceId);
        }
    }

    /**
     * A session is no longer billable (corrected before the invoice closed) → remove its
     * pending line item and reverse the invoice total.
     */
    public function onSessionUnbilled(object $session): void
    {
        // Mirror of the delegation in onSessionBillable: if this lesson ate package minutes, the
        // reversal is a package concern and there is no invoice line to undo. release() refuses
        // once the package is closed AND its bill has moved past OPEN, which is the package-side
        // equivalent of the closed-invoice immutability guard — the throw rolls the whole
        // attendance change back. The same policy that took the lesson's money gives it back.
        if (MoneyPolicy::for((string) $session->academy_id)->onUnbilled($session)) {
            return;
        }

        // Billed by the month in advance: there is no lesson line to take back — the monthly bill
        // reconciles the lesson next month ({@see PrepaidMonthly}).
        if (app(PrepaidMonthly::class)->coversLesson($session)) {
            return;
        }

        $line = DB::table('invoice_line_items')
            ->where('session_id', $session->id)
            ->first();

        if ($line === null) {
            return; // Already gone — idempotent.
        }

        $invoiceId = (string) $line->invoice_id;
        $amountMinor = (int) $line->amount_minor;
        $academyId = (string) $line->academy_id;

        $invoice = DB::table('invoices')->where('id', $invoiceId)->first();

        if ($invoice !== null && $invoice->status !== 'OPEN') {
            throw ValidationException::withMessages([
                'invoice' => [
                    'Cannot un-bill: invoice is already closed. / لا يمكن إلغاء الفوترة: الفاتورة مُقفلة بالفعل.',
                ],
            ]);
        }

        DB::table('invoice_line_items')->where('id', $line->id)->delete();

        DB::table('invoices')
            ->where('id', $invoiceId)
            ->update([
                'subtotal_minor' => DB::raw("subtotal_minor - {$amountMinor}"),
                'total_minor' => DB::raw("subtotal_minor - {$amountMinor}"),
                'updated_at' => now(),
            ]);

        Audit::log(
            'invoice.line_removed',
            'invoice',
            $invoiceId,
            $academyId,
            null,
            'SUPER_ADMIN',
            before: [
                'session_id' => $session->id,
                'amount_minor' => $amountMinor,
            ],
        );

        // Whatever a receipt had paid on the removed line is the payer's credit again.
        app(Ledger::class)->afterLinesChanged($invoiceId);
    }

    // -------------------------------------------------------------------------
    // Group classes (docs/groups) — session-less lines on the same AUTO invoices
    // -------------------------------------------------------------------------

    /**
     * Put one group-class charge on the student's payer's AUTO invoice for `$year-$month`, in the
     * group's currency — the same monthly bill their private lessons land on, so a parent gets ONE
     * invoice. `$fields` carries the line's group links (class_group_id, group_charge, group_period
     * and, for a lesson charge, class_group_lesson_id; for an hour-month, group_cycle + group_minutes)
     * plus description / amount / session_date.
     *
     * Idempotent by the partial unique indexes on those links (insertOrIgnore): a second call for the
     * same member + month / lesson / enrolment adds nothing and returns null. When that month's
     * invoice is no longer OPEN (closed on the 2nd, or paid) the charge goes on the CURRENT month's
     * invoice instead — a closed bill is never reopened, and a late charge is still collected.
     *
     * @param  array{class_group_id: string, group_charge: string, group_period: string, class_group_lesson_id?: ?string, group_cycle?: ?int, group_minutes?: ?int, description: string, amount_minor: int, session_date: string}  $fields
     * @return ?string the new line's id, or null when nothing was added
     */
    public function addGroupLine(string $academyId, string $studentId, string $currency, int $year, int $month, array $fields): ?string
    {
        $academy = DB::table('academies')->where('id', $academyId)->first();
        if ($academy === null) {
            return null;
        }

        [$guardianId, $payerStudentId] = $this->payerOf($academy, $studentId);

        $invoiceId = $this->ensureOpenInvoice($academy, $guardianId, $payerStudentId, $year, $month, $currency);
        if (DB::table('invoices')->where('id', $invoiceId)->value('status') !== 'OPEN') {
            $now = now()->setTimezone($academy->timezone ?: 'UTC');
            $invoiceId = $this->ensureOpenInvoice($academy, $guardianId, $payerStudentId, (int) $now->year, (int) $now->month, $currency);
            if (DB::table('invoices')->where('id', $invoiceId)->value('status') !== 'OPEN') {
                return null; // nowhere open to put it — the caller reports it, nothing is lost silently
            }
        }

        $lineId = (string) Str::uuid();
        $priced = app(PayerDiscounts::class)->apply($academyId, $studentId, PayerDiscounts::SCOPE_GROUP, (string) $fields['class_group_id'], (int) $fields['amount_minor'], (string) $fields['session_date']);
        $amountMinor = $priced['amount_minor'];
        $inserted = DB::table('invoice_line_items')->insertOrIgnore([
            'id' => $lineId,
            'academy_id' => $academyId,
            'invoice_id' => $invoiceId,
            'session_id' => null,
            'student_id' => $studentId,
            'description' => $fields['description'],
            'amount_minor' => $amountMinor,
            'list_amount_minor' => $priced['list_amount_minor'],
            'discount_minor' => $priced['discount_minor'],
            'discount_label' => $priced['discount_label'],
            'currency' => $currency,
            'session_date' => $fields['session_date'],
            'class_group_id' => $fields['class_group_id'],
            'class_group_lesson_id' => $fields['class_group_lesson_id'] ?? null,
            'group_charge' => $fields['group_charge'],
            'group_period' => $fields['group_period'],
            'group_cycle' => $fields['group_cycle'] ?? null,
            'group_minutes' => $fields['group_minutes'] ?? null,
            'group_months' => $fields['group_months'] ?? null,
            'created_at' => now(),
        ]);

        if (! $inserted) {
            return null;
        }

        DB::table('invoices')->where('id', $invoiceId)->update([
            'subtotal_minor' => DB::raw("subtotal_minor + {$amountMinor}"),
            'total_minor' => DB::raw("subtotal_minor + {$amountMinor}"),
            'updated_at' => now(),
        ]);

        Audit::log('invoice.line_added', 'invoice', $invoiceId, $academyId, null, 'SUPER_ADMIN', after: [
            'class_group_id' => $fields['class_group_id'],
            'class_group_lesson_id' => $fields['class_group_lesson_id'] ?? null,
            'group_charge' => $fields['group_charge'],
            'student_id' => $studentId,
            'amount_minor' => $amountMinor,
            'currency' => $currency,
        ]);

        app(Ledger::class)->afterLinesChanged($invoiceId);

        return $lineId;
    }

    /**
     * Take a group-class charge back off its invoice. Refused once that invoice has left OPEN — the
     * same immutability as un-billing a private lesson — and the throw rolls the caller back.
     */
    public function removeGroupLine(object $line): void
    {
        $status = DB::table('invoices')->where('id', $line->invoice_id)->value('status');
        if ($status !== null && $status !== 'OPEN') {
            throw ValidationException::withMessages([
                'invoice' => ['Cannot un-bill: invoice is already closed. / لا يمكن إلغاء الفوترة: الفاتورة مُقفلة بالفعل.'],
            ]);
        }

        $amountMinor = (int) $line->amount_minor;
        DB::table('invoice_line_items')->where('id', $line->id)->delete();
        DB::table('invoices')->where('id', $line->invoice_id)->update([
            'subtotal_minor' => DB::raw("subtotal_minor - {$amountMinor}"),
            'total_minor' => DB::raw("subtotal_minor - {$amountMinor}"),
            'updated_at' => now(),
        ]);

        Audit::log('invoice.line_removed', 'invoice', (string) $line->invoice_id, (string) $line->academy_id, null, 'SUPER_ADMIN', before: [
            'class_group_id' => $line->class_group_id,
            'class_group_lesson_id' => $line->class_group_lesson_id,
            'group_charge' => $line->group_charge,
            'student_id' => $line->student_id,
            'amount_minor' => $amountMinor,
        ]);

        app(Ledger::class)->afterLinesChanged((string) $line->invoice_id);
    }

    /**
     * Who pays for `$studentId` under the academy's invoice grouping: their guardian (PER_GUARDIAN),
     * else the student themselves. A group charge follows the academy's grouping even for a package
     * student — packages are a private-lesson clock and do not move group money.
     *
     * @return array{0: ?string, 1: ?string} [guardianId, studentId]
     */
    public function payerOf(object $academy, string $studentId): array
    {
        if (($academy->invoice_grouping ?? 'PER_GUARDIAN') === 'PER_STUDENT') {
            return [null, $studentId];
        }

        $guardianId = DB::table('students')->where('id', $studentId)->value('guardian_id');

        return $guardianId !== null ? [(string) $guardianId, null] : [null, $studentId];
    }

    // -------------------------------------------------------------------------
    // Public management operations
    // -------------------------------------------------------------------------

    /**
     * Close a single OPEN invoice, verifying its total integrity first.
     *
     * @throws \RuntimeException if total_minor ≠ sum of line items
     * @throws ModelNotFoundException (implicit) if not found
     */
    public function closeInvoice(
        string $invoiceId,
        string $academyId,
        string $actorUserId,
        string $actorRole,
    ): void {
        $invoice = DB::table('invoices')
            ->where('id', $invoiceId)
            ->where('academy_id', $academyId)
            ->first();

        if ($invoice === null) {
            return;
        }

        // Idempotent — only a running (OPEN) invoice closes. One already closed, paid or part-paid
        // is left exactly as it is (the trigger now lets payment states move, so this guard is what
        // keeps a part-paid invoice from being "closed" back to unpaid).
        if ($invoice->status !== 'OPEN') {
            return;
        }

        // Integrity check: total_minor must equal the sum of all line items.
        $lineSum = (int) DB::table('invoice_line_items')
            ->where('invoice_id', $invoiceId)
            ->sum('amount_minor');

        if ((int) $invoice->total_minor !== $lineSum) {
            throw new \RuntimeException(
                "Invoice {$invoiceId} integrity failure: "
                ."total_minor={$invoice->total_minor} but line items sum to {$lineSum}."
            );
        }

        $closedAt = now();

        DB::table('invoices')
            ->where('id', $invoiceId)
            ->update([
                'status' => 'CLOSED',
                'closed_at' => $closedAt,
                'updated_at' => $closedAt,
            ]);

        // A receipt-kept invoice closes onto what its receipts already cover — PAID or
        // PARTIALLY_PAID straight away. A no-op for every other academy.
        DB::select('select app.ledger_refresh_invoice(?)', [$invoiceId]);

        Audit::log(
            'invoice.closed',
            'invoice',
            $invoiceId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: [
                'status' => 'CLOSED',
                'closed_at' => $closedAt->toIso8601String(),
                'total_minor' => (int) $invoice->total_minor,
            ],
        );
    }

    /**
     * Close all OPEN invoices for an academy in the given period.
     *
     * A curriculum centre on receipts never closes (lingo, 2026-11-02): its charges run by the group's
     * month and the prepaid block, not the calendar, and its money is on the receipts. Closing on the
     * 2nd froze a group month nine days old, so no discount, correction or cancelled charge could reach
     * it any more.
     *
     * @return int number of invoices actually closed
     */
    public function closePeriodInvoices(
        string $academyId,
        int $year,
        int $month,
        string $actorUserId,
        string $actorRole,
    ): int {
        if (CentreBooks::enabledFor($academyId)) {
            return 0;
        }

        $invoices = DB::table('invoices')
            ->where('academy_id', $academyId)
            ->where('period_year', $year)
            ->where('period_month', $month)
            ->where('status', 'OPEN')
            ->get(['id']);

        $closed = 0;
        foreach ($invoices as $invoice) {
            $this->closeInvoice((string) $invoice->id, $academyId, $actorUserId, $actorRole);
            $closed++;
        }

        return $closed;
    }

    // -------------------------------------------------------------------------
    // Manual invoices (operator-created)
    // -------------------------------------------------------------------------

    /**
     * Create a MANUAL itemized invoice as an OPEN draft (Sprint 9). Unlike AUTO invoices the
     * payer/period are chosen by the operator and the lines are free-form (no session_id).
     * Subtotal/total are the sum of the supplied line amounts.
     *
     * @param  list<array{description: string, amount_minor: int, student_id?: ?string}>  $lines
     * @return string the new invoice UUID
     */
    public function createManualInvoice(
        string $academyId,
        ?string $guardianId,
        ?string $studentId,
        int $year,
        int $month,
        string $currency,
        array $lines,
        string $actorUserId,
        string $actorRole,
        ?string $payerName = null,
        /** The academy-local day the payer is asked to pay by (Y-m-d), if any. */
        ?string $dueOn = null,
    ): string {
        $total = 0;
        foreach ($lines as $line) {
            $total += (int) $line['amount_minor'];
        }

        $invoiceId = (string) Str::uuid();

        DB::table('invoices')->insert([
            'id' => $invoiceId,
            'academy_id' => $academyId,
            'kind' => 'MANUAL',
            // Typed at the desk: listed under Custom bills (a package's bill is MANUAL too, but not this).
            'hand_made' => true,
            'guardian_id' => $guardianId,
            'student_id' => $studentId,
            // A typed name for a payer who is not on the books — only when neither link is set.
            'payer_name' => $guardianId === null && $studentId === null ? $payerName : null,
            'due_on' => $dueOn,
            'period_year' => $year,
            'period_month' => $month,
            'status' => 'OPEN',
            'currency' => $currency,
            'subtotal_minor' => $total,
            'total_minor' => $total,
            'public_token' => PublicInvoiceToken::forAcademyId($academyId),
            // With its offset: a naive bind is read in the DB's own zone and lands hours early,
            // and this instant is shown as the bill's date and starts its follow-up clock.
            'created_at' => now()->toIso8601String(),
            'updated_at' => now()->toIso8601String(),
        ]);

        foreach ($lines as $line) {
            DB::table('invoice_line_items')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'invoice_id' => $invoiceId,
                'session_id' => null,
                'student_id' => $line['student_id'] ?? null,
                'description' => $line['description'],
                'amount_minor' => (int) $line['amount_minor'],
                'currency' => $currency,
                'session_date' => null,
                'created_at' => now(),
            ]);
        }

        Audit::log(
            'invoice.created',
            'invoice',
            $invoiceId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: [
                'kind' => 'MANUAL',
                'total_minor' => $total,
                'currency' => $currency,
                'lines' => count($lines),
            ],
        );

        app(Ledger::class)->afterLinesChanged($invoiceId);

        return $invoiceId;
    }

    /**
     * Quote an advance-payment invoice: the remaining still-billable sessions for a student
     * from the given start date through the end of that month, priced by the student's active
     * subscription. Read-only — used to preview the bill before it is created.
     *
     * @return array{
     *   currency: string,
     *   total_minor: int,
     *   count: int,
     *   price_basis: ?string,
     *   has_subscription: bool,
     *   lines: list<array{session_id: string, session_date: string, description: string, amount_minor: int}>
     * }
     */
    public function advanceQuote(string $studentId, string $startDate): array
    {
        $student = DB::table('students')->where('id', $studentId)->first();
        if ($student === null) {
            throw ValidationException::withMessages([
                'student_id' => ['Student not found. / الطالب غير موجود.'],
            ]);
        }

        // Advance invoicing is the MONTHLY engine's prepay: bill the rest of this calendar month
        // up front. A package student already prepays (or postpays) a block of hours, so running
        // both would bill the same lessons twice under two different clocks. Refuse loudly.
        if ($this->packages->isPackageStudent($studentId)) {
            throw ValidationException::withMessages([
                'student_id' => ['This student is billed by lesson package. Open a package instead of an advance invoice. / يتم احتساب هذا الطالب عن طريق باقة الحصص. افتح باقة بدلًا من فاتورة مقدمة.'],
            ]);
        }

        $academy = DB::table('academies')->where('id', $student->academy_id)->first();
        $tz = $academy->timezone ?: 'UTC';

        $subscription = $this->getActiveSubscription($studentId);
        $currency = $subscription?->currency ?? (string) $academy->default_currency;

        // A free student owes nothing, so there is nothing to bill ahead either.
        if ($subscription !== null && $subscription->price_basis === self::FREE) {
            return ['currency' => $currency, 'total_minor' => 0, 'count' => 0, 'price_basis' => self::FREE, 'has_subscription' => true, 'lines' => []];
        }

        // Window: [start-of-day(start_date) .. end-of-month] expressed in the academy timezone,
        // converted to UTC for the scheduled_at_utc comparison.
        $start = Carbon::parse($startDate, $tz)->startOfDay();
        $end = $start->copy()->endOfMonth()->endOfDay();

        $sessions = DB::table('sessions')
            ->where('student_id', $studentId)
            ->where('status', 'SCHEDULED')
            ->where('billed', false)
            ->whereBetween('scheduled_at_utc', [$start->utc(), $end->utc()])
            ->orderBy('scheduled_at_utc')
            ->get(['id', 'scheduled_at_utc', 'duration_minutes']);

        $lines = [];
        $total = 0;
        foreach ($sessions as $session) {
            $amount = $subscription !== null
                ? $this->advanceSessionAmount($subscription, (int) $session->duration_minutes)
                : 0;
            $localDate = Carbon::parse($session->scheduled_at_utc)->setTimezone($tz)->format('Y-m-d');
            $lines[] = [
                'session_id' => (string) $session->id,
                'session_date' => $localDate,
                'description' => "Advance — session {$localDate}",
                'amount_minor' => $amount,
            ];
            $total += $amount;
        }

        return [
            'currency' => $currency,
            'total_minor' => $total,
            'count' => count($lines),
            'price_basis' => $subscription?->price_basis,
            'has_subscription' => $subscription !== null,
            'lines' => $lines,
        ];
    }

    /**
     * Create an advance-payment invoice (MANUAL, OPEN) from the authoritative server-side
     * quote. The covered sessions are flagged billed=true so the automatic billing hook never
     * re-bills them when they are later attended (R-BIL-1 double-bill guard).
     *
     * @return array{invoice_id: ?string, count: int} invoice_id is null when nothing is billable.
     */
    public function createAdvanceInvoice(
        string $studentId,
        string $startDate,
        string $actorUserId,
        string $actorRole,
    ): array {
        $quote = $this->advanceQuote($studentId, $startDate);

        if ($quote['count'] === 0) {
            return ['invoice_id' => null, 'count' => 0];
        }

        $student = DB::table('students')->where('id', $studentId)->first();
        $academyId = (string) $student->academy_id;
        $period = Carbon::parse($startDate);
        $invoiceId = (string) Str::uuid();
        $total = (int) $quote['total_minor'];
        $currency = (string) $quote['currency'];

        DB::table('invoices')->insert([
            'id' => $invoiceId,
            'academy_id' => $academyId,
            'kind' => 'MANUAL',
            // An advance is raised at the desk too: it is one of the Custom bills.
            'hand_made' => true,
            'guardian_id' => null,
            'student_id' => $studentId,
            'period_year' => (int) $period->year,
            'period_month' => (int) $period->month,
            'status' => 'OPEN',
            'currency' => $currency,
            'subtotal_minor' => $total,
            'total_minor' => $total,
            'public_token' => PublicInvoiceToken::forAcademyId($academyId),
            'created_at' => now()->toIso8601String(),
            'updated_at' => now()->toIso8601String(),
        ]);

        $sessionIds = [];
        foreach ($quote['lines'] as $line) {
            DB::table('invoice_line_items')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'invoice_id' => $invoiceId,
                'session_id' => $line['session_id'],
                'student_id' => $studentId,
                'description' => $line['description'],
                'amount_minor' => (int) $line['amount_minor'],
                'currency' => $currency,
                'session_date' => $line['session_date'],
                'created_at' => now(),
            ]);
            $sessionIds[] = $line['session_id'];
        }

        // Pre-bill the covered sessions so the automatic hook skips them later.
        DB::table('sessions')
            ->whereIn('id', $sessionIds)
            ->update(['billed' => true, 'updated_at' => now()]);

        Audit::log(
            'invoice.created',
            'invoice',
            $invoiceId,
            $academyId,
            $actorUserId,
            $actorRole,
            after: [
                'kind' => 'MANUAL',
                'mode' => 'ADVANCE',
                'total_minor' => $total,
                'currency' => $currency,
                'sessions' => count($sessionIds),
            ],
        );

        app(Ledger::class)->afterLinesChanged($invoiceId);

        return ['invoice_id' => $invoiceId, 'count' => count($sessionIds)];
    }

    /**
     * Per-session amount for an advance quote. Mirrors resolvePerSessionAmount's PER_HOUR /
     * PER_SESSION rules; PER_MONTH is the even per-quota share (no last-session remainder
     * absorption, since an advance quote stands alone rather than completing a month).
     */
    private function advanceSessionAmount(object $subscription, int $durationMinutes): int
    {
        $priceMinor = (int) $subscription->price_minor;

        if ($subscription->price_basis === 'PER_HOUR') {
            return (int) round($priceMinor * $durationMinutes / 60);
        }

        if ($subscription->price_basis === 'PER_MONTH') {
            $perMonth = isset($subscription->sessions_per_month)
                ? (int) $subscription->sessions_per_month
                : 0;

            return $perMonth > 0 ? (int) round($priceMinor / $perMonth) : $priceMinor;
        }

        // PER_SESSION (and any unknown basis) → flat snapshot.
        return $priceMinor;
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /**
     * Resolve the invoice payer AND currency together for this session (§3.6 multi-currency
     * safety). Returns [guardianId|null, studentId|null, currency] — exactly one of the first
     * two is non-null.
     *
     * The invoice currency ALWAYS follows the student's active subscription, so the invoice
     * currency matches the line amounts (which are priced from that subscription). The
     * guardian's stored currency is never used as an override — that previously caused USD
     * lessons to be billed under an EGP invoice.
     *
     * PER_STUDENT: returns [null, studentId, subscriptionCurrency].
     *
     * PER_GUARDIAN: bills the student's parent — returns [guardianId, null, subscriptionCurrency].
     *   Invoices are keyed by (guardian, currency), so a parent whose children are billed in
     *   different currencies receives one invoice per currency — never a per-student invoice —
     *   which still avoids any cross-currency aggregation (R-INV-7, AC-7.12). Only a student
     *   with no parent falls back to a per-student invoice.
     *
     * @return array{0: ?string, 1: ?string, 2: string} [guardianId, studentId, currency]
     */
    private function resolvePayerAndCurrency(object $academy, object $session): array
    {
        $grouping = $academy->invoice_grouping ?? 'PER_GUARDIAN';
        $defaultCurrency = (string) $academy->default_currency;

        // Currency always follows the student's own subscription.
        $sub = $this->getActiveSubscription((string) $session->student_id);
        $currency = $sub?->currency !== null ? (string) $sub->currency : $defaultCurrency;

        // A package student's money is always per-student, like the package bills themselves: a
        // lesson taken after the block ran out folded into a shared guardian invoice left the
        // parent with a package bill on one page and stray hourly lines among a sibling's on another.
        if ($grouping === 'PER_STUDENT' || $sub?->price_basis === LessonPackages::BASIS) {
            return [null, (string) $session->student_id, $currency];
        }

        // PER_GUARDIAN — bill the student's parent.
        $guardianId = DB::table('students')
            ->where('id', $session->student_id)
            ->value('guardian_id');

        if ($guardianId === null) {
            // Defensive: student has no parent → fall back to a per-student invoice.
            return [null, (string) $session->student_id, $currency];
        }

        return [(string) $guardianId, null, $currency];
    }

    /** The payer's bill still open for this month, or their first open one after it ({@see openInvoiceForLesson()}). */
    public function openInvoiceFor(object $academy, ?string $guardianId, ?string $studentId, int $year, int $month, string $currency): string
    {
        return $this->openInvoiceForLesson($academy, $guardianId, $studentId, $year, $month, $currency);
    }

    /**
     * Find or open the OPEN monthly invoice for the given payer/period/currency (R-INV-1).
     *
     * @return string the invoice UUID
     */
    /**
     * The bill a lesson's charge goes on: its own month's — unless that one has left OPEN (closed on
     * the 2nd, or already paid). A closed bill is never reopened (the DB refuses the line, which used
     * to surface as a 500 on every lesson marked after its month closed), and the lesson is still
     * owed, so it goes on the payer's first bill that is still open, from the current month on —
     * the same rule {@see addGroupLine()} applies to a late group charge. The line keeps the lesson's
     * own date, and {@see resolvePerSessionAmount()} prices it against its own month.
     */
    private function openInvoiceForLesson(
        object $academy,
        ?string $guardianId,
        ?string $studentId,
        int $year,
        int $month,
        string $currency,
    ): string {
        $invoiceId = $this->ensureOpenInvoice($academy, $guardianId, $studentId, $year, $month, $currency);
        if (DB::table('invoices')->where('id', $invoiceId)->value('status') === 'OPEN') {
            return $invoiceId;
        }

        // From the current month — or the lesson's own, for a future lesson whose bill closed early.
        $cursor = Carbon::now($academy->timezone ?: 'UTC')->startOfMonth()
            ->max(Carbon::create($year, $month, 1, 0, 0, 0, $academy->timezone ?: 'UTC'));

        for ($i = 0; $i < 24; $i++, $cursor->addMonthNoOverflow()) {
            $invoiceId = $this->ensureOpenInvoice($academy, $guardianId, $studentId, (int) $cursor->year, (int) $cursor->month, $currency);
            if (DB::table('invoices')->where('id', $invoiceId)->value('status') === 'OPEN') {
                return $invoiceId;
            }
        }

        throw ValidationException::withMessages([
            'invoice' => ['There is no open bill to charge this lesson on. / لا توجد فاتورة مفتوحة لاحتساب هذه الحصة.'],
        ]);
    }

    private function ensureOpenInvoice(
        object $academy,
        ?string $guardianId,
        ?string $studentId,
        int $year,
        int $month,
        string $currency,
    ): string {
        // AUTO only, matching the unique index this lookup is the read side of. Without it a
        // student's MANUAL invoice for the same month (a package bill, a quick bill) was "found"
        // here and collected the month's lesson lines — even after it had been paid.
        $existing = DB::table('invoices')
            ->where('academy_id', $academy->id)
            ->where('kind', 'AUTO')
            ->where('period_year', $year)
            ->where('period_month', $month)
            ->where('currency', $currency)
            ->when($guardianId !== null, fn ($q) => $q->where('guardian_id', $guardianId))
            ->when($studentId !== null, fn ($q) => $q->where('student_id', $studentId))
            ->first();

        if ($existing !== null) {
            return (string) $existing->id;
        }

        $id = (string) Str::uuid();

        DB::table('invoices')->insert([
            'id' => $id,
            'academy_id' => $academy->id,
            'guardian_id' => $guardianId,
            'student_id' => $studentId,
            'period_year' => $year,
            'period_month' => $month,
            'status' => 'OPEN',
            'currency' => $currency,
            'subtotal_minor' => 0,
            'total_minor' => 0,
            'public_token' => PublicInvoiceToken::forName($academy->name ?? null),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    /**
     * Determine the amount_minor for this session given the subscription's price_basis.
     *
     * PER_SESSION → subscription.price_minor (straightforward snapshot).
     *
     * PER_HOUR    → subscription.price_minor is the hourly rate; the line bills the rate
     *               pro-rated to the session's actual duration:
     *
     *                 amount = round(price_minor × duration_minutes ÷ 60)
     *
     * PER_MONTH   → divide evenly across the month's quota; the LAST session of the month
     *               absorbs the integer-division remainder so that the sum of all per-session
     *               amounts always equals price_minor exactly:
     *
     *                 floor = price_minor ÷ sessions_per_month   (integer division)
     *                 last  = price_minor − (floor × (sessions_per_month − 1))
     *
     *               "Last" is detected by checking how many lines already exist for this
     *               student on this invoice — if count + 1 == sessions_per_month, this is
     *               the last slot.
     *
     *               A month may legitimately run OVER quota — a make-up class, or a one-off
     *               lesson added on the Attendance page. PER_MONTH is a flat fee, so those
     *               extra lessons are already paid for: they bill 0. The lines can therefore
     *               never sum past price_minor, and never below it once the quota is met.
     *
     *               If sessions_per_month is null or 0, treat as PER_SESSION.
     */
    private function resolvePerSessionAmount(
        object $subscription,
        int $year,
        int $month,
        string $studentId,
        int $durationMinutes = 0,
    ): int {
        $priceMinor = (int) $subscription->price_minor;

        // PER_PACKAGE only reaches here as a FALLBACK: the student is on package billing but has
        // no open package, so LessonPackages::consume() declined the lesson and it must still be
        // billed to somebody. It prices by the hour — a flat per-session fee would bill a 90-minute
        // lesson the same as a 30-minute one — at the rate of the student's LAST package, which is
        // the deal they are actually on. The subscription figure is only the stand-in for a
        // student who has never had a package in this currency.
        if ($subscription->price_basis === LessonPackages::BASIS) {
            $rate = $this->packages->lastPackageRate($studentId, (string) $subscription->currency) ?? $priceMinor;

            return (int) round($rate * $durationMinutes / 60);
        }

        if ($subscription->price_basis === 'PER_HOUR') {
            return (int) round($priceMinor * $durationMinutes / 60);
        }

        if ($subscription->price_basis !== 'PER_MONTH') {
            return $priceMinor;
        }

        $sessionsPerMonth = isset($subscription->sessions_per_month)
            ? (int) $subscription->sessions_per_month
            : 0;

        if ($sessionsPerMonth <= 0) {
            // Treat as PER_SESSION when quota is unset.
            return $priceMinor;
        }

        $perSessionFloor = intdiv($priceMinor, $sessionsPerMonth);

        // What this student's LESSONS of this month have already taken off the monthly fee. Both
        // the count and the sum are read: the count says which quota slot this lesson fills, the
        // sum says how much of the flat fee is left to charge. Manual (non-session) lines are
        // excluded — they are their own charge, not a lesson against the quota. Counted by lesson
        // date rather than by invoice: a lesson marked after its month's bill closed rides a later
        // bill ({@see openInvoiceForLesson()}) but still belongs to — and fills — its own month.
        // A voided bill's charges were taken back, so they fill nothing.
        $monthStart = Carbon::create($year, $month, 1);
        $billed = DB::table('invoice_line_items as li')
            ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->where('li.student_id', $studentId)
            ->whereNotNull('li.session_id')
            ->where('li.currency', (string) $subscription->currency)
            ->where('i.status', '<>', 'VOID')
            ->whereBetween('li.session_date', [$monthStart->format('Y-m-d'), $monthStart->copy()->endOfMonth()->format('Y-m-d')])
            ->selectRaw('count(*) as line_count, coalesce(sum(li.amount_minor), 0) as line_sum')
            ->first();

        $alreadyBilled = (int) $billed->line_count;
        $remaining = $priceMinor - (int) $billed->line_sum;

        // The flat monthly fee is fully charged → every further lesson this month is already paid
        // for and bills 0. Deriving this from what is LEFT (rather than subtracting floor × count
        // unconditionally) is what stops an over-quota lesson emitting a NEGATIVE line, which used
        // to refund the academy its own money: an 8-lesson / 800 EGP month billed only 500 EGP
        // once three make-up classes were added.
        if ($remaining <= 0) {
            return 0;
        }

        // The last quota lesson absorbs the integer-division remainder, so the lines sum to
        // price_minor exactly.
        if ($alreadyBilled + 1 >= $sessionsPerMonth) {
            return $remaining;
        }

        return min($perSessionFloor, $remaining);
    }

    /**
     * Build the human-readable line item description.
     *
     * Format: "Session YYYY-MM-DD[ — <first text report value>]"
     *
     * If the session has an associated report, the first TEXT-type field value (ordered by
     * report_field_definitions.sort_order) is appended after an em-dash.
     */
    private function buildDescription(object $session, object $academy): string
    {
        $tz = $academy->timezone ?: 'UTC';
        $localDate = Carbon::parse($session->scheduled_at_utc)->setTimezone($tz)->format('Y-m-d');

        // A charged cancellation (the academy chose to bill a late-cancel fee) reads as a cancelled
        // lesson on the parent's bill, with the cancellation reason as the line's explanation —
        // never the session report (a cancelled lesson has none).
        $status = (string) ($session->status ?? '');
        if (in_array($status, ['CANCELLED_BY_TEACHER', 'CANCELLED_BY_STUDENT'], true)) {
            $base = "Cancelled lesson {$localDate}";
            $reason = isset($session->status_reason) ? trim((string) $session->status_reason) : '';

            return $reason !== '' ? $base.' — '.$reason : $base;
        }

        // A charged absence (the academy's lesson policy counts it) reads as a missed lesson, with
        // the reason whoever recorded it gave.
        if (in_array($status, ['ABSENT_UNEXCUSED', 'ABSENT_EXCUSED'], true)) {
            $base = "Missed lesson {$localDate}";
            $reason = isset($session->status_reason) ? trim((string) $session->status_reason) : '';

            return $reason !== '' ? $base.' — '.$reason : $base;
        }

        // A FREE lesson only reaches billing when the academy chose to charge it anyway (bill
        // override) — surface the reason the owner gave in the billing popup, as for a cancellation.
        if ($status === 'FREE') {
            $base = "Session {$localDate}";
            $reason = isset($session->status_reason) ? trim((string) $session->status_reason) : '';

            return $reason !== '' ? $base.' — '.$reason : $base;
        }

        $base = "Session {$localDate}";

        // Look up the session report and fetch the first text field value.
        $report = DB::table('session_reports')
            ->where('session_id', $session->id)
            ->first(['values']);

        if ($report === null) {
            return $base;
        }

        $values = is_string($report->values)
            ? json_decode($report->values, true)
            : (array) $report->values;

        if (empty($values)) {
            return $base;
        }

        // Find the TEXT-type field with the lowest sort_order whose key exists in the values map.
        $textField = DB::table('report_field_definitions')
            ->where('academy_id', $session->academy_id)
            ->where('field_type', 'TEXT')
            ->where('is_active', true)
            ->whereIn('key', array_keys($values))
            ->orderBy('sort_order')
            ->first(['key']);

        if ($textField === null) {
            return $base;
        }

        $fieldValue = $values[$textField->key] ?? null;
        if ($fieldValue === null || $fieldValue === '') {
            return $base;
        }

        return $base.' — '.(string) $fieldValue;
    }

    /**
     * Re-derive a session's invoice line from current truth — used when the free-trial flag is
     * toggled AFTER attendance was already recorded (the UI records attendance first, then saves
     * the report carrying `is_free_trial`). Remove + re-add reuses all the normal pricing logic
     * (including the PER_MONTH remainder, which recounts cleanly once the old line is gone) and
     * picks up the now-current trial flag via {@see onSessionBillable}. No-op if the session was
     * never billed (the hook will price it correctly when attendance is eventually recorded).
     *
     * @throws ValidationException if the carrying invoice is already closed (immutability).
     */
    public function repriceFreeTrial(object $session): void
    {
        $exists = DB::table('invoice_line_items')->where('session_id', $session->id)->exists();
        if (! $exists) {
            return;
        }

        $this->onSessionUnbilled($session);
        $this->onSessionBillable($session);
    }

    /**
     * Re-derive every already-billed session on this student's OPEN invoices from the student's
     * CURRENT subscription — the correction path for a rate that was entered wrong.
     *
     * Line items snapshot their amount at billing time and the invoice total is only ever
     * incremented, so fixing the subscription price alone leaves lessons already billed at the
     * old rate untouched. This replays them: drop every line, then re-add through the normal
     * {@see onSessionBillable} pricing path so the new rate, the free-trial flag and the current
     * session duration are all picked up.
     *
     * Removal happens for ALL sessions before ANY is re-added, deliberately: PER_MONTH pricing
     * counts the lines already on the invoice to find the quota's last slot (which absorbs the
     * integer-division remainder), so a line-by-line swap would see a stale count and misprice
     * the remainder. A clean slate re-counts correctly. Re-adding runs in chronological order so
     * "last session of the month" still means the chronologically last one.
     *
     * CLOSED / PAID invoices are never touched — they are immutable both by decision (R-INV-3)
     * and by a Postgres trigger. Only OPEN invoices are in scope, so a corrected rate can never
     * back-date a bill the parent has already been sent.
     *
     * @return array{sessions:int, invoices:int} what was actually recalculated
     */
    public function repriceOpenInvoicesForStudent(string $studentId): array
    {
        $sessions = $this->openBilledSessions($studentId);

        if ($sessions->isEmpty()) {
            return ['sessions' => 0, 'invoices' => 0];
        }

        $invoiceCount = $sessions->pluck('invoice_id')->unique()->count();

        DB::transaction(function () use ($sessions) {
            foreach ($sessions as $session) {
                $this->onSessionUnbilled($session);
            }

            foreach ($sessions as $session) {
                $this->onSessionBillable($session);
            }
        });

        return ['sessions' => $sessions->count(), 'invoices' => $invoiceCount];
    }

    /**
     * How much a reprice would touch, without touching it — drives the "N sessions on M open
     * invoices will be recalculated" confirmation in the price dialog.
     *
     * @return array{sessions:int, invoices:int}
     */
    public function previewOpenInvoiceReprice(string $studentId): array
    {
        $sessions = $this->openBilledSessions($studentId);

        return [
            'sessions' => $sessions->count(),
            'invoices' => $sessions->pluck('invoice_id')->unique()->count(),
        ];
    }

    /**
     * The sessions this student has billed onto still-OPEN invoices, chronological.
     *
     * Manual line items (no session_id) are excluded — they were typed by hand and carry no
     * subscription rate to re-derive, so a reprice must leave them exactly as they are.
     *
     * @return Collection<int, object>
     */
    private function openBilledSessions(string $studentId): Collection
    {
        return DB::table('invoice_line_items as li')
            ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->join('sessions as s', 's.id', '=', 'li.session_id')
            ->where('li.student_id', $studentId)
            ->where('i.status', 'OPEN')
            ->orderBy('s.scheduled_at_utc')
            ->select('s.*', 'li.invoice_id')
            ->get();
    }

    /**
     * Whether the session's report flags it as a free trial (reserved JSONB key written by the
     * report endpoint). A trial is billed to nobody — zero on both the student invoice and the
     * teacher payout.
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
     * Return the student's current ACTIVE subscription, or null if none exists.
     */
    private function getActiveSubscription(string $studentId): ?object
    {
        return DB::table('subscriptions')
            ->where('student_id', $studentId)
            ->where('status', 'ACTIVE')
            ->whereNull('deleted_at')
            ->orderByDesc('start_date')
            ->first();
    }
}
