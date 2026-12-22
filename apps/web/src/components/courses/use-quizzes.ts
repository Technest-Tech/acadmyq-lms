"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  deleteQuiz,
  getQuizResults,
  listQuizzes,
  type QuizResults,
  type QuizRow,
} from "@/lib/api";

/**
 * Every quiz across the courses, and how learners did on one. The school's pages (quizzes-manager.tsx,
 * quiz-results.tsx) and the studio's (studio/quizzes) read them from here.
 */

/** A quiz's display name: its own title, else the lesson it hangs off, else a placeholder. */
export function quizName(
  q: { title: string | null; lesson_title?: string | null },
  untitled: string,
): string {
  return q.title?.trim() || q.lesson_title?.trim() || untitled;
}

/** Of all submitted attempts, the share that passed, 0 to 100; null before any attempt. */
export function passRate(passed: number, attempts: number): number | null {
  return attempts > 0 ? Math.round((100 * passed) / attempts) : null;
}

export function useQuizzesList({ enabled = true }: { enabled?: boolean } = {}) {
  const [rows, setRows] = useState<QuizRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    listQuizzes()
      .then((r) => {
        if (!alive) return;
        setRows(r.quizzes);
        setFailed(false);
      })
      .catch(() => {
        if (alive) setFailed(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [enabled, refreshToken]);

  // The endpoint returns every quiz in one call, so search filters client-side.
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === "") return rows;
    return rows.filter(
      (r) => quizName(r, "").toLowerCase().includes(q) || r.course_title.toLowerCase().includes(q),
    );
  }, [rows, search]);

  const stats = useMemo(() => {
    const attempts = rows.reduce((n, r) => n + r.attempt_count, 0);
    const passed = rows.reduce((n, r) => n + r.passed_count, 0);
    return {
      quizzes: rows.length,
      questions: rows.reduce((n, r) => n + r.question_count, 0),
      attempts,
      // Pass rate is meaningless with no attempts: null, never a misleading 0%.
      passRate: passRate(passed, attempts),
    };
  }, [rows]);

  /** The quiz, its questions and every attempt at it. Resolves to whether it went. */
  async function remove(quiz: QuizRow): Promise<boolean> {
    setBusy(true);
    try {
      await deleteQuiz(quiz.course_id, quiz.id);
      refresh();
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    rows,
    visible,
    stats,
    loading,
    failed,
    dismissFailed: () => setFailed(false),
    search,
    setSearch,
    refresh,
    busy,
    remove,
  };
}

export function useQuizResults(quizId: string, { enabled = true }: { enabled?: boolean } = {}) {
  const [data, setData] = useState<QuizResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    getQuizResults(quizId)
      .then((res) => {
        if (!alive) return;
        setData(res);
        setFailed(false);
      })
      .catch((e) => {
        if (!alive) return;
        setFailed(true);
        if (e instanceof ApiError && e.status === 404) setNotFound(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [quizId, enabled, refreshToken]);

  return { data, loading, failed, notFound, dismissFailed: () => setFailed(false), refresh };
}
