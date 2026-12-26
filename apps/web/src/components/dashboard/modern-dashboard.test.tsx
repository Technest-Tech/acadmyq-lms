import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import { makeSession, withAuth } from "@/test/auth";
import { formatMoney, formatNumber } from "@/lib/money";
import { DashboardHome } from "./dashboard-home";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/dashboard",
}));

const noon = (offsetDays = 0) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays, 12).toISOString();
};
const lesson = (id: string, status: string, at = noon(), extra: Record<string, unknown> = {}) => ({
  id,
  student_id: `s-${id}`,
  teacher_id: "t1",
  schedule_id: "sch1",
  scheduled_at_utc: at,
  duration_minutes: 30,
  status,
  status_reason: null,
  original_session_id: null,
  student_name: `Student ${id}`,
  teacher_name: "Ustadh Ali",
  ...extra,
});

const api = {
  listStudents: vi.fn(),
  listTeachers: vi.fn(),
  getPendingAttendance: vi.fn(),
  getOverdueSessions: vi.fn(),
  getInvoiceSummary: vi.fn(),
  getCalendar: vi.fn(),
  getProfitSummary: vi.fn(),
  listMyPayouts: vi.fn(),
  listTrials: vi.fn(),
  listStaff: vi.fn(),
  getRunningExpenses: vi.fn(),
  rates: vi.fn(),
};
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    // lib/dashboard-money reads today's rates through apiFetch.
    apiFetch: async (path: string, init?: RequestInit) =>
      path === "/api/dashboard/exchange-rates" ? api.rates() : actual.apiFetch(path, init),
    listStudents: (q: unknown) => api.listStudents(q),
    listTeachers: (q: unknown) => api.listTeachers(q),
    getPendingAttendance: () => api.getPendingAttendance(),
    getOverdueSessions: () => api.getOverdueSessions(),
    getInvoiceSummary: (q?: unknown) => api.getInvoiceSummary(q),
    getCalendar: (q: unknown) => api.getCalendar(q),
    getProfitSummary: (y: number, m: number) => api.getProfitSummary(y, m),
    listMyPayouts: (q: unknown) => api.listMyPayouts(q),
    listTrials: (q: unknown) => api.listTrials(q),
    listStaff: (q: unknown) => api.listStaff(q),
    getRunningExpenses: (y: number, m: number) => api.getRunningExpenses(y, m),
    getMySubscription: vi.fn(async () => ({ subscription: null })),
    getSessionsByDay: vi.fn(async () => ({ sessions: [] })),
  };
});
vi.mock("@/lib/groups-api", () => ({
  listBoardLessons: vi.fn(async () => ({ lessons: [] })),
  getGroupLessonsSummary: vi.fn(async () => ({ owed: 0, today: 0 })),
}));
vi.mock("@/components/dashboard/subscription-banner", () => ({ SubscriptionBanner: () => null }));
vi.mock("@/components/quality/my-quality-panel", () => ({ MyQualityPanel: () => null }));
// A teacher's own home has its own tests (teacher-dashboard.test.tsx).
vi.mock("@/components/dashboard/teacher-dashboard", () => ({
  TeacherDashboard: () => <div data-testid="teacher-dashboard" />,
}));
// The classic dashboard has its own tests; here it only has to be the one a classic academy gets.
vi.mock("@/components/dashboard/academy-dashboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./academy-dashboard")>()),
  AcademyDashboard: () => <div data-testid="classic-dashboard" />,
}));

const quran = { name: "Al-Huda", displayName: "Al-Huda", logoUrl: null, country: "EG", defaultCurrency: "EGP", profile: "QURAN" as const };
const ownerPermissions = [
  "student.read", "student.create", "teacher.read", "session.read", "session.mark_attendance", "schedule.read",
  "invoice.read", "invoice.mark_paid", "payout.read", "finance.overview", "trial.read",
];
const owner = (capabilities: string[] = ["invoicing", "packages", "payroll", "trials", "modern_look"]) =>
  makeSession("ACADEMY_OWNER", { academy: quran, capabilities, permissions: ownerPermissions });

const t = arMessages.dashboard.modern;
const dash = arMessages.dashboard;
const counted = (n: number) => screen.findByText(formatNumber(n, "ar"), {}, { timeout: 8000 });

