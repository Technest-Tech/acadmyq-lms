import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import type { ProfitMonth } from "@/lib/accounting-api";
import { makeSession, withAuth } from "@/test/auth";
import { AccountingTreasuryHub } from "./accounting-treasury-hub";

/**
 * صرف من الأرباح (Lingo 2026-11-30, `profit_draws`): a tab in the treasury for the academy's owner
 * alone — her month (income, expenses by category, profit and its share, how it was spent) and the
 * draws themselves, recorded, corrected and voided from there.
 */

let params = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => params,
  usePathname: () => "/accounting/treasury",
}));

const api = {
  getTreasury: vi.fn(),
  getProfitMonth: vi.fn(),
  createProfitDraw: vi.fn(),
  updateProfitDraw: vi.fn(),
  voidProfitDraw: vi.fn(),
};
vi.mock("@/lib/accounting-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/accounting-api")>()),
  getTreasury: (...a: unknown[]) => api.getTreasury(...a),
  getProfitMonth: (...a: unknown[]) => api.getProfitMonth(...a),
  createProfitDraw: (...a: unknown[]) => api.createProfitDraw(...a),
  updateProfitDraw: (...a: unknown[]) => api.updateProfitDraw(...a),
  voidProfitDraw: (...a: unknown[]) => api.voidProfitDraw(...a),
}));

const ar = arMessages.accounting;
const PERMS = ["invoice.read", "invoice.mark_paid", "payout.read", "expense.manage", "cashbox.close"];
const session = (role: "ACADEMY_OWNER" | "MANAGER" | "ACCOUNTANT", capabilities = ["invoicing", "accounting", "profit_draws"]) => makeSession(role, { permissions: PERMS, capabilities });

const NOVEMBER: ProfitMonth = {
  month: "2026-11",
  today: "2026-11-30",
  currencies: [{ currency: "EGP", income_minor: 10000000, expenses_minor: 7000000, profit_minor: 3000000, margin_percent: 30, drawn_minor: 2500000, left_minor: 500000 }],
  categories: [
    { name: "رواتب الموظفين", currency: "EGP", amount_minor: 4000000, count: 9 },
    { name: "الإيجار", currency: "EGP", amount_minor: 3000000, count: 1 },
  ],
  draws: [
    { id: "d2", number: "D-000002", drawn_on: "2026-11-26", profit_month: "2026-11", amount_minor: 500000, currency: "EGP", cash_account_id: "w", account: "انستا باي", purpose: "Charity", description: "زكاة", by: "lingo" },
    { id: "d1", number: "D-000001", drawn_on: "2026-11-15", profit_month: "2026-11", amount_minor: 2000000, currency: "EGP", cash_account_id: "w", account: "انستا باي", purpose: "Pr", description: null, by: "lingo" },
  ],
  purposes: [
    { purpose: "Pr", currency: "EGP", amount_minor: 2000000, count: 1 },
    { purpose: "Charity", currency: "EGP", amount_minor: 500000, count: 1 },
  ],
  known_purposes: ["Charity", "Pr", "Surg"],
  accounts: [{ id: "w", name: "انستا باي", kind: "INSTAPAY", currency: "EGP" }],
};

beforeEach(() => {
  params = new URLSearchParams();
  Object.values(api).forEach((f) => f.mockReset());
  api.getTreasury.mockResolvedValue({ today: "2026-11-30", accounts: [], methods: [], unmapped_methods: [], month: { currencies: [] }, categories: [], can_manage: true, can_close: true, sees_salaries: true });
  api.getProfitMonth.mockResolvedValue(NOVEMBER);
  api.createProfitDraw.mockResolvedValue({ id: "d3", number: "D-000003" });
  api.updateProfitDraw.mockResolvedValue({ ok: true, changed: ["amount_minor"] });
  api.voidProfitDraw.mockResolvedValue({ ok: true });
});

