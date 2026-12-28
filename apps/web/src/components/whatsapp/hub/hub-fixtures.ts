import type { LessonRemindersOverview } from "@/lib/lesson-reminders-api";
import type {
  AgentAction,
  Desk,
  DeskState,
  DeskTarget,
  DesksHome,
  HubHome,
  HubLoad,
  PaymentClaim,
  ReadNumber,
  SendNumber,
  WatchFinding,
  WatchPage,
} from "@/lib/whatsapp-desks-api";

/** Test data for the WhatsApp page: a day at work with something of every kind waiting. */

export const minutesAgo = (n: number): string => new Date(Date.now() - n * 60_000).toISOString();

export const target = (over: Partial<DeskTarget> = {}): DeskTarget => ({
  id: "t1",
  type: "group",
  jid: "200-2@g.us",
  name: "Supervision team",
  label: null,
  phone: null,
  user_id: null,
  events: ["SESSION_NOT_MARKED"],
  notices: ["WAITING", "DAILY_REPORT"],
  settings: { not_marked_after_minutes: 15, report_overdue_hours: 2, payment_reminder_days: 2 },
  is_active: true,
  ...over,
});

export const proposal: AgentAction = {
  id: "a1",
  kind: "PROPOSE",
  status: "PENDING",
  text: "Close Hamza's father",
  reason: "He wrote that he agreed with another place.",
  at: minutesAgo(120),
  proposal: "LOST",
  result: null,
  due: null,
  leads: [{ id: "l1", name: "Hamza's father" }],
  people: [],
};

const NOTICES: Record<Desk, DeskState["notices"]> = {
  SALES: ["FOLLOWUPS", "WAITING", "DAILY_REPORT", "LINE_DOWN", "WATCH", "URGENT"],
  SUPERVISION: ["WAITING", "DAILY_REPORT", "LINE_DOWN", "WATCH"],
  PAYMENTS: ["WA_PAYMENTS", "WAITING", "DAILY_REPORT", "LINE_DOWN", "WATCH"],
};

export const desk = (name: Desk, over: Partial<DeskState> = {}): DeskState => ({
  desk: name,
  send_line_id: null,
  alerts: name === "SALES" ? ["TRIAL_STARTED", "TRIAL_NOT_MARKED"] : name === "SUPERVISION" ? ["SESSION_NOT_MARKED", "REPORT_OVERDUE"] : ["PAYMENT_RECEIVED", "PAYMENT_OVERDUE"],
  notices: NOTICES[name],
  targets: [target({ id: `t-${name}`, jid: `${name}@g.us`, name: `${name} team` })],
  trial: name === "SALES" ? { enabled: true, lead_minutes: 30, at_start: true, parent: true, teacher: true } : null,
  payments: name === "PAYMENTS" ? { enabled: true, mode: "AUTO" } : null,
  // The two desks beside sales start switched off, in a trial run, and change nothing in the panel.
  agent: {
    enabled: name === "SALES",
    mode: "DRY",
    acts: name === "SALES",
    every_minutes: 60,
    group_id: name === "SALES" ? "t-SALES" : null,
    per_day: 25,
    per_person_daily: 6,
    instructions: "- Follow every new lead.",
    default_instructions: "- Follow every new lead.",
    every_choices: [15, 30, 60, 120],
    blocked: null,
    run_requested: false,
    last_run: null,
    proposals: [],
    log: [],
  },
  watch: {
    enabled: true,
    every_minutes: 60,
    instructions: "- A parent who complained.",
    default_instructions: "- A parent who complained.",
    every_choices: [60, 120, 240],
    run_requested: false,
    last_run: null,
  },
  followups: name === "SALES" ? { enabled: true, times: ["12:00", "17:00"] } : null,
  waiting: [],
  ...over,
});

export const sendNumber = (over: Partial<SendNumber> = {}): SendNumber => ({
  id: "s1",
  kind: "SEND",
  name: "Reminders",
  phone: "+201000000001",
  status: "CONNECTED",
  connected_at: minutesAgo(9000),
  down_since: null,
  desks: ["SUPERVISION"],
  ...over,
});

export const readNumber = (over: Partial<ReadNumber> = {}): ReadNumber => ({
  id: "r1",
  kind: "READ",
  name: "Noor's phone",
  phone: "+201000000002",
  status: "CONNECTED",
  connected_at: minutesAgo(9000),
  down_since: null,
  desk: "SUPERVISION",
  user_id: null,
  user_name: null,
  department: null,
  last_message_at: null,
  waiting: 1,
  ...over,
});

export const finding = (over: Partial<WatchFinding> = {}): WatchFinding => ({
  id: "f1",
  desk: "SUPERVISION",
  source: "CHAT",
  kind: "COMPLAINT",
  severity: "HIGH",
  status: "OPEN",
  title: "A parent complained and nobody answered",
  detail: null,
  evidence: "Omar's father: the lesson was late again",
  advice: "Call him today",
  contact: "Omar's father",
  user_name: "Noor",
  line_name: "Noor's phone",
  day: "2026-12-27",
  at: minutesAgo(95),
  decided_at: null,
  ...over,
});

