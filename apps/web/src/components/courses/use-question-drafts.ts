"use client";

import { useRef, useState } from "react";
import {
  CHOICE_TYPES,
  type QuestionSpec,
  type QuestionType,
  type QuizDetail,
  type QuizQuestionInput,
} from "@/lib/api";
import type { QuizFileKind, QuizMedia } from "@/lib/learn-api";
import { movedItem } from "./use-course-editor";

/**
 * Questions being written, whoever will keep them: a quiz (use-quiz-builder.ts) or the question bank
 * (use-question-bank.ts). One place knows what a question is made of, what it still needs, and what a
 * save says of it.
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
  /** Accepted answers to one part, and the length of each. */
  accepted: 20,
  answer: 300,
  /** Pairs, things to order, blanks: how many, and the words of each. */
  pieces: 10,
  piece: 500,
  /** Files one question may take. */
  files: 5,
} as const;

/** `key` is the screen's own: it keeps a question's fields together while questions change places. */
export interface DraftOption {
  key: number;
  /** The server's, once it is saved. */
  id?: string;
  text: string;
  is_correct: boolean;
  /** Undefined until there is one or it was taken off: only then does a save carry it. */
  media?: QuizMedia | null;
}

/**
 * What the types that are not choices are written with, as typed. A question carries all of it, so one
 * that changes its type and changes back has lost nothing; a save sends what its type reads.
 */
export interface DraftSpec {
  /** One accepted answer to a line. */
  accepted: string;
  value: string;
  tolerance: string;
  pairs: Array<{ key: number; left: string; right: string }>;
  items: Array<{ key: number; text: string }>;
  /** For each ___ in the prompt, in order: one accepted answer to a line. */
  blanks: string[];
  kinds: QuizFileKind[];
  maxFiles: number;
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
  media?: QuizMedia | null;
  options: DraftOption[];
  spec: DraftSpec;
}

export type QuestionProblem =
  | "prompt"
  | "optionText"
  | "correctOne"
  | "correctSome"
  | "points"
  | "accepted"
  | "value"
  | "tolerance"
  | "pairs"
  | "items"
  | "noBlank"
  | "blanks"
  | "kinds";

/** The answers written in a field that takes one to a line. */
const lines = (text: string): string[] =>
  text.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]));

/** How many blanks a sentence has: three underscores or more, as the server counts them. */
export const blankCount = (prompt: string): number => prompt.match(/_{3,}/g)?.length ?? 0;

/** A whole number from `min` to `max`, as typed in a field. */
export function inRange(text: string, min: number, max: number): boolean {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max;
}

/** What still keeps this question from being saved, in the order it is written. */
export function questionProblems(q: DraftQuestion): QuestionProblem[] {
  const correct = q.options.filter((o) => o.is_correct).length;
  const problems: QuestionProblem[] = [];
  if (q.prompt.trim() === "") problems.push("prompt");
  if (!inRange(q.points, 1, QUIZ_LIMITS.points)) problems.push("points");
  if (CHOICE_TYPES.includes(q.type)) {
    if (q.options.length < 2 || q.options.some((o) => o.text.trim() === "" && !o.media)) {
      problems.push("optionText");
    }
    if (q.type === "MULTIPLE" ? correct < 1 : correct !== 1) {
      problems.push(q.type === "MULTIPLE" ? "correctSome" : "correctOne");
    }
    return problems;
  }

  const { spec } = q;
  const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));
  const different = (texts: string[]) => new Set(texts.map((text) => text.trim())).size > 1;
  const blanks = blankCount(q.prompt);
  if (q.type === "TEXT" && lines(spec.accepted).length === 0) problems.push("accepted");
  if (q.type === "NUMBER") {
    if (!isNumber(spec.value)) problems.push("value");
    if (spec.tolerance !== "" && !(isNumber(spec.tolerance) && Number(spec.tolerance) >= 0)) {
      problems.push("tolerance");
    }
  }
  if (
    q.type === "MATCH" &&
    (spec.pairs.some((p) => p.left.trim() === "" || p.right.trim() === "") ||
      !different(spec.pairs.map((p) => p.right)))
  ) {
    problems.push("pairs");
  }
  if (
    q.type === "ORDER" &&
    (spec.items.some((i) => i.text.trim() === "") || !different(spec.items.map((i) => i.text)))
  ) {
    problems.push("items");
  }
  if (q.type === "FILE" && spec.kinds.length === 0) problems.push("kinds");
  if (q.type === "BLANKS") {
    if (blanks === 0 || blanks > QUIZ_LIMITS.pieces) problems.push("noBlank");
    else if (Array.from({ length: blanks }, (_, i) => lines(spec.blanks[i] ?? "")).some((a) => a.length === 0)) {
      problems.push("blanks");
    }
  }
  return problems;
}

