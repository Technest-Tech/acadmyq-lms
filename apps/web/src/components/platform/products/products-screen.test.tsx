import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { client as plain, usage, whatsappModule } from "../testing";
import { quietDay } from "../testing-answers";
import { InScope, openPanel } from "../testing-panel";
import { ProductsScreen } from "./products-screen";

// «المنتجات»: what the company sells, who holds it, and the WhatsApp gateway behind every number.

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/admin/products", useSearchParams: () => nav.params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";

const text = ar.platform.products;
const client: typeof plain = (id, over) => plain(id, { created_at: "2026-01-01T08:00:00Z", last_login_at: "2026-12-22T08:00:00Z", student_count: 0, teacher_count: 0, subdomain: null, owner_name: null, ...over });
const line = (id: string, over: object = {}) => ({
  academy_id: id,
  academy_name: id,
  academy_status: "ACTIVE",
  type1_billing_enabled: false,
  type2_lessons_enabled: true,
  has_token: true,
  wasender_session_status: "CONNECTED",
  sent_count: 40,
  failed_count: 2,
  skipped_count: 0,
  api_key_count: 0,
  tracked_count: 10,
  delivered_count: 5,
  ...over,
});
const PACE = { minIntervalMs: 2500, maxIntervalMs: 6000, dailyCap: 500, warmupDays: 7, warmupDailyCap: 50, warmupMinIntervalMs: 8000, warmupMaxIntervalMs: 15000 };

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
  vi.mocked(api.listClients).mockResolvedValue({
    clients: [
      client("school", { student_count: 30, modules: [whatsappModule()] }),
      client("centre", { profile: "CENTRE", student_count: 12, status: "TRIAL" }),
      client("courses", { client_type: "LMS", subdomain: "ofok" }),
    ],
  } as never);
  vi.mocked(api.getLmsUsage).mockResolvedValue({
    academies: [{ ...usage("courses", 2), courses_published: 4, courses_draft: 1, lessons: 9, learners: 20, active_learners: 18, max_learners: 250, max_courses: 20, storage_bytes: 25 * 1024 ** 3, storage_limit_bytes: 50 * 1024 ** 3, media_processing: 0 }],
  } as never);
  vi.mocked(api.getAutomationOverview).mockResolvedValue({ academies: [line("school")] });
  vi.mocked(api.getGatewayHealth).mockResolvedValue({ ok: true, up: true, uptime: 90_000, sessions: { total: 3, connected: 2, connecting: 0, qr: 0, disconnected: 1, logged_out: 0 } });
  vi.mocked(api.getGatewaySettings).mockResolvedValue({ ok: true, settings: PACE });
});

const rows = () => Array.from(document.querySelectorAll("[data-row]")).map((el) => el.getAttribute("data-row"));
const open = async (query = "", scope?: "whatsapp" | "centre") => {
  nav.params = new URLSearchParams(query);
  openPanel(scope ? <InScope scope={scope}><ProductsScreen /></InScope> : <ProductsScreen />);
  await screen.findByTestId("products");
};
const row = (id: string) => document.querySelector<HTMLElement>(`[data-row="${id}"]`)!;

describe("the three products", () => {
  it("opens on academy management, with its students and centres", async () => {
    await open();
    await waitFor(() => expect(rows().sort()).toEqual(["centre", "school"]));
    expect(screen.getByTestId("metric-students")).toHaveTextContent("42");
    expect(screen.getByTestId("metric-centres")).toHaveTextContent("1");
    expect(within(row("school")).getByRole("link", { name: "Client school" })).toHaveAttribute("href", "/admin/clients/school?tab=services");
    fireEvent.change(screen.getByTestId("products-state"), { target: { value: "centre" } });
    await waitFor(() => expect(rows()).toEqual(["centre"]));
  });

  it("gives its tabs up to a service chosen at the top", async () => {
    await open("", "whatsapp");
    await waitFor(() => expect(rows()).toEqual(["school"]));
    expect(screen.queryByTestId("products-tabs")).toBeNull();
  });

  it("weighs each platform against its limits", async () => {
    await open("tab=courses");
    await waitFor(() => expect(rows()).toEqual(["courses"]));
    await waitFor(() => expect(row("courses")).toHaveTextContent("25 / 50"));
    expect(row("courses")).toHaveTextContent("18 / 250");
    expect(row("courses")).toHaveTextContent("4 / 20");
    expect(screen.getByTestId("metric-storage")).toHaveTextContent("25 GB");
  });

  it("answers one question over every platform", async () => {
    await open("tab=courses&view=videos");
    await waitFor(() => expect(row("courses")).toHaveTextContent("فشل تحويل فيديوهين"));
    await userEvent.click(screen.getByTestId("view-learners"));
    await waitFor(() => expect(row("courses")).toHaveTextContent("18 نشط · 2 محظور"));
  });

  it("reads addresses and payments only when they are asked for", async () => {
    vi.mocked(api.getLmsLinks).mockResolvedValue({ links: [{ academy_id: "courses", host: "learn.test", host_status: "LIVE", payments: "LIVE" }] });
    await open("tab=courses");
    await waitFor(() => expect(rows()).toEqual(["courses"]));
    expect(api.getLmsLinks).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("view-domains"));
    await waitFor(() => expect(row("courses")).toHaveTextContent("learn.test"));
    expect(within(row("courses")).getByRole("link")).toHaveAttribute("href", expect.stringContaining("view=domains"));
    await userEvent.click(screen.getByTestId("view-payments"));
    await waitFor(() => expect(row("courses")).toHaveTextContent(text.payments.LIVE));
  });

  it("sends the margin to the performance section", async () => {
    await open("tab=courses");
    await userEvent.click(screen.getByTestId("view-margin"));
    expect(nav.push).toHaveBeenCalledWith("/admin/performance?tab=margin");
  });
});

