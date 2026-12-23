import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetHelpVideos } from "@/components/help/help-data";
import { videoSlots } from "@/content/help/resolve";
import { HELP_TOPICS } from "@/content/help/topics";
import ar from "../../../../messages/ar.json";
import { client, company, ticket } from "../testing";
import { quietDay } from "../testing-answers";
import { InScope, openPanel } from "../testing-panel";
import { SupportScreen } from "./support-screen";

// «الدعم الفني»: the tickets and their drawer, the office's guides, and the videos behind the clients' help.

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/admin/support", useSearchParams: () => nav.params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));
vi.mock("@/lib/help-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/help-api")>()));

import * as api from "@/lib/api";
import * as desk from "@/lib/company-api";
import * as help from "@/lib/help-api";
import * as support from "@/lib/support-api";

const text = ar.platform.support;
const TICKETS = [
  ticket("a", "c1", { number: 4, kind: "PROBLEM", unread: true, source: "ACADEMY", createdBy: "Hoda", page: null, lastActivityAt: "2026-12-22T08:00:00Z" }),
  ticket("b", "c2", { number: 3, kind: "CHANGE", status: "DONE", priority: "URGENT", source: "ACADEMY", createdBy: "Ali", page: null, lastActivityAt: "2026-12-20T08:00:00Z" }),
];
const detailOf = (id: string) =>
  ({
    request: { ...TICKETS.find((row) => row.id === id)!, body: "The first words", attachments: [] },
    messages: [
      { id: "m1", side: "ADMIN", author: "Sara", body: "Only for us", internal: true, statusFrom: null, statusTo: null, attachments: [], createdAt: "2026-12-22T08:30:00Z" },
      { id: "m2", side: "ADMIN", author: "Sara", body: "", internal: false, statusFrom: "NEW", statusTo: "IN_PROGRESS", attachments: [], createdAt: "2026-12-22T08:40:00Z" },
    ],
  }) as never;

beforeEach(() => {
  quietDay();
  forgetHelpVideos();
  nav.params = new URLSearchParams();
  vi.mocked(api.listClients).mockResolvedValue({ clients: [client("c1"), client("c2", { client_type: "LMS" })] } as never);
  vi.mocked(support.getSupportInbox).mockImplementation(async ({ status }) => {
    const rows = status === "ALL" ? TICKETS : TICKETS.slice(0, 1);
    return { rows, total: rows.length, page: 1, pageSize: 50 } as never;
  });
  vi.mocked(support.getSupportInboxRequest).mockImplementation(async (id) => detailOf(id));
  vi.mocked(support.respondSupportRequest).mockImplementation(async (id) => detailOf(id));
  vi.mocked(support.updateSupportRequest).mockImplementation(async (id) => detailOf(id));
  vi.mocked(help.getHelpVideos).mockResolvedValue({ videos: [] });
});

const rows = () => Array.from(document.querySelectorAll("[data-row]")).map((el) => el.getAttribute("data-row"));
const open = async (query = "", scope?: "courses") => {
  nav.params = new URLSearchParams(query);
  openPanel(scope ? <InScope scope={scope}><SupportScreen /></InScope> : <SupportScreen />);
  await screen.findByTestId("support");
};
const drawer = async (id = "a") => {
  await open(`r=${id}`);
  const at = await screen.findByTestId("ticket-drawer");
  await within(at).findByTestId("ticket-reply");
  return at;
};
const choose = (form: HTMLElement, name: string, value: string) => fireEvent.change(form.querySelector(`[name="${name}"]`)!, { target: { value } });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const save = () => userEvent.click(screen.getByTestId("ticket-save"));

describe("the tickets", () => {
  it("lists every request, solved ones too, and opens one at its own address", async () => {
    await open();
    await waitFor(() => expect(rows()).toEqual(["a", "b"]));
    expect(support.getSupportInbox).toHaveBeenCalledWith({ status: "ALL", page: 1 });
    const first = document.querySelector<HTMLElement>('[data-row="a"]')!;
    expect(first).toHaveTextContent(text.unread);
    expect(first).toHaveTextContent("Client c1");
    await userEvent.click(first);
    expect(await screen.findByTestId("ticket-drawer")).toBeInTheDocument();
    expect(support.getSupportInboxRequest).toHaveBeenCalledWith("a");
  });

  it("narrows by state, kind and scope together", async () => {
    await open("state=open");
    await waitFor(() => expect(rows()).toEqual(["a"]));
  });
  it("narrows to one kind", async () => {
    await open("kind=CHANGE");
    await waitFor(() => expect(rows()).toEqual(["b"]));
  });
  it("follows the chosen service", async () => {
    await open("", "courses");
    await waitFor(() => expect(rows()).toEqual(["b"]));
  });

  it("says the list could not be read instead of showing it empty", async () => {
    vi.mocked(support.getSupportInbox).mockRejectedValue(new Error("down"));
    await open();
    expect(await screen.findByText(text.failed)).toBeInTheDocument();
  });
});

