import { describe, expect, it } from "vitest";
import { costMonths, costsIn, costSum, countsIn, wagesIn } from "./rules";
import type { CompanyExpense } from "../types";

const expense = (over: Partial<CompanyExpense> = {}): CompanyExpense => ({
  id: "e1",
  title: "Servers",
  scope: null,
  category: "VARIABLE",
  amount_minor: 100_00,
  spent_on: "2026-11-10",
  ended_on: null,
  leads_count: null,
  customers_count: null,
  created_by_name: null,
  ...over,
});

describe("what a month cost", () => {
  it("counts a fixed cost every month until the one it stopped in, and any other once", () => {
    const fixed = expense({ category: "FIXED", ended_on: "2027-01-01" });
    expect(["2026-10", "2026-11", "2026-12", "2027-01"].map((m) => countsIn(fixed, m))).toEqual([false, true, true, false]);
    expect(["2026-10", "2026-11", "2026-12"].map((m) => countsIn(expense(), m))).toEqual([false, true, false]);
  });

  it("shows the company's own costs only over the whole company, and campaigns on their own", () => {
    const rows = [expense(), expense({ id: "e2", scope: "courses" }), expense({ id: "e3", scope: "courses", category: "MARKETING", amount_minor: 50_00 })];
    const ids = (scope: "all" | "courses" | "quran", ads = false) => costsIn(rows, { month: "2026-11", scope, ads }).map((e) => e.id);
    expect(ids("all")).toEqual(["e1", "e2", "e3"]);
    expect(ids("courses")).toEqual(["e2", "e3"]);
    expect(ids("quran")).toEqual([]);
    expect(ids("all", true)).toEqual(["e3"]);
    expect(costSum(rows)).toBe(250_00);
  });

  it("takes salaries as paid, adds who is still to be paid this month, and none without a team", () => {
    const desk = {
      team_mode: true,
      today: "2026-12-23",
      members: [
        { id: "m1", name: "A", role: "SUPPORT" as const, salary_minor: 7000_00, active: true },
        { id: "m2", name: "B", role: "SALES" as const, salary_minor: 5000_00, active: true },
        { id: "m3", name: "C", role: "SALES" as const, salary_minor: 9000_00, active: false },
      ],
      salaries: [
        { id: "s1", member_id: "m1", month: "2026-12-01", amount_minor: 6500_00, paid_at: "2026-12-20T10:00:00Z", paid_by_name: null },
        { id: "s2", member_id: "m3", month: "2026-11-01", amount_minor: 9000_00, paid_at: "2026-11-28T10:00:00Z", paid_by_name: null },
      ],
    };
    expect(wagesIn(desk, "2026-12")).toBe(11_500_00);
    expect(wagesIn(desk, "2026-11")).toBe(9000_00);
    expect(wagesIn({ ...desk, team_mode: false }, "2026-12")).toBe(0);
  });

  it("lists the months from the first cost to today's, over a year's end", () => {
    expect(costMonths([expense({ spent_on: "2026-11-10" })], "2027-01-05")).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect(costMonths([], "2026-12-23")).toEqual(["2026-12"]);
  });
});
