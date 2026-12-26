import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InvoiceSummary, ProfitSummary, RunningExpense, RunningExpensesPage } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { makeSession, withAuth } from "@/test/auth";
import { FinancialStatisticsScreen } from "./screen";

const api = {
  getInvoiceSummary: vi.fn(),
  getProfitSummary: vi.fn(),
  listStaff: vi.fn(),
  getRunningExpenses: vi.fn(),
  createRunningExpense: vi.fn(),
  updateRunningExpense: vi.fn(),
  deleteRunningExpense: vi.fn(),
  rates: vi.fn(),
  getInvoiceCurrencyBreakdown: vi.fn(),
};
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    // lib/dashboard-money reads today's rates through apiFetch.
    apiFetch: async (path: string, init?: RequestInit) => (path === "/api/dashboard/exchange-rates" ? api.rates() : actual.apiFetch(path, init)),
    getInvoiceSummary: (q?: unknown) => api.getInvoiceSummary(q),
    getInvoiceCurrencyBreakdown: (c: string, y: number, m: number) => api.getInvoiceCurrencyBreakdown(c, y, m),
    getProfitSummary: (y: number, m: number) => api.getProfitSummary(y, m),
    listStaff: (q: unknown) => api.listStaff(q),
    getRunningExpenses: (y: number, m: number) => api.getRunningExpenses(y, m),
    createRunningExpense: (input: unknown) => api.createRunningExpense(input),
    updateRunningExpense: (id: string, patch: unknown) => api.updateRunningExpense(id, patch),
    deleteRunningExpense: (id: string) => api.deleteRunningExpense(id),
  };
});
// December 2026 on the academy's clock, whatever the machine says.
vi.mock("@/lib/academy-clock", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/academy-clock")>()),
  academyToday: () => "2026-12-08",
}));

const egp = (minor: number) => formatMoney({ amount: minor, currency: "EGP" }, "ar");
const whole = (minor: number, currency: string) => formatMoney({ amount: minor, currency }, "ar", { trimZeroDecimals: true });
// The raw text: toHaveTextContent folds the non-breaking space Intl puts between figure and currency.
const text = (el: HTMLElement) => el.textContent ?? "";

function bills(money: InvoiceSummary["money"]): InvoiceSummary {
  return { counts: { all: 4, OPEN: 1, CLOSED: 1, PAID: 2, PARTIALLY_PAID: 0, owing: 2 }, money };
}
function bucket(currency: string, billed: number, collected: number, due: number): InvoiceSummary["money"][number] {
  return { currency, billed_minor: billed, collected_minor: collected, outstanding_minor: due, due_minor: due } as InvoiceSummary["money"][number];
}
function expense(over: Partial<RunningExpense>): RunningExpense {
  return { id: "e1", spent_on: "2026-12-03", category: "ADS", title: "حملة فيسبوك", amount_minor: 100000, currency: "EGP", note: null, by: "Ahmed", ...over };
}
function page(rows: RunningExpense[], month = 12): RunningExpensesPage {
  const total = rows.reduce((sum, r) => sum + r.amount_minor, 0);
  return { year: 2026, month, default_currency: "EGP", rows, by_month: total > 0 ? [{ month, currency: "EGP", total_minor: total }] : [] };
}

const PERMS = ["invoice.read", "finance.overview", "payout.read", "staff.read", "staff.set_salary"];
const owner = makeSession("ACADEMY_OWNER", { capabilities: ["financial_statistics", "payroll", "staff"], permissions: [...PERMS, "finance.expenses"] });

