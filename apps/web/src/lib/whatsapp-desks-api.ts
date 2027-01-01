/**
 * أقسام الواتساب — the API client for /api/whatsapp-desks: the academy's three desks (sales,
 * supervision, payments), the numbers each sends from or is read on, and where its reminders go.
 *
 * Only an academy with the opt-in `whatsapp.desks` has these routes, and only its owner reaches
 * them: callers check the capability first.
 */
import { apiFetch, fetchPrivateFileUrl } from "@/lib/api";

export const DESKS_CAPABILITY = "whatsapp.desks";

export type Desk = "SALES" | "SUPERVISION" | "PAYMENTS";
export const DESKS: Desk[] = ["SALES", "SUPERVISION", "PAYMENTS"];

export type NumberKind = "SEND" | "READ";
export type NumberStatus = "NEW" | "QR" | "CONNECTED" | "DISCONNECTED" | "LOGGED_OUT";

/** An extra number the academy sends from: a desk's reminders leave from it. */
export interface SendNumber {
  id: string;
  kind: "SEND";
  name: string;
  phone: string | null;
  status: NumberStatus;
  connected_at: string | null;
  /** When it dropped; null while it is linked or was never linked. */
  down_since?: string | null;
  /** The desks that send from it. */
  desks: Desk[];
}

/** A number linked for reading only: nothing is ever sent from it. */
export interface ReadNumber {
  id: string;
  kind: "READ";
  name: string;
  phone: string | null;
  status: NumberStatus;
  connected_at: string | null;
  down_since?: string | null;
  desk: Desk;
  user_id: string | null;
  user_name: string | null;
  department: string | null;
  last_message_at: string | null;
  /** People who wrote to it and have no answer yet. */
  waiting: number;
}

export type DeskNumber = SendNumber | ReadNumber;

/** A desk's own notices, besides the staff alerts. */
export type DeskNotice = "FOLLOWUPS" | "WAITING" | "DAILY_REPORT" | "LINE_DOWN" | "WA_PAYMENTS" | "WATCH" | "URGENT";

export interface TargetSettings {
  not_marked_after_minutes: number;
  report_overdue_hours: number;
  payment_reminder_days: number;
}

/** A place a desk's reminders go: a WhatsApp group, or a person written to privately. */
export interface DeskTarget {
  id: string;
  type: "group" | "person";
  jid: string;
  name: string;
  label: string | null;
  phone: string | null;
  user_id: string | null;
  events: string[];
  notices: DeskNotice[];
  settings: TargetSettings;
  is_active: boolean;
}

export interface TrialReminders {
  enabled: boolean;
  /** Minutes before the trial; 0 = no early reminder. */
  lead_minutes: number;
  at_start: boolean;
  parent: boolean;
  teacher: boolean;
}

export interface DeskWaiting {
  id: string;
  name: string | null;
  phone: string | null;
  known_as: "GUARDIAN" | "STUDENT" | "TEACHER" | "STAFF" | null;
  line_name: string;
  waiting_since: string;
}

/**
 * تحويلات الواتساب — the payments desk's own switch: a customer's transfer receipt, seen on a read
 * number, marks the bill paid when nothing is left to judgement (`AUTO`), or always waits for a
 * person (`ASK`).
 */
export interface PaymentsOptions {
  enabled: boolean;
  mode: "AUTO" | "ASK";
}

export type ClaimReason =
  | "ASK"
  | "UNCLEAR"
  | "NO_RECEIPT"
  | "UNREADABLE"
  | "NOT_READ"
  | "OLD_RECEIPT"
  | "UNKNOWN_PAYER"
  | "NEW_CLIENT"
  | "NO_BILL"
  | "AMOUNT_MISMATCH"
  | "SEVERAL_BILLS"
  | "RECORD_FAILED"
  | "NO_DATE";

export type ClaimMethod = "INSTAPAY" | "WALLET" | "BANK_TRANSFER" | "PAYPAL" | "CARD" | "CASH" | "OTHER" | "UNKNOWN";

/** A bill the payer of a waiting payment still owes. */
export interface ClaimBill {
  id: string;
  payer_name: string | null;
  /** `2026-11` */
  period: string;
  remaining_minor: number;
  currency: string;
}

