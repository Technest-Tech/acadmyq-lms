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
                'amount_minor' => (int) $member->salary_minor,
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
