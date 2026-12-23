"use client";

import { ChartNoAxesCombined, Download, ReceiptText, Server, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/ui/toast";
import { exportRowsToExcel } from "@/lib/export-excel";
import { formatNumber } from "@/lib/money";
import { accountsHref, runRate } from "../accounts/books";
import { useBooks } from "../accounts/use-books";
import { useLedger } from "../accounts/use-ledger";
import { dayText, moneyText } from "../format";
import { PageHead } from "../page-head";
import { PfDetail, PfDialog, PfMetric, PfPanel, PfTabs } from "../parts";
import { deskToday, usePlatformData } from "../platform-data";
import { useLeads } from "../sales/use-leads";
import { belongsTo } from "../scope";
import { PfTable, type PfColumn } from "../table";
import { useAddress } from "../use-address";
import type { MoneyLine } from "../work";
import { ConversionTab } from "./conversion-tab";
import { MarginTab } from "./margin-tab";
import { funnel, HOME, inPounds, isForeign, monthOfServices, paymentsIn, PERFORMANCE_TABS, RANGES, renewals, type Books, type Figures, type PerformanceTab, type Range } from "./performance";
import { Trend } from "./trend";
import { useRates } from "./use-rates";

const tabHref = (tab: PerformanceTab) => (tab === "summary" ? "/admin/performance" : `/admin/performance?tab=${tab}`);

/** «أداء الشركة»: what the month brought in against what it cost, by service and by client, and what may grow next. */
export function PerformanceScreen() {
  const t = useTranslations("platform.performance");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const toast = useToast();
  const { can } = useAuth();
  // Someone who may only read the clients is shown the clients' numbers, and no money.
  const manages = can("platform.manage");
  const { sources, scope, now, refresh } = usePlatformData();
  const [address, set] = useAddress(["tab", "q", "order", "range", "page"]);
  const tab: PerformanceTab = manages ? (PERFORMANCE_TABS.find((key) => key === address.tab) ?? "summary") : "summary";
  const { ledger, failed } = useLedger(manages);
  const { clients, company, dues } = sources;
  const today = company?.today ?? dues?.today ?? deskToday(now);
  const month = today.slice(0, 7);
  const { fx, ready } = useRates(isForeign(ledger ?? []));
  const books = useMemo<Books | null>(
    () => (ledger === null || company === null || !ready ? null : { payments: ledger, clients, desk: company, fx }),
    [ledger, company, clients, fx, ready],
  );
  const figures = useMemo(() => (books === null ? null : monthOfServices(books, scope, month)), [books, scope, month]);
  const monthName = dayText(today, locale, { month: "long" });
  const nameOf = (key: Figures["key"]) => (key === "other" || key === "shared" ? t(`line.${key}`) : tPanel(`scope.${key}`));

  const save = () => {
    if (figures === null) return;
    const pounds = (minor: number | null) => (minor === null ? null : minor / 100);
    void exportRowsToExcel({
      fileName: `${t("file")}-${month}`,
      sheetName: monthName,
      rightToLeft: locale === "ar",
      rows: [...figures.lines.map((line) => ({ name: nameOf(line.key), line })), ...(scope === "all" ? [{ name: t("total"), line: figures.total }] : [])],
      columns: [
        { header: t("column.service"), value: (row) => row.name },
        { header: t("column.accounts"), value: (row) => row.line.accounts, numeric: true },
        { header: t("column.income"), value: (row) => pounds(row.line.income), numeric: true },
        { header: t("column.direct"), value: (row) => pounds(row.line.direct), numeric: true },
        { header: t("column.spent"), value: (row) => pounds(row.line.spent), numeric: true },
        { header: t("column.net"), value: (row) => pounds(row.line.net), numeric: true },
      ],
    }).catch(() => toast.error(tPanel("accounts.exportFailed")));
  };
  const exporting = (label: string, testid: string) => (
    <button type="button" className="pf-btn" disabled={figures === null} onClick={save} data-testid={testid}>
      <Download size={17} aria-hidden />
      {label}
    </button>
  );

  return (
    <>
      <PageHead title={tPanel("section.performance")} sub={tPanel(`scope.${scope}`)} start="performance" action={manages && exporting(t("exportReport"), "performance-export")} />
      <div className="pf-ui pf-pile" data-testid="performance">
        {manages && (
          <PfTabs
            label={tPanel("section.performance")}
            current={tab}
            tabs={PERFORMANCE_TABS.map((key) => ({ key, label: t(`tab.${key}`), href: tabHref(key) }))}
            onPick={(key) => set({ tab: key === "summary" ? "" : key, page: "" })}
            data-testid="performance-tabs"
          />
        )}
        {manages && books === null && failed && (
          <div className="pf-note" role="alert" data-testid="performance-failed">
            <span>{t("failed")}</span>
            <button type="button" onClick={refresh}>
              {tPanel("today.retry")}
            </button>
          </div>
        )}
        {figures !== null && figures.left.length > 0 && (
          <div className="pf-note" data-testid="performance-left">
            <span>{t("left", { amount: moneyText(figures.left, locale) })}</span>
          </div>
        )}
        {tab === "margin" ? (
          <MarginTab books={books} month={month} monthName={monthName} search={address.q} highest={address.order === "high"} page={Number(address.page) || 0} set={set} />
        ) : tab === "conversion" ? (
          <ConversionTab ledger={ledger} today={today} monthName={monthName} />
        ) : (
          <>
            {manages && (
              <>
                <Metrics figures={figures} month={month} monthName={monthName} onCosts={() => set({ tab: "margin" })} />
                <Services figures={figures} nameOf={nameOf} title={t("services", { month: monthName })} converted={fx !== null} action={exporting(t("export"), "services-export")} />
              </>
            )}
            <div className={manages ? "pf-board" : undefined}>
              {manages && (
                <Trend
                  payments={books === null ? null : paymentsIn(books.payments, clients, scope)}
                  fx={fx}
                  today={today}
                  range={(RANGES.find((key) => key === address.range) ?? "30") as Range}
                  onRange={(range) => set({ range: range === "30" ? "" : range })}
                />
              )}
              {manages ? <Growth fx={fx} ready={ready} /> : <PfPanel title={t("growth.title")} data-testid="growth"><div className="pf-pad"><ClientCounts /></div></PfPanel>}
            </div>
          </>
        )}
      </div>
    </>
  );
}

const pounds = (minor: number): MoneyLine[] => [{ currency: HOME, minor }];

function Metrics({ figures, month, monthName, onCosts }: { figures: ReturnType<typeof monthOfServices> | null; month: string; monthName: string; onCosts: () => void }) {
  const t = useTranslations("platform.performance");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const [asked, setAsked] = useState(false);
  const total = figures?.total ?? null;
  const say = (minor: number | null | undefined) => (minor === null || minor === undefined ? "—" : moneyText(pounds(minor), locale));
  const unknown = figures?.unknown ?? 0;

  return (
    <div className="pf-metrics">
      <PfMetric label={t("metric.income", { month: monthName })} value={say(total?.income)} icon={Wallet} href={accountsHref("payments", month)} data-testid="metric-income" />
      <PfMetric
        label={t("metric.direct")}
        value={say(total?.direct)}
        note={unknown > 0 ? t("unknownCosts", { count: unknown, n: formatNumber(unknown, locale) }) : undefined}
        icon={Server}
        tone="violet"
        href={tabHref("margin")}
        onPick={onCosts}
        data-testid="metric-direct"
      />
      <PfMetric label={t("metric.spent")} value={say(total?.spent)} icon={ReceiptText} tone="orange" href={accountsHref("expenses")} data-testid="metric-spent" />
      <PfMetric label={t("metric.net")} value={say(total?.net)} icon={ChartNoAxesCombined} tone="green" onPick={() => setAsked(true)} data-testid="metric-net" />
      {asked && (
        <PfDialog title={t("metric.net")} onClose={() => setAsked(false)} data-testid="net-explained">
          <div className="pf-fields">
            <div className="pf-explain">{t("netExplain", { month: monthName })}</div>
            {total !== null && (
              <div>
                <PfDetail label={t("metric.income", { month: monthName })}>{say(total.income)}</PfDetail>
                <PfDetail label={t("metric.direct")}>{say(0 - (total.direct ?? 0))}</PfDetail>
                <PfDetail label={t("metric.spent")}>{say(0 - total.spent)}</PfDetail>
                <PfDetail label={t("metric.net")}>{say(total.net)}</PfDetail>
              </div>
            )}
          </div>
          <div className="pf-foot">
            <button type="button" className="pf-btn pf-primary" onClick={() => setAsked(false)}>
              {tPanel("close")}
            </button>
          </div>
        </PfDialog>
      )}
    </div>
  );
}

/** The month by service, one line each, and the shared costs taken off once under them. */
function Services({
  figures,
  nameOf,
  title,
  converted,
  action,
}: {
  figures: ReturnType<typeof monthOfServices> | null;
  nameOf: (key: Figures["key"]) => string;
  title: string;
  converted: boolean;
  action: React.ReactNode;
}) {
  const t = useTranslations("platform.performance");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { failed } = usePlatformData();
  const amount = (minor: number | null) => (minor === null ? "—" : formatNumber(minor / 100, locale));
  const columns: PfColumn<Figures>[] = [
    { key: "service", label: t("column.service"), cell: (line) => nameOf(line.key) },
    { key: "accounts", label: t("column.accounts"), cell: (line) => (line.accounts === null ? "—" : formatNumber(line.accounts, locale)) },
    { key: "income", label: t("column.income"), cell: (line) => amount(line.income) },
    { key: "direct", label: t("column.direct"), cell: (line) => amount(line.direct) },
    { key: "spent", label: t("column.spent"), cell: (line) => amount(line.spent) },
    { key: "net", label: t("column.net"), cell: (line) => <span dir="ltr">{amount(line.net)}</span> },
  ];

  return (
    <PfPanel title={title} action={action} data-testid="services-month">
      {figures === null ? (
        <div className="pf-empty">
          <strong>{failed.includes("company") ? tPanel("costs.unread") : tPanel("loading")}</strong>
        </div>
      ) : (
        <PfTable columns={columns} rows={figures.lines} rowKey={(line) => line.key} data-testid="services-table" />
      )}
      <div className="pf-pad">
        <small>
          {t("note")}
          {converted && ` ${t("converted")}`}
        </small>
      </div>
    </PfPanel>
  );
}

/** How many clients, by where they stand, and the people who use the system through them. */
function ClientCounts() {
  const t = useTranslations("platform.performance.growth");
  const locale = useLocale();
  const { sources, known, scope } = usePlatformData();
  const mine = useMemo(() => sources.clients.filter((c) => belongsTo(c, scope)), [sources.clients, scope]);
  const n = (value: number) => (known.has("clients") ? formatNumber(value, locale) : "—");
  const at = (status: string) => n(mine.filter((c) => c.status === status).length);
  const sum = (key: "student_count" | "teacher_count") => n(mine.reduce((all, c) => all + (c[key] ?? 0), 0));

  return (
    <>
      <PfDetail label={t("active")} data-testid="growth-active">{at("ACTIVE")}</PfDetail>
      <PfDetail label={t("trials")} data-testid="growth-trials">{at("TRIAL")}</PfDetail>
      <PfDetail label={t("suspended")} data-testid="growth-suspended">{at("SUSPENDED")}</PfDetail>
      <PfDetail label={t("people")} data-testid="growth-people">
        {sum("student_count")} / {sum("teacher_count")}
      </PfDetail>
    </>
  );
}

/** «مؤشرات النمو»: what is paid every month, what renews soon, who is trying, and how many leads subscribe. */
function Growth({ fx, ready }: { fx: ReturnType<typeof useRates>["fx"]; ready: boolean }) {
  const t = useTranslations("platform.performance.growth");
  const locale = useLocale();
  const { sources, known, scope } = usePlatformData();
  const { books } = useBooks();
  const { leads } = useLeads();
  const { clients, dues } = sources;
  const monthly = useMemo(() => (books === null ? null : runRate(books.deals, books.accounts, clients, scope)), [books, clients, scope]);
  const coming = useMemo(() => renewals(dues, clients, scope), [dues, clients, scope]);
  const chances = useMemo(() => (leads === null ? null : funnel(leads, scope)), [leads, scope]);
  // Brought to pounds where every line can be; otherwise each currency is said as it is.
  const money = (lines: MoneyLine[] | null) => {
    if (lines === null || !ready) return "—";
    const { minor, left } = inPounds(lines, fx);
    return moneyText(left.length > 0 ? lines : pounds(minor), locale);
  };

  return (
    <PfPanel title={t("title")} data-testid="growth">
      <div className="pf-pad">
        <PfDetail label={t("monthly")} data-testid="growth-monthly">{money(monthly)}</PfDetail>
        <PfDetail label={t("renewals")} data-testid="growth-renewals">{money(known.has("dues") ? coming : null)}</PfDetail>
        <ClientCounts />
        <PfDetail label={t("lost")} data-testid="growth-lost">{chances === null ? "—" : formatNumber(chances.stages.LOST ?? 0, locale)}</PfDetail>
        <PfDetail label={t("won")} data-testid="growth-won">{chances?.won === null || chances === null ? "—" : `${formatNumber(chances.won, locale)}%`}</PfDetail>
      </div>
    </PfPanel>
  );
}
