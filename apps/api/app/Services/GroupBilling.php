<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Audit;
use App\Support\Entitlement;
use App\Support\RecurrenceCalculator;
use App\Support\StudentStatus;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * What group-class members pay (docs/groups §Money) — the student side. Every charge is a
 * session-less line on the payer's ordinary AUTO invoice ({@see Invoicing::addGroupLine}), keyed by
 * its group links so it can never be raised twice. Three modes, set per group:
 *
 *   MONTHLY     up front: one line per member per month the membership touches. The month a member
 *               JOINS is pro-rated by lessons (`prorate_join`): 3 of the month's 8 lessons left ⇒
 *               3/8 of the price. Leaving mid-month refunds nothing — it was paid up front.
 *               With `month_minutes` set the month is HOURS, not the calendar: each fee buys that
 *               many hours of the group's lessons, and the next is raised when they are used
 *               ({@see billHourMonths}).
 *   PER_LESSON  one line per member per HELD lesson they came to; an unexcused absence is charged
 *               only when the group says so (`charge_absent`); an excused one never.
 *   COURSE      one line per enrolment, for the whole level.
 *
 * A MONTHLY member pays one month or two at a time (`months_per_charge`): a two-month charge covers
 * the next calendar month too (or buys twice the hours), priced at the group's two-month offer
 * (`two_month_price_minor`, else twice the month) — see {@see chargeTerms}.
 *
 * The break between two terms (`term_break`, {@see TermBreak}) cuts the month it falls in: charged
 * for the lessons before the term's last day only, and no new month until the day work resumes.
 *
 * A member's own `price_minor` beats the group's. A group with no price bills nothing. Trial
 * students are never billed (as Invoicing). None of this runs for an academy without `invoicing`.
 * Prices are snapshots: changing one never rewrites a line already raised.
 *
 * Runs inside the caller's tenant transaction.
 */
final class GroupBilling
{
    public const MONTHLY = 'MONTHLY';

    public const PER_LESSON = 'PER_LESSON';

    public const COURSE = 'COURSE';

    /** The furthest back a back-dated join is billed, in months. */
    private const MAX_BACKFILL_MONTHS = 12;

    /** The most hour-months one run raises for one member — a guard, never reached in practice. */
    private const MAX_HOUR_MONTHS_PER_RUN = 24;

    public function __construct(
        private readonly Invoicing $invoicing,
        private readonly GroupPayroll $payroll,
    ) {}

    public static function enabledFor(string $academyId): bool
    {
        return in_array('invoicing', Entitlement::resolve($academyId)['capabilities'], true);
    }

    /** Is this group set up to bill at all? */
    public static function priced(object $group): bool
    {
        return $group->price_minor !== null && $group->currency !== null;
    }

    /**
     * One MONTHLY charge for this member: how many months it buys (1 or 2) and what it costs. A
     * member's own price is per month (two months = twice it); otherwise two months cost the group's
     * offer, or twice its month when it has none.
     *
     * @return array{0: int, 1: int} [months, price_minor]
     */
    public static function chargeTerms(object $group, object $member): array
    {
        // Lingo, 2026-11-09: the two-month offer is decided at the desk, per payment and subject
        // (applyTwoMonthOffer) — never set on the membership. `months_per_charge` and the group's
        // `two_month_price_minor` are kept in the schema but no longer read.
        return [1, $member->price_minor !== null ? (int) $member->price_minor : (int) $group->price_minor];
    }

    /**
     * Why this charge cannot take the two-month offer, or null when it can: a monthly group charge,
     * not already covering two months, not let go, on an open bill, with the subject's next month
     * (or next hours cycle) not raised yet. The collect screen asks this before showing the offer,
     * so the desk is never handed one the server then refuses (the next month of an old unpaid
     * month is usually raised already).
     */
    public function twoMonthRefusal(object $line): ?string
    {
        if ($line->class_group_id === null || $line->group_charge !== self::MONTHLY) {
            return 'The two-month offer is for a monthly group charge. / عرض الشهرين لرسوم مجموعة شهرية فقط.';
        }
        if ((int) ($line->group_months ?? 1) === 2) {
            return 'This charge already covers two months. / هذا البند يغطي شهرين بالفعل.';
        }
        if (($line->cancelled_at ?? null) !== null) {
            return 'This charge was let go. / هذا البند أُلغي.';
        }
        if (DB::table('invoices')->where('id', $line->invoice_id)->value('status') !== 'OPEN') {
            return 'That bill is closed. / هذه الفاتورة مقفلة.';
        }
        $next = DB::table('invoice_line_items as li')->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->where('li.class_group_id', $line->class_group_id)->where('li.student_id', $line->student_id)
            ->where('li.group_charge', self::MONTHLY)->where('i.status', '<>', 'VOID')->where('li.id', '<>', $line->id)
            ->when($line->group_cycle !== null,
                fn ($q) => $q->where('li.group_cycle', '>', (int) $line->group_cycle),
                fn ($q) => $q->whereNull('li.group_cycle')->where('li.group_period', Carbon::parse($line->group_period)->addMonth()->startOfMonth()->format('Y-m-d')))
            ->exists();
        if ($next) {
            return 'Next month is already charged for this subject. / الشهر التالي مُسجَّل بالفعل لهذه المادة.';
        }

        return null;
    }

    /**
     * What the two months come to before any offer discount: this charge as raised (a first month
     * pro-rated stays pro-rated) plus one FULL month at the member's price — never twice a
     * pro-rated month — each under the family's discounts. Null when the charge can't take it.
     *
     * @return array{list_minor:int, family_discount_minor:int, family_label:?string, amount_minor:int}|null
     */
    public function twoMonthQuote(object $line): ?array
    {
        if ($this->twoMonthRefusal($line) !== null) {
            return null;
        }
        $group = DB::table('class_groups')->where('id', $line->class_group_id)->first();
        if ($group === null) {
            return null;
        }
        $member = DB::table('class_group_members')->where('group_id', $group->id)->where('student_id', $line->student_id)
            ->orderByDesc('joined_on')->first();
        $monthPrice = $member !== null ? self::chargeTerms($group, $member)[1] : (int) $group->price_minor;

        $thisList = (int) ($line->list_amount_minor ?? $line->amount_minor);
        $thisDiscount = max(0, $thisList - (int) $line->amount_minor);
        $nextOn = Carbon::parse($line->group_period ?? $line->session_date)->addMonth()->format('Y-m-d');
        $next = app(PayerDiscounts::class)->apply((string) $line->academy_id, (string) $line->student_id, PayerDiscounts::SCOPE_GROUP, (string) $group->id, $monthPrice, $nextOn);

        $labels = collect([$line->discount_label ?? null, $next['discount_label']])
            ->filter()->flatMap(fn ($l) => explode(' + ', (string) $l))->map(fn ($l) => trim($l))->filter()->unique()->implode(' + ');
        $list = $thisList + $monthPrice;
        $family = $thisDiscount + (int) $next['discount_minor'];

        return ['list_minor' => $list, 'family_discount_minor' => $family, 'family_label' => $labels !== '' ? $labels : null, 'amount_minor' => max(0, $list - $family)];
    }

