import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../../../messages/en.json";
import { SalesScreen } from "./screen";

// Super Admin → Sales: tiles that count every lead and filter the table, a lead's dialog with its
// timeline, and the trial account — opened from the dialog, polled while it builds, and handed over
// as a ready-to-send Arabic message.

vi.mock("@/lib/sales-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sales-api")>()),
  listSalesLeads: vi.fn(),
  createSalesLead: vi.fn(),
  getSalesLead: vi.fn(),
  updateSalesLead: vi.fn(),
  deleteSalesLead: vi.fn(),
  addSalesLeadEvent: vi.fn(),
  openSalesTrial: vi.fn(),
  deleteSalesTrial: vi.fn(),
}));

import * as api from "@/lib/sales-api";

const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {node}
  </NextIntlClientProvider>
);

const counts: api.SalesCounts = { NEW: 3, QUALIFIED: 4, TRIAL: 5, QUOTED: 6, WON: 7, LOST: 8, total: 33, due: 2 };

const lead = (over: Partial<api.SalesLead> = {}): api.SalesLead => ({
  id: "l1",
  name: "Omar Farid",
  academy_name: "Noor Academy",
  phone: "+20 10 1234 5678",
  handle: null,
  source: "FACEBOOK_AD",
  kind: "QURAN",
  students_count: 40,
  stage: "QUALIFIED",
  offer: null,
  follow_up_on: "2026-12-01",
  follow_up_due: true,
  last_contact_at: null,
  lost_reason: null,
  note: null,
  trial: null,
  created_at: "2026-11-30T10:00:00Z",
  updated_at: "2026-11-30T10:00:00Z",
  ...over,
});

const readyTrial: api.SalesTrial = {
  status: "READY",
  kind: "quran",
  academy_id: "a1",
  academy_name: "Noor Academy",
  url: "https://try-noor.acadmyq.com/login",
  email: "owner@try-noor.demo",
  password: "Noor-4821",
  expires_at: "2026-12-07T10:00:00Z",
  last_login_at: null,
  error: null,
};

const buildingTrial: api.SalesTrial = {
  ...readyTrial,
  status: "BUILDING",
  academy_id: null,
  url: null,
  email: null,
  password: null,
  expires_at: null,
};

const events: api.SalesLeadEvent[] = [
  { id: "e2", kind: "CONTACT", body: "Sent the price list", actor_name: "Ahmed", created_at: "2026-12-01T12:00:00Z" },
  { id: "e1", kind: "NOTE", body: "Runs the academy from Excel sheets", actor_name: "Ahmed", created_at: "2026-11-30T11:00:00Z" },
];

function serve(row: api.SalesLead, timeline: api.SalesLeadEvent[] = events) {
  vi.mocked(api.listSalesLeads).mockResolvedValue({ rows: [row], total: 1, page: 1, pageSize: 25, counts });
  vi.mocked(api.getSalesLead).mockResolvedValue({ lead: row, events: timeline });
}

const lastFilter = () => vi.mocked(api.listSalesLeads).mock.calls.at(-1)?.[0]?.filter ?? {};

async function openLead(user: ReturnType<typeof userEvent.setup>) {
  const table = await screen.findByTestId("dt-table");
  await user.click(await within(table).findByText("Omar Farid"));

  return screen.findByTestId("lead-detail");
}

