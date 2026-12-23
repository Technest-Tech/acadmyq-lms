import { rateBetween, type FxTable } from "@/lib/dashboard-money";
import type { SalesLead, SalesStage } from "@/lib/sales-api";
import type { ClientRow } from "../clients";
import { costsIn, costSum, wagesIn } from "../costs/rules";
import { leadIn } from "../sales/rules";
import { belongsTo, homeScope, moneyScope, SERVICE_SCOPES, type Scope, type ServiceScope } from "../scope";
import type { ClientDirectoryEntry, CompanyDesk, DuesPayload, FinanceLedgerRow } from "../types";
import { duesIn, sumMoney, type MoneyLine } from "../work";

/**
 * What the company earns and what it costs. The costs are in pounds, so what came in from abroad is counted at
 * today's rate; where nobody can tell the rate, that money is named beside the total and never guessed into it.
 */

export const HOME = "EGP";

export const PERFORMANCE_TABS = ["summary", "margin", "conversion"] as const;
export type PerformanceTab = (typeof PERFORMANCE_TABS)[number];

/** A sum in pounds, and what could not be brought to pounds. What a rate was used for is said to the pound: it is no more exact than that. */
export interface Pounds {
  minor: number;
  left: MoneyLine[];
}

export function inPounds(lines: readonly MoneyLine[], fx: FxTable | null): Pounds {
  let minor = 0;
  const left: MoneyLine[] = [];
  for (const line of lines) {
    const rate = rateBetween(line.currency.toUpperCase(), HOME, fx);
    if (rate === null) left.push(line);
    else minor += line.currency.toUpperCase() === HOME ? line.minor : Math.round((line.minor * rate) / 100) * 100;
  }
  return { minor, left: sumMoney(left) };
}

/** Is there any money that needs a rate? Without it the rates are never asked for. */
export const isForeign = (rows: ReadonlyArray<{ currency: string }>) => rows.some((row) => row.currency.toUpperCase() !== HOME);

type Payment = Pick<FinanceLedgerRow, "client_id" | "service" | "currency" | "amount_minor" | "paid_on">;

const moneyOf = (rows: readonly Payment[]): MoneyLine[] => sumMoney(rows.map((row) => ({ currency: row.currency, minor: row.amount_minor })));

/** Each payment under the one scope it counts in; null for what was sold outside the four services. */
export function placed<P extends Payment>(payments: readonly P[], clients: readonly ClientDirectoryEntry[]): { payment: P; scope: ServiceScope | null; client: ClientDirectoryEntry | undefined }[] {
  const byAccount = new Map(clients.flatMap((c) => (c.account ? [[c.account.id, c] as const] : [])));
  return payments.map((payment) => {
    const client = byAccount.get(payment.client_id);
    return { payment, client, scope: moneyScope(payment, client) };
  });
}

export const paymentsIn = <P extends Payment>(payments: readonly P[], clients: readonly ClientDirectoryEntry[], scope: Scope): P[] =>
  scope === "all" ? [...payments] : placed(payments, clients).flatMap((row) => (row.scope === scope ? [row.payment] : []));

export interface Books {
  payments: readonly FinanceLedgerRow[];
  clients: readonly ClientDirectoryEntry[];
  desk: CompanyDesk;
  fx: FxTable | null;
}

/** One line of the month: what came in, what running its clients cost, what else was spent on it, and what is left. */
export interface Figures {
  /** `other` = sold outside the four services; `shared` = the whole company's own costs. */
  key: Scope | "other" | "shared";
  accounts: number | null;
  income: number | null;
  direct: number | null;
  spent: number;
  net: number;
}

const monthOf = (day: string) => day.slice(0, 7);

/** What a client costs to run counts once, on the service it was opened for, whatever it added since. */
const costsOf = (desk: CompanyDesk) => new Map(desk.client_costs.map((row) => [row.client_id, row.monthly_minor]));

function figures(key: Figures["key"], { payments, clients, desk, fx }: Books, month: string): Figures {
  const scope = key as Scope;
  const known = costsOf(desk);
  const income = inPounds(moneyOf(paymentsIn(payments.filter((p) => monthOf(p.paid_on) === month), clients, scope)), fx).minor;
  const direct = clients.reduce((sum, c) => sum + (scope === "all" || homeScope(c) === scope ? (known.get(c.id) ?? 0) : 0), 0);
  const spent = costSum(costsIn(desk.expenses, { month, scope, ads: false })) + (scope === "all" ? wagesIn(desk, month) : 0);
  return { key, accounts: clients.filter((c) => belongsTo(c, scope)).length, income, direct, spent, net: income - direct - spent };
}

/**
 * The month by service, and the whole of what is looked at. Over the whole company the lines add up to the total:
 * what belongs to no service has a line of its own when there is any, and the shared costs come off once.
 */
