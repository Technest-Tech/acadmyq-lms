<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Support\Audit;
use App\Support\LeadWork;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The sales commission: a fixed amount per lead, set per section, earned by the rep who confirms
 * the lead's payment. Each one is also a reward on that rep's salary for the month, so the payroll
 * page adds it up without anybody typing it.
 */
final class LeadCommissions
{
    /** What one confirmed lead of this section pays its rep, in minor units; 0 = no commission. */
    public static function rateFor(string $academyId, ?string $department): int
    {
        if ($department !== null) {
            foreach (LeadWork::departments($academyId) as $section) {
                if ($section['code'] === $department && $section['commission_minor'] !== null) {
                    return $section['commission_minor'];
                }
            }
        }

        return (int) (DB::table('crm_settings')->where('academy_id', $academyId)->value('commission_minor') ?? 0);
    }

    /**
     * The rep confirmed this lead's payment. Once per lead: a payment confirmed again after a
     * correction earns nothing new. A manager's own confirmation earns nothing.
     */
    public static function earn(object $lead, string $userId, string $role, Carbon $now): void
    {
        $academyId = (string) $lead->academy_id;
        if (in_array($role, LeadWork::MANAGERS, true)) {
            return;
        }
        $amount = self::rateFor($academyId, $lead->department ?? null);
        if ($amount <= 0 || DB::table('crm_commissions')->where('lead_id', $lead->id)->whereNull('voided_at')->exists()) {
            return;
        }

        $staff = DB::table('staff')->where('user_id', $userId)->whereNull('deleted_at')->first(['id', 'currency']);
        $currency = strtoupper((string) ($staff->currency ?? DB::table('academies')->where('id', $academyId)->value('default_currency') ?? 'EGP'));
        $adjustmentId = null;
        if ($staff !== null) {
            $adjustmentId = (string) Str::uuid();
            DB::table('staff_salary_adjustments')->insert([
                'id' => $adjustmentId,
                'academy_id' => $academyId,
                'staff_id' => $staff->id,
                'period_year' => $now->year,
                'period_month' => $now->month,
                'type' => 'REWARD',
                'amount_minor' => $amount,
                'currency' => $currency,
                'reason' => mb_substr('عمولة عميل: '.$lead->full_name, 0, 200),
                'created_by' => $userId,
            ]);
        }

        $id = (string) Str::uuid();
        DB::table('crm_commissions')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'lead_id' => $lead->id,
            'user_id' => $userId,
            'department' => $lead->department ?? null,
            'amount_minor' => $amount,
            'currency' => $currency,
            'earned_at' => $now->toIso8601String(),
            'period_year' => $now->year,
            'period_month' => $now->month,
            'adjustment_id' => $adjustmentId,
        ]);
        Audit::log('crm_commission.earned', 'crm_lead', (string) $lead->id, $academyId, $userId, $role, after: [
            'commission_id' => $id, 'amount_minor' => $amount, 'currency' => $currency, 'on_salary' => $adjustmentId !== null,
        ]);
    }

    /** The payment behind it was a mistake: the lead's commission goes back, if there is one. */
    public static function voidFor(string $leadId, string $academyId, string $actorId, string $role): void
    {
        $id = DB::table('crm_commissions')->where('lead_id', $leadId)->whereNull('voided_at')->value('id');
        if ($id !== null) {
            self::void((string) $id, $academyId, $actorId, $role);
        }
    }

    /** A manager takes a commission back; its reward leaves the salary with it. */
    public static function void(string $id, string $academyId, string $actorId, string $role): bool
    {
        $row = DB::table('crm_commissions')->where('id', $id)->whereNull('voided_at')->lockForUpdate()->first();
        if ($row === null) {
            return false;
        }
        DB::table('crm_commissions')->where('id', $id)->update(['voided_at' => now(), 'voided_by' => $actorId, 'adjustment_id' => null]);
        if ($row->adjustment_id !== null) {
            DB::table('staff_salary_adjustments')->where('id', $row->adjustment_id)->delete();
        }
        Audit::log('crm_commission.voided', 'crm_lead', (string) $row->lead_id, $academyId, $actorId, $role, before: [
            'commission_id' => $id, 'amount_minor' => (int) $row->amount_minor, 'currency' => $row->currency, 'user_id' => $row->user_id,
        ]);

        return true;
    }

    /**
     * A month's commissions: each rep's total and the leads behind it. `$onlyUserId` keeps it to
     * one rep's own.
     *
     * @return array{totals: list<array<string,mixed>>, rows: list<array<string,mixed>>}
     */
    public static function report(int $year, int $month, ?string $onlyUserId): array
    {
        $rows = DB::table('crm_commissions as c')
            ->join('crm_leads as l', 'l.id', '=', 'c.lead_id')
            ->join('users as u', 'u.id', '=', 'c.user_id')
            ->where('c.period_year', $year)->where('c.period_month', $month)->whereNull('c.voided_at')
            ->when($onlyUserId !== null, fn ($q) => $q->where('c.user_id', $onlyUserId))
            ->orderByDesc('c.earned_at')
            ->get(['c.id', 'c.lead_id', 'l.full_name as lead_name', 'c.user_id', 'u.full_name as rep_name', 'c.department',
                'c.amount_minor', 'c.currency', 'c.earned_at', 'c.adjustment_id']);

        $totals = [];
        $list = [];
        foreach ($rows as $r) {
            $key = $r->user_id.':'.$r->currency;
            $totals[$key] ??= ['user_id' => (string) $r->user_id, 'rep_name' => (string) $r->rep_name, 'currency' => (string) $r->currency, 'leads' => 0, 'amount_minor' => 0];
            $totals[$key]['leads']++;
            $totals[$key]['amount_minor'] += (int) $r->amount_minor;
            $list[] = [
                'id' => (string) $r->id, 'lead_id' => (string) $r->lead_id, 'lead_name' => (string) $r->lead_name,
                'user_id' => (string) $r->user_id, 'rep_name' => (string) $r->rep_name, 'department' => $r->department,
                'amount_minor' => (int) $r->amount_minor, 'currency' => (string) $r->currency, 'earned_at' => (string) $r->earned_at,
                'on_salary' => $r->adjustment_id !== null,
            ];
        }
        usort($totals, fn (array $a, array $b): int => $b['amount_minor'] <=> $a['amount_minor']);

        return ['totals' => array_values($totals), 'rows' => $list];
    }
}
