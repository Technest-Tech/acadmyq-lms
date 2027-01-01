import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../../messages/en.json";
import { ApiError } from "@/lib/api";
import { claim, desk, finding, home, hub, load, minutesAgo, proposal, readNumber, reminders, sendNumber, target, watch } from "./hub-fixtures";
import { WhatsAppHub } from "./whatsapp-hub";

// The WhatsApp page of an academy with the desks: what waits for the owner in one list, each
// desk's jobs as switches, and the numbers with the settings that hold for all of them.

const auth = vi.hoisted(() => ({ capabilities: [] as string[] }));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ can: () => true, session: { role: "ACADEMY_OWNER", academyId: "a1", capabilities: auth.capabilities } }),
}));
vi.mock("@/lib/whatsapp-desks-api", async (original) => ({
  ...(await original<typeof import("@/lib/whatsapp-desks-api")>()),
  getDesks: vi.fn(),
  getHub: vi.fn(),
  getHubLoad: vi.fn(),
  getWatch: vi.fn(),
  getChatLines: vi.fn(),
  settleChat: vi.fn(),
  reopenChat: vi.fn(),
  decideFinding: vi.fn(),
  dismissClaim: vi.fn(),
  reopenClaim: vi.fn(),
  recordClaim: vi.fn(),
  decideAgentProposal: vi.fn(),
  undoAgentAction: vi.fn(),
  runAgentNow: vi.fn(),
  updateDesk: vi.fn(),
  updateDeskJob: vi.fn(),
  saveDailyReport: vi.fn(),
  saveReadingSettings: vi.fn(),
  createDeskNumber: vi.fn(),
  updateDeskNumber: vi.fn(),
  deleteDeskNumber: vi.fn(),
  connectDeskNumber: vi.fn(),
  getDeskNumberStatus: vi.fn(),
  getSenderGroups: vi.fn(),
  getComingTrials: vi.fn(),
  testDeskTarget: vi.fn(),
}));
vi.mock("@/lib/lesson-reminders-api", async (original) => ({
  ...(await original<typeof import("@/lib/lesson-reminders-api")>()),
  getLessonReminders: vi.fn(),
  launchLessonReminders: vi.fn(),
  stopLessonReminders: vi.fn(),
  updateLessonReminderSettings: vi.fn(),
}));

import * as reminderApi from "@/lib/lesson-reminders-api";
import * as api from "@/lib/whatsapp-desks-api";

const h = enMessages.whatsappHub;
const d = enMessages.whatsappDesks;
const ok = { ok: true };

async function open(tab?: string) {
  const page = render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <WhatsAppHub />
    </NextIntlClientProvider>,
  );
  await screen.findByTestId("hub-tab-today");
  if (tab) await userEvent.click(screen.getByTestId(`hub-tab-${tab}`));
  return page;
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.capabilities = ["whatsapp.automation", "whatsapp.desks", "whatsapp.group_reminders"];
  vi.mocked(api.getDesks).mockResolvedValue(home());
  vi.mocked(api.getHub).mockResolvedValue(hub());
  vi.mocked(api.getHubLoad).mockResolvedValue(load());
  vi.mocked(api.getWatch).mockResolvedValue(watch());
  vi.mocked(api.getComingTrials).mockResolvedValue({ trials: [] });
  vi.mocked(reminderApi.getLessonReminders).mockResolvedValue(reminders());
});

describe("Staying up to date", () => {
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  });
  const look = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    fireEvent(document, new Event("visibilitychange"));
  };

  it("reads itself again every minute and when its tab is opened again, not while it is hidden", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await open();
    expect(screen.getByTestId("hub-count")).toHaveTextContent("4");
    vi.mocked(api.getDesks).mockResolvedValue(home({ claims: [] }));
    act(() => void vi.advanceTimersByTime(60_000));
    await waitFor(() => expect(screen.getByTestId("hub-count")).toHaveTextContent("3"));

    const reads = () => vi.mocked(api.getDesks).mock.calls.length;
    let before = reads();
    look("hidden");
    act(() => void vi.advanceTimersByTime(180_000));
    expect(reads()).toBe(before);
    look("visible");
    await waitFor(() => expect(reads()).toBe(before + 1));

    // A minute it cannot read changes nothing on screen.
    before = reads();
    vi.mocked(api.getDesks).mockRejectedValueOnce(new ApiError(500, "boom"));
    act(() => void vi.advanceTimersByTime(60_000));
    await waitFor(() => expect(reads()).toBe(before + 1));
    expect(screen.getByTestId("hub-count")).toHaveTextContent("3");
  });

  it("keeps what is being typed, and what did not answer this time", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await open("SALES");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    const box = screen.getByTestId("hub-agent-instructions");
    await userEvent.clear(box);
    await userEvent.type(box, "Tell Mai first");
    vi.mocked(api.getWatch).mockRejectedValueOnce(new ApiError(500, "boom"));
    const before = vi.mocked(api.getDesks).mock.calls.length;
    act(() => void vi.advanceTimersByTime(60_000));
    await waitFor(() => expect(vi.mocked(api.getDesks).mock.calls.length).toBe(before + 1));
    expect(screen.getByTestId("hub-agent-instructions")).toHaveValue("Tell Mai first");
    await userEvent.click(screen.getByTestId("hub-tab-today"));
    expect(screen.getByText("A parent complained and nobody answered")).toBeInTheDocument();
  });

  it("never lets an older answer cover a newer one", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await open();
    let late: (value: api.DesksHome) => void = () => {};
    vi.mocked(api.getDesks).mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    act(() => void vi.advanceTimersByTime(60_000));
    vi.mocked(api.getDesks).mockResolvedValue(home({ claims: [] }));
    act(() => void vi.advanceTimersByTime(60_000));
    await waitFor(() => expect(screen.getByTestId("hub-count")).toHaveTextContent("3"));
    await act(async () => late(home()));
    expect(screen.getByTestId("hub-count")).toHaveTextContent("3");
  });
});

