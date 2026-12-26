import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../../messages/ar.json";
import { academyToday } from "@/lib/academy-clock";
import type { InvoiceSummary } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { makeSession, withAuth } from "@/test/auth";
import { InvoicesScreen, type InvoiceRow } from "./screen";

/** The invoices page (Ahmed 2026-12-26): one line of cards that filter, the list right under them. */

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/invoices",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const apiFetch = vi.fn();
const getInvoiceSummary = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiFetch: (...a: unknown[]) => apiFetch(...a),
  getInvoiceSummary: (...a: unknown[]) => getInvoiceSummary(...a),
  getLateBillCounts: () => Promise.resolve({ hand: 0, lessons: 5 }),
}));
vi.mock("@/components/invoices/invoice-detail-modal", () => ({
  InvoiceDetailModal: ({ invoiceId, onClose }: { invoiceId: string | null; onClose: () => void }) =>
    invoiceId ? (
      <button type="button" data-testid="detail" onClick={onClose}>
        {invoiceId}
      </button>
    ) : null,
}));

const t = arMessages.invoices;
/** As the matcher reads it: every space a plain one. */
const money = (amount: number, currency = "EGP") => formatMoney({ amount, currency }, "ar").replace(/\s/g, " ");
const [year, month] = academyToday().split("-").map(Number) as [number, number];

function row(over: Partial<InvoiceRow> = {}): InvoiceRow {
  return {
    id: "a",
    kind: "AUTO",
    payer_name: "أم يوسف",
    payer_type: "GUARDIAN",
    period_month: month,
    period_year: year,
    status: "OPEN",
    total_minor: 90000,
    amount_paid_minor: 0,
    currency: "EGP",
    public_token: "tok",
    created_at: "2026-06-11T10:00:00Z",
    guardian_name: "أم يوسف",
    children: ["يوسف", "مريم"],
    needs_follow_up: false,
    ...over,
  };
}

const summary: InvoiceSummary = {
  counts: { all: 101, OPEN: 15, CLOSED: 4, PAID: 70, PARTIALLY_PAID: 2, owing: 21, late: 5 },
  money: [
    { currency: "EGP", billed_minor: 370000, collected_minor: 190000, outstanding_minor: 1, due_minor: 180000, late_minor: 40000 },
    { currency: "SGD", billed_minor: 7800, collected_minor: 7800, outstanding_minor: 0, due_minor: 0, late_minor: 0 },
  ],
};

let rows: InvoiceRow[] = [];
/** The list's own requests, newest last. */
const asked = () => apiFetch.mock.calls.map((c) => decodeURIComponent(String(c[0]))).filter((u) => u.startsWith("/api/invoices?"));
const last = () => asked().at(-1) ?? "";

beforeEach(() => {
  vi.clearAllMocks();
  nav.search = "";
  rows = [row()];
  getInvoiceSummary.mockResolvedValue(summary);
  apiFetch.mockImplementation(async () => ({ rows, total: rows.length, page: 1, pageSize: 25 }));
});

function show(permissions = ["invoice.read", "invoice.mark_paid", "invoice.create", "invoice.close"]) {
  render(withAuth(makeSession("ACADEMY_OWNER", { permissions }), <InvoicesScreen />));
}
const openAuto = () => userEvent.click(screen.getByTestId("invoices-tab-auto"));

