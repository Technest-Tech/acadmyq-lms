import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../../messages/en.json";
import { ToastProvider } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { WhatsAppDesksManager } from "./desks-manager";
import { internationalPhone } from "./target-dialog";

// WhatsApp page → the desks: the numbers that send and the ones that are only read, each desk's
// sending number and destinations, and the sales desk's trial-lesson reminders.

vi.mock("@/lib/whatsapp-desks-api", async (original) => ({
  ...(await original<typeof import("@/lib/whatsapp-desks-api")>()),
  getDesks: vi.fn(),
  createDeskNumber: vi.fn(),
  updateDeskNumber: vi.fn(),
  deleteDeskNumber: vi.fn(),
  connectDeskNumber: vi.fn(),
  getDeskNumberStatus: vi.fn(),
  getSenderGroups: vi.fn(),
  updateDesk: vi.fn(),
  createDeskTarget: vi.fn(),
  updateDeskTarget: vi.fn(),
  deleteDeskTarget: vi.fn(),
  testDeskTarget: vi.fn(),
  saveReadingSettings: vi.fn(),
  getComingTrials: vi.fn(),
  setTrialGroup: vi.fn(),
  fetchClaimProofUrl: vi.fn(),
  recordClaim: vi.fn(),
  dismissClaim: vi.fn(),
  runAgentNow: vi.fn(),
  decideAgentProposal: vi.fn(),
  getWatch: vi.fn(),
  decideFinding: vi.fn(),
  runWatchNow: vi.fn(),
}));

import * as api from "@/lib/whatsapp-desks-api";

const m = enMessages.whatsappDesks;

const target = (over: Partial<api.DeskTarget> = {}): api.DeskTarget => ({
  id: "t1",
  type: "group",
  jid: "200-2@g.us",
  name: "Sales team",
  label: null,
  phone: null,
  user_id: null,
  events: ["TRIAL_STARTED"],
  notices: ["WAITING"],
  settings: { not_marked_after_minutes: 15, report_overdue_hours: 2, payment_reminder_days: 2 },
  is_active: true,
  ...over,
});

const DEFAULT_RULES = "- A lead nobody answered in 15 minutes: nudge its owner.";

const agent = (over: Partial<api.DeskAgentState> = {}): api.DeskAgentState => ({
  enabled: false,
  mode: "DRY",
  acts: true,
  every_minutes: 30,
  group_id: null,
  per_day: 25,
  per_person_daily: 6,
  instructions: DEFAULT_RULES,
  default_instructions: DEFAULT_RULES,
  every_choices: [15, 30, 60, 120],
  blocked: null,
  run_requested: false,
  last_run: null,
  proposals: [],
  log: [],
  ...over,
});

const action = (over: Partial<api.AgentAction> = {}): api.AgentAction => ({
  id: "a1",
  kind: "SAY",
  status: "DONE",
  text: "Mai, Amal has been waiting since the morning.",
  reason: "No answer for 40 minutes",
  at: "2026-12-26T09:00:00Z",
  proposal: null,
  result: null,
  due: null,
  leads: [{ id: "l1", name: "Amal" }],
  people: ["Mai"],
  ...over,
});

const DEFAULT_NOTES = "- A customer nobody answered within the limit.";

const watch = (over: Partial<api.DeskWatchState> = {}): api.DeskWatchState => ({
  enabled: false,
  every_minutes: 120,
  instructions: DEFAULT_NOTES,
  default_instructions: DEFAULT_NOTES,
  every_choices: [60, 120, 240],
  run_requested: false,
  last_run: null,
  ...over,
});

const finding = (over: Partial<api.WatchFinding> = {}): api.WatchFinding => ({
  id: "f1",
  desk: "SUPERVISION",
  source: "CHAT",
  kind: "MISMATCH",
  severity: "HIGH",
  status: "OPEN",
  title: "Yusuf's lesson was cancelled on WhatsApp but not in the system",
  detail: "The parent said the lesson was cancelled; the system still shows it as scheduled.",
  evidence: "12-26 14:30 PARENT: today's lesson is cancelled",
  advice: "Mark the lesson cancelled",
  contact: "Um Yusuf",
  user_name: "Hana",
  line_name: "Supervision phone",
  day: "2026-12-26",
  at: "2026-12-26T09:00:00Z",
  decided_at: null,
  ...over,
});

const watchPage = (over: Partial<api.WatchPage> = {}): api.WatchPage => ({
  closure: null,
  day: "2026-12-26",
  today: "2026-12-26",
  on: [],
  numbers: [],
  open: [],
  open_total: 0,
  closed: [],
  ...over,
});

const desk = (name: api.Desk, over: Partial<api.DeskState> = {}): api.DeskState => ({
  desk: name,
  send_line_id: null,
  alerts: name === "SALES" ? ["TRIAL_STARTED", "TRIAL_NOT_MARKED"] : name === "SUPERVISION" ? ["SESSION_NOT_MARKED", "REPORT_OVERDUE"] : ["PAYMENT_RECEIVED", "PAYMENT_OVERDUE"],
  notices:
    name === "SALES"
      ? ["FOLLOWUPS", "WAITING", "DAILY_REPORT", "LINE_DOWN"]
      : name === "PAYMENTS"
        ? ["WA_PAYMENTS", "WAITING", "DAILY_REPORT", "LINE_DOWN"]
        : ["WAITING", "DAILY_REPORT", "LINE_DOWN"],
  targets: [],
  trial: name === "SALES" ? { enabled: false, lead_minutes: 30, at_start: true, parent: true, teacher: true } : null,
  payments: name === "PAYMENTS" ? { enabled: false, mode: "AUTO" } : null,
  agent: name === "SALES" ? agent() : null,
  watch: watch(),
  followups: name === "SALES" ? { enabled: true, times: ["10:00", "16:00"] } : null,
  waiting: [],
  ...over,
});