describe("Today", () => {
  it("puts everything that waits for the owner in one list, what is serious first", async () => {
    await open();

    expect(screen.getByTestId("hub-count")).toHaveTextContent("4");
    expect(screen.getByTestId("hub-stat-all")).toHaveTextContent("4");
    const rows = within(screen.getByTestId("hub-queue")).getAllByRole("heading", { level: 3 });
    expect(rows.map((r) => r.textContent)).toEqual([
      "A parent complained and nobody answered",
      expect.stringContaining("from Yusuf's father"),
      "The sales assistant suggests closing a lead: Hamza's father",
      "Zeinab's father is waiting for an answer",
    ]);

    // One kind only, and back by pressing it again.
    await userEvent.click(screen.getByTestId("hub-stat-reply"));
    expect(within(screen.getByTestId("hub-queue")).getAllByRole("heading", { level: 3 })).toHaveLength(1);
    await userEvent.click(screen.getByTestId("hub-stat-reply"));
    expect(within(screen.getByTestId("hub-queue")).getAllByRole("heading", { level: 3 })).toHaveLength(4);
  });

  it("puts a wait that passed the second alert among the serious ones", async () => {
    vi.mocked(api.getWatch).mockResolvedValue(watch({ open: [finding({ severity: "LOW" })] }));
    vi.mocked(api.getDesks).mockResolvedValue(
      home({ desks: [desk("SALES", { waiting: [{ id: "chat9", name: "Salma's mother", phone: null, known_as: null, line_name: "Hoda's phone", waiting_since: minutesAgo(48) }] }), desk("SUPERVISION"), desk("PAYMENTS")] }),
    );
    await open();
    expect(within(screen.getByTestId("hub-queue")).getAllByRole("heading", { level: 3 })[0]).toHaveTextContent("Salma's mother is waiting for an answer");
  });

  it("shows the conversation, ends the wait, and takes that back", async () => {
    vi.mocked(api.getChatLines).mockResolvedValue({ messages: [{ id: "x1", from_me: false, kind: "text", body: "Can I have the lesson link?", sent_at: minutesAgo(22) }] });
    vi.mocked(api.settleChat).mockResolvedValue({ before: "2026-12-20T10:00:00Z" });
    vi.mocked(api.reopenChat).mockResolvedValue(ok);
    await open();

    await userEvent.click(screen.getByTestId("hub-open-reply-chat1"));
    expect(await screen.findByTestId("hub-chat")).toHaveTextContent("Can I have the lesson link?");
    await userEvent.click(screen.getByTestId("hub-answered-chat1"));
    expect(await screen.findByTestId("hub-toast")).toHaveTextContent(h.queue.removed);
    expect(api.settleChat).toHaveBeenCalledWith("chat1");

    await userEvent.click(screen.getByTestId("hub-undo"));
    await waitFor(() => expect(screen.getByTestId("hub-toast")).toHaveTextContent(h.undone));
    expect(api.reopenChat).toHaveBeenCalledWith("chat1", "2026-12-20T10:00:00Z");
  });

  it("puts a transfer on the bill chosen, never for more than the bill owes", async () => {
    vi.mocked(api.recordClaim).mockResolvedValue(ok);
    await open();
    await userEvent.click(screen.getByTestId("hub-open-pay-c1"));

    const amount = screen.getByTestId("hub-amount-c1");
    expect(amount).toHaveValue(400);
    // The other bill owes less than what was paid.
    await userEvent.click(screen.getByRole("radio", { name: /Mariam/ }));
    expect(amount).toHaveValue(300);
    await userEvent.clear(amount);
    await userEvent.type(amount, "350");
    expect(screen.getByTestId("hub-record-c1")).toBeDisabled();
    await userEvent.clear(amount);
    await userEvent.type(amount, "300");
    await userEvent.click(screen.getByTestId("hub-record-c1"));

    await waitFor(() => expect(api.recordClaim).toHaveBeenCalledWith("c1", "b2", 30000));
    // Money that is recorded is not taken back from a toast.
    expect(await screen.findByTestId("hub-toast")).toHaveTextContent(d.payments.recorded);
    expect(screen.queryByTestId("hub-undo")).not.toBeInTheDocument();
  });

  it("sets a transfer aside with an undo, and closes a note both ways", async () => {
    vi.mocked(api.dismissClaim).mockResolvedValue(ok);
    vi.mocked(api.reopenClaim).mockResolvedValue(ok);
    vi.mocked(api.decideFinding).mockResolvedValue(ok);
    await open();

    await userEvent.click(screen.getByTestId("hub-not-payment-c1"));
    await userEvent.click(await screen.findByTestId("hub-undo"));
    expect(api.dismissClaim).toHaveBeenCalledWith("c1", false);
    await waitFor(() => expect(api.reopenClaim).toHaveBeenCalledWith("c1"));

    await userEvent.click(screen.getByTestId("hub-wrong-f1"));
    await waitFor(() => expect(api.decideFinding).toHaveBeenCalledWith("f1", "WRONG"));
    await waitFor(() => expect(screen.getByTestId("hub-toast")).toHaveTextContent(d.eye.markedWrong));
    await userEvent.click(screen.getByTestId("hub-undo"));
    await waitFor(() => expect(api.decideFinding).toHaveBeenLastCalledWith("f1", "OPEN"));
  });

  it("answers the assistant, and books a trial from here only when its teacher and hour came with it", async () => {
    vi.mocked(api.decideAgentProposal).mockResolvedValueOnce(ok).mockRejectedValueOnce(new ApiError(422, "AGENT_TEACHER_BUSY", { message: "AGENT_TEACHER_BUSY" }));
    const trial = (id: string, ready: boolean): api.AgentAction => ({ ...proposal, id, proposal: "TRIAL", ready });
    const proposals = [{ ...proposal, ready: true }, trial("a2", true), trial("a3", false)];
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES", { agent: { ...desk("SALES").agent!, proposals } }), desk("SUPERVISION"), desk("PAYMENTS")] }));
    await open();
    await userEvent.click(screen.getByTestId("hub-approve-a1"));
    await waitFor(() => expect(api.decideAgentProposal).toHaveBeenCalledWith("a1", true));
    await userEvent.click(screen.getByTestId("hub-approve-a2"));
    await waitFor(() => expect(screen.getByTestId("hub-toast")).toHaveTextContent(d.errors.AGENT_TEACHER_BUSY));
    expect(screen.queryByTestId("hub-approve-a3")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("hub-open-ok-a3"));
    expect(screen.getByTestId("hub-item-ok-a3")).toHaveTextContent(d.agent.trialFromPage);
  });

  it("says what a refusal means, and keeps the row", async () => {
    vi.mocked(api.recordClaim).mockRejectedValue(new ApiError(422, "BILL_NOT_OPEN", { code: "BILL_NOT_OPEN" }));
    await open();
    await userEvent.click(screen.getByTestId("hub-open-pay-c1"));
    await userEvent.click(screen.getByTestId("hub-record-c1"));
    expect(await screen.findByTestId("hub-toast")).toHaveTextContent(d.errors.BILL_NOT_OPEN);
    expect(screen.getByTestId("hub-item-pay-c1")).toBeInTheDocument();
  });

  it("warns of a number that dropped, and shows reply speed and what each number sent", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [sendNumber(), readNumber({ status: "LOGGED_OUT", down_since: minutesAgo(40) })] }));
    await open();

    expect(screen.getByTestId("hub-down-r1")).toHaveTextContent("Noor's phone dropped 40 min ago.");
    expect(screen.getByText("27 min")).toBeInTheDocument();
    expect(await screen.findByText("46 messages")).toBeInTheDocument();
    expect(screen.getByText("Daily limit 150")).toBeInTheDocument();
  });

  it("opens on the four set-up steps while nothing is linked", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ own: { linked: true, state: "LOGGED_OUT" }, numbers: [], claims: [], desks: [desk("SALES", { targets: [] }), desk("SUPERVISION", { targets: [] }), desk("PAYMENTS", { targets: [] })] }));
    vi.mocked(api.getWatch).mockResolvedValue(watch({ numbers: [], open: [], open_total: 0 }));
    await open();

    expect(screen.getByTestId("hub-own-down")).toHaveTextContent(h.alarm.ownTitle);
    expect(within(screen.getByTestId("hub-setup")).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByTestId("hub-stat-all")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("hub-step-read"));
    expect(screen.getByTestId("hub-number-kind")).toHaveValue("READ");
  });
});