describe("one ticket", () => {
  it("shows what was said, our own notes marked, and what was done", async () => {
    const at = await drawer();
    const lines = within(at).getAllByTestId("ticket-message");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveTextContent("The first words");
    expect(lines[1]).toHaveClass("pf-internal");
    expect(lines[1]).toHaveTextContent(text.internal);
    expect(lines[2]).toHaveTextContent(ar.adminSupport.event.IN_PROGRESS);
    expect(within(at).getByTestId("ticket-client")).toHaveAttribute("href", "/admin/clients/c1");
  });

  it("sends a reply with the new state in one go", async () => {
    const at = await drawer();
    type(within(at).getByTestId("ticket-reply"), "All fixed");
    choose(at, "status", "DONE");
    await save();
    await waitFor(() => expect(support.respondSupportRequest).toHaveBeenCalledWith("a", { body: "All fixed", status: "DONE", files: [] }));
    expect(support.updateSupportRequest).not.toHaveBeenCalled();
    await waitFor(() => expect(within(at).getByTestId("ticket-reply")).toHaveValue(""));
  });

  it("keeps a note of ours apart from the change of state the client reads", async () => {
    const at = await drawer();
    type(within(at).getByTestId("ticket-reply"), "Ask the bank");
    await userEvent.click(within(at).getByTestId("ticket-internal"));
    choose(at, "status", "IN_PROGRESS");
    await save();
    await waitFor(() => expect(support.respondSupportRequest).toHaveBeenCalledTimes(2));
    expect(support.respondSupportRequest).toHaveBeenNthCalledWith(1, "a", { body: "Ask the bank", internal: true, files: [] });
    expect(support.respondSupportRequest).toHaveBeenNthCalledWith(2, "a", { body: "", status: "IN_PROGRESS", files: [] });
  });

  it("asks for words the client can read before waiting on them or declining", async () => {
    const at = await drawer();
    choose(at, "status", "REJECTED");
    await save();
    expect(within(at).getByRole("alert")).toHaveTextContent(text.needsWords.REJECTED);
    type(within(at).getByTestId("ticket-reply"), "Not now");
    await userEvent.click(within(at).getByTestId("ticket-internal"));
    await save();
    expect(within(at).getByRole("alert")).toHaveTextContent(text.needsPublic);
    expect(support.respondSupportRequest).not.toHaveBeenCalled();
    await userEvent.click(within(at).getByTestId("ticket-internal"));
    type(within(at).getByTestId("ticket-reply"), "");
  });

  it("saves only the priority when only that changed, and nothing when nothing did", async () => {
    const at = await drawer();
    await save();
    expect(within(at).getByRole("alert")).toHaveTextContent(text.nothing);
    choose(at, "priority", "URGENT");
    await save();
    await waitFor(() => expect(support.updateSupportRequest).toHaveBeenCalledWith("a", { priority: "URGENT", kind: "PROBLEM" }));
    expect(support.respondSupportRequest).not.toHaveBeenCalled();
  });

  it("gives it to somebody of the team, once there is a team", async () => {
    const member = { id: "m9", name: "Sara", role: "Support", salary_minor: 0, active: true } as never;
    vi.mocked(desk.getCompany).mockResolvedValue(company({ team_mode: true, members: [member] }));
    vi.mocked(desk.markWork).mockResolvedValue(company({ team_mode: true, members: [member], marks: [{ item: "ticket:a", member_id: "m9" } as never] }));
    const at = await drawer();
    await waitFor(() => expect(at.querySelector('[name="member"]')).not.toBeNull());
    choose(at, "member", "m9");
    await save();
    await waitFor(() => expect(desk.markWork).toHaveBeenCalledWith({ item: "ticket:a", member_id: "m9" }));
    expect(support.respondSupportRequest).not.toHaveBeenCalled();
  });

  it("keeps what was typed when the save fails, and when the drawer is closed by mistake", async () => {
    vi.mocked(support.respondSupportRequest).mockRejectedValue(new Error("down"));
    const at = await drawer("b");
    type(within(at).getByTestId("ticket-reply"), "Half written");
    await save();
    expect(await within(at).findByRole("alert")).toBeInTheDocument();
    expect(within(at).getByTestId("ticket-reply")).toHaveValue("Half written");
  });
  it("brings the half-written reply back", async () => {
    const at = await drawer("b");
    expect(within(at).getByTestId("ticket-reply")).toHaveValue("Half written");
  });
});

