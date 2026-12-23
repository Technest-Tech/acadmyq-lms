import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { client as plain, company, due, dues, expense, lead, payment, whatsappModule } from "../testing";
import { quietDay } from "../testing-answers";
import { InScope, openPanel } from "../testing-panel";
import { PerformanceScreen } from "./performance-screen";

// «أداء الشركة»: the month's money by service and by client, how it moves, and what may grow.

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/admin/performance", useSearchParams: () => nav.params };
});
vi.mock("@/lib/export-excel", () => ({ exportRowsToExcel: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";
import * as desk from "@/lib/company-api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { listSalesLeads } from "@/lib/sales-api";

const text = ar.platform.performance;
const client: typeof plain = (id, over) =>
  plain(id, { created_at: "2026-01-01T08:00:00Z", last_login_at: "2026-12-22T08:00:00Z", student_count: 0, teacher_count: 0, account: { id: `acc-${id}` } as never, ...over });
const rows = (list: unknown[]) => ({ rows: list, total: list.length, page: 1, pageSize: 100 }) as never;
const value = (id: string) => screen.getByTestId(id).querySelector("strong")?.textContent;
const show = (id: string) => screen.getByTestId(id).querySelector("b")?.textContent;

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
  vi.mocked(api.listClients).mockResolvedValue({
    clients: [
      client("q", { student_count: 30, teacher_count: 4, modules: [whatsappModule()] }),
      client("c", { client_type: "LMS", student_count: 5, status: "SUSPENDED" }),
      client("t", { status: "TRIAL", last_login_at: null }),
    ],
  } as never);
  vi.mocked(api.listFinancePayments).mockResolvedValue(
    rows([payment("acc-q", "2026-12-20", 900_000, { kind: "SUBSCRIPTION" }), payment("acc-c", "2026-12-21", 300_000, { kind: "ONE_TIME" }), payment("acc-q", "2026-11-20", 400_000)]),
  );
  vi.mocked(api.getDues).mockResolvedValue(dues({ week: [due("q", { days_late: -3 })] }));
  vi.mocked(listSalesLeads).mockResolvedValue(rows([lead("1", { stage: "WON" }), lead("2", { stage: "LOST" })]));
  vi.mocked(desk.getCompany).mockResolvedValue(company({ expenses: [expense("e", 200_000)], client_costs: [{ client_id: "q", monthly_minor: 50_000 }] }));
});

it("sums the month up, and says how it got there", async () => {
  openPanel(<PerformanceScreen />);
  await waitFor(() => expect(value("metric-income")).toBe("12,000 ج.م"));
  expect([value("metric-direct"), value("metric-spent"), value("metric-net")]).toEqual(["500 ج.م", "2,000 ج.م", "9,500 ج.م"]);
  expect(screen.getByTestId("metric-direct")).toHaveTextContent("عميلان بلا تكلفة مسجلة");
  expect(screen.getByTestId("metric-income")).toHaveAttribute("href", "/admin/accounts?tab=payments&state=2026-12");
  // Nothing in a foreign currency, so no rate is asked for.
  expect(desk.getCompanyRates).not.toHaveBeenCalled();

  await userEvent.click(screen.getByTestId("metric-net"));
  expect(screen.getByTestId("net-explained")).toHaveTextContent("9,500 ج.م");
});

it("shows what may grow, from the clients, the dues and the leads", async () => {
  openPanel(<PerformanceScreen />);
  await waitFor(() => expect(show("growth-renewals")).toBe("1,000 ج.م"));
  await waitFor(() => expect(show("growth-won")).toBe("50%"));
  expect(["active", "trials", "suspended", "people", "lost"].map((key) => show(`growth-${key}`))).toEqual(["1", "1", "1", "35 / 4", "1"]);
});

it("draws the period with the one before it, and reads any point of it", async () => {
  openPanel(<PerformanceScreen />);
  await waitFor(() => expect(screen.getByTestId("trend-total")).toHaveTextContent("12,000 ج.م"));
  fireEvent.keyDown(screen.getByTestId("trend-lines"), { key: "ArrowLeft" });
  expect(screen.getByTestId("trend-tip")).toHaveTextContent("حتى 19 ديسمبر0 ج.م");
  fireEvent.keyDown(screen.getByTestId("trend-lines"), { key: "ArrowRight" });
  expect(screen.getByTestId("trend-tip")).toHaveTextContent("حتى 22 ديسمبر12,000 ج.مالسابقة 4,000 ج.م");

  await userEvent.click(screen.getByTestId("trend-compare"));
  expect(screen.queryByTestId("trend-before")).toBeNull();
  await userEvent.selectOptions(screen.getByTestId("trend-range"), "months");
  expect(within(screen.getByTestId("trend-table")).getByText("نوفمبر 2026").nextElementSibling).toHaveTextContent("4,000 ج.م");
});

it("brings foreign money to pounds, or names it when the rate is not known", async () => {
  vi.mocked(api.listFinancePayments).mockResolvedValue(rows([payment("acc-q", "2026-12-20", 10_000, { currency: "USD" }), payment("acc-q", "2026-12-20", 100_000)]));
  vi.mocked(desk.getCompanyRates).mockResolvedValue({ home: "EGP", toHome: { USD: 50 } });
  const { unmount } = openPanel(<PerformanceScreen />);
  await waitFor(() => expect(value("metric-income")).toBe("6,000 ج.م"));
  expect(screen.getByTestId("services-month")).toHaveTextContent(text.converted);
  unmount();

  vi.mocked(desk.getCompanyRates).mockResolvedValue(null);
  openPanel(<PerformanceScreen />);
  await waitFor(() => expect(screen.getByTestId("performance-left")).toHaveTextContent("100 US$"));
  expect(value("metric-income")).toBe("1,000 ج.م");
});

it("exports the month, with its total", async () => {
  openPanel(<PerformanceScreen />);
  await waitFor(() => expect(screen.getByTestId("performance-export")).toBeEnabled());
  await userEvent.click(screen.getByTestId("performance-export"));
  const { rows: lines, columns } = vi.mocked(exportRowsToExcel).mock.calls[0]![0];
  expect(lines.map((line) => columns.map((column) => column.value(line)))).toEqual([
    ["أكاديميات القرآن", 2, 9000, 500, 0, 8500],
    ["السناتر والتدريب", 0, 0, 0, 0, 0],
    ["منصات الكورسات", 1, 3000, 0, 0, 3000],
    ["واتساب", 1, 0, 0, 0, 0],
    [text.line.shared, null, null, null, 2000, -2000],
    [text.total, 3, 12000, 500, 2000, 9500],
  ]);
});

it("shows each client's margin, and takes the cost nobody had written down", async () => {
  nav.params = new URLSearchParams("tab=margin");
  vi.mocked(desk.setClientCost).mockResolvedValue(company({ client_costs: [{ client_id: "q", monthly_minor: 50_000 }, { client_id: "c", monthly_minor: 12_000 }] }));
  openPanel(<PerformanceScreen />);
  await screen.findByText("Client q");
  const names = () => within(screen.getByTestId("margin-table")).getAllByRole("link").map((link) => link.textContent);
  expect(names()).toEqual(["Client q", "Client t", "Client c"]);
  expect(screen.getByTestId("cost-c")).toHaveTextContent(text.margin.unknown);

  await userEvent.click(screen.getByTestId("cost-c"));
  await userEvent.type(within(screen.getByTestId("client-cost-form")).getByRole("spinbutton"), "120");
  await userEvent.click(screen.getByTestId("form-submit"));
  await waitFor(() => expect(names()).toEqual(["Client c", "Client q", "Client t"]));
  expect(desk.setClientCost).toHaveBeenCalledWith("c", 12_000);
  await userEvent.click(screen.getByTestId("margin-order"));
  expect(names()).toEqual(["Client q", "Client c", "Client t"]);
});

it("reads where the leads stand and who needs a call", async () => {
  nav.params = new URLSearchParams("tab=conversion");
  openPanel(<PerformanceScreen />);
  await waitFor(() => expect(show("stage-WON")).toBe("1"));
  expect(within(screen.getByTestId("stage-LOST")).getByRole("link")).toHaveAttribute("href", "/admin/sales?stage=LOST");
  await waitFor(() => expect(show("follow-renewed")).toBe("1"));
  expect([show("follow-unstarted"), show("follow-suspended"), show("follow-ended")]).toEqual(["1", "1", "0"]);
});

it("keeps the company's own costs out of one service", async () => {
  openPanel(
    <InScope scope="courses">
      <PerformanceScreen />
    </InScope>,
  );
  await waitFor(() => expect(value("metric-income")).toBe("3,000 ج.م"));
  expect(value("metric-spent")).toBe("0 ج.م");
  expect(within(screen.getByTestId("services-table")).getAllByRole("row")).toHaveLength(2);
});

it("shows no money to someone who may only read the clients", async () => {
  openPanel(<PerformanceScreen />, ["academy.read"]);
  await waitFor(() => expect(show("growth-active")).toBe("1"));
  expect(screen.queryByTestId("metric-income")).toBeNull();
  expect(screen.queryByTestId("performance-tabs")).toBeNull();
  expect(api.listFinancePayments).not.toHaveBeenCalled();
});
