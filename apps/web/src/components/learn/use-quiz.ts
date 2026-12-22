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
  type LearnQuizQuestion,
  type LearnQuizResult,
  type QuizPaper,
  type QuizResponse,
} from "@/lib/learn-api";

export interface QuizProps {
  academy: string;
  lessonId: string;
  onPassed?: (result: LearnQuizResult) => void;
}

/** How long after the last choice the answers are sent to be kept. */
const SAVE_AFTER_MS = 700;

/** A quiz that opens later than this is not waited for with the page open. */
const WAIT_FOR_MS = 24 * 60 * 60 * 1000;

type Answers = Record<string, LearnQuizAnswer>;

/** Is every part of this question answered? One left out keeps the question among the blanks. */
export function isAnswered(question: LearnQuizQuestion, answer?: LearnQuizAnswer): boolean {
  const { selected_option_ids: selected = [], response = null } = answer ?? {};
  const filled = (parts: Array<{ id: string }> = []) =>
    parts.every(({ id }) => Boolean((response as Record<string, string> | null)?.[id]?.trim()));
  switch (question.type) {
    case "TEXT":
    case "NUMBER":
      return typeof response === "string" && response.trim() !== "";
    case "MATCH":
      return filled(question.lefts);
    case "ORDER":
      return response !== null;
    case "BLANKS":
      return filled(question.blanks);
    default:
      return selected.length > 0;
  }
}

/**
 * Calls `then` at that moment of this device's clock. It looks again every half minute, because a
 * device that slept, or a tab in the background, does not keep a long timer.
 */
function runAt(moment: number, then: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const look = () => {
    const left = moment - Date.now();
    if (left <= 0) then();
    else timer = setTimeout(look, Math.min(left, 30_000));
  };
  look();
  return () => clearTimeout(timer);
}

/**
 * Taking a quiz (docs/lms/04, V1-11), for both looks. The server holds the attempt: a paper is opened
 * there, each answer is kept there as it is given, and a paper left half-written opens again as it
 * was, on this device or another. Nothing here knows a right answer.
 *
 * A paper with a time is handed in by the server when it ends, whatever this page does; the page sends
 * it a moment earlier so its learner sees the result at once.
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
  /** When the open paper ends, on this device's clock; and whether that has come. */
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [timeUp, setTimeUp] = useState(false);

  /** The answers not kept yet, by question, and the paper they belong to. */
  const unsaved = useRef<Answers>({});
  const attemptId = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handing = useRef(false);

  const open = useCallback(
    (payload: LearnQuizPayload) => {
      const kept = payload.attempt?.answers ?? {};
      attemptId.current = payload.attempt?.id ?? null;
      unsaved.current = {};
      const left = payload.attempt?.seconds_left ?? null;
      setEndsAt(left === null ? null : Date.now() + left * 1000);
      setTimeUp(false);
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
    ["quiz_changed", "quiz_attempt_closed", "quiz_time_over"].includes(learnErrorCode(e) ?? "");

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
      // Handed in while this was on its way: the paper took these answers with it.
      if (handing.current || attemptId.current !== id) return;
      if (isStale(e)) {
        await reopen(learnError(e, tLearn, t("error")));
        return;
      }
      // The connection dropped: they go with the next choice, and all of them go with the paper.
      unsaved.current = { ...sending, ...unsaved.current };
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
    if (timeUp) return;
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
    handing.current = true;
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
          ...(answers[q.id]?.response != null && { response: answers[q.id]!.response }),
        })),
      );
      attemptId.current = null;
      unsaved.current = {};
      setEndsAt(null);
      setNotice(null);
      setResult(res);
      if (res.passed) onPassed?.(res);
    } catch (e) {
      const line = learnError(e, tLearn, t("error"));
      if (isStale(e)) await reopen(line);
      else setError(line);
    } finally {
      handing.current = false;
      setBusy(false);
    }
  }

  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    if (endsAt === null) return;
    return runAt(endsAt, () => {
      setTimeUp(true);
      void submitRef.current();
    });
  }, [endsAt]);

  // Waiting on this page for the quiz to open: it opens by itself.
  const startsIn = data?.attempt || result ? null : (data?.quiz.starts_in ?? null);
  useEffect(() => {
    if (startsIn === null || startsIn * 1000 > WAIT_FOR_MS) return;
    return runAt(Date.now() + startsIn * 1000, () => void load());
  }, [data, startsIn, load]);

  const questions = data?.attempt?.questions ?? [];
  const blank = questions.flatMap((q, i) => (isAnswered(q, answers[q.id]) ? [] : [i]));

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
    /** What was answered to a question that is not a choice. */
    response: (questionId: string): QuizResponse | null => answers[questionId]?.response ?? null,
    respond: (questionId: string, response: QuizResponse) =>
      answer(questionId, { selected_option_ids: [], response }),
    submit,
    busy,
    canSubmit: !busy && blank.length === 0,
    /** The questions with no answer yet, by their place in the paper. */
    blank,
    endsAt,
    timeUp,
    /** Tries left with the open paper among them; null when there is no limit. */
    attemptsLeft: data?.quiz.attempts_left ?? null,
    review,
    openReview: (id: string) => void openReview(id),
    closeReview: () => setReview(null),
    canRetry: result !== null && !result.passed && result.can_start,
  };
}

export type QuizState = ReturnType<typeof useQuiz>;

/** They were at the button under the last question; the notice says why the new ones start up here. */
export function showQuizNotice(node: HTMLElement | null): void {
  node?.scrollIntoView?.({ block: "center" });
}
