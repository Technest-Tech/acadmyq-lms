"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCourseLearner,
  listCourseLearners,
  resetLearnerDevices,
  setEnrollmentStatus,
  setLearnerStatus,
  setProductAccess,
  type CourseLearnerRow,
  type LearnerDevice,
  type LearnerEnrollment,
  type LearnerProduct,
  type LearnerQuiz,
} from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { courseError } from "./course-errors";
import { orderDate } from "./use-course-orders";

/**
 * The learners of a course site, and what each may open. The school's learners page
 * (learners-manager.tsx) and the studio's (studio/learners/learners-screen.tsx) draw them
 * differently and read them from here, so blocking someone or taking a course back is one thing.
 */

/** What a block or an unblock came to: the status they have now, or why it did not go through. */
export type BlockResult = { status: CourseLearnerRow["status"]; error: null } | { status: null; error: string };

export function useCourseLearners({
  enabled = true,
  onFailed,
}: {
  /** False for someone who may not read learners: nothing is asked. */
  enabled?: boolean;
  /** The list could not be read. */
  onFailed?: () => void;
} = {}) {
  const t = useTranslations("courses");
  const [rows, setRows] = useState<CourseLearnerRow[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [token, setToken] = useState(0);
  const locale = useLocale();
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);

  const failedCallback = useRef(onFailed);
  useEffect(() => {
    failedCallback.current = onFailed;
  });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    listCourseLearners()
      .then((r) => {
        if (!alive) return;
        setRows(r.learners);
        setFailed(false);
      })
      .catch(() => {
        if (!alive) return;
        setFailed(true);
        failedCallback.current?.();
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [enabled, token]);

  const refresh = useCallback(() => setToken((n) => n + 1), []);

  /** Unblocking takes a seat of the plan, so the server may refuse it. */
  async function toggleBlock(learner: Pick<CourseLearnerRow, "id" | "status">): Promise<BlockResult> {
    const status = learner.status === "ACTIVE" ? "BLOCKED" : "ACTIVE";
    try {
      await setLearnerStatus(learner.id, status);
      refresh();
      return { status, error: null };
    } catch (e) {
      return { status: null, error: courseError(e, t) };
    }
  }

  // The endpoint returns everyone in one call, so the search runs here.
  const visible = useMemo(() => rows.filter((r) => matches(r, search)), [rows, search]);

  const stats = useMemo(() => {
    const active = rows.filter((r) => r.status === "ACTIVE").length;
    return {
      total: rows.length,
      active,
      blocked: rows.length - active,
      enrollments: rows.reduce((n, r) => n + r.enrollment_count, 0),
    };
  }, [rows]);

  /** The rows the screen is showing, as an Excel file. */
  async function exportRows(shown: CourseLearnerRow[]) {
    setExporting(true);
    setExportFailed(false);
    try {
      await exportRowsToExcel({
        fileName: `learners-${new Date().toISOString().slice(0, 10)}`,
        sheetName: t("learners.title"),
        rows: shown,
        rightToLeft: locale === "ar",
        columns: [
          { header: t("learners.column.name"), value: (r) => r.full_name, width: 26 },
          { header: t("learners.column.email"), value: (r) => r.email, width: 30 },
          { header: t("sales.col.phone"), value: (r) => r.phone },
          { header: t("learners.column.status"), value: (r) => t(r.status === "ACTIVE" ? "learners.active" : "learners.blocked"), width: 12 },
          { header: t("learners.column.courses"), value: (r) => (r.course_titles ?? []).join(" | "), width: 44 },
          { header: t("learners.column.books"), value: (r) => r.product_count, numeric: true, width: 10 },
          { header: t("learners.column.lessonsDone"), value: (r) => r.lessons_done ?? 0, numeric: true, width: 16 },
          { header: t("learners.column.lessonsTotal"), value: (r) => r.lessons_total ?? 0, numeric: true, width: 16 },
          { header: t("learners.column.joined"), value: (r) => (r.created_at ? orderDate(r.created_at, locale) : "") },
          { header: t("learners.column.lastActive"), value: (r) => (r.last_login_at ? orderDate(r.last_login_at, locale) : "") },
        ],
      });
    } catch {
      setExportFailed(true);
    } finally {
      setExporting(false);
    }
  }

  return { rows, visible, stats, loading, failed, search, setSearch, refresh, toggleBlock, exportRows, exporting, exportFailed };
}

/** By name, address or phone. A phone is found however it was typed: with spaces, a plus or neither. */
function matches(row: CourseLearnerRow, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (q === "") return true;
  if (row.full_name.toLowerCase().includes(q) || row.email.toLowerCase().includes(q)) return true;
  const digits = q.replace(/[\s+()-]/g, "");
  return /^\d+$/.test(digits) && (row.phone ?? "").replace(/\D/g, "").includes(digits);
}

/** One learner: the courses and books they hold, and taking one back or returning it. */
export function useLearnerAccess(learnerId: string | null, { onChanged }: { onChanged: () => void }) {
  const t = useTranslations("courses");
  const [learner, setLearner] = useState<Awaited<ReturnType<typeof getCourseLearner>>["learner"] | null>(null);
  const [enrollments, setEnrollments] = useState<LearnerEnrollment[]>([]);
  const [products, setProducts] = useState<LearnerProduct[]>([]);
  const [quizzes, setQuizzes] = useState<LearnerQuiz[]>([]);
  /** Null until read, and from a server that does not send them. */
  const [devices, setDevices] = useState<{ list: LearnerDevice[]; limit: number | null } | null>(null);
  const [devicesReset, setDevicesReset] = useState(false);
  const [loading, setLoading] = useState(learnerId !== null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState(0);

  useEffect(() => {
    setLearner(null);
    setEnrollments([]);
    setProducts([]);
    setQuizzes([]);
    setDevices(null);
    setDevicesReset(false);
    setError(null);
  }, [learnerId]);

  useEffect(() => {
    if (learnerId === null) return;
    let alive = true;
    setLoading(true);
    getCourseLearner(learnerId)
      .then((r) => {
        if (!alive) return;
        setLearner(r.learner);
        setEnrollments(r.enrollments);
        setProducts(r.products ?? []);
        setQuizzes(r.quizzes ?? []);
        setDevices(r.devices ? { list: r.devices, limit: r.max_devices ?? null } : null);
        setLoadFailed(false);
      })
      .catch(() => alive && setLoadFailed(true))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [learnerId, token]);

  const reload = useCallback(() => setToken((n) => n + 1), []);

  async function change(act: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await act();
      reload();
      onChanged();
    } catch (e) {
      setError(courseError(e, t));
    } finally {
      setBusy(false);
    }
  }

  const other = (status: "ACTIVE" | "REVOKED") => (status === "ACTIVE" ? "REVOKED" : "ACTIVE");

  return {
    learner,
    enrollments,
    products,
    quizzes,
    devices,
    /** They were signed out everywhere from this window, just now. */
    devicesReset,
    loading,
    loadFailed,
    busy,
    error,
    reload,
    toggleCourse: (e: LearnerEnrollment) =>
      change(() => setEnrollmentStatus(learnerId!, e.course_id, other(e.status))),
    resetDevices: () => change(() => resetLearnerDevices(learnerId!).then(() => setDevicesReset(true))),
    toggleProduct: (p: LearnerProduct) => change(() => setProductAccess(learnerId!, p.product_id, other(p.status))),
  };
}
