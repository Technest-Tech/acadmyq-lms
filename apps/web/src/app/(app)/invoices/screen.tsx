"use client";

import { AlertTriangle, ListChecks, Lock, Plus, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { BillStateBadge, billState } from "@/components/invoices/bill-state";
import { BillStats, type BillView } from "@/components/invoices/bill-stats";
import { ClosePeriodModal } from "@/components/invoices/close-period-modal";
import { DueDateChip } from "@/components/invoices/due-date";
import { InvoiceDetailModal } from "@/components/invoices/invoice-detail-modal";
import { InvoiceRowActions } from "@/components/invoices/invoice-row-actions";
import { QuickBillModal } from "@/components/invoices/quick-bill-modal";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DataTable, RailSelect, type ColumnDef, type FilterDef } from "@/components/ui/data-table";
import { academyTimeZone, academyToday } from "@/lib/academy-clock";
import {
  apiFetch,
  getInvoiceSummary,
  getLateBillCounts,
  toQueryString,
  type BillPayMessage,
  type DataTableQuery,
  type InvoiceSummary,
  type ListResult,
} from "@/lib/api";
import { avatarTone, initials } from "@/lib/avatar";
import { useCapability } from "@/lib/capabilities";
import { type ExcelColumn } from "@/lib/export-excel";
import { formatMoney } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";

// ── Invoice list row shape (mirrors the API response) ──────────────────────────

export interface InvoiceRow {
  id: string;
  kind: "AUTO" | "MANUAL";
  payer_name: string;
  payer_type: "GUARDIAN" | "STUDENT";
  period_month: number;
  period_year: number;
  status: "OPEN" | "CLOSED" | "PAID" | "PARTIALLY_PAID" | "VOID";
  total_minor: number;
  amount_paid_minor: number;
  currency: string;
  public_token: string;
  created_at: string;
  /** The family the bill belongs to — the parent even when it is addressed to one child; null for a typed name. */
  guardian_name: string | null;
  /** The children the bill is for (its lines' students, else the family's active children). */
  children: string[];
  /** A hand-made bill still unpaid a day after it was raised (GET /api/invoices/follow-up). */
  needs_follow_up: boolean;
  /** A custom bill nothing is paid on and nothing stands behind — it can be deleted. */
  can_delete?: boolean;
  /** The desk recorded its payment by hand and may take it back. */
  can_undo_payment?: boolean;
  /** The academy-local day a hand-made bill is to be paid by, if one was set. */
  due_on?: string | null;
  /** What the bill is for: its first line's description, and how many lines it has. */
  description?: string | null;
  line_count?: number;
  /** The ready WhatsApp message of a hand-made bill still owed; null on any other bill. */
  pay_message?: BillPayMessage | null;
}

// ── Cells ─────────────────────────────────────────────────────────────────────

/** The bill reads as the family's: the parent's name, even on a bill addressed to one child. */
function payerLabel(row: InvoiceRow): string {
  return row.guardian_name ?? row.payer_name;
}

/** Who pays, and under the name the children it is for: one column, so the money fits beside it. */
function PayerCell({ row }: { row: InvoiceRow }) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const name = payerLabel(row);
  // A child who pays for themselves would only repeat the name above.
  const children = row.children.filter((child) => child !== name);
  return (
    <div className="flex items-center gap-2.5">
      <span
        className={cn("flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white shadow-sm", avatarTone(name))}
        aria-hidden
      >
        {initials(name)}
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="font-semibold break-words">{name}</span>
        {children.length > 0 ? (
          <span className="text-muted-foreground text-xs break-words" data-testid={`invoice-children-${row.id}`}>
            {new Intl.ListFormat(locale, { type: "conjunction" }).format(children)}
          </span>
        ) : row.guardian_name === null && row.children.length === 0 ? (
          <span className="text-muted-foreground text-xs">{t("payerTyped")}</span>
        ) : null}
      </div>
    </div>
  );
}

/** When a hand-made bill was raised. A late one with no pay-by date says so here: the date chip cannot. */
function CreatedCell({ row }: { row: InvoiceRow }) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const created = new Date(row.created_at);
  const days = Math.max(1, Math.floor((Date.now() - created.getTime()) / 86_400_000));
  const timeZone = academyTimeZone();
  const tag = numeralLocale(locale);
  return (
    <div className="flex flex-col" title={new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short", timeZone }).format(created)}>
      <span className="text-muted-foreground whitespace-nowrap tabular-nums">
        {new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeZone }).format(created)}
      </span>
      {row.needs_follow_up && !row.due_on && (
        <span
          className="inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap text-red-600 dark:text-red-400"
          data-testid={`invoice-follow-up-${row.id}`}
        >
          <AlertTriangle className="size-3 shrink-0" aria-hidden />
          {t("followUpRow", { ago: new Intl.RelativeTimeFormat(tag, { numeric: "auto" }).format(-days, "day") })}
        </span>
      )}
    </div>
  );
}

