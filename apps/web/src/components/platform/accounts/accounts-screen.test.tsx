import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { account, book, client, company, due, dues, line, payer, payment, proof, service } from "../testing";
import { quietDay } from "../testing-answers";
import { InScope, openPanel } from "../testing-panel";
import { AccountPage } from "./account-page";
import { AccountsScreen } from "./accounts-screen";
import { LinePage } from "./line-page";

// «الحسابات»: the seven tabs, the page of a client off the platform, and the page of one agreement line.

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: nav.replace, refresh: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/admin/accounts", useSearchParams: () => nav.params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";
import { getCompany, removeExpense } from "@/lib/company-api";

const text = ar.platform.accounts;
const page = <T,>(rows: T[]) => ({ rows, total: rows.length, page: 1, pageSize: 100 }) as never;

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
  vi.mocked(api.listClients).mockResolvedValue({
    clients: [client("q", { account: account({ id: "acc-q" }) }), client("c", { client_type: "LMS", account: account({ id: "acc-c" }) }), client("bare", { modules: [service({ base_price_minor: 99_900, total_cost_minor: 99_900 })] as never })],
  } as never);
  vi.mocked(api.getDues).mockResolvedValue(
    dues({
      late: [due("q", { phone: "+201000000001", pay_token: "tok", title: "Monthly plan" })],
      week: [due("c", { service: "COURSE_SITE", days_late: -2, remaining_minor: 40_000 }), due(null, { id: "o", client_id: "out", client_name: "Out", days_late: -3 })],
      proofs: [proof("c")],
      unagreed: [{ academy_id: "bare", name: "Client bare", client_type: "MANAGEMENT", suggested_minor: 99_900, currency: "EGP", interval: "MONTHLY" }],
      reminders: { enabled: true, ready: false, owner_digest: false },
    } as never),
  );
  vi.mocked(api.listFinanceClients).mockResolvedValue(page([payer("acc-q", "q"), payer("acc-c", "c"), payer("out", null, { name: "Out" })]));
  vi.mocked(api.listFinanceDeals).mockResolvedValue(
    page([line("1", "acc-q", 100_000), line("2", "acc-c", 50_000, { service: "COURSE_SITE" }), line("3", "out", 900_000, { kind: "ONE_TIME", billing_interval: null, installments_count: 3, installments_paid: 1 })]),
  );
  vi.mocked(api.listFinancePayments).mockResolvedValue(
    page([
      payment("acc-q", "2026-12-05", 100_000, { month: "2026-12", client_name: "Client q", method: "INSTAPAY", kind: "SUBSCRIPTION", deal_id: "1", deal_title: "Monthly plan" }),
      payment("out", "2026-11-05", 300_000, { month: "2026-11", client_name: "Out", method: "CASH", kind: "ONE_TIME", deal_id: "3", deal_title: "System" }),
    ]),
  );
});

const rows = () => Array.from(document.querySelectorAll("[data-row]")).map((el) => el.getAttribute("data-row"));
const open = async (tab = "", scope?: "courses") => {
  nav.params = new URLSearchParams(tab);
  openPanel(scope ? <InScope scope={scope}><AccountsScreen /></InScope> : <AccountsScreen />);
  await screen.findByTestId("accounts");
};
const metric = (key: string) => screen.getByTestId(`metric-${key}`);

describe("the numbers over the tables", () => {
  it("are the whole company's: what comes in monthly, what is late, the proofs, and this month's money", async () => {
    await open();
    await waitFor(() => expect(metric("monthly")).toHaveTextContent("1,500"));
    expect(metric("owed")).toHaveTextContent("1,000");
    expect(metric("proofs")).toHaveTextContent("1");
    expect(metric("collected")).toHaveTextContent("1,000");
  });

  it("follow the scope, and never show a zero for what could not be read", async () => {
    vi.mocked(api.listFinanceDeals).mockRejectedValue(new Error("down"));
    await open("", "courses");
    await waitFor(() => expect(metric("owed")).toHaveTextContent("0 ج.م"));
    expect(metric("monthly")).toHaveTextContent("—");
  });

  it("open the table they count", async () => {
    await open();
    await waitFor(() => expect(rows()).toEqual(["acc-q", "acc-c", "out"]));
    await userEvent.click(metric("owed"));
    expect(rows()).toEqual(["acc-q"]);
    await userEvent.click(metric("proofs"));
    expect(await screen.findByTestId("proofs-table")).toHaveTextContent("Client c");
  });
});

