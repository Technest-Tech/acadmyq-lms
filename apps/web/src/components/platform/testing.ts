import { vi } from "vitest";
import type { AccountPayload, AccountSummary, ClientDetail, FinanceClientRow, FinanceDealRow, LmsAcademyDetail, ModuleSubscription } from "@/lib/api";
import type {
  ClientDirectoryEntry,
  CompanyDesk,
  CompanyExpense,
  CompanyMember,
  CompanyTask,
  DemoBooking,
  DuesPayload,
  FinanceLedgerRow,
  LmsUsageRow,
  OpenDue,
  PaymentProof,
  SalesLead,
  SupportRequestRow,
} from "./types";
import type { WorkSources } from "./work";

/** Rows for the panel's tests: only what the panel reads is spelled out. Test-only. */

/** Noon in Cairo on the day every fixture is written around. */
export const NOW = new Date("2026-12-22T10:00:00Z");

export const client = (id: string, over: Partial<ClientDirectoryEntry> = {}): ClientDirectoryEntry =>
  ({ id, name: `Client ${id}`, client_type: "MANAGEMENT", profile: "QURAN", status: "ACTIVE", modules: [], account: null, ...over }) as ClientDirectoryEntry;

export const whatsappModule = (status: "ACTIVE" | "INACTIVE" = "ACTIVE") =>
  ({ module: "WHATSAPP", status }) as ClientDirectoryEntry["modules"][number];

export const due = (academyId: string | null, over: Partial<OpenDue> = {}): OpenDue =>
  ({
    id: `due-${academyId}`,
    client_id: `acc-${academyId}`,
    client_name: `Account ${academyId}`,
    academy_id: academyId,
    academy_name: academyId === null ? null : `Client ${academyId}`,
    service: "MANAGEMENT_SYSTEM",
    kind: "SUBSCRIPTION",
    currency: "EGP",
    amount_minor: 100_000,
    remaining_minor: 100_000,
    due_on: "2026-12-12",
    days_late: 10,
    ...over,
  }) as OpenDue;

export const proof = (academyId: string, over: Partial<PaymentProof> = {}): PaymentProof => ({
  id: `proof-${academyId}`,
  client_id: `acc-${academyId}`,
  client_name: `Account ${academyId}`,
  academy_id: academyId,
  academy_name: `Client ${academyId}`,
  method: "INSTAPAY",
  amount_minor: 100_000,
  currency: "EGP",
  note: null,
  status: "PENDING",
  reviewed_at: null,
  created_at: "2026-12-22T07:00:00+00:00",
  ...over,
});

export const dues = (over: Partial<DuesPayload> = {}): DuesPayload =>
  ({ today: "2026-12-22", totals: [], late: [], week: [], month: [], proofs: [], trials: [], unagreed: [], reminders: { enabled: true, ready: true, owner_digest: true }, ...over }) as DuesPayload;

export const ticket = (id: string, academyId: string, over: Partial<SupportRequestRow> = {}): SupportRequestRow =>
  ({
    id,
    title: `Request ${id}`,
    priority: "NORMAL",
    status: "NEW",
    unread: false,
    createdAt: "2026-12-22T08:00:00Z",
    academy: { id: academyId, name: `Client ${academyId}` },
    ...over,
  }) as SupportRequestRow;

export const lead = (id: string, over: Partial<SalesLead> = {}): SalesLead =>
  ({
    id,
    name: `Lead ${id}`,
    academy_name: null,
    phone: null,
    handle: null,
    source: "FACEBOOK_AD",
    kind: "QURAN",
    students_count: null,
    stage: "NEW",
    offer: null,
    follow_up_on: "2026-12-22",
    follow_up_due: true,
    last_contact_at: null,
    lost_reason: null,
    note: null,
    trial: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    ...over,
  }) satisfies SalesLead;

export const booking = (id: string, at: string, over: Partial<DemoBooking> = {}): DemoBooking =>
  ({
    id,
    at: new Date(at).getTime() / 1000,
    way: "MEETING",
    phone: "+201000000001",
    meeting_url: null,
    name: `Visitor ${id}`,
    product: "ACADEMY_MANAGEMENT",
    message: null,
    message_kind: null,
    message_status: null,
    message_delivered: null,
    ...over,
  }) satisfies DemoBooking;

export const usage = (academyId: string, mediaFailed: number): LmsUsageRow =>
  ({ academy_id: academyId, academy_name: `Client ${academyId}`, media_failed: mediaFailed }) as LmsUsageRow;

export const payment = (accountId: string, paidOn: string, minor: number, over: Partial<FinanceLedgerRow> = {}): FinanceLedgerRow =>
  ({ id: `${accountId}-${paidOn}-${minor}`, client_id: accountId, paid_on: paidOn, amount_minor: minor, currency: "EGP", service: "MANAGEMENT_SYSTEM", ...over }) as FinanceLedgerRow;

