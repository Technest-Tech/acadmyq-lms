"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  deleteQuiz,
  deleteQuizAttempt,
  getQuizAttempt,
  getQuizResults,
  giveExtraAttempt,
  listQuizzes,
  listWaitingPapers,
  markQuizAttempt,
  type QuizAttemptDetail,
  type QuizMarkInput,
  type QuizResults,
  type QuizRow,
  type WaitingPaper,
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

/** Of the attempts that have a result, the share that passed, 0 to 100; null before any. */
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
    const waiting = rows.reduce((n, r) => n + r.waiting_count, 0);
    return {
      quizzes: rows.length,
      questions: rows.reduce((n, r) => n + r.question_count, 0),
      attempts,
      // Pass rate is meaningless with no attempts: null, never a misleading 0%.
      passRate: passRate(passed, attempts - waiting),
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

/** The papers that wait for the trainer's marks. Read again (`refresh`) after one is marked. */
export function useWaitingPapers({ enabled = true }: { enabled?: boolean } = {}) {
  const [data, setData] = useState<{ count: number; papers: WaitingPaper[] } | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await listWaitingPapers();
      setData(next);
      setFailed(false);
      return next.papers;
    } catch {
      setFailed(true);
      return null;
    }
  }, []);
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  return { count: data?.count ?? 0, papers: data?.papers ?? [], failed, refresh };
}

/** One learner's handed-in paper, and what the trainer may do about it. */
export function useQuizAttempt(attemptId: string) {
  const [data, setData] = useState<QuizAttemptDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState(0);

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    getQuizAttempt(attemptId)
      .then((r) => alive && setData(r.attempt))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [attemptId, token]);

  /** Resolves to whether it was done. */
  async function run(act: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    try {
      await act();
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    data,
    failed,
    busy,
    reload: () => setToken((n) => n + 1),
    giveExtra: () =>
      run(async () => {
        if (data === null) return;
        const tries = await giveExtraAttempt(data.quiz_id, data.learner.id);
        setData((d) => d && { ...d, ...tries });
      }),
    mark: (marks: QuizMarkInput[]) =>
      run(async () => {
        setData((await markQuizAttempt(attemptId, marks)).attempt);
      }),
    remove: () =>
      run(async () => {
        await deleteQuizAttempt(attemptId);
      }),
  };
}
