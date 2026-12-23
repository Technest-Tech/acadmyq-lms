import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
import { ClientsScreen } from "./clients-screen";
import { account, attention, client, company, due, dues, NOW, service, trouble } from "./testing";
import { quietDay } from "./testing-answers";
import { InScope, openPanel } from "./testing-panel";
import type { ClientDirectoryEntry } from "./types";

// «العملاء»: the list, its filters and columns, and the clients that were deleted (docs/superadmin-v2, phase 2).

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/clients",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/support-api")>()));
vi.mock("@/lib/accounting-export", () => ({ downloadAccountingSheet: vi.fn(async () => {}) }));

import { downloadAccountingSheet } from "@/lib/accounting-export";
import * as api from "@/lib/api";
import { addTask } from "@/lib/company-api";

const text = ar.platform.clients;
const listed = (id: string, name: string, over: Partial<ClientDirectoryEntry> = {}) =>
  client(id, {
    name,
    modules: [service()] as never,
    account: account({ id: `acc-${id}` }),
    owner_name: `Owner of ${name}`,
    owner_phone: "+201001234567",
    owner_email: `${id}@x.test`,
    subdomain: id,
    student_count: 10,
    teacher_count: 2,
    lessons_this_month: 5,
    last_login_at: NOW.toISOString(),
    created_at: "2026-01-01T00:00:00Z",
    ...over,
  });

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
  vi.mocked(api.listClients).mockResolvedValue({
    clients: [
      listed("calm", "Aaa Calm"),
      listed("late", "Zzz Late", { account: account({ id: "acc-late", next_due_on: "2026-12-10", has_overdue: true, overdue: { EGP: 100_000 } }) }),
      listed("trial", "Mmm Trial", { status: "TRIAL", account: null, last_login_at: null, created_at: NOW.toISOString(), modules: [service({ is_trial: true, trial_end: "2026-12-24T00:00:00Z" })] as never }),
      listed("reef", "Reef Courses", { client_type: "LMS", modules: [service({ module: "LMS", current_period_end: "2027-05-01T00:00:00Z" })] as never }),
    ],
  } as never);
  vi.mocked(api.getDues).mockResolvedValue(dues({ late: [due("late")] }));
  vi.mocked(api.getClientAttention).mockResolvedValue(attention(trouble("reef", "storage_full", "CRIT")) as never);
});

const rows = () => Array.from(document.querySelectorAll("[data-row]")).map((el) => el.getAttribute("data-row"));
const cell = (id: string, key: string) => document.querySelector(`[data-row="${id}"] [data-cell="${key}"]`)?.textContent;
const open = async (permissions?: string[], deleted = false) => {
  const view = openPanel(<ClientsScreen deleted={deleted} />, permissions);
  await screen.findByTestId(deleted ? "deleted-table" : "clients-table");
  return view;
};

