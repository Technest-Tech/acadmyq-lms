import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { account, book, coursePlatform, detail, dues, proof, service } from "../testing";
import { quietDay } from "../testing-answers";
import { openPanel } from "../testing-panel";
import { ClientFileScreen } from "./screen";

// «الاشتراك والحساب»: the agreement, the period it pays for, what is owed and what came in.

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams("tab=subscription") }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/clients/c1",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";

const text = ar.platform.file;
const END = "2027-03-10T12:00:00Z";
const PAST = "2026-11-10T12:00:00Z";

beforeEach(quietDay);

const open = async (client: api.ClientDetail = detail(), permissions?: string[]) => {
  vi.mocked(api.getClient).mockResolvedValue(client);
  const view = openPanel(<ClientFileScreen clientId="c1" />, permissions);
  await screen.findByTestId("client-money-tab");
  return view;
};

describe("a client's agreement and payments", () => {
  it("shows each line and its price, what is late, and what came in", async () => {
    await open(detail({ account: account({ next_due_on: "2026-12-10", has_overdue: true, overdue: { EGP: 100_000 } }) }));
    const agreement = screen.getByTestId("client-agreement");
    expect(agreement).toHaveTextContent("Monthly plan");
    expect(screen.getByTestId("agreement-owed")).toHaveTextContent("1,000");
    expect(screen.getByTestId("period-state")).toHaveTextContent(text.period.over);
    expect(screen.getByTestId("client-dues")).toHaveTextContent(ar.finance.installmentStatus.OVERDUE);
    // The English name of a line does not drag the date after it to its wrong side in the Arabic panel.
    expect(screen.getByTestId("client-dues").textContent).toContain("\u2068Monthly plan\u2069 · ");

    // One amount in the table and in its details.
    const paid = screen.getByTestId("client-payments").querySelector('[data-cell="amount"]')!;
    expect(paid).toHaveTextContent("1,000");
    await userEvent.click(paid);
    const details = await screen.findByTestId("payment-details");
    expect(details).toHaveTextContent("1,000");
    expect(details).toHaveTextContent("TRX-1");
  });

  it("writes the reminder with the due amounts and the pay link, ready to send by hand", async () => {
    await open();
    const href = decodeURIComponent(screen.getByTestId("money-reminder").getAttribute("href")!);
    expect(href).toContain("wa.me/201001234567");
    expect(href).toContain("Monthly plan");
    expect(href).toContain("https://pay.test/tok");
  });

  it("asks for an agreement where there is none, and never calls an unread account an empty one", async () => {
    vi.mocked(api.getClientAccount).mockResolvedValue({ account: null } as never);
    const first = await open(detail({ account: null }));
    expect(screen.getByTestId("set-agreement")).toBeInTheDocument();
    expect(screen.queryByTestId("client-payments")).toBeNull();
    first.unmount();

    vi.mocked(api.getClientAccount).mockRejectedValue(new Error("down"));
    await open(detail({ account: null }));
    expect(screen.queryByTestId("set-agreement")).toBeNull();
    expect(screen.getByTestId("client-money-tab")).toHaveTextContent(text.unread);
  });

  it("puts a transfer that waits for a yes before recording a new payment", async () => {
    const waiting = proof("c1", { client_id: "acc-c1", amount_minor: 100_000 });
    vi.mocked(api.getClientAccount).mockResolvedValue(book({ submissions: [waiting, { ...waiting, id: "old", status: "REJECTED" }] }));
    vi.mocked(api.getDues).mockResolvedValue(dues({ proofs: [waiting] }));
    vi.mocked(api.fetchProofScreenshot).mockRejectedValue(new Error("none"));
    await open();
    expect(within(screen.getByTestId("client-proofs")).getAllByRole("button")).toHaveLength(1);
    expect(screen.getByTestId("client-money")).toHaveTextContent(text.reviewProof);
    await userEvent.click(screen.getByTestId("client-money"));
    expect(await screen.findByTestId("proof-review")).toBeInTheDocument();
  });
});

