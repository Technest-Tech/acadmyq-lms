import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { attention, detail, service, ticket, trouble } from "../testing";
import { quietDay } from "../testing-answers";
import { openPanel } from "../testing-panel";
import { ClientFileScreen } from "./screen";

// One client's file: who it is, how it stands, and everything done to the client itself (docs/superadmin-v2, phase 2).

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: vi.fn() }),
  usePathname: () => "/admin/clients/c1",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";
import { getSupportInbox } from "@/lib/support-api";

const text = ar.platform.file;

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
});

const open = async (tab = "", permissions?: string[]) => {
  nav.params = new URLSearchParams(tab);
  const view = openPanel(<ClientFileScreen clientId="c1" />, permissions);
  await screen.findByTestId("client-file");
  return view;
};
const tabs = () => Array.from(screen.getByTestId("client-tabs").querySelectorAll("[data-tab]")).map((el) => el.getAttribute("data-tab"));
const current = () => screen.getByTestId("client-tabs").querySelector('[aria-current="page"]')?.getAttribute("data-tab");
const submit = (dialog: string) => userEvent.click(within(screen.getByTestId(dialog)).getByTestId("form-submit"));

describe("the client's file: the first page", () => {
  it("says who it is, what it pays and paid, and how to reach its owner", async () => {
    vi.mocked(getSupportInbox).mockResolvedValue({ rows: [ticket("1", "c1", { lastActivityAt: "2026-12-22T08:00:00Z" }), ticket("2", "c1", { status: "DONE" })], total: 2, page: 1, pageSize: 100 } as never);
    await open();

    expect(screen.getByTestId("client-identity")).toHaveTextContent("Bright Steps");
    expect(screen.getByTestId("metric-price")).toHaveTextContent("1,000");
    expect(screen.getByTestId("metric-received")).toHaveTextContent("3,000");
    // Open ones only.
    expect(screen.getByTestId("metric-tickets")).toHaveTextContent("1");
    // What a client costs us is known only once it is written down.
    expect(screen.getByTestId("metric-cost")).toHaveTextContent(ar.platform.file.costUnknown);
    expect(screen.getByTestId("client-use")).toHaveTextContent("64");
    expect(screen.getByTestId("client-phone")).toHaveAttribute("href", expect.stringContaining("https://wa.me/201001234567"));
    expect(screen.getByTestId("client-facts")).toHaveTextContent("Omar Salem");
    expect(tabs()).toEqual(["overview", "services", "subscription", "support", "settings"]);
  });

  it("shows this client's part of the day's work, and what is missing on it", async () => {
    vi.mocked(api.listClients).mockResolvedValue({ clients: [{ ...detail().client, modules: [], account: null }] } as never);
    vi.mocked(api.getClientAttention).mockResolvedValue(attention(trouble("c1", "whatsapp_disconnected", "CRIT"), trouble("c2", "inactive", "WARN", { days: 20 })) as never);
    vi.mocked(api.getClient).mockResolvedValue(
      detail({
        client: { subdomain: null },
        account: null,
        modules: [service({ overrides: { disabled: ["certificates"] } as never }), service({ module: "WHATSAPP", status: "PAUSED" })],
      }),
    );
    await open();

    const following = screen.getByTestId("client-following");
    await waitFor(() => expect(following.querySelectorAll("[data-work]")).toHaveLength(1));
    expect(following.querySelector("[data-work]")).toHaveAttribute("data-work", "whatsapp_disconnected");
    for (const hint of ["paused-WHATSAPP", "no-agreement", "no-address", "features-off"]) expect(screen.getByTestId(`hint-${hint}`)).toBeInTheDocument();
    expect(screen.queryByTestId("hint-no-owner")).toBeNull();
    expect(screen.getByTestId("client-identity")).toHaveTextContent(ar.platform.clients.health.whatsappDown);
  });

  it("says a part could not be read, instead of calling it empty", async () => {
    vi.mocked(api.getClientAccount).mockRejectedValue(new Error("down"));
    vi.mocked(getSupportInbox).mockRejectedValue(new Error("down"));
    await open();

    expect(screen.getByTestId("metric-received")).toHaveTextContent("—");
    expect(screen.getByTestId("metric-tickets")).toHaveTextContent("—");
    // With the account unknown there is no money button to press by mistake.
    expect(screen.queryByTestId("client-money")).toBeNull();
    expect(screen.queryByTestId("client-step")).toBeNull();
  });

  it("offers to try again when the client itself cannot be read", async () => {
    vi.mocked(api.getClient).mockRejectedValueOnce(new Error("offline"));
    openPanel(<ClientFileScreen clientId="c1" />);
    await userEvent.click(await screen.findByRole("button", { name: ar.platform.today.retry }));
    expect(await screen.findByTestId("client-file")).toBeInTheDocument();
  });
});

