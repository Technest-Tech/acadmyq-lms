import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
import { ToastProvider } from "@/components/ui/toast";
import { setLatinDigits } from "@/lib/numerals";
import { makeSession, withAuth } from "@/test/auth";
import { SECTION_KEYS } from "./nav";
import { PlatformShell } from "./platform-shell";
import { attention, client, due, dues, health, lead, NOW, payment, proof, ticket, trouble, whatsappModule } from "./testing";
import { TodayScreen } from "./today-screen";

// The panel's frame and its first page, on what the server answers (docs/superadmin-v2, phase 1).

let pathname = "/admin";
const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace, push }),
  usePathname: () => pathname,
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listClients: vi.fn(),
  getClientAttention: vi.fn(),
  getSystemHealth: vi.fn(),
  getDues: vi.fn(),
  listDemoBookings: vi.fn(),
  getLmsUsage: vi.fn(),
  listFinancePayments: vi.fn(),
  fetchProofScreenshot: vi.fn(),
  approveProof: vi.fn(),
  rejectProof: vi.fn(),
}));
vi.mock("@/lib/sales-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sales-api")>()),
  listSalesLeads: vi.fn(),
}));
vi.mock("@/lib/support-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/support-api")>()),
  getSupportInbox: vi.fn(),
}));

import * as api from "@/lib/api";
import { listSalesLeads } from "@/lib/sales-api";
import { getSupportInbox } from "@/lib/support-api";

const text = ar.platform;
const page = <T,>(rows: T[]) => ({ rows, total: rows.length, page: 1, pageSize: 100 }) as never;

const PERMISSIONS = ["academy.read", "academy.create", "platform.manage", "automation.manage", "user.read_platform", "audit.read"];

beforeEach(() => {
  // jsdom has <dialog> but not its methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.clearAllMocks();
  // AuthProvider does this for the panel in the app (auth-provider.test.tsx).
  setLatinDigits(true);
  pathname = "/admin";
  localStorage.clear();
  sessionStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:slip");
  URL.revokeObjectURL = vi.fn();

  vi.mocked(api.listClients).mockResolvedValue({
    clients: [
      client("q", { name: "Noor", modules: [whatsappModule()], account: { id: "acc-q" } as never }),
      client("c", { name: "Bright", profile: "CENTRE", status: "TRIAL" }),
      client("l", { name: "Reef", client_type: "LMS" }),
    ],
  } as never);
  vi.mocked(api.getClientAttention).mockResolvedValue(
    attention(trouble("q", "whatsapp_disconnected", "CRIT"), trouble("c", "trial_ending", "WARN", { days: 2 })) as never,
  );
  vi.mocked(api.getSystemHealth).mockResolvedValue(health() as never);
  vi.mocked(api.getDues).mockResolvedValue(
    dues({
      late: [due("l", { academy_name: "Reef", service: "COURSE_SITE" as never }), due("q", { id: "d1" }), due("q", { id: "d2", service: "WHATSAPP_SERVICE", remaining_minor: 30_000 })],
      proofs: [proof("q", { academy_name: "Noor", amount_minor: 130_000 })],
    }),
  );
  vi.mocked(api.listDemoBookings).mockResolvedValue({ bookings: [] } as never);
  vi.mocked(api.getLmsUsage).mockResolvedValue({ academies: [] } as never);
  vi.mocked(api.listFinancePayments).mockResolvedValue(page([payment("acc-q", "2026-12-05", 250_000)]));
  vi.mocked(api.fetchProofScreenshot).mockResolvedValue("blob:slip");
  vi.mocked(api.approveProof).mockResolvedValue({} as never);
  vi.mocked(api.rejectProof).mockResolvedValue({} as never);
  vi.mocked(listSalesLeads).mockResolvedValue(page([lead("1")]));
  vi.mocked(getSupportInbox).mockResolvedValue(page([ticket("t1", "q")]));
});

function open(children = <TodayScreen />, permissions = PERMISSIONS) {
  const session = makeSession("SUPER_ADMIN", { permissions, user: { id: "u1", fullName: "Sara Adel", email: "s@x.test" } });
  return render(
    withAuth(
      session,
      <ToastProvider>
        <PlatformShell>{children}</PlatformShell>
      </ToastProvider>,
    ),
  );
}

const rows = () => Array.from(screen.getByTestId("work-queue").querySelectorAll("[data-work]")).map((el) => el.getAttribute("data-work"));
const loaded = () => waitFor(() => expect(rows()).toHaveLength(6));
const stat = (key: string) => document.querySelector(`[data-stat="${key}"] strong`)?.textContent;

