"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCourseSalesSummary,
  listCourseOrders,
  listCourses,
  type CourseOrderRow,
  type CourseOrderStatus,
  type CourseRow,
  type CourseSalesSummary,
} from "@/lib/api";
import { exportRowsToExcel, fetchAllRows } from "@/lib/export-excel";

/**
 * The order queue behind a sales screen: the rows of one tab, the counts, the filters, the page and
 * the Excel export. The school's sales desk (sales-manager.tsx) and the studio's orders page
 * (studio/orders/orders-screen.tsx) draw it differently and read it from here, so a filter, a page
 * or an exported file can never mean two things.
 *
 * The export runs the very query the list shows, so a file can never disagree with the screen.
 */
export type OrderTab = "needs_action" | "all" | CourseOrderStatus;

export const ORDER_PAGE_SIZE = 25;

/** Typing in the search asks the server once the person pauses, not on every letter. */
const SEARCH_PAUSE_MS = 250;

interface OrderFilters {
  search: string;
  courseId: string;
  from: string;
  to: string;
}

const NO_FILTERS: OrderFilters = { search: "", courseId: "", from: "", to: "" };

export function useCourseOrders({
  initialTab,
  enabled = true,
  onFailed,
  onExportFailed,
  onTruncated,
}: {
  /**
   * The tab to open on. `null`: decided once by the counts, the orders under review when there are
   * any, otherwise all of them.
   */
  initialTab: OrderTab | null;
  /** False for someone who may not read orders: nothing is asked. */
  enabled?: boolean;
  /** The list could not be read. */
  onFailed?: () => void;
  /** The file could not be made. */
  onExportFailed?: () => void;
  /** The exported file stopped at the export's own limit. */
  onTruncated?: () => void;
}) {
  const t = useTranslations("courses");
  const locale = useLocale();

  const [summary, setSummary] = useState<CourseSalesSummary | null>(null);
  const [rows, setRows] = useState<CourseOrderRow[]>([]);
  const [total, setTotal] = useState(0);
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const [tab, setTabState] = useState<OrderTab | null>(initialTab);
  const [filters, setFilters] = useState<OrderFilters>(NO_FILTERS);
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [token, setToken] = useState(0);
  const [exporting, setExporting] = useState(false);

  const on = useRef({ onFailed, onExportFailed, onTruncated });
  useEffect(() => {
    on.current = { onFailed, onExportFailed, onTruncated };
  });

  // A change of tab or filter starts at the first page: page 3 of another result set is nonsense.
  const setTab = useCallback((next: OrderTab) => {
    setTabState(next);
    setPage(1);
  }, []);
  const setFilter = useCallback((patch: Partial<OrderFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    if (patch.search === undefined) setPage(1);
  }, []);
  const clearFilters = useCallback(() => {
    setFilters(NO_FILTERS);
    setTerm("");
    setPage(1);
  }, []);

  useEffect(() => {
    const next = filters.search.trim();
    if (next === term) return;
    const timer = setTimeout(() => {
      setTerm(next);
      setPage(1);
    }, SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [filters.search, term]);

  const { courseId, from, to } = filters;
  const query = useMemo(
    () => ({
      search: term || undefined,
      filter: {
        ...(tab === "needs_action" ? { needs_action: "1" } : {}),
        ...(tab !== null && tab !== "needs_action" && tab !== "all" ? { status: tab } : {}),
        ...(courseId ? { course_id: courseId } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      },
      sort: "-created_at",
    }),
    [term, tab, courseId, from, to],
  );

  const ready = enabled && tab !== null;
  useEffect(() => {
    if (!ready) return;
    // A slower answer for a list the person has already left is dropped.
    let alive = true;
    setLoading(true);
    setFailed(false);
    listCourseOrders({ ...query, page, pageSize: ORDER_PAGE_SIZE })
      .then((r) => {
        if (!alive) return;
        // The last order of the last page was decided: step back rather than show an empty page.
        if (r.rows.length === 0 && r.total > 0 && page > 1) {
          setPage(Math.max(1, Math.ceil(r.total / ORDER_PAGE_SIZE)));
          return;
        }
        setRows(r.rows);
        setTotal(r.total);
      })
      .catch(() => {
        if (!alive) return;
        setFailed(true);
        on.current.onFailed?.();
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [ready, query, page, token]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const settle = (waiting: number) => setTabState((now) => now ?? (waiting > 0 ? "UNDER_REVIEW" : "all"));
    getCourseSalesSummary()
      .then((s) => {
        if (!alive) return;
        setSummary(s);
        settle(s.stats.under_review);
      })
      .catch(() => alive && settle(0));
    return () => {
      alive = false;
    };
  }, [enabled, token]);

  useEffect(() => {
    if (!enabled) return;
    listCourses({ pageSize: 100 })
      .then((r) => setCourses(r.rows))
      .catch(() => undefined);
  }, [enabled]);

  const refresh = useCallback(() => setToken((n) => n + 1), []);

  async function exportAll() {
    setExporting(true);
    try {
      const { rows: all, truncated } = await fetchAllRows(listCourseOrders, query);
      const siteCurrency = summary?.currency ?? "EGP";
      // One currency goes in the heading. With two, a column beside the number says which is which.
      const mixed = all.some((r) => r.currency !== siteCurrency);
      const money = (key: "price_minor" | "list_price_minor" | "discount_minor") => (r: CourseOrderRow) =>
        (r[key] ?? r.price_minor) / 100;
      // The way to the amount, where any of these orders used a coupon.
      const discounted = all.some((r) => (r.discount_minor ?? 0) > 0);
      await exportRowsToExcel({
        fileName: `course-orders-${new Date().toISOString().slice(0, 10)}`,
        sheetName: t("sales.title"),
        rows: all,
        rightToLeft: locale === "ar",
        columns: [
          { header: t("sales.col.number"), value: (r) => r.order_number, width: 16 },
          { header: t("sales.col.date"), value: (r) => orderDate(r.created_at, locale) },
          { header: t("sales.col.course"), value: (r) => r.item_title ?? r.course_title ?? "", width: 34 },
          { header: t("sales.col.buyer"), value: (r) => r.buyer_name ?? "", width: 26 },
          { header: t("sales.col.email"), value: (r) => r.buyer_email ?? "", width: 30 },
          { header: t("sales.col.phone"), value: (r) => r.buyer_phone ?? "" },
          ...(discounted
            ? [
                { header: t("sales.col.listPrice"), value: money("list_price_minor"), numeric: true },
                { header: t("sales.col.discount"), value: (r: CourseOrderRow) => (r.discount_minor ?? 0) / 100, numeric: true },
                { header: t("sales.col.coupon"), value: (r: CourseOrderRow) => r.coupon_code ?? "" },
              ]
            : []),
          // Excel gets the real number, not a formatted string, so totals can be summed there.
          {
            header: mixed ? t("sales.col.amount") : `${t("sales.col.amount")} (${siteCurrency})`,
            value: money("price_minor"),
            numeric: true,
          },
          ...(mixed ? [{ header: t("sales.col.currency"), value: (r: CourseOrderRow) => r.currency }] : []),
          {
            header: t("sales.col.method"),
            value: (r) => (r.payment_method_type ? t(`sales.method.${r.payment_method_type}`) : ""),
          },
          { header: t("sales.col.status"), value: (r) => t(`sales.status.${r.status}`) },
          { header: t("sales.col.confirmedAt"), value: (r) => orderDate(r.confirmed_at, locale) },
        ],
      });
      if (truncated) on.current.onTruncated?.();
    } catch {
      on.current.onExportFailed?.();
    } finally {
      setExporting(false);
    }
  }

  return {
    summary,
    rows,
    total,
    pages: Math.max(1, Math.ceil(total / ORDER_PAGE_SIZE)),
    page,
    setPage,
    courses,
    loading,
    failed,
    tab,
    setTab,
    filters,
    setFilter,
    clearFilters,
    /** A search or a filter is narrowing the list (the tabs' counts do not follow it). */
    filtered: filters.search.trim() !== "" || courseId !== "" || from !== "" || to !== "",
    refresh,
    exportAll,
    exporting,
  };
}

/** A day, as the sales screens and the exported file write it. */
export function orderDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(locale, { day: "2-digit", month: "short", year: "numeric" });
}
