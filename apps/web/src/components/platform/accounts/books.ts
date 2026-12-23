import { INTERVAL_MONTHS } from "@/components/finance/account-format";
import type { FinanceClientRow, FinanceDealRow, FinanceInterval } from "@/lib/api";
import { matchesSearch, type Product } from "../clients";
import { belongsTo, homeScope, moneyScope, type Scope, type ServiceScope } from "../scope";
import type { ClientDirectoryEntry, DuesPayload, FinanceLedgerRow, FinanceService, OpenDue, PaymentProof } from "../types";
import { sumMoney, type MoneyLine } from "../work";

/**
 * What the accounts section's tables say, read off the platform's one money book. A line of money counts in one
 * scope (`moneyScope`), so a table under «واتساب» holds the WhatsApp line of a school and not its panel's.
 */

export const ACCOUNT_TABS = ["dues", "contracts", "payments", "proofs", "settings", "external", "expenses"] as const;
export type AccountTab = (typeof ACCOUNT_TABS)[number];

export const accountsHref = (tab: AccountTab, state = "") => {
  const query = new URLSearchParams({ ...(tab === "dues" ? {} : { tab }), ...(state === "" ? {} : { state }) }).toString();
  return query === "" ? "/admin/accounts" : `/admin/accounts?${query}`;
};

const PRODUCT_OF: Record<ServiceScope, Product> = { quran: "management", centre: "management", courses: "courses", whatsapp: "whatsapp" };

/** Whose line it is and what it was sold for, against the scope and the product being looked at. */
function counts(line: { service: FinanceService }, client: ClientDirectoryEntry | undefined, scope: Scope, product: Product | null): boolean {
  const mine = moneyScope(line, client);
  return (scope === "all" || mine === scope) && (product === null || (mine !== null && PRODUCT_OF[mine] === product));
}

/** Someone who pays: a client on the platform, or an account that is only in the book. */
export interface Payer {
  name: string;
  phone: string | null;
  client: ClientDirectoryEntry | undefined;
}

const digitsOf = (text: string) =>
  text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, "").replace(/^0+/, "");

export function matchesPayer(payer: Payer, query: string): boolean {
  if (payer.client !== undefined && matchesSearch(payer.client, query)) return true;
  const q = query.trim().toLowerCase();
  if (q === "" || payer.name.toLowerCase().includes(q)) return true;
  const digits = digitsOf(q);
  return digits.length >= 3 && digitsOf(payer.phone ?? "").includes(digits);
}

export const DUE_TIMES = ["late", "week", "month"] as const;
export type DueTime = (typeof DUE_TIMES)[number];

export interface DueRow extends Payer {
  /** The account in the book. */
  id: string;
  academyId: string | null;
  payToken: string | null;
  /** What this table counts, the oldest first… */
  dues: OpenDue[];
  /** …and everything open on the account: money is received, and a transfer reviewed, on the whole of it. */
  all: OpenDue[];
  /** Of the oldest one shown; negative = days still to go. */
  daysLate: number;
  proof: PaymentProof | null;
}

export const dueMoney = (dues: readonly OpenDue[]): MoneyLine[] => sumMoney(dues.map((due) => ({ currency: due.currency, minor: due.remaining_minor })));

export const everyDue = (dues: DuesPayload | null): OpenDue[] => (dues === null ? [] : [...dues.late, ...dues.week, ...dues.month]);

/** One row per client with money open, the longest late first: that is the call to make today. */
export function dueRows(
  dues: DuesPayload | null,
  clients: readonly ClientDirectoryEntry[],
  { scope, product, time, search }: { scope: Scope; product: Product | null; time: DueTime | null; search: string },
): DueRow[] {
  if (dues === null) return [];
  const byId = new Map(clients.map((c) => [c.id, c]));
  const clientOf = (due: OpenDue) => (due.academy_id === null ? undefined : byId.get(due.academy_id));
  const everything = new Map<string, OpenDue[]>();
  for (const due of everyDue(dues)) everything.set(due.client_id, [...(everything.get(due.client_id) ?? []), due]);
  const shown = new Map<string, OpenDue[]>();
  for (const due of time === null ? everyDue(dues) : dues[time]) {
    if (counts(due, clientOf(due), scope, product)) shown.set(due.client_id, [...(shown.get(due.client_id) ?? []), due]);
  }
  return [...shown]
    .map(([id, rows]): DueRow => {
      const sorted = [...rows].sort((a, b) => b.days_late - a.days_late);
      const oldest = sorted[0]!;
      return {
        id,
        academyId: oldest.academy_id,
        name: oldest.academy_name ?? oldest.client_name,
        phone: oldest.phone,
        client: clientOf(oldest),
        payToken: oldest.pay_token,
        dues: sorted,
        all: everything.get(id) ?? sorted,
        daysLate: oldest.days_late,
        proof: dues.proofs.find((proof) => proof.client_id === id) ?? null,
      };
    })
    .filter((row) => matchesPayer(row, search))
    .sort((a, b) => b.daysLate - a.daysLate || a.name.localeCompare(b.name, "ar"));
}

