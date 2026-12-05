<?php

declare(strict_types=1);

namespace App\Http\Controllers\People;

use App\Http\Controllers\Controller;
use App\Http\Controllers\People\Concerns\InteractsWithPeople;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;

/**
 * The team's salaries on the salaries page (Ahmed 2026-11-30): each employee on a salary or with
 * somewhere to send one, where it is sent, and whether this month's was transferred. An employee's
 * pay is one fixed amount a month (staff.salary_minor), so the month is all a tick needs.
 */
final class StaffSalaryController extends Controller
{
    use InteractsWithPeople;

    /** GET /api/staff-salaries?year=&month= */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('staff.read');
        Gate::authorize('staff.set_salary');
        ['year' => $year, 'month' => $month] = $this->period($request);

        $rows = DB::table('staff as s')
            ->leftJoin('staff_salary_transfers as x', fn ($j) => $j->on('x.staff_id', '=', 's.id')
                ->where('x.period_year', $year)->where('x.period_month', $month))
            ->leftJoin('users as u', 'u.id', '=', 'x.transferred_by')
            ->whereNull('s.deleted_at')
            ->where(fn ($q) => $q->where('s.salary_minor', '>', 0)->orWhereNotNull('s.payout_handle'))
            ->orderBy('s.full_name')
            ->get([
                's.id', 's.full_name', 's.salary_minor', 's.currency', 's.payout_method', 's.payout_handle',
                DB::raw('(select ur.role from user_roles ur where ur.user_id = s.user_id order by ur.created_at limit 1) as login_role'),
                'x.transferred_at', 'x.amount_minor as transferred_minor', 'u.full_name as transferred_by_name',
            ])
            ->map(fn (object $r) => [
                'id' => (string) $r->id,
                'full_name' => (string) $r->full_name,
                'login_role' => $r->login_role,
                'salary_minor' => (int) $r->salary_minor,
                'currency' => $r->currency !== null ? (string) $r->currency : null,
                'payout_method' => $r->payout_method,
                'payout_handle' => $r->payout_handle,
                'transferred_at' => $r->transferred_at,
                'transferred_minor' => $r->transferred_minor !== null ? (int) $r->transferred_minor : null,
                'transferred_by_name' => $r->transferred_by_name,
            ])
            ->values();

        // The month's rewards and deductions, each employee's own.
        $adjustments = DB::table('staff_salary_adjustments as a')
            ->leftJoin('users as au', 'au.id', '=', 'a.created_by')
            ->where('a.period_year', $year)->where('a.period_month', $month)
            ->orderBy('a.created_at')
            ->get(['a.id', 'a.staff_id', 'a.type', 'a.amount_minor', 'a.reason', 'a.created_at', 'au.full_name as created_by_name'])
            ->groupBy('staff_id');

        $rows = $rows->map(function (array $row) use ($adjustments): array {
            $own = $adjustments->get($row['id'], collect());
            $rewards = (int) $own->where('type', 'REWARD')->sum('amount_minor');
            $deductions = (int) $own->where('type', 'DEDUCTION')->sum('amount_minor');

            return $row + [
                'rewards_minor' => $rewards,
                'deductions_minor' => $deductions,
                'net_minor' => $row['salary_minor'] + $rewards - $deductions,
                'adjustments' => $own->map(fn (object $a) => [
                    'id' => (string) $a->id,
                    'type' => (string) $a->type,
                    'amount_minor' => (int) $a->amount_minor,
                    'reason' => (string) $a->reason,
                    'created_at' => $a->created_at,
                    'created_by_name' => $a->created_by_name,
                ])->values()->all(),
            ];
        })->values();

