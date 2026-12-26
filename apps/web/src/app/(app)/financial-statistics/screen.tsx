"use client";

import { BarChart3, Megaphone, Pencil, Plus, Receipt, Scale, Trash2, TrendingDown, TrendingUp, Users } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { dayLabel, toMajorText, toMinor } from "@/components/accounting/accounting-ui";
import { useAuth } from "@/components/auth-provider";
import { apiErrorMessage } from "@/components/groups/group-form";
import { fieldClass } from "@/components/groups/group-format";
import { CurrencyCards } from "@/components/dashboard/currency-cards";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { StatCard } from "@/components/ui/stat-card";
import { academyToday } from "@/lib/academy-clock";
import {
  RUNNING_EXPENSE_CATEGORIES,
  createRunningExpense,
  deleteRunningExpense,
  getInvoiceSummary,
  getProfitSummary,
  getRunningExpenses,
  updateRunningExpense,
  type InvoiceSummary,
  type ProfitSummary,
  type RunningExpense,
  type RunningExpenseCategory,
  type RunningExpensesPage,
} from "@/lib/api";
import { useCapability } from "@/lib/capabilities";
import { CURRENCIES } from "@/lib/countries";
import {
  academyCurrency,
  commonCurrency,
  owedByStudents,
  owedOnTypedNames,
  sumAs,
  totalIn,
  useDashboardRates,
  type CurrencyAmount,
  type MoneyTotal,
} from "@/lib/dashboard-money";
import { formatMoney } from "@/lib/money";
import { loadTeamSalaries } from "@/lib/month-costs";
import { cn } from "@/lib/utils";

/**
 * The financial statistics page: one month of the academy's money, read top to bottom.
 *
 *   currencies  what the month's bills brought in, a small card per currency; press one for its bills
 *   cards       salaries · expenses · net profit
 *   statement   what came in, what went out (teachers, team, expenses by category), what is left
 *   collection  the month's bills: invoiced, collected, still to come — and what students owe to date
 *   expenses    the lines typed by hand (an ad campaign, a tool, rent): add, correct, delete
 *   year        twelve months, revenue against costs; a month is a button
 *
 * Rebuilt 2026-12-08 (Ahmed: "clearer, more organised, only what matters, and expenses I add
 * myself"). It used to be eight cards, a donut, per-currency cards three times over, a rates table
 * and a list of invoices, and its two "net profit" figures disagreed. The month's net is worked out
 * once, in ONE currency (lib/dashboard-money, the same rule as the dashboards).
 *
 * What came in leads per currency, never as one converted total (Ahmed, 2026-12-26: the money really
 * received comes first, the total in Egyptian pounds is only a guide). So the currency cards open the
 * page, and the collection panel prints the real amounts with the converted total small beside them.
 * The statement alone stays converted: a subtraction needs one currency.
 *
 * Team salaries are the current monthly salaries, as before: there is no salary history to read a
 * past month from, so the year chart leaves them out rather than paint them on every month.
 */

const MONTHS_12 = Array.from({ length: 12 }, (_, i) => i + 1);

const EMPTY_SUMMARY: InvoiceSummary = { counts: { all: 0, OPEN: 0, CLOSED: 0, PAID: 0, PARTIALLY_PAID: 0, owing: 0 }, money: [] };

const CATEGORY_TONE: Record<RunningExpenseCategory, string> = {
  ADS: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
  TOOLS: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  RENT: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  UTILITIES: "bg-teal-100 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300",
  SUPPLIES: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
  OTHER: "bg-slate-200 text-slate-800 dark:bg-slate-500/20 dark:text-slate-200",
};

const selectClass =
  "border-input bg-background focus:border-primary focus:ring-primary/15 h-9 rounded-xl border px-3 text-sm outline-none transition-colors focus:ring-3";

// ── Money helpers ──────────────────────────────────────────────────────────────

/** A total as text: its one figure, or — with several currencies and no rate — each on its own. */
function figures(total: MoneyTotal, locale: string): string[] {
  if (total.minor !== null) return [formatMoney({ amount: total.minor, currency: total.currency }, locale)];
  return total.parts.map((p) => formatMoney({ amount: p.minor, currency: p.currency }, locale));
}

