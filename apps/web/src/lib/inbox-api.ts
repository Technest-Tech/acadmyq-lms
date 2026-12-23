/**
 * خطوط المبيعات — the API client for /api/crm/inbox: the sales reps' own WhatsApp numbers, linked
 * for reading only. The system reads what is said on them; it never sends from them.
 *
 * Only an academy with the opt-in `crm_inbox` has these routes: callers check the capability first.
 */
import { apiFetch } from "@/lib/api";

export const INBOX_CAPABILITY = "crm_inbox";

export type InboxLineStatus = "NEW" | "QR" | "CONNECTED" | "DISCONNECTED" | "LOGGED_OUT";

export interface InboxLine {
  id: string;
  name: string;
  department: string | null;
  user_id: string | null;
  user_name: string | null;
  phone: string | null;
  status: InboxLineStatus;
  connected_at: string | null;
  last_message_at: string | null;
  /** Conversations with a message today. */
  today: number;
  waiting: number;
}

export interface InboxSettings {
  /** Minutes a customer may wait, inside working hours, before the staff group is told. */
  reply_minutes: number;
  /** Minutes before it is told a second and last time. */
  escalate_minutes: number;
  from: string;
  to: string;
  alerts: boolean;
  auto_lead: boolean;
  ai: boolean;
  report: boolean;
  report_time: string;
  keep_days: number;
}

/** Where Claude read the sale to stand. */
export type InboxStage =
  | "INQUIRY"
  | "DISCUSSING"
  | "TRIAL_AGREED"
  | "TRIAL_DONE"
  | "PAYMENT_PENDING"
  | "PAID"
  | "WILL_REPLY"
  | "NOT_INTERESTED"
  | "NOT_A_LEAD";

export interface InboxWaiting {
  id: string;
  lead_id: string | null;
  name: string | null;
  phone: string | null;
  known_as: "GUARDIAN" | "STUDENT" | "TEACHER" | "STAFF" | null;
  line_id: string;
  line_name: string;
  waiting_since: string;
  summary: string | null;
  stage: InboxStage | null;
  next_step: string | null;
}

export interface InboxHome {
  manager: boolean;
  settings: InboxSettings;
  max_lines: number;
  ai_paused: boolean;
  lines: InboxLine[];
  waiting: InboxWaiting[];
}

export interface InboxMessage {
  id: string;
  from_me: boolean;
  kind: "text" | "image" | "video" | "audio" | "document" | "sticker" | "location" | "contact" | "other";
  body: string | null;
  sent_at: string;
}

export interface InboxChat {
  id: string;
  line_id: string;
  line_name: string;
  lead_id: string | null;
  name: string | null;
  phone: string | null;
  known_as: InboxWaiting["known_as"];
  last_at: string;
  waiting_since: string | null;
  summary: string | null;
  stage: InboxStage | null;
  next_step: string | null;
  next_on: string | null;
  read_at: string | null;
  /** False when somebody wrote after Claude's reading. */
  reading_current: boolean;
  total: number;
  messages: InboxMessage[];
}

/** The gateway's own word on a pairing: `qr` while the code waits to be scanned. */
export interface InboxPairing {
  state: "qr" | "connecting" | "connected" | "disconnected" | "logged_out" | "unknown" | string;
  qr: string | null;
  phone: string | null;
}

export interface InboxLineInput {
  name: string;
  department: string | null;
  user_id: string | null;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export function getInbox(): Promise<InboxHome> {
  return apiFetch<InboxHome>("/api/crm/inbox");
}

export function saveInboxSettings(settings: InboxSettings): Promise<{ settings: InboxSettings }> {
  return apiFetch<{ settings: InboxSettings }>("/api/crm/inbox/settings", json("PUT", settings));
}

export function createInboxLine(line: InboxLineInput): Promise<{ id: string }> {
  return apiFetch<{ id: string }>("/api/crm/inbox/lines", json("POST", line));
}

export function updateInboxLine(id: string, line: InboxLineInput): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/crm/inbox/lines/${id}`, json("PATCH", line));
}

export function deleteInboxLine(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/crm/inbox/lines/${id}`, json("DELETE", { confirm: true }));
}

export function connectInboxLine(id: string): Promise<InboxPairing> {
  return apiFetch<InboxPairing>(`/api/crm/inbox/lines/${id}/connect`, json("POST", {}));
}

export function getInboxLineStatus(id: string): Promise<InboxPairing> {
  return apiFetch<InboxPairing>(`/api/crm/inbox/lines/${id}/status`);
}

export function getLeadChats(leadId: string): Promise<{ chats: InboxChat[] }> {
  return apiFetch<{ chats: InboxChat[] }>(`/api/crm/leads/${leadId}/chats`);
}

export function getInboxChat(id: string): Promise<{ chat: InboxChat }> {
  return apiFetch<{ chat: InboxChat }>(`/api/crm/inbox/chats/${id}`);
}

/** "No answer needed": the customer's last word closed the exchange. */
export function settleInboxChat(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/crm/inbox/chats/${id}/settle`, json("POST", {}));
}

/** Whole minutes from an ISO time to now, never negative. */
export function minutesSince(iso: string, now: number = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}