    /**
     * The two-month offer, taken at the desk (lingo, 2026-11-09): the family pays one amount for
     * this subject's month and the next. The member's monthly charge becomes one charge covering
     * both — so next month is not charged again (calendar: the next month is skipped,
     * {@see coveredByTwoMonths}; hours: the charge buys twice the hours). Only an open charge whose
     * next month is not raised yet; any one subject, the others untouched.
     *
     * The desk gives either the offer's discount (taken off {@see twoMonthQuote}) or, as before, the
     * total for both months. The bill keeps what was taken off and why — the family's discount and
     * the offer — and the agreed amount is final: a family discount added or ended later never
     * reprices it (PayerDiscounts leaves two-month charges alone), so nothing is taken off twice.
     *
     * @return object the line as it now stands
     */
    public function applyTwoMonthOffer(string $lineId, ?int $amountMinor, ?string $actorUserId, ?string $actorRole, ?int $offerDiscountMinor = null): object
    {
        $line = DB::table('invoice_line_items')->where('id', $lineId)->lockForUpdate()->first();
        $refuse = fn (string $msg) => throw ValidationException::withMessages(['two_month_offers' => [$msg]]);
        if ($line === null) {
            $refuse('The two-month offer is for a monthly group charge. / عرض الشهرين لرسوم مجموعة شهرية فقط.');
        }
        if (($why = $this->twoMonthRefusal($line)) !== null) {
            $refuse($why);
        }
        $quote = $this->twoMonthQuote($line);
        if ($offerDiscountMinor !== null) {
            if ($offerDiscountMinor < 0 || $quote === null) {
                $refuse('Enter the offer discount. / أدخل خصم العرض.');
            }
            $amountMinor = $quote['amount_minor'] - $offerDiscountMinor;
        }
        if ($amountMinor === null || $amountMinor < 1) {
            $refuse('Enter the amount for the two months. / أدخل مبلغ الشهرين.');
        }

        $list = max((int) ($quote['list_minor'] ?? 0), $amountMinor);
        $offerTaken = $amountMinor < (int) ($quote['amount_minor'] ?? 0);
        $label = collect([$quote['family_label'] ?? null, $offerTaken ? 'عرض شهرين' : null])->filter()->implode(' + ');

        $suffix = ' + '.($line->group_cycle !== null ? 'next month' : Carbon::parse($line->group_period)->addMonth()->locale('en')->translatedFormat('F Y')).' (2-month offer / عرض شهرين)';
        $delta = $amountMinor - (int) $line->amount_minor;
        DB::table('invoice_line_items')->where('id', $line->id)->update([
            'amount_minor' => $amountMinor,
            'list_amount_minor' => $list,
            'discount_minor' => $list - $amountMinor,
            'discount_label' => $list > $amountMinor && $label !== '' ? mb_substr($label, 0, 255) : null,
            'group_months' => 2,
            'group_minutes' => $line->group_minutes !== null ? $this->twoMonthMinutes($line) : null,
            'description' => mb_substr((string) $line->description.$suffix, 0, 500),
        ]);
        DB::table('invoices')->where('id', $line->invoice_id)->update([
            'subtotal_minor' => DB::raw("subtotal_minor + ({$delta})"),
            'total_minor' => DB::raw("total_minor + ({$delta})"),
            'updated_at' => now(),
        ]);
        app(Ledger::class)->afterLinesChanged((string) $line->invoice_id);
        Audit::log('class_group.two_month_offer', 'invoice', (string) $line->invoice_id, (string) $line->academy_id, $actorUserId, $actorRole,
            before: ['line_id' => (string) $line->id, 'amount_minor' => (int) $line->amount_minor],
            after: ['line_id' => (string) $line->id, 'amount_minor' => $amountMinor, 'list_minor' => $list, 'offer_discount_minor' => $offerDiscountMinor, 'group_months' => 2, 'group_id' => (string) $line->class_group_id, 'student_id' => (string) $line->student_id]);

        return DB::table('invoice_line_items')->where('id', $line->id)->first();
    }

    /** Does this MONTHLY group sell its month as hours rather than as the calendar month? */
    public static function byHours(object $group): bool
    {
        return $group->billing_mode === self::MONTHLY && ($group->month_minutes ?? null) !== null;
    }

    /**
     * A month counted in lessons (Ahmed, 2026-11-22: "بيحسب بالحصص مش بالساعات"): with
     * `month_lessons` set, every lesson held counts as one lesson — this many minutes of the month —
     * whatever its real length. Null = each lesson counts its own minutes.
     */
    public static function lessonUnit(object $group): ?int
    {
        $lessons = (int) ($group->month_lessons ?? 0);
        $minutes = (int) ($group->month_minutes ?? 0);

        return self::byHours($group) && $lessons > 0 && $minutes > 0 && $minutes % $lessons === 0 ? intdiv($minutes, $lessons) : null;
    }

    /**
     * An existing monthly group switching between calendar months and hours: the date the new rule
     * bills from — the 1st of next month, so the month already paid under the old rule is never paid
     * twice. Null when nothing switches, or nothing was billed yet (then the new rule just starts).
     *
     * @param  array<string,mixed>  $changes
     */
    public function ruleSwitchDate(object $current, array $changes): ?string
    {
        $after = (object) array_merge((array) $current, $changes);
        if ($current->billing_mode !== self::MONTHLY || $after->billing_mode !== self::MONTHLY
            || self::byHours($current) === self::byHours($after)) {
            return null;
        }

        $billed = DB::table('invoice_line_items')
            ->where('class_group_id', $current->id)
            ->where('group_charge', self::MONTHLY)
            ->exists();

        return $billed ? Carbon::now((string) $current->timezone)->startOfMonth()->addMonth()->format('Y-m-d') : null;
    }

    // ── MONTHLY ──────────────────────────────────────────────────────────────

