import type { CompanyDesk, CompanyMember, CompanySalary } from "../types";

/** Two people with one name cannot be told apart in a list of tasks: the server refuses it too, in its own words. */
export const isTaken = (members: readonly CompanyMember[], name: string, except?: string) =>
  members.some((one) => one.id !== except && one.name.trim().toLowerCase() === name.trim().toLowerCase());

const before = (month: string) => {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, "0")}`;
};

/** The months whose salaries can be opened, the latest first: this one, the one before (paid after it ended), and back to the first paid. */
export function payMonths(desk: Pick<CompanyDesk, "today" | "salaries">): string[] {
  const now = desk.today.slice(0, 7);
  const first = desk.salaries.reduce((min, salary) => (salary.month.slice(0, 7) < min ? salary.month.slice(0, 7) : min), before(now));
  const months = [now];
  while (months.length < 36 && months.at(-1)! > first) months.push(before(months.at(-1)!));
  return months;
}

export interface PayRow {
  member: CompanyMember;
  /** What was paid for that month, at what the salary was then; null while it is not. */
  paid: CompanySalary | null;
  amount: number;
}

/** Everybody this month, and in a month gone by whoever was paid or still works here. */
export function payRows(desk: Pick<CompanyDesk, "today" | "members" | "salaries">, month: string): PayRow[] {
  const now = desk.today.slice(0, 7);
  return desk.members
    .map((member) => {
      const paid = desk.salaries.find((salary) => salary.member_id === member.id && salary.month.startsWith(month)) ?? null;
      return { member, paid, amount: paid?.amount_minor ?? member.salary_minor };
    })
    .filter(({ member, paid }) => month === now || paid !== null || member.active);
}
