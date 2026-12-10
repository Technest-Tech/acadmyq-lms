import { getRunningExpenses, listStaff } from "@/lib/api";
import type { CurrencyAmount } from "@/lib/dashboard-money";

/**
 * What a month costs the academy besides its teachers: the team's monthly salaries and the running
 * expenses typed on the financial-statistics page. Read here for that page AND the dashboard, so
 * "net profit this month" is one number wherever it is printed. It used to be two: the dashboard
 * took off the teachers alone and showed a profit thousands higher than the statistics page did
 * for the same month (Alrayan, 12-10).
 *
 * Net profit = collected on the month's bills − (teacher salaries + team salaries + expenses).
 */

/** The active team's monthly salaries, per currency, and how many people that is. */
export async function loadTeamSalaries(): Promise<{ amounts: CurrencyAmount[]; count: number }> {
  const r = await listStaff({ pageSize: 500, filter: { status: "active" } });
  // A salary the caller may not read comes back null (staff.set_salary): it is left out, not zeroed.
  const paid = r.rows.filter((m) => m.salary_minor !== null && m.salary_minor > 0 && m.currency);
  return { amounts: paid.map((m) => ({ currency: m.currency as string, minor: m.salary_minor as number })), count: paid.length };
}

/** The month's running expenses, per row. */
export async function loadMonthExpenses(year: number, month: number): Promise<CurrencyAmount[]> {
  const page = await getRunningExpenses(year, month);
  return page.rows.map((e) => ({ currency: e.currency, minor: e.amount_minor }));
}