    /**
     * Raise this month's line for every member the month touches (or only `$studentIds`). Idempotent:
     * the nightly job calls it every day and only a new member or a new month adds anything.
     * `$skipBilledInGroup`: a member moved here from that group already paid this month there.
     *
     * @param  list<string>|null  $studentIds
     * @return int lines added
     */
    public function billMonth(object $group, int $year, int $month, ?array $studentIds = null, ?string $skipBilledInGroup = null): int
    {
        if ($group->billing_mode !== self::MONTHLY || self::byHours($group) || ! self::priced($group) || ! self::enabledFor((string) $group->academy_id)) {
            return 0;
        }

        $monthStart = Carbon::create($year, $month, 1)->format('Y-m-d');
        $monthEnd = Carbon::create($year, $month, 1)->endOfMonth()->format('Y-m-d');

        // Switched back from hours: the hours already sold run until the new rule's first month.
        if (($group->billing_rule_from ?? null) !== null && $monthStart < Carbon::parse($group->billing_rule_from)->format('Y-m-d')) {
            return 0;
        }

        // Only months the group itself runs in.
        $groupStart = Carbon::parse($group->start_date)->format('Y-m-d');
        $groupEnd = $group->end_date !== null ? Carbon::parse($group->end_date)->format('Y-m-d') : null;
        if ($groupStart > $monthEnd || ($groupEnd !== null && $groupEnd < $monthStart)) {
            return 0;
        }

        // The month's lessons are the pro-rating unit; a month with none bills nothing (yet).
        $lessonDates = DB::table('class_group_lessons')
            ->where('group_id', $group->id)
            ->where('status', '!=', 'CANCELLED')
            ->whereBetween('occurrence_local_date', [$monthStart, $monthEnd])
            ->pluck('occurrence_local_date')
            ->map(fn ($d) => Carbon::parse($d)->format('Y-m-d'))
            ->all();
        if ($lessonDates === []) {
            return 0;
        }

        // The break between two terms: the lessons it takes out of this month are not paid for.
        $termClosed = $this->termClosedLessons($group, $monthStart, $monthEnd);

        $members = $this->billableMembers($group, $studentIds)
            ->filter(fn ($m) => Carbon::parse($m->joined_on)->format('Y-m-d') <= $monthEnd
                && ($m->left_on === null || Carbon::parse($m->left_on)->format('Y-m-d') > $monthStart));

        $added = 0;
        $label = Carbon::create($year, $month, 1)->locale('en')->translatedFormat('F Y');
        $payFirst = RenewalPolicy::payingFirst((string) $group->academy_id, $members->pluck('student_id')->map(fn ($id) => (string) $id)->unique()->values()->all());

        $previousMonth = Carbon::create($year, $month, 1)->subMonth()->format('Y-m-d');
        $nextMonthStart = Carbon::create($year, $month, 1)->addMonth()->format('Y-m-d');
        foreach ($members as $m) {
            if ($skipBilledInGroup !== null && $this->hasMonthlyLine($skipBilledInGroup, (string) $m->student_id, $monthStart)) {
                continue;
            }
            // Last month's charge bought two months: this one is paid for already.
            if ($this->coveredByTwoMonths((string) $group->id, (string) $m->student_id, $previousMonth)) {
                continue;
            }

            // Pay first: no new month while one before it on this group is still owed. The month
            // held back is remembered, so paying raises it (RenewalPolicy::release).
            if (isset($payFirst[(string) $m->student_id]) && RenewalPolicy::groupOwes((string) $group->id, (string) $m->student_id, $monthStart)) {
                if (! $this->hasMonthlyLine((string) $group->id, (string) $m->student_id, $monthStart)) {
                    $this->holdFrom((string) $group->id, (string) $m->student_id, $monthStart);
                }

                continue;
            }

            [$months, $price] = self::chargeTerms($group, $m);
            // Two months only where the group still runs next month (and the member stays in it).
            if ($months === 2 && (($groupEnd !== null && $groupEnd < $nextMonthStart)
                || ($m->left_on !== null && Carbon::parse($m->left_on)->format('Y-m-d') <= $nextMonthStart))) {
                [$months, $price] = self::chargeTerms($group, (object) ['months_per_charge' => 1, 'price_minor' => $m->price_minor]);
            }
            $joined = Carbon::parse($m->joined_on)->format('Y-m-d');
            $description = $months === 2
                ? "{$group->name} — ".Carbon::create($year, $month, 1)->locale('en')->translatedFormat('F').'–'.Carbon::create($year, $month, 1)->addMonth()->locale('en')->translatedFormat('F Y')
                : "{$group->name} — {$label}";

            $remaining = $group->prorate_join && $joined > $monthStart && $joined > $groupStart
                ? count(array_filter($lessonDates, fn ($d) => $d >= $joined))
                : count($lessonDates);
            $total = count($lessonDates) + $termClosed;
            if ($remaining < $total) {
                // Only the joining month (or the one a term break cuts) is pro-rated; a two-month
                // charge's second month is whole.
                $price = (int) round($price * ($remaining / $total + $months - 1) / $months);
                $description .= " ({$remaining}/{$total})";
            }

            $lineId = $this->invoicing->addGroupLine((string) $group->academy_id, (string) $m->student_id, (string) $group->currency, $year, $month, [
                'class_group_id' => (string) $group->id,
                'group_charge' => self::MONTHLY,
                'group_period' => $monthStart,
                'group_months' => $months === 2 ? 2 : null,
                'description' => $description,
                'amount_minor' => $price,
                'session_date' => $monthStart,
            ]);
            if ($lineId !== null) {
                $added++;
            }
        }

        if ($added > 0) {
            $this->payroll->syncRevenueShare($group, $year, $month);
        }

        return $added;
    }

    // ── MONTHLY by hours ─────────────────────────────────────────────────────

    /**
     * Raise every hour-month a member now owes (or only `$studentIds`'). A member's months are
     * counted in the group's hours: the first is owed when they start, and each next one once the
     * group has held as many minutes as the months already bought (plus any minutes they carried in
     * from another group). Up front — so the next month is raised by the lesson that uses the last
     * of the previous one, as long as another lesson is still to come for them; a member already
     * past what they bought (a back-dated join, sheets saved late) owes it either way. Every held
     * lesson inside a member's dates counts, absent or not: the class happened.
     *
     * Idempotent: the sheet, the nightly job and every price edit call it, and only newly used hours
     * add anything. Each line keeps the minutes it bought, so changing the hours later changes only
     * the months sold after it. A month comes back off only with the lesson that raised it
     * ({@see takeBackUnreachedMonths}).
     *
     * @param  list<string>|null  $studentIds
     * @return int lines added
     */
    public function billHourMonths(object $group, ?array $studentIds = null): int
    {
        if (! self::byHours($group) || ! self::priced($group) || ! self::enabledFor((string) $group->academy_id)) {
            return 0;
        }

        $today = Carbon::now((string) $group->timezone)->format('Y-m-d');
        $from = $this->ruleFrom($group);
        if ($from !== null && $from > $today) {
            return 0; // switched over: the month already paid under the old rule runs out first
        }

        $members = $this->billableMembers($group, $studentIds)->groupBy(fn ($m) => (string) $m->student_id);
        if ($members->isEmpty()) {
            return 0;
        }

        $lessons = $this->countedLessons($group);
        $bought = $this->boughtHourMonths((string) $group->id, $members->keys()->all());
        $minutes = (int) $group->month_minutes;
        $hours = self::hoursText($minutes);

        $added = 0;
        $months = [];
        $payFirst = RenewalPolicy::payingFirst((string) $group->academy_id, $members->keys()->map(fn ($id) => (string) $id)->all());
        $breaks = TermBreak::rangesFor((string) $group->academy_id);
        $unit = self::lessonUnit($group);
        foreach ($members as $studentId => $rows) {
            $state = $this->hourState($rows, $lessons, $bought[$studentId] ?? null, $from);
            $latest = $rows->sortByDesc(fn ($m) => Carbon::parse($m->joined_on)->format('Y-m-d'))->first();
            [$chargeMonths, $price] = self::chargeTerms($group, $latest);
            $chargeMinutes = $minutes * $chargeMonths;
            $paid = $state['bought_minutes'];
            $cycle = $state['months'];

            for ($i = 0; $i < self::MAX_HOUR_MONTHS_PER_RUN; $i++) {
                if (! ($state['used_minutes'] > $paid || ($state['used_minutes'] >= $paid && $state['to_come']))) {
                    break;
                }

                // Dated by the lesson that used up what was bought (the member's start, for the
                // first) — never later than today, so no bill lands in a month not yet begun.
                $on = min($today, $this->dateMinutesReached($state['held'], $paid) ?? $state['start']);

                // The break between two terms: a month it cuts short buys the lessons before the
                // term's last day only; one with none left before it waits for the day work resumes.
                $lineMinutes = $chargeMinutes;
                $linePrice = $price;
                $termEnds = null;
                if ($breaks !== []) {
                    $term = $this->termCut($group, $breaks, $state, $paid, $chargeMinutes, $on, $today);
                    if ($term['wait']) {
                        break;
                    }
                    $on = $term['on'];
                    if ($term['minutes'] !== null) {
                        $lineMinutes = $term['minutes'];
                        $linePrice = (int) round($price * $lineMinutes / $chargeMinutes);
                        $termEnds = $term['ends'];
                    }
                }
                $date = Carbon::parse($on);

                // Pay first: the next month waits until the ones before it are paid (never the first).
                if ($cycle > 0 && isset($payFirst[(string) $studentId]) && RenewalPolicy::groupOwes((string) $group->id, (string) $studentId)) {
                    $this->holdFrom((string) $group->id, (string) $studentId, $on);
                    break;
                }
                $cycle++;

                $lineId = $this->invoicing->addGroupLine((string) $group->academy_id, (string) $studentId, (string) $group->currency, (int) $date->year, (int) $date->month, [
                    'class_group_id' => (string) $group->id,
                    'group_charge' => self::MONTHLY,
                    'group_period' => $on,
                    'group_cycle' => $cycle,
                    'group_minutes' => $lineMinutes,
                    'group_months' => $chargeMonths === 2 ? 2 : null,
                    'description' => match (true) {
                        $termEnds !== null => "{$group->name} — month {$cycle} (".($unit !== null
                            ? intdiv($lineMinutes, $unit).'/'.intdiv($chargeMinutes, $unit).' lessons'
                            : self::hoursText($lineMinutes).'/'.self::hoursText($chargeMinutes).' h')." — term ends {$termEnds} / حتى نهاية الترم)",
                        $chargeMonths === 2 => "{$group->name} — payment {$cycle}, 2 months (".self::hoursText($chargeMinutes).' h)',
                        $unit !== null => "{$group->name} — month {$cycle} (".intdiv($lineMinutes, $unit).' lessons)',
                        default => "{$group->name} — month {$cycle} ({$hours} h)",
                    },
                    'amount_minor' => $linePrice,
                    'session_date' => $on,
                ]);
                if ($lineId === null) {
                    break; // already raised, or nowhere open to put it — the next run tries again
                }

                $added++;
                $paid += $lineMinutes;
                $months[$date->format('Y-m')] = [(int) $date->year, (int) $date->month];
            }
        }

        foreach ($months as [$y, $mo]) {
            $this->payroll->syncRevenueShare($group, $y, $mo);
        }

        return $added;
    }