describe("صرف من الأرباح", () => {
  it("shows the owner her month: income, expenses, profit and its share, and how the profit was spent", async () => {
    params = new URLSearchParams("tab=profits");
    render(withAuth(session("ACADEMY_OWNER"), <AccountingTreasuryHub />));

    expect(await screen.findByTestId("profit-draws")).toBeTruthy();
    expect(screen.getByTestId("treasury-tab-profits").textContent).toContain(ar.hub.treasury.tabs.profits);
    await waitFor(() => expect(screen.getByTestId("profit-profit").textContent).toContain("٣٠٬٠٠٠"));
    expect(screen.getByTestId("profit-profit").textContent).toContain("٣٠");
    expect(screen.getByTestId("profit-income").textContent).toContain("١٠٠٬٠٠٠");
    expect(screen.getByTestId("profit-left").textContent).toContain("٥٬٠٠٠");
    expect(within(screen.getByTestId("profit-categories")).getByText("الإيجار")).toBeTruthy();
    const list = screen.getByTestId("profit-draws-list");
    expect(within(list).getByText("زكاة")).toBeTruthy();
    expect(screen.getByTestId("profit-draw-d1").textContent).toContain("Pr");
    // No summary chips over the list (Lingo 2026-12-01: "ميظهروش هنا خالص").
    expect(within(list).queryByText(/مرة/)).toBeNull();

    // Each figure from the ones before it, in her numbers.
    expect(screen.getByTestId("profit-explain-profit").textContent).toMatch(/١٠٠٬٠٠٠.*٧٠٬٠٠٠.*٣٠٬٠٠٠/);
    expect(screen.getByTestId("profit-explain-left").textContent).toMatch(/٣٠٬٠٠٠.*٢٥٬٠٠٠.*٥٬٠٠٠/);
    expect(screen.getByTestId("profit-explain").textContent).toContain("رواتب الموظفين");
    expect(screen.queryByTestId("profit-explain-loss")).toBeNull();
    expect(screen.queryByTestId("profit-explain-overdrawn")).toBeNull();
  });

  it("says why when the month is below zero and more was drawn than it earned (Lingo's November)", async () => {
    api.getProfitMonth.mockResolvedValue({
      ...NOVEMBER,
      currencies: [{ currency: "EGP", income_minor: 21836080, expenses_minor: 25350020, profit_minor: -3513940, margin_percent: -16.1, drawn_minor: 13248900, left_minor: -16762840 }],
    });
    params = new URLSearchParams("tab=profits");
    render(withAuth(session("ACADEMY_OWNER"), <AccountingTreasuryHub />));

    expect(await screen.findByTestId("profit-explain-loss")).toBeTruthy();
    expect(screen.getByTestId("profit-explain-profit").textContent).toMatch(/٢١٨٬٣٦٠٫٨٠.*٢٥٣٬٥٠٠٫٢٠.*٣٥٬١٣٩٫٤٠/);
    expect(screen.getByTestId("profit-explain-left").textContent).toMatch(/٣٥٬١٣٩٫٤٠.*١٣٢٬٤٨٩.*١٦٧٬٦٢٨٫٤٠/);
    // The shortfall named as a positive amount: it came out of the accounts' balance.
    expect(screen.getByTestId("profit-explain-overdrawn").textContent).toContain("١٦٧٬٦٢٨٫٤٠");
  });

  it("turns the month into her end-of-month report, printed on its own", async () => {
    params = new URLSearchParams("tab=profits");
    const user = userEvent.setup();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    render(withAuth(session("ACADEMY_OWNER"), <AccountingTreasuryHub />));

    await user.click(await screen.findByTestId("profit-report-open"));
    const sheet = screen.getByTestId("profit-report");
    expect(sheet.hasAttribute("data-print-area")).toBe(true);
    expect(document.body.classList.contains("print-isolate")).toBe(true);
    expect(within(sheet).getByRole("heading", { level: 2 }).textContent).toContain(ar.profit.report.title.split(" {")[0]!);
    expect(screen.getByTestId("report-income").textContent).toContain("١٠٠٬٠٠٠");
    expect(within(sheet).getByText("الإيجار")).toBeTruthy();
    expect(screen.getByTestId("report-expenses").textContent).toContain("٧٠٬٠٠٠");
    expect(screen.getByTestId("report-profit").textContent).toContain("٣٠٬٠٠٠");
    expect(screen.getByTestId("report-margin").textContent).toContain("٣٠");
    expect(screen.getByTestId("report-drawn").textContent).toContain("٢٥٬٠٠٠");
    expect(screen.getByTestId("report-left").textContent).toContain("٥٬٠٠٠");
    expect(within(sheet).getByText(/زكاة/)).toBeTruthy();

    await user.click(screen.getByTestId("profit-report-print"));
    expect(print).toHaveBeenCalled();

    await user.click(screen.getByTestId("profit-report-back"));
    expect(await screen.findByTestId("profit-draws")).toBeTruthy();
    expect(document.body.classList.contains("print-isolate")).toBe(false);
  });

  it("records a draw against the month, picking what it was for from before", async () => {
    params = new URLSearchParams("tab=profits");
    const user = userEvent.setup();
    render(withAuth(session("ACADEMY_OWNER"), <AccountingTreasuryHub />));

    await user.click(await screen.findByTestId("profit-add"));
    await user.type(screen.getByTestId("profit-amount"), "1500");
    await user.click(screen.getByRole("button", { name: "Surg" }));
    await user.click(screen.getByTestId("profit-save"));

    await waitFor(() =>
      expect(api.createProfitDraw).toHaveBeenCalledWith(expect.objectContaining({ cash_account_id: "w", amount_minor: 150000, purpose: "Surg", profit_month: expect.stringMatching(/^\d{4}-\d{2}$/) })),
    );
    await waitFor(() => expect(api.getProfitMonth).toHaveBeenCalledTimes(2));
  });

  it("corrects and voids a draw", async () => {
    params = new URLSearchParams("tab=profits");
    const user = userEvent.setup();
    render(withAuth(session("ACADEMY_OWNER"), <AccountingTreasuryHub />));

    await user.click(await screen.findByTestId("profit-edit-d1"));
    const amount = screen.getByTestId("profit-amount");
    await user.clear(amount);
    await user.type(amount, "1800");
    await user.click(screen.getByTestId("profit-save"));
    await waitFor(() => expect(api.updateProfitDraw).toHaveBeenCalledWith("d1", expect.objectContaining({ amount_minor: 180000, purpose: "Pr", profit_month: "2026-11" })));

    await user.click(await screen.findByTestId("profit-void-d2"));
    expect(screen.getByTestId("profit-void-confirm")).toBeDisabled();
    await user.type(screen.getByTestId("profit-void-reason"), "typed twice");
    await user.click(screen.getByTestId("profit-void-confirm"));
    await waitFor(() => expect(api.voidProfitDraw).toHaveBeenCalledWith("d2", "typed twice"));
  });

  it("is no tab at all for anyone but the owner, nor for an owner without the switch — even from a link", async () => {
    for (const s of [session("MANAGER"), session("ACCOUNTANT"), session("ACADEMY_OWNER", ["invoicing", "accounting"])]) {
      params = new URLSearchParams("tab=profits");
      const { unmount } = render(withAuth(s, <AccountingTreasuryHub />));
      expect(await screen.findByTestId("accounting-treasury")).toBeTruthy();
      expect(screen.queryByTestId("treasury-tab-profits")).toBeNull();
      expect(screen.queryByTestId("profit-draws")).toBeNull();
      unmount();
    }
    expect(api.getProfitMonth).not.toHaveBeenCalled();
  });
});