describe("the client's file: its tabs", () => {
  it("opens the tab the address names, and an old name lands where the thing is now", async () => {
    const first = await open("tab=settings");
    expect(current()).toBe("settings");
    expect(screen.getByTestId("client-manage")).toBeInTheDocument();
    first.unmount();

    const second = await open("tab=billing");
    expect(current()).toBe("subscription");
    second.unmount();

    await open("tab=nonsense");
    expect(current()).toBe("overview");
  });

  it("gives a client that holds the course platform one tab more, and asks for it only then", async () => {
    const first = await open("tab=courses");
    expect(tabs()).not.toContain("courses");
    expect(current()).toBe("overview");
    expect(api.getLmsAcademy).not.toHaveBeenCalled();
    first.unmount();

    vi.mocked(api.getClient).mockResolvedValue(detail({ modules: [service(), service({ module: "LMS" })] }));
    await open("tab=lms");
    expect(current()).toBe("courses");
    expect(screen.getByTestId("client-lms-numbers")).toBeInTheDocument();
  });

  it("keeps money, support and maintenance from someone who does not manage the platform", async () => {
    await open("tab=subscription", ["academy.read"]);
    expect(tabs()).toEqual(["overview", "services", "settings"]);
    expect(current()).toBe("overview");
    expect(api.getClientAccount).not.toHaveBeenCalled();
    for (const button of ["client-enter", "client-edit", "client-money"]) expect(screen.queryByTestId(button)).toBeNull();
  });

  it("offers maintenance only on a client that runs lessons", async () => {
    const first = await open("tab=settings");
    expect(screen.getByTestId("open-tools")).toHaveAttribute("href", "/admin/clients/c1?tab=settings&view=tools");
    first.unmount();

    vi.mocked(api.getClient).mockResolvedValue(detail({ client: { client_type: "WHATSAPP" }, modules: [service({ module: "WHATSAPP" })] }));
    await open("tab=settings");
    expect(screen.queryByTestId("open-tools")).toBeNull();
  });
});

describe("the client's file: going in", () => {
  // A course platform's home is /lms: the school dashboard's reads are refused there.
  it.each([
    ["MANAGEMENT", "/dashboard"],
    ["LMS", "/lms"],
  ] as const)("enters a %s client on %s, after a confirmation", async (type, home) => {
    vi.mocked(api.getClient).mockResolvedValue(detail({ client: { client_type: type } }));
    vi.mocked(api.enterAcademy).mockResolvedValue({ enteredAcademyId: "c1" });
    await open();

    await userEvent.click(screen.getByTestId("client-enter"));
    expect(api.enterAcademy).not.toHaveBeenCalled();
    await submit("enter-dialog");
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(home));
    expect(api.enterAcademy).toHaveBeenCalledWith("c1");
  });
});

