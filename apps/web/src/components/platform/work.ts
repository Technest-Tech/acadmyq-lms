import { clientTabHref, clientViewHref, type ClientTab } from "@/components/clients/client-summary";
import type { PayerFacts } from "@/components/finance/client-payment-modal";
import { accountHref } from "@/components/finance/account-format";
import { belongsTo, homeScope, LEAD_SCOPE, moneyScope, type Scope } from "./scope";
import type {
  AttentionCode,
  AttentionItem,
  ClientAttention,
  ClientDirectoryEntry,
  CompanyDesk,
  DemoBooking,
  DuesPayload,
  FinanceLedgerRow,
  HealthProblem,
  LmsUsageRow,
  OpenDue,
  PaymentProof,
  SalesLead,
  SupportRequestRow,
  SystemHealth,
} from "./types";

/**
 * «شغل اليوم»: one list of everything that is waiting on the owner today, built from what the other
 * sections already know, with the tasks written by hand. An item exists while the fact behind it does, and
 * leaves the list by itself once the bill is paid, the ticket closed or the number linked again. Only two
 * things about it are stored, both by its id: the day it was put off to, and who it was given to.
 */

/** أقسام: who would do it. The order is the one the department filter lists them in. */
export const WORK_DEPTS = ["products", "support", "subscriptions", "operations", "accounts", "sales", "own"] as const;
export type WorkDept = (typeof WORK_DEPTS)[number];

/**
 * Every kind of work, MOST HARMFUL FIRST: this order is the ranking. Urgent items always come before the
 * rest; inside each half a kind higher in this list comes first. The whole system being down hurts every
 * client; then lessons that stopped, messages parents are not getting, uploads refused, a client asking
 * for help now, a client whose trial ran out. Money that is late costs us but nobody's day stops for it,
 * and lessons a client's own staff did not mark are the client's to mark, so those two close the urgent ones.
 */
export const WORK_KINDS = {
  system: "operations",
  lessons_stopped: "operations",
  whatsapp_disconnected: "products",
  whatsapp_failing: "products",
  storage_full: "products",
  ticket: "support",
  trial_ended: "subscriptions",
  dues_late: "accounts",
  overdue_lessons: "operations",
  proof: "accounts",
  booking: "sales",
  trial_ending: "subscriptions",
  renewal: "subscriptions",
  due_soon: "accounts",
  lms_period_ended: "subscriptions",
  lead: "sales",
  task: "own",
  media_failed: "products",
  storage_near: "products",
  never_signed_in: "support",
  inactive: "support",
} as const satisfies Record<string, WorkDept>;
export type WorkKind = keyof typeof WORK_KINDS;

const HARM = new Map(Object.keys(WORK_KINDS).map((kind, i) => [kind as WorkKind, i]));

export interface MoneyLine {
  currency: string;
  minor: number;
}

export interface WorkItem {
  id: string;
  kind: WorkKind;
  dept: WorkDept;
  urgent: boolean;
  /** Between two items of one kind, the bigger comes first (days late, lessons unmarked, hours waiting). */
  weight: number;
  /** Whose it is; null = the system's own. */
  name: string | null;
  /** The platform client's file, when there is one. */
  clientId: string | null;
  /** Where its action opens; null when it is done here, in a dialog. */
  href: string | null;
  /** The numbers its title is written from. */
  count?: number;
  money?: MoneyLine[];
  title?: string;
  at?: number;
  problem?: HealthProblem;
  proof?: PaymentProof;
  payer?: PayerFacts;
  /** Who it was given to; null = the owner's own. */
  memberId: string | null;
  /** Put off to this day, and why; null = waiting today. */
  until: string | null;
  why: string | null;
}

export interface WorkSources {
  clients: ClientDirectoryEntry[];
  attention: ClientAttention | null;
  health: SystemHealth | null;
  dues: DuesPayload | null;
  tickets: SupportRequestRow[];
  leads: SalesLead[];
  bookings: DemoBooking[];
  lms: LmsUsageRow[];
  company: CompanyDesk | null;
}

/** Where each of the server's client problems is put right. `bills_overdue` is not here: the dues say it. */
const ATTENTION: Partial<Record<AttentionCode, { kind: WorkKind; tab: ClientTab | "tools"; count?: string }>> = {
  whatsapp_disconnected: { kind: "whatsapp_disconnected", tab: "services" },
  whatsapp_failing: { kind: "whatsapp_failing", tab: "services", count: "failed" },
  lessons_stopped: { kind: "lessons_stopped", tab: "tools" },
  overdue_lessons: { kind: "overdue_lessons", tab: "overview", count: "count" },
  trial_ended: { kind: "trial_ended", tab: "subscription", count: "days" },
  trial_ending: { kind: "trial_ending", tab: "subscription", count: "days" },
  storage_full: { kind: "storage_full", tab: "services" },
  storage_near: { kind: "storage_near", tab: "services", count: "percent" },
  lms_period_ended: { kind: "lms_period_ended", tab: "subscription", count: "days" },
  inactive: { kind: "inactive", tab: "overview", count: "days" },
  never_signed_in: { kind: "never_signed_in", tab: "overview", count: "days" },
};