/** A payment read off WhatsApp: waiting for a person (`REVIEW`), or recorded (`RECORDED`). */
export interface PaymentClaim {
  id: string;
  status: "REVIEW" | "RECORDED";
  reason: ClaimReason | null;
  desk: Desk;
  line_name: string | null;
  name: string | null;
  phone: string | null;
  payer_name: string | null;
  payer: "GUARDIAN" | "STUDENT" | "LEAD" | null;
  amount_minor: number | null;
  currency: string | null;
  method: ClaimMethod | null;
  reference: string | null;
  paid_on: string | null;
  note: string | null;
  has_proof: boolean;
  at: string | null;
  resolved_at: string | null;
  bills: ClaimBill[];
  recorded_on: string[];
}

export type AgentMode = "DRY" | "LIVE";
export type AgentBlocked = "NO_NUMBER" | "NO_GROUP";
export type AgentProposal = "LOST" | "REASSIGN" | "TRIAL";

/** What a message was about: somebody waiting, a teacher's lessons, a transfer to check… */
export type AgentSubject = "CHAT" | "GROUP" | "LESSONS" | "REQUEST" | "ABSENCE" | "CLAIM" | "PAYER" | "HANDOVER";

/**
 * One thing a desk's assistant did, wanted to do, or asked the team about: a message on the group
 * (`SAY`), and on the sales desk also a change to a lead (a note, a follow-up date, where it stands,
 * its missing details, closing it, a trial booked), or a question that waits for a person's yes
 * (`PROPOSE`), or something passed to another desk's assistant (`HANDOVER`: `PENDING` until that desk
 * was shown it). `DRY` = a trial run: logged, nothing sent or changed.
 */
export interface AgentAction {
  id: string;
  kind: "SAY" | "NOTE" | "PLAN" | "RESULT" | "DETAILS" | "CLOSE" | "TRIAL" | "PROPOSE" | "HANDOVER" | "NO_ANSWER";
  status: "DONE" | "DRY" | "REFUSED" | "FAILED" | "PENDING" | "APPROVED" | "DECLINED" | "EXPIRED" | "UNDONE";
  text: string | null;
  /** Why it did it, in its own words. */
  reason: string | null;
  at: string | null;
  proposal: AgentProposal | null;
  result: "CONTACTED" | "NO_REPLY" | "LATER" | "INTERESTED" | null;
  /** Something that could not wait: the first word on it, or a reminder. */
  urgent?: "FIRST" | "REMINDER" | null;
  /** `2026-11-05T17:00`, the academy's clock. */
  due: string | null;
  leads: { id: string; name: string | null }[];
  /** Who on the team it was for; none = everybody on the group. */
  people: string[];
  /** The supervision and payments desks: who or what it was about. */
  about?: { kind: AgentSubject | null; name: string | null }[];
  /** The team's message it answered. */
  answers?: string | null;
  /** False = a trial suggested without its teacher and hour: the page cannot book it. */
  ready?: boolean;
  /** The message a change to a lead rests on: the customer's, ours, or the team's on the group. */
  evidence?: AgentEvidence | null;
  /** Who said yes on the group. */
  approved_by?: string | null;
  /** This change to a lead can still be taken back. */
  undoable?: boolean;
  undone_by?: string | null;
  /** The sales section whose own group it was for; null = the desk's main group. */
  group?: string | null;
  handed_to?: { desk: Desk | null; section: string | null } | null;
}

/** A sales section and the group it is followed up on. */
export interface AgentSection {
  code: string;
  name: string;
  /** One of the desk's groups; null = the main group, or (with a name) one chosen on the sales page. */
  group_id: string | null;
  group_name: string | null;
}

export interface AgentEvidence {
  who: "CUSTOMER" | "US" | "TEAM" | null;
  /** On the group: whose message. */
  by: string | null;
  text: string;
}

/** What the owner chooses for the assistant. */
export interface AgentOptions {
  enabled: boolean;
  mode: AgentMode;
  /** The sales desk's alone. False = it only talks on the group; it changes nothing on a lead. */
  acts: boolean;
  every_minutes: number;
  /** One of the desk's own groups. */
  group_id: string | null;
  per_day: number;
  per_person_daily: number;
  /** Left out = unchanged; blank = back to the default text. */
  instructions?: string | null;
  /** The sales sections whose group was changed; null = the main group. */
  sections?: { code: string; group_id: string | null }[];
}

/**
 * A desk's assistant — Claude following the desk up from the owner's written instructions: it talks
 * to the team on their group, and on the sales desk keeps the leads' follow-ups in order.
 */
