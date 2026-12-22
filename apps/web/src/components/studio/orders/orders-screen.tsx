"use client";

import { Download, Inbox, ListFilter, Lock, SearchX, ShoppingBag } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCourseOrders, type OrderTab } from "@/components/courses/use-course-orders";
import type { CourseOrderRow, CourseSalesSummary } from "@/lib/api";
import { formatMoney, formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioChip, StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioInitial, StudioList, StudioListRow } from "../list";
import { useNextStep } from "../next-step";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { studioFieldClass, StudioSearch, StudioTabs } from "../toolbar";
import { ORDER_TONE, OrderDialog } from "./order-dialog";

/**
 * The studio's orders (`/lms/sales`): every order by its state, what waits for a decision first.
 *
 * It opens on the orders under review when there are any, otherwise on all of them. Search, course,
 * dates, pages and the Excel file are `useCourseOrders`, the same as the school's sales desk; a row
 * opens the studio's one order dialog. After a decision the list and the counts are read again, and
 * so is the frame's own data, so the sidebar's badge follows.
 *
 * Money collected is shown one currency at a time and never added across two.
 */
export function StudioOrdersScreen() {
  const t = useTranslations("studio");
  const tSales = useTranslations("courses.sales");
  const { can } = useAuth();
  const { refresh: refreshStudio } = useStudioData();
  const allowed = can("course_order.read");

  const [openId, setOpenId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exportProblem, setExportProblem] = useState<string | null>(null);

  const queue = useCourseOrders({
    initialTab: null,
    enabled: allowed,
    onTruncated: () => setExportProblem(tSales("exportTruncated")),
    onExportFailed: () => setExportProblem(t("orders.exportFailed")),
  });
  const { summary, rows, total, pages, page, setPage, courses, loading, failed, tab, setTab, filters, setFilter, filtered } = queue;

  if (!allowed) return <StudioEmpty icon={Lock} title={t("overview.noAccess")} />;

  const stats = summary?.stats ?? null;
  // Nothing was ever ordered: no tabs of zeros and nothing to search, only what to do next.
  const none = stats?.orders === 0 && !filtered;

  return (
    <div data-testid="studio-orders">
      <StudioPageHeader
        title={t("nav.lmsSales")}
        subtitle={summary && <Collected summary={summary} />}
        action={
          none ? undefined : (
            <StudioButton
              icon={Download}
              disabled={queue.exporting || total === 0}
              onClick={() => {
                setExportProblem(null);
                void queue.exportAll();
              }}
              data-testid="studio-orders-export"
            >
              {queue.exporting ? tSales("exporting") : tSales("export")}
            </StudioButton>
          )
        }
      />

      {exportProblem !== null && (
        <StudioNote tone="wait" className="mb-[14px] lg:mb-5">
          {exportProblem}
        </StudioNote>
      )}

      <StudioPanel flush aria-busy={loading}>
        {/* Until the counts have said which tab to open on, there is only the loading state. */}
        {tab !== null && !none && (
          <>
            <StudioTabs<OrderTab>
              label={t("orders.tabs")}
              value={tab}
              onChange={setTab}
              options={orderTabs(stats, tab).map((value) => ({
                value,
                label: value === "all" ? tSales("tab.all") : tSales(`status.${value as CourseOrderRow["status"]}`),
                // The counts are of every order; next to a searched list they would say something else.
                count: stats === null || filtered ? undefined : tabCount(stats, value),
              }))}
              className="pt-1"
            />

            <div className="border-studio-rule flex flex-wrap items-end gap-2.5 border-b px-4 py-3.5 md:px-6">
              <StudioSearch
                value={filters.search}
                onChange={(search) => setFilter({ search })}
                label={t("orders.search")}
                placeholder={t("orders.searchPlaceholder")}
                className="min-w-0 flex-1 basis-40"
              />
              <StudioButton
                icon={ListFilter}
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((open) => !open)}
                className="min-h-[42px] md:hidden"
              >
                {tSales("filters")}
              </StudioButton>
              <div className={cn("w-full grid-cols-2 gap-2.5 md:flex md:w-auto md:items-end", filtersOpen ? "grid" : "hidden")}>
                {courses.length > 0 && (
                  <select
                    aria-label={t("orders.course")}
                    value={filters.courseId}
                    onChange={(e) => setFilter({ courseId: e.target.value })}
                    className={cn(studioFieldClass, "col-span-2 md:w-44")}
                  >
                    <option value="">{t("orders.allCourses")}</option>
                    {courses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.title}
                      </option>
                    ))}
                  </select>
                )}
                <DateField label={tSales("from")} value={filters.from} onChange={(from) => setFilter({ from })} />
                <DateField label={tSales("to")} value={filters.to} onChange={(to) => setFilter({ to })} />
              </div>
              {filtered && (
                <StudioButton kind="quiet" onClick={queue.clearFilters} className="min-h-[42px]">
                  {t("orders.clear")}
                </StudioButton>
              )}
            </div>
          </>
        )}

        {failed ? (
          <div className="p-4 md:p-6">
            <StudioNote
              tone="bad"
              data-testid="studio-orders-failed"
              action={
                <StudioButton size="sm" onClick={queue.refresh}>
                  {t("overview.sales.retry")}
                </StudioButton>
              }
            >
              {t("orders.failed")}
            </StudioNote>
          </div>
        ) : rows.length === 0 && loading ? (
          <div className="grid grid-cols-1 gap-3 p-4 md:p-6" data-testid="studio-orders-loading">
            <StudioSkeleton className="h-12 w-full" />
            <StudioSkeleton className="h-12 w-full" />
            <StudioSkeleton className="h-12 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <NoOrders none={none} filtered={filtered} tab={tab} onClear={queue.clearFilters} onAll={() => setTab("all")} />
        ) : (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            <OrderRows rows={rows} onOpen={setOpenId} />
            {pages > 1 && (
              <div className="border-studio-rule flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 md:px-6">
                <PageOf page={page} pages={pages} total={total} />
                <div className="flex gap-2">
                  <StudioButton size="sm" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>
                    {tSales("prev")}
                  </StudioButton>
                  <StudioButton size="sm" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>
                    {tSales("next")}
                  </StudioButton>
                </div>
              </div>
            )}
          </div>
        )}
      </StudioPanel>

      <OrderDialog
        orderId={openId}
        onClose={() => setOpenId(null)}
        onDecided={() => {
          queue.refresh();
          refreshStudio();
        }}
      />
    </div>
  );
}