describe("A desk", () => {
  it("shows its path, its jobs in three lists, and what it sent", async () => {
    await open("SUPERVISION");
    const page = screen.getByTestId("hub-desk-SUPERVISION");

    expect(within(page).getByRole("region", { name: h.route.label })).toHaveTextContent("Noor's phone");
    const group = (name: string) => within(within(page).getByRole("region", { name })).getAllByRole("heading", { level: 3 }).map((x) => x.textContent);
    expect(group(h.group.ai.title)).toEqual([d.agent.forDesk.SUPERVISION.title, d.watch.title]);
    expect(group(h.group.team.title)).toEqual([h.job.marks.name, h.job.late.name]);
    expect(group(h.group.out.title)).toEqual([h.job.lessons.name]);
    expect(screen.getByTestId("hub-summary-marks")).toHaveTextContent("A lesson with no attendance after 30 minutes, and a report not written after 6 hours");
    expect(screen.getByTestId("hub-summary-lessons")).toHaveTextContent(h.job.off);

    const log = within(screen.getByTestId("hub-log")).getAllByRole("listitem");
    expect(log[0]).toHaveTextContent(`${h.log.kind.LESSON_REMINDER}`);
    expect(log[0]).toHaveTextContent(h.log.status.READ);
    expect(log[1]).toHaveTextContent(`${d.events.SESSION_NOT_MARKED.label} · Yusuf`);
    expect(log[1]).toHaveTextContent(h.log.status.FAILED);
  });

  it("shows payments the numbers its transfers are read off, with no number of its own to add", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      home({ numbers: [sendNumber(), readNumber({ id: "r-sales", name: "Sales phone", desk: "SALES" }), readNumber({ id: "r-sup", name: "Supervision phone", desk: "SUPERVISION" })] }),
    );
    await open("PAYMENTS");
    expect(screen.getByTestId("hub-reader-r-sales")).toHaveTextContent(`Sales phone${d.desk.SALES.title}`);
    expect(screen.getByTestId("hub-reader-r-sup")).toHaveTextContent(`Supervision phone${d.desk.SUPERVISION.title}`);
    expect(screen.getByTestId("hub-readers-shared")).toHaveTextContent(h.route.sharedReaders);
    expect(screen.queryByTestId("hub-add-reader")).not.toBeInTheDocument();

    // The other desks still show only their own numbers, and can add one.
    await userEvent.click(screen.getByTestId("hub-tab-SUPERVISION"));
    expect(screen.getByTestId("hub-reader-r-sup")).toBeInTheDocument();
    expect(screen.queryByTestId("hub-reader-r-sales")).not.toBeInTheDocument();
    expect(screen.getByTestId("hub-add-reader")).toBeInTheDocument();
  });

  it("tells payments to link a sales or supervision number when nothing is read yet", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [sendNumber()] }));
    await open("PAYMENTS");
    expect(screen.getByTestId("hub-desk-PAYMENTS")).toHaveTextContent(h.route.noReadersPayments);
    expect(screen.queryByTestId("hub-add-reader")).not.toBeInTheDocument();
  });

  it("switches a job, and says why when the desk has no group", async () => {
    vi.mocked(api.updateDeskJob).mockResolvedValueOnce({ jobs: hub().jobs });
    await open("PAYMENTS");
    await userEvent.click(screen.getByTestId("hub-switch-bills"));
    expect(api.updateDeskJob).toHaveBeenCalledWith("PAYMENTS", "bills", { on: true });
    expect(await screen.findByTestId("hub-toast")).toHaveTextContent(`Now on: ${h.job.bills.name}`);

    vi.mocked(api.updateDeskJob).mockRejectedValueOnce(new ApiError(422, "NO_GROUP", { message: "NO_GROUP" }));
    await userEvent.click(screen.getByTestId("hub-switch-money"));
    await waitFor(() => expect(screen.getByTestId("hub-toast")).toHaveTextContent(d.errors.NO_GROUP));
  });

  it("saves the money alerts chosen, with how often a late bill is told", async () => {
    vi.mocked(api.updateDeskJob).mockResolvedValue({ jobs: hub().jobs });
    await open("PAYMENTS");
    await userEvent.click(screen.getByTestId("hub-edit-money"));
    const form = within(screen.getByTestId("hub-form-money"));
    expect(form.queryByTestId("hub-timing-payment_reminder_days")).not.toBeInTheDocument();

    await userEvent.click(form.getByRole("checkbox", { name: d.events.PAYMENT_OVERDUE.label }));
    await userEvent.selectOptions(form.getByTestId("hub-timing-payment_reminder_days"), "7");
    await userEvent.click(form.getByTestId("hub-form-money-save"));

    await waitFor(() =>
      expect(api.updateDeskJob).toHaveBeenCalledWith("PAYMENTS", "money", {
        on: true, events: ["PAYMENT_RECEIVED", "PAYMENT_OVERDUE"], not_marked_after_minutes: 30, report_overdue_hours: 6, payment_reminder_days: 7,
      }),
    );
  });

  it("keeps a second alert after the first, and leaves an off job off when its times change", async () => {
    const base = hub();
    vi.mocked(api.getHub).mockResolvedValue({ ...base, jobs: { ...base.jobs, SALES: { ...base.jobs.SALES, late: { ...base.jobs.SALES.late!, on: false } } } });
    vi.mocked(api.updateDeskJob).mockResolvedValue({ jobs: base.jobs });
    await open("SALES");
    await userEvent.click(screen.getByTestId("hub-edit-late"));
    const form = within(screen.getByTestId("hub-form-late"));

    await userEvent.selectOptions(form.getByLabelText(h.form.firstAlert), "30");
    await userEvent.selectOptions(form.getByLabelText(h.form.secondAlert), "30");
    expect(form.getByRole("alert")).toHaveTextContent(d.reading.escalateAfter);
    expect(form.getByTestId("hub-form-late-save")).toBeDisabled();
    await userEvent.selectOptions(form.getByLabelText(h.form.secondAlert), "120");
    await userEvent.click(form.getByTestId("hub-form-late-save"));
    await waitFor(() => expect(api.updateDeskJob).toHaveBeenCalledWith("SALES", "late", { on: false, reply_minutes: 30, escalate_minutes: 120 }));
  });

  it("switches the assistant and the review without touching their other choices", async () => {
    vi.mocked(api.updateDesk).mockResolvedValue(ok);
    await open("SALES");
    await userEvent.click(screen.getByTestId("hub-switch-agent"));
    // No instructions travel: they are as they were.
    expect(api.updateDesk).toHaveBeenLastCalledWith("SALES", {
      send_line_id: null,
      agent: { enabled: false, mode: "DRY", acts: true, every_minutes: 60, group_id: "t-SALES", per_day: 25, per_person_daily: 6 },
    });
    await waitFor(() => expect(screen.getByTestId("hub-switch-watch")).toBeEnabled());
    await userEvent.click(screen.getByTestId("hub-switch-watch"));
    expect(api.updateDesk).toHaveBeenLastCalledWith("SALES", { send_line_id: null, watch: { enabled: false, every_minutes: 60 } });
    await waitFor(() => expect(screen.getByTestId("hub-switch-trial")).toBeEnabled());
    await userEvent.click(screen.getByTestId("hub-switch-trial"));
    expect(api.updateDesk).toHaveBeenLastCalledWith("SALES", { send_line_id: null, trial: { enabled: false, lead_minutes: 30, at_start: true, parent: true, teacher: true } });
  });

  it("gives supervision and payments an assistant of their own, in its own words, that changes nothing", async () => {
    vi.mocked(api.updateDesk).mockResolvedValue(ok);
    await open("SUPERVISION");
    const mine = d.agent.forDesk.SUPERVISION;
    expect(screen.getByRole("switch", { name: mine.title })).toHaveAttribute("aria-checked", "false");
    await userEvent.click(screen.getByTestId("hub-switch-agent"));
    // Switched on with no group chosen, it takes the desk's one team group: without one it hears nobody.
    expect(api.updateDesk).toHaveBeenLastCalledWith("SUPERVISION", {
      send_line_id: "s1",
      agent: { enabled: true, mode: "DRY", acts: false, every_minutes: 60, group_id: "t-SUPERVISION", per_day: 25, per_person_daily: 6 },
    });

    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    const form = within(screen.getByTestId("hub-form-agent"));
    expect(form.getByText(mine.never)).toBeInTheDocument();
    expect(form.queryByText(d.agent.acts)).not.toBeInTheDocument();
    expect(form.getByText(d.agent.mode.dryHint)).toBeInTheDocument();
    await userEvent.selectOptions(form.getByTestId("hub-agent-mode"), "LIVE");
    expect(form.getByText(mine.liveHint)).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("hub-tab-PAYMENTS"));
    expect(screen.getByRole("switch", { name: d.agent.forDesk.PAYMENTS.title })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("hub-tab-SALES"));
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(within(screen.getByTestId("hub-form-agent")).getByText(d.agent.acts)).toBeInTheDocument();
  });

  it("does not guess the team's group when the desk has two", async () => {
    vi.mocked(api.updateDesk).mockResolvedValue(ok);
    const targets = [target({ id: "g1", name: "Supervision team" }), target({ id: "g2", jid: "201-2@g.us", name: "Night shift" })];
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION", { targets }), desk("PAYMENTS")] }));
    await open("SUPERVISION");
    await userEvent.click(screen.getByTestId("hub-switch-agent"));
    expect(vi.mocked(api.updateDesk).mock.lastCall?.[1].agent).toMatchObject({ enabled: true, group_id: null });
  });

  it("says an assistant that is on with no group hears nobody, in a trial run too", async () => {
    const on = { ...desk("SUPERVISION").agent!, enabled: true };
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION", { agent: on }), desk("PAYMENTS")] }));
    await open("SUPERVISION");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.getByTestId("hub-agent-deaf")).toHaveTextContent(d.agent.deaf);
    // Switched off, there is nothing to say.
    await userEvent.click(screen.getByTestId("hub-tab-PAYMENTS"));
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.queryByTestId("hub-agent-deaf")).not.toBeInTheDocument();
  });

  it("lists a conversation the assistant took off the waiting list, and lets the owner put it back", async () => {
    vi.mocked(api.undoAgentAction).mockResolvedValue(ok);
    const closed: api.AgentAction = {
      id: "n1", kind: "NO_ANSWER", status: "DONE", text: "آمين يارب", reason: "She closed with a prayer.", at: minutesAgo(8), proposal: null, result: null, due: null,
      leads: [], people: [], about: [{ kind: "CHAT", name: "Asmaa" }], answers: null, undoable: true,
    };
    const agent = { ...desk("SUPERVISION").agent!, enabled: true, mode: "LIVE" as const, group_id: "t-SUPERVISION", log: [closed] };
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION", { agent }), desk("PAYMENTS")] }));
    await open("SUPERVISION");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    const row = screen.getByTestId("hub-agent-row-n1");
    expect(row).toHaveTextContent(d.agent.kind.NO_ANSWER);
    expect(row).toHaveTextContent("About: Asmaa's message");
    expect(row).toHaveTextContent("آمين يارب");
    expect(row).toHaveTextContent("She closed with a prayer.");
    await userEvent.click(screen.getByTestId("hub-agent-undo-n1"));
    expect(api.undoAgentAction).toHaveBeenCalledWith("n1");
  });

  it("asks that desk's assistant to look, and says what stops it from running live", async () => {
    vi.mocked(api.runAgentNow).mockResolvedValue(ok);
    const on = { ...desk("PAYMENTS").agent!, enabled: true };
    vi.mocked(api.getDesks).mockResolvedValue(
      home({ desks: [desk("SALES"), desk("SUPERVISION", { agent: { ...on, mode: "LIVE", blocked: "NO_NUMBER" } }), desk("PAYMENTS", { agent: on })] }),
    );
    await open("PAYMENTS");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.getByTestId("hub-agent-log")).toHaveTextContent(d.agent.logEmpty);
    await userEvent.click(screen.getByTestId("hub-agent-run"));
    expect(api.runAgentNow).toHaveBeenCalledWith("PAYMENTS");

    await userEvent.click(screen.getByTestId("hub-tab-SUPERVISION"));
    expect(screen.getByTestId("hub-summary-agent")).toHaveTextContent(h.job.agent.liveTeam);
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.getByText(d.agent.forDesk.SUPERVISION.noNumber)).toBeInTheDocument();
  });

  it("shows a trial run line by line: to whom, about what, in answer to what, and why", async () => {
    const said = (id: string, over: Partial<api.AgentAction> = {}): api.AgentAction => ({
      id, kind: "SAY", status: "DRY", text: `line ${id}`, reason: null, at: minutesAgo(5), proposal: null, result: null, due: null, leads: [], people: [], about: [], answers: null, ...over,
    });
    const agent = {
      ...desk("SUPERVISION").agent!,
      enabled: true,
      last_run: { at: minutesAgo(5), status: "OK" as const, mode: "DRY" as const, summary: "One parent is waiting." },
      log: [
        said("1", { people: ["Hana"], reason: "Waiting for 40 minutes.", about: [{ kind: "CHAT", name: "Omar's father" }, { kind: "LESSONS", name: "Ms Noor" }] }),
        said("2", { answers: "who is left?", about: [{ kind: "GROUP", name: null }] }),
        ...["3", "4", "5", "6", "7"].map((id) => said(id)),
      ],
    };
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION", { agent }), desk("PAYMENTS")] }));
    await open("SUPERVISION");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));

    expect(screen.getByTestId("hub-form-agent")).toHaveTextContent("One parent is waiting.");
    const log = within(screen.getByTestId("hub-agent-log"));
    expect(log.getByText(d.agent.logTitleDry)).toBeInTheDocument();
    const first = log.getByTestId("hub-agent-row-1");
    expect(first).toHaveTextContent("To: Hana");
    expect(first).toHaveTextContent("About: Omar's father's message، Ms Noor's lessons");
    expect(first).toHaveTextContent("line 1");
    expect(first).toHaveTextContent("Waiting for 40 minutes.");
    expect(first).toHaveTextContent(d.agent.status.DRY);
    const second = log.getByTestId("hub-agent-row-2");
    expect(second).toHaveTextContent(d.agent.toGroup);
    expect(second).toHaveTextContent('Answering: "who is left?"');
    expect(second).toHaveTextContent(`the group ${d.agent.about.noName}`);

    expect(log.queryByTestId("hub-agent-row-7")).not.toBeInTheDocument();
    await userEvent.click(log.getByTestId("hub-agent-log-all"));
    expect(log.getByTestId("hub-agent-row-7")).toBeInTheDocument();
  });

  it("says who hears of something urgent nobody acted on, and marks it in the log", async () => {
    const said = (id: string, over: Partial<api.AgentAction>): api.AgentAction => ({
      id, kind: "SAY", status: "DONE", text: `line ${id}`, reason: null, at: minutesAgo(5), proposal: null, result: null, due: null, leads: [], people: [], ...over,
    });
    const agent = { ...desk("SALES").agent!, enabled: true, mode: "LIVE" as const, log: [said("1", { urgent: "REMINDER" }), said("2", { urgent: "FIRST" }), said("3", {})] };
    // A group that ticks it is not somebody to be told in private, and the review's notes are another thing.
    const team = { ...desk("SALES").targets[0]!, notices: ["URGENT" as const] };
    const show = (targets: api.DeskTarget[]) =>
      vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES", { agent, targets }), desk("SUPERVISION"), desk("PAYMENTS")] }));
    show([team, { ...team, id: "p-off", type: "person", label: "Omar", is_active: false }, { ...team, id: "p-notes", type: "person", label: "Nada", notices: ["WATCH"] }]);
    const page = await open("SALES");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.getByTestId("hub-agent-urgent")).toHaveTextContent(d.agent.urgentNobody);
    expect(screen.getByTestId("hub-agent-row-1")).toHaveTextContent(d.agent.urgent.REMINDER);
    expect(screen.getByTestId("hub-agent-row-2")).toHaveTextContent(d.agent.urgent.FIRST);
    expect(screen.getByTestId("hub-agent-row-3")).not.toHaveTextContent(d.agent.urgent.FIRST);

    page.unmount();
    show([team, { ...team, id: "p-1", type: "person", label: "Ahmed" }]);
    await open("SALES");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.getByTestId("hub-agent-urgent")).toHaveTextContent("Ahmed gets a private message");
    expect(screen.getByTestId("hub-agent-urgent")).toHaveTextContent("something we promised and did not do");
    expect(screen.getByTestId("hub-agent-urgent")).toHaveTextContent("Only an answer in the customer's own chat stops it");

    // The other two desks follow nothing of the kind.
    await userEvent.click(screen.getByTestId("hub-tab-SUPERVISION"));
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.queryByTestId("hub-agent-urgent")).not.toBeInTheDocument();
  });

  it("shows what the assistant changed on a lead, on what words, and takes it back", async () => {
    vi.mocked(api.undoAgentAction).mockResolvedValueOnce(ok).mockRejectedValueOnce(new ApiError(409, "AGENT_UNDO_CHANGED", { message: "AGENT_UNDO_CHANGED" }));
    const did = (id: string, over: Partial<api.AgentAction>): api.AgentAction => ({
      id, kind: "DETAILS", status: "DONE", text: `line ${id}`, reason: null, at: minutesAgo(5), proposal: null, result: null, due: null, leads: [{ id: "l1", name: "Amal" }], people: [], undoable: true, ...over,
    });
    const log = [
      did("1", { reason: "She said so.", evidence: { who: "CUSTOMER", by: null, text: "my son Youssef is 8" } }),
      did("2", { kind: "PROPOSE", proposal: "TRIAL", status: "APPROVED", approved_by: "Mai", evidence: { who: "TEAM", by: "Mai", text: "yes, book it" } }),
      did("3", { kind: "CLOSE", status: "UNDONE", undoable: false, undone_by: "Ahmed" }),
      did("4", { kind: "SAY", undoable: false }),
    ];
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES", { agent: { ...desk("SALES").agent!, enabled: true, mode: "LIVE", log } }), desk("SUPERVISION"), desk("PAYMENTS")] }));
    await open("SALES");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    expect(screen.getByText(d.agent.actsHint)).toBeInTheDocument();
    const row = (id: string) => screen.getByTestId(`hub-agent-row-${id}`);
    expect(row("1")).toHaveTextContent(d.agent.kind.DETAILS);
    expect(row("1")).toHaveTextContent('From the customer: "my son Youssef is 8"');
    expect(row("2")).toHaveTextContent('From Mai on the group: "yes, book it"');
    expect(row("2")).toHaveTextContent("Approved by Mai");
    expect(row("3")).toHaveTextContent("Undone by Ahmed");
    expect(screen.queryByTestId("hub-agent-undo-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-agent-undo-4")).not.toBeInTheDocument();

    const before = vi.mocked(api.getDesks).mock.calls.length;
    await userEvent.click(screen.getByTestId("hub-agent-undo-1"));
    expect(api.undoAgentAction).toHaveBeenCalledWith("1");
    await waitFor(() => expect(screen.getByTestId("hub-toast")).toHaveTextContent(d.agent.undone));
    await waitFor(() => expect(vi.mocked(api.getDesks).mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByTestId("hub-agent-undo-2")).toBeEnabled());
    await userEvent.click(screen.getByTestId("hub-agent-undo-2"));
    await waitFor(() => expect(screen.getByTestId("hub-toast")).toHaveTextContent(d.errors.AGENT_UNDO_CHANGED));
  });

  it("gives a sales section a group of its own, and sends only what was changed", async () => {
    vi.mocked(api.updateDesk).mockResolvedValue(ok);
    const sections = [
      { code: "en", name: "English", group_id: null, group_name: null },
      { code: "fr", name: "French", group_id: null, group_name: "Chosen elsewhere" },
    ];
    const targets = [target({ id: "t-SALES", name: "Sales team" }), target({ id: "t-fr", jid: "210-2@g.us", name: "Sales FR" })];
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES", { targets, agent: { ...desk("SALES").agent!, sections } }), desk("SUPERVISION"), desk("PAYMENTS")] }));
    await open("SALES");
    // The switch says nothing of the sections.
    await userEvent.click(screen.getByTestId("hub-switch-agent"));
    expect(vi.mocked(api.updateDesk).mock.lastCall?.[1].agent).not.toHaveProperty("sections");

    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    const english = screen.getByLabelText("Group of English");
    const french = screen.getByLabelText("Group of French");
    expect(english).toHaveValue("");
    // The team's own group is not offered beside "the same group"; one chosen on the sales page is shown by its name.
    expect(within(english).getAllByRole("option").map((o) => o.textContent)).toEqual([d.agent.sameGroup, "Sales FR"]);
    expect(within(french).getByRole("option", { name: "Chosen elsewhere", selected: true })).toBeInTheDocument();
    await userEvent.selectOptions(french, "t-fr");
    await userEvent.click(screen.getByTestId("hub-form-agent-save"));
    expect(api.updateDesk).toHaveBeenLastCalledWith("SALES", {
      send_line_id: null,
      agent: {
        enabled: true, mode: "DRY", acts: true, every_minutes: 60, group_id: "t-SALES", per_day: 25, per_person_daily: 6,
        sections: [{ code: "fr", group_id: "t-fr" }],
      },
    });
  });

  it("says what was passed to another desk, whether it was read there, and which group a line was for", async () => {
    const line = (id: string, over: Partial<api.AgentAction>): api.AgentAction => ({
      id, kind: "HANDOVER", status: "PENDING", text: `line ${id}`, reason: null, at: minutesAgo(5), proposal: null, result: null, due: null, leads: [], people: [],
      about: [{ kind: null, name: "Omar's mother" }], handed_to: { desk: "SUPERVISION", section: null }, ...over,
    });
    const log = [
      line("1", {}),
      line("2", { status: "EXPIRED", handed_to: { desk: "SALES", section: "French" } }),
      line("3", { status: "DONE" }),
      line("4", { kind: "SAY", status: "DONE", handed_to: null, about: [], group: "French" }),
    ];
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES", { agent: { ...desk("SALES").agent!, enabled: true, mode: "LIVE", log } }), desk("SUPERVISION"), desk("PAYMENTS")] }));
    await open("SALES");
    await userEvent.click(screen.getByTestId("hub-edit-agent"));
    const row = (id: string) => screen.getByTestId(`hub-agent-row-${id}`);
    expect(row("1")).toHaveTextContent(`Passed to: ${d.desk.SUPERVISION.title}`);
    expect(row("1")).toHaveTextContent("About: Omar's mother");
    expect(row("1")).toHaveTextContent(d.agent.handover.PENDING);
    expect(row("1")).not.toHaveTextContent(d.agent.status.PENDING);
    expect(row("2")).toHaveTextContent(`Passed to: ${d.desk.SALES.title} · French`);
    expect(row("2")).toHaveTextContent(d.agent.handover.EXPIRED);
    expect(row("3")).not.toHaveTextContent(d.agent.handover.PENDING);
    expect(row("4")).toHaveTextContent("On the group of: French");
  });

  it("keeps Claude's jobs shut while there is no key, and off can still be switched off", async () => {
    vi.mocked(api.getHub).mockResolvedValue(hub({ claude: { ready: false, state: "ok", spent_cents: 0, cap_cents: 2000 } }));
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION", { watch: { ...desk("SUPERVISION").watch, enabled: false } }), desk("PAYMENTS")] }));
    await open("SUPERVISION");
    expect(screen.getByTestId("hub-switch-watch")).toBeDisabled();
    expect(screen.getByTestId("hub-summary-watch")).toHaveTextContent(h.job.noClaude);
    await userEvent.click(screen.getByTestId("hub-tab-SALES"));
    expect(screen.getByTestId("hub-switch-watch")).toBeEnabled();
  });

  it("launches the lesson reminders, and explains why it cannot", async () => {
    vi.mocked(reminderApi.launchLessonReminders).mockRejectedValue(new ApiError(409, "x", { error: "not_connected" }));
    await open("SUPERVISION");
    await userEvent.click(screen.getByTestId("hub-switch-lessons"));
    expect(await screen.findByTestId("hub-toast")).toHaveTextContent(enMessages.settings.lessonReminders.errors.not_connected);
  });

  it("changes the number the desk sends from", async () => {
    vi.mocked(api.updateDesk).mockResolvedValue(ok);
    await open("PAYMENTS");
    await userEvent.selectOptions(screen.getByTestId("hub-sender"), "s1");
    expect(api.updateDesk).toHaveBeenCalledWith("PAYMENTS", { send_line_id: "s1" });
  });

  it("lists the destinations without the old day's report, and sends a test", async () => {
    vi.mocked(api.testDeskTarget).mockResolvedValue(ok);
    await open("SUPERVISION");
    await userEvent.click(screen.getByTestId("hub-edit-destinations"));
    const dialog = within(screen.getByTestId("hub-dest-dialog"));
    expect(dialog.getByText(`${d.events.SESSION_NOT_MARKED.label}، ${d.notices.WAITING.label}`)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: d.targets.test }));
    expect(api.testDeskTarget).toHaveBeenCalledWith("t-SUPERVISION");

    await userEvent.click(dialog.getByRole("button", { name: d.edit }));
    expect(screen.getByTestId("desk-target-notice-WAITING")).toBeChecked();
    expect(screen.queryByTestId("desk-target-notice-DAILY_REPORT")).not.toBeInTheDocument();
  });

  it("has no lesson reminders to show where the academy does not have them", async () => {
    auth.capabilities = ["whatsapp.automation", "whatsapp.desks"];
    await open("SUPERVISION");
    expect(reminderApi.getLessonReminders).not.toHaveBeenCalled();
    expect(screen.queryByTestId("hub-job-lessons")).not.toBeInTheDocument();
  });
});