describe("SalesScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the whole-list counts on the tiles", async () => {
    serve(lead());
    render(wrap(<SalesScreen />));

    await waitFor(() => expect(screen.getByTestId("sales-tile-due")).toHaveTextContent("2"));
    expect(screen.getByTestId("sales-tile-NEW")).toHaveTextContent("3");
    expect(screen.getByTestId("sales-tile-TRIAL")).toHaveTextContent("5");
    expect(screen.getByTestId("sales-tile-WON")).toHaveTextContent("7");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sales");
  });

  it("filters the table from a tile, and clears it from the same tile", async () => {
    serve(lead());
    const user = userEvent.setup();
    render(wrap(<SalesScreen />));
    await screen.findByTestId("dt-table");

    await user.click(screen.getByTestId("sales-tile-TRIAL"));
    await waitFor(() => expect(lastFilter()).toEqual({ stage: "TRIAL" }));
    await waitFor(() => expect(screen.getByTestId("sales-tile-TRIAL")).toHaveAttribute("aria-pressed", "true"));

    await user.click(screen.getByTestId("sales-tile-due"));
    await waitFor(() => expect(lastFilter()).toEqual({ due: "1" }));
    await waitFor(() => expect(screen.getByTestId("sales-tile-due")).toHaveAttribute("aria-pressed", "true"));

    await user.click(screen.getByTestId("sales-tile-due"));
    await waitFor(() => expect(lastFilter()).toEqual({}));
  });

  it("opens a lead on its timeline and logs a contact", async () => {
    serve(lead());
    const contacted = lead({ last_contact_at: "2026-12-02T09:00:00Z" });
    vi.mocked(api.addSalesLeadEvent).mockResolvedValue({
      event: { id: "e3", kind: "CONTACT", body: "Called, wants a trial", actor_name: "Ahmed", created_at: "2026-12-02T09:00:00Z" },
      lead: contacted,
    });
    const user = userEvent.setup();
    render(wrap(<SalesScreen />));

    const detail = await openLead(user);
    expect(api.getSalesLead).toHaveBeenCalledWith("l1");
    expect(await within(detail).findByText("Sent the price list")).toBeInTheDocument();
    expect(within(detail).getByText("Runs the academy from Excel sheets")).toBeInTheDocument();
    expect(within(detail).getByTestId("lead-whatsapp")).toHaveAttribute("href", "https://wa.me/201012345678");

    await user.type(within(detail).getByTestId("note-body"), "Called, wants a trial");
    await user.click(within(detail).getByTestId("note-contacted"));
    await user.click(within(detail).getByTestId("note-add"));

    await waitFor(() =>
      expect(api.addSalesLeadEvent).toHaveBeenCalledWith("l1", { kind: "CONTACT", body: "Called, wants a trial" }),
    );
    const rows = await within(detail).findAllByTestId("timeline-event");
    expect(rows[0]).toHaveTextContent("Called, wants a trial");
  });

  it("saves the stage and a quick follow-up date the moment they change", async () => {
    serve(lead());
    vi.mocked(api.updateSalesLead).mockImplementation(async (_id, patch) => ({
      lead: lead({ ...(patch as Partial<api.SalesLead>) }),
      counts,
    }));
    const user = userEvent.setup();
    render(wrap(<SalesScreen />));
    const detail = await openLead(user);

    await user.selectOptions(within(detail).getByTestId("lead-stage"), "QUOTED");
    await waitFor(() => expect(api.updateSalesLead).toHaveBeenCalledWith("l1", { stage: "QUOTED" }));

    await user.click(within(detail).getByTestId("follow-clear"));
    await waitFor(() => expect(api.updateSalesLead).toHaveBeenCalledWith("l1", { follow_up_on: null }));
  });

  it("opens a trial account with the lead's academy name and its matching sample", async () => {
    serve(lead());
    vi.mocked(api.openSalesTrial).mockResolvedValue({ lead: lead({ trial: buildingTrial }) });
    const user = userEvent.setup();
    render(wrap(<SalesScreen />));
    const detail = await openLead(user);

    expect(within(detail).getByTestId("trial-academy-name")).toHaveValue("Noor Academy");
    expect(within(detail).getByTestId("trial-kind")).toHaveValue("quran");
    // From here on the server has the lead with its trial building.
    vi.mocked(api.getSalesLead).mockResolvedValue({ lead: lead({ trial: buildingTrial }), events: [] });
    await user.click(within(detail).getByTestId("trial-open"));

    await waitFor(() =>
      expect(api.openSalesTrial).toHaveBeenCalledWith("l1", { kind: "quran", academy_name: "Noor Academy" }),
    );
    expect(await within(detail).findByTestId("trial-building")).toBeInTheDocument();
  });

  it("asks again while the account builds, until it is ready", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const building = lead({ trial: buildingTrial });
    vi.mocked(api.listSalesLeads).mockResolvedValue({ rows: [building], total: 1, page: 1, pageSize: 25, counts });
    vi.mocked(api.getSalesLead)
      .mockResolvedValueOnce({ lead: building, events: [] })
      .mockResolvedValue({ lead: lead({ trial: readyTrial }), events: [] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(wrap(<SalesScreen />));
    const detail = await openLead(user);
    expect(await within(detail).findByTestId("trial-building")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });

    expect(await within(detail).findByTestId("trial-ready")).toBeInTheDocument();
    expect(vi.mocked(api.getSalesLead).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("shows a ready account's login and copies the Arabic message", async () => {
    serve(lead({ trial: readyTrial, stage: "TRIAL" }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    // After setup(): user-event installs its own clipboard stub on `navigator`.
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(wrap(<SalesScreen />));
    const detail = await openLead(user);

    const ready = await within(detail).findByTestId("trial-ready");
    expect(within(ready).getByTestId("trial-url")).toHaveAttribute("href", "https://try-noor.acadmyq.com/login");
    expect(within(ready).getByTestId("trial-email")).toHaveTextContent("owner@try-noor.demo");
    expect(within(ready).getByTestId("trial-password")).toHaveTextContent("Noor-4821");
    expect(within(ready).getByText("Never opened")).toBeInTheDocument();

    const expected = [
      "جهزتلك الحساب التجريبي باسم Noor Academy:",
      "https://try-noor.acadmyq.com/login",
      "الإيميل: owner@try-noor.demo",
      "الباسورد: Noor-4821",
      "",
      "فيه طلاب ومعلمين وحصص جاهزين. جرب تسجل حضور حصة وشوف الفاتورة والمرتب بيتحسبوا لوحدهم.",
      "الحساب شغال لحد 7/12.",
    ].join("\n");
    expect(within(ready).getByTestId("trial-message").textContent).toBe(expected);

    await user.click(within(ready).getByTestId("trial-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expected));
    expect(await within(ready).findByText("Copied")).toBeInTheDocument();
  });

  it("deletes a trial account only after the in-dialog confirmation", async () => {
    serve(lead({ trial: readyTrial, stage: "TRIAL" }));
    vi.mocked(api.deleteSalesTrial).mockResolvedValue({ lead: lead({ trial: null }) });
    const user = userEvent.setup();
    render(wrap(<SalesScreen />));
    const detail = await openLead(user);

    await user.click(await within(detail).findByTestId("trial-delete"));
    expect(api.deleteSalesTrial).not.toHaveBeenCalled();
    vi.mocked(api.getSalesLead).mockResolvedValue({ lead: lead({ trial: null }), events: [] });
    await user.click(within(detail).getByTestId("trial-delete-yes"));

    await waitFor(() => expect(api.deleteSalesTrial).toHaveBeenCalledWith("l1"));
    expect(await within(detail).findByTestId("trial-form")).toBeInTheDocument();
  });
});
