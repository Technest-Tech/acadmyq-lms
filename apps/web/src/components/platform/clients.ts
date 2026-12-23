import {
  clockTone,
  isInactive,
  monthlyOf,
  nextUpcoming,
  peopleLimits,
  type UpcomingDate,
} from "@/components/clients/client-summary";
import type { ModuleCode } from "@/lib/api";
import { dayOf } from "./format";
import type { AttentionCode, ClientAttention, ClientDirectoryEntry, LmsUsageRow, OpenDue } from "./types";
import { belongsTo, hasWhatsApp, homeScope, type Scope, type ServiceScope } from "./scope";
import { duesIn, sumMoney, type MoneyLine } from "./work";

/**
 * What the clients list and the subscriptions list say about a client, read off what the server already
 * sends: nothing here is stored and nothing is guessed.
 */

export type ClientStatus = ClientDirectoryEntry["status"] | "DELETED";

/** The word in «حالة الخدمة»: what is wrong, the worst first, or the client's status when nothing is. */
export const HEALTH_KEYS = [
  "deleted",
  "suspended",
  "ended",
  "uploadsStopped",
  "whatsappDown",
  "lessonsStopped",
  "whatsappFailing",
] as const;
export type HealthKey = (typeof HEALTH_KEYS)[number];

const TROUBLE: Partial<Record<AttentionCode, HealthKey>> = {
  trial_ended: "ended",
  lms_period_ended: "ended",
  storage_full: "uploadsStopped",
  whatsapp_disconnected: "whatsappDown",
  lessons_stopped: "lessonsStopped",
  whatsapp_failing: "whatsappFailing",
};

/** From this share of a limit on, the client is told apart: the next thing it adds may be refused. */
const NEAR = 0.8;

export interface ClientRow {
  client: ClientDirectoryEntry;
  home: ServiceScope | null;
  status: ClientStatus;
  trouble: HealthKey | null;
  /** The end of the trial or of the paid period, as the server dates it; null when there is none. */
  end: string | null;
  /** What is past its date, per currency: the same money the first page calls owed. */
  owed: MoneyLine[];
  capacity: boolean;
  /** 0 = most pressing. The order the list opens on. */
  rank: number;
  clock: UpcomingDate | null;
}

export function troubleOf(client: { status: ClientDirectoryEntry["status"]; deleted_at?: string | null }, codes: readonly AttentionCode[]): HealthKey | null {
  if (client.deleted_at) return "deleted";
  if (client.status === "SUSPENDED") return "suspended";
  const found = new Set(codes.map((code) => TROUBLE[code]).filter((key) => key !== undefined));
  return HEALTH_KEYS.find((key) => found.has(key)) ?? null;
}

/**
 * The trial's end while the client is on trial; then the paid period's: a course platform keeps its own, and
 * everyone else's is the date of the next payment. A paying client with only a service on trial is dated by that.
 */
export function endOf(
  client: Pick<ClientDirectoryEntry, "client_type" | "status" | "account"> & {
    modules: ReadonlyArray<{ module: ModuleCode; status: string; is_trial: boolean; trial_end: string | null; current_period_end: string | null }>;
  },
): string | null {
  const live = client.modules.filter((m) => m.status === "ACTIVE");
  const trial = live.flatMap((m) => (m.is_trial && m.trial_end ? [m.trial_end] : [])).sort()[0] ?? null;
  if (client.status === "TRIAL" && trial !== null) return trial;
  const courses = client.client_type === "LMS" ? live.find((m) => m.module === "LMS" && !m.is_trial) : undefined;
  return courses?.current_period_end ?? client.account?.next_due_on ?? trial;
}

/** What is late, client by client, counted in one scope: a WhatsApp add-on is not a school's debt. */
export function owedByClient(late: readonly OpenDue[], clients: ClientDirectoryEntry[], scope: Scope): Map<string, MoneyLine[]> {
  const lines = new Map<string, MoneyLine[]>();
  for (const due of duesIn([...late], clients, scope)) {
    if (due.academy_id === null) continue;
    lines.set(due.academy_id, [...(lines.get(due.academy_id) ?? []), { currency: due.currency, minor: due.remaining_minor }]);
  }
  return new Map([...lines].map(([id, money]) => [id, sumMoney(money)]));
}

const past = (used: number, limit: number | null | undefined) => limit !== null && limit !== undefined && limit > 0 && used / limit >= NEAR;

export function nearCapacity(client: ClientDirectoryEntry, usage: LmsUsageRow | undefined): boolean {
  const people = peopleLimits(client.modules);
  if (people && (past(client.student_count, people.students) || past(client.teacher_count, people.teachers))) return true;
  if (usage === undefined) return false;
  return (
    usage.storage_state === "near" ||
    usage.storage_state === "full" ||
    past(usage.active_learners, usage.max_learners) ||
    past(usage.courses_published, usage.max_courses)
  );
}

