"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { learnError } from "@/components/learn/learn-errors";
import {
  learnErrorCode,
  learnQuiz,
  learnSubmitQuiz,
  type LearnQuizPayload,
  type LearnQuizResult,
} from "@/lib/learn-api";

export interface QuizProps {
  academy: string;
  lessonId: string;
  onPassed?: (result: LearnQuizResult) => void;
}

/**
 * Taking a quiz (docs/lms/04), for both looks: opening it without the answers, collecting the
 * learner's choices, and sending them to be graded by the server.
 */
export function useQuiz({ academy, lessonId, onPassed }: QuizProps) {
  const t = useTranslations("learn.quiz");
  // Refusals are read from the whole learner namespace: their lines live under `learn.errors`.
  const tLearn = useTranslations("learn");
  const [data, setData] = useState<LearnQuizPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LearnQuizResult | null>(null);
  /** Said above the questions when the quiz opened again by itself. */
  const [notice, setNotice] = useState<string | null>(null);

  function load() {
    setNotice(null);
    setResult(null);
    setSelected({});
    setError(null);
    setData(null);
    learnQuiz(academy, lessonId)
      .then(setData)
      .catch((e) => setError(learnError(e, tLearn, t("error"))));
  }

  useEffect(load, [academy, lessonId]); // eslint-disable-line react-hooks/exhaustive-deps

  function choose(questionId: string, optionId: string, type: string) {
    setSelected((s) => {
      const current = s[questionId] ?? [];
      if (type === "MULTIPLE") {
        return {
          ...s,
          [questionId]: current.includes(optionId)
            ? current.filter((id) => id !== optionId)
            : [...current, optionId],
        };
      }
      return { ...s, [questionId]: [optionId] };
    });
  }

  async function submit() {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      const answers = data.questions.map((q) => ({
        question_id: q.id,
        selected_option_ids: selected[q.id] ?? [],
      }));
      const res = await learnSubmitQuiz(academy, lessonId, answers);
      setResult(res);
      if (res.passed) onPassed?.(res);
    } catch (e) {
      const line = learnError(e, tLearn, t("error"));
      if (learnErrorCode(e) === "quiz_changed") {
        // The trainer saved the quiz meanwhile: the questions on screen are gone, and sending them
        // again can only be refused again. Open the new ones, and say why they are different.
        load();
        setNotice(line);
      } else {
        setError(line);
      }
    } finally {
      setBusy(false);
    }
  }

  const answeredAll = data?.questions.every((q) => (selected[q.id] ?? []).length > 0) ?? false;
  const attemptsLeft =
    data === null || data.quiz.max_attempts === null
      ? null
      : data.quiz.max_attempts - data.quiz.attempts_used;

  return {
    data,
    error,
    notice,
    load,
    result,
    selected: (questionId: string, optionId: string) =>
      (selected[questionId] ?? []).includes(optionId),
    choose,
    submit,
    busy,
    canSubmit: !busy && answeredAll && attemptsLeft !== 0,
    /** Null when there is no limit. */
    attemptsLeft,
    canRetry:
      result !== null &&
      !result.passed &&
      (result.max_attempts === null || result.attempts_used < result.max_attempts),
  };
}

/** They were at the button under the last question; the notice says why the new ones start up here. */
export function showQuizNotice(node: HTMLElement | null): void {
  node?.scrollIntoView?.({ block: "center" });
}