describe("the clients list", () => {
  it("opens on the most pressing client, with what each takes, owes and when its period ends", async () => {
    await open();
    await waitFor(() => expect(rows()).toEqual(["late", "reef", "trial", "calm"]));
    expect(cell("late", "owed")).toContain("1,000");
    expect(cell("calm", "owed")).toMatch(/^0|\s0|0\s/);
    // No account: nothing is known to be owed, which is not a zero.
    expect(cell("trial", "owed")).toBe("—");
    expect(cell("trial", "end")).toContain("24");
    expect(cell("reef", "health")).toContain(text.health.uploadsStopped);
    expect(cell("calm", "health")).toContain(text.status.ACTIVE);
    expect(cell("calm", "cycle")).toContain(ar.finance.interval.MONTHLY);
  });

  it("narrows by search, by product and by state, together", async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByTestId("clients-status"), "owing");
    expect(rows()).toEqual(["late"]);
    await user.selectOptions(screen.getByTestId("clients-product"), "courses");
    expect(rows()).toEqual([]);
    expect(screen.getByText(ar.platform.none)).toBeInTheDocument();
    await user.selectOptions(screen.getByTestId("clients-status"), "");
    expect(rows()).toEqual(["reef"]);
    await user.click(screen.getByRole("button", { name: text.clear }));
    expect(rows()).toHaveLength(4);
    await user.type(screen.getByTestId("clients-search"), "calm");
    await waitFor(() => expect(rows()).toEqual(["calm"]));
    await user.clear(screen.getByTestId("clients-search"));
    await user.selectOptions(screen.getByTestId("clients-sort"), "name");
    await waitFor(() => expect(rows()).toEqual(["calm", "trial", "reef", "late"]));
  });

  it("is one service's own list once a scope is chosen, with no second choice of product", async () => {
    openPanel(
      <InScope scope="courses">
        <ClientsScreen />
      </InScope>,
    );
    await screen.findByTestId("clients-table");
    expect(rows()).toEqual(["reef"]);
    expect(screen.queryByTestId("clients-product")).toBeNull();
  });

  it("opens as its address says", async () => {
    nav.params = new URLSearchParams("status=TRIAL");
    await open();
    expect(rows()).toEqual(["trial"]);
    expect(screen.getByTestId("clients-status")).toHaveValue("TRIAL");
  });

  it("opens a client from its row, and from the name inside it", async () => {
    await open();
    expect(within(document.querySelector('[data-row="calm"]') as HTMLElement).getAllByRole("link")[0]).toHaveAttribute("href", "/admin/clients/calm");
    await userEvent.click(document.querySelector('[data-row="calm"] [data-cell="end"]')!);
    expect(nav.push).toHaveBeenCalledWith("/admin/clients/calm");
  });

  it("prepares a message to each ticked client and sends none of them", async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("checkbox", { name: "Zzz Late" }));
    await user.click(screen.getByRole("checkbox", { name: "Mmm Trial" }));
    expect(screen.getByTestId("clients-picked")).toHaveTextContent("عميلين");
    await user.click(screen.getByTestId("clients-drafts"));

    const drafts = within(screen.getByTestId("drafts"));
    const [late, trial] = drafts.getAllByRole("textbox") as HTMLTextAreaElement[];
    expect(late!.value).toContain("1,000");
    expect(trial!.value).toContain("24");
    // What is sent is what is written there at the moment of pressing.
    await user.clear(late!);
    await user.type(late!, "Hello");
    expect(drafts.getAllByRole("link")[0]).toHaveAttribute("href", "https://wa.me/201001234567?text=Hello");
  });

  it("adds a task for each ticked client", async () => {
    vi.mocked(addTask).mockResolvedValue(company());
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("checkbox", { name: "Zzz Late" }));
    await user.click(screen.getByRole("checkbox", { name: "Mmm Trial" }));
    await user.click(screen.getByTestId("clients-follow"));
    await user.click(within(screen.getByRole("dialog")).getByTestId("form-submit"));
    await waitFor(() => expect(addTask).toHaveBeenCalledTimes(1));
    expect(vi.mocked(addTask).mock.calls[0]![0]).toMatchObject({ client_ids: ["late", "trial"], due_on: "2026-12-22" });
    await waitFor(() => expect(screen.queryByTestId("clients-picked")).toBeNull());
  });

  it("forgets what was ticked once the list is another list", async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("checkbox", { name: "Zzz Late" }));
    await user.selectOptions(screen.getByTestId("clients-status"), "ACTIVE");
    expect(screen.queryByTestId("clients-picked")).toBeNull();
  });

  it("keeps the columns chosen, and a list of filters under a name, on this device", async () => {
    const user = userEvent.setup();
    const { unmount } = await open();
    await user.click(screen.getByTestId("clients-columns"));
    const dialog = within(screen.getByTestId("columns"));
    await user.click(dialog.getByRole("checkbox", { name: text.column.health }));
    await user.click(dialog.getByRole("checkbox", { name: text.column.students }));
    await user.click(screen.getByTestId("columns-save"));
    expect(cell("calm", "students")).toBe("10");
    expect(cell("calm", "health")).toBeUndefined();

    await user.selectOptions(screen.getByTestId("clients-status"), "TRIAL");
    await user.click(screen.getByTestId("clients-keep"));
    await user.type(within(screen.getByRole("dialog")).getByRole("textbox"), "My trials");
    await user.click(screen.getByTestId("form-submit"));
    unmount();

    await open();
    expect(cell("calm", "students")).toBe("10");
    await user.click(screen.getByRole("button", { name: "My trials" }));
    expect(rows()).toEqual(["trial"]);
  });

  it("takes the filtered list out as a sheet, with the month's worth as a number", async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByTestId("clients-status"), "owing");
    await user.click(screen.getByTestId("clients-export"));
    const sheet = vi.mocked(downloadAccountingSheet).mock.calls[0]![0] as { rows: { client: { id: string } }[]; columns: { header: string; value: (row: unknown) => unknown }[] };
    expect(sheet.rows.map((row) => row.client.id)).toEqual(["late"]);
    expect(sheet.columns.find((c) => c.header === text.export.perMonth)?.value(sheet.rows[0])).toBe(100_000);
  });

  it("says the clients could not be read, and offers to try again", async () => {
    vi.mocked(api.listClients).mockRejectedValueOnce(new Error("down"));
    openPanel(<ClientsScreen />);
    const note = await screen.findByRole("alert");
    await userEvent.click(within(note).getByRole("button"));
    await screen.findByTestId("clients-table");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the deleted clients", () => {
  const gone = listed("gone", "Gone Academy", {
    status: "SUSPENDED",
    student_count: 61,
    teacher_count: 12,
    deleted_at: "2026-12-15T10:00:00+02:00",
    deleted_by_name: "Sara",
    status_before_delete: "ACTIVE",
  });
  beforeEach(() => void vi.mocked(api.listDeletedClients).mockResolvedValue({ clients: [gone] } as never));

  it("lists each with its size, who deleted it and how it stood", async () => {
    await open(undefined, true);
    expect(cell("gone", "size")).toContain("61");
    expect(cell("gone", "deletedBy")).toBe("Sara");
    expect(cell("gone", "was")).toBe(text.status.ACTIVE);
  });

  it("brings one back after a confirmation, and reads the lists again", async () => {
    vi.mocked(api.restoreClient).mockResolvedValue({ ok: true, status: "ACTIVE" });
    await open(undefined, true);
    await userEvent.click(screen.getByTestId("restore-gone"));
    expect(api.restoreClient).not.toHaveBeenCalled();
    // Its button is not the row: the client's file does not open behind the question.
    expect(nav.push).not.toHaveBeenCalled();
    vi.mocked(api.listDeletedClients).mockResolvedValue({ clients: [] } as never);
    await userEvent.click(within(screen.getByTestId("restore-dialog")).getByTestId("form-submit"));
    await waitFor(() => expect(api.restoreClient).toHaveBeenCalledWith("gone"));
    expect(await screen.findByText(ar.clients.trash.empty)).toBeInTheDocument();
    expect(api.listClients).toHaveBeenCalledTimes(2);
  });

  it("offers no way back without the right to delete", async () => {
    await open(["academy.read"], true);
    expect(rows()).toEqual(["gone"]);
    expect(screen.queryByTestId("restore-gone")).toBeNull();
  });
});
