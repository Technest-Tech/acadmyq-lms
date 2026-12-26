<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\CentreBooks;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The same money on two bills. A family pays on a bill the desk typed by hand, then the package
 * raises its own bill for the same block: marked paid as well, the month's income counts the money
 * twice (six December bills at one academy, found by hand). This finds the other bill at the two
 * moments the desk can still stop it: opening the package, and recording the payment.
 *
 * It only ever points: the desk decides whether it is the same money
 * ({@see LessonPackages::linkHandMadeBill()}). A curriculum centre has its own books and is left out.
 */
final class PackageBillTwins
{
    /** Opening a package: hand-made bills raised this many days back may be its money. */
    public const OPEN_DAYS = 45;

    /** Recording a payment: how far before the package's bill a hand-made one may have been raised. */
    private const BEFORE_DAYS = 21;

    private const UNPAID = ['OPEN', 'CLOSED', 'PARTIALLY_PAID'];

    public function __construct(private readonly LessonPackages $packages) {}

    /**
     * The hand-made bills to ask about before a package opens for this student.
     *
     * @return Collection<int, object> as {@see LessonPackages::firstPackageMatches()}
     */
    public function beforeOpening(string $studentId): Collection
    {
        $student = $this->student($studentId);
        if ($student === null || CentreBooks::enabledFor((string) $student->academy_id)) {
            return collect();
        }

        return $this->handMade($student, null, now()->subDays(self::OPEN_DAYS)->toIso8601String());
    }

    /**
     * For each of these bills, the other bill that may hold the same money.
     *
     * @param  list<string>  $invoiceIds
     * @return list<array<string, mixed>>
     */
    public function forBills(array $invoiceIds): array
    {
        $out = [];
        $bills = DB::table('invoices')->whereIn('id', $invoiceIds)->get(['id', 'academy_id', 'hand_made', 'student_id', 'guardian_id', 'payer_name', 'currency', 'total_minor', 'amount_paid_minor', 'status', 'created_at']);
        foreach ($bills as $bill) {
            if (CentreBooks::enabledFor((string) $bill->academy_id)) {
                return [];
            }
            $package = DB::table('lesson_packages')->where('invoice_id', $bill->id)->orderByDesc('sequence_no')->first(['id', 'student_id', 'sequence_no', 'label', 'invoice_id']);
            if ($package !== null) {
                array_push($out, ...$this->handMadeBeside($bill, $package));
            } elseif ((bool) $bill->hand_made) {
                array_push($out, ...$this->packagesBeside($bill));
            }
        }

        return $out;
    }

    /**
     * Recording on a package's bill: the hand-made bills raised around it.
     *
     * @return list<array<string, mixed>>
     */
    private function handMadeBeside(object $bill, object $package): array
    {
        $student = $this->student((string) $package->student_id);
        // A bill that was itself hand-made is this package's by choice: nothing to ask again.
        if ($student === null || (bool) $bill->hand_made) {
            return [];
        }
        $since = DB::selectOne('select (cast(? as timestamptz) - make_interval(days => ?))::text as v', [$bill->created_at, self::BEFORE_DAYS])->v;

        return $this->handMade($student, trim((string) $bill->currency), $since)
            ->take(3)
            ->map(fn (object $hand): array => $this->pair($bill, $package, $student, $hand, askedOnPackage: true))
            ->values()->all();
    }