    /**
     * The other direction (Lingo, 2026-12-19: a lesson saved by mistake was undone and the next
     * month stayed due): held lessons have just stopped counting for members — a sheet undone, a
     * student taken off one, a join date moved later. The month those lessons raised, which the
     * member has not reached any more, comes off the bill; marking the lesson again raises it again.
     *
     * Newest month first, stopping at the first one that stays: still reached; not raised by the
     * lessons undone; on a bill that has left OPEN; let go or turned into a two-month offer at the
     * desk; or paid in full — that is a month paid ahead, and nothing is due on it. What was paid on
     * a part-paid one is the family's credit again (the allocations go with the line).
     *
     * @param  array<string, array{months:int, bought_minutes:int, used_minutes:int}>  $before  {@see hourMonthBalances} from before the lessons stopped counting
     * @return int lines removed
     */
    public function takeBackUnreachedMonths(object $group, array $before): int
    {
        $removed = 0;
        $months = [];
        foreach ($this->hourMonthBalances($group) as $studentId => $now) {
            $was = $before[$studentId]['used_minutes'] ?? 0;
            $used = $now['used_minutes'];
            $bought = $now['bought_minutes'];
            if ($used >= $was) {
                continue;
            }

            // Pay first was holding a month that is not reached any more: nothing waits.
            if ($was >= $bought && $used < $bought) {
                DB::table('class_group_members')
                    ->where('group_id', $group->id)->where('student_id', $studentId)->where('status', 'ACTIVE')
                    ->whereNotNull('renewal_held_from')
                    ->update(['renewal_held_from' => null, 'updated_at' => now()]);
            }

            $lines = DB::table('invoice_line_items')
                ->where('class_group_id', $group->id)->where('student_id', $studentId)
                ->whereNotNull('group_cycle')
                ->orderByDesc('group_cycle')
                ->lockForUpdate()
                ->get();
            foreach ($lines as $line) {
                $without = $bought - (int) $line->group_minutes;
                if ($used >= $without || $was < $without || ! $this->canTakeBack($line)) {
                    break;
                }
                $this->invoicing->removeGroupLine($line);
                $bought = $without;
                $removed++;
                $period = Carbon::parse($line->group_period);
                $months[$period->format('Y-m')] = [(int) $period->year, (int) $period->month];
            }
        }

        foreach ($months as [$y, $mo]) {
            $this->payroll->syncRevenueShare($group, $y, $mo);
        }

        return $removed;
    }

    /** An hour-month nobody has settled: on an open bill, not let go, not a two-month offer, not paid in full. */
    private function canTakeBack(object $line): bool
    {
        if ($line->cancelled_at !== null || (int) ($line->group_months ?? 1) === 2
            || DB::table('invoices')->where('id', $line->invoice_id)->value('status') !== 'OPEN') {
            return false;
        }
        $paid = (int) DB::table('receipt_allocations')->where('invoice_line_id', $line->id)->sum('amount_minor');

        return $paid === 0 || $paid < (int) $line->amount_minor;
    }

    /**
     * What leaving a monthly group on `$leftOn` leaves unused of what the member was charged (Lingo
     * 2026-11-15: "attended 5, 3 left worth 180 — credit or refund?"). Read BEFORE the membership is
     * ended. An hours group: the minutes bought and not used, on the charge in use (absences count —
     * the class happened). A calendar month: the month's lessons from that day on, as a share of the
     * lessons the charge covers (a pro-rated join already priced the start). Net of any discount —
     * the line's own amount. Null when nothing monthly was charged.
     *
     * @return array{line_id:string, invoice_id:string, kind:string, attended:int, remaining:int, unused_minutes:int, unused_minor:int, line_minor:int, paid_minor:int, refundable_minor:int, currency:string}|null
     */
    public function leaveQuote(object $group, string $studentId, string $leftOn): ?array
    {
        if ($group->billing_mode !== self::MONTHLY || ! self::priced($group)) {
            return null;
        }
        $memberships = DB::table('class_group_members')->where('group_id', $group->id)->where('student_id', $studentId)->get();
        if ($memberships->isEmpty()) {
            return null;
        }
        $lines = DB::table('invoice_line_items as li')->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->where('li.class_group_id', $group->id)->where('li.student_id', $studentId)
            ->where('li.group_charge', self::MONTHLY)->where('i.status', '<>', 'VOID')->whereNull('li.cancelled_at')
            ->orderBy('li.group_period')->orderBy('li.group_cycle')->orderBy('li.created_at')
            ->get(['li.*']);
        if ($lines->isEmpty()) {
            return null;
        }

        $unusedMinutes = 0;
        if (self::byHours($group)) {
            // As if they left that day: the open membership ends there.
            $asLeft = $memberships->map(function ($m) use ($leftOn) {
                $c = clone $m;
                if ($c->left_on === null || Carbon::parse($c->left_on)->format('Y-m-d') > $leftOn) {
                    $c->left_on = $leftOn;
                }

                return $c;
            });
            $state = $this->hourState($asLeft, $this->countedLessons($group), $this->boughtHourMonths((string) $group->id, [$studentId])[$studentId] ?? null, $this->ruleFrom($group));
            $line = $lines->last();
            $lineMinutes = max(1, (int) ($line->group_minutes ?? 0));
            $unusedMinutes = min($lineMinutes, max(0, $state['bought_minutes'] - $state['used_minutes']));
            $unused = (int) round((int) $line->amount_minor * $unusedMinutes / $lineMinutes);
            $lessonMinutes = self::lessonUnit($group) ?? ((int) ($state['held']->last()->minutes ?? 0)
                ?: (int) (DB::table('class_group_slots')->where('group_id', $group->id)->value('duration_minutes') ?? 60));
            $attended = $state['held']->count();
            $remaining = (int) round($unusedMinutes / max(1, $lessonMinutes));
            $kind = 'HOURS';
        } else {
            $month = Carbon::parse($leftOn)->startOfMonth();
            $line = $lines->first(fn ($l) => Carbon::parse($l->group_period)->format('Y-m-d') === $month->format('Y-m-d'))
                ?? $lines->first(fn ($l) => (int) ($l->group_months ?? 1) === 2 && Carbon::parse($l->group_period)->format('Y-m-d') === $month->copy()->subMonth()->format('Y-m-d'));
            if ($line === null) {
                return null;
            }
            $coverStart = Carbon::parse($line->group_period)->startOfMonth();
            $coverEnd = $coverStart->copy()->addMonths((int) ($line->group_months ?? 1) === 2 ? 2 : 1)->subDay();
            $joined = (string) $memberships->map(fn ($m) => Carbon::parse($m->joined_on)->format('Y-m-d'))->filter(fn ($d) => $d <= $leftOn)->max();
            $from = max($coverStart->format('Y-m-d'), $joined !== '' ? $joined : $coverStart->format('Y-m-d'));
            $dates = DB::table('class_group_lessons')->where('group_id', $group->id)->where('status', '<>', 'CANCELLED')
                ->whereBetween('occurrence_local_date', [$from, $coverEnd->format('Y-m-d')])
                ->pluck('occurrence_local_date')->map(fn ($d) => Carbon::parse($d)->format('Y-m-d'));
            $billed = max(1, $dates->count());
            $remaining = $dates->filter(fn ($d) => $d >= $leftOn)->count();
            $attended = $dates->count() - $remaining;
            $unused = (int) round((int) $line->amount_minor * $remaining / $billed);
            $kind = 'MONTH';
        }

        $paid = (int) DB::table('receipt_allocations')->where('invoice_line_id', $line->id)->sum('amount_minor');

        return [
            'line_id' => (string) $line->id,
            'invoice_id' => (string) $line->invoice_id,
            'kind' => $kind,
            'attended' => $attended,
            'remaining' => $remaining,
            'unused_minutes' => $unusedMinutes,
            'unused_minor' => $unused,
            'line_minor' => (int) $line->amount_minor,
            'paid_minor' => $paid,
            // What was paid beyond what they used: the part that can become credit or cash.
            'refundable_minor' => max(0, $paid - ((int) $line->amount_minor - $unused)),
            'currency' => (string) $line->currency,
        ];
    }