/** The real amounts behind a converted total ("$120 + EGP 4,000"), or null for a single currency. */
function partsText(total: MoneyTotal, locale: string): string | null {
  if (total.minor === null || total.parts.length < 2) return null;
  return total.parts.map((p) => formatMoney({ amount: p.minor, currency: p.currency }, locale)).join(" + ");
}

function monthName(year: number, month: number, locale: string, withYear = true): string {
  return new Intl.DateTimeFormat(locale, { month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

// ── Small pieces ───────────────────────────────────────────────────────────────

function Panel({
  icon: Icon,
  title,
  hint,
  action,
  children,
  testId,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
  className?: string;
}) {
  return (
    <section className={cn("bg-card rounded-2xl border p-4 shadow-sm sm:p-5", className)} data-testid={testId}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg">
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{title}</h2>
            {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
          </div>
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Skeleton({ className }: { className?: string }) {
  return <div className={cn("bg-muted animate-pulse rounded-xl", className)} aria-hidden />;
}

/** One line of the month's account: a label, the real amounts when converted, the figure. */
function StatementLine({
  label,
  hint,
  total,
  sign,
  tone,
  locale,
  testId,
  byCurrency = false,
}: {
  label: string;
  hint?: string | null;
  total: MoneyTotal;
  sign: "+" | "−";
  tone: string;
  locale: string;
  testId?: string;
  /** Lead with each currency's real amount; the converted total is only a small guide beside the label. */
  byCurrency?: boolean;
}) {
  const parts = partsText(total, locale);
  if (byCurrency && parts !== null) {
    return (
      <div className="py-2.5" data-testid={testId}>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-muted-foreground shrink-0 text-xs tabular-nums">≈ {figures(total, locale)[0]}</p>
        </div>
        {hint && <p className="text-muted-foreground text-xs break-words">{hint}</p>}
        <p className={cn("mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm font-semibold tabular-nums", tone)}>
          {total.parts.map((p) => (
            <span key={p.currency}>{formatMoney({ amount: p.minor, currency: p.currency }, locale)}</span>
          ))}
        </p>
      </div>
    );
  }
  return (
    <div className="flex items-start justify-between gap-3 py-2.5" data-testid={testId}>
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {(hint || parts) && <p className="text-muted-foreground text-xs break-words">{[hint, parts].filter(Boolean).join(" · ")}</p>}
      </div>
      <p className={cn("shrink-0 text-end text-sm font-semibold tabular-nums", tone)}>
        {figures(total, locale).map((f) => (
          <span key={f} className="block">
            {sign === "−" ? "− " : ""}
            {f}
          </span>
        ))}
      </p>
    </div>
  );
}

// ── The year, month by month ───────────────────────────────────────────────────

interface MonthPoint {
  month: number;
  revenue: number;
  costs: number;
}

function YearChart({
  data,
  selected,
  currency,
  locale,
  onPick,
  t,
}: {
  data: MonthPoint[];
  selected: number;
  currency: string;
  locale: string;
  onPick: (month: number) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const W = 720;
  const H = 190;
  const TOP = 10;
  const BOTTOM = 26;
  const chartH = H - TOP - BOTTOM;
  const max = Math.max(...data.flatMap((d) => [d.revenue, d.costs]), 1);
  const slot = W / 12;
  const bar = Math.min(slot * 0.28, 18);
  const short = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const money = (v: number) => formatMoney({ amount: v, currency }, locale);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="group" aria-label={t("year.revenue") + " / " + t("year.costs")}>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line key={f} x1={0} x2={W} y1={TOP + (1 - f) * chartH} y2={TOP + (1 - f) * chartH} stroke="currentColor" strokeOpacity={0.07} strokeWidth={1} />
      ))}
      {data.map((d, i) => {
        const cx = i * slot + slot / 2;
        const rev = d.revenue > 0 ? Math.max((d.revenue / max) * chartH, 3) : 0;
        const cost = d.costs > 0 ? Math.max((d.costs / max) * chartH, 3) : 0;
        const on = d.month === selected;
        const name = monthName(2024, d.month, locale, false);
        return (
          <g
            key={d.month}
            role="button"
            tabIndex={0}
            aria-pressed={on}
            aria-label={t("year.monthAria", { month: name, revenue: money(d.revenue), costs: money(d.costs) })}
            className="cursor-pointer outline-none [&:focus-visible>rect:first-child]:fill-current [&:hover>rect:first-child]:fill-current"
            onClick={() => onPick(d.month)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onPick(d.month);
              }
            }}
            data-testid={`year-month-${d.month}`}
          >
            {/* The whole column is the button, and wears a wash when it is the month on screen. */}
            <rect x={i * slot + 2} y={0} width={slot - 4} height={H} rx={8} className={on ? "fill-current" : "fill-transparent"} fillOpacity={on ? 0.07 : 0.04} />
            <rect x={cx - bar - 1.5} y={TOP + chartH - rev} width={bar} height={rev} rx={3} className="fill-emerald-500" />
            <rect x={cx + 1.5} y={TOP + chartH - cost} width={bar} height={cost} rx={3} className="fill-rose-400" />
            <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill="currentColor" fillOpacity={on ? 0.95 : 0.5} fontWeight={on ? 700 : 400}>
              {short.format(new Date(Date.UTC(2024, d.month - 1, 1)))}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ── Add / correct an expense ───────────────────────────────────────────────────

function ExpenseForm({
  editing,
  defaultCurrency,
  defaultDay,
  currencies,
  onClose,
  onSaved,
}: {
  editing: RunningExpense | null;
  defaultCurrency: string;
  defaultDay: string;
  currencies: string[];
  onClose: () => void;
  /** The day the saved line counts on, so the page can follow it to its month. */
  onSaved: (spentOn: string) => void;
}) {
  const t = useTranslations("financialStats.expenses");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [category, setCategory] = useState<RunningExpenseCategory>(editing?.category ?? "ADS");
  const [amount, setAmount] = useState(editing ? toMajorText(editing.amount_minor) : "");
  const [currency, setCurrency] = useState(editing?.currency ?? defaultCurrency);
  const [on, setOn] = useState(editing?.spent_on ?? defaultDay);
  const [note, setNote] = useState(editing?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = title.trim() !== "" && toMinor(amount) > 0 && on !== "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const input = { title: title.trim(), category, amount_minor: toMinor(amount), currency, spent_on: on, note: note.trim() === "" ? null : note.trim() };
    try {
      if (editing) await updateRunningExpense(editing.id, input);
      else await createRunningExpense(input);
      onSaved(on);
    } catch (err) {
      setError(apiErrorMessage(err, t("form.saveFailed")));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? t("form.editTitle") : t("form.newTitle")}
      size="md"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("form.cancel")}
          </Button>
          <Button type="submit" form="running-expense-form" disabled={!ready || busy} data-testid="running-expense-save">
            {t("form.save")}
          </Button>
        </>
      }
    >
      <form id="running-expense-form" onSubmit={(e) => void submit(e)} className="space-y-4">
        <label className="block text-sm font-medium">
          {t("form.name")}
          <input
            className={cn(fieldClass, "mt-1.5")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("form.namePlaceholder")}
            maxLength={120}
            autoFocus
            data-testid="running-expense-title"
          />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            {t("form.amount")}
            <input
              className={cn(fieldClass, "mt-1.5 text-lg font-semibold")}
              inputMode="decimal"
              dir="ltr"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
              data-testid="running-expense-amount"
            />
          </label>
          <label className="block text-sm font-medium">
            {t("form.currency")}
            <select className={cn(fieldClass, "mt-1.5")} value={currency} onChange={(e) => setCurrency(e.target.value)} data-testid="running-expense-currency">
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium">
            {t("form.category")}
            <select
              className={cn(fieldClass, "mt-1.5")}
              value={category}
              onChange={(e) => setCategory(e.target.value as RunningExpenseCategory)}
              data-testid="running-expense-category"
            >
              {RUNNING_EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`category.${c}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium">
            {t("form.date")}
            <input type="date" className={cn(fieldClass, "mt-1.5")} value={on} onChange={(e) => setOn(e.target.value)} data-testid="running-expense-date" />
          </label>
        </div>
        <label className="block text-sm font-medium">
          {t("form.note")} <span className="text-muted-foreground font-normal">({t("form.optional")})</span>
          <input className={cn(fieldClass, "mt-1.5")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </label>
        {error && <AlertBanner variant="error" message={error} />}
      </form>
    </Modal>
  );
}

// ── The page ───────────────────────────────────────────────────────────────────

export function FinancialStatisticsScreen() {
  const t = useTranslations("financialStats");
  const locale = useLocale();
  const { can, session } = useAuth();

  const allowed = can("invoice.read") && can("finance.overview");
  // A client on the accounts keeps its expenses in the treasury (Accounting ▸ Expenses), numbered
  // and paid from an account; a second list here would be the same money typed twice.
  const accountingOn = useCapability("accounting");
  const expensesOn = !accountingOn;
  const canExpenses = expensesOn && can("finance.expenses");
  const readsPayroll = can("payout.read");
  const readsStaff = can("staff.read");

  // The academy's month, not the device's: an owner abroad near midnight must not open last month.
  const today = academyToday();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const years = useMemo(() => Array.from({ length: 6 }, (_, i) => Number(today.slice(0, 4)) - i), [today]);

  const [summary, setSummary] = useState<InvoiceSummary | null>(null);
  const [allTime, setAllTime] = useState<InvoiceSummary | null>(null);
  const [yearProfit, setYearProfit] = useState<{ year: number; months: (ProfitSummary | null)[] } | null>(null);
  const [team, setTeam] = useState<{ amounts: CurrencyAmount[]; count: number } | null>(null);
  const [expenses, setExpenses] = useState<RunningExpensesPage | null>(null);
  const [failed, setFailed] = useState(false);

  const [form, setForm] = useState<{ editing: RunningExpense | null } | null>(null);
  const [removing, setRemoving] = useState<RunningExpense | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // Once: what students owe to date, and the team's monthly salaries.
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    getInvoiceSummary({})
      .then((r) => !cancelled && setAllTime(r))
      .catch(() => !cancelled && setAllTime(EMPTY_SUMMARY));
    // The same reader the dashboard's net profit uses (lib/month-costs).
    (readsStaff ? loadTeamSalaries() : Promise.resolve({ amounts: [], count: 0 }))
      .then((r) => !cancelled && setTeam(r))
      .catch(() => !cancelled && setTeam({ amounts: [], count: 0 }));
    return () => {
      cancelled = true;
    };
  }, [allowed, readsStaff]);

  // Per year: the twelve months of revenue and teacher salaries (the chart, and the month's own row).
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    setYearProfit(null);
    (readsPayroll ? Promise.all(MONTHS_12.map((m) => getProfitSummary(year, m).catch(() => null))) : Promise.resolve(MONTHS_12.map(() => null))).then(
      (months) => !cancelled && setYearProfit({ year, months }),
    );
    return () => {
      cancelled = true;
    };
  }, [allowed, readsPayroll, year]);

  // Per month: the month's bills.
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    setSummary(null);
    setFailed(false);
    getInvoiceSummary({ period_year: String(year), period_month: String(month) })
      .then((r) => !cancelled && setSummary(r))
      .catch(() => {
        if (cancelled) return;
        setSummary(EMPTY_SUMMARY);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [allowed, year, month]);

  const loadExpenses = useCallback(
    async (y: number, m: number) => {
      try {
        const page = await getRunningExpenses(y, m);
        setExpenses(page);
      } catch {
        setExpenses({ year: y, month: m, default_currency: "EGP", rows: [], by_month: [] });
        setFailed(true);
      }
    },
    [],
  );

  useEffect(() => {
    if (!allowed || !expensesOn) return;
    setExpenses(null);
    void loadExpenses(year, month);
  }, [allowed, expensesOn, year, month, loadExpenses]);

  // ── The month's amounts, per currency ────────────────────────────────────────
  const monthProfit = yearProfit?.year === year ? (yearProfit.months[month - 1] ?? null) : null;
  const monthRows = useMemo(() => (expenses && expenses.year === year && expenses.month === month ? expenses.rows : []), [expenses, year, month]);

  const billedAmounts = useMemo(() => (summary?.money ?? []).map((b) => ({ currency: b.currency, minor: b.billed_minor })), [summary]);
  const collectedAmounts = useMemo(() => (summary?.money ?? []).map((b) => ({ currency: b.currency, minor: b.collected_minor })), [summary]);
  const remainingAmounts = useMemo(() => (summary?.money ?? []).map((b) => ({ currency: b.currency, minor: Math.max(0, b.due_minor) })), [summary]);
  const dueAmounts = useMemo(() => owedByStudents(allTime?.money ?? []), [allTime]);
  const typedDueAmounts = useMemo(() => owedOnTypedNames(allTime?.money ?? []), [allTime]);
  const teacherAmounts = useMemo(() => (monthProfit?.rows ?? []).map((r) => ({ currency: r.currency, minor: r.payouts_minor })), [monthProfit]);
  const teamAmounts = useMemo(() => team?.amounts ?? [], [team]);
  const expenseAmounts = useMemo(() => monthRows.map((e) => ({ currency: e.currency, minor: e.amount_minor })), [monthRows]);

  const yearAmounts = useMemo(() => {
    const all: CurrencyAmount[] = [];
    for (const ps of yearProfit?.months ?? []) {
      for (const r of ps?.rows ?? []) {
        all.push({ currency: r.currency, minor: r.revenue_minor }, { currency: r.currency, minor: r.payouts_minor });
      }
    }
    for (const m of expenses?.by_month ?? []) all.push({ currency: m.currency, minor: m.total_minor });
    return all;
  }, [yearProfit, expenses]);

  const currency = academyCurrency(session?.academy?.defaultCurrency, collectedAmounts);
  const rateCurrencies = useMemo(
    () => [...billedAmounts, ...dueAmounts, ...typedDueAmounts, ...teacherAmounts, ...teamAmounts, ...expenseAmounts, ...yearAmounts].filter((a) => a.minor !== 0).map((a) => a.currency),
    [billedAmounts, dueAmounts, typedDueAmounts, teacherAmounts, teamAmounts, expenseAmounts, yearAmounts],
  );
  const { fx, pending: fxPending } = useDashboardRates(rateCurrencies);

  if (!allowed) {
    return <p className="text-muted-foreground text-sm">{t("noPermission")}</p>;
  }

  const monthLabel = monthName(year, month, locale);
  const loading = summary === null || yearProfit === null || team === null || (expensesOn && expenses === null) || fxPending;

  const collected = totalIn(collectedAmounts, currency, fx);
  const billed = totalIn(billedAmounts, currency, fx);
  const remaining = totalIn(remainingAmounts, currency, fx);
  const dueAll = totalIn(dueAmounts, currency, fx);
  const typedDue = totalIn(typedDueAmounts, currency, fx);
  const teachers = totalIn(teacherAmounts, currency, fx);
  const teamTotal = totalIn(teamAmounts, currency, fx);
  const salaries = totalIn([...teacherAmounts, ...teamAmounts], currency, fx);
  const spent = totalIn(expenseAmounts, currency, fx);

  // The net, once: everything that went out against what came in, in ONE currency.
  const out = [...teacherAmounts, ...teamAmounts, ...expenseAmounts];
  const netCurrency = commonCurrency([...collectedAmounts, ...out], currency, fx);
  const netIn = netCurrency === null ? 0 : sumAs(collectedAmounts, netCurrency, fx);
  const net = netCurrency === null ? null : netIn - sumAs(out, netCurrency, fx);
  const margin = net !== null && netIn > 0 ? Math.round((net / netIn) * 100) : null;
  const netText = net === null || netCurrency === null ? "—" : formatMoney({ amount: net, currency: netCurrency }, locale);
  const converted = [collected, salaries, spent].some((x) => x.converted && x.minor !== null);

  // Collection rate, in one currency.
  const rateCurrency = commonCurrency(billedAmounts, currency, fx);
  const billedOne = rateCurrency === null ? 0 : sumAs(billedAmounts, rateCurrency, fx);
  const rate = rateCurrency !== null && billedOne > 0 ? Math.min(100, Math.round((sumAs(collectedAmounts, rateCurrency, fx) / billedOne) * 100)) : null;

  // Expenses by category, biggest first (each in the page's one currency when they can be added up).
  const byCategory = RUNNING_EXPENSE_CATEGORIES.map((c) => ({
    category: c,
    total: totalIn(
      monthRows.filter((e) => e.category === c).map((e) => ({ currency: e.currency, minor: e.amount_minor })),
      currency,
      fx,
    ),
  }))
    .filter((c) => c.total.parts.length > 0)
    .sort((a, b) => (b.total.minor ?? 0) - (a.total.minor ?? 0));

  // The year chart.
  const chartCurrency = commonCurrency(yearAmounts, currency, fx);
  const points: MonthPoint[] =
    chartCurrency === null
      ? []
      : MONTHS_12.map((m) => {
          const rows = yearProfit?.months[m - 1]?.rows ?? [];
          const typed = (expenses?.by_month ?? []).filter((x) => x.month === m).map((x) => ({ currency: x.currency, minor: x.total_minor }));
          return {
            month: m,
            revenue: sumAs(rows.map((r) => ({ currency: r.currency, minor: r.revenue_minor })), chartCurrency, fx),
            costs: sumAs([...rows.map((r) => ({ currency: r.currency, minor: r.payouts_minor })), ...typed], chartCurrency, fx),
          };
        });
  const hasYear = points.some((p) => p.revenue > 0 || p.costs > 0);

  // The form's currencies: the academy's first, then whatever it already deals in, then the rest.
  const formCurrencies = [...new Set([expenses?.default_currency ?? currency, ...rateCurrencies.map((c) => c.toUpperCase()), ...CURRENCIES.map((c) => c.code)])];
  // A new line lands in the month on screen: today when that is this month, else its first day.
  const shownMonth = `${year}-${String(month).padStart(2, "0")}`;
  const defaultDay = today.startsWith(shownMonth) ? today : `${shownMonth}-01`;

  function afterSave(spentOn: string) {
    setForm(null);
    const y = Number(spentOn.slice(0, 4));
    const m = Number(spentOn.slice(5, 7));
    // Follow the line to the month it counts in, so it never seems to vanish.
    if (y !== year || m !== month) {
      if (years.includes(y)) {
        setYear(y);
        setMonth(m);
        return;
      }
    }
    void loadExpenses(year, month);
  }

  async function confirmRemove() {
    if (!removing || removeBusy) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await deleteRunningExpense(removing.id);
      setRemoving(null);
      void loadExpenses(year, month);
    } catch (err) {
      setRemoveError(apiErrorMessage(err, t("expenses.removeFailed")));
    } finally {
      setRemoveBusy(false);
    }
  }

  const netPositive = net === null || net >= 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* ── Title and the month on screen ─────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold tracking-tight">
          {t("title")} <span className="text-muted-foreground font-normal">· {monthLabel}</span>
        </h1>
        <div className="flex items-center gap-2">
          <select aria-label={t("period.month")} value={month} onChange={(e) => setMonth(Number(e.target.value))} className={selectClass} data-testid="stats-month">
            {MONTHS_12.map((m) => (
              <option key={m} value={m}>
                {monthName(2024, m, locale, false)}
              </option>
            ))}
          </select>
          <select aria-label={t("period.year")} value={year} onChange={(e) => setYear(Number(e.target.value))} className={selectClass} data-testid="stats-year">
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {failed && <AlertBanner variant="error" message={t("loadFailed")} />}

      {/* ── What came in, per currency; then what went out and what is left ── */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-[4.25rem]" />
          ))}
        </div>
      ) : (
        <>
          <CurrencyCards
            money={summary?.money ?? []}
            year={year}
            month={month}
            home={currency}
            fx={fx}
            locale={locale}
            out={[
              { key: "teachers", amounts: teacherAmounts },
              { key: "team", amounts: teamAmounts },
              { key: "expenses", amounts: expenseAmounts },
            ]}
            billsHref={accountingOn ? "/accounting" : "/invoices"}
          />
          <div className={cn("grid grid-cols-1 gap-3", expensesOn ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            <StatCard tone="violet" icon={Users} label={t("cards.salaries")} values={figures(salaries, locale)} hint={t("cards.salariesHint")} testId="stat-salaries" />
            {expensesOn && (
              <StatCard tone="amber" icon={Megaphone} label={t("cards.expenses")} values={figures(spent, locale)} hint={t("cards.expensesHint", { count: monthRows.length })} testId="stat-expenses" />
            )}
            <StatCard
              tone={netPositive ? "sky" : "rose"}
              icon={netPositive ? TrendingUp : TrendingDown}
              label={t("cards.net")}
              values={[netText]}
              hint={net === null ? t("cards.noRate") : margin === null ? undefined : net < 0 ? t("cards.netLoss") : t("cards.netHint", { margin })}
              testId="stat-net"
            />
          </div>
        </>
      )}

      {/* ── The month's account, and its collection ───────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Panel icon={Scale} title={t("statement.title")} hint={t("statement.hint", { month: monthLabel })} className="lg:col-span-3" testId="month-statement">
          {loading ? (
            <Skeleton className="h-48" />
          ) : (
            <>
              <div className="divide-y">
                <StatementLine label={t("statement.collected")} total={collected} sign="+" tone="text-emerald-700 dark:text-emerald-300" locale={locale} testId="line-collected" />
                <StatementLine label={t("statement.teachers")} total={teachers} sign="−" tone="text-foreground" locale={locale} testId="line-teachers" />
                {(team?.count ?? 0) > 0 && (
                  <StatementLine
                    label={t("statement.team")}
                    hint={t("statement.teamHint", { count: team?.count ?? 0 })}
                    total={teamTotal}
                    sign="−"
                    tone="text-foreground"
                    locale={locale}
                    testId="line-team"
                  />
                )}
                {expensesOn && (
                  <div>
                    <StatementLine label={t("statement.expenses")} total={spent} sign="−" tone="text-foreground" locale={locale} testId="line-expenses" />
                    {byCategory.length > 0 && (
                      <ul className="border-s-2 ms-1 mb-2.5 space-y-1 ps-3">
                        {byCategory.map((c) => (
                          <li key={c.category} className="text-muted-foreground flex items-center justify-between gap-3 text-xs">
                            <span>{t(`expenses.category.${c.category}`)}</span>
                            <span className="tabular-nums">{figures(c.total, locale).join(" + ")}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
              <div
                className={cn(
                  "mt-1 flex items-center justify-between gap-3 rounded-xl px-3.5 py-3",
                  netPositive ? "bg-emerald-500/10" : "bg-rose-500/10",
                )}
                data-testid="line-net"
              >
                <div>
                  <p className="text-sm font-semibold">{t("statement.net")}</p>
                  {margin !== null && <p className="text-muted-foreground text-xs">{t("statement.margin", { margin })}</p>}
                </div>
                <p className={cn("text-xl font-bold tabular-nums", netPositive ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>{netText}</p>
              </div>
              {(converted || net === null) && <p className="text-muted-foreground mt-2 text-[11px]">{net === null ? t("cards.noRate") : t("cards.converted")}</p>}
            </>
          )}
        </Panel>

        <Panel
          icon={Receipt}
          title={t("collection.title")}
          hint={t("collection.hint", { month: monthLabel })}
          className="lg:col-span-2"
          testId="month-collection"
          action={
            <Link href="/invoices" className="text-primary hover:text-primary/80 text-xs font-medium">
              {t("collection.invoices")}
            </Link>
          }
        >
          {loading ? (
            <Skeleton className="h-48" />
          ) : (
            <>
              {rate !== null && (
                <div className="mb-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-2xl font-bold tabular-nums">{rate}%</span>
                    <span className="text-muted-foreground text-xs">{t("collection.rate", { rate })}</span>
                  </div>
                  <div className="bg-muted mt-1.5 h-2 overflow-hidden rounded-full">
                    <div className="h-full rounded-full bg-emerald-500 transition-all duration-500" style={{ width: `${rate}%` }} />
                  </div>
                </div>
              )}
              <div className="divide-y">
                <StatementLine label={t("collection.billed")} total={billed} byCurrency sign="+" tone="text-foreground" locale={locale} testId="line-billed" />
                <StatementLine label={t("collection.collected")} total={collected} byCurrency sign="+" tone="text-emerald-700 dark:text-emerald-300" locale={locale} />
                <StatementLine label={t("collection.remaining")} total={remaining} byCurrency sign="+" tone="text-amber-700 dark:text-amber-300" locale={locale} testId="line-remaining" />
              </div>
              <div className="bg-muted/50 mt-2 rounded-xl px-3.5">
                <StatementLine
                  label={t("collection.dueAll")}
                  hint={t("collection.dueAllHint")}
                  total={dueAll}
                  byCurrency
                  sign="+"
                  tone="text-amber-700 dark:text-amber-300"
                  locale={locale}
                  testId="line-due-all"
                />
                {typedDueAmounts.length > 0 && (
                  <StatementLine
                    label={t("collection.typedNames")}
                    hint={t("collection.typedNamesHint")}
                    total={typedDue}
                    byCurrency
                    sign="+"
                    tone="text-muted-foreground"
                    locale={locale}
                    testId="line-due-typed"
                  />
                )}
              </div>
            </>
          )}
        </Panel>
      </div>

      {/* ── Expenses ──────────────────────────────────────────────────────── */}
      {expensesOn && (
        <Panel
          icon={Megaphone}
          title={t("expenses.title")}
          hint={t("expenses.hint")}
          testId="running-expenses"
          action={
            canExpenses ? (
              <Button type="button" onClick={() => setForm({ editing: null })} data-testid="running-expense-add">
                <Plus className="size-4" aria-hidden />
                {t("expenses.add")}
              </Button>
            ) : undefined
          }
        >
          {expenses === null ? (
            <Skeleton className="h-24" />
          ) : monthRows.length === 0 ? (
            <div className="text-muted-foreground rounded-xl border border-dashed px-4 py-8 text-center text-sm">
              <p>{t("expenses.empty", { month: monthLabel })}</p>
              <p className="mt-1 text-xs">{t("expenses.emptyHint")}</p>
            </div>
          ) : (
            <>
              <ul className="divide-y">
                {monthRows.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5" data-testid="running-expense-row">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        <span className="break-words">{e.title}</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", CATEGORY_TONE[e.category])}>{t(`expenses.category.${e.category}`)}</span>
                      </p>
                      <p className="text-muted-foreground text-xs break-words">
                        {[dayLabel(e.spent_on, locale), e.note, e.by ? t("expenses.by", { name: e.by }) : null].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <p className="text-sm font-semibold tabular-nums">{formatMoney({ amount: e.amount_minor, currency: e.currency }, locale)}</p>
                    {canExpenses && (
                      <div className="flex items-center gap-1">
                        <Button type="button" variant="ghost" size="icon" onClick={() => setForm({ editing: e })} aria-label={`${t("expenses.edit")} — ${e.title}`}>
                          <Pencil className="size-4" aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="text-rose-600 hover:text-rose-700"
                          onClick={() => {
                            setRemoveError(null);
                            setRemoving(e);
                          }}
                          aria-label={`${t("expenses.remove")} — ${e.title}`}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="mt-1 flex items-center justify-between gap-3 border-t pt-3 text-sm font-semibold" data-testid="running-expenses-total">
                <span>{t("expenses.total", { month: monthLabel })}</span>
                <span className="tabular-nums">{figures(spent, locale).join(" + ")}</span>
              </div>
            </>
          )}
        </Panel>
      )}

      {/* ── The year ──────────────────────────────────────────────────────── */}
      <Panel icon={BarChart3} title={t("year.title", { year })} hint={t("year.hint")} testId="year-chart">
        {yearProfit === null || (expensesOn && expenses === null) || fxPending ? (
          <Skeleton className="h-44" />
        ) : chartCurrency === null ? (
          <p className="text-muted-foreground rounded-xl border border-dashed px-4 py-8 text-center text-sm">{t("year.noRate")}</p>
        ) : !hasYear ? (
          <p className="text-muted-foreground rounded-xl border border-dashed px-4 py-8 text-center text-sm">{t("year.noData", { year })}</p>
        ) : (
          <>
            <YearChart data={points} selected={month} currency={chartCurrency} locale={locale} onPick={setMonth} t={t} />
            <div className="text-muted-foreground mt-2 flex items-center justify-center gap-5 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-emerald-500" />
                {t("year.revenue")}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-rose-400" />
                {t("year.costs")}
              </span>
            </div>
          </>
        )}
      </Panel>

      {form && (
        <ExpenseForm
          editing={form.editing}
          defaultCurrency={expenses?.default_currency ?? currency}
          defaultDay={defaultDay}
          currencies={formCurrencies}
          onClose={() => setForm(null)}
          onSaved={afterSave}
        />
      )}

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t("expenses.removeTitle")}
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setRemoving(null)} disabled={removeBusy}>
              {t("expenses.form.cancel")}
            </Button>
            <Button type="button" variant="destructive" onClick={() => void confirmRemove()} disabled={removeBusy} data-testid="running-expense-remove-confirm">
              {t("expenses.remove")}
            </Button>
          </>
        }
      >
        {removing && (
          <p className="text-sm">
            {t("expenses.removeBody", { title: removing.title, amount: formatMoney({ amount: removing.amount_minor, currency: removing.currency }, locale) })}
          </p>
        )}
        {removeError && <AlertBanner variant="error" message={removeError} className="mt-3" />}
      </Modal>
    </div>
  );
}
