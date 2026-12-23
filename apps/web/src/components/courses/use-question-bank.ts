"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  addBankQuestions,
  ApiError,
  copyQuizToBank,
  copyQuizToCourse,
  deleteBankQuestion,
  listBankQuestions,
  previewQuestionImport,
  renameBankCategory,
  saveBankQuestion,
  type BankPage,
  type BankQuestion,
  type BankQuestionInput,
  type ImportedQuestion,
  type QuestionDifficulty,
  type QuestionImportPreview,
} from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { courseError } from "./course-errors";
import { questionInput, questionProblems, useQuestionDrafts } from "./use-question-drafts";

/**
 * The question bank of a course site (docs/lms/v1 V1-11): questions kept to be used again, a file of
 * questions read before anything is written, and a quiz copied somewhere else. The server decides what
 * a row of a file is and what a paper draws; nothing here works that out again.
 */

/** The longest name a category takes (QuizBank). */
export const CATEGORY_LENGTH = 80;

/** The category filter: every question, the ones without a category, or one category's id. */
export type CategoryFilter = "" | "none" | string;

/** How long after the last key the bank is searched. */
const SEARCH_WAIT = 300;

export function useQuestionBank({ enabled = true }: { enabled?: boolean } = {}) {
  const [search, setSearch] = useState("");
  /** What was last searched for: `search` runs ahead of it while the trainer types. */
  const [sought, setSought] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("");
  const [difficulty, setDifficulty] = useState<QuestionDifficulty | "">("");
  const [page, setPage] = useState<BankPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState(0);
  /** Each reading has a number: an answer to an older one is dropped. */
  const reading = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setSought(search.trim()), SEARCH_WAIT);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!enabled) return;
    const mine = ++reading.current;
    setLoading(true);
    listBankQuestions({ search: sought, category, difficulty: difficulty || undefined })
      .then((next) => {
        if (mine !== reading.current) return;
        setPage(next);
        setFailed(false);
      })
      .catch(() => {
        if (mine === reading.current) setFailed(true);
      })
      .finally(() => {
        if (mine === reading.current) setLoading(false);
      });
  }, [enabled, sought, category, difficulty, token]);

  const refresh = useCallback(() => setToken((n) => n + 1), []);

  /** The next page, under the ones that are shown. */
  async function more() {
    if (page === null || busy) return;
    const mine = reading.current;
    setBusy(true);
    try {
      const next = await listBankQuestions({
        search: sought,
        category,
        difficulty: difficulty || undefined,
        offset: page.questions.length,
      });
      if (mine !== reading.current) return;
      setPage({ ...next, questions: [...page.questions, ...next.questions] });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  /** Take a question out of the bank. True when it went. */
  async function remove(question: BankQuestion): Promise<boolean> {
    setBusy(true);
    try {
      await deleteBankQuestion(question.id);
      refresh();
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Another name for a category. True when it took; the filter follows a category that was joined into another. */
  async function rename(id: string, name: string): Promise<boolean> {
    setBusy(true);
    try {
      const now = await renameBankCategory(id, name);
      if (category === id) setCategory(now.id);
      refresh();
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    questions: page?.questions ?? [],
    /** Every question the filters find. */
    total: page?.total ?? 0,
    categories: page?.categories ?? [],
    pool: page?.pool ?? [],
    /** Nothing was ever read: the list has nothing to show under the wait or the failure. */
    unread: page === null,
    loading,
    failed,
    busy,
    search,
    setSearch,
    category,
    setCategory,
    difficulty,
    setDifficulty,
    filtered: sought !== "" || category !== "" || difficulty !== "",
    clear: () => {
      setSearch("");
      setCategory("");
      setDifficulty("");
    },
    refresh,
    more,
    remove,
    rename,
  };
}

export type QuestionBankState = ReturnType<typeof useQuestionBank>;

/** How many questions a rule could take from the bank as it stands: no category is the ones without one. */
export function poolCount(
  pool: BankPage["pool"],
  categoryId: string | null,
  difficulty: QuestionDifficulty | null,
): number {
  return pool
    .filter((p) => p.category_id === categoryId && (difficulty === null || p.difficulty === difficulty))
    .reduce((n, p) => n + p.count, 0);
}

/** The bank as a quiz's draw rules need it: its categories and what each could give. Null until it is read. */
export function useBankPool(): BankPage | null {
  const [bank, setBank] = useState<BankPage | null>(null);
  useEffect(() => {
    let alive = true;
    void listBankQuestions()
      .then((page) => alive && setBank(page))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return bank;
}

/** One bank question being written: a new one, or `question` changed in its place. */
export function useBankQuestion({
  question,
  trueFalse,
  onSaved,
}: {
  question: BankQuestion | null;
  trueFalse: readonly [string, string];
  onSaved: () => void;
}) {
  const tCourses = useTranslations("courses");
  const drafts = useQuestionDrafts({ trueFalse });
  const [category, setCategory] = useState(question?.category ?? "");
  const [difficulty, setDifficulty] = useState<QuestionDifficulty | "">(question?.difficulty ?? "");
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const { load, addQuestion } = drafts;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (question !== null) load([question]);
    else addQuestion();
  }, [question, load, addQuestion]);

  const draft = drafts.questions[0];
  const problems = draft ? questionProblems(draft) : [];

  async function submit() {
    if (!draft || problems.length > 0) return;
    setBusy(true);
    setError(null);
    const input: BankQuestionInput = {
      ...questionInput(draft),
      category: category.trim() || null,
      difficulty: difficulty || null,
    };
    try {
      if (question !== null) await saveBankQuestion(question.id, input);
      else await addBankQuestions([input]);
      onSaved();
    } catch (e) {
      setError(courseError(e, tCourses));
    } finally {
      setBusy(false);
    }
  }

  return {
    drafts,
    draft,
    problems,
    category,
    setCategory: (value: string) => {
      setChanged(true);
      setCategory(value);
    },
    difficulty,
    setDifficulty: (value: QuestionDifficulty | "") => {
      setChanged(true);
      setDifficulty(value);
    },
    dirty: changed || (question !== null ? drafts.dirty : draft !== undefined && draft.prompt.trim() !== ""),
    busy,
    error,
    submit,
  };
}

/** A file of questions: read it and look at it. What is done with its rows is the caller's. */
export function useQuestionImport() {
  const t = useTranslations("studio.quizzes.bank.import");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const tCourses = useTranslations("courses");
  const locale = useLocale();
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<QuestionImportPreview | null>(null);
  const [busy, setBusy] = useState<"reading" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);

  function say(e: unknown): string {
    const body = e instanceof ApiError ? (e.body as Record<string, unknown> | undefined) : undefined;
    const code = String(body?.code ?? "");
    if (code === "import_too_long") return t("error.tooLong", { max: Number(body?.max ?? 300) });
    if (code === "import_empty") return t("error.empty");
    if (code === "import_unreadable") return t("error.unreadable");
    return courseError(e, tCourses);
  }

  async function read(file: File) {
    if (busy !== null) return;
    setBusy("reading");
    setError(null);
    setPreview(null);
    setFileName(file.name);
    try {
      setPreview(await previewQuestionImport(file));
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(null);
    }
  }

  /** Put these rows in the bank. True when they went in. */
  async function toBank(questions: ImportedQuestion[]): Promise<boolean> {
    if (busy !== null || questions.length === 0) return false;
    setBusy("saving");
    setError(null);
    try {
      await addBankQuestions(questions.map((q) => ({ ...q, spec: q.spec ?? undefined })));
      return true;
    } catch (e) {
      setError(say(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** A sheet with the headings the reader looks for, and a row of each common kind to write over. */
  async function template() {
    const rows: string[][] = [
      [t("sample.single"), "", t("sample.singleAnswers"), t("sample.singleRight"), "1", t("sample.explanation"), t("sample.category"), tBuilder("difficulty.EASY")],
      [t("sample.multiple"), "", "2 | 3 | 4 | 5", "2 | 3 | 5", "2", "", t("sample.category"), tBuilder("difficulty.MEDIUM")],
      [t("sample.trueFalse"), "", "", tBuilder("true"), "1", "", "", ""],
      [t("sample.text"), "", "", t("sample.textRight"), "1", "", "", ""],
      [t("sample.blanks"), "", "", "100 | 0", "2", "", "", tBuilder("difficulty.HARD")],
      [t("sample.long"), "", "", "", "5", "", "", ""],
    ];
    try {
      await exportRowsToExcel<string[]>({
        fileName: "questions-template",
        sheetName: t("sheet"),
        rightToLeft: locale === "ar",
        rows,
        columns: (
          ["prompt", "type", "answers", "correct", "points", "explanation", "category", "difficulty"] as const
        ).map((key, i) => ({
          header: t(`column.${key}`),
          value: (row: string[]) => row[i],
          width: key === "prompt" || key === "answers" ? 44 : 22,
        })),
      });
    } catch (e) {
      setError(say(e));
    }
  }

  return { fileName, preview, busy, error, read, toBank, template };
}

/** A quiz used again: the whole of it in another course, or its questions in the bank. */
export function useQuizCopies() {
  const tCourses = useTranslations("courses");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T>(work: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (e) {
      setError(courseError(e, tCourses));
      return null;
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    error,
    toCourse: (quizId: string, courseId: string) => run(() => copyQuizToCourse(quizId, courseId)),
    toBank: (quizId: string, category: string) => run(() => copyQuizToBank(quizId, category.trim() || null)),
  };
}