/** Said again here only when the date is this close; further ones are the subscriptions page's. */
const SOON_DAYS = 2;

/** Demo bookings are worked on Cairo's day, like the sales desk's follow-ups. */
const DESK_TZ = "Africa/Cairo";
const deskDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: DESK_TZ }).format(at);

const byId = (clients: ClientDirectoryEntry[]) => new Map(clients.map((c) => [c.id, c]));

/** Sum by currency, the biggest first. */
export function sumMoney(rows: Array<{ currency: string; minor: number }>): MoneyLine[] {
  const sums = new Map<string, number>();
  for (const row of rows) sums.set(row.currency, (sums.get(row.currency) ?? 0) + row.minor);
  return [...sums].map(([currency, minor]) => ({ currency, minor })).filter((m) => m.minor > 0).sort((a, b) => b.minor - a.minor);
}

/** The dues of one bucket that count in this scope. */
export function duesIn(rows: OpenDue[], clients: ClientDirectoryEntry[], scope: Scope): OpenDue[] {
  if (scope === "all") return rows;
  const index = byId(clients);
  return rows.filter((d) => moneyScope(d, d.academy_id === null ? undefined : index.get(d.academy_id)) === scope);
}

function groupByClient(rows: OpenDue[]): OpenDue[][] {
  const groups = new Map<string, OpenDue[]>();
  for (const row of rows) groups.set(row.client_id, [...(groups.get(row.client_id) ?? []), row]);
  return [...groups.values()];
}

/** What the "money received" dialog needs, from a client's own dues. */
export function payerOf(rows: readonly OpenDue[]): PayerFacts {
  const oldest = rows.reduce((a, b) => (b.days_late > a.days_late ? b : a));
  const sums = (list: readonly OpenDue[]) =>
    Object.fromEntries(sumMoney(list.map((d) => ({ currency: d.currency, minor: d.remaining_minor }))).map((m) => [m.currency, m.minor]));
  return {
    id: oldest.client_id,
    name: oldest.academy_name ?? oldest.client_name,
    academy_name: null,
    overdue: sums(rows.filter((d) => d.days_late > 0)),
    outstanding: sums(rows),
    has_overdue: oldest.days_late > 0,
    next_due_on: oldest.due_on,
    next_due_minor: oldest.remaining_minor,
    next_due_currency: oldest.currency,
    rec_currency: null,
  };
}

/** Everything waiting in this scope today, in the order it should be done. */
export function buildWork(sources: WorkSources, scope: Scope, now: Date): WorkItem[] {
  return allWork(sources, scope, now).filter((item) => item.until === null);
}

