import { apiFetch } from "@/lib/api";

/**
 * The break between two terms (`term_break`, opt-in — Lingo 2026-12-12). The office types the
 * term's last day of work and the day work resumes; between them no lesson is generated and no new
 * month is charged, and a month the term's end cuts short is charged for its lessons before it only.
 * The rule is the API's (App\Services\TermBreak); this is its client.
 */

export interface TermBreakCounts {
  group_lessons: number;
  sessions: number;
}

export interface TermBreak {
  id: string;
  name: string;
  /** YYYY-MM-DD in the academy's own calendar: the last day of work. */
  term_ends_on: string;
  /** YYYY-MM-DD: the first day of work again. */
  resumes_on: string;
  /** UPCOMING through the term's last day, STOPPED from the day after. */
  state: "UPCOMING" | "STOPPED";
  /** What stands cancelled in its days. */
  cancelled: TermBreakCounts;
  /** Running groups whose own end date falls before the resume day: they do not come back alone. */
  groups_ending: number;
}

export interface TermBreakDates {
  term_ends_on: string;
  resumes_on: string;
}

/** Told to whoever shows the break (the notice across the panel) that it was set, moved or removed. */
export const TERM_BREAK_CHANGED = "term-break-changed";

/** The break whose resume day has not come, or null. */
export function getTermBreak(): Promise<{ term_break: TermBreak | null }> {
  return apiFetch("/api/term-break");
}

/** What these two dates would cancel — the confirm step's numbers. */
export function previewTermBreak(dates: TermBreakDates): Promise<TermBreakCounts & { groups_ending: number }> {
  const params = new URLSearchParams({ term_ends_on: dates.term_ends_on, resumes_on: dates.resumes_on });
  return apiFetch(`/api/term-break/preview?${params.toString()}`);
}

/** Set the break, or move the current one to these dates. */
export function setTermBreak(dates: TermBreakDates): Promise<{ term_break: TermBreak | null; cancelled: TermBreakCounts; restored: TermBreakCounts }> {
  return apiFetch("/api/term-break", { method: "PUT", body: JSON.stringify(dates) });
}

/** Remove the current break: work resumes now. */
export function removeTermBreak(): Promise<{ ok: boolean; restored: TermBreakCounts }> {
  return apiFetch("/api/term-break", { method: "DELETE" });
}
