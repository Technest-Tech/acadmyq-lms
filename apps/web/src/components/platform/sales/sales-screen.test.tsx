import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { booking, company, lead } from "../testing";
import { quietDay } from "../testing-answers";
import { InScope, openPanel, OWNER } from "../testing-panel";
import { SalesScreen } from "./sales-screen";

// «المبيعات والتسويق»: the leads and their drawer, the demos booked, and the campaigns.

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/admin/sales", useSearchParams: () => nav.params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";
import * as desk from "@/lib/company-api";
import * as sales from "@/lib/sales-api";

const text = ar.platform.sales;
const page = <T,>(rows: T[]) => ({ rows, total: rows.length, page: 1, pageSize: 100 }) as never;
const LEADS = [
  lead("a", { academy_name: "Bright", name: "Mona", phone: "+201012345678", note: "Wants a demo" }),
  lead("b", { kind: "COURSES", stage: "TRIAL", follow_up_due: false, follow_up_on: "2027-01-02" }),
];
const READY = {
  status: "READY",
  kind: "quran",
  academy_id: "try1",
  academy_name: "Bright",
  url: "https://try-bright.test/login",
  email: "owner@try.test",
  password: "Bright-1",
  expires_at: "2026-12-27T10:00:00Z",
  last_login_at: null,
  error: null,
} as const;

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
  vi.mocked(sales.listSalesLeads).mockResolvedValue(page(LEADS));
  vi.mocked(sales.getSalesLead).mockImplementation(async (id) => ({ lead: LEADS.find((row) => row.id === id)!, events: [{ id: "e1", kind: "STAGE", body: "NEW → QUALIFIED", actor_name: "Sara", created_at: "2026-12-20T10:00:00Z" }] }));
});

