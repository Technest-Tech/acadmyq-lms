/**
 * المساعد الذكي — the API client for /api/assistant (the panel's question box) and for the
 * platform's side of it under /api/admin (which model answers a client, its monthly ceiling, and
 * what the month has cost so far). Kept out of `api.ts` like the other feature modules.
 *
 * The academy never sees money here: `used_percent` is the share of its month that is gone. The
 * dollars exist only on the Super Admin's card.
 */
import { apiFetch } from "@/lib/api";

/** ok = answering as usual · saving = near the ceiling, a cheaper model answers · capped = nothing is answered until next month. */
export type AssistantState = "ok" | "saving" | "capped";

export interface AssistantStanding {
  state: AssistantState;
  used_percent: number;
}

export interface AssistantConversation {
  id: string;
  /** The first question asked in it. */
  title: string;
  questions: number;
  last_at: string;
}

export interface AssistantHome {
  standing: AssistantStanding;
  conversations: AssistantConversation[];
}

export interface AssistantTurn {
  id: string;
  question: string;
  answer: string | null;
  status: "ANSWERED" | "FAILED" | "REFUSED";
  /** The look-ups it was answered from ("bills", "lessons", …). */
  sources?: string[];
  created_at: string;
}

export type AskStatus = "answered" | "capped" | "rate_limited" | "refused" | "failed";

export interface AskResult {
  status: AskStatus;
  answer: string | null;
  error: string | null;
  conversation_id: string;
  turn_id: string | null;
  sources?: string[];
  standing: AssistantStanding;
}

export const ASSISTANT_QUESTION_MAX = 1000;

export function getAssistant(): Promise<AssistantHome> {
  return apiFetch<AssistantHome>("/api/assistant");
}

export function getAssistantConversation(id: string): Promise<{ id: string; turns: AssistantTurn[] }> {
  return apiFetch<{ id: string; turns: AssistantTurn[] }>(`/api/assistant/conversations/${id}`);
}

export function askAssistant(question: string, conversationId: string | null): Promise<AskResult> {
  return apiFetch<AskResult>("/api/assistant/ask", {
    method: "POST",
    body: JSON.stringify({ question, conversation_id: conversationId }),
  });
}

// ── Super Admin: one client's assistant ───────────────────────────────────────

export type AiOnCap = "downgrade" | "stop";

export interface ClientAiModel {
  id: string;
  label: string;
  /** Dollars per million tokens in / out: what makes one model dearer than another. */
  input: number;
  output: number;
}

export interface ClientAi {
  /** Is `ai.assistant` switched on for this client (the Features card decides). */
  enabled: boolean;
  settings: { model: string; cap_cents: number; on_cap: AiOnCap };
  models: ClientAiModel[];
  downgrade_at_percent: number;
  month: {
    label: string;
    state: AssistantState;
    answering_model: string;
    /** Millionths of a dollar. */
    spent_micros: number;
    cap_micros: number;
    questions: number;
    people: number;
    calls: number;
  };
}

export function getClientAi(clientId: string): Promise<ClientAi> {
  return apiFetch<ClientAi>(`/api/admin/clients/${clientId}/ai`);
}

export function saveClientAi(
  clientId: string,
  input: { model: string; monthly_cap_cents: number; on_cap: AiOnCap },
): Promise<ClientAi> {
  return apiFetch<ClientAi>(`/api/admin/clients/${clientId}/ai`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

// ── Super Admin: his own assistant, about the company and the system ─────────────────────────

export interface PlatformAskResult {
  /** deep_capped: what is left of the month is kept for quick questions. */
  status: Exclude<AskStatus, "rate_limited"> | "deep_capped";
  answer: string | null;
  conversation_id: string;
}

export const PLATFORM_QUESTION_MAX = 4000;

/** `deep`: a dearer model that reads more before it answers. It can take over a minute. */
export function askPlatformAssistant(question: string, conversationId: string | null, deep: boolean): Promise<PlatformAskResult> {
  return apiFetch<PlatformAskResult>("/api/admin/assistant/ask", {
    method: "POST",
    body: JSON.stringify({ question, conversation_id: conversationId, deep }),
  });
}

/** Millionths of a dollar as "$1.23"; under ten cents keeps three decimals so a real cost never reads as zero. */
export function formatUsdMicros(micros: number): string {
  const dollars = micros / 1_000_000;
  if (dollars === 0) return "$0";
  return `$${dollars.toFixed(dollars < 0.1 ? 3 : 2)}`;
}