export interface DeskAgentState extends Required<Omit<AgentOptions, "instructions" | "sections">> {
  instructions: string;
  /** The sales desk's sections, each followed up on its own group or on the main one. */
  sections?: AgentSection[];
  default_instructions: string;
  every_choices: number[];
  /** Why it cannot run live yet. */
  blocked: AgentBlocked | null;
  /** "Look now" was pressed and the next minute has not come yet. */
  run_requested: boolean;
  last_run: { at: string | null; status: "RUNNING" | "OK" | "UNAVAILABLE" | "FAILED"; mode: AgentMode; summary: string | null } | null;
  proposals: AgentAction[];
  log: AgentAction[];
}

/** عين المدير on one desk: Claude reviewing the conversations of its read-only numbers for the owner. */
export interface WatchOptions {
  enabled: boolean;
  every_minutes: number;
  /** Left out = unchanged; blank = back to the default text. */
  instructions?: string | null;
}

export interface DeskWatchState extends Required<Omit<WatchOptions, "instructions">> {
  instructions: string;
  default_instructions: string;
  every_choices: number[];
  /** "Review now" was pressed and the next minute has not come yet. */
  run_requested: boolean;
  last_run: { at: string | null; status: "RUNNING" | "OK" | "UNAVAILABLE" | "FAILED"; chats: number; findings: number } | null;
}

export type FindingKind = "NO_REPLY" | "LATE_REPLY" | "NOT_FOLLOWED" | "MISMATCH" | "WRONG_INFO" | "COMPLAINT" | "TONE" | "OTHER";
export type FindingSeverity = "LOW" | "MEDIUM" | "HIGH";
export type FindingStatus = "OPEN" | "DONE" | "WRONG";

/** One thing the review noted for the owner, with the conversation's own lines it rests on. */
export interface WatchFinding {
  id: string;
  desk: Desk;
  source: "CHAT" | "GROUP";
  kind: FindingKind;
  severity: FindingSeverity;
  status: FindingStatus;
  title: string;
  detail: string | null;
  evidence: string;
  advice: string | null;
  /** The customer, or the group's name. */
  contact: string;
  /** Whose number the conversation is on. */
  user_name: string | null;
  line_name: string | null;
  day: string;
  at: string | null;
  decided_at: string | null;
}

/** One day on a read-only number, counted from the messages themselves. Minutes are clock minutes. */
export interface WatchNumbers {
  line_id: string;
  name: string;
  desk: Desk;
  user_name: string | null;
  /** Times somebody started waiting for an answer. */
  asks: number;
  answered: number;
  avg_minutes: number | null;
  worst_minutes: number | null;
  waiting_now: number;
  groups_waiting: number;
  notes: number;
}

export interface WatchPage {
  day: string;
  today: string;
  /** The desks whose review is on. */
  on: Desk[];
  numbers: WatchNumbers[];
  open: WatchFinding[];
  open_total: number;
  closed: WatchFinding[];
  /** المتابعة لحد الإغلاق: the owner's academy only; null everywhere else. */
  closure: Closure | null;
}

/** One urgent matter still open, and how far up the steps it has gone. */
export interface ClosureMatter {
  id: string;
  kind: "SUBSCRIBE" | "CLASS" | "ARRANGING" | "TRIAL" | "PROMISE";
  who: string;
  lead_id: string | null;
  note: string | null;
  raised_at: string | null;
  told_at: string | null;
  step: "WAITING" | "TOLD" | "ASKED" | "OWNER" | "LISTED";
  reminders: number;
  stuck: "LINE_DOWN" | "NO_ANSWER" | "NO_LINK" | "NOT_SEEN_DONE";
}

export interface Closure {
  /** The day the follow-up went live; null = the figures are the last seven days'. */
  since: string | null;
  from: string;
  to: string;
  week_done: boolean;
  features: { name: string; on: boolean; locked: boolean }[];
  open: ClosureMatter[];
  settle: { id: string; who: string; text: string; at: string | null }[];
  week: {
    raised: number;
    closed_seen: number;
    closed_word: number;
    not_urgent: number;
    let_go: number;
    replaced: number;
    open: number;
    median_minutes: number | null;
    said: { FIRST: number; ASK: number; STILL: number; REMINDER: number };
    said_total: number;
    repeats: number;
    notes: { total: number; done: number; wrong: number; open: number };
    late: { due: number; shown_24h: number | null };
    coaching: { total: number; by_skill: Record<string, number> };
    cost: { usd: number; calls: number; plan_calls: number; per_closed_usd: number | null };
  };
  coaching: { id: string; at: string | null; skill: string; to: string[]; text: string; evidence: string | null; review_at: string | null }[];
}