    /**
     * Recording on a hand-made bill: the same person's package bills still waiting, or paid lately
     * for the very same amount.
     *
     * @return list<array<string, mixed>>
     */
    private function packagesBeside(object $bill): array
    {
        $key = LessonPackages::nameKeySql('?');
        $rows = DB::table('lesson_packages as p')
            ->join('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->join('students as s', 's.id', '=', 'p.student_id')
            ->leftJoin('guardians as g', 'g.id', '=', 's.guardian_id')
            ->where('p.status', '!=', 'CANCELLED')
            ->where('i.id', '!=', $bill->id)
            ->where('i.hand_made', false)
            ->whereRaw('trim(i.currency) = ?', [trim((string) $bill->currency)])
            ->where(fn ($who) => match (true) {
                $bill->student_id !== null => $who->where('s.id', $bill->student_id),
                $bill->guardian_id !== null => $who->where('s.guardian_id', $bill->guardian_id),
                default => $who
                    ->whereRaw(LessonPackages::nameKeySql('s.full_name')." = {$key}", [(string) $bill->payer_name])
                    ->orWhereRaw(LessonPackages::nameKeySql('g.full_name')." = {$key}", [(string) $bill->payer_name]),
            })
            ->where(fn ($q) => $q
                ->where(fn ($due) => $due->whereIn('i.status', self::UNPAID)->whereRaw('i.total_minor > i.amount_paid_minor'))
                ->orWhere(fn ($paid) => $paid->where('i.status', 'PAID')->where('i.total_minor', (int) $bill->total_minor)
                    ->where('i.paid_at', '>=', now()->subDays(self::BEFORE_DAYS)->toIso8601String())))
            ->orderByRaw('(i.total_minor = ?) desc', [(int) $bill->total_minor])
            ->orderByDesc('p.sequence_no')
            ->limit(3)
            ->get(['p.id', 'p.student_id', 'p.sequence_no', 'p.label', 'p.invoice_id', 's.full_name', 's.guardian_id', 's.academy_id',
                'i.total_minor', 'i.amount_paid_minor', 'i.currency', 'i.status as invoice_status']);

        // The hand-made bill as the package would take it: tied to nobody else.
        return $rows->map(function (object $row) use ($bill): array {
            $student = (object) ['id' => $row->student_id, 'full_name' => $row->full_name, 'guardian_id' => $row->guardian_id, 'academy_id' => $row->academy_id];
            $own = (object) ['id' => $row->invoice_id, 'total_minor' => $row->total_minor, 'amount_paid_minor' => $row->amount_paid_minor, 'currency' => $row->currency, 'status' => $row->invoice_status];

            return $this->pair($own, $row, $student, $bill, askedOnPackage: false);
        })->values()->all();
    }

    /** One possible duplicate: the package's own bill beside the hand-made one. */
    private function pair(object $own, object $package, object $student, object $hand, bool $askedOnPackage): array
    {
        $other = $askedOnPackage ? $hand : $own;

        return [
            'invoice_id' => (string) ($askedOnPackage ? $own->id : $hand->id),
            'asked_on' => $askedOnPackage ? 'PACKAGE' : 'HAND_MADE',
            'package' => [
                'id' => (string) $package->id,
                'no' => (int) $package->sequence_no,
                'label' => (string) $package->label,
                'student_name' => (string) $student->full_name,
                'invoice_id' => (string) $own->id,
                'total_minor' => (int) $own->total_minor,
                'amount_paid_minor' => (int) $own->amount_paid_minor,
            ],
            'hand_made' => [
                'id' => (string) $hand->id,
                'description' => $hand->description ?? null,
                'total_minor' => (int) $hand->total_minor,
                'amount_paid_minor' => (int) $hand->amount_paid_minor,
                'raised_on' => substr((string) $hand->created_at, 0, 10),
            ],
            'currency' => trim((string) $own->currency),
            // The other bill already holds exactly this money: recording again needs a second thought.
            'already_paid' => (int) $other->amount_paid_minor >= (int) $other->total_minor
                && (int) $hand->total_minor === (int) $own->total_minor,
            'can_link' => (int) $own->amount_paid_minor === 0
                && in_array((string) $own->status, self::UNPAID, true)
                && ! LessonPackages::billCarriesOthers((string) $own->id, (string) $package->id)
                && $this->packages->firstPackageBills((string) $student->academy_id, $student->guardian_id !== null ? (string) $student->guardian_id : null, (string) $student->id)
                    ->where('inv.id', $hand->id)->exists(),
        ];
    }

    /** @return Collection<int, object> */
    private function handMade(object $student, ?string $currency, string $since): Collection
    {
        return $this->packages->firstPackageMatches(
            (string) $student->academy_id,
            $student->guardian_id !== null ? (string) $student->guardian_id : null,
            [(string) $student->full_name, (string) ($student->guardian_name ?? '')],
            $currency,
            (string) $student->id,
            $since,
        );
    }

    private function student(string $studentId): ?object
    {
        return DB::table('students as s')->leftJoin('guardians as g', 'g.id', '=', 's.guardian_id')->where('s.id', $studentId)
            ->first(['s.id', 's.academy_id', 's.guardian_id', 's.full_name', 'g.full_name as guardian_name']);
    }
}