describe("Numbers and settings", () => {
  it("adds a read-only number and goes straight to its code", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    try {
      vi.mocked(api.createDeskNumber).mockResolvedValue({ id: "r2", kind: "READ" });
      vi.mocked(api.connectDeskNumber).mockResolvedValue({ state: "qr", qr: "data:image/png;base64,QR", phone: null, load: null });
      vi.mocked(api.getDeskNumberStatus).mockResolvedValue({ state: "connected", qr: null, phone: "+201", load: null });
      await open("SALES");
      await user.click(screen.getByTestId("hub-add-reader"));
      expect(screen.getByTestId("hub-number-desk")).toHaveValue("SALES");
      await user.type(screen.getByTestId("hub-number-name"), "Hoda's phone");
      await user.click(screen.getByTestId("hub-number-save"));

      expect(api.createDeskNumber).toHaveBeenCalledWith("READ", { name: "Hoda's phone", desk: "SALES", user_id: null });
      expect(await screen.findByAltText(d.numbers.qrAlt)).toHaveAttribute("src", "data:image/png;base64,QR");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3100);
      });
      await waitFor(() => expect(screen.queryByTestId("hub-link-dialog")).not.toBeInTheDocument());
      expect(screen.getByTestId("hub-toast")).toHaveTextContent(d.numbers.paired);
    } finally {
      vi.useRealTimers();
    }
  });

  it("files a read-only sales number under its section, and asks no section of the other desks", async () => {
    vi.mocked(api.updateDeskNumber).mockResolvedValue(ok);
    const sections = [
      { code: "en", name: "English", group_id: null, group_name: null },
      { code: "fr", name: "French", group_id: null, group_name: null },
    ];
    vi.mocked(api.getDesks).mockResolvedValue(
      home({ numbers: [readNumber({ desk: "SALES", department: "fr" })], desks: [desk("SALES", { agent: { ...desk("SALES").agent!, sections } }), desk("SUPERVISION"), desk("PAYMENTS")] }),
    );
    await open("settings");
    expect(screen.getByTestId("hub-number-r1")).toHaveTextContent(`${d.desk.SALES.title} · French`);
    await userEvent.click(screen.getByTestId("hub-edit-number-r1"));
    expect(screen.getByTestId("hub-number-section")).toHaveValue("fr");
    await userEvent.selectOptions(screen.getByTestId("hub-number-section"), "en");
    await userEvent.click(screen.getByTestId("hub-number-save"));
    expect(api.updateDeskNumber).toHaveBeenLastCalledWith("READ", "r1", { name: "Noor's phone", desk: "SALES", user_id: null, department: "en" });

    await waitFor(() => expect(screen.queryByTestId("hub-number-dialog")).not.toBeInTheDocument());
    await userEvent.click(screen.getByTestId("hub-edit-number-r1"));
    await userEvent.selectOptions(screen.getByTestId("hub-number-desk"), "SUPERVISION");
    expect(screen.queryByTestId("hub-number-section")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("hub-number-save"));
    expect(api.updateDeskNumber).toHaveBeenLastCalledWith("READ", "r1", { name: "Noor's phone", desk: "SUPERVISION", user_id: null });
  });

  it("removes a number only after a second press", async () => {
    vi.mocked(api.deleteDeskNumber).mockResolvedValue(ok);
    await open("settings");
    await userEvent.click(screen.getByTestId("hub-edit-number-r1"));
    await userEvent.click(screen.getByTestId("hub-number-remove"));
    expect(api.deleteDeskNumber).not.toHaveBeenCalled();
    expect(screen.getByText(d.numbers.removeHint.READ)).toBeInTheDocument();
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [sendNumber()] }));
    await userEvent.click(screen.getByTestId("hub-number-remove-confirm"));
    await waitFor(() => expect(api.deleteDeskNumber).toHaveBeenCalledWith("READ", "r1"));
    expect(await screen.findByTestId("hub-toast")).toHaveTextContent(d.numbers.removed);
    expect(screen.queryByTestId("hub-number-r1")).not.toBeInTheDocument();
  });

  it("switches the one daily report on for a destination, and for a number typed by hand", async () => {
    vi.mocked(api.saveDailyReport).mockImplementation(async (daily) => ({ daily }));
    await open("settings");
    expect(screen.getByTestId("hub-daily-switch")).toBeDisabled();
    await userEvent.selectOptions(screen.getByTestId("hub-daily-to"), "t-SUPERVISION");
    await userEvent.click(screen.getByTestId("hub-daily-switch"));
    expect(api.saveDailyReport).toHaveBeenLastCalledWith({ enabled: true, time: "21:00", target_id: "t-SUPERVISION", phone: null, parts: ["lessons", "money", "replies", "notes"] });

    await waitFor(() => expect(screen.getByTestId("hub-daily-to")).toBeEnabled());
    await userEvent.selectOptions(screen.getByTestId("hub-daily-to"), "other");
    await userEvent.type(screen.getByTestId("hub-daily-phone"), "0020 100 123 4567");
    await userEvent.click(screen.getByTestId("hub-daily-save"));
    await waitFor(() => expect(api.saveDailyReport).toHaveBeenLastCalledWith(expect.objectContaining({ target_id: null, phone: "+201001234567" })));
  });

  it("saves the working hours with the rest of the reading settings as they were", async () => {
    vi.mocked(api.saveReadingSettings).mockImplementation(async (reading) => ({ reading }));
    await open("settings");
    const from = screen.getByTestId("hub-hours-from");
    await userEvent.clear(from);
    await userEvent.type(from, "09:00");
    await userEvent.click(screen.getByTestId("hub-hours-save"));
    await waitFor(() => expect(api.saveReadingSettings).toHaveBeenCalledWith({ ...home().reading, from: "09:00" }));
  });

  it("keeps the desks working all day, with the two times as the daytime of routine reminders", async () => {
    vi.mocked(api.saveReadingSettings).mockImplementation(async (reading) => ({ reading }));
    await open("settings");
    const card = screen.getByTestId("hub-hours");
    expect(within(card).getByLabelText("From")).toHaveValue("10:00");
    expect(screen.getByTestId("hub-hours-save")).toBeDisabled();
    await userEvent.click(within(card).getByRole("checkbox", { name: "All day, 24 hours" }));
    expect(within(card).getByLabelText("Routine reminders from")).toHaveValue("10:00");
    expect(card).toHaveTextContent("work at any hour");
    await userEvent.click(screen.getByTestId("hub-hours-save"));
    await waitFor(() => expect(api.saveReadingSettings).toHaveBeenCalledWith({ ...home().reading, all_day: true }));
  });

  it("says what Claude has used of the month", async () => {
    await open("settings");
    expect(screen.getByTestId("hub-claude-spent")).toHaveTextContent("$18 of $50");
  });
});