        return response()->json(['year' => $year, 'month' => $month, 'rows' => $rows]);
    }

    /**
     * PATCH /api/staff-salaries/{id}/transfer { year, month, transferred } — tick or untick the month's
     * salary as sent. Ticking keeps what the salary was then, so a raise later reads as a difference.
     */
    public function transfer(Request $request, string $id): JsonResponse
    {
        Gate::authorize('payout.adjust');
        Gate::authorize('staff.set_salary');
        ['year' => $year, 'month' => $month] = $this->period($request);
        $transferred = (bool) $request->validate(['transferred' => ['required', 'boolean']])['transferred'];

        $member = DB::table('staff')->where('id', $id)->whereNull('deleted_at')->first(['id', 'full_name', 'salary_minor', 'currency']);
        if ($member === null) {
            abort(404, 'Staff member not found.');
        }
        $academyId = $this->currentAcademyId();
        $where = ['staff_id' => $id, 'period_year' => $year, 'period_month' => $month];

        if ($transferred) {
            DB::table('staff_salary_transfers')->insertOrIgnore($where + [
                'academy_id' => $academyId,
                'amount_minor' => max(0, $this->netFor($id, $year, $month, (int) $member->salary_minor)),
                'currency' => $member->currency,
                'transferred_at' => now(),
                'transferred_by' => $this->ctx()->userId,
            ]);
        } else {
            DB::table('staff_salary_transfers')->where($where)->delete();
        }

        Audit::log($transferred ? 'staff.salary_transferred' : 'staff.salary_transfer_undone', 'staff', $id, $academyId,
            $this->ctx()->userId, $this->ctx()->role,
            after: ['period' => sprintf('%04d-%02d', $year, $month), 'amount_minor' => (int) $member->salary_minor, 'currency' => $member->currency]);

        return response()->json(['ok' => true, 'transferred' => $transferred]);
    }

    /**
     * POST /api/staff-salaries/{id}/adjustments { year, month, type, amount_minor, reason } — a reward
     * or a deduction on this employee's month.
     */
    public function addAdjustment(Request $request, string $id): JsonResponse
    {
        Gate::authorize('payout.adjust');
        Gate::authorize('staff.set_salary');
        ['year' => $year, 'month' => $month] = $this->period($request);
        $data = $request->validate([
            'type' => ['required', 'in:REWARD,DEDUCTION'],
            'amount_minor' => ['required', 'integer', 'min:1'],
            'reason' => ['required', 'string', 'max:200'],
        ]);

        $member = DB::table('staff')->where('id', $id)->whereNull('deleted_at')->first(['id', 'currency']);
        if ($member === null) {
            abort(404, 'Staff member not found.');
        }
        $academyId = $this->currentAcademyId();
        $adjustmentId = (string) Str::uuid();

        DB::table('staff_salary_adjustments')->insert([
            'id' => $adjustmentId,
            'academy_id' => $academyId,
            'staff_id' => $id,
            'period_year' => $year,
            'period_month' => $month,
            'type' => $data['type'],
            'amount_minor' => (int) $data['amount_minor'],
            'currency' => $member->currency,
            'reason' => trim((string) $data['reason']),
            'created_by' => $this->ctx()->userId,
        ]);

        Audit::log('staff.salary_adjustment_added', 'staff', $id, $academyId, $this->ctx()->userId, $this->ctx()->role,
            after: ['period' => sprintf('%04d-%02d', $year, $month), 'type' => $data['type'], 'amount_minor' => (int) $data['amount_minor'], 'reason' => $data['reason']]);

        return response()->json(['ok' => true, 'id' => $adjustmentId], 201);
    }

    /** DELETE /api/staff-salaries/adjustments/{adjustmentId} */
    public function removeAdjustment(string $adjustmentId): JsonResponse
    {
        Gate::authorize('payout.adjust');
        Gate::authorize('staff.set_salary');

        $row = DB::table('staff_salary_adjustments')->where('id', $adjustmentId)->first();
        if ($row !== null) {
            DB::table('staff_salary_adjustments')->where('id', $adjustmentId)->delete();
            Audit::log('staff.salary_adjustment_removed', 'staff', (string) $row->staff_id, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role,
                before: ['period' => sprintf('%04d-%02d', $row->period_year, $row->period_month), 'type' => $row->type, 'amount_minor' => (int) $row->amount_minor, 'reason' => $row->reason]);
        }

        return response()->json(['ok' => true]);
    }

    /** The month's pay for one employee: salary + rewards − deductions. */
    private function netFor(string $staffId, int $year, int $month, int $salaryMinor): int
    {
        $sums = DB::table('staff_salary_adjustments')
            ->where('staff_id', $staffId)->where('period_year', $year)->where('period_month', $month)
            ->selectRaw("coalesce(sum(amount_minor) filter (where type = 'REWARD'), 0) as rewards, coalesce(sum(amount_minor) filter (where type = 'DEDUCTION'), 0) as deductions")
            ->first();

        return $salaryMinor + (int) $sums->rewards - (int) $sums->deductions;
    }

    /** @return array{year: int, month: int} */
    private function period(Request $request): array
    {
        $data = $request->validate([
            'year' => ['required', 'integer', 'min:2000', 'max:2100'],
            'month' => ['required', 'integer', 'min:1', 'max:12'],
        ]);

        return ['year' => (int) $data['year'], 'month' => (int) $data['month']];
    }
}