/** Nothing left to pay on the bill (or it was voided). */
function isSettled(row: InvoiceRow): boolean {
  return billState(row) !== "unpaid" && billState(row) !== "part";
}

/** The academy's current month as one number, comparable with a bill's `year * 12 + month`. */
function thisMonth(): number {
  const today = academyToday();
  return Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7));
}

/** The server's own "late" for a lesson bill: its month is over, or (billed ahead) its pay-by date is. */
function isLateLessonBill(row: InvoiceRow): boolean {
  return row.needs_follow_up || (!isSettled(row) && row.period_year * 12 + row.period_month < thisMonth());
}

/** The month a lesson bill is for, with "late" under it once it is. */
function PeriodCell({ row }: { row: InvoiceRow }) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const late = isLateLessonBill(row);
  return (
    <div className="flex flex-col">
      <span className={cn("font-medium whitespace-nowrap", !late && "text-muted-foreground")}>
        {monthLabel(row.period_year, row.period_month, locale)}
      </span>
      {late && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400" data-testid={`invoice-late-${row.id}`}>
          <AlertTriangle className="size-3 shrink-0" aria-hidden />
          {t("late")}
        </span>
      )}
    </div>
  );
}

/** The bill's total. Only a part-paid one says more: the badge beside it already says the rest. */
function AmountCell({ row }: { row: InvoiceRow }) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const state = billState(row);
  return (
    <div className="flex flex-col items-end">
      <span className={cn("font-bold tabular-nums", state === "void" && "text-muted-foreground font-medium line-through")}>
        {formatMoney({ amount: row.total_minor, currency: row.currency }, locale)}
      </span>
      {state === "part" && (
        <span className="text-xs font-semibold whitespace-nowrap text-orange-700 tabular-nums dark:text-orange-300" data-testid={`invoice-left-${row.id}`}>
          {t("leftAmount", { amount: formatMoney({ amount: row.total_minor - row.amount_paid_minor, currency: row.currency }, locale) })}
        </span>
      )}
    </div>
  );
}

/** What a hand-made bill is for: its first line, "+N" when there are more. */
function DescriptionCell({ row }: { row: InvoiceRow }) {
  const t = useTranslations("invoices");
  const extra = Math.max(0, (row.line_count ?? 1) - 1);
  if (!row.description) return <span className="text-muted-foreground">—</span>;
  return (
    <p className="max-w-64 text-sm leading-snug" title={row.description} data-testid={`invoice-description-${row.id}`}>
      <span className="line-clamp-2">{row.description}</span>
      {extra > 0 && <span className="text-muted-foreground text-xs"> · {t("moreLines", { count: extra })}</span>}
    </p>
  );
}

// ── Columns ───────────────────────────────────────────────────────────────────