    /**
     * Where every member of an hours group stands: how many months they have bought, and how many of
     * the minutes those bought they have used. Keyed by student id; empty for a calendar group.
     *
     * @return array<string, array{months:int, bought_minutes:int, used_minutes:int}>
     */
    public function hourMonthBalances(object $group): array
    {
        if (! self::byHours($group)) {
            return [];
        }

        $members = $this->billableMembers($group, null)->groupBy(fn ($m) => (string) $m->student_id);
        if ($members->isEmpty()) {
            return [];
        }

        $lessons = $this->countedLessons($group);
        $bought = $this->boughtHourMonths((string) $group->id, $members->keys()->all());
        $from = $this->ruleFrom($group);

        $out = [];
        foreach ($members as $studentId => $rows) {
            $state = $this->hourState($rows, $lessons, $bought[$studentId] ?? null, $from);
            $out[(string) $studentId] = [
                'months' => $state['months'],
                'bought_minutes' => $state['bought_minutes'],
                'used_minutes' => $state['used_minutes'],
            ];
        }

        return $out;
    }

    /**
     * The held lessons that used one student's hours here, oldest first, with the minutes each took
     * — the count the months are raised from, for the screens that show them month by month
     * ({@see GroupPeriods}). Empty for a calendar group.
     *
     * @return Collection<int, object{id:string, date:string, minutes:int}>
     */
    public function usedLessons(object $group, string $studentId): Collection
    {
        if (! self::byHours($group)) {
            return collect();
        }
        $memberships = DB::table('class_group_members')
            ->where('group_id', $group->id)->where('student_id', $studentId)->where('is_trial', false)
            ->get();

        return $memberships->isEmpty() ? collect() : $this->hourState($memberships, $this->countedLessons($group), null, $this->ruleFrom($group))['held'];
    }

    /**
     * A member moved here from another hours group with part of their month unused takes those
     * minutes with them: they count as bought here, and as gone there (so rejoining the old group
     * does not hand them out twice).
     */
    private function carryHours(string $fromGroupId, object $to, string $studentId): void
    {
        $from = DB::table('class_groups')->where('id', $fromGroupId)->first();
        if ($from === null || ! self::byHours($from)) {
            return;
        }

        $balance = $this->hourMonthBalances($from)[$studentId] ?? null;
        $left = $balance !== null ? $balance['bought_minutes'] - $balance['used_minutes'] : 0;
        if ($left <= 0) {
            return;
        }

        $out = DB::table('class_group_members')
            ->where('group_id', $from->id)->where('student_id', $studentId)
            ->orderByDesc('joined_on')->orderByDesc('created_at')
            ->value('id');
        $in = DB::table('class_group_members')
            ->where('group_id', $to->id)->where('student_id', $studentId)->where('status', 'ACTIVE')
            ->value('id');
        if ($out === null || $in === null) {
            return;
        }

        DB::table('class_group_members')->where('id', $out)->update(['carried_minutes' => DB::raw("carried_minutes - {$left}"), 'updated_at' => now()]);
        DB::table('class_group_members')->where('id', $in)->update(['carried_minutes' => DB::raw("carried_minutes + {$left}"), 'updated_at' => now()]);
    }

    /**
     * One member's hours: what they bought (months raised + minutes carried in or out), what the
     * group has held inside their dates, whether a lesson is still to come for them, and the held
     * lessons themselves (oldest first) to date each month by.
     *
     * @param  Collection<int, object>  $memberships
     * @param  Collection<int, object{date:string, minutes:int, held:bool}>  $lessons
     * @return array{months:int, bought_minutes:int, used_minutes:int, to_come:bool, start:string, held:Collection<int, object>, lessons:Collection<int, object>}
     */
    private function hourState(Collection $memberships, Collection $lessons, ?object $bought, ?string $from): array
    {
        $ranges = $memberships->map(fn ($m) => [
            Carbon::parse($m->joined_on)->format('Y-m-d'),
            $m->left_on !== null ? Carbon::parse($m->left_on)->format('Y-m-d') : null,
        ])->all();
        $studentId = (string) $memberships->first()->student_id;
        $mine = $lessons->filter(function ($l) use ($ranges, $studentId): bool {
            if (in_array($studentId, $l->removed, true)) {
                return false; // taken off that lesson: it used none of their hours
            }
            foreach ($ranges as [$joined, $left]) {
                if ($joined <= $l->date && ($left === null || $l->date < $left)) {
                    return true;
                }
            }

            return false;
        })->values();
        $held = $mine->where('held', true)->values();

        return [
            'months' => (int) ($bought->months ?? 0),
            'bought_minutes' => (int) ($bought->minutes ?? 0) + (int) $memberships->sum('carried_minutes'),
            'used_minutes' => (int) $held->sum('minutes'),
            'to_come' => $mine->contains(fn ($l) => ! $l->held),
            'start' => max($from ?? '', (string) min(array_column($ranges, 0))),
            'held' => $held,
            'lessons' => $mine,
        ];
    }

    // ── The break between two terms ──────────────────────────────────────────