/** The same with what was put off, which carries the day it comes back on. */
export function allWork(sources: WorkSources, scope: Scope, now: Date): WorkItem[] {
  const { clients, attention, health, dues, tickets, leads, bookings, lms, company } = sources;
  const day = deskDay(now);
  const marks = new Map((company?.marks ?? []).map((mark) => [mark.item, mark]));
  const index = byId(clients);
  const items: WorkItem[] = [];
  const add = (item: Omit<WorkItem, "dept" | "memberId" | "until" | "why">, written?: { memberId: string | null; dueOn: string }) => {
    const mark = marks.get(item.id);
    // What is written on the item itself (a task's own day and person) stands until it is moved here.
    const until = mark?.put_off_to ?? written?.dueOn ?? null;
    const later = until !== null && until > day;
    items.push({
      ...item,
      dept: WORK_KINDS[item.kind],
      memberId: mark?.member_id ?? written?.memberId ?? null,
      until: later ? until : null,
      why: later ? (mark?.reason ?? null) : null,
    });
  };

  /** A client the directory does not list (deleted since) still counts for the whole company. */
  const inScope = (clientId: string | null, whatsapp = false): boolean => {
    if (scope === "all") return true;
    const client = clientId === null ? undefined : index.get(clientId);
    if (client === undefined) return false;
    return homeScope(client) === scope || (whatsapp && belongsTo(client, scope));
  };

  // ── The machine itself. The gateway is WhatsApp's; the rest is everyone's.
  for (const problem of health?.problems ?? []) {
    if (scope !== "all" && !(scope === "whatsapp" && problem.code === "gateway_down")) continue;
    add({
      id: `system:${problem.code}:${String(problem.params.task ?? "")}`,
      kind: "system",
      urgent: problem.severity === "CRIT",
      weight: 0,
      name: null,
      clientId: null,
      href: "/admin/health?tab=system",
      problem,
    });
  }

  // ── What the server found wrong with each client, on the server's own word for how bad it is.
  for (const client of attention?.clients ?? []) {
    for (const item of client.items) {
      const rule = ATTENTION[item.code];
      if (rule === undefined || !inScope(client.id, item.code.startsWith("whatsapp_"))) continue;
      const count = numberParam(item, rule.count);
      add({
        id: `${rule.kind}:${client.id}`,
        kind: rule.kind,
        urgent: item.severity === "CRIT",
        // A trial ending tomorrow comes before one ending in three days.
        weight: rule.kind === "trial_ending" ? -(count ?? 0) : (count ?? 0),
        name: client.name,
        clientId: client.id,
        href: rule.tab === "tools" ? clientViewHref(client.id, "tools") : clientTabHref(client.id, rule.tab),
        count,
      });
    }
  }
  for (const row of lms) {
    if (row.media_failed <= 0 || !inScope(row.academy_id)) continue;
    add({
      id: `media_failed:${row.academy_id}`,
      kind: "media_failed",
      urgent: false,
      weight: row.media_failed,
      name: row.academy_name,
      clientId: row.academy_id,
      href: clientTabHref(row.academy_id, "courses"),
      count: row.media_failed,
    });
  }

  // ── Money: proofs waiting for a yes or no, then what is late, then what falls due now.
  const proofs = (dues?.proofs ?? []).filter((p) => inScope(p.academy_id));
  const proving = new Set((dues?.proofs ?? []).map((p) => p.client_id));
  for (const proof of proofs) {
    add({
      id: `proof:${proof.id}`,
      kind: "proof",
      urgent: false,
      weight: hoursSince(proof.created_at, now),
      name: proof.academy_name ?? proof.client_name,
      clientId: proof.academy_id,
      href: null,
      money: proof.amount_minor ? [{ currency: proof.currency, minor: proof.amount_minor }] : undefined,
      proof,
    });
  }
  // A client whose transfer is waiting to be looked at has paid as far as it knows: do not chase it.
  for (const rows of groupByClient(duesIn(dues?.late ?? [], clients, scope).filter((d) => !proving.has(d.client_id)))) {
    const payer = payerOf(rows);
    add({
      id: `dues_late:${payer.id}`,
      kind: "dues_late",
      urgent: true,
      weight: Math.max(...rows.map((d) => d.days_late)),
      name: payer.name,
      clientId: rows[0]?.academy_id ?? null,
      href: null,
      count: Math.max(...rows.map((d) => d.days_late)),
      money: sumMoney(rows.map((d) => ({ currency: d.currency, minor: d.remaining_minor }))),
      payer,
    });
  }
  const soon = duesIn(dues?.week ?? [], clients, scope).filter((d) => d.days_late >= -SOON_DAYS && !proving.has(d.client_id));
  for (const kind of ["SUBSCRIPTION", "ONE_TIME"] as const) {
    for (const rows of groupByClient(soon.filter((d) => d.kind === kind))) {
      const first = rows.reduce((a, b) => (b.days_late > a.days_late ? b : a));
      add({
        id: `soon:${kind}:${first.client_id}`,
        kind: kind === "SUBSCRIPTION" ? "renewal" : "due_soon",
        urgent: false,
        weight: first.days_late,
        name: first.academy_name ?? first.client_name,
        clientId: first.academy_id,
        href: accountHref({ id: first.client_id, academy_id: first.academy_id }),
        count: Math.abs(first.days_late),
        money: sumMoney(rows.map((d) => ({ currency: d.currency, minor: d.remaining_minor }))),
      });
    }
  }

  // ── Support. A request waiting for the CLIENT's answer is not our work until they write.
  for (const ticket of tickets) {
    if ((ticket.status === "WAITING" && !ticket.unread) || !inScope(ticket.academy?.id ?? null)) continue;
    add({
      id: `ticket:${ticket.id}`,
      kind: "ticket",
      urgent: ticket.priority === "URGENT",
      weight: hoursSince(ticket.createdAt, now),
      name: ticket.academy?.name ?? null,
      clientId: ticket.academy?.id ?? null,
      href: `/admin/support?r=${ticket.id}`,
      title: ticket.title,
    });
  }

  // ── Sales: today's demos, and the follow-ups whose date has come.
  for (const booking of bookings) {
    if (deskDay(new Date(booking.at * 1000)) !== day || !bookingIn(booking, scope)) continue;
    add({
      id: `booking:${booking.id}`,
      kind: "booking",
      urgent: false,
      weight: -booking.at,
      name: booking.name,
      clientId: null,
      href: `/admin/sales?tab=bookings&booking=${booking.id}`,
      at: booking.at,
    });
  }
  for (const lead of leads) {
    if (!lead.follow_up_due || (scope !== "all" && LEAD_SCOPE[lead.kind] !== scope)) continue;
    add({
      id: `lead:${lead.id}`,
      kind: "lead",
      urgent: false,
      weight: lead.follow_up_on === null ? 0 : hoursSince(lead.follow_up_on, now),
      name: lead.academy_name ?? lead.name,
      clientId: null,
      href: `/admin/sales?lead=${lead.id}`,
    });
  }

  // ── What was written by hand. A task about a client is its client's; the rest carry their own scope.
  for (const task of company?.tasks ?? []) {
    if (task.done_at !== null) continue;
    const client = task.client_id === null ? undefined : index.get(task.client_id);
    if (scope !== "all" && (task.client_id !== null ? client === undefined || !belongsTo(client, scope) : task.scope !== scope)) continue;
    add(
      {
        id: `task:${task.id}`,
        kind: "task",
        urgent: false,
        weight: hoursSince(task.due_on, now),
        name: task.client_name,
        clientId: task.client_id,
        href: null,
        title: task.title,
      },
      { memberId: task.member_id, dueOn: task.due_on },
    );
  }

  return items.sort(
    (a, b) =>
      Number(b.urgent) - Number(a.urgent) ||
      (HARM.get(a.kind) ?? 0) - (HARM.get(b.kind) ?? 0) ||
      b.weight - a.weight ||
      (a.name ?? "").localeCompare(b.name ?? ""),
  );
}