describe("a course platform's paid period", () => {
  const platform = (end: string, over: Partial<api.ModuleSubscription> = {}) =>
    detail({ client: { client_type: "LMS" }, modules: [service({ module: "LMS", current_period_end: end, billing_interval: "YEARLY", ...over })] });
  const period = (state: string, end: string, over: Record<string, unknown> = {}) =>
    coursePlatform({
      period: {
        module: "LMS",
        standing: { state, ends_at: end, days_left: null, since: end, interval: "YEARLY", warn: false },
        activated_at: null,
        current_period_start: null,
        current_period_end: end,
        renewals: [],
        ...over,
      },
    } as never);
  const renewed = (reference: string) => ({ subscription: {}, renewal: { id: "r1", reference, period_start: END, period_end: "2028-03-10T12:00:00Z", created_at: END }, replayed: false }) as never;
  const confirm = () => userEvent.click(within(screen.getByTestId("renew-dialog")).getByTestId("form-submit"));

  it("flags a period that ended without a renewal, with no renewal for who has no right to it", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(period("ended", PAST));
    await open(platform(PAST), ["academy.read", "platform.manage"]);
    expect(screen.getByTestId("lms-period-ended")).toBeInTheDocument();
    expect(screen.getByTestId("period-state")).toHaveTextContent(text.period.over);
    expect(screen.queryByTestId("period-step")).toBeNull();
  });

  it("lists the renewals by their payment's reference", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(
      period("active", END, { renewals: [{ id: "r1", reference: "pay-2027", period_start: PAST, period_end: END, created_at: PAST }] }),
    );
    await open(platform(END));
    expect(screen.getByTestId("lms-period-renewals")).toHaveTextContent("pay-2027");
    expect(screen.queryByTestId("lms-period-ended")).toBeNull();
  });

  it("renews only on the confirmation, and sends the same reference again on a retry", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(period("ended", PAST));
    vi.mocked(api.renewClientModule).mockRejectedValueOnce(new Error("network")).mockImplementation(async (_c, _m, reference) => renewed(reference));
    await open(platform(PAST));
    await userEvent.click(screen.getByTestId("period-step"));
    expect(screen.getByTestId("renew-dialog")).toHaveTextContent(ar.platform.subscriptions.renewOnly);
    expect(api.renewClientModule).not.toHaveBeenCalled();

    await confirm();
    expect(await screen.findByText("network")).toBeInTheDocument();
    await confirm();
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.renewClientModule).mock.calls;
    expect(first?.slice(0, 2)).toEqual(["c1", "LMS"]);
    expect(first?.[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.[2]).toBe(first?.[2]);
    await waitFor(() => expect(screen.queryByTestId("renew-dialog")).toBeNull());
  });

  it("sends the payment's own reference when it is typed, and a new one for the next renewal", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(period("active", END));
    vi.mocked(api.renewClientModule).mockImplementation(async (_c, _m, reference) => renewed(reference));
    await open(platform(END));
    await userEvent.click(screen.getByTestId("period-step"));
    await userEvent.type(within(screen.getByTestId("renew-dialog")).getByRole("textbox"), "  TRX-991 ");
    await confirm();
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledWith("c1", "LMS", "TRX-991"));
    await waitFor(() => expect(screen.queryByTestId("renew-dialog")).toBeNull());

    await userEvent.click(screen.getByTestId("period-step"));
    await confirm();
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.renewClientModule).mock.calls[1]?.[2]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("offers a trial its start, and more days, but no renewal", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(period("trial", END));
    vi.mocked(api.extendClientModuleTrial).mockResolvedValue({} as never);
    await open(platform(END, { is_trial: true, trial_end: END }));
    expect(screen.getByTestId("period-step")).toHaveTextContent(text.activate);
    await userEvent.click(screen.getByTestId("period-extend"));
    await userEvent.click(within(screen.getByTestId("extend-service")).getByTestId("form-submit"));
    await waitFor(() => expect(api.extendClientModuleTrial).toHaveBeenCalledWith("c1", "LMS", 7));
  });

  it("renews an old client's courses on the service their period was sold with", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(period("ended", PAST, { module: "MANAGEMENT" }));
    vi.mocked(api.renewClientModule).mockImplementation(async (_c, _m, reference) => renewed(reference));
    await open(detail({ modules: [service({ current_period_end: PAST }), service({ module: "LMS" })] }));
    // The school's own step is its payment; its courses have a line and a renewal of their own.
    expect(screen.getByTestId("courses-period")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("courses-renew"));
    await confirm();
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledWith("c1", "MANAGEMENT", expect.stringMatching(/^[0-9a-f-]{36}$/)));
  });
});