beforeEach(() => {
  api.listStudents.mockReset().mockImplementation(async (q: { filter?: { trial_any?: string } }) =>
    q?.filter?.trial_any ? { rows: [{ id: "s-trial" }], total: 1 } : { rows: [], total: 84 },
  );
  api.listTeachers.mockReset().mockResolvedValue({ rows: [], total: 9 });
  api.getPendingAttendance.mockReset().mockResolvedValue({
    sessions: [{ id: "p1", scheduled_at_utc: noon(), status: "SCHEDULED", student_name: "Maryam", teacher_name: "Ustadh Ali" }],
  });
  api.getOverdueSessions.mockReset().mockResolvedValue({ sessions: [], count: 0, grace_hours: 4 });
  api.getInvoiceSummary.mockReset().mockResolvedValue({
    counts: { all: 30, OPEN: 3, CLOSED: 5, PAID: 20, PARTIALLY_PAID: 2, owing: 7 },
    money: [{ currency: "EGP", billed_minor: 9_000_000, collected_minor: 6_000_000, outstanding_minor: 1_000_000, due_minor: 2_500_000 }],
  });
  api.getCalendar.mockReset().mockResolvedValue({
    sessions: [
      lesson("a", "ATTENDED"),
      lesson("b", "SCHEDULED"),
      lesson("c", "ABSENT_UNEXCUSED", noon(-1)),
      lesson("trial", "SCHEDULED", noon(), { student_id: "s-trial", schedule_id: null, student_name: "Huda (trial)" }),
    ],
    group_lessons: [],
  });
  api.getProfitSummary.mockReset().mockImplementation(async (year: number, month: number) => ({
    year,
    month,
    rows: [{ currency: "EGP", revenue_minor: month * 100_000, payouts_minor: 0, profit_minor: 0 }],
  }));
  api.getInvoiceSummary.mockImplementation(async (q?: { period_month?: string }) =>
    q?.period_month
      ? // This month's bills only.
        { counts: { all: 8, OPEN: 3, CLOSED: 0, PAID: 5, PARTIALLY_PAID: 0, owing: 3 }, money: [{ currency: "EGP", billed_minor: 2_000_000, collected_minor: 1_500_000, outstanding_minor: 0, due_minor: 500_000 }] }
      : {
          counts: { all: 30, OPEN: 3, CLOSED: 5, PAID: 20, PARTIALLY_PAID: 2, owing: 7 },
          money: [{ currency: "EGP", billed_minor: 9_000_000, collected_minor: 6_000_000, outstanding_minor: 1_000_000, due_minor: 2_500_000 }],
        },
  );
  api.listMyPayouts.mockReset().mockResolvedValue({ rows: [] });
  api.listTrials.mockReset().mockResolvedValue({ rows: [], total: 0 });
  api.listStaff.mockReset().mockResolvedValue({ rows: [], total: 0 });
  api.getRunningExpenses.mockReset().mockResolvedValue({ year: 2026, month: 12, default_currency: "EGP", rows: [], by_month: [] });
  api.rates.mockReset().mockResolvedValue({ home: "EGP", available: true, stale: false, as_of: 1, source: "x", rates: [{ currency: "USD", to_home: 50 }] });
});