function monthLabel(year: number, month: number, locale: string): string {
  return new Intl.DateTimeFormat(numeralLocale(locale), { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
}

/** The lesson bills: who, which month, how much, where it stands. */
function useAutoColumns(): ColumnDef<InvoiceRow>[] {
  const t = useTranslations("invoices");
  return [
    { key: "payer", header: t("colGuardian"), sortKey: "payer_name", render: (row) => <PayerCell row={row} /> },
    { key: "period", header: t("colPeriod"), sortKey: "period", render: (row) => <PeriodCell row={row} /> },
    { key: "amount", header: t("colTotal"), sortKey: "total_minor", className: "text-end", render: (row) => <AmountCell row={row} /> },
    { key: "status", header: t("colStatus"), render: (row) => <BillStateBadge bill={row} /> },
  ];
}

/**
 * The hand-made bills (Ahmed 2026-11-22: "a table, not cards"): who, what for, how much, where it
 * stands, by when, and when it was raised.
 */
function useManualColumns(): ColumnDef<InvoiceRow>[] {
  const t = useTranslations("invoices");
  return [
    { key: "payer", header: t("colGuardian"), sortKey: "payer_name", render: (row) => <PayerCell row={row} /> },
    { key: "description", header: t("liDescription"), render: (row) => <DescriptionCell row={row} /> },
    { key: "amount", header: t("colTotal"), sortKey: "total_minor", className: "text-end", render: (row) => <AmountCell row={row} /> },
    { key: "status", header: t("colStatus"), render: (row) => <BillStateBadge bill={row} /> },
    {
      key: "due_on",
      header: t("due.label"),
      sortKey: "due_on",
      className: "whitespace-nowrap",
      render: (row) => <DueDateChip dueOn={row.due_on} settled={isSettled(row)} testId={`invoice-due-${row.id}`} />,
    },
    { key: "created", header: t("colCreated"), sortKey: "created_at", render: (row) => <CreatedCell row={row} /> },
  ];
}

/** Export columns for the invoice list — flat values (no badges), shared by both tabs. */
function useInvoiceExportColumns(manual: boolean): ExcelColumn<InvoiceRow>[] {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const money = (row: InvoiceRow, amount: number) => formatMoney({ amount, currency: row.currency }, locale);

  return [
    { header: t("colGuardian"), value: (row) => payerLabel(row), width: 26 },
    { header: t("colChildren"), value: (row) => row.children.join("، "), width: 30 },
    ...(manual
      ? [
          {
            header: t("colCreated"),
            value: (row: InvoiceRow) =>
              new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: academyTimeZone() }).format(new Date(row.created_at)),
            width: 22,
          },
          { header: t("followUpColumn"), value: (row: InvoiceRow) => (row.needs_follow_up ? t("followUpYes") : "") },
          { header: t("liDescription"), value: (row: InvoiceRow) => row.description ?? "", width: 34 },
          { header: t("due.label"), value: (row: InvoiceRow) => row.due_on ?? "" },
        ]
      : []),
    { header: t("colPeriod"), value: (row) => monthLabel(row.period_year, row.period_month, locale) },
    { header: t("colStatus"), value: (row) => t(`state.${billState(row)}`) },
    { header: t("currency"), value: (row) => row.currency },
    { header: t("colTotal"), value: (row) => money(row, row.total_minor) },
    { header: t("amountPaid"), value: (row) => money(row, row.amount_paid_minor) },
    { header: t("balanceDue"), value: (row) => money(row, isSettled(row) ? 0 : row.total_minor - row.amount_paid_minor) },
  ];
}

// ── One list: its cards, its filters, its table ───────────────────────────────

type Tab = "auto" | "manual";

const VIEW_FILTER: Record<BillView, Record<string, string>> = {
  owing: { status: "OWING" },
  late: { late: "1" },
  part: { status: "PARTIALLY_PAID" },
  paid: { status: "PAID" },
  void: { status: "VOID" },
  all: {},
};
const VIEWS = Object.keys(VIEW_FILTER) as BillView[];

/** What the server files each tab's bills under (InvoiceController::SOURCE_SQL). */
const SOURCE: Record<Tab, { source: "lessons" | "hand"; kind?: string }> = {
  // The automatic bills, and the few that became MANUAL on the way (re-issued without the package
  // lessons, moved with a child): they are on no other list.
  auto: { source: "lessons" },
  // Only what the desk typed: a package's or a subscription's bill is MANUAL too, but those are
  // chased on their own Due pages (Ahmed 2026-11-22).
  manual: { source: "hand", kind: "MANUAL" },
};

/** The months the lesson bills can be narrowed to: the coming one (billed ahead), then two years back. */
function recentMonths(): string[] {
  return Array.from({ length: 25 }, (_, i) => {
    const index = thisMonth() - i; // counted from 0, so the current month's number is the coming month
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
  });
}