const sendNumber: api.SendNumber = { id: "s1", kind: "SEND", name: "Reminders", phone: "+201000000001", status: "CONNECTED", connected_at: "2026-12-26T08:00:00Z", desks: [] };
const readNumber: api.ReadNumber = {
  id: "r1",
  kind: "READ",
  name: "Supervision phone",
  phone: "+201000000002",
  status: "CONNECTED",
  connected_at: "2026-12-26T08:00:00Z",
  desk: "SUPERVISION",
  user_id: null,
  user_name: null,
  department: null,
  last_message_at: null,
  waiting: 2,
};

const home = (over: Partial<api.DesksHome> = {}): api.DesksHome => ({
  own: { linked: true, state: "CONNECTED" },
  numbers: [],
  desks: [desk("SALES"), desk("SUPERVISION"), desk("PAYMENTS")],
  claims: [],
  staff: [{ id: "u1", name: "Asmaa", phone: "+201000000009" }],
  reading: { reply_minutes: 15, escalate_minutes: 60, from: "10:00", to: "22:00", alerts: true, report: true, report_time: "22:00" },
  lead_choices: [0, 10, 15, 30, 45, 60, 90, 120],
  limits: { send: 4, read: 9 },
  timings: { not_marked_after_minutes: [1, 240], report_overdue_hours: [1, 72], payment_reminder_days: [1, 30] },
  ...over,
});

const claim = (over: Partial<api.PaymentClaim> = {}): api.PaymentClaim => ({
  id: "c1",
  status: "REVIEW",
  reason: "AMOUNT_MISMATCH",
  desk: "SUPERVISION",
  line_name: "Supervision phone",
  name: "Um Yusuf",
  phone: "+201001112223",
  payer_name: "Um Yusuf",
  payer: "GUARDIAN",
  amount_minor: 40000,
  currency: "EGP",
  method: "INSTAPAY",
  reference: "IP-778812",
  paid_on: "2026-12-26",
  note: null,
  has_proof: true,
  at: "2026-12-26T09:00:00Z",
  resolved_at: null,
  bills: [
    { id: "b1", payer_name: "Um Yusuf", period: "2026-11", remaining_minor: 45000, currency: "EGP" },
    { id: "b2", payer_name: "Um Yusuf", period: "2026-12", remaining_minor: 30000, currency: "EGP" },
  ],
  recorded_on: [],
  ...over,
});

const paymentsOn = (over: Partial<api.DeskState> = {}) => desk("PAYMENTS", { payments: { enabled: true, mode: "AUTO" }, ...over });