describe("the dues", () => {
  it("say who is late, remind with the pay link, and point at what is not set up", async () => {
    await open();
    const table = await screen.findByTestId("dues-table");
    await waitFor(() => expect(table).toHaveTextContent("متأخر 10 أيام"));
    expect(table).toHaveTextContent("بعد 3 أيام");
    // A transfer waiting to be read says so, whenever its due is.
    expect(table).toHaveTextContent(text.reviewing);
    const message = decodeURIComponent(screen.getByTestId("remind-acc-q").getAttribute("href")!);
    expect(message).toContain("wa.me/201000000001");
    expect(message).toContain("Monthly plan");
    expect(message).toContain("/a/tok");
    expect(screen.getByTestId("reminders-off")).toBeInTheDocument();
    await userEvent.click(within(screen.getByTestId("dues-unagreed")).getByRole("button"));
    await waitFor(() => expect(rows()).toEqual(["bare"]));
  });

  it("collect from who sent nothing, and review who did", async () => {
    await open();
    await userEvent.click(await screen.findByTestId("collect-acc-q"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Client q");
    await userEvent.keyboard("{Escape}");
    const review = screen.getByTestId("collect-acc-c");
    expect(review).toHaveTextContent(text.review);
  });

  it("say so when nothing is due, and offer another try when they could not be read", async () => {
    vi.mocked(api.getDues).mockRejectedValue(new Error("down"));
    await open();
    expect(await screen.findByText(text.failed)).toBeInTheDocument();
    vi.mocked(api.getDues).mockResolvedValue(dues());
    await userEvent.click(screen.getByRole("button", { name: ar.platform.today.retry }));
    expect(await screen.findByText(text.noDues)).toBeInTheDocument();
  });
});

describe("the contracts", () => {
  it("start an agreement from the default price of what the client uses", async () => {
    vi.mocked(api.setClientAgreement).mockResolvedValue(book() as never);
    await open("tab=contracts");
    await waitFor(() => expect(rows()).toEqual(["bare", "acc-c", "acc-q"]));
    await userEvent.click(screen.getByTestId("agree-bare"));
    expect(await screen.findByTestId("agr-monthly")).toHaveValue(999);
    await userEvent.click(screen.getByTestId("agreement-save"));
    await waitFor(() => expect(api.setClientAgreement).toHaveBeenCalledWith("bare", expect.objectContaining({ plan: "MONTHLY" })));
  });
});

describe("the payments", () => {
  it("narrow to a month and total what is shown", async () => {
    await open("tab=payments");
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByTestId("payments-total")).toHaveTextContent("4,000");
    await userEvent.selectOptions(screen.getByTestId("payments-month"), "2026-12");
    expect(rows()).toHaveLength(1);
    expect(screen.getByTestId("payments-total")).toHaveTextContent("1,000");
  });

  it("show one payment, and delete it only after asking", async () => {
    vi.mocked(api.deleteFinancePayment).mockResolvedValue({} as never);
    await open("tab=payments");
    await userEvent.click((await screen.findByTestId("payments-table")).querySelector('[data-cell="amount"]')!);
    expect(await screen.findByTestId("payment-details")).toHaveTextContent("1,000");
    expect(screen.getByTestId("payment-line")).toHaveAttribute("href", "/admin/accounts/deals/1");
    await userEvent.click(screen.getByTestId("payment-delete-open"));
    expect(api.deleteFinancePayment).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByTestId("payment-delete")).getByTestId("form-submit"));
    await waitFor(() => expect(api.deleteFinancePayment).toHaveBeenCalledWith("acc-q-2026-12-05-100000"));
  });

  it("are written down for a chosen client from the top of the page", async () => {
    await open("tab=payments");
    await waitFor(() => expect(screen.getByTestId("record-payment")).toBeEnabled());
    await userEvent.click(screen.getByTestId("record-payment"));
    const who = screen.getByTestId("record-payment-who");
    await userEvent.selectOptions(within(who).getByRole("combobox"), "out");
    await userEvent.click(within(who).getByTestId("form-submit"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Out");
  });
});

describe("the contracts off the platform", () => {
  it("open on their instalments, and only for the whole company", async () => {
    vi.mocked(api.getAccount).mockResolvedValue(book({ account: { ...payer("out", null), name: "Out" } } as never));
    await open("tab=external");
    expect(await screen.findByText("1 من 3")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Out"));
    expect(await screen.findByTestId("external-details")).toHaveTextContent(text.externalNote);
    await waitFor(() => expect(screen.getByTestId("external-details")).toHaveTextContent(ar.finance.installmentStatus.OVERDUE));
  });

  it("send a narrower scope back to the whole company", async () => {
    await open("tab=external", "courses");
    expect(await screen.findByTestId("external-all")).toBeInTheDocument();
  });
});

describe("the payment settings", () => {
  it("write one group whole, and change the page only after it is saved", async () => {
    vi.mocked(api.getPlatformSettings).mockResolvedValue({
      settings: { accounts_reminders: { enabled: true, sender_academy_id: null, owner_phone: "+201" }, module_pricing: { MANAGEMENT: { price_minor: 99_900, currency: "EGP" } } },
    } as never);
    vi.mocked(api.updatePlatformSettings).mockRejectedValueOnce(new Error("down")).mockResolvedValue({} as never);
    await open("tab=settings");
    const reminders = await screen.findByTestId("reminders-switch");
    await userEvent.click(reminders);
    await waitFor(() => expect(api.updatePlatformSettings).toHaveBeenCalledTimes(1));
    expect(reminders).toHaveAttribute("aria-checked", "true");
    await userEvent.click(reminders);
    await waitFor(() => expect(screen.getByTestId("reminders-switch")).toHaveAttribute("aria-checked", "false"));
    expect(vi.mocked(api.updatePlatformSettings).mock.calls[1]![0]).toEqual({ accounts_reminders: { enabled: false, sender_academy_id: null, owner_phone: "+201" } });

    await userEvent.click(screen.getByTestId("edit-price-MANAGEMENT"));
    const form = screen.getByTestId("settings-form");
    await userEvent.clear(within(form).getByRole("spinbutton"));
    await userEvent.type(within(form).getByRole("spinbutton"), "1200");
    await userEvent.click(within(form).getByTestId("form-submit"));
    await waitFor(() => expect(vi.mocked(api.updatePlatformSettings).mock.calls[2]![0]).toEqual({ module_pricing: { MANAGEMENT: { price_minor: 120_000, currency: "EGP" } } }));
  });
});

it("lists what the month cost, with the salaries of a team apart from it", async () => {
  const cost = { id: "x1", title: "Servers", scope: null, category: "FIXED" as const, amount_minor: 120_000, spent_on: "2026-11-02", ended_on: null, leads_count: null, customers_count: null, created_by_name: null };
  vi.mocked(getCompany).mockResolvedValue(
    company({ team_mode: true, members: [{ id: "m1", name: "Nour", role: "SUPPORT", salary_minor: 700_000, active: true }], expenses: [cost, { ...cost, id: "x2", category: "VARIABLE", amount_minor: 5_000 }] }),
  );
  vi.mocked(removeExpense).mockResolvedValue(company());
  await open("tab=expenses");
  await waitFor(() => expect(rows()).toEqual(["x1"]));
  expect(screen.getByTestId("costs-total")).toHaveTextContent("1,200");
  expect(screen.getByTestId("costs-wages")).toHaveTextContent("7,000");
  await userEvent.selectOptions(screen.getByTestId("costs-month"), "2026-11");
  expect(rows()).toEqual(["x1", "x2"]);
  // Taking a fixed cost out in a later month says that the earlier ones stay.
  await userEvent.selectOptions(screen.getByTestId("costs-month"), "2026-12");
  await userEvent.click(document.querySelector('[data-row="x1"]')!);
  const form = screen.getByTestId("costs-remove");
  expect(form).toHaveTextContent("يتوقف من ديسمبر");
  await userEvent.type(form.querySelector("textarea")!, "Moved");
  await userEvent.click(within(form).getByTestId("form-submit"));
  await waitFor(() => expect(removeExpense).toHaveBeenCalledWith("x1", "2026-12", "Moved"));
});

describe("a client off the platform", () => {
  const external = book({ account: { ...payer("out", null, { phone: "+2010", notes: "Own server", received: { EGP: 300_000 }, outstanding: { EGP: 600_000 } }), name: "Out" } } as never);

  it("has its agreement, its details, its dues and its payments on one page", async () => {
    vi.mocked(api.getAccount).mockResolvedValue(external);
    openPanel(<AccountPage clientId="out" />);
    expect(await screen.findByTestId("account-facts")).toHaveTextContent("Own server");
    expect(screen.getByTestId("client-agreement")).toHaveTextContent("Monthly plan");
    expect(screen.getByTestId("client-dues")).toHaveTextContent(ar.finance.installmentStatus.OVERDUE);
    expect(screen.getByTestId("client-payments")).toHaveTextContent("1,000");
    await userEvent.click(screen.getByTestId("account-pay"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Out");
  });

  it("is sent to its file when it is on the platform", async () => {
    vi.mocked(api.getAccount).mockResolvedValue(book({ account: payer("acc-q", "q") } as never));
    openPanel(<AccountPage clientId="acc-q" />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/admin/clients/q?tab=subscription"));
    expect(screen.queryByTestId("account-page")).toBeNull();
  });

  it("says when there is no such account, apart from when it could not be read", async () => {
    vi.mocked(api.getAccount).mockRejectedValue(new api.ApiError(404, "NOT_FOUND", "gone"));
    openPanel(<AccountPage clientId="x" />);
    expect(await screen.findByText(text.noAccount)).toBeInTheDocument();
  });
});

describe("one line of an agreement", () => {
  const payload = {
    deal: line("3", "out", 900_000, { kind: "ONE_TIME", billing_interval: null, paid_minor: 300_000, outstanding_minor: 600_000, overdue_minor: 300_000, installments_count: 3, installments_paid: 1 } as never),
    client: { ...payer("out", null), name: "Out" },
    schedule: [
      { id: "i1", deal_id: "3", seq: 1, due_on: "2026-11-01", amount_minor: 300_000, paid_minor: 300_000, remaining_minor: 0, status: "PAID", note: null },
      { id: "i2", deal_id: "3", seq: 2, due_on: "2026-12-01", amount_minor: 300_000, paid_minor: 0, remaining_minor: 300_000, status: "OVERDUE", note: null },
    ],
    payments: [{ id: "p1", deal_id: "3", amount_minor: 300_000, paid_on: "2026-11-02", method: "CASH", reference: null, note: null, created_at: "2026-11-02T09:00:00Z" }],
  };

  it("shows its instalments and payments, and is deleted only after asking", async () => {
    vi.mocked(api.getFinanceDeal).mockResolvedValue(payload as never);
    vi.mocked(api.deleteFinanceDeal).mockResolvedValue({} as never);
    openPanel(<LinePage dealId="3" />);
    expect(await screen.findByTestId("line-amount")).toHaveTextContent("9,000");
    expect(screen.getByTestId("line-amount")).toHaveTextContent("1 من 3");
    expect(screen.getByTestId("line-left")).toHaveTextContent("3,000");
    expect(screen.getByTestId("line-parts")).toHaveTextContent(ar.finance.installmentStatus.OVERDUE);
    expect(screen.getByTestId("client-payments")).toHaveTextContent("3,000");
    await userEvent.click(screen.getByTestId("line-delete"));
    expect(api.deleteFinanceDeal).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByTestId("line-delete-dialog")).getByTestId("form-submit"));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/admin/accounts/out"));
  });
});