export interface ProofRow extends Payer {
  id: string;
  proof: PaymentProof;
  dues: OpenDue[];
}

/** Transfers waiting for a yes or a no, the oldest first. A transfer is for the whole account, so it follows its client. */
export function proofRows(
  dues: DuesPayload | null,
  clients: readonly ClientDirectoryEntry[],
  { scope, product, search }: { scope: Scope; product: Product | null; search: string },
): ProofRow[] {
  const byId = new Map(clients.map((c) => [c.id, c]));
  return (dues?.proofs ?? [])
    .map((proof): ProofRow => {
      const mine = everyDue(dues).filter((due) => due.client_id === proof.client_id);
      return {
        id: proof.id,
        proof,
        name: proof.academy_name ?? proof.client_name,
        phone: mine[0]?.phone ?? null,
        client: proof.academy_id === null ? undefined : byId.get(proof.academy_id),
        dues: mine,
      };
    })
    .filter((row) => {
      const home = row.client === undefined ? null : homeScope(row.client);
      return (scope === "all" || home === scope) && (product === null || (home !== null && PRODUCT_OF[home] === product)) && matchesPayer(row, search);
    })
    .sort((a, b) => a.proof.created_at.localeCompare(b.proof.created_at));
}

/** What a set of agreement lines comes to: what is paid once, and what is paid every so often. */
export interface Worth {
  once: MoneyLine[];
  cycles: Array<{ interval: FinanceInterval; money: MoneyLine[] }>;
}

/** A line that only winds down its last dues (its agreement was changed) is no longer part of what is paid, unless it is all there is. */
const runs = (deal: FinanceDealRow, account: FinanceClientRow | undefined) =>
  deal.status === "ACTIVE" && deal.kind === "SUBSCRIPTION" && deal.billing_interval !== null && (!deal.ends_on || deal.id === account?.rec_deal_id);

export function worthOf(deals: readonly FinanceDealRow[], account: FinanceClientRow | undefined): Worth {
  const running = deals.filter((deal) => runs(deal, account));
  const line = (deal: FinanceDealRow) => ({ currency: deal.currency, minor: deal.amount_minor });
  return {
    once: sumMoney(deals.filter((deal) => deal.kind === "ONE_TIME" && deal.status !== "CANCELLED").map(line)),
    cycles: (Object.keys(INTERVAL_MONTHS) as FinanceInterval[]).flatMap((interval) => {
      const money = sumMoney(running.filter((deal) => deal.billing_interval === interval).map(line));
      return money.length === 0 ? [] : [{ interval, money }];
    }),
  };
}

const dealsByAccount = (deals: readonly FinanceDealRow[]) => {
  const map = new Map<string, FinanceDealRow[]>();
  for (const deal of deals) map.set(deal.client_id, [...(map.get(deal.client_id) ?? []), deal]);
  return map;
};

/** «المتكرر الشهري»: every running subscription of this scope, brought to a month. A suspended client pays nothing. */
export function runRate(
  deals: readonly FinanceDealRow[],
  accounts: readonly FinanceClientRow[],
  clients: readonly ClientDirectoryEntry[],
  scope: Scope,
): MoneyLine[] {
  const byAccount = new Map(accounts.map((account) => [account.id, account]));
  const byId = new Map(clients.map((c) => [c.id, c]));
  return sumMoney(
    deals.flatMap((deal) => {
      const account = byAccount.get(deal.client_id);
      const client = account?.academy_id ? byId.get(account.academy_id) : undefined;
      if (!runs(deal, account) || client?.status === "SUSPENDED" || !counts(deal, client, scope, null)) return [];
      return [{ currency: deal.currency, minor: deal.amount_minor / INTERVAL_MONTHS[deal.billing_interval!] }];
    }),
  ).map((line) => ({ ...line, minor: Math.round(line.minor) }));
}

/** An agreed contract, a paying client with none (nothing falls due for it), or a trial about to end: the time to agree a price. */
export type ContractState = "agreed" | "unagreed" | "trial";

export interface ContractRow extends Payer {
  id: string;
  academyId: string;
  client: ClientDirectoryEntry | undefined;
  account: FinanceClientRow | null;
  state: ContractState;
  services: FinanceService[];
  worth: Worth;
  /** Without an agreement: what its services were sold at, to start from. */
  suggested: { money: MoneyLine; interval: FinanceInterval } | null;
  /** A trial's last day, in days from today. */
  trialDays: number | null;
}