export function clientRows(
  clients: readonly ClientDirectoryEntry[],
  attention: ClientAttention | null,
  usage: readonly LmsUsageRow[],
  /** What each client owes in the scope looked at; null = not known, so the account's own total stands. */
  owed: ReadonlyMap<string, MoneyLine[]> | null = null,
): ClientRow[] {
  const codes = new Map((attention?.clients ?? []).map((c) => [c.id, c.items]));
  const rooms = new Map(usage.map((row) => [row.academy_id, row]));
  return clients.map((client) => {
    const items = codes.get(client.id) ?? [];
    const running = client.status !== "SUSPENDED" && !client.deleted_at;
    const clock = running ? nextUpcoming(client.modules, client.account) : null;
    const late = running && (client.account?.has_overdue ?? false);
    const tone = clock === null ? "neutral" : clockTone(clock);
    // A WhatsApp-only client has no login by design.
    const quiet = running && client.client_type !== "WHATSAPP" && isInactive(client.last_login_at, client.created_at);
    const loud = late || tone === "crit" || items.some((i) => i.severity === "CRIT");
    const trouble = troubleOf(client, items.map((i) => i.code));
    return {
      client,
      home: homeScope(client),
      status: client.deleted_at ? "DELETED" : client.status,
      trouble,
      end: endOf(client),
      owed:
        owed === null
          ? sumMoney(Object.entries(client.account?.overdue ?? {}).map(([currency, minor]) => ({ currency, minor })))
          : (owed.get(client.id) ?? []),
      capacity: nearCapacity(client, rooms.get(client.id)),
      rank: !running ? 3 : loud ? 0 : tone === "warn" || quiet || items.length > 0 ? 1 : 2,
      clock,
    };
  });
}

export const PERIOD_TABS = ["all", "week", "ended", "trials", "unpaid"] as const;
export type PeriodTab = (typeof PERIOD_TABS)[number];

/** The subscriptions list's five questions, all asked of the same two facts: when the period ends, and what is owed. */
export function inPeriodTab(row: ClientRow, tab: PeriodTab, today: string): boolean {
  if (row.status === "DELETED") return false;
  const end = row.end === null ? null : dayOf(row.end);
  switch (tab) {
    case "all":
      return true;
    case "week":
      return end !== null && end >= today && end <= addDays(today, 7);
    case "ended":
      return end !== null && end < today;
    case "trials":
      return row.status === "TRIAL";
    case "unpaid":
      return row.owed.length > 0;
  }
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export const PRODUCTS = ["management", "courses", "whatsapp"] as const;
export type Product = (typeof PRODUCTS)[number];

export function hasProduct(client: ClientDirectoryEntry, product: Product): boolean {
  switch (product) {
    case "management":
      return client.client_type === "MANAGEMENT";
    case "courses":
      return client.client_type === "LMS" || client.modules.some((m) => m.module === "LMS");
    case "whatsapp":
      return client.client_type === "WHATSAPP" || hasWhatsApp(client);
  }
}

export const STATUS_FILTERS = ["ACTIVE", "TRIAL", "SUSPENDED", "owing", "trouble", "unstarted", "capacity"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export function matchesStatus(row: ClientRow, filter: StatusFilter): boolean {
  switch (filter) {
    case "owing":
      return row.owed.length > 0;
    case "trouble":
      return row.trouble !== null && row.trouble !== "deleted" && row.trouble !== "suspended";
    case "unstarted":
      return row.status === "TRIAL" && row.client.last_login_at === null;
    case "capacity":
      return row.capacity;
    default:
      return row.status === filter;
  }
}

export const SORTS = ["name", "owed", "end", "newest", "price", "students"] as const;
export type Sort = (typeof SORTS)[number];

const amount = (lines: readonly MoneyLine[]) => lines[0]?.minor ?? 0;
const last = (a: string | null, b: string | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b));

/** Without a chosen order the most pressing client comes first, then the one whose period ends soonest. */
export function sortRows(rows: readonly ClientRow[], sort: Sort | null): ClientRow[] {
  const name = (a: ClientRow, b: ClientRow) => a.client.name.localeCompare(b.client.name, "ar");
  const by: Record<Sort, (a: ClientRow, b: ClientRow) => number> = {
    name,
    owed: (a, b) => amount(b.owed) - amount(a.owed),
    end: (a, b) => last(a.end, b.end),
    newest: (a, b) => b.client.created_at.localeCompare(a.client.created_at),
    price: (a, b) => monthlyOf(b.client.account) - monthlyOf(a.client.account),
    students: (a, b) => b.client.student_count - a.client.student_count,
  };
  const pressing = (a: ClientRow, b: ClientRow) =>
    a.rank - b.rank || (a.clock?.days ?? Infinity) - (b.clock?.days ?? Infinity) || b.client.created_at.localeCompare(a.client.created_at);
  return [...rows].sort((a, b) => (sort === null ? pressing(a, b) : by[sort](a, b)) || name(a, b));
}

/** "٠١٠٠ 123" and "+20100123" find the same phone: a search is compared on bare digits as well as on words. */
export function matchesSearch(client: ClientDirectoryEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  if ([client.name, client.owner_name, client.owner_email, client.subdomain].some((v) => v?.toLowerCase().includes(q))) return true;
  const digits = q.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, "").replace(/^0+/, "");
  return digits.length >= 3 && (client.owner_phone ?? "").replace(/\D/g, "").includes(digits);
}

export interface ClientFilters {
  search: string;
  product: Product | null;
  status: StatusFilter | null;
  sort: Sort | null;
}

export const NO_CLIENT_FILTERS: ClientFilters = { search: "", product: null, status: null, sort: null };

export function filterRows(rows: readonly ClientRow[], scope: Scope, filters: ClientFilters): ClientRow[] {
  return sortRows(
    rows.filter(
      (row) =>
        belongsTo(row.client, scope) &&
        matchesSearch(row.client, filters.search) &&
        (filters.product === null || hasProduct(row.client, filters.product)) &&
        (filters.status === null || matchesStatus(row, filters.status)),
    ),
    filters.sort,
  );
}