describe("the panel's frame", () => {
  it("lists the eleven sections, marks the open one, and says «قريبًا» on the two with nothing behind them", async () => {
    open();
    await loaded();

    const links = Array.from(document.querySelectorAll("[data-nav]"));
    expect(links.map((el) => el.getAttribute("data-nav"))).toEqual([...SECTION_KEYS]);
    expect(links.filter((el) => el.getAttribute("aria-current") === "page").map((el) => el.getAttribute("data-nav"))).toEqual(["today"]);
    expect(links.filter((el) => el.textContent?.includes(text.soon)).map((el) => el.getAttribute("data-nav"))).toEqual(["team", "assistant"]);
    expect(document.documentElement.dataset.palette).toBe("platform");
  });

  it("opens today's page of a section that is not rebuilt yet, with the pages beside it as tabs", async () => {
    pathname = "/admin/demo-requests";
    open(<p>demos</p>);

    expect(screen.getByText("demos")).toBeInTheDocument();
    const tabs = within(screen.getByTestId("section-tabs")).getAllByRole("link");
    expect(tabs.map((el) => el.getAttribute("href"))).toEqual(["/admin/sales", "/admin/demo-requests"]);
    expect(tabs[1]).toHaveAttribute("aria-current", "page");
    // The selector does nothing here yet, and says so instead of pretending.
    expect(screen.getByTestId("scope")).toBeDisabled();
    expect(screen.getByTestId("scope")).toHaveValue("all");
    await waitFor(() => expect(api.getDues).toHaveBeenCalled());
  });

  it("asks nothing it may not read, for a team member without the platform's management", async () => {
    open(<TodayScreen />, ["academy.read"]);
    await waitFor(() => expect(document.querySelector('[data-service="quran"]')).toHaveTextContent("حساب واحد"));

    expect(api.getDues).not.toHaveBeenCalled();
    expect(getSupportInbox).not.toHaveBeenCalled();
    expect(document.querySelector('[data-nav="accounts"]')).toBeNull();
    // Unknown is a dash, not a zero.
    expect(stat("owed")).toBe("—");
  });

  it("puts the bell's dot out once the alerts were read, and lights it again for something new", async () => {
    const { unmount } = open();
    await loaded();
    expect(screen.getByTestId("bell-dot")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("bell"));
    await userEvent.click(screen.getByTestId("alerts-read"));
    expect(screen.queryByTestId("bell-dot")).toBeNull();
    unmount();

    vi.mocked(getSupportInbox).mockResolvedValue(page([ticket("t1", "q"), ticket("t2", "c")]));
    open();
    expect(await screen.findByTestId("bell-dot")).toBeInTheDocument();
  });

  it("finds a client by name with ⌘K and opens it", async () => {
    open();
    await loaded();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await userEvent.type(within(screen.getByTestId("platform-finder")).getByRole("searchbox"), "noor{Enter}");
    expect(push).toHaveBeenCalledWith(expect.stringContaining("/admin/clients/q"));
  });

  it("opens on the page chosen as the start, once", async () => {
    localStorage.setItem("platform.start", "performance");
    const { unmount } = open();
    expect(replace).toHaveBeenCalledWith("/admin/performance");
    unmount();
    replace.mockClear();
    open();
    expect(replace).not.toHaveBeenCalled();
    await loaded();
  });

  it("opens on it after signing in too, which lands on /dashboard first", async () => {
    localStorage.setItem("platform.start", "performance");
    sessionStorage.setItem("platform.opened", "1");
    pathname = "/dashboard";
    const view = open(<p>one</p>);
    expect(replace).not.toHaveBeenCalled();
    view.unmount();
    pathname = "/admin";
    open(<p>two</p>);
    expect(replace).toHaveBeenCalledWith("/admin/performance");
    await waitFor(() => expect(api.getDues).toHaveBeenCalled());
  });
});