function renderManager() {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ToastProvider>
        <WhatsAppDesksManager />
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

describe("WhatsAppDesksManager", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.getDeskNumberStatus).mockResolvedValue({ state: "connected", qr: null, phone: null, load: { queue: 1, sent_today: 12, daily_cap: 500 } });
    vi.mocked(api.getComingTrials).mockResolvedValue({ trials: [] });
    vi.mocked(api.getWatch).mockResolvedValue(watchPage());
  });

  it("shows the academy's own number and a card for each of the three desks", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home());
    renderManager();

    expect(await screen.findByTestId("desk-numbers")).toHaveTextContent(m.numbers.own);
    for (const name of api.DESKS) {
      expect(screen.getByTestId(`desk-${name}`)).toHaveTextContent(m.desk[name].title);
      // With no number of its own a desk sends from the academy's.
      expect(screen.getByTestId(`desk-sender-${name}`)).toHaveValue("");
    }
    expect(screen.getByTestId("desk-followups")).toHaveTextContent("10:00");
    // The late-answer settings mean nothing until a number is read.
    expect(screen.queryByTestId("desk-reading")).not.toBeInTheDocument();
  });

  it("adds a sending number and goes straight to its QR", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home());
    vi.mocked(api.createDeskNumber).mockResolvedValue({ id: "s1", kind: "SEND" });
    vi.mocked(api.connectDeskNumber).mockResolvedValue({ state: "qr", qr: "data:image/png;base64,QR", phone: null, load: null });
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-number-add"));
    expect(screen.getByTestId("desk-number-save")).toBeDisabled();
    await userEvent.type(screen.getByTestId("desk-number-name"), "Reminders");
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [{ ...sendNumber, status: "QR", phone: null }] }));
    await userEvent.click(screen.getByTestId("desk-number-save"));

    expect(api.createDeskNumber).toHaveBeenCalledWith("SEND", { name: "Reminders" });
    await waitFor(() => expect(api.connectDeskNumber).toHaveBeenCalledWith("SEND", "s1"));
    expect(await screen.findByAltText(m.numbers.qrAlt)).toHaveAttribute("src", "data:image/png;base64,QR");
  });

  it("adds a read-only number for a desk, with whose phone it is", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home());
    vi.mocked(api.createDeskNumber).mockResolvedValue({ id: "r1", kind: "READ" });
    vi.mocked(api.connectDeskNumber).mockResolvedValue({ state: "connected", qr: null, phone: "+201000000002", load: null });
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-number-add"));
    await userEvent.click(screen.getByTestId("desk-number-kind-READ"));
    await userEvent.type(screen.getByTestId("desk-number-name"), "Asmaa's phone");
    await userEvent.selectOptions(screen.getByTestId("desk-number-desk"), "PAYMENTS");
    await userEvent.selectOptions(screen.getByTestId("desk-number-person"), "u1");
    await userEvent.click(screen.getByTestId("desk-number-save"));

    expect(api.createDeskNumber).toHaveBeenCalledWith("READ", { name: "Asmaa's phone", desk: "PAYMENTS", user_id: "u1" });
  });

  it("lists the numbers payments reads its transfers off: it has none of its own", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [readNumber] }));
    renderManager();

    const card = await screen.findByTestId("desk-PAYMENTS");
    expect(within(card).getByText("Supervision phone")).toBeInTheDocument();
    expect(within(card).getByTestId("desk-readers-shared")).toHaveTextContent(m.readers.shared);
    expect(within(card).queryByText(m.readers.none)).not.toBeInTheDocument();
    // Sales has no number of its own here, and is still told so.
    expect(within(screen.getByTestId("desk-SALES")).getByText(m.readers.none)).toBeInTheDocument();
  });

  it("lists a read number under its desk with who is waiting, and saves the late-answer wait", async () => {
    const waiting = [{ id: "c1", name: "Omar's mother", phone: "+201999999999", known_as: "GUARDIAN" as const, line_name: "Supervision phone", waiting_since: new Date(Date.now() - 25 * 60000).toISOString() }];
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [readNumber], desks: [desk("SALES"), desk("SUPERVISION", { waiting }), desk("PAYMENTS")] }));
    vi.mocked(api.saveReadingSettings).mockResolvedValue({ reading: home().reading });
    renderManager();

    const card = await screen.findByTestId("desk-SUPERVISION");
    expect(within(card).getByText("Supervision phone")).toBeInTheDocument();
    expect(within(screen.getByTestId("desk-waiting-SUPERVISION")).getByText("Omar's mother")).toBeInTheDocument();
    expect(screen.getByTestId("desk-waiting-SUPERVISION")).toHaveTextContent("25 min");

    const reply = screen.getByTestId("desk-reading-reply");
    await userEvent.clear(reply);
    await userEvent.type(reply, "20");
    await userEvent.click(screen.getByTestId("desk-reading-save"));
    expect(api.saveReadingSettings).toHaveBeenCalledWith({ ...home().reading, reply_minutes: 20 });
  });

  it("gives a desk a sending number, and says so when that number is not linked", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [sendNumber] }));
    vi.mocked(api.updateDesk).mockResolvedValue({ ok: true });
    renderManager();

    // How much the number sent today comes from the gateway.
    expect(await screen.findByText(/Sent today 12 of 500/)).toBeInTheDocument();
    vi.mocked(api.getDesks).mockResolvedValue(
      home({ numbers: [{ ...sendNumber, status: "LOGGED_OUT", desks: ["PAYMENTS"] }], desks: [desk("SALES"), desk("SUPERVISION"), desk("PAYMENTS", { send_line_id: "s1" })] }),
    );
    await userEvent.selectOptions(screen.getByTestId("desk-sender-PAYMENTS"), "s1");

    expect(api.updateDesk).toHaveBeenCalledWith("PAYMENTS", { send_line_id: "s1" });
    expect(await within(screen.getByTestId("desk-PAYMENTS")).findByText(m.sender.fallback)).toBeInTheDocument();
  });

  it("adds a group of the desk's number as a destination, with what reaches it", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ numbers: [sendNumber], desks: [desk("SALES"), desk("SUPERVISION", { send_line_id: "s1" }), desk("PAYMENTS")] }));
    vi.mocked(api.getSenderGroups).mockResolvedValue({
      groups: [
        { id: "200-2@g.us", subject: "Supervision team", size: 4, announce: false, is_admin: true, can_send: true },
        { id: "300-3@g.us", subject: "Announcements", size: 9, announce: true, is_admin: false, can_send: false },
      ],
    });
    vi.mocked(api.createDeskTarget).mockResolvedValue({ target: target() });
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-add-group-SUPERVISION"));
    // The groups asked for are the ones the desk's own number is in.
    await waitFor(() => expect(api.getSenderGroups).toHaveBeenCalledWith("s1"));
    expect(screen.getByTestId("desk-target-save")).toBeDisabled();
    expect(await screen.findByRole("option", { name: /Announcements/ })).toBeDisabled();
    await userEvent.selectOptions(screen.getByTestId("desk-target-group"), "200-2@g.us");
    await userEvent.click(screen.getByTestId("desk-target-event-SESSION_NOT_MARKED"));
    const minutes = screen.getByTestId("desk-target-timing-not_marked_after_minutes");
    await userEvent.clear(minutes);
    await userEvent.type(minutes, "20");
    await userEvent.click(screen.getByTestId("desk-target-notice-WAITING"));
    await userEvent.click(screen.getByTestId("desk-target-save"));

    expect(api.createDeskTarget).toHaveBeenCalledWith("SUPERVISION", {
      type: "group",
      jid: "200-2@g.us",
      label: null,
      events: ["SESSION_NOT_MARKED"],
      notices: ["WAITING"],
      settings: { not_marked_after_minutes: 20, report_overdue_hours: 2, payment_reminder_days: 2 },
    });
    await waitFor(() => expect(screen.queryByTestId("desk-target-dialog")).not.toBeInTheDocument());
  });

  it("adds a team member as a private destination, and explains a refused group", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home());
    vi.mocked(api.createDeskTarget).mockResolvedValue({ target: target({ type: "person" }) });
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-add-person-SALES"));
    await userEvent.selectOptions(screen.getByTestId("desk-target-staff"), "u1");
    // Her number on file is offered; no name is asked for.
    expect(screen.getByTestId("desk-target-phone")).toHaveValue("+201000000009");
    expect(screen.queryByTestId("desk-target-name")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("desk-target-notice-FOLLOWUPS"));
    await userEvent.click(screen.getByTestId("desk-target-save"));
    expect(api.createDeskTarget).toHaveBeenCalledWith("SALES", expect.objectContaining({ type: "person", user_id: "u1", phone: "+201000000009", name: null, notices: ["FOLLOWUPS"] }));

    vi.mocked(api.getSenderGroups).mockRejectedValue(new ApiError(409, "Link this number first.", { code: "NOT_CONNECTED" }));
    await userEvent.click(screen.getByTestId("desk-add-group-PAYMENTS"));
    expect(await screen.findByText(m.errors.NOT_CONNECTED)).toBeInTheDocument();
  });

  it("switches a destination off, tests it and removes it", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES", { targets: [target()] }), desk("SUPERVISION"), desk("PAYMENTS")] }));
    vi.mocked(api.updateDeskTarget).mockResolvedValue({ target: target({ is_active: false }) });
    vi.mocked(api.testDeskTarget).mockResolvedValue({ ok: true });
    vi.mocked(api.deleteDeskTarget).mockResolvedValue({ ok: true });
    renderManager();

    const row = await screen.findByTestId("desk-target-t1");
    expect(row).toHaveTextContent(m.events.TRIAL_STARTED.label);
    expect(row).toHaveTextContent(m.notices.WAITING.label);

    await userEvent.click(screen.getByTestId("desk-target-active-t1"));
    expect(api.updateDeskTarget).toHaveBeenCalledWith("t1", { label: null, events: ["TRIAL_STARTED"], notices: ["WAITING"], is_active: false });

    await userEvent.click(screen.getByTestId("desk-target-test-t1"));
    await waitFor(() => expect(api.testDeskTarget).toHaveBeenCalledWith("t1"));

    // Removing asks twice.
    await userEvent.click(within(row).getByRole("button", { name: m.remove }));
    expect(api.deleteDeskTarget).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("desk-target-remove-t1"));
    expect(api.deleteDeskTarget).toHaveBeenCalledWith("t1");
  });

  it("switches the trial-lesson reminders on, and gives a coming trial its own group", async () => {
    const on = { enabled: true, lead_minutes: 60, at_start: true, parent: true, teacher: true };
    vi.mocked(api.getDesks).mockResolvedValue(home());
    vi.mocked(api.updateDesk).mockResolvedValue({ ok: true });
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-trial-enabled"));
    await userEvent.selectOptions(screen.getByTestId("desk-trial-lead"), "60");
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES", { trial: on }), desk("SUPERVISION"), desk("PAYMENTS")] }));
    vi.mocked(api.getComingTrials).mockResolvedValue({
      trials: [{ id: "tr1", student: "Sara", teacher: "Mona", starts_at: "2026-12-27T15:00:00Z", group_jid: null, group_name: null }],
    });
    await userEvent.click(screen.getByTestId("desk-trial-save"));
    expect(api.updateDesk).toHaveBeenCalledWith("SALES", { send_line_id: null, trial: on });

    vi.mocked(api.getSenderGroups).mockResolvedValue({ groups: [{ id: "400-4@g.us", subject: "Trial: Sara", size: 3, announce: false, is_admin: true, can_send: true }] });
    vi.mocked(api.setTrialGroup).mockResolvedValue({ ok: true });
    await userEvent.click(await screen.findByTestId("desk-trial-group-tr1"));
    await userEvent.selectOptions(await screen.findByTestId("desk-trial-group-select"), "400-4@g.us");
    await userEvent.click(screen.getByTestId("desk-trial-group-save"));
    expect(api.setTrialGroup).toHaveBeenCalledWith("tr1", "400-4@g.us");
  });

  it("says the service is down when the screen cannot load", async () => {
    vi.mocked(api.getDesks).mockRejectedValue(new ApiError(503, "down"));
    renderManager();

    expect(await screen.findByText(m.errors.GATEWAY_UNAVAILABLE)).toBeInTheDocument();
  });
});