export function monthOfServices(books: Books, scope: Scope, month: string): { total: Figures; lines: Figures[]; left: MoneyLine[]; unknown: number } {
  const total = figures(scope, books, month);
  const known = costsOf(books.desk);
  const mine = books.clients.filter((c) => scope === "all" || homeScope(c) === scope);
  const left = inPounds(moneyOf(paymentsIn(books.payments.filter((p) => monthOf(p.paid_on) === month), books.clients, scope)), books.fx).left;
  const unknown = mine.filter((c) => !known.has(c.id)).length;
  if (scope !== "all") return { total, lines: [total], left, unknown };

  const services = SERVICE_SCOPES.map((service) => figures(service, books, month));
  const shared = costSum(books.desk.expenses.filter((e) => e.scope === null && costsIn([e], { month, scope: "all", ads: false }).length > 0)) + wagesIn(books.desk, month);
  const rest = (key: "income" | "direct") => (total[key] ?? 0) - services.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const other = { income: rest("income"), direct: rest("direct") };
  return {
    total,
    left,
    unknown,
    lines: [
      ...services,
      ...(other.income !== 0 || other.direct !== 0 ? [{ key: "other" as const, accounts: null, ...other, spent: 0, net: other.income - other.direct }] : []),
      { key: "shared", accounts: null, income: null, direct: null, spent: shared, net: -shared },
    ],
  };
}

export interface MarginRow {
  row: ClientRow;
  income: number;
  /** Null = nobody wrote it down; `elsewhere` = counted on the service the client was opened for, not on this one. */
  cost: number | null | "elsewhere";
  /** Null while its cost is not known. */
  net: number | null;
}

/** What each client brought in this month against what it costs to run: what is unknown comes last, whichever way it is read. */
export function margins(rows: readonly ClientRow[], books: Books, scope: Scope, month: string, highest: boolean): MarginRow[] {
  const known = costsOf(books.desk);
  const paid = new Map<string, FinanceLedgerRow[]>();
  for (const { payment, client, scope: place } of placed(books.payments, books.clients)) {
    if (client === undefined || monthOf(payment.paid_on) !== month || (scope !== "all" && place !== scope)) continue;
    paid.set(client.id, [...(paid.get(client.id) ?? []), payment]);
  }
  return rows
    .filter((row) => belongsTo(row.client, scope))
    .map((row): MarginRow => {
      const income = inPounds(moneyOf(paid.get(row.client.id) ?? []), books.fx).minor;
      const cost = scope !== "all" && row.home !== scope ? "elsewhere" : (known.get(row.client.id) ?? null);
      return { row, income, cost, net: cost === null ? null : income - (cost === "elsewhere" ? 0 : cost) };
    })
    .sort((a, b) => {
      if ((a.net === null) !== (b.net === null)) return a.net === null ? 1 : -1;
      const by = (a.net ?? a.income) - (b.net ?? b.income);
      return (highest ? -by : by) || a.row.client.name.localeCompare(b.row.client.name, "ar");
    });
}

export const RANGES = ["7", "30", "90", "months"] as const;
export type Range = (typeof RANGES)[number];

/** One point of the chart: the days it adds up. */
export interface Step {
  from: string;
  to: string;
}

const shift = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The design's points: seven of a day, ten of three days, nine of ten days; and six whole months. Then the same stretch before it. */
export function stepsOf(range: Range, today: string): { now: Step[]; before: Step[] } {
  if (range === "months") {
    const month = (back: number): Step => {
      const first = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back, 1));
      const from = first.toISOString().slice(0, 10);
      first.setUTCMonth(first.getUTCMonth() + 1);
      return { from, to: shift(first.toISOString().slice(0, 10), -1) };
    };
    const six = (back: number) => Array.from({ length: 6 }, (_, i) => month(back + 5 - i));
    return { now: six(0), before: six(6) };
  }
  const days = Number(range);
  const points = days === 90 ? 9 : days === 30 ? 10 : 7;
  const chunk = days / points;
  const stretch = (back: number) =>
    Array.from({ length: points }, (_, i) => ({ from: shift(today, 1 - days * back + i * chunk), to: shift(today, -days * back + (i + 1) * chunk) }));
  return { now: stretch(1), before: stretch(2) };
}

export function sumSteps(steps: readonly Step[], payments: readonly Payment[], fx: FxTable | null): number[] {
  return steps.map(({ from, to }) => inPounds(moneyOf(payments.filter((p) => p.paid_on >= from && p.paid_on <= to)), fx).minor);
}

/** The top of the chart's scale: four round steps over the highest point, in piastres. */
export function scaleTop(highest: number): number {
  const need = Math.max(100_000, highest) / 4;
  const ten = 10 ** Math.floor(Math.log10(need));
  return 4 * ten * ([1, 2, 2.5, 4, 5, 8, 10].find((step) => step * ten >= need) ?? 10);
}

/** «تجديدات 30 يومًا»: the subscription cycles falling due from today to a month from now. */
export function renewals(dues: DuesPayload | null, clients: ClientDirectoryEntry[], scope: Scope): MoneyLine[] {
  const coming = [...(dues?.week ?? []), ...(dues?.month ?? [])].filter((due) => due.kind === "SUBSCRIPTION");
  return sumMoney(duesIn(coming, clients, scope).map((due) => ({ currency: due.currency, minor: due.remaining_minor })));
}

/** How the leads of a scope stand: how many at each stage, and the share of them that subscribed. */
export function funnel(leads: readonly SalesLead[], scope: Scope): { stages: Partial<Record<SalesStage, number>>; total: number; won: number | null } {
  const mine = leads.filter((lead) => leadIn(lead, scope));
  const stages: Partial<Record<SalesStage, number>> = {};
  for (const lead of mine) stages[lead.stage] = (stages[lead.stage] ?? 0) + 1;
  return { stages, total: mine.length, won: mine.length === 0 ? null : Math.round((100 * (stages.WON ?? 0)) / mine.length) };
}