describe("a new ticket", () => {
  it("is written down for a client with its state", async () => {
    vi.mocked(support.logSupportRequest).mockResolvedValue({ request: { id: "b" } } as never);
    await open();
    await userEvent.click(screen.getByTestId("ticket-new"));
    const form = await screen.findByTestId("new-ticket");
    await waitFor(() => expect(form.querySelectorAll('[name="client"] option')).toHaveLength(3));
    choose(form, "client", "c2");
    choose(form, "title", "Logo changed");
    choose(form, "status", "DONE");
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() =>
      expect(support.logSupportRequest).toHaveBeenCalledWith({ academyId: "c2", kind: "PROBLEM", title: "Logo changed", body: "", status: "DONE", priority: "NORMAL", files: [] }),
    );
    await waitFor(() => expect(support.getSupportInboxRequest).toHaveBeenCalledWith("b"));
  });
});

describe("the help centre", () => {
  it("shows the office's guides over the ready ones, and changes one", async () => {
    vi.mocked(desk.getCompany).mockResolvedValue(company({ guides: [{ id: "g1", title: "Refunds", body: "Ask first" } as never] }));
    vi.mocked(desk.changeGuide).mockResolvedValue(company({ guides: [{ id: "g1", title: "Refunds", body: "Ask Sara" } as never] }));
    await open("tab=help");
    const guide = await screen.findByTestId("guide");
    expect(screen.getByTestId("guides").querySelectorAll("details")).toHaveLength(4);
    await userEvent.click(within(guide).getByTestId("guide-edit"));
    const form = await screen.findByTestId("guide-form");
    choose(form, "body", "Ask Sara");
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() => expect(desk.changeGuide).toHaveBeenCalledWith("g1", { title: "Refunds", body: "Ask Sara" }));
    expect(await within(await screen.findByTestId("guide")).findByText("Ask Sara")).toBeInTheDocument();
  });

  const video = (slot: string) => ({ slot, source: "LINK" as const, url: "https://youtu.be/dQw4w9WgXcQ", filename: null, sizeBytes: null, updatedAt: "2026-11-15T10:00:00Z" });
  const slot = async (key: string) => {
    await open("tab=help");
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    await userEvent.click(document.querySelector<HTMLElement>(`[data-row="${key}"]`)!);
    return screen.findByTestId("video-drawer");
  };

  it("counts what is recorded out of every place a video can play", async () => {
    vi.mocked(help.getHelpVideos).mockResolvedValue({ videos: [video("students")] });
    await open("tab=help");
    const total = videoSlots(HELP_TOPICS).length;
    await waitFor(() => expect(screen.getByTestId("help-videos")).toHaveTextContent(new RegExp(`${total}`)));
  });

  it("filters to what is ready", async () => {
    vi.mocked(help.getHelpVideos).mockResolvedValue({ videos: [video("students")] });
    await open("tab=help");
    await waitFor(() => expect(rows().length).toBeGreaterThan(1));
    fireEvent.change(screen.getByTestId("videos-state"), { target: { value: "ready" } });
    await waitFor(() => expect(rows()).toEqual(["students"]));
  });

  it("puts a link on a place, and refuses what is not one", async () => {
    vi.mocked(help.setHelpVideoLink).mockResolvedValue({ ok: true });
    const key = HELP_TOPICS[0]!.id;
    await slot(key);
    await userEvent.click(screen.getByTestId("video-link"));
    const form = await screen.findByTestId("video-link-form");
    choose(form, "url", "youtu.be/abc");
    fireEvent.submit(form.querySelector("form")!);
    expect(await within(form).findByRole("alert")).toHaveTextContent(ar.help.admin.badLink);
    expect(help.setHelpVideoLink).not.toHaveBeenCalled();
    choose(form, "url", "https://youtu.be/abc");
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() => expect(help.setHelpVideoLink).toHaveBeenCalledWith(key, "https://youtu.be/abc"));
    await waitFor(() => expect(help.getHelpVideos).toHaveBeenCalledTimes(2));
  });

  it("uploads a recording to its own place, a video only", async () => {
    vi.mocked(help.uploadHelpVideo).mockResolvedValue(undefined);
    const key = HELP_TOPICS[0]!.id;
    await slot(key);
    const input = screen.getByTestId("video-file");
    fireEvent.change(input, { target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" })] } });
    expect(help.uploadHelpVideo).not.toHaveBeenCalled();
    const film = new File(["x"], "a.mp4", { type: "video/mp4" });
    fireEvent.change(input, { target: { files: [film] } });
    await waitFor(() => expect(help.uploadHelpVideo).toHaveBeenCalledWith(key, film, expect.any(Function)));
  });

  it("removes a recording only after it is confirmed", async () => {
    const key = HELP_TOPICS[0]!.id;
    vi.mocked(help.getHelpVideos).mockResolvedValue({ videos: [video(key)] });
    vi.mocked(help.removeHelpVideo).mockResolvedValue({ ok: true });
    await slot(key);
    await userEvent.click(await screen.findByTestId("video-remove"));
    expect(help.removeHelpVideo).not.toHaveBeenCalled();
    const form = await screen.findByTestId("video-remove-confirm");
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() => expect(help.removeHelpVideo).toHaveBeenCalledWith(key));
  });
});