describe("The page itself", () => {
  it("moves between tabs with the arrows", async () => {
    await open();
    screen.getByTestId("hub-tab-today").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByTestId("hub-tab-SALES")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("hub-tab-SALES")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByTestId("hub-tab-settings")).toHaveFocus();
  });

  it("stands without the review, the reminders and the gateway, but not without its desks", async () => {
    vi.mocked(api.getWatch).mockRejectedValue(new Error("down"));
    vi.mocked(reminderApi.getLessonReminders).mockRejectedValue(new Error("down"));
    vi.mocked(api.getHubLoad).mockRejectedValue(new Error("down"));
    await open();
    expect(screen.getByTestId("hub-count")).toHaveTextContent("3");
  });

  it("offers to try again when it cannot load", async () => {
    vi.mocked(api.getDesks).mockRejectedValueOnce(new ApiError(500, "boom", {}));
    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <WhatsAppHub />
      </NextIntlClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: h.retry }));
    expect(await screen.findByTestId("hub-tab-today")).toBeInTheDocument();
  });

  it("shows what a claim with no bill can still do", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ claims: [claim({ bills: [], reason: "NO_BILL" })] }));
    vi.mocked(api.dismissClaim).mockResolvedValue(ok);
    await open();
    await userEvent.click(screen.getByTestId("hub-open-pay-c1"));
    await userEvent.click(screen.getByRole("button", { name: d.payments.done }));
    await waitFor(() => expect(api.dismissClaim).toHaveBeenCalledWith("c1", true));
  });
});