export interface DeskState {
  desk: Desk;
  /** Null = the academy's own number. */
  send_line_id: string | null;
  /** The staff alerts this desk may send, in the order to show them. */
  alerts: string[];
  notices: DeskNotice[];
  targets: DeskTarget[];
  trial: TrialReminders | null;
  /** The payments desk only. */
  payments: PaymentsOptions | null;
  /** The desk's assistant (مساعد المبيعات, مساعد الإشراف, مساعد المدفوعات). */
  agent: DeskAgentState | null;
  /** The review of the desk's conversations (عين المدير). */
  watch: DeskWatchState;
  followups: { enabled: boolean; times: string[] } | null;
  waiting: DeskWaiting[];
}

/** How the read numbers are watched: one set for the three desks. */
export interface ReadingSettings {
  reply_minutes: number;
  escalate_minutes: number;
  from: string;
  to: string;
  /** The desks never close; `from`–`to` is then the daytime that routine reminders keep to. */
  all_day?: boolean;
  alerts: boolean;
  report: boolean;
  report_time: string;
}

export interface DesksHome {
  own: { linked: boolean; state: string | null };
  numbers: DeskNumber[];
  desks: DeskState[];
  claims: PaymentClaim[];
  staff: { id: string; name: string; phone: string | null }[];
  reading: ReadingSettings;
  lead_choices: number[];
  limits: { send: number; read: number };
  timings: Record<keyof TargetSettings, [number, number]>;
}

/** The gateway's own word on a number: `qr` while the code waits to be scanned. */
export interface NumberPairing {
  state: "qr" | "connecting" | "connected" | "disconnected" | "logged_out" | "unknown" | string;
  qr: string | null;
  phone: string | null;
  load: { queue: number | null; sent_today: number | null; daily_cap: number | null } | null;
}

export interface WhatsAppGroupChoice {
  id: string;
  subject: string;
  size: number;
  announce: boolean;
  is_admin: boolean;
  can_send: boolean;
}

export interface NumberInput {
  name: string;
  desk?: Desk | null;
  user_id?: string | null;
  /** A read-only sales number: the section whose customers write to it. Left out = unchanged. */
  department?: string | null;
}

export interface TargetInput {
  label: string | null;
  events: string[];
  notices: DeskNotice[];
  settings?: Partial<TargetSettings>;
  is_active?: boolean;
}

export type NewTarget = TargetInput &
  ({ type: "group"; jid: string } | { type: "person"; user_id: string | null; phone: string | null; name: string | null });

export interface ComingTrial {
  id: string;
  student: string | null;
  teacher: string | null;
  starts_at: string;
  group_jid: string | null;
  group_name: string | null;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const BASE = "/api/whatsapp-desks";

export function getDesks(): Promise<DesksHome> {
  return apiFetch<DesksHome>(BASE);
}

export function createDeskNumber(kind: NumberKind, input: NumberInput): Promise<{ id: string; kind: NumberKind }> {
  return apiFetch<{ id: string; kind: NumberKind }>(`${BASE}/numbers`, json("POST", { kind, ...input }));
}

export function updateDeskNumber(kind: NumberKind, id: string, input: NumberInput): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/numbers/${kind}/${id}`, json("PATCH", input));
}

export function deleteDeskNumber(kind: NumberKind, id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/numbers/${kind}/${id}`, json("DELETE"));
}

export function connectDeskNumber(kind: NumberKind, id: string): Promise<NumberPairing> {
  return apiFetch<NumberPairing>(`${BASE}/numbers/${kind}/${id}/connect`, json("POST", {}));
}

export function getDeskNumberStatus(kind: NumberKind, id: string): Promise<NumberPairing> {
  return apiFetch<NumberPairing>(`${BASE}/numbers/${kind}/${id}/status`);
}

/** The WhatsApp groups a sending number is in; `null` asks the academy's own number. */
export function getSenderGroups(sendLineId: string | null): Promise<{ groups: WhatsAppGroupChoice[] }> {
  return apiFetch<{ groups: WhatsAppGroupChoice[] }>(`${BASE}/groups?sender=${sendLineId ?? "main"}`);
}

export function updateDesk(
  desk: Desk,
  body: { send_line_id: string | null; trial?: TrialReminders; payments?: PaymentsOptions; agent?: AgentOptions; watch?: WatchOptions },
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/${desk}`, json("PUT", body));
}

export function createDeskTarget(desk: Desk, target: NewTarget): Promise<{ target: DeskTarget }> {
  return apiFetch<{ target: DeskTarget }>(`${BASE}/${desk}/targets`, json("POST", target));
}

export function updateDeskTarget(id: string, target: TargetInput): Promise<{ target: DeskTarget }> {
  return apiFetch<{ target: DeskTarget }>(`${BASE}/targets/${id}`, json("PATCH", target));
}

export function deleteDeskTarget(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/targets/${id}`, json("DELETE"));
}