    /**
     * What a term break makes of an hour-month about to be raised on `$on` ({@see TermBreak}).
     *
     *   - A break that came and went since the month before ran out: this month opens the new term,
     *     so it is dated the day work resumed.
     *   - A break still ahead, or running: the month buys what is left before the term's last day —
     *     lessons taken beyond what was paid, the lessons still on the board from `$on`, and the
     *     ones the timetable gives after the last date generated. As much as a whole month or more:
     *     nothing is cut. Less: the charge is for those minutes (`minutes`, `ends`). None: the
     *     month waits for the resume day (`wait`) — except a member's very first, whose lessons all
     *     lie in the new term: they enrolled for it, and pay on enrolling as anyone does.
     *
     * @param  list<array{term_ends_on:string, resumes_on:string}>  $breaks  oldest first
     * @param  array{used_minutes:int, lessons:Collection<int, object>}  $state
     * @return array{on:string, minutes:?int, ends:?string, wait:bool}
     */
    private function termCut(object $group, array $breaks, array $state, int $paid, int $chargeMinutes, string $on, string $today): array
    {
        $cut = ['on' => $on, 'minutes' => null, 'ends' => null, 'wait' => false];

        foreach ($breaks as $break) {
            if ($break['resumes_on'] <= $cut['on']) {
                continue; // over before this month began
            }
            if ($break['resumes_on'] <= $today) {
                $cut['on'] = $break['resumes_on'];

                continue;
            }

            $from = $cut['on'];
            $ahead = (int) $state['lessons']
                ->filter(fn ($l) => ! $l->held && $l->date >= $from && $l->date < $break['resumes_on'])
                ->sum('minutes');
            $minutes = max(0, $state['used_minutes'] - $paid) + $ahead;
            if ($minutes < $chargeMinutes) {
                $minutes += $this->minutesNotYetGenerated($group, $from, $break['term_ends_on']);
            }

            if ($minutes >= $chargeMinutes) {
                break; // the month fits before the term ends
            }
            if ($minutes <= 0) {
                $cut['wait'] = $paid > 0;

                break;
            }
            $cut['minutes'] = $minutes;
            $cut['ends'] = $break['term_ends_on'];

            break;
        }

        return $cut;
    }

    /**
     * The minutes the group's timetable gives from `$from` through `$until` on dates lessons were
     * not generated for yet (the board runs to the end of next month; a term may end later). Without
     * this a term ending past the board would cut every month raised today.
     */
    private function minutesNotYetGenerated(object $group, string $from, string $until): int
    {
        $generated = DB::table('class_group_lessons')
            ->where('group_id', $group->id)
            ->whereNotNull('slot_id')
            ->max('occurrence_local_date');
        $generatedTo = $generated !== null
            ? Carbon::parse($generated)->format('Y-m-d')
            : SessionGenerator::defaultWindow()[1]->format('Y-m-d');
        $start = max($from, Carbon::parse($generatedTo)->addDay()->format('Y-m-d'));

        $unit = self::lessonUnit($group);

        return array_sum(array_map(
            fn (array $o): int => $unit ?? (int) $o['duration_minutes'],
            $this->timetableLessons($group, $start, $until),
        ));
    }

    /**
     * How many of the group's timetable lessons in this range fall on the closed days of a term
     * break — the lessons a calendar month loses to it. 0 without the switch or a break.
     */
    private function termClosedLessons(object $group, string $from, string $to): int
    {
        $closed = 0;
        foreach (TermBreak::rangesFor((string) $group->academy_id) as $break) {
            [$first, $last] = TermBreak::closedDays($break['term_ends_on'], $break['resumes_on']);
            $first = max($first, $from);
            $last = min($last, $to);
            if ($first <= $last) {
                $closed += count($this->timetableLessons($group, $first, $last, skipClosed: false));
            }
        }

        return $closed;
    }

    /**
     * The lessons the group's weekly slots imply between two local dates, inside the group's own
     * dates — read from the timetable, not the board. `$skipClosed` drops the academy's closed days,
     * as generation does.
     *
     * @return list<array{occurrence_local_date:string, duration_minutes:int}>
     */
    private function timetableLessons(object $group, string $from, string $to, bool $skipClosed = true): array
    {
        $from = max($from, Carbon::parse($group->start_date)->format('Y-m-d'));
        if (($group->end_date ?? null) !== null) {
            $to = min($to, Carbon::parse($group->end_date)->format('Y-m-d'));
        }
        if ($from > $to) {
            return [];
        }

        $slots = DB::table('class_group_slots')
            ->where('group_id', $group->id)
            ->orderBy('id')
            ->get(['id', 'weekday', 'start_time_local', 'duration_minutes'])
            ->map(fn ($s) => [
                'id' => (string) $s->id,
                'weekday' => (int) $s->weekday,
                'start_time_local' => (string) $s->start_time_local,
                'duration_minutes' => (int) $s->duration_minutes,
            ])->all();
        $lessons = RecurrenceCalculator::occurrences($slots, (string) $group->timezone, $from, $to);
        if ($skipClosed) {
            $holidays = new Holidays;
            $lessons = array_filter($lessons, fn ($o) => ! $holidays->isClosed((string) $group->academy_id, $o['occurrence_local_date']));
        }

        return array_values($lessons);
    }

    /**
     * The minutes a charge buys once it takes the two-month offer. Twice its own — except a month a
     * term break cut short, which adds one whole month to the lessons it already bought.
     */
    private function twoMonthMinutes(object $line): int
    {
        $own = (int) $line->group_minutes;
        if (! TermBreak::enabledFor((string) $line->academy_id)) {
            return 2 * $own;
        }
        $month = (int) (DB::table('class_groups')->where('id', $line->class_group_id)->value('month_minutes') ?? 0);

        return $own + ($month > $own ? $month : $own);
    }

    /**
     * The group's lessons an hours month is counted in — held and still to come, never cancelled,
     * from the date the hours rule took over — oldest first — with who was taken off each one.
     *
     * @return Collection<int, object{id:string, date:string, minutes:int, held:bool, removed:list<string>}>
     */
    private function countedLessons(object $group): Collection
    {
        $from = $this->ruleFrom($group);
        $solo = isset($group->solo_billed_minutes) && $group->solo_billed_minutes !== null ? (int) $group->solo_billed_minutes : null;
        // Counted in lessons: one lesson, whatever it lasted (a 40-minute lesson of an "8 lessons" month is one of the 8).
        $unit = self::lessonUnit($group);
        $ranges = $solo === null ? collect() : DB::table('class_group_members')
            ->where('group_id', $group->id)
            ->get(['student_id', 'joined_on', 'left_on'])
            ->map(fn ($m) => [Carbon::parse($m->joined_on)->format('Y-m-d'), $m->left_on !== null ? Carbon::parse($m->left_on)->format('Y-m-d') : null, (string) $m->student_id]);
        $removals = DB::table('class_group_lesson_removals')
            ->where('group_id', $group->id)
            ->get(['lesson_id', 'student_id'])
            ->groupBy(fn ($r) => (string) $r->lesson_id)
            ->map(fn ($rows) => $rows->pluck('student_id')->map(fn ($id) => (string) $id)->all());

        return DB::table('class_group_lessons')
            ->where('group_id', $group->id)
            ->where('status', '!=', 'CANCELLED')
            ->when($from !== null, fn ($q) => $q->where('occurrence_local_date', '>=', $from))
            ->orderBy('occurrence_local_date')
            ->orderBy('scheduled_at_utc')
            ->get(['id', 'occurrence_local_date', 'duration_minutes', 'status'])
            ->map(function ($l) use ($solo, $unit, $ranges, $removals) {
                $date = Carbon::parse($l->occurrence_local_date)->format('Y-m-d');
                $removed = $removals->get((string) $l->id, []);
                // The solo rule: a lesson with exactly one member on its roster counts at the solo
                // length against their hours. The roster is the memberships covering that date —
                // the same half-open range the sheet expects a student on — less who was taken off.
                $onRoster = $solo === null ? 0 : $ranges
                    ->filter(fn ($r) => $r[0] <= $date && ($r[1] === null || $date < $r[1]) && ! in_array($r[2], $removed, true))
                    ->count();

                return (object) [
                    'id' => (string) $l->id,
                    'date' => $date,
                    'minutes' => $solo !== null && $onRoster === 1 ? $solo : ($unit ?? (int) $l->duration_minutes),
                    'held' => $l->status === 'HELD',
                    'removed' => $removed,
                ];
            });
    }

