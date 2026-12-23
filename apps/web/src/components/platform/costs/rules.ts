import type { CompanyDesk, CompanyExpense } from "../types";
import type { Scope } from "../scope";

/** What the company spent, by the month. A month is "YYYY-MM"; the money is EGP. */

/** A fixed cost counts every month from its first until the one it was stopped in; any other, once. */
export function countsIn(expense: CompanyExpense, month: string): boolean {
  const from = expense.spent_on.slice(0, 7);
  if (expense.category !== "FIXED") return from === month;
  return from <= month && (expense.ended_on === null || expense.ended_on.slice(0, 7) > month);
}

export interface CostFilter {
  month: string;
  scope: Scope;
  /** Campaigns only; otherwise everything, campaigns included. */
  ads: boolean;
}

/** The lines of one month in one scope: what is the whole company's shows only there, never split by a guess. */
export function costsIn(expenses: readonly CompanyExpense[], { month, scope, ads }: CostFilter): CompanyExpense[] {
  return expenses.filter((e) => countsIn(e, month) && (scope === "all" || e.scope === scope) && (!ads || e.category === "MARKETING"));
}

export const costSum = (rows: readonly CompanyExpense[]) => rows.reduce((sum, e) => sum + e.amount_minor, 0);

/**
 * The salaries of a month: what was paid for it, and in the month we are in also what is still to be paid.
 * One person running everything has no payroll.
 */
export function wagesIn(desk: Pick<CompanyDesk, "team_mode" | "today" | "members" | "salaries">, month: string): number {
  if (!desk.team_mode) return 0;
  const paid = desk.salaries.filter((s) => s.month.startsWith(month));
  const settled = new Set(paid.map((s) => s.member_id));
  const waiting = month === desk.today.slice(0, 7) ? desk.members.filter((m) => m.active && !settled.has(m.id)) : [];
  return paid.reduce((sum, s) => sum + s.amount_minor, 0) + waiting.reduce((sum, m) => sum + m.salary_minor, 0);
}

/** Every month worth opening, the latest first: from the first cost written to the one we are in. */
export function costMonths(expenses: readonly CompanyExpense[], today: string): string[] {
  const last = today.slice(0, 7);
  const first = expenses.reduce((min, e) => (e.spent_on.slice(0, 7) < min ? e.spent_on.slice(0, 7) : min), last);
  const months: string[] = [];
  let [year, month] = last.split("-").map(Number) as [number, number];
  // A date typed years back must not make a list of hundreds.
  for (let key = last; key >= first && months.length < 36; ) {
    months.push(key);
    month -= 1;
    if (month === 0) [year, month] = [year - 1, 12];
    key = `${year}-${String(month).padStart(2, "0")}`;
  }
  return months;
}
