/**
 * Sales — the API client for /api/admin/sales (Super Admin, platform.manage): the platform's own
 * prospects, from the first WhatsApp message to a paying client. Kept out of `api.ts` like the other
 * feature modules.
 *
 * One lead = one person asking about the system. It carries a stage, the next follow-up date, a
 * timeline of what was said, and at most one trial account: a real academy built for that lead with
 * sample data, which they sign in to and try. Building one takes a minute or two on the queue, so a
 * trial is BUILDING first and the screen asks again until it is READY or FAILED.
 */
import { apiFetch, toQueryString, type DataTableQuery, type ListResult } from "@/lib/api";

/** The stages a lead moves through, in the order the screen shows them. */
export const SALES_STAGES = ["NEW", "QUALIFIED", "TRIAL", "QUOTED", "WON", "LOST"] as const;
export type SalesStage = (typeof SALES_STAGES)[number];

export const SALES_KINDS = ["QURAN", "COURSES", "NURSERY", "CUSTOM", "UNKNOWN"] as const;
export type SalesKind = (typeof SALES_KINDS)[number];

export const SALES_SOURCES = ["FACEBOOK_AD", "INSTAGRAM_AD", "WEBSITE", "REFERRAL", "OTHER"] as const;
export type SalesSource = (typeof SALES_SOURCES)[number];

/** Which sample academy a trial account is built as. */
export const SALES_TRIAL_KINDS = ["quran", "centre"] as const;
export type SalesTrialKind = (typeof SALES_TRIAL_KINDS)[number];

export type SalesTrialStatus = "BUILDING" | "READY" | "FAILED";

export interface SalesTrial {
  status: SalesTrialStatus;
  kind: SalesTrialKind;
  academy_id: string | null;
  academy_name: string;
  /** The sign-in address, the owner login and its password: all null until the build is READY. */
  url: string | null;
  email: string | null;
  password: string | null;
  expires_at: string | null;
  /** Null = the lead has never opened the account. */
  last_login_at: string | null;
  error: string | null;
}

export interface SalesLead {
  id: string;
  name: string;
  academy_name: string | null;
  phone: string | null;
  /** A WhatsApp/Instagram handle, for a contact who shows no number. */
  handle: string | null;
  source: SalesSource;
  kind: SalesKind;
  students_count: number | null;
  stage: SalesStage;
  /** The price we told them, in words. */
  offer: string | null;
  /** YYYY-MM-DD. */
  follow_up_on: string | null;
  /** The follow-up date is today or earlier and the lead is still open. */
  follow_up_due: boolean;
  last_contact_at: string | null;
  lost_reason: string | null;
  note: string | null;
  trial: SalesTrial | null;
  created_at: string;
  updated_at: string;
}

export type SalesEventKind = "NOTE" | "CONTACT" | "STAGE" | "TRIAL";

export interface SalesLeadEvent {
  id: string;
  kind: SalesEventKind;
  body: string;
  actor_name: string | null;
  created_at: string;
}

/** Counts over EVERY lead (not the visible page): one per stage, `total`, and follow-ups `due`. */
export type SalesCounts = Record<SalesStage | "total" | "due", number>;

export interface SalesLeadInput {
  name: string;
  academy_name?: string | null;
  phone?: string | null;
  handle?: string | null;
  source?: SalesSource;
  kind?: SalesKind;
  students_count?: number | null;
  stage?: SalesStage;
  offer?: string | null;
  follow_up_on?: string | null;
  note?: string | null;
}

export type SalesLeadPatch = Partial<SalesLeadInput> & { lost_reason?: string | null };

const BASE = "/api/admin/sales/leads";

export function listSalesLeads(
  q: DataTableQuery = {},
): Promise<ListResult<SalesLead> & { counts: SalesCounts }> {
  return apiFetch(`${BASE}${toQueryString(q)}`);
}

export function createSalesLead(input: SalesLeadInput): Promise<{ lead: SalesLead }> {
  return apiFetch(BASE, { method: "POST", body: JSON.stringify(input) });
}

export function getSalesLead(id: string): Promise<{ lead: SalesLead; events: SalesLeadEvent[] }> {
  return apiFetch(`${BASE}/${id}`);
}

export function updateSalesLead(
  id: string,
  patch: SalesLeadPatch,
): Promise<{ lead: SalesLead; counts: SalesCounts }> {
  return apiFetch(`${BASE}/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

/** Refused (422) while the lead still has a trial account: delete that first. */
export function deleteSalesLead(id: string): Promise<void> {
  return apiFetch(`${BASE}/${id}`, { method: "DELETE" });
}

/** A line on the lead's timeline. CONTACT also stamps "last contact". */
export function addSalesLeadEvent(
  id: string,
  input: { kind: "NOTE" | "CONTACT"; body: string },
): Promise<{ event: SalesLeadEvent; lead: SalesLead }> {
  return apiFetch(`${BASE}/${id}/events`, { method: "POST", body: JSON.stringify(input) });
}

/** Start building the lead's trial account. Answers at once with the trial BUILDING. */
export function openSalesTrial(
  id: string,
  input: { kind: SalesTrialKind; academy_name: string },
): Promise<{ lead: SalesLead }> {
  return apiFetch(`${BASE}/${id}/trial`, { method: "POST", body: JSON.stringify(input) });
}

/** Wipe the lead's trial account and everything in it. */
export function deleteSalesTrial(id: string): Promise<{ lead: SalesLead }> {
  return apiFetch(`${BASE}/${id}/trial`, { method: "DELETE" });
}