describe("«شغل اليوم»", () => {
  it("ranks the work, counts it, and does not chase the client whose proof is waiting", async () => {
    open();
    await loaded();

    expect(rows()).toEqual(["whatsapp_disconnected", "dues_late", "ticket", "proof", "trial_ending", "lead"]);
    expect(screen.getByTestId("work-count")).toHaveTextContent("6");
    expect(stat("urgent")).toBe("2");
    expect(stat("proofs")).toBe("1");
    expect(stat("owed")).toContain("2,300");
    expect(screen.getByTestId("cash")).toHaveTextContent("2,500");
  });

  it("applies the department and the urgent filter TOGETHER", async () => {
    open();
    await loaded();
    const user = userEvent.setup();

    await user.selectOptions(screen.getByTestId("dept"), "accounts");
    expect(rows()).toEqual(["dues_late", "proof"]);
    await user.click(screen.getByRole("button", { name: text.work.urgentOnly }));
    expect(rows()).toEqual(["dues_late"]);
    expect(screen.getByTestId("dept")).toHaveValue("accounts");
    await user.selectOptions(screen.getByTestId("dept"), "products");
    expect(rows()).toEqual(["whatsapp_disconnected"]);
    await user.selectOptions(screen.getByTestId("dept"), "");
    expect(rows()).toEqual(["whatsapp_disconnected", "dues_late"]);
    await user.click(screen.getByRole("button", { name: text.work.all }));
    expect(rows()).toHaveLength(6);
  });

  it("follows the scope: the list, the numbers, the money and the clients by status", async () => {
    open();
    await loaded();
    await userEvent.selectOptions(screen.getByTestId("scope"), "whatsapp");

    // The late WhatsApp line is still owed, but its client's proof is waiting: nothing to chase.
    expect(rows()).toEqual(["whatsapp_disconnected"]);
    expect(stat("owed")).toContain("300");
    expect(screen.getByTestId("cash")).not.toHaveTextContent("2,500");
    expect(document.querySelector('[data-status="ACTIVE"]')).toHaveTextContent("حساب واحد");

    await userEvent.selectOptions(screen.getByTestId("scope"), "centre");
    expect(rows()).toEqual(["trial_ending"]);
  });

  it("names what could not be read, instead of showing a shorter list as if it were complete", async () => {
    vi.mocked(api.getDues).mockRejectedValueOnce(new Error("down"));
    open();

    const notice = await screen.findByTestId("today-incomplete");
    expect(notice).toHaveTextContent(text.source.dues);
    expect(stat("owed")).toBe("—");
    await userEvent.click(within(notice).getByRole("button"));
    await loaded();
    expect(screen.queryByTestId("today-incomplete")).toBeNull();
  });

  it("says «قريبًا» on postponed work and on a new task, and offers neither", async () => {
    open();
    await loaded();
    expect(screen.getByRole("button", { name: new RegExp(text.work.new) })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: text.work.later }));
    expect(screen.getByTestId("later-soon")).toHaveTextContent(text.soon);
    expect(screen.queryByTestId("work-count")).toBeNull();
  });
});

describe("a payment proof, decided from the list", () => {
  const review = async () => {
    open();
    await loaded();
    await userEvent.click(within(screen.getByTestId("work-queue")).getByRole("button", { name: text.work.action.proof }));
    return screen.findByTestId("proof-review");
  };

  it("shows each service's share, adding up to the total above them", async () => {
    const dialog = await review();
    expect(within(dialog).getByTestId("proof-total")).toHaveTextContent("1,300");
    const lines = within(dialog).getByTestId("proof-dues");
    expect(lines).toHaveTextContent("1,000");
    expect(lines).toHaveTextContent("300");
    expect(await within(dialog).findByRole("img")).toHaveAttribute("src", "blob:slip");
  });

  it("approves the confirmed amount and reads the list again", async () => {
    const dialog = await review();
    const amount = within(dialog).getByTestId("proof-amount");
    expect(amount).toHaveValue(1300);
    await userEvent.clear(amount);
    await userEvent.type(amount, "1000");
    vi.mocked(api.getDues).mockResolvedValue(dues());
    await userEvent.click(within(dialog).getByTestId("proof-approve"));

    expect(api.approveProof).toHaveBeenCalledWith("proof-q", { amount_minor: 100_000 });
    await waitFor(() => expect(rows()).not.toContain("proof"));
    expect(screen.queryByTestId("proof-review")).toBeNull();
  });

  it("asks before rejecting, and keeps the dialog open with the reason when the server refuses", async () => {
    vi.mocked(api.rejectProof).mockRejectedValueOnce(new Error("x"));
    const dialog = await review();
    await userEvent.click(within(dialog).getByRole("button", { name: text.proof.reject }));
    expect(api.rejectProof).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByTestId("proof-reject"));

    expect(api.rejectProof).toHaveBeenCalledWith("proof-q");
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
  });
});
