"use client";

import {
  AlertTriangle,
  BadgeCheck,
  BellOff,
  BookOpenCheck,
  ExternalLink,
  FileImage,
  Hourglass,
  Receipt,
  RefreshCw,
  Undo2,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { owed } from "@/components/packages/family-card";
import { daysSince } from "@/components/packages/family-due-group";
import { KNOWN_METHODS, PAID_KIND_TONE, paidAmount, paidKind, paidMethods, type PaidKind } from "@/components/packages/paid-package-card";
import { StatCard } from "@/components/ui/stat-card";
import type { LessonPackageRow } from "@/lib/api";
import { apiBase } from "@/lib/api-base";
import { formatMoney, formatNumber } from "@/lib/money";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";

// ── Stat cards ────────────────────────────────────────────────────────────────

/**
 * The Due page's stat cards (Ahmed 2026-11-22: "the statistics as coloured cards"): how many packages
 * wait and in how many families, the money owed per currency, how many have had no reminder, and how
 * long the oldest has waited. Over every due package, not just the ones the search shows.
 */
export function DueStats({
  rows,
  dueAmounts,
}: {
  /** Every package on Due. */
  rows: LessonPackageRow[];
  /** The server's per-currency total, when the summary has come back. */
  dueAmounts?: { currency: string; amount_minor: number }[];
}) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const families = new Set(rows.map((r) => r.guardian_id ?? `student:${r.student_id}`)).size;
  const amounts = dueAmounts ?? owed(rows);
  const reminded = rows.filter((r) => r.reminders_sent > 0).length;
  const oldest = rows.reduce<LessonPackageRow | null>((o, r) => (o === null || r.created_at < o.created_at ? r : o), null);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="due-stats">
      <TotalCard
        tone="rose"
        icon={AlertTriangle}
        label={t("dueStats.packages")}
        count={formatNumber(rows.length, locale)}
        hint={rows.length > 0 ? t("dueStats.families", { count: families }) : undefined}
        amountsLabel={t("dueStats.amount")}
        amounts={amounts}
        countTestId="due-count"
        amountsTestId="due-stats-amount"
      />
      <StatCard
        tone="sky"
        icon={BellOff}
        label={t("dueStats.notReminded")}
        values={[formatNumber(rows.length - reminded, locale)]}
        hint={t("dueStats.reminded", { count: reminded })}
        testId="due-stats-not-reminded"
      />
      <StatCard
        tone="violet"
        icon={Hourglass}
        label={t("dueStats.oldest")}
        values={[oldest === null ? t("dueStats.nothing") : new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-daysSince(oldest.created_at), "day")]}
        hint={oldest?.student_name}
        testId="due-stats-oldest"
      />
    </div>
  );
}

const TOTAL_TONES = {
  rose: { card: "border-rose-200/80 from-rose-500/[0.13] via-rose-500/[0.04] dark:border-rose-900/50", chip: "from-rose-500 to-rose-600", value: "text-rose-700 dark:text-rose-300", bar: "bg-rose-500" },
  emerald: { card: "border-emerald-200/80 from-emerald-500/[0.13] via-emerald-500/[0.04] dark:border-emerald-900/50", chip: "from-emerald-500 to-teal-600", value: "text-emerald-700 dark:text-emerald-300", bar: "bg-emerald-500" },
} as const;

/**
 * The page's total, as one wide card in two halves (Ahmed 2026-12-05: "organise the total"): how
 * many packages and families on one side, the money on the other with each currency on a line of its
 * own, lined up. An optional last line under both (how the money came in, on Paid).
 */