export const trouble = (academyId: string, code: string, severity: "CRIT" | "WARN", params: Record<string, unknown> = {}) => ({
  id: academyId,
  name: `Client ${academyId}`,
  items: [{ code, severity, params }],
});

export const attention = (...clients: ReturnType<typeof trouble>[]) =>
  ({ clients, counts: { clients: clients.length, crit: 0, warn: 0 }, checked_at: "" }) as unknown as WorkSources["attention"];

export const health = (...problems: Array<{ code: string; severity: string; params?: Record<string, unknown> }>) =>
  ({ problems: problems.map((p) => ({ params: {}, ...p })) }) as unknown as WorkSources["health"];

/** The company's own desk, with nothing in it: one person, no costs, no tasks. */
export const company = (over: Partial<CompanyDesk> = {}): CompanyDesk => ({
  today: "2026-12-22",
  team_mode: false,
  trial_days: 5,
  task_alerts: true,
  members: [],
  salaries: [],
  expenses: [],
  client_costs: [],
  tasks: [],
  marks: [],
  guides: [],
  ...over,
});

/** Something the company paid for, once, on a day of this month. */
export const expense = (id: string, minor: number, over: Partial<CompanyExpense> = {}): CompanyExpense => ({
  id,
  title: `Expense ${id}`,
  scope: null,
  category: "VARIABLE",
  amount_minor: minor,
  spent_on: "2026-12-10",
  ended_on: null,
  leads_count: null,
  customers_count: null,
  created_by_name: null,
  ...over,
});

export const member = (id: string, over: Partial<CompanyMember> = {}): CompanyMember => ({ id, name: `Member ${id}`, role: "SUPPORT", salary_minor: 700_000, active: true, ...over });

export const task = (id: string, over: Partial<CompanyTask> = {}): CompanyTask => ({
  id,
  title: `Task ${id}`,
  scope: null,
  client_id: null,
  client_name: null,
  due_on: "2026-12-22",
  member_id: null,
  created_by_name: null,
  done_at: null,
  ...over,
});

export const sources = (over: Partial<WorkSources> = {}): WorkSources => ({
  clients: [],
  attention: null,
  health: null,
  dues: null,
  tickets: [],
  leads: [],
  bookings: [],
  lms: [],
  company: null,
  ...over,
});