    /**
     * Each member's hour-months raised so far: how many, and the minutes they bought.
     *
     * @param  list<string>  $studentIds
     * @return array<string, object{months:int, minutes:int}>
     */
    private function boughtHourMonths(string $groupId, array $studentIds): array
    {
        return DB::table('invoice_line_items')
            ->where('class_group_id', $groupId)
            ->whereNotNull('group_cycle')
            ->whereIn('student_id', $studentIds)
            ->groupBy('student_id')
            ->selectRaw('student_id, max(group_cycle) as months, sum(group_minutes) as minutes')
            ->get()
            ->keyBy(fn ($r) => (string) $r->student_id)
            ->all();
    }

    /**
     * The date of the held lesson at which a member's used minutes reached `$minutes`; null when
     * nothing was bought yet (the first month is dated by their start instead) or not reached.
     *
     * @param  Collection<int, object{date:string, minutes:int}>  $held
     */
    private function dateMinutesReached(Collection $held, int $minutes): ?string
    {
        if ($minutes <= 0) {
            return null;
        }

        $sum = 0;
        foreach ($held as $l) {
            $sum += $l->minutes;
            if ($sum >= $minutes) {
                return $l->date;
            }
        }

        return null;
    }

    private function ruleFrom(object $group): ?string
    {
        return ($group->billing_rule_from ?? null) !== null ? Carbon::parse($group->billing_rule_from)->format('Y-m-d') : null;
    }

    /** 480 → "8", 450 → "7.5" — for the line's description. */
    public static function hoursText(int $minutes): string
    {
        return rtrim(rtrim(number_format($minutes / 60, 2, '.', ''), '0'), '.');
    }

    // ── COURSE ───────────────────────────────────────────────────────────────

    /**
     * Raise the course fee for each open membership that has none for its enrolment date.
     *
     * @param  list<string>|null  $studentIds
     */
    public function billCourse(object $group, ?array $studentIds = null): int
    {
        if ($group->billing_mode !== self::COURSE || ! self::priced($group) || ! self::enabledFor((string) $group->academy_id)) {
            return 0;
        }

        $added = 0;
        $months = [];
        foreach ($this->billableMembers($group, $studentIds)->where('status', 'ACTIVE') as $m) {
            $joined = Carbon::parse($m->joined_on);
            $lineId = $this->invoicing->addGroupLine((string) $group->academy_id, (string) $m->student_id, (string) $group->currency, (int) $joined->year, (int) $joined->month, [
                'class_group_id' => (string) $group->id,
                'group_charge' => self::COURSE,
                'group_period' => $joined->format('Y-m-d'),
                'description' => "{$group->name} — course fee",
                'amount_minor' => $m->price_minor !== null ? (int) $m->price_minor : (int) $group->price_minor,
                'session_date' => $joined->format('Y-m-d'),
            ]);
            if ($lineId !== null) {
                $added++;
                $months[$joined->format('Y-m')] = [(int) $joined->year, (int) $joined->month];
            }
        }

        foreach ($months as [$y, $mo]) {
            $this->payroll->syncRevenueShare($group, $y, $mo);
        }

        return $added;
    }

    // ── PER_LESSON ───────────────────────────────────────────────────────────

    /**
     * Bring a lesson's charges in line with its sheet: a line for everyone who came (and for the
     * unexcused absent when the group charges them), none for anyone else. A lesson that is no
     * longer HELD (reverted) loses its lines — refused once their invoice has closed, which rolls
     * the whole sheet change back, exactly as un-billing a private lesson is refused.
     *
     * A group that has since moved off PER_LESSON leaves a held lesson's old lines alone.
     */
    public function syncLessonCharges(object $lesson): void
    {
        $group = DB::table('class_groups')->where('id', $lesson->group_id)->first();
        if ($group === null) {
            return;
        }

        // An hours group: a held lesson uses up its members' hours, and the one that uses the last
        // of someone's month raises their next.
        if ($lesson->status === 'HELD' && self::byHours($group)) {
            $this->billHourMonths($group);
        }

        $existing = DB::table('invoice_line_items')->where('class_group_lesson_id', $lesson->id)->get()->keyBy(fn ($l) => (string) $l->student_id);

        $perLesson = $group->billing_mode === self::PER_LESSON && self::priced($group) && self::enabledFor((string) $group->academy_id);
        if ($lesson->status === 'HELD' && ! $perLesson) {
            return;
        }

        $wanted = [];
        if ($lesson->status === 'HELD') {
            $billable = $group->charge_absent ? ['PRESENT', 'LATE', 'ABSENT'] : ['PRESENT', 'LATE'];
            $rows = DB::table('class_group_attendance as a')
                ->join('students as st', 'st.id', '=', 'a.student_id')
                ->leftJoin('class_group_members as m', function ($j) use ($lesson): void {
                    $j->on('m.student_id', '=', 'a.student_id')->where('m.group_id', '=', $lesson->group_id);
                })
                ->where('a.lesson_id', $lesson->id)
                ->whereIn('a.status', $billable)
                ->whereNotIn('st.status', [StudentStatus::TRIAL, StudentStatus::TRIAL_BOOKED])
                ->orderByDesc('m.joined_on')
                ->get(['a.student_id', 'm.price_minor']);
            foreach ($rows as $r) {
                // Several memberships (left and rejoined): the latest one's price stands.
                $wanted[(string) $r->student_id] ??= $r->price_minor !== null ? (int) $r->price_minor : (int) $group->price_minor;
            }
        }

        $touched = false;
        foreach ($existing as $studentId => $line) {
            if (! array_key_exists($studentId, $wanted)) {
                $this->invoicing->removeGroupLine($line);
                $touched = true;
            }
        }

        $date = Carbon::parse($lesson->occurrence_local_date);
        foreach ($wanted as $studentId => $amount) {
            if ($existing->has($studentId)) {
                continue; // a snapshot: an existing charge keeps its price
            }
            $this->invoicing->addGroupLine((string) $group->academy_id, $studentId, (string) $group->currency, (int) $date->year, (int) $date->month, [
                'class_group_id' => (string) $group->id,
                'class_group_lesson_id' => (string) $lesson->id,
                'group_charge' => 'LESSON',
                'group_period' => $date->format('Y-m-d'),
                'description' => "{$group->name} — lesson {$date->format('Y-m-d')}",
                'amount_minor' => $amount,
                'session_date' => $date->format('Y-m-d'),
            ]);
            $touched = true;
        }

        if ($touched) {
            $this->payroll->syncRevenueShare($group, (int) $date->year, (int) $date->month);
        }
    }

    // ── Entry points the rest of the module calls ────────────────────────────

    /**
     * New members: MONTHLY bills every month from the one they joined in up to this one (a
     * back-dated join owes the months it covers) — or, by hours, their first hour-month (a member
     * moved from another hours group brings their unused minutes); COURSE raises the fee.
     * PER_LESSON waits for sheets.
     *
     * @param  list<string>  $studentIds
     */
    public function onMembersAdded(object $group, array $studentIds, ?string $movedFromGroup = null): void
    {
        if ($group->billing_mode === self::COURSE) {
            $this->billCourse($group, $studentIds);

            return;
        }

        if ($group->billing_mode !== self::MONTHLY) {
            return;
        }

        if (self::byHours($group)) {
            if ($movedFromGroup !== null) {
                foreach ($studentIds as $studentId) {
                    $this->carryHours($movedFromGroup, $group, $studentId);
                }
            }
            $this->billHourMonths($group, $studentIds);

            return;
        }

        $earliest = DB::table('class_group_members')
            ->where('group_id', $group->id)->where('status', 'ACTIVE')
            ->whereIn('student_id', $studentIds)
            ->min('joined_on');
        if ($earliest === null) {
            return;
        }

        foreach ($this->monthsSince((string) $earliest, (string) $group->timezone) as [$y, $m]) {
            $this->billMonth($group, $y, $m, $studentIds, $movedFromGroup);
        }
    }

