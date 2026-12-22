"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  deleteQuiz,
  getQuiz,
  saveQuiz,
  type QuestionType,
  type QuizOptions,
  type QuizQuestionInput,
} from "@/lib/api";
import { movedItem } from "./use-course-editor";

/**
 * One quiz being written: its pass mark, its attempt limit and its questions, saved as a whole. The
 * school's builder (quiz-builder.tsx) and the studio's (studio/quizzes) are two drawings of this.
 *
 * A save sends every question. One that came with an `id` goes back with it and is changed in place;
 * one that is missing is taken out of the quiz, so a quiz that could not be read can never be saved.
 */

/** The API's own limits (QuizController). */
export const QUIZ_LIMITS = {
  passMark: 100,
  attempts: 100,
  points: 100,
  prompt: 2000,
  option: 1000,
  explanation: 2000,
  options: 10,
  minutes: 1440,
} as const;

/** How a quiz behaves until its trainer says otherwise: the server's own defaults (QuizSettings). */
export const NEW_QUIZ: QuizOptions = {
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

/** `key` is the screen's own: it keeps a question's fields together while questions change places. */
export interface DraftOption {
  key: number;
  /** The server's, once it is saved. */
  id?: string;
  text: string;
  is_correct: boolean;
}
export interface DraftQuestion {
  key: number;
  id?: string;
  prompt: string;
  type: QuestionType;
  /** As typed: a number field that is being rewritten is empty for a moment. */
  points: string;
  /** Undefined until it is read or written: only then does a save carry it. */
  explanation?: string;
  options: DraftOption[];
}

export type QuestionProblem = "prompt" | "optionText" | "correctOne" | "correctSome" | "points";

/** A whole number from `min` to `max`, as typed in a field. */
function inRange(text: string, min: number, max: number): boolean {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max;
}

/** What still keeps this question from being saved, in the order it is written. */
export function questionProblems(q: DraftQuestion): QuestionProblem[] {
  const correct = q.options.filter((o) => o.is_correct).length;
  const problems: QuestionProblem[] = [];
  if (q.prompt.trim() === "") problems.push("prompt");
  if (!inRange(q.points, 1, QUIZ_LIMITS.points)) problems.push("points");
  if (q.options.length < 2 || q.options.some((o) => o.text.trim() === "")) {
    problems.push("optionText");
  }
  if (q.type === "MULTIPLE" ? correct < 1 : correct !== 1) {
    problems.push(q.type === "MULTIPLE" ? "correctSome" : "correctOne");
  }
  return problems;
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
  const [loading, setLoading] = useState(quizId !== null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [passMark, setPassMark] = useState("60");
  const [maxAttempts, setMaxAttempts] = useState("");
  /** What was changed of how the quiz behaves: a save carries only this, over what the server has. */
  const [saved, setSaved] = useState<QuizOptions>(NEW_QUIZ);
  const [changed, setChanged] = useState<Partial<QuizOptions>>({});
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keys = useRef(0);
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
        setQuestions(
          d.questions.map((q) => ({
            key: ++keys.current,
            id: q.id,
            prompt: q.prompt,
            type: q.type,
            points: String(q.points),
            ...(q.explanation && { explanation: q.explanation }),
            options: q.options.map((o) => ({
              key: ++keys.current,
              id: o.id,
              text: o.text,
              is_correct: o.is_correct,
            })),
          })),
        );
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

  const option = (text: string, is_correct: boolean): DraftOption => ({
    key: ++keys.current,
    text,
    is_correct,
  });
  const blankOptions = (type: QuestionType): DraftOption[] =>
    type === "TRUE_FALSE"
      ? [option(trueFalse[0], true), option(trueFalse[1], false)]
      : [option("", true), option("", false)];

  function change(next: (questions: DraftQuestion[]) => DraftQuestion[]) {
    setDirty(true);
    setQuestions(next);
  }
  function patch(i: number, next: Partial<DraftQuestion>) {
    change((qs) => qs.map((q, idx) => (idx === i ? { ...q, ...next } : q)));
  }

  function setType(i: number, type: QuestionType) {
    const q = questions[i];
    if (!q) return;
    // Switching to/from TRUE_FALSE resets the options; MULTIPLE↔SINGLE keeps them.
    const options =
      type === "TRUE_FALSE" || q.type === "TRUE_FALSE" ? blankOptions(type) : q.options;
    patch(i, { type, options });
  }

  function setOption(i: number, oi: number, next: Partial<Omit<DraftOption, "key" | "id">>) {
    const q = questions[i];
    if (!q) return;
    let options = q.options.map((o, idx) => (idx === oi ? { ...o, ...next } : o));
    // Radio semantics for single-answer questions: only one option stays correct.
    if (next.is_correct === true && q.type !== "MULTIPLE") {
      options = options.map((o, idx) => ({ ...o, is_correct: idx === oi }));
    }
    patch(i, { options });
  }

  function addOption(i: number) {
    const q = questions[i];
    if (!q || q.options.length >= QUIZ_LIMITS.options) return;
    patch(i, { options: [...q.options, option("", false)] });
  }

  const problems = questions.map(questionProblems);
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

  async function submit() {
    if (loadFailed) return;
    setBusy(true);
    setError(null);
    try {
      const payload: QuizQuestionInput[] = questions.map((q) => ({
        id: q.id,
        prompt: q.prompt.trim(),
        type: q.type,
        points: Number(q.points),
        ...(q.explanation !== undefined && { explanation: q.explanation.trim() || null }),
        options: q.options.map((o) => ({
          id: o.id,
          text: o.text.trim(),
          is_correct: o.is_correct,
        })),
      }));
      const id = quizId ?? (await ensureQuizId?.());
      if (!id) throw new Error(t("saveFailed"));
      await saveQuiz(courseId, id, {
        pass_mark: Number(passMark),
        max_attempts: maxAttempts === "" ? null : Number(maxAttempts),
        ...changed,
        questions: payload,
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
    loading,
    loadFailed,
    reload: () => setAttempt((n) => n + 1),
    busy,
    error,
    dirty,

    passMark,
    setPassMark: (value: string) => {
      setDirty(true);
      setPassMark(value);
    },
    maxAttempts,
    setMaxAttempts: (value: string) => {
      setDirty(true);
      setMaxAttempts(value);
    },
    /** How the quiz behaves, with what was changed here. */
    options: behaviour,
    setOptions: (next: Partial<QuizOptions>) => {
      setDirty(true);
      setChanged((all) => ({ ...all, ...next }));
    },
    questions,
    totalPoints: questions.reduce((n, q) => n + (Number(q.points) || 0), 0),

    /** Returns the new question's key, for the cursor to land in it. */
    addQuestion: (): number => {
      const question: DraftQuestion = {
        key: ++keys.current,
        prompt: "",
        type: "SINGLE",
        points: "1",
        options: blankOptions("SINGLE"),
      };
      change((qs) => [...qs, question]);
      return question.key;
    },
    removeQuestion: (i: number) => change((qs) => qs.filter((_, idx) => idx !== i)),
    moveQuestion: (from: number, to: number) => change((qs) => movedItem(qs, from, to) ?? qs),
    setPrompt: (i: number, prompt: string) => patch(i, { prompt }),
    setExplanation: (i: number, explanation: string) => patch(i, { explanation }),
    setPoints: (i: number, points: string) => patch(i, { points }),
    setType,
    setOption,
    addOption,
    removeOption: (i: number, oi: number) => {
      const q = questions[i];
      if (q) patch(i, { options: q.options.filter((_, idx) => idx !== oi) });
    },

    /** What is missing in each question, in the same order. */
    problems,
    settingsProblem,
    /** Can this be saved, by the server's own rules? */
    ready:
      !loading &&
      !loadFailed &&
      questions.length > 0 &&
      settingsProblem === null &&
      problems.every((p) => p.length === 0),
    submit,
    remove,
  };
}

export type QuizBuilderState = ReturnType<typeof useQuizBuilder>;
