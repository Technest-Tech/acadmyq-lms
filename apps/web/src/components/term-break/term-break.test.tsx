import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import { makeSession, withAuth } from "@/test/auth";
import type { TermBreak } from "@/lib/term-break-api";
import { TermBreakCard } from "./term-break-card";
import { TermBreakNotice } from "./term-break-notice";

/**
 * The break between two terms (`term_break`): the settings card shows what the two dates will
 * cancel before saving them, says where the academy stands and resumes work on the spot; the notice
 * across the panel is loud while work is stopped and silent without the switch.
 */

const getTermBreak = vi.fn();
const previewTermBreak = vi.fn();
const setTermBreak = vi.fn();
const removeTermBreak = vi.fn();

vi.mock("@/lib/term-break-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/term-break-api")>()),
  getTermBreak: () => getTermBreak(),
  previewTermBreak: (dates: unknown) => previewTermBreak(dates),
  setTermBreak: (dates: unknown) => setTermBreak(dates),
  removeTermBreak: () => removeTermBreak(),
}));

const ar = arMessages.termBreak;

const owner = makeSession("ACADEMY_OWNER", {
  permissions: ["settings.manage"],
  capabilities: ["groups", "centre", "term_break"],
});

function termBreak(over: Partial<TermBreak> = {}): TermBreak {
  return {
    id: "b1",
    name: "أجازة نهاية الترم",
    term_ends_on: "2027-01-09",
    resumes_on: "2027-02-01",
    state: "UPCOMING",
    cancelled: { group_lessons: 5, sessions: 2 },
    groups_ending: 0,
    ...over,
  };
}

describe("TermBreakCard — the term's last day and the resume day", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTermBreak.mockResolvedValue({ term_break: null });
  });

  it("previews what the dates will cancel, warns about groups that end on their own, then saves on confirm", async () => {
    previewTermBreak.mockResolvedValue({ group_lessons: 4, sessions: 1, groups_ending: 3 });
    setTermBreak.mockResolvedValue({ term_break: termBreak(), cancelled: { group_lessons: 4, sessions: 1 }, restored: { group_lessons: 0, sessions: 0 } });
    const changed = vi.fn();
    window.addEventListener("term-break-changed", changed);
    const user = userEvent.setup();
    render(withAuth(owner, <TermBreakCard />));

    await user.click(await screen.findByTestId("term-break-set"));
    fireEvent.change(screen.getByTestId("term-break-ends"), { target: { value: "2027-01-09" } });
    // The day right after the term's last day closes nothing: not enough.
    fireEvent.change(screen.getByTestId("term-break-resumes"), { target: { value: "2027-01-10" } });
    expect(screen.getByTestId("term-break-next")).toBeDisabled();
    fireEvent.change(screen.getByTestId("term-break-resumes"), { target: { value: "2027-02-01" } });
    await user.click(screen.getByTestId("term-break-next"));

    const confirm = await screen.findByTestId("term-break-confirm");
    expect(previewTermBreak).toHaveBeenCalledWith({ term_ends_on: "2027-01-09", resumes_on: "2027-02-01" });
    expect(within(confirm).getByText(/سيتم إلغاء 5 حصة/)).toBeInTheDocument();
    expect(within(confirm).getByTestId("term-break-groups-ending")).toHaveTextContent("3 مجموعة");
    expect(setTermBreak).not.toHaveBeenCalled();

    getTermBreak.mockResolvedValue({ term_break: termBreak() });
    await user.click(within(confirm).getByTestId("term-break-confirm-submit"));
    await waitFor(() => expect(setTermBreak).toHaveBeenCalledWith({ term_ends_on: "2027-01-09", resumes_on: "2027-02-01" }));
    expect(await screen.findByTestId("term-break-current")).toBeInTheDocument();
    expect(changed).toHaveBeenCalled();
    window.removeEventListener("term-break-changed", changed);
  });

  it("shows the current break and resumes work on the spot", async () => {
    getTermBreak.mockResolvedValue({ term_break: termBreak({ state: "STOPPED" }) });
    removeTermBreak.mockResolvedValue({ ok: true, restored: { group_lessons: 5, sessions: 2 } });
    const user = userEvent.setup();
    render(withAuth(owner, <TermBreakCard />));

    expect(await screen.findByTestId("term-break-state")).toHaveTextContent(ar.state.STOPPED);
    expect(screen.getByText(/7 حصة ملغاة/)).toBeInTheDocument();

    await user.click(screen.getByTestId("term-break-remove"));
    getTermBreak.mockResolvedValue({ term_break: null });
    await user.click(await screen.findByTestId("term-break-remove-submit"));
    await waitFor(() => expect(removeTermBreak).toHaveBeenCalled());
    expect(await screen.findByText(/إرجاع 7 حصة/)).toBeInTheDocument();
  });

  it("is read-only for whoever may not change the academy's settings", async () => {
    getTermBreak.mockResolvedValue({ term_break: termBreak() });
    const viewer = makeSession("SUPERVISOR", { permissions: [], capabilities: ["term_break"] });
    render(withAuth(viewer, <TermBreakCard />));

    expect(await screen.findByTestId("term-break-current")).toBeInTheDocument();
    expect(screen.queryByTestId("term-break-edit")).not.toBeInTheDocument();
    expect(screen.queryByTestId("term-break-remove")).not.toBeInTheDocument();
  });
});

describe("TermBreakNotice — across the panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is loud while work is stopped, and names the resume day", async () => {
    getTermBreak.mockResolvedValue({ term_break: termBreak({ state: "STOPPED" }) });
    render(withAuth(owner, <TermBreakNotice pathname="/dashboard" />));

    const notice = await screen.findByTestId("term-break-stopped");
    expect(within(notice).getByText(ar.notice.stoppedTitle)).toBeInTheDocument();
    expect(notice).toHaveTextContent("2027");
    expect(within(notice).getByRole("link", { name: ar.notice.action })).toHaveAttribute("href", "/settings?tab=holidays");
  });

  it("says nothing while the term's end is far, and nothing at all without the switch", async () => {
    getTermBreak.mockResolvedValue({ term_break: termBreak({ term_ends_on: "2099-01-09", resumes_on: "2099-02-01" }) });
    const { unmount } = render(withAuth(owner, <TermBreakNotice pathname="/dashboard" />));
    await waitFor(() => expect(getTermBreak).toHaveBeenCalled());
    expect(screen.queryByTestId("term-break-upcoming")).not.toBeInTheDocument();
    expect(screen.queryByTestId("term-break-stopped")).not.toBeInTheDocument();
    unmount();

    getTermBreak.mockClear();
    const off = makeSession("ACADEMY_OWNER", { permissions: ["settings.manage"], capabilities: ["groups", "centre"] });
    render(withAuth(off, <TermBreakNotice pathname="/dashboard" />));
    expect(getTermBreak).not.toHaveBeenCalled();
  });

  it("says the end is near in the term's last two weeks", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    getTermBreak.mockResolvedValue({ term_break: termBreak({ term_ends_on: soon, resumes_on: later }) });
    render(withAuth(owner, <TermBreakNotice pathname="/dashboard" />));

    expect(await screen.findByTestId("term-break-upcoming")).toBeInTheDocument();
  });
});