describe("the client's file: its details", () => {
  it("sends only what was changed", async () => {
    vi.mocked(api.updateAcademyOwner).mockResolvedValue({} as never);
    await open();
    await userEvent.click(screen.getByTestId("client-edit"));
    const phone = within(screen.getByTestId("edit-dialog")).getByLabelText(text.field.phone);
    await userEvent.clear(phone);
    await userEvent.type(phone, "+20 111 000 2222");
    await submit("edit-dialog");

    await waitFor(() => expect(api.updateAcademyOwner).toHaveBeenCalledWith("c1", { phone: "+20 111 000 2222" }));
    expect(api.updateAcademy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId("edit-dialog")).toBeNull());
    expect(api.getClient).toHaveBeenCalledTimes(2);
  });

  it("keeps what was typed when the server refuses", async () => {
    vi.mocked(api.updateAcademy).mockRejectedValue(new Error("الاسم مستخدم"));
    await open();
    await userEvent.click(screen.getByTestId("client-edit"));
    const name = within(screen.getByTestId("edit-dialog")).getByLabelText(text.field.name);
    await userEvent.type(name, " 2");
    await submit("edit-dialog");

    expect(await screen.findByRole("alert")).toHaveTextContent("الاسم مستخدم");
    expect(name).toHaveValue("Bright Steps 2");
  });

  it("changes the owner's sign-in, and refuses a password that is too short before asking the server", async () => {
    vi.mocked(api.updateAcademyOwner).mockResolvedValue({} as never);
    await open("tab=settings");
    await userEvent.click(screen.getByTestId("edit-login"));
    const dialog = within(screen.getByTestId("login-dialog"));
    const password = dialog.getByLabelText(new RegExp(text.settings.password));
    await userEvent.type(password, "short");
    await submit("login-dialog");
    expect(dialog.getByRole("alert")).toHaveTextContent(text.settings.passwordShort);
    expect(api.updateAcademyOwner).not.toHaveBeenCalled();

    await userEvent.type(password, "er-one");
    await submit("login-dialog");
    // The address did not change, so it is not sent.
    await waitFor(() => expect(api.updateAcademyOwner).toHaveBeenCalledWith("c1", { password: "shorter-one" }));
  });
});

describe("the client's file: stopping and starting", () => {
  it("suspends only with a reason, then says since when and why", async () => {
    vi.mocked(api.suspendAcademy).mockResolvedValue({ ok: true } as never);
    await open("tab=settings");
    await userEvent.click(screen.getByTestId("client-suspend"));
    await submit("suspend-dialog");
    expect(api.suspendAcademy).not.toHaveBeenCalled();

    vi.mocked(api.getClient).mockResolvedValue(detail({ client: { status: "SUSPENDED", suspended_at: "2026-12-22T00:00:00Z", suspended_reason: "Unpaid" } }));
    await userEvent.type(within(screen.getByTestId("suspend-dialog")).getByLabelText(text.reason), "Unpaid");
    await submit("suspend-dialog");

    await waitFor(() => expect(api.suspendAcademy).toHaveBeenCalledWith("c1", "Unpaid"));
    expect(await screen.findByTestId("client-suspended")).toHaveTextContent("Unpaid");
    expect(screen.getByTestId("client-reactivate")).toBeInTheDocument();
  });

  it("starts it again after a confirmation", async () => {
    vi.mocked(api.getClient).mockResolvedValue(detail({ client: { status: "SUSPENDED" } }));
    vi.mocked(api.reactivateAcademy).mockResolvedValue({ ok: true } as never);
    await open();
    await userEvent.click(screen.getByTestId("client-reactivate"));
    expect(api.reactivateAcademy).not.toHaveBeenCalled();
    await submit("reactivate-dialog");
    await waitFor(() => expect(api.reactivateAcademy).toHaveBeenCalledWith("c1"));
  });
});