    /**
     * A member back from a suspension (ClassGroups::resumeAfterSuspension), re-joined today. The
     * months of the pause were never raised (billableMembers skips a suspended family) and stay
     * that way; what is owed from today is raised as for any joiner — except that a month this
     * group already billed them for is not raised twice (the moved-in member's rule, pointed at
     * this same group), and a course fee already paid here is not charged again.
     */
    public function onMemberResumed(object $group, string $studentId): void
    {
        if ($group->billing_mode === self::COURSE) {
            $paid = DB::table('invoice_line_items')
                ->where('class_group_id', $group->id)->where('student_id', $studentId)
                ->where('group_charge', self::COURSE)->whereNull('cancelled_at')
                ->exists();
            if (! $paid) {
                $this->billCourse($group, [$studentId]);
            }

            return;
        }

        if ($group->billing_mode !== self::MONTHLY) {
            return;
        }

        if (self::byHours($group)) {
            // Idempotent: only hours not yet bought raise a month.
            $this->billHourMonths($group, [$studentId]);

            return;
        }

        $joined = DB::table('class_group_members')
            ->where('group_id', $group->id)->where('student_id', $studentId)->where('status', 'ACTIVE')
            ->value('joined_on');
        if ($joined === null) {
            return;
        }
        foreach ($this->monthsSince((string) $joined, (string) $group->timezone) as [$y, $m]) {
            $this->billMonth($group, $y, $m, [$studentId], (string) $group->id);
        }
    }

    /**
     * Pay first let go (RenewalPolicy::release, the nightly run): raise what the hold skipped for
     * these members — from the first month held back, never anything older (a suspension's months
     * stay unbilled) — and hold again wherever an earlier charge is still owed.
     *
     * @param  list<string>  $studentIds
     * @return int lines added
     */
    public function releaseHeld(object $group, array $studentIds): int
    {
        $heldFrom = DB::table('class_group_members')
            ->where('group_id', $group->id)->whereIn('student_id', $studentIds)->where('status', 'ACTIVE')
            ->whereNotNull('renewal_held_from')
            ->pluck('renewal_held_from', 'student_id');
        if ($heldFrom->isEmpty()) {
            return 0;
        }

        // Cleared first: whatever is still owed holds again, and marks itself, as it is billed below.
        DB::table('class_group_members')
            ->where('group_id', $group->id)->whereIn('student_id', $heldFrom->keys()->all())->where('status', 'ACTIVE')
            ->update(['renewal_held_from' => null, 'updated_at' => now()]);

        if (self::byHours($group)) {
            return $this->billHourMonths($group, $heldFrom->keys()->map(fn ($id) => (string) $id)->all());
        }
        if ($group->billing_mode !== self::MONTHLY) {
            return 0;
        }

        $added = 0;
        foreach ($heldFrom as $studentId => $from) {
            foreach ($this->monthsSince((string) $from, (string) $group->timezone) as [$y, $m]) {
                $added += $this->billMonth($group, $y, $m, [(string) $studentId]);
            }
        }

        return $added;
    }

    /**
     * A member's join date was corrected: bill what the new range owes and was never billed (never
     * rewrite). Hours carried in from the group they left were carried on the move, not again.
     */
    public function onJoinDateChanged(object $group, string $studentId, ?string $movedFromGroup): void
    {
        $this->onMembersAdded($group, [$studentId], self::byHours($group) ? null : $movedFromGroup);
    }

    /** The price or the mode changed: bill what is now owed and has not been billed (never rewrite). */
    public function onPricingChanged(object $group): void
    {
        if ($group->billing_mode === self::COURSE) {
            $this->billCourse($group);

            return;
        }

        if (self::byHours($group)) {
            $this->billHourMonths($group);

            return;
        }

        if ($group->billing_mode === self::MONTHLY) {
            $today = Carbon::now($group->timezone);
            $this->billMonth($group, (int) $today->year, (int) $today->month);
        }
    }

    // ── internals ────────────────────────────────────────────────────────────

    /**
     * The group's memberships whose student can be billed: not removed, not a trial.
     *
     * @param  list<string>|null  $studentIds
     * @return Collection<int, object>
     */
    private function billableMembers(object $group, ?array $studentIds)
    {
        return DB::table('class_group_members as m')
            ->join('students as st', 'st.id', '=', 'm.student_id')
            ->leftJoin('guardians as gu', 'gu.id', '=', 'st.guardian_id')
            ->where('m.group_id', $group->id)
            // A trial lesson is charged on its own (GroupTrial), never as a month or hours.
            ->where('m.is_trial', false)
            ->whereNull('st.deleted_at')
            // A suspended family is not billed while it lasts; what was raised before stays.
            ->whereNull('gu.suspended_at')
            ->whereNotIn('st.status', [StudentStatus::TRIAL, StudentStatus::TRIAL_BOOKED])
            ->when($studentIds !== null, fn ($q) => $q->whereIn('m.student_id', $studentIds))
            ->orderBy('m.joined_on')
            ->get(['m.student_id', 'm.joined_on', 'm.left_on', 'm.status', 'm.price_minor', 'm.carried_minutes', 'm.months_per_charge']);
    }

    /** Remember the earliest charge pay-first held back for this member. */
    private function holdFrom(string $groupId, string $studentId, string $date): void
    {
        DB::update(
            "update class_group_members set renewal_held_from = least(coalesce(renewal_held_from, ?::date), ?::date)
              where group_id = ? and student_id = ? and status = 'ACTIVE'",
            [$date, $date, $groupId, $studentId],
        );
    }

    /** Did this member's charge for `$monthStart`'s month buy two calendar months? */
    private function coveredByTwoMonths(string $groupId, string $studentId, string $monthStart): bool
    {
        return DB::table('invoice_line_items as li')
            ->join('invoices as i', 'i.id', '=', 'li.invoice_id')
            ->where('li.class_group_id', $groupId)
            ->where('li.student_id', $studentId)
            ->where('li.group_charge', self::MONTHLY)
            ->whereNull('li.group_cycle')
            ->where('li.group_months', 2)
            ->where('li.group_period', $monthStart)
            ->where('i.status', '<>', 'VOID')
            ->exists();
    }

    private function hasMonthlyLine(string $groupId, string $studentId, string $monthStart): bool
    {
        return DB::table('invoice_line_items')
            ->where('class_group_id', $groupId)
            ->where('student_id', $studentId)
            ->where('group_charge', self::MONTHLY)
            ->where('group_period', $monthStart)
            ->exists();
    }

    /**
     * Every [year, month] from `$from`'s month through this month, at most MAX_BACKFILL_MONTHS.
     *
     * @return list<array{0:int, 1:int}>
     */
    private function monthsSince(string $from, string $timezone): array
    {
        // Calendar months, compared as plain year/month numbers: mixing a UTC date with a Cairo
        // "now" put the 1st of the month after midnight in one and before it in the other.
        $from = Carbon::parse($from);
        $now = Carbon::now($timezone);
        $index = fn (int $y, int $m): int => $y * 12 + ($m - 1);

        $last = $index((int) $now->year, (int) $now->month);
        $first = max($index((int) $from->year, (int) $from->month), $last - (self::MAX_BACKFILL_MONTHS - 1));

        $out = [];
        for ($i = $first; $i <= $last; $i++) {
            $out[] = [intdiv($i, 12), $i % 12 + 1];
        }

        return $out;
    }
}
