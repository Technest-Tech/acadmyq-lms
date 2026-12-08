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
    group_name: string;
    invite_link: string | null;
    /** The hours of the daily summary, "HH:MM" on the academy's clock. */
    digest_times: string[];
    digest_lessons: boolean;
    digest_trials: boolean;
    replies_enabled: boolean;
    is_active: boolean;
  } | null;
  timezone: string;
  /** The list of requests exactly as the group reads it. */
  menu: string;
  replies_per_hour: number;
  messages: AssistantMessage[];
}

export type AssistantPatch = Partial<Pick<NonNullable<AssistantState["assistant"]>, "digest_times" | "digest_lessons" | "digest_trials" | "replies_enabled" | "is_active">>;

export function getAssistant(): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant");
}

export function createAssistantGroup(body: { name: string; members: string[] }): Promise<AssistantState> {
  return apiFetch("/api/whatsapp-assistant/group", { method: "POST", body: JSON.stringify(body) });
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
