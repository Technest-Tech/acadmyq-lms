"use client";

import { ArrowDown, ArrowUp, Check, Lightbulb, ListChecks, Plus, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  QUIZ_LIMITS,
  useQuizBuilder,
  type DraftQuestion,
  type QuestionProblem,
  type QuizBuilderState,
} from "@/components/courses/use-quiz-builder";
import {
  QUESTION_TYPES,
  QUIZ_SHOW_ANSWERS,
  type QuestionType,
  type QuizShowAnswers,
} from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import {
  fieldClass,
  StudioDisclosure,
  StudioField,
  StudioSwitch,
  textareaFieldClass,
} from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { useUnsavedDialog } from "../unsaved";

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
  const { questions, busy } = quiz;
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
        : String(questions[quiz.problems.findIndex((p) => p.length > 0)]?.key);
    const part = body.current?.querySelector<HTMLElement>(`[data-part="${first}"]`);
    part?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    part?.querySelector<HTMLElement>("input, textarea")?.focus();
  }

  function add() {
    setFocusKey(quiz.addQuestion());
  }

  const addButton = (kind: "primary" | "outline") => (
    <StudioButton
      kind={kind}
      icon={Plus}
      block={kind === "outline"}
      disabled={busy}
      onClick={add}
      data-testid="add-question"
    >
      {tQuiz("addQuestion")}
    </StudioButton>
  );

  return (
    <StudioDialog
      open
      size="xl"
      onClose={removing ? () => setRemoving(false) : unsaved.close}
      title={forLesson ? tQuiz("lessonTitle", { lesson: lessonTitle }) : (name ?? tQuiz("title"))}
      description={
        questions.length === 0
          ? undefined
          : `${tQuiz("questionCount", { n: questions.length })} · ${t("points", { count: quiz.totalPoints })}`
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
                busy || quiz.loading || quiz.loadFailed || !quiz.dirty || questions.length === 0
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

            {questions.length === 0 ? (
              <StudioEmpty
                icon={ListChecks}
                title={tQuiz("noQuestions")}
                hint={forLesson ? t("lessonHint") : t("emptyHint")}
                action={addButton("primary")}
                className="py-6"
              />
            ) : (
              <>
                <Settings quiz={quiz} />
                <Behaviour quiz={quiz} />
                <ol className="grid grid-cols-1 gap-4">
                  {questions.map((q, i) => (
                    <Question
                      key={q.key}
                      quiz={quiz}
                      question={q}
                      index={i}
                      problems={tried ? (quiz.problems[i] ?? []) : []}
                      autoFocus={focusKey === q.key}
                    />
                  ))}
                </ol>
                {addButton("outline")}
              </>
            )}
          </>
        )}
      </div>
    </StudioDialog>
  );
}

