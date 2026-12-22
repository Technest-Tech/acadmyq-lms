"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCourseLearner,
  listCourseLearners,
  setEnrollmentStatus,
  setLearnerStatus,
  setProductAccess,
  type CourseLearnerRow,
  type LearnerEnrollment,
  type LearnerProduct,
} from "@/lib/api";
import { courseError } from "./course-errors";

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

  return { rows, visible, stats, loading, failed, search, setSearch, refresh, toggleBlock };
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
  const [loading, setLoading] = useState(learnerId !== null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState(0);

  useEffect(() => {
    setLearner(null);
    setEnrollments([]);
    setProducts([]);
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
    loading,
    loadFailed,
    busy,
    error,
    reload,
    toggleCourse: (e: LearnerEnrollment) =>
      change(() => setEnrollmentStatus(learnerId!, e.course_id, other(e.status))),
    toggleProduct: (p: LearnerProduct) => change(() => setProductAccess(learnerId!, p.product_id, other(p.status))),
  };
}