describe("WhatsApp payments on the payments desk", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.getDeskNumberStatus).mockResolvedValue({ state: "connected", qr: null, phone: null, load: null });
    vi.mocked(api.getComingTrials).mockResolvedValue({ trials: [] });
    vi.mocked(api.getWatch).mockResolvedValue(watchPage());
    vi.mocked(api.updateDesk).mockResolvedValue({ ok: true });
  });

  it("is off until the desk switches it on, and only the payments desk has it", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home());
    renderManager();

    const block = await screen.findByTestId("desk-payments");
    expect(screen.getAllByTestId("desk-payments")).toHaveLength(1);
    expect(screen.getByTestId("desk-PAYMENTS")).toContainElement(block);
    expect(screen.queryByTestId("desk-payments-mode")).not.toBeInTheDocument();
    expect(block).not.toHaveTextContent("Transfers waiting");

    await userEvent.click(screen.getByTestId("desk-payments-enabled"));
    expect(api.updateDesk).toHaveBeenCalledWith("PAYMENTS", { send_line_id: null, payments: { enabled: true, mode: "AUTO" } });
  });

  it("says when nothing is read or nobody would be told, and saves the way it records", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION"), paymentsOn()] }));
    renderManager();

    const block = await screen.findByTestId("desk-payments");
    expect(block).toHaveTextContent(m.payments.noReader);
    expect(screen.getByTestId("desk-payments-nobody")).toHaveTextContent(m.payments.nobodyHears);
    expect(block).toHaveTextContent(m.payments.rule);
    expect(block).toHaveTextContent(m.payments.noneWaiting);

    await userEvent.selectOptions(screen.getByTestId("desk-payments-mode"), "ASK");
    expect(api.updateDesk).toHaveBeenCalledWith("PAYMENTS", { send_line_id: null, payments: { enabled: true, mode: "ASK" } });
  });

  it("is quiet about destinations once a group hears of WhatsApp payments", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      home({ numbers: [readNumber], desks: [desk("SALES"), desk("SUPERVISION"), paymentsOn({ targets: [target({ events: [], notices: ["WA_PAYMENTS"] })] })] }),
    );
    renderManager();

    const block = await screen.findByTestId("desk-payments");
    expect(block).not.toHaveTextContent(m.payments.noReader);
    expect(screen.queryByTestId("desk-payments-nobody")).not.toBeInTheDocument();
    expect(screen.getByTestId("desk-target-t1")).toHaveTextContent(m.notices.WA_PAYMENTS.label);
  });

  it("shows a waiting transfer with why it waits, and records it on the bill a person picks", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION"), paymentsOn()], claims: [claim()] }));
    vi.mocked(api.recordClaim).mockResolvedValue({ ok: true });
    renderManager();

    const row = await screen.findByTestId("desk-claim-c1");
    expect(row).toHaveTextContent("Um Yusuf");
    expect(row).toHaveTextContent(m.payments.payer.GUARDIAN);
    expect(row).toHaveTextContent("400");
    expect(row).toHaveTextContent(m.payments.method.INSTAPAY);
    expect(row).toHaveTextContent("IP-778812");
    expect(row).toHaveTextContent(m.payments.reason.AMOUNT_MISMATCH);
    expect(row).toHaveTextContent("Supervision phone");

    await userEvent.click(screen.getByTestId("desk-claim-record-c1"));
    // The receipt's amount, on the first bill; never more than a bill owes.
    expect(screen.getByTestId("desk-claim-bill")).toHaveValue("b1");
    expect(screen.getByTestId("desk-claim-amount")).toHaveValue("400");
    await userEvent.selectOptions(screen.getByTestId("desk-claim-bill"), "b2");
    expect(screen.getByTestId("desk-claim-amount")).toHaveValue("300");
    await userEvent.clear(screen.getByTestId("desk-claim-amount"));
    await userEvent.type(screen.getByTestId("desk-claim-amount"), "350");
    expect(screen.getByTestId("desk-claim-record-save")).toBeDisabled();
    await userEvent.clear(screen.getByTestId("desk-claim-amount"));
    await userEvent.type(screen.getByTestId("desk-claim-amount"), "250.5");
    await userEvent.click(screen.getByTestId("desk-claim-record-save"));

    expect(api.recordClaim).toHaveBeenCalledWith("c1", "b2", 25050);
    await waitFor(() => expect(screen.queryByTestId("desk-claim-record-save")).not.toBeInTheDocument());
    expect(api.getDesks).toHaveBeenCalledTimes(2);
  });

  it("offers the bill whose amount the receipt matches first", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      home({ desks: [desk("SALES"), desk("SUPERVISION"), paymentsOn()], claims: [claim({ amount_minor: 30000, reason: "ASK" })] }),
    );
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-claim-record-c1"));
    expect(screen.getByTestId("desk-claim-bill")).toHaveValue("b2");
    expect(screen.getByTestId("desk-claim-amount")).toHaveValue("300");
  });

  it("opens the receipt, and closes a transfer as done by hand or as not a payment", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      home({
        desks: [desk("SALES"), desk("SUPERVISION"), paymentsOn()],
        claims: [claim(), claim({ id: "c2", payer: "LEAD", payer_name: "New lead", reason: "NEW_CLIENT", bills: [], has_proof: false, amount_minor: null, method: null, reference: null })],
      }),
    );
    vi.mocked(api.fetchClaimProofUrl).mockResolvedValue("blob:receipt");
    vi.mocked(api.dismissClaim).mockResolvedValue({ ok: true });
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-claim-view-c1"));
    expect(api.fetchClaimProofUrl).toHaveBeenCalledWith("c1");
    expect(await screen.findByTestId("desk-claim-picture")).toHaveAttribute("src", "blob:receipt");

    // A new customer has no bill to put it on, and no picture was kept.
    const lead = screen.getByTestId("desk-claim-c2");
    expect(lead).toHaveTextContent(m.payments.payer.LEAD);
    expect(lead).toHaveTextContent(m.payments.amountUnread);
    expect(lead).toHaveTextContent(m.payments.noBills);
    expect(screen.queryByTestId("desk-claim-record-c2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("desk-claim-view-c2")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("desk-claim-done-c2"));
    expect(api.dismissClaim).toHaveBeenCalledWith("c2", true);
    await waitFor(() => expect(api.getDesks).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByTestId("desk-claim-not-c1"));
    expect(api.dismissClaim).toHaveBeenCalledWith("c1", false);
  });

  it("lists what recorded itself, with the bill it went on", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      home({
        desks: [desk("SALES"), desk("SUPERVISION"), paymentsOn()],
        claims: [claim({ id: "c9", status: "RECORDED", reason: null, amount_minor: 45000, bills: [], recorded_on: ["Um Yusuf 11/2026"], resolved_at: "2026-12-26T09:05:00Z" })],
      }),
    );
    renderManager();

    const list = await screen.findByTestId("desk-claims-recorded");
    expect(list).toHaveTextContent("Um Yusuf 11/2026");
    expect(list).toHaveTextContent("450");
    expect(within(list).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByTestId("desk-claim-c9")).not.toBeInTheDocument();
  });

  it("says in words why a bill could not take the payment", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home({ desks: [desk("SALES"), desk("SUPERVISION"), paymentsOn()], claims: [claim()] }));
    vi.mocked(api.recordClaim).mockRejectedValue(new ApiError(422, "BILL_NOT_OPEN"));
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-claim-record-c1"));
    await userEvent.click(screen.getByTestId("desk-claim-record-save"));
    expect(await screen.findByText(m.errors.BILL_NOT_OPEN)).toBeInTheDocument();
  });
});

