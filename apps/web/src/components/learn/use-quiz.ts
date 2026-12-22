"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { learnError } from "@/components/learn/learn-errors";
import {
  learnErrorCode,
  learnQuiz,
  learnQuizPaper,
  learnSaveQuizAnswers,
  learnStartQuiz,
  learnSubmitQuiz,
  type LearnQuizAnswer,
  type LearnQuizPayload,
  type LearnQuizResult,
  type QuizPaper,
} from "@/lib/learn-api";

export interface QuizProps {
  academy: string;
  lessonId: string;
  onPassed?: (result: LearnQuizResult) => void;
}

/** How long after the last choice the answers are sent to be kept. */
const SAVE_AFTER_MS = 700;

type Answers = Record<string, LearnQuizAnswer>;

/**
 * Taking a quiz (docs/lms/04, V1-11), for both looks. The server holds the attempt: a paper is opened
 * there, each answer is kept there as it is given, and a paper left half-written opens again as it
 * was, on this device or another. Nothing here knows a right answer.
 *
 * `autoStart` opens the paper as the page opens, for the classic look, which has no first screen.
 */
export function useQuiz({
  academy,
  lessonId,
  onPassed,
  autoStart = false,
}: QuizProps & { autoStart?: boolean }) {
  const t = useTranslations("learn.quiz");
  // Refusals are read from the whole learner namespace: their lines live under `learn.errors`.
  const tLearn = useTranslations("learn");
  const [data, setData] = useState<LearnQuizPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LearnQuizResult | null>(null);
  /** Said above the questions: why they are not the ones that were there, or that these are half done. */
  const [notice, setNotice] = useState<string | null>(null);
  /** A handed-in paper they are reading. */
  const [review, setReview] = useState<QuizPaper | null>(null);

  /** The answers not kept yet, by question, and the paper they belong to. */
  const unsaved = useRef<Answers>({});
  const attemptId = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const open = useCallback(
    (payload: LearnQuizPayload) => {
      const kept = payload.attempt?.answers ?? {};
      attemptId.current = payload.attempt?.id ?? null;
      unsaved.current = {};
      setAnswers(kept);
      setData(payload);
      if (Object.keys(kept).length > 0) setNotice((said) => said ?? t("resumed"));
    },
    [t],
  );

  const load = useCallback(async () => {
    setNotice(null);
    setResult(null);
    setReview(null);
    setError(null);
    setData(null);
    try {
      let payload = await learnQuiz(academy, lessonId);
      if (autoStart && !payload.attempt && payload.quiz.can_start && !payload.quiz.passed) {
        payload = { ...payload, ...(await learnStartQuiz(academy, lessonId)) };
      }
      open(payload);
    } catch (e) {
      setError(learnError(e, tLearn, t("error")));
    }
  }, [academy, lessonId, autoStart, open, t, tLearn]);

  useEffect(() => {
    void load();
  }, [academy, lessonId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Opens a paper: the first one, another try, or one more after a pass. */
  async function start() {
    if (!data || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { attempt } = await learnStartQuiz(academy, lessonId);
      setResult(null);
      open({ ...data, attempt });
    } catch (e) {
      setError(learnError(e, tLearn, t("error")));
    } finally {
      setBusy(false);
    }
  }

  /** Opens one of their handed-in papers, with the right answers. */
  async function openReview(id: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setReview((await learnQuizPaper(academy, lessonId, id)).attempt);
    } catch (e) {
      setError(learnError(e, tLearn, t("error")));
    } finally {
      setBusy(false);
    }
  }

  /** The paper on screen is no longer the one the server has: open that one, and say why. */
  const reopen = useCallback(
    async (line: string) => {
      await load();
      setNotice(line);
    },
    [load],
  );
  const isStale = (e: unknown) =>
    ["quiz_changed", "quiz_attempt_closed"].includes(learnErrorCode(e) ?? "");

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const id = attemptId.current;
    const sending = unsaved.current;
    if (id === null || Object.keys(sending).length === 0) return;
    unsaved.current = {};
    try {
      await learnSaveQuizAnswers(
        academy,
        lessonId,
        id,
        Object.entries(sending).map(([question_id, answer]) => ({ question_id, ...answer })),
      );
    } catch (e) {
      if (isStale(e)) {
        await reopen(learnError(e, tLearn, t("error")));
        return;
      }
      // The connection dropped: they go with the next choice, and all of them go with the paper.
      if (attemptId.current === id) unsaved.current = { ...sending, ...unsaved.current };
    }
  }, [academy, lessonId, reopen, t, tLearn]);

  // Leaving the lesson with a choice just made: send it on the way out.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(
    () => () => {
      void flushRef.current();
    },
    [lessonId],
  );

  function answer(questionId: string, next: LearnQuizAnswer) {
    setAnswers((all) => ({ ...all, [questionId]: next }));
    unsaved.current = { ...unsaved.current, [questionId]: next };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  }

  function choose(questionId: string, optionId: string, type: string) {
    const current = answers[questionId]?.selected_option_ids ?? [];
    const next =
      type !== "MULTIPLE"
        ? [optionId]
        : current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId];
    answer(questionId, { selected_option_ids: next });
  }

  async function submit() {
    const attempt = data?.attempt;
    if (!attempt || busy) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setBusy(true);
    setError(null);
    try {
      const res = await learnSubmitQuiz(
        academy,
        lessonId,
        attempt.id,
        attempt.questions.map((q) => ({
          question_id: q.id,
          selected_option_ids: answers[q.id]?.selected_option_ids ?? [],
        })),
      );
      attemptId.current = null;
      unsaved.current = {};
      setNotice(null);
      setResult(res);
      if (res.passed) onPassed?.(res);
    } catch (e) {
      const line = learnError(e, tLearn, t("error"));
      if (isStale(e)) await reopen(line);
      else setError(line);
    } finally {
      setBusy(false);
    }
  }

  const questions = data?.attempt?.questions ?? [];
  const answeredAll = questions.every((q) => (answers[q.id]?.selected_option_ids ?? []).length > 0);

  return {
    data,
    /** The paper on screen; null while none is open. */
    attempt: data?.attempt ?? null,
    error,
    notice,
    load: () => void load(),
    start: () => void start(),
    result,
    selected: (questionId: string, optionId: string) =>
      (answers[questionId]?.selected_option_ids ?? []).includes(optionId),
    choose,
    submit,
    busy,
    canSubmit: !busy && answeredAll,
    /** Tries left with the open paper among them; null when there is no limit. */
    attemptsLeft: data?.quiz.attempts_left ?? null,
    review,
    openReview: (id: string) => void openReview(id),
    closeReview: () => setReview(null),
    canRetry: result !== null && !result.passed && result.can_start,
  };
}

/** They were at the button under the last question; the notice says why the new ones start up here. */
export function showQuizNotice(node: HTMLElement | null): void {
  node?.scrollIntoView?.({ block: "center" });
}