describe("the WhatsApp numbers", () => {
  it("shows what was sent and what arrived", async () => {
    await open("tab=whatsapp");
    await waitFor(() => expect(row("school")).toHaveTextContent(text.link.connected));
    expect(row("school")).toHaveTextContent("50%");
    expect(row("school")).toHaveTextContent("2 لم تُرسل");
    expect(row("school")).toHaveTextContent(text.reminds.lessons);
    expect(screen.getByTestId("metric-relink")).toHaveTextContent("0");
  });

  it("does not count a number as unlinked when the numbers could not be read", async () => {
    vi.mocked(api.getAutomationOverview).mockRejectedValue(new Error("down"));
    await open("tab=whatsapp");
    expect(await screen.findByRole("alert")).toHaveTextContent(text.numbersFailed);
    expect(screen.getByTestId("metric-connected")).toHaveTextContent("—");
  });

  it("lists the last messages and keeps the failed ones", async () => {
    const sent = (id: string, over: object) => ({ id, academy_id: "school", academy_name: "School", automation_type: "TYPE2_LESSON", transport: "GATEWAY", recipient_kind: "STUDENT", recipient_phone: "+201", status: "SENT", error: null, created_at: "2026-12-22T09:00:00Z", ...over });
    vi.mocked(api.getWhatsappActivity).mockResolvedValue({ activity: [sent("ok", {}), sent("bad", { status: "FAILED", error: "not_on_whatsapp", automation_type: "SOMETHING_NEW" })] as never });
    await open("tab=whatsapp&view=messages");
    await waitFor(() => expect(rows()).toEqual(["ok", "bad"]));
    expect(row("ok")).toHaveTextContent(text.messages.kinds.TYPE2_LESSON);
    expect(row("bad")).toHaveTextContent("SOMETHING_NEW");
    fireEvent.change(screen.getByTestId("messages-status"), { target: { value: "FAILED" } });
    await waitFor(() => expect(rows()).toEqual(["bad"]));
  });

  it("changes the pace in seconds and refuses a range the wrong way round", async () => {
    vi.mocked(api.updateGatewaySettings).mockResolvedValue({ ok: true, settings: { ...PACE, minIntervalMs: 3500 } });
    await open("tab=whatsapp&view=gateway");
    await waitFor(() => expect(screen.getByTestId("gateway")).toHaveTextContent("من 2.5 إلى 6 ثانية"));
    expect(screen.getByTestId("gateway")).toHaveTextContent(text.gateway.up);
    await userEvent.click(screen.getByTestId("gateway-edit"));
    const form = await screen.findByTestId("gateway-form");
    const least = form.querySelector('[name="minIntervalMs"]')!;
    expect(least).toHaveValue(2.5);
    fireEvent.change(least, { target: { value: "9" } });
    fireEvent.submit(form.querySelector("form")!);
    expect(await within(form).findByRole("alert")).toHaveTextContent(text.gateway.wrongRange);
    expect(api.updateGatewaySettings).not.toHaveBeenCalled();
    fireEvent.change(least, { target: { value: "3.5" } });
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() => expect(api.updateGatewaySettings).toHaveBeenCalledWith({ ...PACE, minIntervalMs: 3500 }));
    await waitFor(() => expect(screen.getByTestId("gateway")).toHaveTextContent("من 3.5 إلى 6 ثانية"));
  });
});