function TotalCard({
  tone,
  icon: Icon,
  label,
  count,
  hint,
  amountsLabel,
  amounts,
  footer,
  countTestId,
  amountsTestId,
  footerTestId,
}: {
  tone: keyof typeof TOTAL_TONES;
  icon: LucideIcon;
  label: string;
  count: string;
  hint?: string;
  amountsLabel: string;
  amounts: { currency: string; amount_minor: number }[];
  footer?: string;
  countTestId?: string;
  amountsTestId?: string;
  footerTestId?: string;
}) {
  const locale = useLocale();
  const s = TOTAL_TONES[tone];
  return (
    <div className={cn("bg-card relative overflow-hidden rounded-xl border bg-gradient-to-br to-transparent px-3.5 py-2.5 shadow-sm sm:col-span-2", s.card)}>
      <span className={cn("absolute inset-y-2.5 start-0 w-1 rounded-e-full", s.bar)} aria-hidden />
      <div className="flex items-stretch gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3" data-testid={countTestId}>
          <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm", s.chip)}>
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-muted-foreground truncate text-[11px] font-semibold">{label}</p>
            <p className="flex flex-wrap items-baseline gap-x-2 leading-tight">
              <span className={cn("text-lg font-bold tabular-nums", s.value)}>{count}</span>
              {hint && <span className="text-muted-foreground text-[11px] font-medium">{hint}</span>}
            </p>
          </div>
        </div>
        <div className="border-border/60 min-w-0 flex-1 border-s ps-3" data-testid={amountsTestId}>
          <p className="text-muted-foreground truncate text-[11px] font-semibold">{amountsLabel}</p>
          {amounts.length === 0 ? (
            <p className={cn("text-lg leading-tight font-bold", s.value)}>—</p>
          ) : (
            <ul className={cn("leading-tight font-bold tabular-nums", s.value, amounts.length > 1 ? "space-y-0.5 text-sm" : "text-lg")}>
              {amounts.map((a) => (
                <li key={a.currency}>{formatMoney({ amount: a.amount_minor, currency: a.currency }, locale)}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {footer && (
        <p className="text-muted-foreground border-border/60 mt-2 truncate border-t pt-1.5 text-[11px] font-medium" data-testid={footerTestId} title={footer}>
          {footer}
        </p>
      )}
    </div>
  );
}

/** A group's money in one line: each currency, never summed across them. */
function moneyLine(rows: LessonPackageRow[], locale: string): string | undefined {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.currency.trim(), (by.get(r.currency.trim()) ?? 0) + paidAmount(r));
  return by.size === 0 ? undefined : [...by.entries()].map(([currency, amount]) => formatMoney({ amount, currency }, locale)).join(" · ");
}

/**
 * The Paid tab's cards: the total of what is shown (packages, families, money per currency, how it
 * came in), then new subscriptions and renewals each with their count and money (Ahmed 2026-12-05).
 * Those two are also filters: a click shows only that kind.
 */
export function PaidStats({
  rows,
  splitRows,
  collected,
  kind,
  onKind,
}: {
  /** What the table shows. */
  rows: LessonPackageRow[];
  /** The same, before the new/renewal filter — so both cards keep their figures while one is picked. */
  splitRows: LessonPackageRow[];
  collected: { currency: string; amount_minor: number }[];
  kind: PaidKind | "";
  onKind: (kind: PaidKind | "") => void;
}) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const methodLabel = (m: string) => (KNOWN_METHODS.includes(m) ? t(`paid.method.${m}`) : m);
  const families = new Set(rows.map((r) => r.guardian_id ?? `student:${r.student_id}`)).size;

  const byMethod = new Map<string, number>();
  for (const r of rows) for (const m of paidMethods(r)) byMethod.set(m, (byMethod.get(m) ?? 0) + 1);
  const methods = [...byMethod.entries()].sort((a, b) => b[1] - a[1]).map(([m, n]) => `${methodLabel(m)} ${formatNumber(n, locale)}`);

  const fresh = splitRows.filter((r) => paidKind(r) === "new");
  const renewals = splitRows.filter((r) => paidKind(r) === "renewal");

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="paid-stats">
      <TotalCard
        tone="emerald"
        icon={BadgeCheck}
        label={t("dueStats.paidCount")}
        count={formatNumber(rows.length, locale)}
        hint={rows.length > 0 ? t("dueStats.paidFamilies", { count: families }) : undefined}
        amountsLabel={t("dueStats.collected")}
        amounts={collected}
        footer={methods.length > 0 ? `${t("dueStats.methods")}: ${methods.join(" · ")}` : undefined}
        countTestId="paid-stats-count"
        amountsTestId="paid-stats-collected"
        footerTestId="paid-stats-methods"
      />
      <StatCard
        tone="emerald"
        icon={UserPlus}
        label={t("dueStats.paidNew")}
        values={[formatNumber(fresh.length, locale)]}
        hint={moneyLine(fresh, locale)}
        onClick={() => onKind(kind === "new" ? "" : "new")}
        active={kind === "new"}
        testId="paid-stats-new"
      />
      <StatCard
        tone="sky"
        icon={RefreshCw}
        label={t("dueStats.paidRenewals")}
        values={[formatNumber(renewals.length, locale)]}
        hint={moneyLine(renewals, locale)}
        onClick={() => onKind(kind === "renewal" ? "" : "renewal")}
        active={kind === "renewal"}
        testId="paid-stats-renewal"
      />
    </div>
  );
}

// ── The Paid tab's filters ────────────────────────────────────────────────────

export type PaidPeriod = "all" | "today" | "week" | "month" | "lastMonth" | "custom";
export const PAID_PERIODS: readonly Exclude<PaidPeriod, "custom">[] = ["all", "today", "week", "month", "lastMonth"];

const FILTER_INPUT = "border-input bg-background focus:border-primary h-9 rounded-lg border px-2.5 text-sm outline-none";

/**
 * The Paid tab's filter bar, one row: when it was paid (quick periods, or two dates), how, and in
 * which currency (only where the academy took more than one). Says how many rows are showing.
 */
export function PaidFilters({
  period,
  onPeriod,
  from,
  to,
  onFrom,
  onTo,
  methods,
  method,
  onMethod,
  currencies,
  currency,
  onCurrency,
  shown,
  total,
  kindOn = false,
  onClear,
}: {
  period: PaidPeriod;
  onPeriod: (period: Exclude<PaidPeriod, "custom">) => void;
  from: string;
  to: string;
  onFrom: (day: string) => void;
  onTo: (day: string) => void;
  /** The methods the paid packages actually used. */
  methods: string[];
  method: string;
  onMethod: (method: string) => void;
  currencies: string[];
  currency: string;
  onCurrency: (currency: string) => void;
  shown: number;
  total: number;
  /** The new/renewal cards above are filtering too, so "clear" has something to clear. */
  kindOn?: boolean;
  onClear: () => void;
}) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const methodLabel = (m: string) => (KNOWN_METHODS.includes(m) ? t(`paid.method.${m}`) : m);
  const filtered = period !== "all" || method !== "" || currency !== "" || kindOn;

  return (
    <div className="bg-card space-y-3 rounded-xl border p-3 shadow-sm" data-testid="paid-filters">
      <div className="flex flex-wrap items-center gap-1.5">
        {PAID_PERIODS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onPeriod(key)}
            aria-pressed={period === key}
            data-testid={`paid-period-${key}`}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
              period === key ? "border-emerald-600 bg-emerald-600 text-white" : "text-muted-foreground hover:bg-muted/60",
            )}
          >
            {t(`paidFilters.period.${key}`)}
          </button>
        ))}
        <span className="text-muted-foreground ms-auto text-xs tabular-nums" data-testid="paid-shown">
          {t("paidFilters.shown", { shown: formatNumber(shown, locale), total: formatNumber(total, locale) })}
        </span>
      </div>

      <div className="flex flex-wrap items-end gap-2" data-testid="finished-dates">
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground block font-medium">{t("dates.paidFrom")}</span>
          <input type="date" value={from} max={to || undefined} onChange={(e) => onFrom(e.target.value)} data-testid="finished-from" className={FILTER_INPUT} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground block font-medium">{t("dates.to")}</span>
          <input type="date" value={to} min={from || undefined} onChange={(e) => onTo(e.target.value)} data-testid="finished-to" className={FILTER_INPUT} />
        </label>
        {methods.length > 1 && (
          <label className="space-y-1 text-xs">
            <span className="text-muted-foreground block font-medium">{t("paid.methodLabel")}</span>
            <select value={method} onChange={(e) => onMethod(e.target.value)} data-testid="paid-filter-method" className={FILTER_INPUT}>
              <option value="">{t("paidFilters.allMethods")}</option>
              {methods.map((m) => (
                <option key={m} value={m}>
                  {methodLabel(m)}
                </option>
              ))}
            </select>
          </label>
        )}
        {currencies.length > 1 && (
          <label className="space-y-1 text-xs">
            <span className="text-muted-foreground block font-medium">{t("paidFilters.currency")}</span>
            <select value={currency} onChange={(e) => onCurrency(e.target.value)} data-testid="paid-filter-currency" className={FILTER_INPUT}>
              <option value="">{t("paidFilters.allCurrencies")}</option>
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        )}
        {filtered && (
          <button type="button" onClick={onClear} data-testid="paid-filters-clear" className="text-muted-foreground hover:text-foreground h-9 rounded-lg px-2.5 text-xs font-medium underline-offset-2 hover:underline">
            {t("paidFilters.clear")}
          </button>
        )}
      </div>
    </div>
  );
}