export const claim = (over: Partial<PaymentClaim> = {}): PaymentClaim => ({
  id: "c1",
  status: "REVIEW",
  reason: "SEVERAL_BILLS",
  desk: "PAYMENTS",
  line_name: "Noor's phone",
  name: "Yusuf's father",
  phone: "+201001112223",
  payer_name: "Yusuf's father",
  payer: "GUARDIAN",
  amount_minor: 40000,
  currency: "EGP",
  method: "INSTAPAY",
  reference: "IP-778812",
  paid_on: "2026-12-26",
  note: null,
  has_proof: true,
  at: minutesAgo(30),
  resolved_at: null,
  bills: [
    { id: "b1", payer_name: "Yusuf", period: "2026-11", remaining_minor: 45000, currency: "EGP" },
    { id: "b2", payer_name: "Mariam", period: "2026-12", remaining_minor: 30000, currency: "EGP" },
  ],
  recorded_on: [],
  ...over,
});

export const home = (over: Partial<DesksHome> = {}): DesksHome => ({
  own: { linked: true, state: "CONNECTED" },
  numbers: [sendNumber(), readNumber()],
  desks: [
    desk("SALES", { agent: { ...desk("SALES").agent!, proposals: [proposal] } }),
    desk("SUPERVISION", {
      send_line_id: "s1",
      waiting: [{ id: "chat1", name: "Zeinab's father", phone: "+201009998887", known_as: "GUARDIAN", line_name: "Noor's phone", waiting_since: minutesAgo(22) }],
    }),
    desk("PAYMENTS"),
  ],
  claims: [claim()],
  staff: [{ id: "u1", name: "Noor", phone: "+201000000009" }],
  reading: { reply_minutes: 15, escalate_minutes: 45, from: "10:00", to: "22:00", all_day: false, alerts: true, report: true, report_time: "22:00" },
  lead_choices: [0, 15, 30, 60],
  limits: { send: 4, read: 9 },
  timings: { not_marked_after_minutes: [1, 240], report_overdue_hours: [1, 72], payment_reminder_days: [1, 30] },
  ...over,
});

const late = { on: true, reply_minutes: 15, escalate_minutes: 45, hears: ["Supervision team"] };
const timings = { not_marked_after_minutes: 30, report_overdue_hours: 6, payment_reminder_days: 3 };

export const hub = (over: Partial<HubHome> = {}): HubHome => ({
  jobs: {
    SALES: {
      late,
      followups: { on: true, times: ["12:00", "17:00"], hears: ["Sales team"] },
      trials: { on: false, events: [], choices: ["TRIAL_STARTED", "TRIAL_NOT_MARKED"], hears: [], ...timings },
    },
    SUPERVISION: { late, marks: { on: true, events: ["SESSION_NOT_MARKED", "REPORT_OVERDUE"], choices: ["SESSION_NOT_MARKED", "REPORT_OVERDUE"], hears: ["Supervision team"], ...timings } },
    PAYMENTS: {
      late,
      money: { on: true, events: ["PAYMENT_RECEIVED"], choices: ["PAYMENT_RECEIVED", "PACKAGE_LOW", "PAYMENT_OVERDUE"], hears: ["Payments team"], ...timings },
      claims: { on: true, mode: "AUTO", hears: ["Payments team"] },
      bills: { on: false, hears: [] },
    },
  },
  log: {
    SALES: [],
    SUPERVISION: [
      { id: "m1", at: minutesAgo(10), kind: "LESSON_REMINDER", to: "Sara 2", about: null, starts_at: minutesAgo(-20), status: "READ" },
      { id: "m2", at: minutesAgo(40), kind: "SESSION_NOT_MARKED", to: "Supervision team", about: "Yusuf", starts_at: null, status: "FAILED" },
    ],
    PAYMENTS: [],
  },
  daily: { enabled: false, time: "21:00", target_id: null, phone: null, parts: ["lessons", "money", "replies", "notes"] },
  timezone: "Africa/Cairo",
  claude: { ready: true, state: "ok", spent_cents: 1800, cap_cents: 5000 },
  ...over,
});

export const watch = (over: Partial<WatchPage> = {}): WatchPage => ({
  closure: null,
  day: "2026-12-27",
  today: "2026-12-27",
  on: ["SUPERVISION"],
  numbers: [{ line_id: "r1", name: "Noor's phone", desk: "SUPERVISION", user_name: null, asks: 31, answered: 29, avg_minutes: 27, worst_minutes: 95, waiting_now: 1, groups_waiting: 0, notes: 2 }],
  open: [finding()],
  open_total: 1,
  closed: [],
  ...over,
});

export const load = (over: Partial<HubLoad> = {}): HubLoad => ({
  own: { state: "connected", phone: "+201000000000", last_connected_at: minutesAgo(9000), load: { sent_today: 8, daily_cap: 200 } },
  lines: { s1: { sent_today: 38, daily_cap: 150 } },
  ...over,
});

export const reminders = (over: Partial<LessonRemindersOverview["settings"]> = {}): LessonRemindersOverview => ({
  settings: { live: false, live_since: null, lead_minutes: 30, at_start: true, language: "ar", channel: "PRIVATE", audience: "BOTH", reminder_text: null, starting_text: null, ...over },
  lead_choices: [0, 15, 30, 60],
  timezone: "Africa/Cairo",
  whatsapp: { state: "connected", phone: "+201000000000" },
  capacity: null,
  assigned: { students: { assigned: 1, total: 3 }, teachers: { assigned: 1, total: 2 }, classes: null },
  phones: { students: { with_phone: 3, total: 3 }, teachers: { with_phone: 2, total: 2 } },
  last_day: { sent: 0, waiting: 0, failed: 0, missed: 0 },
});
