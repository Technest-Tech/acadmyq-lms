/**
 * The company's own desk: the API client for /api/admin/company (Super Admin, platform.manage). Our
 * people and salaries, what we spend, what each client costs to run, tasks written by hand, what was put
 * off or handed over, and the how-to notes. Kept out of `api.ts` like the other feature modules.
 *
 * It is one small document: every write answers with the whole of it, so a page replaces what it holds.
 * Its money is EGP, in piastres.
 */
import { apiFetch, updatePlatformSettings } from "@/lib/api";
import { ratesAt } from "@/lib/dashboard-money";

export const COMPANY_SCOPES = ["quran", "centre", "courses", "whatsapp"] as const;
export type CompanyScope = (typeof COMPANY_SCOPES)[number];

export const COMPANY_ROLES = ["FINANCE", "SUPPORT", "SALES", "OPERATIONS"] as const;
export type CompanyRole = (typeof COMPANY_ROLES)[number];

export type ExpenseCategory = "FIXED" | "VARIABLE" | "MARKETING";

export interface CompanyMember {
  id: string;
  name: string;
  role: CompanyRole;
  salary_minor: number;
  active: boolean;
}

export interface CompanySalary {
  id: string;
  member_id: string;
  /** The first day of the month it pays for. */
  month: string;
  amount_minor: number;
  paid_at: string;
  paid_by_name: string | null;
}

export interface CompanyExpense {
  id: string;
  title: string;
  /** Null = the whole company's. */
  scope: CompanyScope | null;
  category: ExpenseCategory;
  amount_minor: number;
  spent_on: string;
  /** A FIXED one counts every month from `spent_on` until this month, which it no longer counts in. */
  ended_on: string | null;
  /** What a campaign brought; null on anything else. */
  leads_count: number | null;
  customers_count: number | null;
  created_by_name: string | null;
}

export interface CompanyTask {
  id: string;
  title: string;
  scope: CompanyScope | null;
  client_id: string | null;
  client_name: string | null;
  due_on: string;
  /** Null = the owner's own. */
  member_id: string | null;
  created_by_name: string | null;
  done_at: string | null;
}

/** What was decided about one item of today's list, by the item's own id (`ticket:…`, `lead:…`). */
export interface WorkMark {
  item: string;
  put_off_to: string | null;
  reason: string | null;
  member_id: string | null;
}

export interface CompanyGuide {
  id: string;
  title: string;
  body: string;
}

export interface CompanyDesk {
  /** The desk's day, on Cairo's clock. */
  today: string;
  /** Off = one person runs everything: nothing is handed over and salaries are left out of the costs. */
  team_mode: boolean;
  /** How many days the panel offers when it starts a trial. */
  trial_days: number;
  /** Off = the bell is not lit by work nobody has looked at yet. */
  task_alerts: boolean;
  members: CompanyMember[];
  salaries: CompanySalary[];
  expenses: CompanyExpense[];
  client_costs: { client_id: string; monthly_minor: number }[];
  tasks: CompanyTask[];
  marks: WorkMark[];
  guides: CompanyGuide[];
}

const BASE = "/api/admin/company";
const send = (method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) =>
  apiFetch<CompanyDesk>(`${BASE}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const getCompany = () => apiFetch<CompanyDesk>(BASE);
/** What one unit of each currency is worth in EGP today; null when nobody can tell. */
export const getCompanyRates = () => ratesAt(`${BASE}/rates`);

export const addMember = (member: { name: string; role: CompanyRole; salary_minor: number }) => send("POST", "/members", member);
export const changeMember = (id: string, change: Partial<Omit<CompanyMember, "id">>) => send("PATCH", `/members/${id}`, change);
/** `month` is YYYY-MM. */
export const paySalary = (memberId: string, month: string) => send("POST", `/members/${memberId}/salaries`, { month });
export const undoSalary = (id: string) => send("DELETE", `/salaries/${id}`);

export interface ExpenseInput {
  title: string;
  scope: CompanyScope | null;
  category: ExpenseCategory;
  amount_minor: number;
  spent_on: string;
  leads_count?: number;
  customers_count?: number;
}
export const addExpense = (expense: ExpenseInput) => send("POST", "/expenses", expense);
/** `month` (YYYY-MM) is the month being looked at: a fixed cost stops from it and keeps the ones before. */
export const removeExpense = (id: string, month: string, reason: string) => send("POST", `/expenses/${id}/remove`, { month, reason });
export const setClientCost = (clientId: string, monthlyMinor: number | null) =>
  send("PUT", `/client-costs/${clientId}`, { monthly_minor: monthlyMinor });

export const addTask = (task: { title: string; scope: CompanyScope | null; due_on: string; member_id?: string | null; client_ids?: string[] }) =>
  send("POST", "/tasks", task);
export const finishTask = (id: string, done: boolean) => send("PATCH", `/tasks/${id}`, { done });
export const markWork = (mark: { item: string; put_off_to?: string | null; reason?: string | null; member_id?: string | null }) =>
  send("PUT", "/marks", mark);

export const addGuide = (guide: { title: string; body: string }) => send("POST", "/guides", guide);
export const changeGuide = (id: string, guide: { title: string; body: string }) => send("PUT", `/guides/${id}`, guide);
export const removeGuide = (id: string) => send("DELETE", `/guides/${id}`);

/** Working alone or as a team is one of the platform's settings. */
export const setTeamMode = (on: boolean) => updatePlatformSettings({ team_mode: on }).then(getCompany);