describe("DashboardHome — the modern look for a Quran academy", () => {
  it("keeps a Quran academy nobody switched over on the classic dashboard", async () => {
    render(withAuth(owner(["invoicing", "packages"]), <DashboardHome />));
    expect(await screen.findByTestId("classic-dashboard")).toBeInTheDocument();
    expect(screen.queryByTestId("modern-dashboard")).toBeNull();
  });

  it("opens a switched-over academy on the slim dashboard with the numbers that matter", async () => {
    render(withAuth(owner(), <DashboardHome />));
    expect(await screen.findByTestId("modern-dashboard")).toBeInTheDocument();

    expect(await counted(84)).toBeInTheDocument();
    expect(await counted(9)).toBeInTheDocument();
    expect(screen.getByText(t.kpi.today)).toBeInTheDocument();
    // What students owe, written out, with the open bills under it.
    const owed = formatMoney({ amount: 2_500_000, currency: "EGP" }, "ar", { trimZeroDecimals: true });
    const dueCard = (await screen.findByText(t.kpi.due)).closest("[data-testid=kpi-card]") as HTMLElement;
    await vi.waitFor(() => expect(dueCard.textContent).toContain(owed));
    // The bills that owe it: 7, whatever their status. `OPEN` (3) is not that number: it leaves out
    // a sealed month still owed and counts an accruing bill with nothing on it.
    expect(dueCard.textContent).toContain("7 فواتير لم تُسدَّد");
    expect(dueCard.textContent).not.toContain("مفتوحة");
    // Today: three lessons on the calendar (the trial too), one of them done, one still to mark.
    expect(screen.getByText(t.kpi.todayDone.replace("{done}", formatNumber(1, "ar")).replace("{total}", formatNumber(3, "ar")))).toBeInTheDocument();
    expect(screen.getByText(t.kpi.unmarked.replace("{count}", formatNumber(1, "ar")))).toBeInTheDocument();

    const pending = screen.getByTestId("pending-list");
    expect(within(pending).getByText("Maryam")).toBeInTheDocument();
    const trials = screen.getByTestId("trials-list");
    expect(await within(trials).findByText("Huda (trial)")).toBeInTheDocument();
    expect(screen.getByTestId("week-ring")).toBeInTheDocument();
    expect(await screen.findByTestId("revenue-latest")).toBeInTheDocument();
  });

  it("counts students on file in what is owed, and prints the typed-name bills beside it with their amount", async () => {
    api.getInvoiceSummary.mockResolvedValue({
      counts: { all: 25, OPEN: 23, CLOSED: 0, PAID: 2, PARTIALLY_PAID: 0, owing: 23, owing_unregistered: 12 },
      money: [{ currency: "EGP", billed_minor: 9_000_000, collected_minor: 4_000_000, outstanding_minor: 0, due_minor: 5_000_000, due_unregistered_minor: 3_000_000 }],
    });
    render(withAuth(owner(), <DashboardHome />));
    const egp = (minor: number) => formatMoney({ amount: minor, currency: "EGP" }, "ar", { trimZeroDecimals: true });
    const dueCard = (await screen.findByText(t.kpi.due)).closest("[data-testid=kpi-card]") as HTMLElement;
    await vi.waitFor(() => expect(dueCard.textContent).toContain(egp(2_000_000)));
    expect(dueCard.textContent).not.toContain(egp(5_000_000));
    expect(dueCard.textContent).toContain("11 فاتورة لم تُسدَّد");
    expect(dueCard.textContent).toContain(`+ ${egp(3_000_000)} على 12 فاتورة بأسماء مكتوبة يدويًا`);
  });

  it("adds dollars and pounds up in the academy's currency, never one currency's slice", async () => {
    api.getInvoiceSummary.mockResolvedValue({
      counts: { all: 30, OPEN: 3, CLOSED: 5, PAID: 20, PARTIALLY_PAID: 2, owing: 7 },
      money: [
        { currency: "EGP", billed_minor: 9_000_000, collected_minor: 6_000_000, outstanding_minor: 1_000_000, due_minor: 2_500_000 },
        { currency: "USD", billed_minor: 400_000, collected_minor: 300_000, outstanding_minor: 50_000, due_minor: 100_000 },
      ],
    });
    // A dollar-only month list: it used to be drawn under the pound sign.
    api.getProfitSummary.mockImplementation(async (year: number, month: number) => ({
      year,
      month,
      rows: [
        { currency: "USD", revenue_minor: 200_000, payouts_minor: 0, profit_minor: 0 },
        { currency: "EGP", revenue_minor: 1_000_000, payouts_minor: 0, profit_minor: 0 },
      ],
    }));
    render(withAuth(owner(), <DashboardHome />));
    const egp = (minor: number) => formatMoney({ amount: minor, currency: "EGP" }, "ar", { trimZeroDecimals: true });
    // Owed: 25,000 EGP + $1,000 (50,000 EGP) = 75,000 EGP.
    const dueCard = (await screen.findByText(t.kpi.due)).closest("[data-testid=kpi-card]") as HTMLElement;
    await vi.waitFor(() => expect(dueCard.textContent).toContain(egp(7_500_000)));
    // This month's revenue: $2,000 (100,000 EGP) + 10,000 EGP.
    await vi.waitFor(() => expect(screen.getByTestId("revenue-latest").textContent).toBe(egp(11_000_000)));
    expect(api.rates).toHaveBeenCalledTimes(1);

    // The currencies behind the total, spelled out in the card: each one's own amount, and the
    // dollars' worth in pounds.
    const breakdown = within(dueCard).getByTestId("currency-breakdown");
    const usdRow = within(breakdown).getByTestId("currency-row-USD");
    expect(usdRow.textContent).toContain(formatMoney({ amount: 100_000, currency: "USD" }, "ar", { trimZeroDecimals: true }));
    expect(usdRow.textContent).toContain(`≈ ${egp(5_000_000)}`);
    expect(within(breakdown).getByTestId("currency-row-EGP").textContent).toContain(egp(2_500_000));
    expect(breakdown.textContent).toContain(dash.finance.todayRate.replace("{currency}", "EGP"));
  });

  it("hides the money row from someone who works the bills without the academy's totals", async () => {
    // An accountant with finance.overview unticked (Sobol 2026-12-05): bills and payroll, no totals.
    render(
      withAuth(
        makeSession("ACCOUNTANT", {
          academy: quran,
          capabilities: ["modern_look"],
          permissions: ["student.read", "session.read", "schedule.read", "invoice.read", "invoice.mark_paid", "payout.read"],
        }),
        <DashboardHome />,
      ),
    );
    await screen.findAllByTestId("kpi-card");
    expect(screen.queryByTestId("money-row")).not.toBeInTheDocument();
    expect(api.getInvoiceSummary).not.toHaveBeenCalled();
    expect(api.getProfitSummary).not.toHaveBeenCalled();
  });

  it("keeps the money in a row of its own, apart from people and lessons", async () => {
    // The current month's statement: 4,000 EGP of teacher salaries.
    api.getProfitSummary.mockImplementation(async (year: number, month: number) => ({
      year,
      month,
      rows: [{ currency: "EGP", revenue_minor: 1_000_000, payouts_minor: 400_000, profit_minor: 600_000 }],
    }));
    render(withAuth(owner(), <DashboardHome />));
    const egp = (minor: number) => formatMoney({ amount: minor, currency: "EGP" }, "ar", { trimZeroDecimals: true });

    const moneyRow = await screen.findByTestId("money-row");
    expect(within(moneyRow).getByText(t.money.title)).toBeInTheDocument();
    const cards = () => within(moneyRow).getAllByTestId("kpi-card").map((c) => c.textContent ?? "");
    expect(cards()).toHaveLength(3);
    await vi.waitFor(() => {
      const [due, salaries, net] = cards();
      // Collected on this month's bills, out of what they billed: a card per currency.
      const collected = within(moneyRow).getByTestId("currency-card-EGP").textContent ?? "";
      expect(collected).toContain(egp(1_500_000));
      expect(collected).toContain(egp(2_000_000));
      // Owed: every unpaid bill, whatever its month.
      expect(due).toContain(t.kpi.due);
      expect(due).toContain(egp(2_500_000));
      expect(salaries).toContain(t.money.salaries);
      expect(salaries).toContain(egp(400_000));
      // 15,000 collected − 4,000 salaries.
      expect(net).toContain(t.money.net);
      expect(net).toContain(egp(1_100_000));
    });

    // One currency: the figure is already that currency, nothing to spell out.
    expect(within(moneyRow).queryByTestId("currency-breakdown")).toBeNull();

    // The first row is people and lessons only.
    const top = screen.getByTestId("kpi-row");
    expect(within(top).queryByText(t.kpi.due)).toBeNull();
    expect(within(top).getByText(t.kpi.today)).toBeInTheDocument();
  });

  it("takes the team's salaries and the month's expenses off the net, like the financial-statistics page", async () => {
    // The dashboard took off the teachers alone, so its "net profit" stood thousands above the
    // statistics page's for the same month (Alrayan, 12-10).
    api.getProfitSummary.mockImplementation(async (year: number, month: number) => ({
      year,
      month,
      rows: [{ currency: "EGP", revenue_minor: 1_000_000, payouts_minor: 400_000, profit_minor: 600_000 }],
    }));
    api.listStaff.mockResolvedValue({
      rows: [
        { id: "s1", salary_minor: 300_000, currency: "EGP" },
        { id: "s2", salary_minor: null, currency: null },
      ],
      total: 2,
    });
    api.getRunningExpenses.mockResolvedValue({
      year: 2026,
      month: 12,
      default_currency: "EGP",
      rows: [{ id: "e1", currency: "EGP", amount_minor: 100_000 }],
      by_month: [],
    });
    render(
      withAuth(
        makeSession("ACADEMY_OWNER", {
          academy: quran,
          capabilities: ["invoicing", "packages", "payroll", "modern_look", "financial_statistics"],
          permissions: [...ownerPermissions, "staff.read"],
        }),
        <DashboardHome />,
      ),
    );
    const egp = (minor: number) => formatMoney({ amount: minor, currency: "EGP" }, "ar", { trimZeroDecimals: true });

    const moneyRow = await screen.findByTestId("money-row");
    await vi.waitFor(() => {
      const [, salaries, net] = within(moneyRow).getAllByTestId("kpi-card").map((c) => c.textContent ?? "");
      // The salaries card stays the teachers' (it opens the payroll page).
      expect(salaries).toContain(egp(400_000));
      // 15,000 collected − 4,000 teachers − 3,000 team − 1,000 expenses.
      expect(net).toContain(egp(700_000));
      expect(net).toContain(t.money.netNote);
    });
    expect(api.listStaff).toHaveBeenCalledWith({ pageSize: 500, filter: { status: "active" } });
  });

  it("shows no money row to a reader of neither bills nor salaries", async () => {
    render(
      withAuth(
        makeSession("ACADEMY_OWNER", { academy: quran, capabilities: ["modern_look"], permissions: ["student.read", "session.read", "schedule.read"] }),
        <DashboardHome />,
      ),
    );
    expect(await screen.findByTestId("kpi-row")).toBeInTheDocument();
    expect(screen.queryByTestId("money-row")).toBeNull();
    expect(api.getInvoiceSummary).not.toHaveBeenCalled();
  });

  it("lists the trials booked on the Trials page among this week's trials, not just trial lessons", async () => {
    const booked = (id: string, name: string, status: string) => ({
      id, teacher_id: "t1", teacher_name: "Ustadha Sara", student_id: null, student_name: null, lead_id: null,
      crm_lead_name: null, crm_source: null, from_crm: false, lead_name: name, lead_whatsapp: null, lead_email: null,
      display_name: name, is_lead: true, timezone: "Africa/Cairo", scheduled_at_utc: noon(1), duration_minutes: 30,
      status, outcome_notes: null, converted_student_id: null, created_at: noon(-1), ends_at_utc: noon(1),
      needs_decision: false, contact_whatsapp: null,
    });
    api.listTrials.mockResolvedValue({ rows: [booked("tr1", "Shaimaa", "SCHEDULED"), booked("tr2", "Gone", "CANCELLED")], total: 2 });
    render(withAuth(owner(), <DashboardHome />));

    const trials = await screen.findByTestId("trials-list");
    expect(await within(trials).findByText("Shaimaa")).toBeInTheDocument();
    expect(within(trials).getByText("Huda (trial)")).toBeInTheDocument();
    // A cancelled booking is not one of the week's trials.
    expect(within(trials).queryByText("Gone")).toBeNull();
    // Read for the same week the calendar shows.
    const [query] = api.listTrials.mock.calls[0] as [{ filter: { from: string; to: string } }];
    expect(query.filter).toEqual(api.getCalendar.mock.calls[0]?.[0]);
  });

  it("leaves out what the classic dashboard carried and the owning screens already show", async () => {
    render(withAuth(owner(), <DashboardHome />));
    await screen.findByTestId("modern-dashboard");
    await counted(84);

    for (const gone of [dash.plan.usage, dash.actions.title, dash.kpi.teacherSalaries, dash.kpi.netProfit, dash.kpi.hoursThisMonth, dash.finance.invoiceBreakdown, dash.kpi.avgInvoice]) {
      expect(screen.queryByText(gone)).toBeNull();
    }
  });

  it("opens on the centre's banner with the mushaf and the mosque, and no red overdue banner", async () => {
    api.getOverdueSessions.mockResolvedValue({
      sessions: [{ id: "o1", student_name: "Yusuf", teacher_name: "Ustadha Sara" }],
      count: 2,
      grace_hours: 4,
    });
    render(withAuth(owner(), <DashboardHome />));
    const hero = await screen.findByTestId("modern-hero");
    expect(within(hero).getByTestId("quran-hero-art")).toBeInTheDocument();
    await counted(84);

    expect(screen.queryByTestId("dashboard-overdue")).toBeNull();
    expect(screen.queryByText(dash.urgent.overdueTitle)).toBeNull();
    expect(api.getOverdueSessions).not.toHaveBeenCalled();
  });

  it("swaps the mushaf and mosque for the courses picture when the client has courses_art", async () => {
    render(withAuth(owner(["invoicing", "packages", "payroll", "trials", "modern_look", "courses_art"]), <DashboardHome />));
    const hero = await screen.findByTestId("modern-hero");
    expect(within(hero).getByTestId("courses-hero-art")).toBeInTheDocument();
    expect(within(hero).queryByTestId("quran-hero-art")).toBeNull();
    await counted(84);
  });

  it("gives a teacher their own home in the modern look too, never the academy's people and money", async () => {
    render(
      withAuth(
        makeSession("TEACHER", {
          academy: quran,
          capabilities: ["packages", "payroll", "modern_look"],
          permissions: ["session.read", "session.mark_attendance", "schedule.read", "payout.read_own"],
        }),
        <DashboardHome />,
      ),
    );
    expect(await screen.findByTestId("teacher-dashboard")).toBeInTheDocument();
    expect(screen.queryByTestId("modern-dashboard")).toBeNull();
    expect(api.getInvoiceSummary).not.toHaveBeenCalled();
  });
});