describe("the client's file: deleting", () => {
  const gone = () => detail({ client: { status: "SUSPENDED", deleted_at: "2026-12-15T10:00:00+02:00", deleted_by_name: "Sara" } });

  it("offers no delete, and no way back, without the right to it", async () => {
    const first = await open("tab=settings", ["academy.read", "academy.configure", "platform.manage"]);
    expect(screen.queryByTestId("client-trash-open")).toBeNull();
    first.unmount();
    vi.mocked(api.getClient).mockResolvedValue(gone());
    await open("", ["academy.read", "platform.manage"]);
    expect(screen.queryByTestId("client-restore")).toBeNull();
    expect(screen.queryByTestId("client-delete-open")).toBeNull();
  });

  it("takes a client off the lists with a reason, and offers no permanent delete while it is there", async () => {
    vi.mocked(api.trashClient).mockResolvedValue({ ok: true } as never);
    await open("tab=settings");
    expect(screen.queryByTestId("client-delete-open")).toBeNull();
    await userEvent.click(screen.getByTestId("client-trash-open"));
    await userEvent.type(within(screen.getByTestId("trash-dialog")).getByLabelText(text.reason), "Closed down");
    await submit("trash-dialog");
    await waitFor(() => expect(api.trashClient).toHaveBeenCalledWith("c1", "Closed down"));
    expect(nav.replace).toHaveBeenCalledWith("/admin/clients");
  });

  it("opens a deleted client to read, locked, and brings it back", async () => {
    vi.mocked(api.getClient).mockResolvedValue(gone());
    vi.mocked(api.restoreClient).mockResolvedValue({ ok: true, status: "ACTIVE" });
    await open("tab=settings");

    const notice = screen.getByTestId("client-deleted");
    expect(notice).toHaveTextContent("Sara");
    // It is deleted, not suspended: neither the word nor the suspend switch.
    expect(screen.queryByTestId("client-suspended")).toBeNull();
    expect(screen.queryByTestId("client-suspend")).toBeNull();
    expect(screen.queryByTestId("client-money")).toBeNull();
    expect(screen.getByTestId("edit-login")).toBeDisabled();

    await userEvent.click(screen.getByTestId("client-restore"));
    vi.mocked(api.getClient).mockResolvedValue(detail());
    await submit("restore-dialog");
    await waitFor(() => expect(api.restoreClient).toHaveBeenCalledWith("c1"));
    await waitFor(() => expect(screen.queryByTestId("client-deleted")).toBeNull());
  });

  it("deletes for good only once the client's exact name is typed", async () => {
    vi.mocked(api.getClient).mockResolvedValue(gone());
    vi.mocked(api.deleteClient).mockResolvedValue({ ok: true } as never);
    await open();
    await userEvent.click(screen.getByTestId("client-delete-open"));
    const typed = within(screen.getByTestId("purge-dialog")).getByRole("textbox");
    await userEvent.type(typed, "Bright");
    await submit("purge-dialog");
    expect(screen.getByRole("alert")).toHaveTextContent(text.purgeMismatch);
    expect(api.deleteClient).not.toHaveBeenCalled();

    await userEvent.type(typed, " Steps");
    await submit("purge-dialog");
    await waitFor(() => expect(api.deleteClient).toHaveBeenCalledWith("c1", "Bright Steps"));
    expect(nav.replace).toHaveBeenCalledWith("/admin/clients/deleted");
  });
});

describe("the client's file: support and what was done to it", () => {
  it("lists what is still waiting first, each opening on its own address", async () => {
    vi.mocked(getSupportInbox).mockResolvedValue({
      rows: [
        ticket("done", "c1", { status: "DONE", number: 7, kind: "QUESTION" as never, lastActivityAt: "2026-12-22T09:00:00Z" }),
        ticket("new", "c1", { number: 6, kind: "QUESTION" as never, unread: true, lastActivityAt: "2026-12-20T09:00:00Z" }),
      ],
      total: 2,
      page: 1,
      pageSize: 100,
    } as never);
    await open("tab=support");
    const rows = Array.from(screen.getByTestId("client-tickets").querySelectorAll("[data-row]"));
    expect(rows.map((el) => el.getAttribute("data-row"))).toEqual(["new", "done"]);
    expect(within(rows[0] as HTMLElement).getByRole("link", { name: "Request new" })).toHaveAttribute("href", "/admin/clients/c1?tab=support&r=new");
  });

  it("puts our own actions, the payments and the first day in one list, the latest first", async () => {
    vi.mocked(api.getClientActivity).mockResolvedValue({
      rows: [
        { id: "a", action: "academy.suspend", actor: "Sara", module: null, reason: "Unpaid", created_at: "2026-12-01T09:00:00Z" },
        { id: "b", action: "client.something_new", actor: null, module: "WHATSAPP", reason: null, created_at: "2026-10-01T09:00:00Z" },
      ],
    });
    await open("tab=support");
    const lines = (await screen.findAllByTestId("activity-line")).map((el) => el.textContent ?? "");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("Unpaid");
    expect(lines[0]).toContain("Sara");
    expect(lines[1]).toContain("1,000");
    // An action this page has no words for is still said to have happened.
    expect(lines[2]).toContain(ar.platform.activity.other);
    expect(lines[3]).toContain(ar.platform.activity.academy_create);
  });
});