function Settings({ quiz }: { quiz: QuizBuilderState }) {
  const t = useTranslations("studio.quizzes.builder");
  const tQuiz = useTranslations("courses.quiz");
  return (
    <div data-part="settings" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
      <StudioField label={t("attempts")} hint={t("attemptsHint")}>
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
      open={startOpen || problem !== null || undefined}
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
          <StudioField key={key} label={t(key)} hint={t(`${key}_hint`, { zone })}>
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

function Question({
  quiz,
  question: q,
  index,
  problems,
  autoFocus,
}: {
  quiz: QuizBuilderState;
  question: DraftQuestion;
  index: number;
  problems: QuestionProblem[];
  autoFocus: boolean;
}) {
  const t = useTranslations("studio.quizzes.builder");
  const tQuiz = useTranslations("courses.quiz");
  const id = useId();
  const n = index + 1;
  const last = quiz.questions.length - 1;
  const card = useRef<HTMLLIElement>(null);
  const [explaining, setExplaining] = useState(q.explanation !== undefined);
  /** Which way it was just moved: its button may be off at the end of the list, so the other takes the focus. */
  const [moved, setMoved] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    if (moved === null) return;
    const button = (way: string) =>
      card.current?.querySelector<HTMLButtonElement>(`[data-move="${way}"]:not(:disabled)`);
    (button(moved) ?? button(moved === "up" ? "down" : "up"))?.focus();
    setMoved(null);
  }, [moved]);
  const move = (way: "up" | "down") => {
    quiz.moveQuestion(index, way === "up" ? index - 1 : index + 1);
    setMoved(way);
  };

  return (
    <li
      ref={card}
      data-part={q.key}
      data-testid="quiz-question"
      aria-labelledby={`${id}-n`}
      className={cn(
        "border-studio-rule rounded-studio grid min-w-0 grid-cols-1 gap-4 border p-3.5 sm:p-5",
        problems.length > 0 && "border-studio-bad",
      )}
    >
      <div className="flex items-center gap-1">
        <h3
          id={`${id}-n`}
          className="font-studio text-studio-ink min-w-0 flex-1 text-[15px] font-[650]"
        >
          {t("question", { n })}
        </h3>
        {last > 0 && (
          <>
            <StudioIconButton
              icon={ArrowUp}
              label={t("moveUp", { n })}
              data-move="up"
              disabled={index === 0}
              onClick={() => move("up")}
              className="disabled:opacity-40"
            />
            <StudioIconButton
              icon={ArrowDown}
              label={t("moveDown", { n })}
              data-move="down"
              disabled={index === last}
              onClick={() => move("down")}
              className="disabled:opacity-40"
            />
          </>
        )}
        <StudioIconButton
          icon={Trash2}
          label={t("remove", { n })}
          onClick={() => quiz.removeQuestion(index)}
          className="hover:text-studio-bad"
        />
      </div>

      <StudioField label={t("prompt")}>
        {(field) => (
          <textarea
            {...field}
            rows={2}
            autoFocus={autoFocus}
            maxLength={QUIZ_LIMITS.prompt}
            value={q.prompt}
            onChange={(e) => quiz.setPrompt(index, e.target.value)}
            className={textareaFieldClass}
          />
        )}
      </StudioField>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <StudioField label={t("type")}>
          {(field) => (
            <select
              {...field}
              value={q.type}
              onChange={(e) => quiz.setType(index, e.target.value as QuestionType)}
              className={fieldClass}
            >
              {QUESTION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`types.${type}`)}
                </option>
              ))}
            </select>
          )}
        </StudioField>
        <StudioField label={t("pointsLabel")}>
          {(field) => (
            <input
              {...field}
              type="number"
              inputMode="numeric"
              min={1}
              max={QUIZ_LIMITS.points}
              value={q.points}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => quiz.setPoints(index, e.target.value)}
              className={fieldClass}
            />
          )}
        </StudioField>
      </div>

      <fieldset className="grid min-w-0 grid-cols-1 gap-2">
        <legend className="text-studio-ink mb-1 text-sm font-bold">{t("options")}</legend>
        <p className="text-studio-muted mb-1 text-[13px] leading-[1.7]">
          {t(q.type === "MULTIPLE" ? "markSome" : "markOne")}
        </p>
        {q.options.map((o, oi) => (
          <div
            key={o.key}
            className={cn(
              "rounded-studio-control flex items-center gap-1 border ps-1 pe-1",
              o.is_correct
                ? "border-studio-ok bg-studio-ok-tint"
                : "border-studio-rule-strong bg-studio-field",
            )}
          >
            <label className="flex size-10 shrink-0 cursor-pointer items-center justify-center">
              <input
                type={q.type === "MULTIPLE" ? "checkbox" : "radio"}
                name={`${id}-correct`}
                checked={o.is_correct}
                onChange={(e) => quiz.setOption(index, oi, { is_correct: e.target.checked })}
                aria-label={t("markCorrect", { n: oi + 1 })}
                className="studio-focus accent-studio-ok size-[18px] cursor-pointer"
              />
            </label>
            <input
              value={o.text}
              maxLength={QUIZ_LIMITS.option}
              onChange={(e) => quiz.setOption(index, oi, { text: e.target.value })}
              aria-label={t("option", { n: oi + 1 })}
              placeholder={t("option", { n: oi + 1 })}
              className="studio-focus text-studio-ink placeholder:text-studio-muted min-h-11 min-w-0 flex-1 rounded-[7px] bg-transparent px-2 text-base md:text-[15px]"
            />
            {o.is_correct && <Check aria-hidden className="text-studio-ok size-[18px] shrink-0" />}
            {q.type !== "TRUE_FALSE" && q.options.length > 2 && (
              <StudioIconButton
                icon={X}
                label={t("removeOption", { n: oi + 1 })}
                onClick={() => quiz.removeOption(index, oi)}
              />
            )}
          </div>
        ))}
        {q.type !== "TRUE_FALSE" && q.options.length < QUIZ_LIMITS.options && (
          <StudioButton
            kind="quiet"
            size="sm"
            icon={Plus}
            onClick={() => quiz.addOption(index)}
            className="justify-self-start"
          >
            {tQuiz("addOption")}
          </StudioButton>
        )}
      </fieldset>

      {explaining ? (
        <StudioField label={t("explanation")} hint={t("explanationHint")}>
          {(field) => (
            <textarea
              {...field}
              rows={2}
              autoFocus={q.explanation === undefined}
              maxLength={QUIZ_LIMITS.explanation}
              value={q.explanation ?? ""}
              onChange={(e) => quiz.setExplanation(index, e.target.value)}
              className={textareaFieldClass}
            />
          )}
        </StudioField>
      ) : (
        <StudioButton
          kind="quiet"
          size="sm"
          icon={Lightbulb}
          onClick={() => setExplaining(true)}
          aria-label={t("explainNamed", { n })}
          className="justify-self-start"
        >
          {t("explain")}
        </StudioButton>
      )}

      {problems.length > 0 && (
        <ul
          role="alert"
          className="text-studio-bad grid grid-cols-1 gap-0.5 text-[13px] leading-[1.7] font-bold"
        >
          {problems.map((p) => (
            <li key={p}>{t(`missing.${p}`)}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