/** What a save says of a question that is not a choice. */
function specOf({ type, prompt, spec }: DraftQuestion): QuestionSpec | undefined {
  switch (type) {
    case "TEXT":
      return { accepted: lines(spec.accepted) };
    case "NUMBER":
      return { value: Number(spec.value), tolerance: Number(spec.tolerance) };
    case "MATCH":
      return { pairs: spec.pairs.map((p) => ({ left: p.left.trim(), right: p.right.trim() })) };
    case "ORDER":
      return { items: spec.items.map((i) => i.text.trim()) };
    case "BLANKS":
      return {
        blanks: Array.from({ length: blankCount(prompt) }, (_, i) => ({
          accepted: lines(spec.blanks[i] ?? ""),
        })),
      };
    case "FILE":
      return { kinds: spec.kinds, max_files: spec.maxFiles };
    default:
      return undefined;
  }
}

/** A question as the server gives it to an editor, or as a file made it: the second has no ids. */
export type ReadQuestion = Omit<QuizDetail["questions"][number], "id" | "media" | "options"> & {
  id?: string;
  media?: QuizMedia | null;
  options: Array<{ id?: string; text: string; is_correct: boolean; media?: QuizMedia | null }>;
};

export function useQuestionDrafts({
  trueFalse = ["True", "False"],
}: {
  /** The two answers a new true/false question starts with. The learner reads them as they are. */
  trueFalse?: readonly [string, string];
} = {}) {
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);
  const [dirty, setDirty] = useState(false);
  /** How many files are on their way: nothing is saved without them. */
  const [uploads, setUploads] = useState(0);
  const keys = useRef(0);

  function draftSpec(spec: QuestionSpec | null): DraftSpec {
    const key = () => ++keys.current;
    return {
      accepted: spec?.accepted?.join("\n") ?? "",
      value: spec?.value != null ? String(spec.value) : "",
      tolerance: spec?.tolerance ? String(spec.tolerance) : "",
      pairs: (spec?.pairs ?? [{ left: "", right: "" }, { left: "", right: "" }]).map((p) => ({
        key: key(),
        ...p,
      })),
      items: (spec?.items ?? ["", "", ""]).map((text) => ({ key: key(), text })),
      blanks: spec?.blanks?.map((b) => b.accepted.join("\n")) ?? [],
      kinds: spec?.kinds ?? ["IMAGE", "PDF"],
      maxFiles: spec?.max_files ?? 1,
    };
  }

  /** A question that exists, as a draft. `asNew` leaves its ids behind: saved, it is another question. */
  function draftOf(q: ReadQuestion, asNew = false): DraftQuestion {
    return {
      key: ++keys.current,
      ...(!asNew && q.id !== undefined && { id: q.id }),
      prompt: q.prompt,
      type: q.type,
      points: String(q.points),
      ...(q.explanation && { explanation: q.explanation }),
      ...(q.media && { media: q.media }),
      options: q.options.map((o) => ({
        key: ++keys.current,
        ...(!asNew && o.id !== undefined && { id: o.id }),
        text: o.text,
        is_correct: o.is_correct,
        ...(o.media && { media: o.media }),
      })),
      spec: draftSpec(q.spec),
    };
  }

  const option = (text: string, is_correct: boolean): DraftOption => ({
    key: ++keys.current,
    text,
    is_correct,
  });
  const blankOptions = (type: QuestionType): DraftOption[] =>
    type === "TRUE_FALSE"
      ? [option(trueFalse[0], true), option(trueFalse[1], false)]
      : [option("", true), option("", false)];

  /** A question with nothing written in it yet. */
  const blank = (): DraftQuestion => ({
    key: ++keys.current,
    prompt: "",
    type: "SINGLE",
    points: "1",
    options: blankOptions("SINGLE"),
    spec: draftSpec(null),
  });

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
    // Switching to/from TRUE_FALSE resets the options; any other change keeps them, even to a type
    // that does not use them, because it may be changed back.
    const options =
      type === "TRUE_FALSE" || q.type === "TRUE_FALSE" || q.options.length === 0
        ? blankOptions(type)
        : q.options;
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

  /**
   * A file that was sent for a question, or for one of its answers. It is named by its key and not its
   * place: the list may have changed while the file was on its way.
   */
  function setMedia(questionKey: number, media: QuizMedia | null, optionKey?: number) {
    change((qs) =>
      qs.map((q) =>
        q.key !== questionKey
          ? q
          : optionKey === undefined
            ? { ...q, media }
            : { ...q, options: q.options.map((o) => (o.key === optionKey ? { ...o, media } : o)) },
      ),
    );
  }

  function addOption(i: number) {
    const q = questions[i];
    if (!q || q.options.length >= QUIZ_LIMITS.options) return;
    patch(i, { options: [...q.options, option("", false)] });
  }

  return {
    questions,
    /** What is missing in each question, in the same order. */
    problems: questions.map(questionProblems),
    /** Something was written since {@link load}. */
    dirty,
    /** Start from what is saved: nothing is changed yet. */
    load: (saved: ReadQuestion[]) => {
      setQuestions(saved.map((q) => draftOf(q)));
      setDirty(false);
    },

    /** Returns the new question's key, for the cursor to land in it. */
    addQuestion: (): number => {
      const question = blank();
      change((qs) => [...qs, question]);
      return question.key;
    },
    /** Questions from somewhere else (the bank, a file), added at the end as new ones. Returns their keys. */
    addCopies: (from: ReadQuestion[]): number[] => {
      const copies = from.map((q) => draftOf(q, true));
      change((qs) => [...qs, ...copies]);
      return copies.map((q) => q.key);
    },
    removeQuestion: (i: number) => change((qs) => qs.filter((_, idx) => idx !== i)),
    moveQuestion: (from: number, to: number) => change((qs) => movedItem(qs, from, to) ?? qs),
    setPrompt: (i: number, prompt: string) => patch(i, { prompt }),
    setExplanation: (i: number, explanation: string) => patch(i, { explanation }),
    setPoints: (i: number, points: string) => patch(i, { points }),
    setType,
    setSpec: (i: number, spec: Partial<DraftSpec>) =>
      change((qs) => qs.map((q, idx) => (idx === i ? { ...q, spec: { ...q.spec, ...spec } } : q))),
    newKey: () => ++keys.current,
    setMedia,
    /** A file of these questions began or stopped being on its way. */
    setUploading: (on: boolean) => setUploads((n) => n + (on ? 1 : -1)),
    uploading: uploads > 0,
    setOption,
    addOption,
    removeOption: (i: number, oi: number) => {
      const q = questions[i];
      if (q) patch(i, { options: q.options.filter((_, idx) => idx !== oi) });
    },
  };
}

/** What the editors of one question need of whoever holds it. */
export type QuestionDraftsState = ReturnType<typeof useQuestionDrafts>;

/** What a save says of a question. */
export function questionInput(q: DraftQuestion): QuizQuestionInput {
  return {
    id: q.id,
    prompt: q.prompt.trim(),
    type: q.type,
    points: Number(q.points),
    ...(q.explanation !== undefined && { explanation: q.explanation.trim() || null }),
    ...(q.media !== undefined && { media_asset_id: q.media?.id ?? null }),
    ...(CHOICE_TYPES.includes(q.type)
      ? {
          options: q.options.map((o) => ({
            id: o.id,
            text: o.text.trim(),
            is_correct: o.is_correct,
            ...(o.media !== undefined && { media_asset_id: o.media?.id ?? null }),
          })),
        }
      : { options: [], spec: specOf(q) }),
  };
}