describe("The sales assistant on the sales desk", () => {
  const salesWith = (over: Partial<api.DeskAgentState>, deskOver: Partial<api.DeskState> = {}) =>
    home({ desks: [desk("SALES", { agent: agent(over), ...deskOver }), desk("SUPERVISION"), desk("PAYMENTS")] });
  const on = { enabled: true, mode: "DRY", acts: true, every_minutes: 30, group_id: null, per_day: 25, per_person_daily: 6 };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.getDeskNumberStatus).mockResolvedValue({ state: "connected", qr: null, phone: null, load: null });
    vi.mocked(api.getComingTrials).mockResolvedValue({ trials: [] });
    vi.mocked(api.getWatch).mockResolvedValue(watchPage());
    vi.mocked(api.updateDesk).mockResolvedValue({ ok: true });
    vi.mocked(api.runAgentNow).mockResolvedValue({ ok: true });
    vi.mocked(api.decideAgentProposal).mockResolvedValue({ ok: true });
  });

  it("is off until switched on, on the sales desk only, and starts as a trial run", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home());
    renderManager();

    const block = await screen.findByTestId("desk-agent");
    expect(screen.getAllByTestId("desk-agent")).toHaveLength(1);
    expect(screen.getByTestId("desk-SALES")).toContainElement(block);
    expect(screen.queryByTestId("desk-agent-mode")).not.toBeInTheDocument();
    expect(screen.queryByTestId("desk-agent-log")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("desk-agent-enabled"));
    // The instructions were not touched: they do not travel.
    expect(api.updateDesk).toHaveBeenCalledWith("SALES", { send_line_id: null, agent: on });
  });

  it("saves its limits, the team's group and going live in one press, and only then offers a look", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(salesWith({ enabled: true }, { send_line_id: "s1", targets: [target({ id: "g1" }), target({ id: "p1", type: "person", name: "Asmaa" })] }));
    renderManager();

    const block = await screen.findByTestId("desk-agent");
    expect(block).toHaveTextContent(m.agent.mode.dryHint);
    expect(block).toHaveTextContent(m.agent.never);
    expect(block).toHaveTextContent(m.agent.neverRan);
    expect(screen.getByTestId("desk-agent-save")).toBeDisabled();
    // A person is not a group to talk on.
    expect(within(screen.getByTestId("desk-agent-group")).getAllByRole("option").map((o) => o.textContent)).toEqual([m.agent.noGroup, "Sales team"]);

    await userEvent.selectOptions(screen.getByTestId("desk-agent-mode"), "LIVE");
    expect(block).toHaveTextContent(m.agent.mode.liveHint);
    await userEvent.selectOptions(screen.getByTestId("desk-agent-group"), "g1");
    await userEvent.selectOptions(screen.getByTestId("desk-agent-every"), "60");
    await userEvent.clear(screen.getByTestId("desk-agent-per-day"));
    expect(screen.getByTestId("desk-agent-save")).toBeDisabled();
    await userEvent.type(screen.getByTestId("desk-agent-per-day"), "12");
    await userEvent.click(screen.getByTestId("desk-agent-acts"));
    expect(screen.getByTestId("desk-agent-run")).toBeDisabled(); // unsaved choices

    await userEvent.click(screen.getByTestId("desk-agent-save"));
    expect(api.updateDesk).toHaveBeenCalledWith("SALES", {
      send_line_id: "s1",
      agent: { enabled: true, mode: "LIVE", acts: false, every_minutes: 60, group_id: "g1", per_day: 12, per_person_daily: 6 },
    });
  });

  it("sends the instructions only when they were rewritten, and gives the default back", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(salesWith({ enabled: true, instructions: "Only nudge Mai." }));
    renderManager();

    const text = await screen.findByTestId("desk-agent-instructions");
    expect(text).toHaveValue("Only nudge Mai.");
    await userEvent.click(screen.getByTestId("desk-agent-default"));
    expect(text).toHaveValue(DEFAULT_RULES);
    expect(screen.queryByTestId("desk-agent-default")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("desk-agent-save"));
    expect(api.updateDesk).toHaveBeenCalledWith("SALES", { send_line_id: null, agent: { ...on, instructions: DEFAULT_RULES } });
  });

  it("says what stops it from going live", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(salesWith({ enabled: true, mode: "LIVE", blocked: "NO_NUMBER" }));
    renderManager();

    expect(await screen.findByTestId("desk-agent-blocked")).toHaveTextContent(m.agent.blocked.NO_NUMBER);
    expect(screen.getByTestId("desk-agent-run")).toBeDisabled();
  });

  it("asks for a look, and says so while the minute has not come", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      salesWith({ enabled: true, last_run: { at: new Date(Date.now() - 5 * 60000).toISOString(), status: "OK", mode: "DRY", summary: "Two leads waiting." } }),
    );
    renderManager();

    expect(await screen.findByTestId("desk-agent-last")).toHaveTextContent("Last look 5 min ago — Two leads waiting.");
    vi.mocked(api.getDesks).mockResolvedValue(salesWith({ enabled: true, run_requested: true }));
    await userEvent.click(screen.getByTestId("desk-agent-run"));
    expect(api.runAgentNow).toHaveBeenCalledTimes(1);
    expect(api.runAgentNow).toHaveBeenCalledWith("SALES");
    expect(await screen.findByText(m.agent.runWaiting)).toBeInTheDocument();
    expect(screen.getByTestId("desk-agent-run")).toBeDisabled();
  });

  it("lets the owner answer what it asked, except a trial, which needs a teacher and a time", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      salesWith({
        enabled: true,
        mode: "LIVE",
        proposals: [
          action({ id: "p1", kind: "PROPOSE", status: "PENDING", proposal: "LOST", text: "Close Amal?", reason: "Three tries" }),
          action({ id: "p2", kind: "PROPOSE", status: "PENDING", proposal: "TRIAL", text: "Book a trial for Dina?", leads: [{ id: "l2", name: "Dina" }] }),
        ],
      }),
    );
    renderManager();

    const lost = await screen.findByTestId("desk-agent-proposal-p1");
    expect(lost).toHaveTextContent(m.agent.proposal.LOST);
    expect(lost).toHaveTextContent("Amal");
    expect(lost).toHaveTextContent("Why: Three tries");
    const trial = screen.getByTestId("desk-agent-proposal-p2");
    expect(trial).toHaveTextContent(m.agent.trialFromPage);
    expect(screen.queryByTestId("desk-agent-approve-p2")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("desk-agent-approve-p1"));
    expect(api.decideAgentProposal).toHaveBeenCalledWith("p1", true);
    await userEvent.click(screen.getByTestId("desk-agent-decline-p2"));
    expect(api.decideAgentProposal).toHaveBeenCalledWith("p2", false);
  });

  it("shows everything it did with its reason, and marks what was only a trial run", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      salesWith({
        enabled: true,
        log: [
          action({ id: "a1", status: "DRY" }),
          action({ id: "a2", kind: "PLAN", text: null, due: "2026-12-28T17:00", reason: "She said Monday" }),
          action({ id: "a3", kind: "RESULT", text: null, result: "NO_REPLY", reason: null }),
        ],
      }),
    );
    renderManager();

    const log = await screen.findByTestId("desk-agent-log");
    const rows = within(log).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent(m.agent.status.DRY);
    expect(rows[0]).toHaveTextContent("Mai, Amal has been waiting since the morning.");
    expect(rows[0]).toHaveTextContent("Why: No answer for 40 minutes");
    expect(rows[1]).toHaveTextContent(m.agent.kind.PLAN);
    expect(rows[1]).toHaveTextContent("2026-12-28 17:00");
    expect(rows[1]).not.toHaveTextContent(m.agent.status.DRY);
    expect(rows[2]).toHaveTextContent(m.agent.result.NO_REPLY);
  });

  it("says in words why it could not be asked to look", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(salesWith({ enabled: true }));
    vi.mocked(api.runAgentNow).mockRejectedValue(new ApiError(422, "AGENT_NO_GROUP"));
    renderManager();

    await userEvent.click(await screen.findByTestId("desk-agent-run"));
    expect(await screen.findByText(m.errors.AGENT_NO_GROUP)).toBeInTheDocument();
  });
});

