import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
import { stepOf } from "./subscription-actions";
import { SubscriptionsScreen } from "./subscriptions-screen";
import { account, client, due, dues, NOW, service } from "./testing";
import { quietDay } from "./testing-answers";
import { openPanel } from "./testing-panel";
import type { ClientDirectoryEntry } from "./types";

// «الاشتراكات»: who ends when, who owes, and the one step each client is waiting for (docs/superadmin-v2, phase 2).

const nav = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/subscriptions",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";

const text = ar.platform.subscriptions;
const pays = (id: string, next: string, over: Partial<ClientDirectoryEntry> = {}) =>
  client(id, {
    modules: [service()] as never,
    account: account({ id: `acc-${id}`, next_due_on: next }),
    last_login_at: NOW.toISOString(),
    created_at: "2026-01-01T00:00:00Z",
    student_count: 1,
    teacher_count: 1,
    lessons_this_month: 1,
    ...over,
  });
const onTrial = service({ is_trial: true, trial_end: "2026-12-26T00:00:00Z" });
const yearly = account({ id: "acc-year", next_due_on: "2027-06-01", recurring: { deal_id: "y", amount_minor: 1_200_000, list_amount_minor: null, interval: "YEARLY", currency: "EGP" } });

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
  vi.mocked(api.listClients).mockResolvedValue({
    clients: [
      pays("later", "2027-02-01"),
      pays("late", "2026-12-10"),
      pays("soon", "2026-12-28"),
      pays("year", "2027-06-01", { account: yearly }),
      pays("trial", "", { status: "TRIAL", account: null, modules: [onTrial] as never }),
      pays("stopped", "2027-01-01", { status: "SUSPENDED" }),
      pays("reef", "2027-01-02", { client_type: "LMS", modules: [service({ module: "LMS", current_period_end: "2027-05-01T00:00:00Z" })] as never }),
      pays("bare", "", { account: null }),
    ],
  } as never);
  vi.mocked(api.getDues).mockResolvedValue(dues({ late: [due("late")] }));
});

const rows = () => Array.from(document.querySelectorAll("[data-row]")).map((el) => el.getAttribute("data-row"));
const open = async () => {
  openPanel(<SubscriptionsScreen />);
  await screen.findByTestId("subscriptions-table");
};
const tab = (key: string) => userEvent.click(document.querySelector(`[data-tab="${key}"]`)!);

describe("the subscriptions list", () => {
  it("puts whoever ends first at the top, and those with no end last", async () => {
    await open();
    expect(rows()).toEqual(["late", "trial", "soon", "stopped", "later", "reef", "year", "bare"]);
  });

  it("answers each tab's question", async () => {
    await open();
    await tab("week");
    expect(rows()).toEqual(["trial", "soon"]);
    await tab("ended");
    expect(rows()).toEqual(["late"]);
    await tab("trials");
    expect(rows()).toEqual(["trial"]);
    await waitFor(() => expect(api.getDues).toHaveBeenCalled());
    await tab("unpaid");
    expect(rows()).toEqual(["late"]);
  });

  it("opens on the tab its address names", async () => {
    nav.params = new URLSearchParams("tab=trials");
    await open();
    expect(rows()).toEqual(["trial"]);
  });

  it("sums what is paid each cycle, and the month, leaving the suspended out", async () => {
    await open();
    const totals = screen.getByTestId("cycle-totals");
    // Four at 1,000 a month and one at 12,000 a year: 5,000 a month.
    expect(totals).toHaveTextContent("4,000");
    expect(totals).toHaveTextContent("12,000");
    expect(totals).toHaveTextContent("5,000");
    expect(totals).toHaveTextContent("عميل موقوف غير محسوب");
  });
});

describe("the step a client is waiting for", () => {
  it("is a start for a trial, a renewal for a course platform, a payment for a school, an agreement for who has none", () => {
    const step = (over: Partial<ClientDirectoryEntry>) => stepOf({ ...pays("a", "2027-01-01", over), account: "account" in over ? null : account() } as never);
    expect(step({ modules: [onTrial] as never })).toBe("activate");
    expect(step({ client_type: "LMS", modules: [service({ module: "LMS" })] as never })).toBe("renew");
    expect(step({})).toBe("pay");
    expect(step({ account: null })).toBe("agree");
  });

  it("starts from the row: a course platform's renewal asks first, and does not record a payment", async () => {
    vi.mocked(api.renewClientModule).mockResolvedValue({ renewal: { period_end: "2027-06-01T00:00:00Z" }, replayed: false } as never);
    await open();
    await userEvent.click(screen.getByTestId("step-reef"));
    const dialog = screen.getByTestId("renew-dialog");
    expect(dialog).toHaveTextContent(text.renewOnly);
    await userEvent.click(within(dialog).getByTestId("form-submit"));
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledWith("reef", "LMS", expect.any(String)));
    await waitFor(() => expect(api.listClients).toHaveBeenCalledTimes(2));
  });

  it("starts a paid trial's every service at once", async () => {
    vi.mocked(api.activateClientModule).mockResolvedValue({} as never);
    vi.mocked(api.listClients).mockResolvedValue({
      clients: [pays("two", "2027-01-01", { status: "TRIAL", modules: [onTrial, { ...onTrial, module: "WHATSAPP" }, service({ module: "LMS" })] as never })],
    } as never);
    await open();
    await userEvent.click(screen.getByTestId("step-two"));
    await userEvent.click(within(screen.getByTestId("activate-dialog")).getByTestId("form-submit"));
    await waitFor(() => expect(vi.mocked(api.activateClientModule).mock.calls).toEqual([["two", "MANAGEMENT"], ["two", "WHATSAPP"]]));
  });

  it("opens the payment for a school, and the agreement for a client that has none", async () => {
    await open();
    await userEvent.click(screen.getByTestId("step-late"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Client late");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByTestId("step-bare"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Client bare");
  });
});