/* ─── Tabs ────────────────────────────────────────────────────────────────────────────────── */

/** What waits comes first. Refunded and cancelled orders get a tab once there are any. */
function orderTabs(stats: CourseSalesSummary["stats"] | null, current: OrderTab | null): OrderTab[] {
  const rare = (["REFUNDED", "CANCELLED"] as const).filter((s) => current === s || (stats !== null && tabCount(stats, s) > 0));
  return ["UNDER_REVIEW", "all", "AWAITING_PAYMENT", "PAID", "REJECTED", ...rare];
}

function tabCount(stats: CourseSalesSummary["stats"], tab: OrderTab): number {
  switch (tab) {
    case "UNDER_REVIEW":
      return stats.under_review;
    case "AWAITING_PAYMENT":
      return stats.awaiting_payment;
    case "needs_action":
      return stats.under_review + stats.awaiting_payment;
    case "PAID":
      return stats.paid;
    case "REJECTED":
      return stats.rejected;
    case "REFUNDED":
      return stats.refunded;
    case "CANCELLED":
      return stats.cancelled;
    case "all":
      return stats.orders;
  }
}

/* ─── The money line ──────────────────────────────────────────────────────────────────────── */

/** Collected so far and this month, each currency by itself. Nothing at all before the first sale. */
function Collected({ summary }: { summary: CourseSalesSummary }) {
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const lines = summary.revenue_by_currency ?? [];
  if (lines.length === 0) return null;

  const money = (amount: number, currency: string) => formatMoney({ amount, currency }, locale, { trimZeroDecimals: true });

  return (
    <span className="flex flex-wrap gap-x-4" data-testid="studio-orders-collected">
      {lines.map((line) => (
        <span key={line.currency}>
          {tSales("stat.revenue")}:{" "}
          <strong className="text-studio-ink whitespace-nowrap">{money(line.revenue_minor, line.currency)}</strong>
          {line.this_month_minor > 0 && (
            <span className="whitespace-nowrap">
              {" "}
              ({tSales("stat.thisMonth", { amount: money(line.this_month_minor, line.currency) })})
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

function PageOf({ page, pages, total }: { page: number; pages: number; total: number }) {
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  return (
    <p className="text-studio-muted text-[13px]">
      {tSales("pageOf", { page: formatNumber(page, locale), pages: formatNumber(pages, locale), total: formatNumber(total, locale) })}
    </p>
  );
}

/* ─── The rows ────────────────────────────────────────────────────────────────────────────── */

/** Closer than the kit's default, so the five columns fit beside the sidebar without scrolling. */
const CELL = "md:px-3 md:first:ps-6 md:last:pe-6";

function OrderRows({ rows, onOpen }: { rows: CourseOrderRow[]; onOpen: (id: string) => void }) {
  const t = useTranslations("studio");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const day = new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium" });

  const cells = rows.map((row, i) => {
    const buyer = row.buyer_name ?? row.buyer_email ?? t("overview.review.unknownBuyer");
    return {
      row,
      buyer,
      tone: i % 2 === 1 ? ("warm" as const) : ("blue" as const),
      item: row.item_title ?? row.course_title ?? "—",
      amount: formatMoney({ amount: row.price_minor, currency: row.currency }, locale, { trimZeroDecimals: true }),
      method: row.payment_method_type ? tSales(`method.${row.payment_method_type}`) : null,
      date: row.created_at ? day.format(new Date(row.created_at)) : "—",
      status: <StudioChip tone={ORDER_TONE[row.status]}>{tSales(`status.${row.status}`)}</StudioChip>,
      label: t("orders.open", { name: buyer, number: row.order_number }),
    };
  });
  const book = <span className="text-studio-muted text-[13px]">{tSales("itemBook")}</span>;

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-orders-cards">
        {cells.map(({ row, buyer, tone, item, amount, method, date, status, label }) => (
          <StudioListRow
            key={row.id}
            onClick={() => onOpen(row.id)}
            label={label}
            leading={<StudioInitial name={buyer} tone={tone} className="self-start" />}
            title={buyer}
            meta={
              <span className="grid grid-cols-1 gap-1.5">
                <span>
                  <bdi>{item}</bdi>
                  {row.item_type === "PRODUCT" && <> · {book}</>}
                </span>
                <span>
                  <strong className="text-studio-ink whitespace-nowrap">{amount}</strong>
                  {method && ` · ${method}`}
                </span>
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {status}
                  <span>{date}</span>
                </span>
              </span>
            }
          />
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-orders-table">
        <StudioTable
          caption={t("nav.lmsSales")}
          head={
            <>
              <StudioTh className={CELL}>{tSales("col.buyer")}</StudioTh>
              <StudioTh className={CELL}>{t("orders.item")}</StudioTh>
              <StudioTh className={CELL}>{tSales("col.amount")}</StudioTh>
              <StudioTh className={CELL}>{tSales("col.status")}</StudioTh>
              <StudioTh className={CELL}>{tSales("col.date")}</StudioTh>
            </>
          }
        >
          {cells.map(({ row, buyer, tone, item, amount, method, date, status, label }) => (
            <StudioTr key={row.id} onClick={() => onOpen(row.id)}>
              <StudioTd className={CELL}>
                <button
                  type="button"
                  aria-label={label}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(row.id);
                  }}
                  className="studio-focus group flex min-h-10 min-w-[9rem] items-center gap-3 rounded-[6px] text-start"
                >
                  <StudioInitial name={buyer} tone={tone} />
                  <span className="min-w-0">
                    <span className="group-hover:text-studio-blue-ink block font-bold [overflow-wrap:anywhere]">{buyer}</span>
                    <span className="text-studio-muted block text-[13px] whitespace-nowrap">
                      <bdi>{row.order_number}</bdi>
                    </span>
                  </span>
                </button>
              </StudioTd>
              <StudioTd className={CELL}>
                <span className="block min-w-[7rem] [overflow-wrap:anywhere]">
                  <bdi>{item}</bdi>
                </span>
                {row.item_type === "PRODUCT" && book}
              </StudioTd>
              <StudioTd className={cn(CELL, "whitespace-nowrap")}>
                <span className="block font-bold">{amount}</span>
                {method && <span className="text-studio-muted block text-[13px]">{method}</span>}
              </StudioTd>
              <StudioTd className={CELL}>{status}</StudioTd>
              <StudioTd className={cn(CELL, "text-studio-muted whitespace-nowrap")}>{date}</StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}

/* ─── Filters and empty states ────────────────────────────────────────────────────────────── */

function DateField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="grid min-w-0 grid-cols-1 gap-1 md:flex md:items-center md:gap-2">
      <span className="text-studio-muted text-[13px]">{label}</span>
      <input
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(studioFieldClass, "px-2 md:w-[8.75rem]")}
      />
    </label>
  );
}

/** Why the list is empty, and what to do about it: each reason has its own way on. */
function NoOrders({
  none,
  filtered,
  tab,
  onClear,
  onAll,
}: {
  /** The account never had an order. */
  none: boolean;
  filtered: boolean;
  tab: OrderTab | null;
  onClear: () => void;
  /** All states, keeping the search. */
  onAll: () => void;
}) {
  const t = useTranslations("studio");
  const tSales = useTranslations("courses.sales");
  const next = useNextStep();

  if (none) {
    return <StudioEmpty icon={ShoppingBag} title={tSales("empty")} hint={next?.hint ?? tSales("emptyHint")} action={next?.action} />;
  }
  if (filtered) {
    return (
      <StudioEmpty
        icon={SearchX}
        title={tSales("emptySearch")}
        hint={t("orders.emptyMatchHint")}
        action={
          tab === "all" ? (
            <StudioButton onClick={onClear}>{t("orders.clear")}</StudioButton>
          ) : (
            // What they look for may be there under another state.
            <StudioButton onClick={onAll}>{t("orders.searchAll")}</StudioButton>
          )
        }
      />
    );
  }

  const all = tab === "all" ? undefined : <StudioButton onClick={onAll}>{t("orders.showAll")}</StudioButton>;
  return tab === "UNDER_REVIEW" ? (
    <StudioEmpty icon={Inbox} title={t("overview.review.emptyTitle")} hint={t("overview.review.emptyHint")} action={all} />
  ) : (
    <StudioEmpty icon={Inbox} title={t("orders.emptyTab")} action={all} />
  );
}