export function testDeskTarget(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/targets/${id}/test`, json("POST", {}));
}

export function saveReadingSettings(settings: ReadingSettings): Promise<{ reading: ReadingSettings }> {
  return apiFetch<{ reading: ReadingSettings }>(`${BASE}/reading`, json("PUT", settings));
}

export function getComingTrials(): Promise<{ trials: ComingTrial[] }> {
  return apiFetch<{ trials: ComingTrial[] }>(`${BASE}/trials`);
}

/** The trial's own WhatsApp group; `null` goes back to private messages. */
export function setTrialGroup(trialId: string, jid: string | null): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/trials/${trialId}/group`, json("PUT", { jid }));
}

/** The receipt's picture, as the customer sent it, as an object URL to open. */
export function fetchClaimProofUrl(id: string): Promise<string> {
  return fetchPrivateFileUrl(`${BASE}/claims/${id}/proof`);
}

/** Put a waiting payment on a bill: the receipt's amount, or `amountMinor` when a person corrects it. */
export function recordClaim(id: string, invoiceId: string, amountMinor: number | null): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/claims/${id}/record`, json("POST", { invoice_id: invoiceId, amount_minor: amountMinor }));
}

/** `done`: recorded by hand already. Otherwise: it was not a payment. */
export function dismissClaim(id: string, done: boolean): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/claims/${id}/dismiss`, json("POST", { done }));
}

/** Ask a desk's assistant to look now: it does on the next minute, whatever the hour. */
export function runAgentNow(desk: Desk): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/${desk}/agent/run`, json("POST", {}));
}

/** The owner's own yes or no to something the assistant asked the team. */
export function decideAgentProposal(id: string, approve: boolean): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/agent/proposals/${id}/decide`, json("POST", { approve }));
}

/** Take back one change the assistant made to a lead. 409 `AGENT_UNDO_CHANGED` = somebody has changed it since. */
export function undoAgentAction(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/agent/actions/${id}/undo`, json("POST", {}));
}

/** What the review found, and one day's numbers on every read-only number. */
export function getWatch(day?: string): Promise<WatchPage> {
  return apiFetch<WatchPage>(`${BASE}/watch${day ? `?day=${day}` : ""}`);
}

/** The owner switches one piece of the follow-up off, or on again. */
export function setOwnerFeature(name: string, on: boolean): Promise<{ closure: Closure }> {
  return apiFetch<{ closure: Closure }>(`${BASE}/owner-features`, json("PUT", { name, on }));
}

/** The owner's word on a note: dealt with, wrong, or open again. */
export function decideFinding(id: string, status: FindingStatus): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/findings/${id}/decide`, json("POST", { status }));
}