function numberParam(item: AttentionItem, key: string | undefined): number | undefined {
  const value = key === undefined ? undefined : item.params[key];
  return typeof value === "number" ? value : undefined;
}

function hoursSince(iso: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 3_600_000));
}

/** Only a course platform's demo names a scope: "academy management" is an academy's or a centre's. */
export const bookingIn = (booking: Pick<DemoBooking, "product">, scope: Scope): boolean =>
  scope === "all" || (scope === "courses" && booking.product === "COURSE_PLATFORM");

/** The filters of the list. They are independent: urgent AND accounts is a question of its own. */
export interface WorkFilter {
  urgentOnly: boolean;
  /** Not given to anybody else. Only a team has it to ask. */
  mineOnly: boolean;
  dept: WorkDept | null;
}

export function filterWork(items: WorkItem[], filter: WorkFilter): WorkItem[] {
  return items.filter(
    (item) =>
      (!filter.urgentOnly || item.urgent) &&
      (!filter.mineOnly || item.memberId === null) &&
      (filter.dept === null || item.dept === filter.dept),
  );
}

/** The departments with something waiting, in the menu's order (the chosen one stays listed when empty). */
export function deptsOf(items: WorkItem[], chosen: WorkDept | null): WorkDept[] {
  return WORK_DEPTS.filter((dept) => dept === chosen || items.some((item) => item.dept === dept));
}

/** How many of the platform's own clients appear in a list of work. */
export function clientsIn(items: WorkItem[]): number {
  return new Set(items.flatMap((item) => (item.clientId === null ? [] : [item.clientId]))).size;
}

/** This month's collected money in one scope: the total per currency, and the lead currency day by day. */
export function collected(
  payments: FinanceLedgerRow[],
  clients: ClientDirectoryEntry[],
  scope: Scope,
  today: string,
): { sums: MoneyLine[]; days: number[] } {
  const byAccount = new Map(clients.flatMap((c) => (c.account ? [[c.account.id, c] as const] : [])));
  const month = today.slice(0, 7);
  const rows = payments.filter(
    (p) => p.paid_on.startsWith(month) && (scope === "all" || moneyScope(p, byAccount.get(p.client_id)) === scope),
  );
  const sums = sumMoney(rows.map((p) => ({ currency: p.currency, minor: p.amount_minor })));
  const lead = sums[0]?.currency;
  const days = Array.from({ length: Number(today.slice(8, 10)) }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, "0")}`;
    return rows.filter((p) => p.currency === lead && p.paid_on === day).reduce((sum, p) => sum + p.amount_minor, 0);
  });
  return { sums, days };
}