// ── The Paid tab's table ──────────────────────────────────────────────────────
// (The unpaid tab is family cards again — see FamilyDueGroup.)

const HEAD = "px-3 py-2 text-start text-[11px] font-semibold whitespace-nowrap";
const CELL = "px-3 py-2 whitespace-nowrap";
const ICON_BUTTON = "inline-flex size-7 shrink-0 items-center justify-center rounded-md border transition-colors disabled:opacity-50";

/**
 * The Due page's Paid tab as a compact table, one line per package (phones and tablets keep the
 * paid cards): who, the parent, which package, what came in, how, when, the reference, and the
 * receipt / invoice / lessons behind it.
 */
export function PaidTable({
  rows,
  timezone,
  onOpenDetail,
  onUndo,
}: {
  rows: LessonPackageRow[];
  timezone: string;
  onOpenDetail: (row: LessonPackageRow) => void;
  /** Take back a payment recorded by mistake; the row says which ones can be. */
  onUndo?: (row: LessonPackageRow) => void;
}) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const methodLabel = (m: string | null) => (m === null ? "—" : KNOWN_METHODS.includes(m) ? t(`paid.method.${m}`) : m);

  return (
    <section className="bg-card hidden overflow-hidden rounded-xl border border-emerald-200/70 shadow-sm lg:block dark:border-emerald-900/50" data-testid="paid-table">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-muted-foreground border-b bg-gradient-to-l from-emerald-500/[0.10] via-emerald-500/[0.035] to-transparent">
              <th className={cn(HEAD, "ps-4")}>{t("dueTable.student")}</th>
              <th className={HEAD}>{t("dueTable.family")}</th>
              <th className={HEAD}>{t("dueTable.package")}</th>
              <th className={cn(HEAD, "text-end")}>{t("dueTable.paidAmount")}</th>
              <th className={HEAD}>{t("paid.methodLabel")}</th>
              <th className={HEAD}>{t("paid.paidAt")}</th>
              <th className={HEAD}>{t("paid.reference")}</th>
              <th className={cn(HEAD, "pe-4 text-end")}>
                <span className="sr-only">{t("dueTable.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const receipts = row.receipts ?? [];
              const methods = receipts.length > 0 ? [...new Set(receipts.map((r) => methodLabel(r.method)))].join("، ") : methodLabel(row.payment_method);
              const paidOn = row.paid_at !== null ? formatDateTime(row.paid_at, timezone, locale) : (receipts[0]?.received_on ?? "—");
              const reference = receipts.find((r) => r.reference)?.reference ?? row.payment_reference ?? "—";
              const receipt = receipts[0] ?? null;
              const proof = receipt !== null ? receipt.public_url : row.payment_proof_url !== null ? `${apiBase()}${row.payment_proof_url}` : null;
              return (
                <tr key={row.id} className={cn("transition-colors hover:bg-emerald-500/[0.05]", i > 0 && "border-t border-border/50", i % 2 === 1 && "bg-muted/30")} data-testid="paid-table-row">
                  <td className={cn(CELL, "ps-4")}>
                    <button type="button" onClick={() => onOpenDetail(row)} className="hover:text-primary block max-w-44 truncate text-start font-medium transition-colors">
                      {row.student_name}
                    </button>
                  </td>
                  <td className={cn(CELL, "text-muted-foreground max-w-40 truncate text-xs")}>
                    {row.guardian_name && row.guardian_name !== row.student_name ? row.guardian_name : "—"}
                  </td>
                  <td className={cn(CELL, "text-muted-foreground max-w-40 truncate text-xs")}>
                    <span className={cn("me-1.5 rounded px-1.5 py-px text-[10px] font-semibold", PAID_KIND_TONE[paidKind(row)])} data-testid="paid-table-kind">
                      {t(paidKind(row) === "new" ? "purpose.NEW" : "purpose.RENEWAL")}
                    </span>
                    <span className="text-foreground font-semibold tabular-nums">#{formatNumber(row.sequence_no, locale)}</span> {row.label}
                  </td>
                  <td className={cn(CELL, "text-end")}>
                    <span className="inline-flex items-center gap-1 font-bold text-emerald-700 tabular-nums dark:text-emerald-300">
                      <BadgeCheck className="size-3.5" aria-hidden />
                      {formatMoney({ amount: paidAmount(row), currency: row.currency }, locale)}
                    </span>
                  </td>
                  <td className={cn(CELL, "text-xs font-medium")}>{methods}</td>
                  <td className={cn(CELL, "text-muted-foreground text-xs tabular-nums")}>{paidOn}</td>
                  <td className={cn(CELL, "text-muted-foreground max-w-32 truncate text-xs")} title={reference} data-testid="paid-table-reference">
                    {reference}
                  </td>
                  <td className={cn(CELL, "pe-4")}>
                    <div className="flex items-center justify-end gap-1">
                      {proof !== null && (
                        <a
                          href={proof}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={cn(ICON_BUTTON, "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300")}
                          aria-label={receipt !== null ? t("paid.openReceipt") : t("actions.viewProof")}
                          title={receipt !== null ? t("paid.openReceipt") : t("actions.viewProof")}
                        >
                          {receipt !== null ? <ExternalLink className="size-3.5" aria-hidden /> : <FileImage className="size-3.5" aria-hidden />}
                        </a>
                      )}
                      <Link
                        href={`/invoices?id=${row.invoice_id}`}
                        className={cn(ICON_BUTTON, "border-border/70 bg-muted/60 text-foreground/80 hover:bg-muted")}
                        aria-label={t("actions.viewInvoice")}
                        title={t("actions.viewInvoice")}
                      >
                        <Receipt className="size-3.5" aria-hidden />
                      </Link>
                      <button
                        type="button"
                        onClick={() => onOpenDetail(row)}
                        className={cn(ICON_BUTTON, "border-border/70 bg-muted/60 text-foreground/80 hover:bg-muted")}
                        aria-label={t("actions.viewLessons")}
                        title={t("actions.viewLessons")}
                      >
                        <BookOpenCheck className="size-3.5" aria-hidden />
                      </button>
                      {onUndo && row.can_undo_payment && (
                        <button
                          type="button"
                          onClick={() => onUndo(row)}
                          className={cn(ICON_BUTTON, "text-muted-foreground hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-300")}
                          aria-label={t("actions.undoPayment")}
                          title={t("actions.undoPayment")}
                          data-testid="paid-undo"
                        >
                          <Undo2 className="size-3.5" aria-hidden />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