describe("The manager's eye", () => {
  const supervision = (over: Partial<api.DeskWatchState> = {}, more: Partial<api.DeskState> = {}) => desk("SUPERVISION", { watch: watch(over), ...more });
  const homeWith = (sup: api.DeskState, over: Partial<api.DesksHome> = {}) =>
    home({ numbers: [readNumber], desks: [desk("SALES"), sup, desk("PAYMENTS")], ...over });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.getDeskNumberStatus).mockResolvedValue({ state: "connected", qr: null, phone: null, load: null });
    vi.mocked(api.getComingTrials).mockResolvedValue({ trials: [] });
    vi.mocked(api.getWatch).mockResolvedValue(watchPage());
    vi.mocked(api.updateDesk).mockResolvedValue({ ok: true });
    vi.mocked(api.decideFinding).mockResolvedValue({ ok: true });
    vi.mocked(api.runWatchNow).mockResolvedValue({ ok: true });
  });

  it("gives every desk a review that is off until switched on, and switches it on without touching the list", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(homeWith(supervision()));
    renderManager();

    for (const name of api.DESKS) {
      expect(await screen.findByTestId(`desk-watch-enabled-${name}`)).not.toBeChecked();
    }
    expect(screen.queryByTestId("desk-watch-instructions-SUPERVISION")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("desk-watch-enabled-SUPERVISION"));
    await waitFor(() => expect(api.updateDesk).toHaveBeenCalledWith("SUPERVISION", { send_line_id: null, watch: { enabled: true, every_minutes: 120 } }));
    expect(await screen.findByText(m.watch.switchedOn)).toBeInTheDocument();
  });

  it("saves how often and a rewritten list, gives the default back, and only then offers a review", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(homeWith(supervision({ enabled: true, instructions: "Only complaints." })));
    renderManager();

    const list = await screen.findByTestId("desk-watch-instructions-SUPERVISION");
    expect(list).toHaveValue("Only complaints.");
    expect(screen.getByTestId("desk-watch-save-SUPERVISION")).toBeDisabled();
    expect(screen.getByTestId("desk-watch-run-SUPERVISION")).toBeEnabled();

    await userEvent.selectOptions(screen.getByTestId("desk-watch-every-SUPERVISION"), "240");
    expect(screen.getByTestId("desk-watch-run-SUPERVISION")).toBeDisabled(); // unsaved changes first
    await userEvent.click(screen.getByTestId("desk-watch-save-SUPERVISION"));
    await waitFor(() => expect(api.updateDesk).toHaveBeenCalledWith("SUPERVISION", { send_line_id: null, watch: { enabled: true, every_minutes: 240 } }));

    await userEvent.click(screen.getByTestId("desk-watch-default-SUPERVISION"));
    expect(list).toHaveValue(DEFAULT_NOTES);
    await userEvent.click(screen.getByTestId("desk-watch-save-SUPERVISION"));
    await waitFor(() =>
      expect(api.updateDesk).toHaveBeenLastCalledWith("SUPERVISION", { send_line_id: null, watch: { enabled: true, every_minutes: 240, instructions: DEFAULT_NOTES } }),
    );
  });

  it("asks for a review now, says how the last one went, and what is missing", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(
      homeWith(supervision({ enabled: true, last_run: { at: new Date(Date.now() - 5 * 60_000).toISOString(), status: "OK", chats: 7, findings: 2 } }), {
        desks: [desk("SALES"), supervision({ enabled: true, last_run: { at: new Date(Date.now() - 5 * 60_000).toISOString(), status: "OK", chats: 7, findings: 2 } }), desk("PAYMENTS", { watch: watch({ enabled: true }) })],
      }),
    );
    renderManager();

    expect(await screen.findByTestId("desk-watch-last-SUPERVISION")).toHaveTextContent("Last review 5 min ago: 7 conversations, 2 notes");
    expect(screen.getByTestId("desk-watch-last-PAYMENTS")).toHaveTextContent(m.watch.neverRan);
    // Payments has no read-only number: said in words. Supervision has one.
    expect(screen.getByTestId("desk-watch-no-readers-PAYMENTS")).toHaveTextContent(m.watch.noReaders);
    expect(screen.queryByTestId("desk-watch-no-readers-SUPERVISION")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("desk-watch-SUPERVISION")).getByText(m.watch.nobodyHears)).toBeInTheDocument();

    vi.mocked(api.getDesks).mockResolvedValue(homeWith(supervision({ enabled: true, run_requested: true })));
    await userEvent.click(screen.getByTestId("desk-watch-run-SUPERVISION"));
    await waitFor(() => expect(api.runWatchNow).toHaveBeenCalledWith("SUPERVISION"));
    expect(await within(screen.getByTestId("desk-watch-SUPERVISION")).findByText(m.watch.runWaiting)).toBeInTheDocument();
    expect(screen.getByTestId("desk-watch-run-SUPERVISION")).toBeDisabled();
  });

  it("does not tell of the missing destination once one hears the review, and says why a review could not be asked", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(homeWith(supervision({ enabled: true }, { targets: [target({ notices: ["WATCH"] })] })));
    vi.mocked(api.runWatchNow).mockRejectedValue(new ApiError(422, "WATCH_OFF"));
    renderManager();

    const block = await screen.findByTestId("desk-watch-SUPERVISION");
    expect(within(block).queryByText(m.watch.nobodyHears)).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("desk-watch-run-SUPERVISION"));
    expect(await screen.findByText(m.errors.WATCH_OFF)).toBeInTheDocument();
  });

  it("stays out of the page until there is a number to read or a review switched on", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(home());
    renderManager();

    await screen.findByTestId("desk-watch-SALES");
    expect(screen.queryByTestId("manager-eye")).not.toBeInTheDocument();
    expect(api.getWatch).not.toHaveBeenCalled();
  });

  it("shows each note with its evidence and takes the owner's word on it", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(homeWith(supervision({ enabled: true })));
    vi.mocked(api.getWatch).mockResolvedValue(
      watchPage({
        on: ["SUPERVISION"],
        open: [finding(), finding({ id: "f2", kind: "TONE", severity: "LOW", title: "A curt answer to Um Yusuf", advice: null, source: "GROUP", contact: "Yusuf's lesson" })],
        open_total: 14,
        closed: [finding({ id: "f3", status: "DONE", title: "An old note", decided_at: "2026-12-25T10:00:00Z" })],
      }),
    );
    renderManager();

    const eye = await screen.findByTestId("manager-eye");
    expect(within(eye).queryByTestId("eye-off")).not.toBeInTheDocument();
    expect(within(eye).getByText("Open notes (14)")).toBeInTheDocument();
    expect(within(eye).getByText("Showing the top 2 of 14.")).toBeInTheDocument();

    const first = within(eye).getByTestId("eye-finding-f1");
    expect(first).toHaveTextContent(m.eye.severity.HIGH);
    expect(first).toHaveTextContent(m.eye.kind.MISMATCH);
    expect(first).toHaveTextContent("Private chat: Um Yusuf · Handled by: Hana · On the number Supervision phone");
    expect(first).toHaveTextContent("To do: Mark the lesson cancelled");
    expect(first).toHaveTextContent("12-26 14:30 PARENT: today's lesson is cancelled");
    expect(within(eye).getByTestId("eye-finding-f2")).toHaveTextContent("Group: Yusuf's lesson");

    await userEvent.click(within(eye).getByTestId("eye-done-f1"));
    await waitFor(() => expect(api.decideFinding).toHaveBeenCalledWith("f1", "DONE"));
    expect(await screen.findByText(m.eye.markedDone)).toBeInTheDocument();
    await userEvent.click(within(eye).getByTestId("eye-wrong-f2"));
    await waitFor(() => expect(api.decideFinding).toHaveBeenCalledWith("f2", "WRONG"));
    expect(await screen.findByText(m.eye.markedWrong)).toBeInTheDocument();

    // What was closed is a press away, and can be opened again.
    expect(within(eye).queryByTestId("eye-finding-f3")).not.toBeInTheDocument();
    await userEvent.click(within(eye).getByTestId("eye-toggle-closed"));
    expect(within(eye).getByTestId("eye-finding-f3")).toHaveTextContent(m.eye.decided.DONE);
    await userEvent.click(within(eye).getByTestId("eye-reopen-f3"));
    await waitFor(() => expect(api.decideFinding).toHaveBeenCalledWith("f3", "OPEN"));
  });

  it("shows a day's exact numbers per read-only number, and another day when asked", async () => {
    vi.mocked(api.getDesks).mockResolvedValue(homeWith(supervision()));
    vi.mocked(api.getWatch).mockResolvedValue(
      watchPage({
        numbers: [
          { line_id: "r1", name: "Supervision phone", desk: "SUPERVISION", user_name: "Hana", asks: 12, answered: 10, avg_minutes: 13, worst_minutes: 95, waiting_now: 2, groups_waiting: 1, notes: 3 },
          { line_id: "r2", name: "Payments phone", desk: "PAYMENTS", user_name: null, asks: 0, answered: 0, avg_minutes: null, worst_minutes: null, waiting_now: 0, groups_waiting: 0, notes: 0 },
        ],
      }),
    );
    renderManager();

    const eye = await screen.findByTestId("manager-eye");
    // No review is on yet: the numbers are still counted, and the notes say where to switch it on.
    expect(within(eye).getByTestId("eye-off")).toHaveTextContent(m.eye.off);
    expect(within(eye).getByText(m.eye.empty)).toBeInTheDocument();
    const cells = (id: string) => within(within(eye).getByTestId(`eye-number-${id}`)).getAllByRole("cell").map((c) => c.textContent);
    expect(cells("r1")).toEqual(["Hana" + m.desk.SUPERVISION.title + " · Supervision phone", "12", "10", "13 min", "95 min", "2", "1", "3"]);
    expect(cells("r2")).toEqual(["Payments phone" + m.desk.PAYMENTS.title, "0", "0", "—", "—", "0", "0", "0"]);

    const day = within(eye).getByTestId("eye-day");
    expect(day).toHaveValue("2026-12-26");
    expect(day).toHaveAttribute("max", "2026-12-26");
    fireEvent.change(day, { target: { value: "2026-12-25" } });
    await waitFor(() => expect(api.getWatch).toHaveBeenLastCalledWith("2026-12-25"));
  });
});

describe("internationalPhone", () => {
  it("writes a typed number the way the API takes it", () => {
    expect(internationalPhone("0020 100 123 4567")).toBe("+201001234567");
    expect(internationalPhone("20100-1234567")).toBe("+201001234567");
    expect(internationalPhone("+20 100 1234567")).toBe("+201001234567");
  });
});