describe("FinancialStatisticsScreen (rebuilt 2026-12-08)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // December: 10,000 invoiced, 8,000 collected. To date students owe 5,000.
    api.getInvoiceSummary.mockImplementation(async (q?: { period_month?: string }) =>
      q?.period_month ? bills([bucket("EGP", 1000000, 800000, 200000)]) : bills([bucket("EGP", 4000000, 3500000, 500000)]),
    );
    // Teachers: 3,000 in December, nothing in other months.
    api.getProfitSummary.mockImplementation(
      async (year: number, month: number): Promise<ProfitSummary> => ({
        year,
        month,
        rows: month === 12 ? [{ currency: "EGP", revenue_minor: 800000, payouts_minor: 300000, profit_minor: 500000 }] : [],
      }),
    );
    // Team: one employee on 1,500 a month (and one with no salary, who is not counted).
    api.listStaff.mockResolvedValue({ rows: [{ id: "s1", salary_minor: 150000, currency: "EGP" }, { id: "s2", salary_minor: null, currency: null }], total: 2, page: 1, pageSize: 500 });
    api.getRunningExpenses.mockResolvedValue(page([expense({}), expense({ id: "e2", title: "Zoom", category: "TOOLS", amount_minor: 50000, spent_on: "2026-12-01" })]));
    api.createRunningExpense.mockResolvedValue({ id: "e9" });
    api.updateRunningExpense.mockResolvedValue({ id: "e1" });
    api.deleteRunningExpense.mockResolvedValue({ id: "e1" });
    api.rates.mockResolvedValue({ home: "EGP", available: true, rates: [{ currency: "USD", to_home: 50 }] });
  });

  it("prints bills under typed names on a line of their own, not in what students owe to date", async () => {
    api.getInvoiceSummary.mockImplementation(async (q?: { period_month?: string }) =>
      bills([q?.period_month ? bucket("EGP", 1000000, 800000, 200000) : { ...bucket("EGP", 4000000, 3500000, 500000), due_unregistered_minor: 340000 }]),
    );
    render(withAuth(owner, <FinancialStatisticsScreen />));
    expect(text(await screen.findByTestId("line-due-all"))).toContain(egp(160000));
    expect(text(screen.getByTestId("line-due-typed"))).toContain(egp(340000));
  });

  it("works the month out once: collected − teachers − team − expenses", async () => {
    render(withAuth(owner, <FinancialStatisticsScreen />));

    const card = await screen.findByTestId("currency-card-EGP");
    expect(text(card)).toContain(whole(800000, "EGP"));
    expect(text(card)).toContain(whole(1000000, "EGP"));
    // All of it is already in the academy's currency: nothing to convert.
    expect(screen.queryByTestId("currency-converted")).toBeNull();
    // 3,000 teachers + 1,500 team.
    expect(text(screen.getByTestId("stat-salaries"))).toContain(egp(450000));
    expect(text(screen.getByTestId("stat-expenses"))).toContain(egp(150000));
    // 8,000 − 3,000 − 1,500 − 1,500 = 2,000: the card and the statement say the same.
    expect(text(screen.getByTestId("stat-net"))).toContain(egp(200000));
    expect(text(screen.getByTestId("line-net"))).toContain(egp(200000));
    expect(text(screen.getByTestId("line-teachers"))).toContain(egp(300000));
    expect(text(screen.getByTestId("line-team"))).toContain(egp(150000));
    expect(text(screen.getByTestId("line-expenses"))).toContain(egp(150000));

    expect(text(screen.getByTestId("line-billed"))).toContain(egp(1000000));
    expect(text(screen.getByTestId("line-remaining"))).toContain(egp(200000));
    expect(text(screen.getByTestId("line-due-all"))).toContain(egp(500000));
    expect(screen.queryByTestId("line-due-typed")).toBeNull();
    expect(api.getRunningExpenses).toHaveBeenCalledWith(2026, 12);
  });

  it("leads with each currency's own total, the converted one a quieter card after them", async () => {
    api.getInvoiceSummary.mockImplementation(async (q?: { period_month?: string }) =>
      q?.period_month ? bills([bucket("EGP", 500000, 400000, 100000), bucket("USD", 12000, 10000, 2000), bucket("SAR", 7000, 0, 7000)]) : bills([]),
    );
    render(withAuth(owner, <FinancialStatisticsScreen />));

    // 100 USD × 50 = 5,000 EGP is worth more than 4,000 EGP, and SAR has brought nothing in yet.
    const cards = within(await screen.findByTestId("currency-cards")).getAllByRole("button");
    expect(cards.map((c) => c.getAttribute("data-testid"))).toEqual(["currency-card-USD", "currency-card-EGP", "currency-card-SAR"]);
    expect(text(cards[0]!)).toContain(whole(10000, "USD"));
    expect(text(cards[0]!)).toContain(whole(12000, "USD"));
    expect(text(cards[1]!)).toContain(whole(400000, "EGP"));
    expect(text(screen.getByTestId("currency-converted"))).toContain(whole(900000, "EGP"));

    // The month's account needs one currency: 9,000 − 3,000 − 1,500 − 1,500.
    expect(text(screen.getByTestId("line-collected"))).toContain(egp(900000));
    expect(text(screen.getByTestId("stat-net"))).toContain(egp(300000));
    // The collection panel gives the real amounts, whatever they are worth.
    expect(text(screen.getByTestId("line-billed"))).toContain(formatMoney({ amount: 12000, currency: "USD" }, "ar"));
  });

  it("still shows every currency when there is no exchange rate", async () => {
    api.rates.mockResolvedValue({ home: "EGP", available: false, rates: [] });
    api.getInvoiceSummary.mockImplementation(async (q?: { period_month?: string }) =>
      q?.period_month ? bills([bucket("EGP", 500000, 500000, 0), bucket("USD", 10000, 10000, 0)]) : bills([]),
    );
    render(withAuth(owner, <FinancialStatisticsScreen />));

    expect(text(await screen.findByTestId("currency-card-USD"))).toContain(whole(10000, "USD"));
    expect(text(screen.getByTestId("currency-card-EGP"))).toContain(whole(500000, "EGP"));
    expect(text(screen.getByTestId("currency-converted"))).toContain("—");
  });

  it("opens a currency's own money: its bills, how they were paid, and what went out in it", async () => {
    const user = userEvent.setup();
    api.getInvoiceSummary.mockImplementation(async (q?: { period_month?: string }) =>
      q?.period_month ? bills([bucket("EGP", 1000000, 800000, 200000), bucket("USD", 16000, 12000, 4000)]) : bills([]),
    );
    api.getInvoiceCurrencyBreakdown.mockResolvedValue({
      currency: "USD",
      paid: [
        { id: "b1", payer_name: "أم سارة", children: ["سارة"], amount_minor: 7000, total_minor: 7000, paid_at: "2026-12-05T10:00:00+00:00", payment_method: "GATEWAY", has_proof: false },
        { id: "b2", payer_name: "مازن", children: ["مازن"], amount_minor: 5000, total_minor: 9000, paid_at: null, payment_method: "BANK_TRANSFER", has_proof: true },
      ],
      owing: [{ id: "b2", payer_name: "مازن", children: ["مازن"], amount_minor: 4000, total_minor: 9000 }],
    });
    render(withAuth(owner, <FinancialStatisticsScreen />));
    await user.click(await screen.findByTestId("currency-card-USD"));

    expect(api.getInvoiceCurrencyBreakdown).toHaveBeenCalledWith("USD", 2026, 12);
    const detail = within(await screen.findByRole("dialog"));
    expect(text(detail.getByTestId("detail-collected"))).toContain(whole(12000, "USD"));
    expect(text(detail.getByTestId("detail-collected"))).toContain(whole(600000, "EGP"));
    expect(text(detail.getByTestId("detail-billed"))).toContain(whole(16000, "USD"));
    expect(text(detail.getByTestId("detail-owing"))).toContain(whole(4000, "USD"));

    const paid = await detail.findAllByTestId("detail-paid-bill");
    expect(paid).toHaveLength(2);
    expect(text(paid[0]!)).toContain("أم سارة");
    expect(text(paid[0]!)).toContain("سارة · دفع إلكتروني");
    expect(text(paid[0]!)).toContain(whole(7000, "USD"));
    // Part of a bill: its own part, out of the whole; the student who is the payer is not named twice.
    expect(text(paid[1]!)).toContain(whole(5000, "USD"));
    expect(text(paid[1]!)).toContain(whole(9000, "USD"));
    expect(text(paid[1]!).split("مازن")).toHaveLength(2);
    expect(text(detail.getByTestId("detail-methods"))).toContain("تحويل بنكي");
    expect(text(detail.getByTestId("detail-owing-bill"))).toContain(whole(4000, "USD"));
    // Nobody is paid in dollars here; the pounds' own card carries the salaries and the expenses.
    expect(detail.queryByTestId("detail-out")).toBeNull();

    await user.click(detail.getByRole("button", { name: "إغلاق" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    api.getInvoiceCurrencyBreakdown.mockResolvedValue({ currency: "EGP", paid: [], owing: [] });
    await user.click(screen.getByTestId("currency-card-EGP"));
    const out = text(await screen.findByTestId("detail-out"));
    expect(out).toContain(whole(300000, "EGP"));
    expect(out).toContain(whole(150000, "EGP"));
  });

  it("says so when a currency's bills cannot be read, and keeps its figures", async () => {
    const user = userEvent.setup();
    api.getInvoiceCurrencyBreakdown.mockRejectedValue(new Error("down"));
    render(withAuth(owner, <FinancialStatisticsScreen />));
    await user.click(await screen.findByTestId("currency-card-EGP"));

    expect(await screen.findByText(/تعذّر تحميل الفواتير/)).toBeInTheDocument();
    expect(text(screen.getByTestId("detail-collected"))).toContain(whole(800000, "EGP"));
  });

  it("adds an expense and reads the month again", async () => {
    const user = userEvent.setup();
    render(withAuth(owner, <FinancialStatisticsScreen />));
    await user.click(await screen.findByTestId("running-expense-add"));

    await user.type(screen.getByTestId("running-expense-title"), "إعلان جوجل");
    await user.type(screen.getByTestId("running-expense-amount"), "750.5");
    expect(screen.getByTestId("running-expense-date")).toHaveValue("2026-12-08");
    await user.click(screen.getByTestId("running-expense-save"));

    await waitFor(() =>
      expect(api.createRunningExpense).toHaveBeenCalledWith({ title: "إعلان جوجل", category: "ADS", amount_minor: 75050, currency: "EGP", spent_on: "2026-12-08", note: null }),
    );
    await waitFor(() => expect(api.getRunningExpenses).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("running-expense-title")).not.toBeInTheDocument();
  });

  it("corrects an expense and deletes one after asking", async () => {
    const user = userEvent.setup();
    render(withAuth(owner, <FinancialStatisticsScreen />));
    const rows = await screen.findAllByTestId("running-expense-row");
    expect(rows).toHaveLength(2);

    await user.click(within(rows[0]!).getAllByRole("button")[0]!);
    const amount = screen.getByTestId("running-expense-amount");
    expect(amount).toHaveValue("1000");
    await user.clear(amount);
    await user.type(amount, "1200");
    await user.click(screen.getByTestId("running-expense-save"));
    await waitFor(() => expect(api.updateRunningExpense).toHaveBeenCalledWith("e1", expect.objectContaining({ amount_minor: 120000, title: "حملة فيسبوك" })));

    await user.click(within((await screen.findAllByTestId("running-expense-row"))[1]!).getAllByRole("button")[1]!);
    expect(api.deleteRunningExpense).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("running-expense-remove-confirm"));
    await waitFor(() => expect(api.deleteRunningExpense).toHaveBeenCalledWith("e2"));
  });

  it("opens a month from the year chart", async () => {
    const user = userEvent.setup();
    render(withAuth(owner, <FinancialStatisticsScreen />));
    await user.click(await screen.findByTestId("year-month-11"));

    await waitFor(() => expect(api.getRunningExpenses).toHaveBeenCalledWith(2026, 11));
    expect(api.getInvoiceSummary).toHaveBeenCalledWith({ period_year: "2026", period_month: "11" });
    expect(screen.getByTestId("stats-month")).toHaveValue("11");
  });

  it("shows the expenses to someone who only reads the totals, with nothing to press", async () => {
    render(withAuth(makeSession("ACADEMY_OWNER", { capabilities: ["financial_statistics", "payroll", "staff"], permissions: PERMS }), <FinancialStatisticsScreen />));

    const rows = await screen.findAllByTestId("running-expense-row");
    expect(within(rows[0]!).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByTestId("running-expense-add")).not.toBeInTheDocument();
  });

  it("leaves expenses to the treasury for a client on the accounts", async () => {
    render(
      withAuth(makeSession("ACADEMY_OWNER", { capabilities: ["financial_statistics", "payroll", "staff", "accounting"], permissions: [...PERMS, "finance.expenses"] }), <FinancialStatisticsScreen />),
    );

    // 8,000 − 3,000 − 1,500, and no second list of expenses.
    expect(text(await screen.findByTestId("stat-net"))).toContain(egp(350000));
    expect(screen.queryByTestId("running-expenses")).not.toBeInTheDocument();
    expect(screen.queryByTestId("stat-expenses")).not.toBeInTheDocument();
    expect(api.getRunningExpenses).not.toHaveBeenCalled();
  });

  it("is closed to whoever may not read the academy's totals", () => {
    render(withAuth(makeSession("ACADEMY_OWNER", { capabilities: ["financial_statistics"], permissions: ["invoice.read"] }), <FinancialStatisticsScreen />));

    expect(screen.queryByTestId("month-statement")).not.toBeInTheDocument();
    expect(api.getInvoiceSummary).not.toHaveBeenCalled();
  });
});
