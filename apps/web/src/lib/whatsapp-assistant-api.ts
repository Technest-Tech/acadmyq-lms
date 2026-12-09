/**
 * مساعد واتساب (WhatsApp page) — the API client for /api/whatsapp-assistant. Opt-in per client
 * (`whatsapp.assistant`): every other academy answers 402 and the card never renders for it.
 *
 * Kept out of `api.ts` like `portal-groups-api.ts`.
 */
import { apiFetch } from "@/lib/api";

export interface AssistantMessage {
  id: string;
  kind: "DIGEST" | "REPLY" | "MANUAL" | "WELCOME";
  /** menu | summary | trials | statuses | unmarked */
  command: string;
  asked_by_name: string | null;
  asked_by_phone: string | null;
  status: "CLAIMED" | "SENT" | "FAILED";
  error: string | null;
  created_at: string;
}

export interface AssistantState {
  /** Null until the academy makes its group. */
  assistant: {
    /** A group made from the panel, or one private number that only receives the day's calendar. */
    mode: "GROUP" | "NUMBER";
    group_name: string | null;
    /** Digits with the country code, when the mode is NUMBER. */
    recipient_phone: string | null;
    invite_link: string | null;
    /** The hours of the daily summary, "HH:MM" on the academy's clock. */
    digest_times: string[];
    digest_lessons: boolean;
    digest_trials: boolean;
    /** Each lesson's outcome and the totals row in the calendar; off = who, with whom and when only. */
    digest_show_status: boolean;
    /** The short layout: one block per hour, a "[teacher],student" line per lesson. */
    digest_compact: boolean;
    replies_enabled: boolean;
    is_active: boolean;
  } | null;
  timezone: string;
  /** The list of requests exactly as the group reads it. */
  menu: string;
  replies_per_hour: number;
  messages: AssistantMessage[];
}

export type AssistantPatch = Partial<Pick<NonNullable<AssistantState["assistant"]>, "digest_times" | "digest_lessons" | "digest_trials" | "digest_show_status" | "digest_compact" | "replies_enabled" | "is_active">>;

export function getAssistant(): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant");
}

export function createAssistantGroup(body: { name: string; members: string[] }): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant/group", { method: "POST", body: JSON.stringify(body) });
}

export function linkAssistantNumber(phone: string): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant/number", { method: "POST", body: JSON.stringify({ phone }) });
}

export function updateAssistant(body: AssistantPatch): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant", { method: "PUT", body: JSON.stringify(body) });
}

export function sendAssistantSummaryNow(): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant/send-now", { method: "POST" });
}

export function unlinkAssistant(): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant", { method: "DELETE" });
}