function BillList({
  tab,
  month,
  onMonth,
  refreshToken,
  onOpen,
  onChanged,
}: {
  tab: Tab;
  /** "YYYY-MM", or "" for every month. Only the lesson bills have one. */
  month: string;
  onMonth: (month: string) => void;
  refreshToken: number;
  onOpen: (id: string) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const manual = tab === "manual";
  // The lesson bills open on what is still owed, every month of it: they used to open on the current
  // month, and a family's unpaid bill from the month before was nowhere on the screen.
  const [view, setView] = useState<BillView>(manual ? "all" : "owing");
  const [summary, setSummary] = useState<InvoiceSummary | null>(null);
  const [summaryState, setSummaryState] = useState<"loading" | "ready" | "failed">("loading");

  const autoColumns = useAutoColumns();
  const manualColumns = useManualColumns();
  const exportColumns = useInvoiceExportColumns(manual);
  const months = useMemo(recentMonths, []);
  const [periodYear, periodMonth] = month === "" ? ["", ""] : [month.slice(0, 4), String(Number(month.slice(5)))];

  useEffect(() => {
    let live = true;
    setSummaryState("loading");
    getInvoiceSummary({ ...SOURCE[tab], ...(periodYear ? { period_year: periodYear, period_month: periodMonth } : {}) })
      .then((res) => {
        if (!live) return;
        setSummary(res);
        setSummaryState("ready");
      })
      .catch(() => {
        if (!live) return;
        setSummary(null);
        setSummaryState("failed");
      });
    return () => {
      live = false;
    };
  }, [tab, periodYear, periodMonth, refreshToken]);

  const fetcher = useCallback(
    (q: DataTableQuery): Promise<ListResult<InvoiceRow>> =>
      apiFetch(
        `/api/invoices${toQueryString({
          ...q,
          filter: {
            ...(q.filter ?? {}),
            ...SOURCE[tab],
            ...VIEW_FILTER[view],
            ...(periodYear ? { period_year: periodYear, period_month: periodMonth } : {}),
          },
        })}`,
      ),
    [tab, view, periodYear, periodMonth],
  );

  const dueFilter: FilterDef = {
    key: "due",
    label: t("due.filter"),
    options: [
      { value: "overdue", label: t("due.filterOverdue") },
      { value: "upcoming", label: t("due.filterUpcoming") },
      { value: "none", label: t("due.filterNone") },
    ],
  };

  // Money still owed is read oldest first: who has waited longest is who to call.
  const oldestFirst = view === "owing" || view === "late";
  const sort = manual ? "created_at" : "period";

  return (
    <div className="space-y-4">
      <BillStats summary={summary} failed={summaryState === "failed"} loading={summaryState === "loading"} view={view} onView={setView} />

      <DataTable<InvoiceRow>
        fetcher={fetcher}
        columns={manual ? manualColumns : autoColumns}
        getRowId={(row) => row.id}
        searchable
        searchPlaceholder={t("searchPlaceholder")}
        viewKey={`${view}:${month}`}
        defaultSort={oldestFirst ? sort : `-${sort}`}
        railFilters={
          <>
            <RailSelect
              label={t("colStatus")}
              value={view}
              onChange={(v) => setView(v as BillView)}
              options={VIEWS.map((v) => ({ value: v, label: t(`views.${v}`) }))}
              active={view !== "all"}
              testId="bills-view"
            />
            {!manual && (
              <RailSelect
                label={t("filterMonth")}
                value={month}
                onChange={onMonth}
                options={[
                  { value: "", label: t("allMonths") },
                  ...months.map((m) => ({ value: m, label: monthLabel(Number(m.slice(0, 4)), Number(m.slice(5)), locale) })),
                ]}
                active={month !== ""}
                testId="bills-month"
              />
            )}
          </>
        }
        filters={manual ? [dueFilter] : []}
        onRowClick={(row) => onOpen(row.id)}
        rowClassName={(row) => (manual && view !== "late" && row.needs_follow_up ? "bg-red-50/60 dark:bg-red-950/20" : undefined)}
        rowActions={(row) => <InvoiceRowActions row={row} onView={() => onOpen(row.id)} onChanged={onChanged} />}
        emptyMessage={view === "all" ? t(manual ? "manualEmpty" : "empty") : t(`emptyViews.${view}`)}
        emptyAction={
          view === "all" ? undefined : (
            <Button type="button" size="sm" variant="outline" onClick={() => setView("all")}>
              {t("showAll")}
            </Button>
          )
        }
        testId={manual ? "manual-invoices-table" : "invoices-table"}
        exportConfig={{
          fileName: manual ? "invoices-manual" : "invoices-automatic",
          sheetName: t(`tabs.${tab}`),
          columns: exportColumns,
        }}
        refreshToken={refreshToken}
      />
    </div>
  );
}

// ── Screen ─────────────────────────────────────────────────────────────────────

// Hand-made bills lead (Ahmed 2026-11-17): they are where the daily work is now.
const TABS: ReadonlyArray<{ key: Tab; icon: typeof Sparkles }> = [
  { key: "manual", icon: ListChecks },
  { key: "auto", icon: Sparkles },
];

/**
 * Invoices screen (Sprint 7 + Sprint 9, rebuilt 2026-12-26). Permission-gated by invoice.read. Two
 * tabs, the bills typed at the desk (first and open by default) and the lesson bills; each is a line
 * of cards with its table right under them. `/invoices?id=…` opens that bill, whichever list it is on.
 */
export function InvoicesScreen() {
  const t = useTranslations("invoices");
  const { can } = useAuth();
  // A centre's bills never close: there is no month to shut.
  const centre = useCapability("centre");
  const router = useRouter();
  const pathname = usePathname();
  const linkedId = useSearchParams()?.get("id") || null;

  const [tab, setTab] = useState<Tab>("manual");
  const [month, setMonth] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [lateCounts, setLateCounts] = useState<Record<Tab, number>>({ manual: 0, auto: 0 });
  const [refreshToken, setRefreshToken] = useState(0);
  const canRead = can("invoice.read");

  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);
  // Stable: these windows hold text inputs, and a fresh onClose each render steals their focus.
  const closeCreate = useCallback(() => setCreateOpen(false), []);
  const closeDetail = useCallback(() => {
    setPickedId(null);
    // Opened from a link: the address would open it again on the next refresh.
    if (linkedId !== null) router.replace(pathname, { scroll: false });
    refresh();
  }, [linkedId, pathname, refresh, router]);

  useEffect(() => {
    if (!canRead) return;
    let live = true;
    getLateBillCounts()
      .then((late) => live && setLateCounts({ manual: late.hand, auto: late.lessons }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [canRead, refreshToken]);

  if (!canRead) {
    return <p className="text-muted-foreground text-sm">{t("noPermission")}</p>;
  }

  return (
    <div className="space-y-4">
      <h1 className="sr-only">{t("title")}</h1>

      {/* The two lists, and at the row's end the open one's own action. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label={t("title")} className="bg-card flex min-w-full flex-1 gap-1 rounded-xl border p-1 shadow-sm sm:max-w-sm sm:min-w-0">
          {TABS.map(({ key, icon: Icon }) => {
            const selected = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={selected}
                title={t(key === "auto" ? "panelAutoHint" : "panelManualHint")}
                onClick={() => setTab(key)}
                data-testid={`invoices-tab-${key}`}
                className={cn(
                  "flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  selected ? "bg-primary/10 text-primary ring-primary/20 ring-1" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span>{t(`tabs.${key}`)}</span>
                {/* The same number as the tab's own "late" card. */}
                {lateCounts[key] > 0 && (
                  <span
                    className="bg-destructive inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold text-white tabular-nums"
                    aria-label={t("lateTitle", { count: lateCounts[key] })}
                    title={t("lateTitle", { count: lateCounts[key] })}
                    data-testid={`invoices-tab-late-${key}`}
                  >
                    {lateCounts[key] > 99 ? "99+" : lateCounts[key]}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {tab === "manual" && can("invoice.create") && (
          <Button type="button" size="lg" onClick={() => setCreateOpen(true)} data-testid="manual-new-bill">
            <Plus className="size-4" aria-hidden />
            {t("manualNew")}
          </Button>
        )}
        {tab === "auto" && can("invoice.close") && !centre && (
          <Button type="button" size="lg" variant="outline" className="bg-card" onClick={() => setCloseOpen(true)} data-testid="invoices-close-period">
            <Lock className="size-3.5" aria-hidden />
            {t("closePeriod")}
          </Button>
        )}
      </div>

      {flash && <AlertBanner variant="success" message={flash} onDismiss={() => setFlash(null)} />}

      <div role="tabpanel" aria-label={t(`tabs.${tab}`)}>
        {/* Its own list per tab: what one is narrowed to means nothing on the other. */}
        <BillList key={tab} tab={tab} month={tab === "auto" ? month : ""} onMonth={setMonth} refreshToken={refreshToken} onOpen={setPickedId} onChanged={refresh} />
      </div>

      <QuickBillModal
        open={createOpen}
        onClose={closeCreate}
        onCreated={refresh}
        onView={(id) => {
          setCreateOpen(false);
          setPickedId(id);
        }}
      />

      <InvoiceDetailModal invoiceId={pickedId ?? linkedId} onClose={closeDetail} />

      {/* Mounted as it opens, so it starts on the month the list is showing. */}
      {closeOpen && (
        <ClosePeriodModal
          open
          defaultYear={month !== "" ? Number(month.slice(0, 4)) : undefined}
          defaultMonth={month !== "" ? Number(month.slice(5)) : undefined}
          onClose={() => setCloseOpen(false)}
          onSuccess={(closed, period) => {
            setCloseOpen(false);
            setFlash(t("closePeriodSuccess", { count: closed, period }));
            refresh();
          }}
        />
      )}
    </div>
  );
}