describe("InvoicesScreen", () => {
  it("shows four cards with the money per currency, and each one filters the list", async () => {
    show();
    const owing = await screen.findByTestId("bill-stats-owing");
    expect(owing).toHaveTextContent(money(180000));
    expect(owing).not.toHaveTextContent(money(0, "SGD"));
    expect(screen.getByTestId("bill-stats-paid")).toHaveTextContent(money(7800, "SGD"));
    expect(screen.getByTestId("bill-stats-all")).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(last()).toContain("sort=-created_at"));

    await userEvent.click(screen.getByTestId("bill-stats-late"));
    await waitFor(() => expect(last()).toContain("filter[late]=1"));
    expect(last()).toContain("sort=created_at");
    expect(last()).toContain("filter[source]=hand");
    // The select beside the search says the same thing.
    expect(screen.getByTestId("bills-view")).toHaveValue("late");
  });

  it("opens the lesson bills on everything still owed, whatever its month", async () => {
    show();
    await openAuto();
    await waitFor(() => expect(last()).toContain("filter[source]=lessons"));
    expect(last()).toContain("filter[status]=OWING");
    expect(last()).toContain("sort=period");
    expect(last()).not.toContain("period_month");
    expect(getInvoiceSummary).toHaveBeenLastCalledWith({ source: "lessons" });

    const value = `${year}-${String(month).padStart(2, "0")}`;
    await userEvent.selectOptions(screen.getByTestId("bills-month"), value);
    await waitFor(() => expect(last()).toContain(`filter[period_month]=${month}`));
    expect(getInvoiceSummary).toHaveBeenLastCalledWith({ source: "lessons", period_year: String(year), period_month: String(month) });
  });

  it("asks for the list once when the view changes, back on page one", async () => {
    apiFetch.mockImplementation(async () => ({ rows, total: 80, page: 1, pageSize: 25 }));
    show();
    await screen.findByTestId("dt-table");
    await userEvent.click(screen.getByTestId("dt-next"));
    await waitFor(() => expect(last()).toContain("page=2"));
    const before = asked().length;

    await userEvent.click(screen.getByTestId("bill-stats-paid"));
    await waitFor(() => expect(last()).toContain("filter[status]=PAID"));
    expect(last()).not.toContain("page=2");
    expect(asked()).toHaveLength(before + 1);
  });

  it("calls a bill by the money on it, never open or closed", async () => {
    rows = [
      row({ id: "open" }),
      row({ id: "closed", status: "CLOSED" }),
      row({ id: "part", status: "PARTIALLY_PAID", amount_paid_minor: 50000 }),
      // A centre's bill stays OPEN once it is paid.
      row({ id: "centre", amount_paid_minor: 90000 }),
      row({ id: "void", status: "VOID" }),
    ];
    show();
    const table = await screen.findByTestId("dt-table");
    const state = (id: string) => within(table.querySelector(`[data-row="${id}"]`) as HTMLElement);
    expect(state("open").getByTestId("bill-state")).toHaveTextContent(t.state.unpaid);
    expect(state("closed").getByTestId("bill-state")).toHaveTextContent(t.state.unpaid);
    expect(state("part").getByTestId("bill-state")).toHaveTextContent(t.state.part);
    expect(state("part").getByTestId("invoice-left-part")).toHaveTextContent(money(40000));
    expect(state("centre").getByTestId("bill-state")).toHaveTextContent(t.state.paid);
    expect(state("void").getByTestId("bill-state")).toHaveTextContent(t.state.void);

    // Paying is on the row itself, only where money is owed.
    expect(state("open").getByTestId("invoice-pay-open")).toBeInTheDocument();
    expect(state("centre").queryByTestId("invoice-pay-centre")).toBeNull();
    expect(state("void").queryByTestId("invoice-pay-void")).toBeNull();
  });

  it("marks last month's unpaid lesson bill as late, not this month's", async () => {
    const past = month === 1 ? { period_month: 12, period_year: year - 1 } : { period_month: month - 1 };
    rows = [row({ id: "now" }), row({ id: "past", ...past })];
    show();
    await openAuto();
    expect((await screen.findAllByTestId("invoice-late-past")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("invoice-late-now")).toBeNull();
  });

  it("opens the bill a link points at, and lets go of the link on closing", async () => {
    nav.search = "id=bill-9";
    show();
    expect(await screen.findByTestId("detail")).toHaveTextContent("bill-9");
    await userEvent.click(screen.getByTestId("detail"));
    expect(nav.replace).toHaveBeenCalledWith("/invoices", { scroll: false });
  });

  it("says the figures are missing when they cannot be read, not zero", async () => {
    getInvoiceSummary.mockRejectedValue(new Error("down"));
    show();
    expect(await screen.findByTestId("bill-stats-owing")).toHaveTextContent("—");
  });

  it("puts each list's own late bills on its tab", async () => {
    show();
    expect(await screen.findByTestId("invoices-tab-late-auto")).toHaveTextContent("5");
    expect(screen.queryByTestId("invoices-tab-late-manual")).toBeNull();
  });

  it("offers the whole list when a view is empty", async () => {
    rows = [];
    show();
    await openAuto();
    expect(await screen.findByText(t.emptyViews.owing)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: t.showAll }));
    await waitFor(() => expect(last()).not.toContain("filter[status]"));
  });
});