const rows = () => Array.from(document.querySelectorAll("[data-row]")).map((el) => el.getAttribute("data-row"));
const open = async (query = "", { scope, permissions }: { scope?: "courses"; permissions?: string[] } = {}) => {
  nav.params = new URLSearchParams(query);
  openPanel(scope ? <InScope scope={scope}><SalesScreen /></InScope> : <SalesScreen />, permissions);
  await screen.findByTestId("sales");
};
const field = (form: HTMLElement, name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const drawer = async (id = "a") => {
  await open(`lead=${id}`);
  const box = await screen.findByTestId("lead-drawer");
  await within(box).findByTestId("lead-history");
  return box;
};

describe("the leads", () => {
  it("show where each stands, and narrow by stage, by what is due and by scope", async () => {
    await open();
    await waitFor(() => expect(rows()).toEqual(["a", "b"]));
    expect(screen.getByTestId("leads-stage")).toHaveTextContent(`${text.due} (1)`);
    await userEvent.selectOptions(screen.getByTestId("leads-stage"), "TRIAL");
    expect(rows()).toEqual(["b"]);
    await userEvent.selectOptions(screen.getByTestId("leads-stage"), "due");
    expect(rows()).toEqual(["a"]);
  });

  it("follow the scope chosen at the top, where the product select has nothing to add", async () => {
    await open("", { scope: "courses" });
    await waitFor(() => expect(rows()).toEqual(["b"]));
    expect(screen.queryByTestId("leads-product")).toBeNull();
  });

  it("say so when they could not be read, instead of an empty list", async () => {
    vi.mocked(sales.listSalesLeads).mockRejectedValue(new Error("down"));
    await open();
    expect(await screen.findByText(text.failed)).toBeInTheDocument();
  });

  it("a new one is sent with a clean number, and a number that is not one is refused", async () => {
    vi.mocked(sales.createSalesLead).mockResolvedValue({ lead: lead("n") });
    await open();
    await userEvent.click(screen.getByTestId("sales-new"));
    const form = screen.getByTestId("new-lead");
    await userEvent.type(field(form, "name"), "Huda");
    await userEvent.type(field(form, "phone"), "later");
    await userEvent.click(within(form).getByTestId("form-submit"));
    expect(within(form).getByRole("alert")).toHaveTextContent(text.form.wrongPhone);
    await userEvent.clear(field(form, "phone"));
    await userEvent.type(field(form, "phone"), "+20 100 123 4567");
    await userEvent.click(within(form).getByTestId("form-submit"));
    await waitFor(() => expect(screen.queryByTestId("new-lead")).toBeNull());
    expect(sales.createSalesLead).toHaveBeenCalledWith(expect.objectContaining({ name: "Huda", phone: "+201001234567", academy_name: null, follow_up_on: "2026-12-22" }));
  });
});

describe("one lead", () => {
  it("opens from its address with its number, its note and its history in our own words", async () => {
    const box = await drawer();
    expect(within(box).getByText("Wants a demo")).toBeInTheDocument();
    expect(within(box).getByTestId("lead-whatsapp")).toHaveAttribute("href", "https://wa.me/201012345678");
    expect(await within(box).findByTestId("lead-event")).toHaveTextContent(`${text.stage.NEW} إلى ${text.stage.QUALIFIED}`);
    expect(within(box).getByTestId("lead-to-client")).toHaveAttribute("href", expect.stringContaining("name=Bright"));
  });

  it("moves its follow-up at once", async () => {
    const box = await drawer();
    vi.mocked(sales.updateSalesLead).mockResolvedValue({ lead: { ...LEADS[0]!, follow_up_on: "2026-12-25", follow_up_due: false }, counts: {} as never });
    await userEvent.click(within(box).getByTestId("follow-in3"));
    expect(sales.updateSalesLead).toHaveBeenCalledWith("a", { follow_up_on: "2026-12-25" });
  });

  it("is not lost without a reason, and any other note goes to its history", async () => {
    const box = await drawer();
    vi.mocked(sales.updateSalesLead).mockResolvedValue({ lead: LEADS[0]!, counts: {} as never });
    vi.mocked(sales.addSalesLeadEvent).mockResolvedValue({ lead: LEADS[0]!, event: {} as never });
    await userEvent.click(within(box).getByTestId("lead-update"));
    const form = screen.getByTestId("update-lead");
    await userEvent.selectOptions(field(form, "stage"), "LOST");
    await userEvent.click(within(form).getByTestId("form-submit"));
    expect(within(form).getByRole("alert")).toHaveTextContent(text.lossNeeded);
    expect(sales.updateSalesLead).not.toHaveBeenCalled();
    await userEvent.selectOptions(field(form, "stage"), "QUOTED");
    await userEvent.type(field(form, "note"), "Sent the price");
    await userEvent.click(within(form).getByTestId("form-submit"));
    await waitFor(() => expect(sales.addSalesLeadEvent).toHaveBeenCalledWith("a", { kind: "NOTE", body: "Sent the price" }));
    expect(sales.updateSalesLead).toHaveBeenCalledWith("a", { stage: "QUOTED", follow_up_on: "2026-12-22" });
  });

  it("is handed to a teammate only when there is a team", async () => {
    const box = await drawer();
    await userEvent.click(within(box).getByTestId("lead-update"));
    expect(field(screen.getByTestId("update-lead"), "member")).toBeNull();
  });

  it("is given to a teammate from the same form", async () => {
    vi.mocked(desk.getCompany).mockResolvedValue(company({ team_mode: true, members: [{ id: "m1", name: "Nour", role: "SALES", salary_minor: 0, active: true }] }));
    vi.mocked(sales.updateSalesLead).mockResolvedValue({ lead: LEADS[0]!, counts: {} as never });
    vi.mocked(desk.markWork).mockResolvedValue(company());
    const box = await drawer();
    await userEvent.click(within(box).getByTestId("lead-update"));
    const form = screen.getByTestId("update-lead");
    await userEvent.selectOptions(field(form, "member"), "m1");
    await userEvent.click(within(form).getByTestId("form-submit"));
    await waitFor(() => expect(desk.markWork).toHaveBeenCalledWith({ item: "lead:a", member_id: "m1" }));
  });

  it("shows a ready trial with its login and the message to send, and keeps the lead while it stands", async () => {
    vi.mocked(sales.getSalesLead).mockResolvedValue({ lead: { ...LEADS[0]!, trial: READY }, events: [] });
    const box = await drawer();
    await within(box).findByTestId("trial-ready");
    expect(within(box).getByTestId("trial-password")).toHaveTextContent("Bright-1");
    expect(within(box).getByTestId("trial-message")).toHaveTextContent("https://try-bright.test/login");
    expect(within(box).getByTestId("lead-client")).toHaveAttribute("href", "/admin/clients/try1");
    await userEvent.click(within(box).getByTestId("lead-delete"));
    await userEvent.click(within(screen.getByTestId("lead-delete-confirm")).getByTestId("form-submit"));
    expect(sales.deleteSalesLead).not.toHaveBeenCalled();
  });

  it("clears a failed trial the server still holds, then builds it again", async () => {
    vi.mocked(sales.getSalesLead).mockResolvedValue({ lead: { ...LEADS[0]!, trial: { ...READY, status: "FAILED", error: "No disk" } }, events: [] });
    vi.mocked(sales.openSalesTrial).mockRejectedValueOnce(new api.ApiError(422, "taken")).mockResolvedValue({ lead: LEADS[0]! });
    vi.mocked(sales.deleteSalesTrial).mockResolvedValue({ lead: LEADS[0]! });
    const box = await drawer();
    await userEvent.click(await within(box).findByTestId("trial-retry"));
    await waitFor(() => expect(sales.openSalesTrial).toHaveBeenCalledTimes(2));
    expect(sales.deleteSalesTrial).toHaveBeenCalledOnce();
  });
});

describe("the demos", () => {
  beforeEach(() => {
    vi.mocked(api.listDemoBookings).mockResolvedValue({
      bookings: [booking("1", "2026-12-23T12:00:00Z", { message_kind: "BOOKED", message_status: "FAILED" }), booking("2", "2026-12-24T12:00:00Z", { product: "COURSE_PLATFORM", meeting_url: "https://meet.test/x" })],
    });
    vi.mocked(api.listDemoSlots).mockResolvedValue({ slots: [{ at: 1798200000, booked: false }, { at: 1798203600, booked: true }] });
  });

  it("say what became of the visitor's message, and which meeting has no link", async () => {
    await open("tab=bookings");
    const table = await screen.findByTestId("bookings-table");
    const first = table.querySelector('[data-row="1"]')!;
    expect(first).toHaveTextContent(text.booking.state.FAILED);
    expect(first).toHaveTextContent(text.booking.noLink);
    expect(table.querySelector('[data-row="2"]')).toHaveTextContent(text.booking.linked);
  });

  it("one opens with what is done about it: the link, another time, and cancelling", async () => {
    vi.mocked(api.setDemoBookingLink).mockResolvedValue({ bookings: [] });
    await open("tab=bookings&booking=1");
    const box = await screen.findByTestId("booking-drawer");
    await userEvent.click(within(box).getByTestId("booking-link"));
    const form = screen.getByTestId("booking-link-form");
    await userEvent.type(field(form, "url"), "meet.test/y");
    await userEvent.click(within(form).getByTestId("form-submit"));
    expect(within(form).getByRole("alert")).toHaveTextContent(text.booking.wrongUrl);
    await userEvent.clear(field(form, "url"));
    await userEvent.type(field(form, "url"), "https://meet.test/y");
    await userEvent.click(within(form).getByTestId("form-submit"));
    await waitFor(() => expect(api.setDemoBookingLink).toHaveBeenCalledWith("1", "https://meet.test/y"));
  });

  it("are booked for someone only once their agreement is ticked, on a time that is still open", async () => {
    vi.mocked(api.createDemoBooking).mockResolvedValue({ bookings: [] });
    await open("tab=bookings");
    await userEvent.click(screen.getByTestId("sales-new"));
    const form = await screen.findByTestId("book-demo");
    expect(field(form, "at").querySelectorAll("option")).toHaveLength(1);
    await userEvent.type(field(form, "name"), "Huda");
    await userEvent.type(field(form, "phone"), "01001234567");
    await userEvent.click(within(form).getByTestId("form-submit"));
    expect(within(form).getByRole("alert")).toHaveTextContent(text.book.consentNeeded);
    expect(api.createDemoBooking).not.toHaveBeenCalled();
    await userEvent.click(within(form).getByTestId("book-consent"));
    await userEvent.click(within(form).getByTestId("form-submit"));
    await waitFor(() => expect(api.createDemoBooking).toHaveBeenCalledWith(expect.objectContaining({ name: "Huda", at: 1798200000, consent: true, note: null })));
  });

  it("offer our own number only to who may link one", async () => {
    await open("tab=bookings", { permissions: OWNER });
    await screen.findByTestId("bookings-table");
    expect(screen.queryByTestId("booking-whatsapp")).toBeNull();
  });

  it("the number says it is not linked, and unlinking a linked one is asked about", async () => {
    vi.mocked(api.getPlatformWhatsApp).mockResolvedValue({ state: "connected", qr: null, phone: "201000000009", last_connected_at: null, notify_phone: "+201000000009" });
    vi.mocked(api.logoutPlatformWhatsApp).mockResolvedValue({ state: "disconnected", qr: null, phone: null, last_connected_at: null, notify_phone: null });
    await open("tab=bookings", { permissions: [...OWNER, "automation.manage"] });
    const panel = await screen.findByTestId("booking-whatsapp");
    expect(await within(panel).findByText(text.number.same)).toBeInTheDocument();
    await userEvent.click(within(panel).getByTestId("number-unlink"));
    expect(api.logoutPlatformWhatsApp).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByTestId("number-unlink-confirm")).getByTestId("form-submit"));
    await waitFor(() => expect(within(panel).getByText(text.number.disconnected)).toBeInTheDocument());
  });

  it("a request from the site becomes a lead with what it said", async () => {
    vi.mocked(api.listDemoRequests).mockResolvedValue(
      page([{ id: "r1", name: "Omar", phone: "+201", email: null, country: "EG", product: "COURSE_PLATFORM", role: null, message: "How much?", consent: true, locale: "ar", source: "/pricing?intent=subscribe", status: "NEW", note: null, created_at: "2026-12-20T10:00:00Z", updated_at: "" }]),
    );
    await open("tab=bookings");
    const table = await screen.findByTestId("site-requests-table");
    expect(table).toHaveTextContent(text.site.subscribe);
    fireEvent.click(table.querySelector('[data-row="r1"]')!);
    await userEvent.click(within(screen.getByTestId("site-request")).getByTestId("site-to-lead"));
    const form = screen.getByTestId("new-lead");
    expect(field(form, "name")).toHaveValue("Omar");
    expect(field(form, "kind")).toHaveValue("COURSES");
    expect(field(form, "note")).toHaveValue("How much?");
  });
});

