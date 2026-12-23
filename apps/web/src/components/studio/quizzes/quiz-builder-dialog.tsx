"use client";

import { FileSpreadsheet, Library, ListChecks, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  QUIZ_LIMITS,
  useQuizBuilder,
  type QuizBuilderState,
} from "@/components/courses/use-quiz-builder";
import { QUIZ_SHOW_ANSWERS, type QuizShowAnswers } from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";
import { StudioButton } from "../button";
import { fieldClass, StudioDisclosure, StudioField, StudioSwitch } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioSegmented } from "../segmented";
import { useUnsavedDialog } from "../unsaved";
import { BankPickDialog } from "./bank-pick-dialog";
import { ImportQuestionsDialog } from "./import-questions-dialog";
import { QuestionCard } from "./question-card";
import { QuizDraws } from "./quiz-draws";

/**
 * The studio's quiz builder: the pass mark, how many tries, and the questions with their answers,
 * saved together. Opened from a lesson in the course editor and from `/lms/quizzes`.
 *
 * `lessonTitle` is for a lesson that carries optional questions: `quizId` may then be null and
 * `ensureQuizId` attaches a quiz on the first save, so opening and closing leaves nothing behind; and
 * the whole set can be removed.
 */
export function StudioQuizBuilder({
  courseId,
  quizId,
  ensureQuizId,
  lessonTitle,
  name,
  attemptCount = 0,
  onClose,
  onSaved,
}: {
  courseId: string;
  quizId: string | null;
  ensureQuizId?: () => Promise<string>;
  lessonTitle?: string;
  /** What the quiz is called, where it is not named by a lesson's questions. */
  name?: string;
  /** How many times learners have submitted it, where the opener knows. */
  attemptCount?: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("studio.quizzes.builder");
  const tQuiz = useTranslations("courses.quiz");
  const tSales = useTranslations("studio.overview.sales");
  const forLesson = lessonTitle !== undefined;
  const quiz = useQuizBuilder({
    courseId,
    quizId,
    ensureQuizId,
    trueFalse: [t("true"), t("false")],
    explain: () => tQuiz("saveFailed"),
    onSaved,
  });
  const { questions, draws, busy } = quiz;
  /** The window that is open over this one: the bank to pick from, or a file to read. */
  const [adding, setAdding] = useState<"bank" | "file" | null>(null);
  /** Save was pressed with something missing: from then on each question says what it needs. */
  const [tried, setTried] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const unsaved = useUnsavedDialog(quiz.dirty, onClose);

  function save() {
    if (quiz.ready) {
      void quiz.submit();
      return;
    }
    setTried(true);
    const first =
      quiz.settingsProblem !== null
        ? "settings"
        : quiz.problems.some((p) => p.length > 0)
          ? String(questions[quiz.problems.findIndex((p) => p.length > 0)]?.key)
          : "draws";
    const part = body.current?.querySelector<HTMLElement>(`[data-part="${first}"]`);
    part?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    part?.querySelector<HTMLElement>("input, textarea")?.focus();
  }

  function add() {
    setFocusKey(quiz.addQuestion());
  }

  /** Three ways to a question: write one, take some from the bank, or read a file. */
  const addButtons = (kind: "primary" | "outline") => (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <StudioButton kind={kind} icon={Plus} disabled={busy} onClick={add} data-testid="add-question">
        {tQuiz("addQuestion")}
      </StudioButton>
      <StudioButton
        kind="outline"
        icon={Library}
        disabled={busy}
        onClick={() => setAdding("bank")}
        data-testid="add-from-bank"
      >
        {t("fromBank")}
      </StudioButton>
      <StudioButton
        kind="outline"
        icon={FileSpreadsheet}
        disabled={busy}
        onClick={() => setAdding("file")}
        data-testid="add-from-file"
      >
        {t("fromFile")}
      </StudioButton>
    </div>
  );
  const drawn = draws.reduce((n, d) => n + (Number(d.take) || 0), 0);

  return (
    <StudioDialog
      open
      size="xl"
      onClose={removing ? () => setRemoving(false) : unsaved.close}
      title={forLesson ? tQuiz("lessonTitle", { lesson: lessonTitle }) : (name ?? tQuiz("title"))}
      description={
        questions.length === 0
          ? undefined
          : `${tQuiz("questionCount", { n: questions.length })} · ${t("points", { count: quiz.totalPoints })}${
              drawn > 0 ? ` · ${t("draws.set", { count: drawn })}` : ""
            }`
      }
      footer={
        removing ? (
          <>
            <StudioButton kind="quiet" disabled={busy} onClick={() => setRemoving(false)}>
              {tQuiz("cancel")}
            </StudioButton>
            <StudioButton
              kind="danger"
              icon={Trash2}
              disabled={busy}
              onClick={() => void quiz.remove()}
              data-testid="confirm-remove-questions"
            >
              {tQuiz("removeAll")}
            </StudioButton>
          </>
        ) : unsaved.asking ? (
          unsaved.actions
        ) : (
          <>
            {forLesson && quizId !== null && !quiz.loading && !quiz.loadFailed && (
              <StudioButton
                kind="danger"
                icon={Trash2}
                disabled={busy}
                onClick={() => setRemoving(true)}
                className="me-auto"
              >
                {tQuiz("removeAll")}
              </StudioButton>
            )}
            <StudioButton kind="quiet" disabled={busy} onClick={unsaved.close}>
              {tQuiz("cancel")}
            </StudioButton>
            <StudioButton
              kind="primary"
              disabled={
                busy ||
                quiz.uploading ||
                quiz.loading ||
                quiz.loadFailed ||
                !quiz.dirty ||
                questions.length + draws.length === 0
              }
              onClick={save}
              data-testid="save-quiz"
            >
              {t("save")}
            </StudioButton>
          </>
        )
      }
    >
      <div ref={body} className="grid grid-cols-1 gap-5" data-testid="studio-quiz-builder">
        {removing ? <StudioNote tone="wait">{t("removeWarning")}</StudioNote> : unsaved.note}
        {quiz.loadFailed ? (
          <StudioNote
            tone="bad"
            action={
              <StudioButton size="sm" onClick={quiz.reload}>
                {tSales("retry")}
              </StudioButton>
            }
          >
            {tQuiz("loadFailed")}
          </StudioNote>
        ) : (
          quiz.error !== null && <StudioNote tone="bad">{quiz.error}</StudioNote>
        )}

        {quiz.loading ? (
          <div className="grid grid-cols-1 gap-3" data-testid="quiz-loading">
            <StudioSkeleton className="h-16 w-full" />
            <StudioSkeleton className="h-40 w-full" />
          </div>
        ) : quiz.loadFailed ? null : (
          <>
            {attemptCount > 0 && quiz.dirty && (
              <StudioNote data-testid="quiz-answered">
                {t("answered", { count: attemptCount })}
              </StudioNote>
            )}

            {questions.length + draws.length === 0 ? (
              <>
                <StudioEmpty
                  icon={ListChecks}
                  title={tQuiz("noQuestions")}
                  hint={forLesson ? t("lessonHint") : t("emptyHint")}
                  action={addButtons("primary")}
                  className="py-6"
                />
                <QuizDraws quiz={quiz} />
              </>
            ) : (
              <>
                <Settings quiz={quiz} />
                <Behaviour quiz={quiz} />
                <ol className="grid grid-cols-1 gap-4">
                  {questions.map((q, i) => (
                    <QuestionCard
                      key={q.key}
                      quiz={quiz}
                      question={q}
                      index={i}
                      problems={tried ? (quiz.problems[i] ?? []) : []}
                      autoFocus={focusKey === q.key}
                    />
                  ))}
                </ol>
                {addButtons("outline")}
                <QuizDraws quiz={quiz} />
              </>
            )}
          </>
        )}
      </div>

      {adding === "bank" && (
        <BankPickDialog
          onClose={() => setAdding(null)}
          onPick={(picked) => {
            setAdding(null);
            setFocusKey(quiz.addCopies(picked)[0] ?? null);
          }}
        />
      )}
      {adding === "file" && (
        <ImportQuestionsDialog
          into="quiz"
          onClose={() => setAdding(null)}
          onTake={(taken) => {
            setAdding(null);
            setFocusKey(quiz.addCopies(taken)[0] ?? null);
          }}
        />
      )}
    </StudioDialog>
  );
}

function Settings({ quiz }: { quiz: QuizBuilderState }) {
  const t = useTranslations("studio.quizzes.builder");
  const tQuiz = useTranslations("courses.quiz");
  const { kind } = quiz.options;
  return (
    <div data-part="settings" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="grid grid-cols-1 justify-items-start gap-1.5 sm:col-span-2">
        <StudioSegmented
          label={t("kind.label")}
          value={kind}
          onChange={(next) => quiz.setOptions({ kind: next })}
          options={(["QUIZ", "ASSIGNMENT"] as const).map((k) => ({ value: k, label: t(`kind.${k}`) }))}
        />
        <p className="text-studio-muted text-[13px] leading-[1.7]">{t(`kind.hint.${kind}`)}</p>
      </div>
      <StudioField label={tQuiz("passMark")} hint={t("passMarkHint")}>
        {(field) => (
          <input
            {...field}
            type="number"
            inputMode="numeric"
            min={0}
            max={QUIZ_LIMITS.passMark}
            value={quiz.passMark}
            aria-invalid={quiz.settingsProblem === "passMark"}
            onWheel={(e) => e.currentTarget.blur()}
            onChange={(e) => quiz.setPassMark(e.target.value)}
            className={fieldClass}
          />
        )}
      </StudioField>
      <StudioField
        label={t(kind === "ASSIGNMENT" ? "kind.attempts" : "attempts")}
        hint={t(kind === "ASSIGNMENT" ? "kind.attemptsHint" : "attemptsHint")}
      >
        {(field) => (
          <input
            {...field}
            type="number"
            inputMode="numeric"
            min={1}
            max={QUIZ_LIMITS.attempts}
            value={quiz.maxAttempts}
            placeholder={tQuiz("unlimited")}
            aria-invalid={quiz.settingsProblem === "maxAttempts"}
            onWheel={(e) => e.currentTarget.blur()}
            onChange={(e) => quiz.setMaxAttempts(e.target.value)}
            className={fieldClass}
          />
        )}
      </StudioField>
      <StudioField
        label={t("showAnswers.label")}
        hint={t(`showAnswers.hint.${quiz.options.show_answers}`)}
        className="sm:col-span-2"
      >
        {(field) => (
          <select
            {...field}
            value={quiz.options.show_answers}
            onChange={(e) => quiz.setOptions({ show_answers: e.target.value as QuizShowAnswers })}
            className={fieldClass}
          >
            {QUIZ_SHOW_ANSWERS.map((when) => (
              <option key={when} value={when}>
                {t(`showAnswers.${when}`)}
              </option>
            ))}
          </select>
        )}
      </StudioField>
      {(quiz.settingsProblem === "passMark" || quiz.settingsProblem === "maxAttempts") && (
        <p role="alert" className="text-studio-bad text-[13px] font-bold sm:col-span-2">
          {t(`settings.${quiz.settingsProblem}`)}
        </p>
      )}
    </div>
  );
}

/** The waits a trainer picks from, in minutes; one set some other way is added to them. */
const WAITS = [10, 30, 60, 360, 1440, 4320, 10080];

/** What most quizzes never need: a time, dates, a wait between tries, order and half marks. */
function Behaviour({ quiz }: { quiz: QuizBuilderState }) {
  const t = useTranslations("studio.quizzes.builder.time");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const locale = useLocale();
  const { session } = useAuth();
  const zone = session?.academy?.timezone ?? "UTC";
  const { options, setOptions, settingsProblem } = quiz;
  const assignment = options.kind === "ASSIGNMENT";
  const problem = settingsProblem === "duration" || settingsProblem === "window" ? settingsProblem : null;
  const wait = options.retry_wait_minutes;
  const waits = wait === null || WAITS.includes(wait) ? WAITS : [...WAITS, wait].sort((a, b) => a - b);
  const waitName = (minutes: number) =>
    minutes % 1440 === 0
      ? t("days", { count: minutes / 1440 })
      : minutes % 60 === 0
        ? t("hours", { count: minutes / 60 })
        : t("minutes", { count: minutes });
  // The field's own words ("2026-12-22T14:00") are the academy's clock: shown as they are, not moved.
  const moment = (iso: string) =>
    new Intl.DateTimeFormat(numeralLocale(locale), {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(`${iso}:00Z`));
  const set = [
    options.duration_minutes !== null && t("minutes", { count: options.duration_minutes }),
    options.opens_at !== null && t("opensSet", { date: moment(options.opens_at) }),
    options.closes_at !== null && t("closesSet", { date: moment(options.closes_at) }),
    options.shuffle_questions && t("shuffleSet"),
    options.one_by_one && t("oneByOneSet"),
  ].filter(Boolean);
  /** Open from the start when something in it is set already. */
  const [startOpen] = useState(set.length > 0);

  return (
    <StudioDisclosure
      title={t("title")}
      summary={set.length > 0 ? set.join(" · ") : t("summary")}
      // The deadline of an assignment is in here.
      open={startOpen || assignment || problem !== null || undefined}
      data-testid="quiz-behaviour"
    >
      <div
        data-part={problem !== null ? "settings" : undefined}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      >
        <StudioField label={t("duration")} hint={t("durationHint")}>
          {(field) => (
            <input
              {...field}
              type="number"
              inputMode="numeric"
              min={1}
              max={QUIZ_LIMITS.minutes}
              value={options.duration_minutes ?? ""}
              placeholder={t("noDuration")}
              aria-invalid={problem === "duration"}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) =>
                setOptions({
                  duration_minutes: e.target.value === "" ? null : Number(e.target.value),
                })
              }
              className={fieldClass}
            />
          )}
        </StudioField>
        <StudioField label={t("wait")} hint={t("waitHint")}>
          {(field) => (
            <select
              {...field}
              value={wait ?? ""}
              onChange={(e) =>
                setOptions({
                  retry_wait_minutes: e.target.value === "" ? null : Number(e.target.value),
                })
              }
              className={fieldClass}
            >
              <option value="">{t("noWait")}</option>
              {waits.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {waitName(minutes)}
                </option>
              ))}
            </select>
          )}
        </StudioField>
        {(["opens_at", "closes_at"] as const).map((key) => (
          <StudioField
            key={key}
            label={assignment && key === "closes_at" ? tBuilder("kind.deadline") : t(key)}
            hint={
              assignment && key === "closes_at"
                ? tBuilder("kind.deadlineHint", { zone })
                : t(`${key}_hint`, { zone })
            }
          >
            {(field) => (
              <input
                {...field}
                type="datetime-local"
                value={options[key] ?? ""}
                aria-invalid={problem === "window"}
                onChange={(e) => setOptions({ [key]: e.target.value || null })}
                className={fieldClass}
              />
            )}
          </StudioField>
        ))}
      </div>
      {problem !== null && (
        <p role="alert" className="text-studio-bad text-[13px] font-bold">
          {tBuilder(`settings.${problem}`)}
        </p>
      )}
      <div className="divide-studio-rule border-studio-rule divide-y border-t">
        {(["one_by_one", "shuffle_questions", "shuffle_options", "partial_credit"] as const).map(
          (key) => (
            <StudioSwitch
              key={key}
              label={t(key)}
              hint={t(`${key}_hint`)}
              checked={options[key]}
              onChange={(on) => setOptions({ [key]: on })}
            />
          ),
        )}
      </div>
    </StudioDisclosure>
  );
}