/** Every platform client that pays, or should: what needs an agreement first, then by name. */
export function contractRows(
  accounts: readonly FinanceClientRow[],
  deals: readonly FinanceDealRow[],
  dues: DuesPayload | null,
  clients: readonly ClientDirectoryEntry[],
  { scope, product, search }: { scope: Scope; product: Product | null; search: string },
): ContractRow[] {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const lines = dealsByAccount(deals);
  const held = new Map(accounts.flatMap((account) => (account.academy_id ? [[account.academy_id, account] as const] : [])));
  // The server's word: a client with paid services and no running line has no agreement, whatever it once bought.
  const lacking = new Set((dues?.unagreed ?? []).map((row) => row.academy_id));
  const rows: ContractRow[] = [];

  for (const [academyId, account] of held) {
    const client = byId.get(academyId);
    const mine = (lines.get(account.id) ?? []).filter((deal) => deal.status !== "CANCELLED" && counts(deal, client, scope, product));
    if (mine.length === 0 || lacking.has(academyId)) continue;
    rows.push({
      id: account.id,
      academyId,
      name: account.academy_name ?? account.name,
      phone: account.phone,
      client,
      account,
      state: "agreed",
      services: [...new Set(mine.map((deal) => deal.service))],
      worth: worthOf(mine, account),
      suggested: null,
      trialDays: null,
    });
  }

  const agreed = new Set(rows.map((row) => row.academyId));
  const add = (academyId: string, name: string, over: Pick<ContractRow, "state" | "suggested" | "trialDays">) => {
    const client = byId.get(academyId);
    const home = client === undefined ? null : homeScope(client);
    if (agreed.has(academyId) || (scope !== "all" && home !== scope) || (product !== null && (home === null || PRODUCT_OF[home] !== product))) return;
    agreed.add(academyId);
    const account = held.get(academyId) ?? null;
    rows.push({ id: academyId, academyId, name, phone: client?.owner_phone ?? null, client, account, services: [], worth: { once: [], cycles: [] }, ...over });
  };
  for (const row of dues?.unagreed ?? []) {
    const suggested = row.suggested_minor > 0 ? { money: { currency: row.currency, minor: row.suggested_minor }, interval: row.interval } : null;
    add(row.academy_id, row.name, { state: "unagreed", suggested, trialDays: null });
  }
  for (const row of dues?.trials ?? []) add(row.academy_id, row.name, { state: "trial", suggested: null, trialDays: row.days });

  const order: Record<ContractState, number> = { unagreed: 0, trial: 1, agreed: 2 };
  return rows
    .filter((row) => matchesPayer(row, search))
    .sort((a, b) => order[a.state] - order[b.state] || (a.trialDays ?? 0) - (b.trialDays ?? 0) || a.name.localeCompare(b.name, "ar"));
}

export interface ExternalRow {
  account: FinanceClientRow;
  worth: Worth;
  received: MoneyLine[];
  left: MoneyLine[];
  /** Of what is paid once, in parts; null when there is no such sale. */
  installments: { paid: number; count: number } | null;
}

const mapMoney = (map: Record<string, number>): MoneyLine[] => sumMoney(Object.entries(map).map(([currency, minor]) => ({ currency, minor })));

/** The clients that are not on the platform: whole systems, course sites and custom work, sold on their own terms. */
export function externalRows(accounts: readonly FinanceClientRow[], deals: readonly FinanceDealRow[]): ExternalRow[] {
  const lines = dealsByAccount(deals);
  return accounts
    .filter((account) => !account.academy_id)
    .map((account) => {
      const mine = lines.get(account.id) ?? [];
      const sales = mine.filter((deal) => deal.kind === "ONE_TIME" && deal.status !== "CANCELLED");
      return {
        account,
        worth: worthOf(mine, account),
        received: mapMoney(account.received),
        left: mapMoney(account.outstanding),
        installments:
          sales.length === 0
            ? null
            : { paid: sales.reduce((n, deal) => n + deal.installments_paid, 0), count: sales.reduce((n, deal) => n + deal.installments_count, 0) },
      };
    })
    .sort((a, b) => a.account.name.localeCompare(b.account.name, "ar"));
}

/** Every payment of this scope, the latest first. `words` is what a payment is called by: its way of paying, its service. */
export function paymentRows(
  payments: readonly FinanceLedgerRow[],
  clients: readonly ClientDirectoryEntry[],
  { scope, product, month, search, words }: { scope: Scope; product: Product | null; month: string | null; search: string; words: (row: FinanceLedgerRow) => string[] },
): FinanceLedgerRow[] {
  const byAccount = new Map(clients.flatMap((c) => (c.account ? [[c.account.id, c] as const] : [])));
  const q = search.trim().toLowerCase();
  return payments.filter((row) => {
    const client = byAccount.get(row.client_id);
    if (!counts(row, client, scope, product) || (month !== null && row.month !== month)) return false;
    return matchesPayer({ name: row.client_name, phone: null, client }, search) || words(row).some((word) => word.toLowerCase().includes(q));
  });
}

export const paymentMoney = (rows: readonly FinanceLedgerRow[]): MoneyLine[] => sumMoney(rows.map((row) => ({ currency: row.currency, minor: row.amount_minor })));

/** Who a payment can be written down for: every account of this scope, by name. */
export function payersIn(accounts: readonly FinanceClientRow[], clients: readonly ClientDirectoryEntry[], scope: Scope): FinanceClientRow[] {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const name = (account: FinanceClientRow) => account.academy_name ?? account.name;
  return accounts
    .filter((account) => {
      const client = account.academy_id ? byId.get(account.academy_id) : undefined;
      return scope === "all" || (client !== undefined && belongsTo(client, scope));
    })
    .sort((a, b) => name(a).localeCompare(name(b), "ar"));
}
