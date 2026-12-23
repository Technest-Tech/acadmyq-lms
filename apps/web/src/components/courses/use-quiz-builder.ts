"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  deleteQuiz,
  getQuiz,
  saveQuiz,
  type QuestionDifficulty,
  type QuizOptions,
} from "@/lib/api";
import { inRange, questionInput, QUIZ_LIMITS, useQuestionDrafts } from "./use-question-drafts";

/**
 * One quiz being written: its pass mark, its attempt limit, its questions and what it draws from the
 * question bank, saved as a whole. The school's builder (quiz-builder.tsx) and the studio's
 * (studio/quizzes) are two drawings of this. The questions themselves are use-question-drafts.ts.
 *
 * A save sends every question. One that came with an `id` goes back with it and is changed in place;
 * one that is missing is taken out of the quiz, so a quiz that could not be read can never be saved.
 */

export {
  blankCount,
  questionProblems,
  QUIZ_LIMITS,
  type DraftOption,
  type DraftQuestion,
  type DraftSpec,
  type QuestionProblem,
} from "./use-question-drafts";

/** How a quiz behaves until its trainer says otherwise: the server's own defaults (QuizSettings). */
export const NEW_QUIZ: QuizOptions = {
  kind: "QUIZ",
  show_answers: "AFTER_DONE",
  duration_minutes: null,
  opens_at: null,
  closes_at: null,
  retry_wait_minutes: null,
  shuffle_questions: false,
  shuffle_options: false,
  partial_credit: false,
  one_by_one: false,
};

/** Of everything the server says about a quiz, how it behaves. */
const optionsOf = (quiz: QuizOptions): QuizOptions =>
  Object.fromEntries(
    Object.keys(NEW_QUIZ).map((key) => [key, quiz[key as keyof QuizOptions]]),
  ) as unknown as QuizOptions;

/** "Take this many from that category of the bank", as it is being written. */
export interface DraftDraw {
  key: number;
  /** Null for the questions that have no category. */
  category_id: string | null;
  difficulty: QuestionDifficulty | null;
  /** As typed. */
  take: string;
}

/** The most one rule may take (QuizDraws). */
export const DRAW_MOST = 100;

/** What keeps the rules from being saved: a count that is not one, or two rules for the same questions. */
export function drawsProblem(draws: DraftDraw[]): "take" | "same" | null {
  if (draws.some((d) => !inRange(d.take, 1, DRAW_MOST))) return "take";
  const rules = draws.map((d) => `${d.category_id ?? ""}/${d.difficulty ?? ""}`);
  return new Set(rules).size < rules.length ? "same" : null;
}

