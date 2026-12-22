import type {
  ClientDirectoryEntry,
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
  ({ today: "2026-12-22", totals: [], late: [], week: [], month: [], proofs: [], trials: [], ...over }) as DuesPayload;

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
  ({ id, name: `Lead ${id}`, academy_name: null, kind: "QURAN", follow_up_on: "2026-12-22", follow_up_due: true, ...over }) as SalesLead;

export const booking = (id: string, at: string, over: Partial<DemoBooking> = {}): DemoBooking =>
  ({ id, at: new Date(at).getTime() / 1000, name: `Visitor ${id}`, product: "QURAN_ACADEMY", ...over }) as DemoBooking;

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

export const sources = (over: Partial<WorkSources> = {}): WorkSources => ({
  clients: [],
  attention: null,
  health: null,
  dues: null,
  tickets: [],
  leads: [],
  bookings: [],
  lms: [],
  ...over,
});