describe("the campaigns", () => {
  const ad = { id: "x1", title: "Ads", scope: null, category: "MARKETING" as const, amount_minor: 250_000, spent_on: "2026-12-05", ended_on: null, leads_count: 25, customers_count: 4, created_by_name: null };

  it("say what one client cost, and never more clients than leads", async () => {
    vi.mocked(desk.getCompany).mockResolvedValue(company({ expenses: [ad, { ...ad, id: "x2", title: "Server", category: "FIXED", leads_count: null, customers_count: null }] }));
    vi.mocked(desk.addExpense).mockResolvedValue(company());
    await open("tab=campaigns");
    await waitFor(() => expect(rows()).toEqual(["x1"]));
    expect(document.querySelector('[data-row="x1"] [data-cell="each"]')).toHaveTextContent("625");
    expect(screen.getByTestId("costs-total")).toHaveTextContent("2,500");
    await userEvent.click(screen.getByTestId("costs-add"));
    const form = screen.getByTestId("costs-form");
    await userEvent.type(field(form, "title"), "Reels");
    await userEvent.type(field(form, "amount"), "900");
    await userEvent.clear(field(form, "customers"));
    await userEvent.type(field(form, "customers"), "3");
    await userEvent.click(within(form).getByTestId("form-submit"));
    expect(within(form).getByRole("alert")).toHaveTextContent(ar.platform.costs.moreCustomers);
    await userEvent.clear(field(form, "leads"));
    await userEvent.type(field(form, "leads"), "10");
    await userEvent.click(within(form).getByTestId("form-submit"));
    await waitFor(() =>
      expect(desk.addExpense).toHaveBeenCalledWith({ title: "Reels", scope: null, category: "MARKETING", amount_minor: 90_000, spent_on: "2026-12-22", leads_count: 10, customers_count: 3 }),
    );
  });
});
