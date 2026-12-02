"use client";

import { ArrowLeft, Ban, ChevronLeft, ChevronRight, FileText, HandCoins, Info, Loader2, Lock, Pencil, PieChart, PiggyBank, Plus, Printer, Scale, TrendingDown, TrendingUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Panel, Tile, dayLabel, monthLabel, toMajorText, toMinor, todayLocal } from "@/components/accounting/accounting-ui";
import { ExportButton } from "@/components/accounting/export-button";
import { useAuth } from "@/components/auth-provider";
import { apiErrorMessage } from "@/components/groups/group-form";
import { fieldClass } from "@/components/groups/group-format";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAcademyDefaults } from "@/lib/academy-defaults";
import { createProfitDraw, getProfitMonth, updateProfitDraw, voidProfitDraw, type ProfitDraw, type ProfitMonth } from "@/lib/accounting-api";
import type { SheetColumn } from "@/lib/accounting-export";
import { formatMoney, formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/** "2026-11" moved by `n` months. */
function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * صرف من الأرباح (Lingo 2026-11-30, `profit_draws`, the owner alone): her month as she reads it —
 * the income, the expenses by category, the profit and its share of the income — and under it how
 * that profit was spent. A draw leaves an account like an expense, but it is not one: it comes out
 * of the profit once the profit is worked out.
 *
 * "التقرير الشهري": the same month as a report — the one the accountant used to bring at the end of
 * the month — to print, keep as a PDF, or take to Excel.
 */
export function ProfitDrawsScreen() {
  const t = useTranslations("accounting");
  const locale = useLocale();
  const thisMonth = todayLocal().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<ProfitMonth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [currency, setCurrency] = useState("");
  const [modal, setModal] = useState<"new" | { edit: ProfitDraw } | { void: ProfitDraw } | null>(null);
  const [report, setReport] = useState(false);
  const home = useAcademyDefaults().currency;

  // While the report is open, printing prints the report alone (globals.css: body.print-isolate).
  useEffect(() => {
    if (!report) return;
    document.body.classList.add("print-isolate");
    return () => document.body.classList.remove("print-isolate");
  }, [report]);

  const load = useCallback(async () => {
    try {
      setData(await getProfitMonth(month));
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err, t("profit.loadFailed")));
    }
  }, [month, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const done = (msg: string) => {
    setModal(null);
    setNotice(msg);
    void load();
  };

  const currencies = (data?.currencies ?? []).map((c) => c.currency);
  const cur = currencies.includes(currency) ? currency : (currencies.includes(home) ? home : (currencies[0] ?? home));
  const row = data?.currencies.find((c) => c.currency === cur) ?? null;
  const money = (v: number, c = cur) => formatMoney({ amount: v, currency: c || "EGP" }, locale);
  const cats = (data?.categories ?? []).filter((c) => c.currency === cur);
  const catTotal = cats.reduce((s, c) => s + c.amount_minor, 0);
  const draws = (data?.draws ?? []).filter((d) => d.currency === cur);
  const profit = row?.profit_minor ?? 0;
  const left = row?.left_minor ?? 0;
  const negative = "text-rose-600 dark:text-rose-400";
  const positive = "text-emerald-600 dark:text-emerald-400";

  if (report && data) {
    return <MonthReport data={data} currency={cur} onBack={() => setReport(false)} />;
  }

  return (
    <div className="space-y-5" data-testid="profit-draws">
      <div className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3 shadow-sm">
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))} className="hover:bg-muted rounded-lg p-2" aria-label={t("profit.prevMonth")} data-testid="profit-prev">
            <ChevronRight className="size-4 ltr:rotate-180" aria-hidden />
          </button>
          <p className="min-w-32 text-center text-sm font-semibold" data-testid="profit-month">
            {monthLabel(month, locale)}
          </p>
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            disabled={month >= thisMonth}
            className="hover:bg-muted rounded-lg p-2 disabled:opacity-30"
            aria-label={t("profit.nextMonth")}
            data-testid="profit-next"
          >
            <ChevronLeft className="size-4 ltr:rotate-180" aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {currencies.length > 1 &&
            currencies.map((c) => (
              <button key={c} type="button" onClick={() => setCurrency(c)} className={cn("rounded-full border px-3 py-1 text-xs font-semibold", c === cur ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")}>
                {c}
              </button>
            ))}
          <Button type="button" variant="outline" onClick={() => setReport(true)} disabled={!data} data-testid="profit-report-open">
            <FileText className="size-4" aria-hidden />
            {t("profit.report.open")}
          </Button>
          <Button type="button" onClick={() => setModal("new")} disabled={!data || data.accounts.length === 0} data-testid="profit-add">
            <Plus className="size-4" aria-hidden />
            {t("profit.add")}
          </Button>
        </div>
      </div>

      <p className="text-muted-foreground flex items-start gap-1.5 text-xs">
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t("profit.hint")}
      </p>

      {error && <AlertBanner variant="error" message={error} />}
      {notice && <AlertBanner variant="success" message={notice} onDismiss={() => setNotice(null)} />}
      {data && data.accounts.length === 0 && <AlertBanner variant="info" message={t("profit.noAccounts")} />}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="profit-tiles">
            <Tile label={t("profit.income")} value={money(row?.income_minor ?? 0)} icon={TrendingUp} accent="sky" hint={t("profit.incomeHint")} testId="profit-income" />
            <Tile label={t("profit.expenses")} value={money(row?.expenses_minor ?? 0)} icon={TrendingDown} accent="amber" hint={t("profit.expensesHint")} testId="profit-expenses" />
            <Tile
              label={t("profit.profit")}
              value={money(profit)}
              icon={Scale}
              accent={profit < 0 ? "rose" : "emerald"}
              tone={profit < 0 ? negative : positive}
              hint={row?.margin_percent != null ? t("profit.margin", { percent: formatNumber(row.margin_percent, locale) }) : t("profit.noMargin")}
              testId="profit-profit"
            />
            <Tile label={t("profit.drawn")} value={money(row?.drawn_minor ?? 0)} icon={HandCoins} accent="amber" testId="profit-drawn" />
            <Tile label={t("profit.left")} value={money(left)} icon={PiggyBank} accent={left < 0 ? "rose" : "emerald"} tone={left < 0 ? negative : undefined} testId="profit-left" />
          </div>

          {row && <HowWorkedOut row={row} biggest={cats[0] ?? null} money={money} />}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
            <Panel title={t("profit.byCategory")} icon={PieChart} accent="amber" className="lg:col-span-2" testId="profit-categories">
              {cats.length === 0 ? (
                <p className="text-muted-foreground py-6 text-center text-sm">{t("profit.noExpenses")}</p>
              ) : (
                <ul className="space-y-2">
                  {cats.map((c) => {
                    const share = catTotal > 0 ? Math.round((c.amount_minor / catTotal) * 100) : 0;
                    return (
                      <li key={c.name} className="text-sm">
                        <div className="flex justify-between gap-2">
                          <span className="break-words">{c.name}</span>
                          <span className="shrink-0 font-semibold tabular-nums">
                            {money(c.amount_minor)} <span className="text-muted-foreground text-xs font-normal">{share}%</span>
                          </span>
                        </div>
                        <div className="bg-muted mt-1 h-1.5 overflow-hidden rounded-full">
                          <div className="h-full rounded-full bg-[#eb6834] dark:bg-[#d95926]" style={{ width: `${share}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title={t("profit.howSpent")} icon={HandCoins} accent="emerald" className="lg:col-span-3" testId="profit-draws-list">
              {draws.length === 0 ? (
                <p className="text-muted-foreground py-6 text-center text-sm">{t("profit.noDraws")}</p>
              ) : (
                <ul className="divide-y">
                  {draws.map((d) => (
                    <li key={d.id} className="flex items-start gap-3 py-2.5" data-testid={`profit-draw-${d.id}`}>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium break-words">{d.purpose}</p>
                        <p className="text-muted-foreground mt-0.5 flex flex-wrap gap-x-2 text-xs">
                          <span>{dayLabel(d.drawn_on, locale)}</span>
                          <span>{t("profit.fromAccount", { account: d.account })}</span>
                          <span className="font-mono" dir="ltr">
                            {d.number}
                          </span>
                        </p>
                        {d.description && <p className="text-muted-foreground mt-0.5 text-xs break-words">{d.description}</p>}
                      </div>
                      <span className="shrink-0 font-semibold text-rose-700 tabular-nums dark:text-rose-300">{money(d.amount_minor, d.currency)}</span>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" onClick={() => setModal({ edit: d })} className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1.5" aria-label={t("profit.edit")} data-testid={`profit-edit-${d.id}`}>
                          <Pencil className="size-3.5" aria-hidden />
                        </button>
                        <button type="button" onClick={() => setModal({ void: d })} className="text-muted-foreground rounded-md p-1.5 hover:bg-rose-500/10 hover:text-rose-600" aria-label={t("profit.void")} data-testid={`profit-void-${d.id}`}>
                          <Ban className="size-3.5" aria-hidden />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-muted-foreground mt-3 border-t pt-2 text-[11px]">{t("profit.notExpense")}</p>
            </Panel>
          </div>
        </>
      )}

      {data && (modal === "new" || (modal !== null && typeof modal === "object" && "edit" in modal)) && (
        <DrawModal
          data={data}
          month={month}
          draw={modal === "new" ? null : modal.edit}
          onClose={() => setModal(null)}
          onDone={(msg) => done(msg)}
        />
      )}
      {modal !== null && typeof modal === "object" && "void" in modal && <VoidDrawModal draw={modal.void} onClose={() => setModal(null)} onDone={() => done(t("profit.voided"))} />}
    </div>
  );
}

/**
 * Each figure from the ones before it, in her own numbers (Lingo 2026-12-01: "ودول معرفش جم منين …
 * محتاجة افهم النقط دي"): the profit is the income less the expenses, what is left is the profit less
 * what was drawn — and, when either goes below zero, why.
 */
function HowWorkedOut({
  row,
  biggest,
  money,
}: {
  row: ProfitMonth["currencies"][number];
  biggest: { name: string; amount_minor: number } | null;
  money: (v: number) => string;
}) {
  const t = useTranslations("accounting");
  return (
    <section className="bg-muted/30 space-y-2 rounded-2xl border p-4 text-sm" data-testid="profit-explain">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold">
        <Info className="text-primary size-3.5" aria-hidden />
        {t("profit.explain.title")}
      </h3>
      <p className="tabular-nums" data-testid="profit-explain-profit">
        {t("profit.explain.profit", { income: money(row.income_minor), expenses: money(row.expenses_minor), profit: money(row.profit_minor) })}
      </p>
      <p className="tabular-nums" data-testid="profit-explain-left">
        {t("profit.explain.left", { profit: money(row.profit_minor), drawn: money(row.drawn_minor), left: money(row.left_minor) })}
      </p>
      {biggest && <p className="text-muted-foreground text-xs">{t("profit.explain.biggest", { name: biggest.name, amount: money(biggest.amount_minor) })}</p>}
      {row.profit_minor < 0 && (
        <p className="text-xs text-rose-700 dark:text-rose-300" data-testid="profit-explain-loss">
          {t("profit.explain.loss")}
        </p>
      )}
      {row.left_minor < 0 && (
        <p className="text-xs text-rose-700 dark:text-rose-300" data-testid="profit-explain-overdrawn">
          {t("profit.explain.overdrawn", { amount: money(-row.left_minor) })}
        </p>
      )}
    </section>
  );
}

type ReportRow = { section: string; item: string; amount: number | null };

/**
 * The month as a report, in her order (Lingo 2026-11-30): what came in, what went out by category,
 * the profit and its share, then how the profit was spent and what is left. Printing prints the
 * sheet alone; on a phone "Print" saves it as a PDF to keep or send.
 */
function MonthReport({ data, currency, onBack }: { data: ProfitMonth; currency: string; onBack: () => void }) {
  const t = useTranslations("accounting");
  const locale = useLocale();
  const { session } = useAuth();
  const row = data.currencies.find((c) => c.currency === currency) ?? null;
  const money = (v: number) => formatMoney({ amount: v, currency: currency || "EGP" }, locale);
  const cats = data.categories.filter((c) => c.currency === currency);
  const purposes = data.purposes.filter((p) => p.currency === currency);
  const draws = [...data.draws.filter((d) => d.currency === currency)].reverse();
  const month = monthLabel(data.month, locale);
  const title = t("profit.report.title", { month });
  const margin = row?.margin_percent != null ? `${formatNumber(row.margin_percent, locale)}%` : t("profit.report.none");

  const S = { income: t("profit.report.income"), expenses: t("profit.report.expenses"), profit: t("profit.report.profit"), spent: t("profit.report.spent") };
  const sheet: ReportRow[] = [
    { section: S.income, item: t("profit.report.incomeRow"), amount: row?.income_minor ?? 0 },
    ...cats.map((c) => ({ section: S.expenses, item: c.name, amount: c.amount_minor })),
    { section: S.expenses, item: t("profit.report.expensesTotal"), amount: row?.expenses_minor ?? 0 },
    { section: S.profit, item: t("profit.report.profitRow"), amount: row?.profit_minor ?? 0 },
    { section: S.profit, item: `${t("profit.report.marginRow")}: ${margin}`, amount: null },
    ...purposes.map((p) => ({ section: S.spent, item: p.purpose, amount: p.amount_minor })),
    { section: S.spent, item: t("profit.report.drawnTotal"), amount: row?.drawn_minor ?? 0 },
    { section: S.spent, item: t("profit.report.leftRow"), amount: row?.left_minor ?? 0 },
  ];
  const columns: SheetColumn<ReportRow>[] = [
    { header: t("profit.report.colSection"), width: 26, value: (r) => r.section },
    { header: t("profit.report.colItem"), width: 40, value: (r) => r.item },
    { header: `${t("profit.report.colAmount")} (${currency})`, kind: "money", value: (r) => r.amount },
  ];

  const line = (label: string, amount: number | string, opts: { strong?: boolean; tone?: string; testId?: string } = {}) => (
    <div className={cn("flex items-baseline justify-between gap-3 py-1.5", opts.strong && "border-t pt-2 font-bold")} data-testid={opts.testId}>
      <span className="break-words">{label}</span>
      <span className={cn("shrink-0 tabular-nums", opts.tone)}>{typeof amount === "number" ? money(amount) : amount}</span>
    </div>
  );
  const tone = (v: number) => (v < 0 ? "text-rose-600 dark:text-rose-400" : undefined);

  return (
    <div className="space-y-4" data-testid="profit-report-view">
      <div className="bg-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 shadow-sm" data-print-hide>
        <Button type="button" variant="ghost" onClick={onBack} className="gap-1.5" data-testid="profit-report-back">
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t("profit.report.back")}
        </Button>
        <div className="flex flex-wrap gap-2">
          <ExportButton name={`profit-report-${data.month}`} sheetName={title} columns={columns} rows={sheet} />
          <Button type="button" variant="outline" className="gap-1.5" onClick={() => window.print()} data-testid="profit-report-print">
            <Printer className="size-4" aria-hidden />
            {t("profit.report.print")}
          </Button>
        </div>
      </div>

      <article className="bg-card mx-auto max-w-3xl space-y-6 rounded-2xl border p-5 text-sm shadow-sm sm:p-8" data-print-area data-testid="profit-report">
        <header className="border-b pb-4">
          <p className="text-muted-foreground text-xs">{session?.academy?.displayName ?? ""}</p>
          <h2 className="mt-1 text-xl font-bold">{title}</h2>
        </header>

        <section>
          <h3 className="text-primary mb-1 font-semibold">{formatNumber(1, locale)}. {S.income}</h3>
          {line(t("profit.report.incomeRow"), row?.income_minor ?? 0, { strong: true, testId: "report-income" })}
        </section>

        <section>
          <h3 className="text-primary mb-1 font-semibold">{formatNumber(2, locale)}. {S.expenses}</h3>
          {cats.length === 0 ? <p className="text-muted-foreground py-1.5">{t("profit.noExpenses")}</p> : cats.map((c) => <div key={c.name}>{line(c.name, c.amount_minor)}</div>)}
          {line(t("profit.report.expensesTotal"), row?.expenses_minor ?? 0, { strong: true, testId: "report-expenses" })}
        </section>

        <section>
          <h3 className="text-primary mb-1 font-semibold">{formatNumber(3, locale)}. {S.profit}</h3>
          {line(t("profit.report.profitRow"), row?.profit_minor ?? 0, { strong: true, tone: tone(row?.profit_minor ?? 0), testId: "report-profit" })}
          {line(t("profit.report.marginRow"), margin, { testId: "report-margin" })}
          {(row?.profit_minor ?? 0) < 0 && <p className="text-muted-foreground mt-1 text-xs">{t("profit.explain.loss")}</p>}
        </section>

        <section>
          <h3 className="text-primary mb-1 font-semibold">{formatNumber(4, locale)}. {S.spent}</h3>
          {purposes.length === 0 ? <p className="text-muted-foreground py-1.5">{t("profit.noDraws")}</p> : purposes.map((p) => <div key={p.purpose}>{line(p.purpose, p.amount_minor)}</div>)}
          {line(t("profit.report.drawnTotal"), row?.drawn_minor ?? 0, { strong: true, testId: "report-drawn" })}
          {line(t("profit.report.leftRow"), row?.left_minor ?? 0, { strong: true, tone: tone(row?.left_minor ?? 0), testId: "report-left" })}
          {(row?.left_minor ?? 0) < 0 && <p className="text-muted-foreground mt-1 text-xs">{t("profit.explain.overdrawn", { amount: money(-(row?.left_minor ?? 0)) })}</p>}

          {draws.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <p className="text-muted-foreground mb-1 text-xs font-semibold">{t("profit.report.details")}</p>
              <table className="w-full min-w-[480px] text-xs">
                <thead className="text-muted-foreground border-b">
                  <tr>
                    <th className="py-1.5 text-start font-medium">{t("profit.report.colDate")}</th>
                    <th className="py-1.5 text-start font-medium">{t("profit.report.colPurpose")}</th>
                    <th className="py-1.5 text-start font-medium">{t("profit.report.colAccount")}</th>
                    <th className="py-1.5 text-end font-medium">{t("profit.report.colAmount")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {draws.map((d) => (
                    <tr key={d.id}>
                      <td className="py-1.5 whitespace-nowrap">{dayLabel(d.drawn_on, locale)}</td>
                      <td className="py-1.5">
                        {d.purpose}
                        {d.description && <span className="text-muted-foreground"> — {d.description}</span>}
                      </td>
                      <td className="py-1.5">{d.account}</td>
                      <td className="py-1.5 text-end tabular-nums">{money(d.amount_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <footer className="text-muted-foreground border-t pt-3 text-[11px]">{t("profit.report.prepared", { date: dayLabel(data.today, locale) })}</footer>
      </article>
    </div>
  );
}

/** Record a draw, or correct one (its account stays: void and draw again to move it). */
function DrawModal({ data, month, draw, onClose, onDone }: { data: ProfitMonth; month: string; draw: ProfitDraw | null; onClose: () => void; onDone: (msg: string) => void }) {
  const t = useTranslations("accounting");
  const locale = useLocale();
  const today = todayLocal();
  const [accountId, setAccountId] = useState(draw?.cash_account_id ?? data.accounts[0]?.id ?? "");
  const [amount, setAmount] = useState(draw ? toMajorText(draw.amount_minor) : "");
  const [on, setOn] = useState(draw?.drawn_on ?? today);
  const [profitMonth, setProfitMonth] = useState(draw?.profit_month ?? (month <= today.slice(0, 7) ? month : today.slice(0, 7)));
  const [purpose, setPurpose] = useState(draw?.purpose ?? "");
  const [description, setDescription] = useState(draw?.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currency = draw?.currency ?? data.accounts.find((a) => a.id === accountId)?.currency ?? "";
  // The months a draw may come out of: this one back a year, and the one it already has.
  const months = [...new Set([profitMonth, ...Array.from({ length: 13 }, (_, i) => shiftMonth(today.slice(0, 7), -i))])].sort().reverse();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (draw) {
        await updateProfitDraw(draw.id, { amount_minor: toMinor(amount), drawn_on: on, profit_month: profitMonth, purpose: purpose.trim(), description: description.trim() || null });
        onDone(t("profit.saved"));
      } else {
        const res = await createProfitDraw({ cash_account_id: accountId, amount_minor: toMinor(amount), drawn_on: on, profit_month: profitMonth, purpose: purpose.trim(), description: description.trim() || null });
        onDone(t("profit.recorded", { number: res.number }));
      }
    } catch (err) {
      setError(apiErrorMessage(err, t("treasury.saveFailed")));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={draw ? t("profit.editTitle", { number: draw.number }) : t("profit.newTitle")}
      size="md"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("collect.cancel")}
          </Button>
          <Button type="submit" form="profit-draw-form" disabled={busy || toMinor(amount) <= 0 || !accountId || purpose.trim() === ""} data-testid="profit-save">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("profit.save")}
          </Button>
        </>
      }
    >
      <form id="profit-draw-form" onSubmit={(e) => void submit(e)} className="space-y-4" data-testid="profit-draw-form">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            {t("profit.account")}
            <select className={cn(fieldClass, "mt-1.5")} value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={draw !== null} data-testid="profit-account">
              {draw && !data.accounts.some((a) => a.id === draw.cash_account_id) && <option value={draw.cash_account_id}>{draw.account}</option>}
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium">
            {t("collect.amount", { currency })}
            <input className={cn(fieldClass, "mt-1.5 text-lg font-semibold")} inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" data-testid="profit-amount" />
          </label>
          <label className="block text-sm font-medium">
            {t("profit.date")}
            <input type="date" className={cn(fieldClass, "mt-1.5")} value={on} max={today} onChange={(e) => setOn(e.target.value)} data-testid="profit-date" />
          </label>
          <label className="block text-sm font-medium">
            {t("profit.profitMonth")}
            <select className={cn(fieldClass, "mt-1.5")} value={profitMonth} onChange={(e) => setProfitMonth(e.target.value)} data-testid="profit-of-month">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m, locale)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm font-medium">
          {t("profit.purpose")}
          <input className={cn(fieldClass, "mt-1.5")} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder={t("profit.purposeHint")} maxLength={120} data-testid="profit-purpose" />
        </label>
        {data.known_purposes.length > 0 && (
          <div className="-mt-2 flex flex-wrap gap-1.5">
            {data.known_purposes.slice(0, 8).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPurpose(p)}
                className={cn("rounded-full border px-2.5 py-0.5 text-xs", purpose.trim() === p ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}
              >
                {p}
              </button>
            ))}
          </div>
        )}
        <label className="block text-sm font-medium">
          {t("profit.description")} <span className="text-muted-foreground font-normal">({t("collect.optional")})</span>
          <input className={cn(fieldClass, "mt-1.5")} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </label>
        <p className="text-muted-foreground text-xs">{t("profit.notExpense")}</p>
        {error && <AlertBanner variant="error" message={error} />}
      </form>
    </Modal>
  );
}

function VoidDrawModal({ draw, onClose, onDone }: { draw: ProfitDraw; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("accounting");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await voidProfitDraw(draw.id, reason.trim());
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err, t("treasury.saveFailed")));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("profit.voidTitle", { number: draw.number })}
      size="sm"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("collect.cancel")}
          </Button>
          <Button type="button" variant="destructive" onClick={() => void submit()} disabled={busy || reason.trim().length < 3} data-testid="profit-void-confirm">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("profit.voidConfirm")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm">{t("profit.voidWarning")}</p>
        <label className="block text-sm font-medium">
          {t("profit.voidReason")}
          <input className={cn(fieldClass, "mt-1.5")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus data-testid="profit-void-reason" />
        </label>
        {error && <AlertBanner variant="error" message={error} />}
      </div>
    </Modal>
  );
}