/** Review a desk's conversations now: the next minute's sweep does it. */
export function runWatchNow(desk: Desk): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/${desk}/watch/run`, json("POST", {}));
}

// ── The new WhatsApp page (desks academies): each desk's jobs as switches, what it sent, one daily report ──

/** A desk's job the page switches on and off. The assistant, the review and the reminders are saved with the desk. */
export type DeskJob = "late" | "followups" | "trials" | "marks" | "money" | "claims" | "bills";

export interface JobState {
  on: boolean;
  /** Who hears it now. */
  hears: string[];
  reply_minutes?: number;
  escalate_minutes?: number;
  /** A staff-alert job: the alerts switched on, of the ones it offers. */
  events?: string[];
  choices?: string[];
  not_marked_after_minutes?: number;
  report_overdue_hours?: number;
  payment_reminder_days?: number;
  times?: string[];
  mode?: "AUTO" | "ASK";
}

export type JobInput = { on: boolean } & Partial<
  Pick<JobState, "reply_minutes" | "escalate_minutes" | "events" | "not_marked_after_minutes" | "report_overdue_hours" | "payment_reminder_days" | "times" | "mode">
>;

export type DeskJobs = Record<Desk, Partial<Record<DeskJob, JobState>>>;

export type SentStatus = "READ" | "DELIVERED" | "SENT" | "FAILED" | "WAITING";

/** One message a desk sent: what it was, to whom, and whether it arrived. */
export interface SentRow {
  id: string;
  at: string | null;
  kind: string;
  to: string;
  about: string | null;
  starts_at: string | null;
  status: SentStatus;
}

export type DailyPart = "lessons" | "money" | "replies" | "notes";
export const DAILY_PARTS: DailyPart[] = ["lessons", "money", "replies", "notes"];

/** The one daily report: one message at the end of the day, to one place. */
export interface DailyReport {
  enabled: boolean;
  time: string;
  /** One of the desks' destinations; null with `phone` = a number typed by hand. */
  target_id: string | null;
  phone: string | null;
  parts: DailyPart[];
}

export interface HubHome {
  jobs: DeskJobs;
  log: Record<Desk, SentRow[]>;
  daily: DailyReport;
  timezone: string;
  claude: { ready: boolean; state: "ok" | "saving" | "capped" | string; spent_cents: number; cap_cents: number };
}

export interface SentToday {
  sent_today: number | null;
  daily_cap: number | null;
}

/** Asked of the gateway: the academy's own number, and what each sending number sent today. */
export interface HubLoad {
  own: { state: string; phone: string | null; last_connected_at: string | null; load: SentToday | null };
  lines: Record<string, SentToday | null>;
}

export interface ChatLine {
  id: string;
  from_me: boolean;
  kind: string;
  body: string | null;
  sent_at: string;
}

export function getHub(): Promise<HubHome> {
  return apiFetch<HubHome>(`${BASE}/hub`);
}

export function getHubLoad(): Promise<HubLoad> {
  return apiFetch<HubLoad>(`${BASE}/load`);
}

export function updateDeskJob(desk: Desk, job: DeskJob, input: JobInput): Promise<{ jobs: DeskJobs }> {
  return apiFetch<{ jobs: DeskJobs }>(`${BASE}/${desk}/jobs/${job}`, json("PUT", input));
}

export function saveDailyReport(daily: DailyReport): Promise<{ daily: DailyReport }> {
  return apiFetch<{ daily: DailyReport }>(`${BASE}/daily`, json("PUT", daily));
}

/** The last words of a conversation that waits for an answer. */
export function getChatLines(chatId: string): Promise<{ messages: ChatLine[] }> {
  return apiFetch<{ messages: ChatLine[] }>(`${BASE}/chats/${chatId}`);
}

/** It was answered, or needs no answer. `before` is what "undo" hands back. */
export function settleChat(chatId: string): Promise<{ before: string | null }> {
  return apiFetch<{ before: string | null }>(`${BASE}/chats/${chatId}/settle`, json("POST", {}));
}

export function reopenChat(chatId: string, before: string | null): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/chats/${chatId}/reopen`, json("POST", { before }));
}

/** A payment put aside by mistake waits again. */
export function reopenClaim(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`${BASE}/claims/${id}/reopen`, json("POST", {}));
}

/**
 * The code a refusal carries, wherever the API put it: `code` in the body, or the message itself
 * (`abort(422, 'NUMBERS_FULL')`).
 */
export function deskErrorCode(body: unknown, message: string): string {
  const code = (body as { code?: unknown } | undefined)?.code;
  return typeof code === "string" && code !== "" ? code : message;
}

/** One message the automatic follow-up decided on. In a trial run (`DRY`) it was only written down. */
export interface AutoFollowRow {
  id: string;
  lead_id: string;
  who: string;
  kind: "UNANSWERED" | "SILENT" | "DUE" | "FORM";
  step: number;
  lang: "ar" | "en" | "fr";
  text: string;
  status: "DRY" | "QUEUED" | "SENT" | "FAILED";
  line: string | null;
  at: string;
}

/** المتابعة التلقائية: the customers the sales desk forgot, and what they would be written. */
export interface AutoFollow {
  enabled: boolean;
  mode: "DRY";
  /** The most a number is given in a day. */
  cap: number;
  /** The most a lead ever gets, and the days between the two. */
  most: number;
  gap_days: number;
  /** The customer's own daytime. */
  hours: { from: number; to: number };
  today: number;
  week: { total: number; by_kind: Record<string, number>; by_lang: Record<string, number> };
  rows: AutoFollowRow[];
}

export function getAutoFollowUps(): Promise<AutoFollow> {
  return apiFetch<AutoFollow>(`${BASE}/auto-followups`);
}

export function setAutoFollowUps(enabled: boolean, cap?: number): Promise<AutoFollow> {
  return apiFetch<AutoFollow>(`${BASE}/auto-followups`, json("PUT", cap === undefined ? { enabled } : { enabled, cap }));
}