/** A module of `@/lib/*-api` with everything that would go to the server replaced; the test says what each answers. */
export const offline = <T extends object>(actual: T): T =>
  Object.fromEntries(
    Object.entries(actual).map(([name, value]) => [
      name,
      typeof value === "function" && /apiFetch|fetch\(|send\(|ratesAt|getCompany/.test(String(value))
        ? vi.fn(async () => {
            throw new Error(`${name} has no answer in this test`);
          })
        : value,
    ]),
  ) as T;

/** jsdom has <dialog> but not its methods. */
export function withDialogs() {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
}

/** An account as the money book lists it, and one line of its agreement. `academyId` null = a client off the platform. */
export const payer = (id: string, academyId: string | null, over: Partial<FinanceClientRow> = {}): FinanceClientRow =>
  ({
    id,
    name: `Account ${id}`,
    academy_id: academyId,
    academy_name: academyId === null ? null : `Client ${academyId}`,
    phone: null,
    email: null,
    notes: null,
    plan: "MONTHLY",
    received: {},
    outstanding: {},
    overdue: {},
    has_overdue: false,
    next_due_on: null,
    rec_deal_id: null,
    rec_amount_minor: null,
    rec_currency: null,
    rec_service: null,
    created_at: "2026-01-01T00:00:00Z",
    ...over,
  }) as FinanceClientRow;

export const line = (id: string, accountId: string, minor: number, over: Partial<FinanceDealRow> = {}): FinanceDealRow =>
  ({
    id,
    client_id: accountId,
    client_name: `Account ${accountId}`,
    title: `Line ${id}`,
    service: "MANAGEMENT_SYSTEM",
    kind: "SUBSCRIPTION",
    billing_interval: "MONTHLY",
    currency: "EGP",
    amount_minor: minor,
    list_amount_minor: null,
    status: "ACTIVE",
    started_on: "2026-01-01",
    ends_on: null,
    notes: null,
    paid_minor: 0,
    outstanding_minor: 0,
    overdue_minor: 0,
    next_due_on: null,
    next_due_minor: 0,
    last_paid_on: null,
    installments_count: 1,
    installments_paid: 0,
    ...over,
  }) as FinanceDealRow;

/** What a client pays, as the lists carry it: 1,000 a month, nothing late. */
export const account = (over: Partial<AccountSummary> = {}): AccountSummary => ({
  id: "acc-c1",
  plan: "MONTHLY",
  pay_token: "tok",
  recurring: { deal_id: "d1", amount_minor: 100_000, list_amount_minor: null, interval: "MONTHLY", currency: "EGP" },
  next_due_on: "2027-01-10",
  next_due_minor: 100_000,
  next_due_currency: "EGP",
  has_overdue: false,
  overdue: {},
  outstanding: {},
  pending_proofs: 0,
  active_deals: 1,
  ...over,
});

export const service = (over: Partial<ModuleSubscription> = {}): ModuleSubscription => ({
  id: `sub-${over.module ?? "MANAGEMENT"}`,
  module: "MANAGEMENT",
  status: "ACTIVE",
  is_trial: false,
  trial_start: null,
  trial_end: null,
  activated_at: "2026-01-01T00:00:00Z",
  current_period_start: null,
  current_period_end: null,
  billing_interval: "MONTHLY",
  base_price_minor: 100_000,
  addons_price_minor: 0,
  total_cost_minor: 100_000,
  currency: "EGP",
  overrides: null,
  plan_id: null,
  ...over,
});

/** One client as its own page reads it: a school that pays monthly and signed in today. */
export const detail = (over: Partial<Omit<ClientDetail, "client">> & { client?: Partial<ClientDetail["client"]> } = {}): ClientDetail => ({
  profile: "QURAN",
  account: account(),
  catalog: {
    clientType: "MANAGEMENT",
    allowedModules: ["MANAGEMENT", "VIDEO", "WHATSAPP"],
    modules: {
      MANAGEMENT: {
        capabilities: { invoicing: "Invoicing", certificates: "Certificates", accounting: "Accounting" },
        limits: { maxStudents: "Max students" },
        opt_in: ["accounting"],
      },
    },
  },
  modules: [service()],
  addOns: [],
  ...over,
  summary: {
    owner: { id: "u1", full_name: "Omar Salem", email: "o@bright.test", phone: "+20 100 123 4567", is_active: true },
    student_count: 120,
    teacher_count: 8,
    usage: { last_login_at: NOW.toISOString(), lessons_this_month: 64 },
    ...over.summary,
  },
  client: {
    id: "c1",
    name: "Bright Steps",
    client_type: "MANAGEMENT",
    status: "ACTIVE",
    suspended_at: null,
    suspended_reason: null,
    plan_id: null,
    default_currency: "EGP",
    timezone: "Africa/Cairo",
    invoice_grouping: "PER_GUARDIAN",
    billing_day: 1,
    brand_display_name: null,
    brand_logo_url: null,
    subdomain: "bright",
    created_at: "2026-03-01T00:00:00Z",
    ...over.client,
  },
});

/** Its account, opened: one running line with one due, and one payment. */
export const book = (over: Partial<AccountPayload> = {}): AccountPayload =>
  ({
    account: { id: "acc-c1", name: "Bright Steps", phone: "+201001234567", plan: "MONTHLY", received: { EGP: 300_000 } },
    deals: [
      {
        id: "d1",
        title: "Monthly plan",
        service: "MANAGEMENT_SYSTEM",
        kind: "SUBSCRIPTION",
        billing_interval: "MONTHLY",
        amount_minor: 100_000,
        list_amount_minor: null,
        currency: "EGP",
        status: "ACTIVE",
        outstanding_minor: 100_000,
        ends_on: null,
        schedule: [{ id: "i1", deal_id: "d1", seq: 1, due_on: "2026-12-10", amount_minor: 100_000, paid_minor: 0, remaining_minor: 100_000, status: "OVERDUE" }],
      },
    ],
    payments: [{ ...payment("acc-c1", "2026-11-10", 100_000), deal_title: "Monthly plan", method: "INSTAPAY", reference: "TRX-1", note: null, created_at: "2026-11-10T09:00:00Z" }],
    submissions: [],
    pay_url: "https://pay.test/tok",
    ...over,
  }) as unknown as AccountPayload;

type Courses = LmsAcademyDetail;
/** Its course platform: 2 GB of 5, 20 learners who may sign in, 3 courses on sale. */
export const coursePlatform = (over: Partial<Omit<Courses, "academy">> & { academy?: Partial<Courses["academy"]> } = {}): Courses =>
  ({
    subscription: null,
    stats: {
      courses_total: 4,
      courses_published: 3,
      courses_draft: 1,
      lessons: 40,
      learners: 25,
      active_learners: 20,
      enrollments: 30,
      active_enrollments: 28,
      codes: 50,
      active_codes: 20,
      redeemed_codes: 30,
      storage_bytes: 2 * 1024 ** 3,
      media_processing: 0,
      media_failed: 0,
      certificates: 5,
      quiz_attempts: 12,
      completed_lessons: 90,
    },
    courses: [],
    learners: [],
    recent_enrollments: [],
    site: { subdomain: "bright", url: "https://bright.test", root_domain: "test", configured: true },
    ...over,
    academy: { id: "c1", name: "Bright Steps", lms_status: "ACTIVE", lms_enabled: true, lms_limits: { maxStorageGb: 5 }, lms_overrides: { maxStorageGb: 5 }, ...over.academy },
  }) as Courses;