export function useQuizBuilder({
  courseId,
  quizId,
  ensureQuizId,
  trueFalse = ["True", "False"],
  explain,
  onSaved,
}: {
  courseId: string;
  /** Null for a lesson that has no questions yet: `ensureQuizId` attaches a quiz on the first save. */
  quizId: string | null;
  ensureQuizId?: () => Promise<string>;
  /** The two answers a new true/false question starts with. The learner reads them as they are. */
  trueFalse?: readonly [string, string];
  /** Says why a save did not go through; the server's own words when left out. */
  explain?: (error: unknown) => string;
  onSaved: () => void;
}) {
  const t = useTranslations("courses.quiz");
  const drafts = useQuestionDrafts({ trueFalse });
  const { questions, problems, load } = drafts;
  const [loading, setLoading] = useState(quizId !== null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [passMark, setPassMark] = useState("60");
  const [maxAttempts, setMaxAttempts] = useState("");
  /** What was changed of how the quiz behaves: a save carries only this, over what the server has. */
  const [saved, setSaved] = useState<QuizOptions>(NEW_QUIZ);
  const [changed, setChanged] = useState<Partial<QuizOptions>>({});
  const [draws, setDraws] = useState<DraftDraw[]>([]);
  /** The rules were touched: only then does a save carry them, so a page without them leaves them. */
  const [drawsChanged, setDrawsChanged] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keys = useRef(0);
  /** `load` is a new function on every render, and must not start the reading again. */
  const loadRef = useRef(load);
  loadRef.current = load;

  const why = explain ?? ((e: unknown) => (e instanceof Error ? e.message : t("saveFailed")));

  useEffect(() => {
    if (quizId === null) return;
    let alive = true;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    void getQuiz(courseId, quizId)
      .then((d) => {
        if (!alive) return;
        setPassMark(String(d.quiz.pass_mark));
        setMaxAttempts(d.quiz.max_attempts === null ? "" : String(d.quiz.max_attempts));
        setSaved(optionsOf(d.quiz));
        loadRef.current(d.questions);
        setDraws(
          d.draws.map((draw) => ({
            key: ++keys.current,
            category_id: draw.category_id,
            difficulty: draw.difficulty,
            take: String(draw.take),
          })),
        );
        setDrawsChanged(false);
      })
      .catch(() => {
        if (!alive) return;
        setLoadFailed(true);
        setError(t("loadFailed"));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [courseId, quizId, attempt, t]);

  const behaviour: QuizOptions = { ...saved, ...changed };
  const { duration_minutes: minutes, opens_at: opens, closes_at: closes } = behaviour;
  const settingsProblem: "passMark" | "maxAttempts" | "duration" | "window" | null = !inRange(
    passMark,
    0,
    QUIZ_LIMITS.passMark,
  )
    ? "passMark"
    : maxAttempts !== "" && !inRange(maxAttempts, 1, QUIZ_LIMITS.attempts)
      ? "maxAttempts"
      : minutes !== null && !inRange(String(minutes), 1, QUIZ_LIMITS.minutes)
        ? "duration"
        : // Both are "2026-12-22T14:00", which sorts as it reads.
          opens && closes && closes <= opens
          ? "window"
          : null;
  const drawProblem = drawsProblem(draws);

  function changeDraws(next: (draws: DraftDraw[]) => DraftDraw[]) {
    setDrawsChanged(true);
    setDraws(next);
  }

  async function submit() {
    if (loadFailed) return;
    setBusy(true);
    setError(null);
    try {
      const id = quizId ?? (await ensureQuizId?.());
      if (!id) throw new Error(t("saveFailed"));
      await saveQuiz(courseId, id, {
        pass_mark: Number(passMark),
        max_attempts: maxAttempts === "" ? null : Number(maxAttempts),
        ...changed,
        questions: questions.map(questionInput),
        ...(drawsChanged && {
          draws: draws.map((d) => ({
            category_id: d.category_id,
            difficulty: d.difficulty,
            take: Number(d.take),
          })),
        }),
      });
      onSaved();
    } catch (e) {
      setError(why(e));
    } finally {
      setBusy(false);
    }
  }

  /** The quiz itself, with its questions and what learners answered. */
  async function remove() {
    if (quizId === null) return;
    setBusy(true);
    setError(null);
    try {
      await deleteQuiz(courseId, quizId);
      onSaved();
    } catch (e) {
      setError(why(e));
    } finally {
      setBusy(false);
    }
  }

  return {
    ...drafts,
    loading,
    loadFailed,
    reload: () => setAttempt((n) => n + 1),
    busy,
    error,
    dirty: drafts.dirty || settingsDirty || drawsChanged,

    passMark,
    setPassMark: (value: string) => {
      setSettingsDirty(true);
      setPassMark(value);
    },
    maxAttempts,
    setMaxAttempts: (value: string) => {
      setSettingsDirty(true);
      setMaxAttempts(value);
    },
    /** How the quiz behaves, with what was changed here. */
    options: behaviour,
    setOptions: (next: Partial<QuizOptions>) => {
      setSettingsDirty(true);
      setChanged((all) => ({ ...all, ...next }));
    },
    totalPoints: questions.reduce((n, q) => n + (Number(q.points) || 0), 0),

    /** What each paper takes from the question bank, beside the questions above. */
    draws,
    addDraw: (draw: Omit<DraftDraw, "key">) =>
      changeDraws((all) => [...all, { key: ++keys.current, ...draw }]),
    setDraw: (key: number, next: Partial<Omit<DraftDraw, "key">>) =>
      changeDraws((all) => all.map((d) => (d.key === key ? { ...d, ...next } : d))),
    removeDraw: (key: number) => changeDraws((all) => all.filter((d) => d.key !== key)),
    drawProblem,

    settingsProblem,
    /** Can this be saved, by the server's own rules? A quiz of drawn questions alone is one. */
    ready:
      !loading &&
      !loadFailed &&
      questions.length + draws.length > 0 &&
      settingsProblem === null &&
      drawProblem === null &&
      problems.every((p) => p.length === 0),
    submit,
    remove,
  };
}

export type QuizBuilderState = ReturnType<typeof useQuizBuilder>;
