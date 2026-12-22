"use client";

import { ArrowLeft, Check, CirclePlus, PencilLine, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useQuizAttempt } from "@/components/courses/use-quizzes";
import { isHandMarked, wasAnswered, type QuizPaperQuestion } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { fieldClass, StudioField, textareaFieldClass } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioNote, StudioSkeleton } from "../feedback";
import { useUnsavedDialog } from "../unsaved";
import { StudioQuizFile, StudioQuizMedia } from "./quiz-media";

/** A mark being written, as typed. */
interface Mark {
  points: string;
  comment: string;
}

const COMMENT_MAX = 2000;

/** From nothing to what the question is worth, in hundredths at most: the server's own rule (QuizMarks). */
const isMark = (typed: string, most: number): boolean =>
  /^\d+([.]\d{1,2})?$/.test(typed.trim()) && Number(typed) <= most;

/**
 * One learner's handed-in paper, as it was asked and marked, with what the trainer may do about it:
 * mark the answers only a person can mark (and change those marks later), give this learner another
 * try, or delete the attempt. Opened from the list of papers that wait, from the quiz's results and
 * from the learner's window. Give it a `key` of the attempt: it holds what is being written about it.
 */
export function StudioQuizPaper({
  attemptId,
  quizName,
  onClose,
  onDeleted,
  onChanged,
  onNext,
}: {
  attemptId: string;
  quizName: string;
  onClose: () => void;
  /** The attempt is gone: close this and read the list again. */
  onDeleted: () => void;
  /** It was marked, or this learner was given another try. */
  onChanged?: () => void;
  /** The way to the next paper that waits, offered once this one is marked. */
  onNext?: () => void;
}) {
  const t = useTranslations("studio.quizzes.paper");
  const tQuizzes = useTranslations("studio.quizzes");
  const tQuiz = useTranslations("courses.quiz");
  const tRetry = useTranslations("studio.overview.sales");
  const locale = useLocale();
  const { can, session } = useAuth();
  const canManage = can("course.manage");
  const { data, failed, busy, reload, giveExtra, mark, remove } = useQuizAttempt(attemptId);
  const [deleting, setDeleting] = useState(false);
  const [given, setGiven] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** What was typed, by question; the rest is as the server has it. */
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  /** A marked paper whose marks are being changed. */
  const [changing, setChanging] = useState(false);
  /** Save was pressed with a mark missing: from then on each question says so. */
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const unsaved = useUnsavedDialog(Object.keys(marks).length > 0, onClose);

  const toMark = data?.questions.filter((q) => isHandMarked(q) && wasAnswered(q)) ?? [];
  const pending = data?.grading === "PENDING";
  const marking = canManage && toMark.length > 0 && (pending || changing);
  const markOf = (q: QuizPaperQuestion): Mark =>
    marks[q.id] ?? {
      points: q.points_earned === null ? "" : String(q.points_earned),
      comment: q.comment ?? "",
    };

  const moment = new Intl.DateTimeFormat(numeralLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: session?.academy?.timezone,
  });
  const number = (n: number) => formatNumber(n, locale);
  /** Whole minutes from opening the paper to handing it in; one left open for days says nothing. */
  const minutes =
    data?.submitted_at && data.has_paper
      ? Math.max(1, Math.round((Date.parse(data.submitted_at) - Date.parse(data.started_at)) / 60_000))
      : null;
  const took = minutes !== null && minutes <= 1440 ? minutes : null;

  async function give() {
    setProblem(null);
    if (await giveExtra()) {
      setGiven(true);
      onChanged?.();
    } else setProblem(t("giveFailed"));
  }

  async function saveMarks() {
    const missing = toMark.find((q) => !isMark(markOf(q).points, q.points));
    if (missing) {
      setTried(true);
      const field = body.current?.querySelector<HTMLElement>(`[data-mark="${missing.id}"] input`);
      field?.scrollIntoView?.({ block: "center", behavior: "smooth" });
      field?.focus({ preventScroll: true });
      return;
    }
    setProblem(null);
    const done = await mark(
      toMark.map((q) => ({
        question_id: q.id,
        points: Number(markOf(q).points),
        comment: markOf(q).comment.trim() || null,
      })),
    );
    if (!done) {
      setProblem(t("marks.failed"));
      return;
    }
    setMarks({});
    setChanging(false);
    setTried(false);
    setSaved(true);
    body.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    onChanged?.();
  }

  async function confirmDelete() {
    setProblem(null);
    if (await remove()) onDeleted();
    else setProblem(t("deleteFailed"));
  }

  return (
    <StudioDialog
      open
      size="xl"
      onClose={deleting ? () => setDeleting(false) : unsaved.close}
      title={data?.learner.name ?? quizName}
      description={data === null ? undefined : quizName}
      footer={
        data === null || !canManage ? undefined : deleting ? (
          <>
            <StudioButton kind="quiet" disabled={busy} onClick={() => setDeleting(false)}>
              {tQuiz("cancel")}
            </StudioButton>
            <StudioButton
              kind="danger"
              icon={Trash2}
              disabled={busy}
              onClick={() => void confirmDelete()}
              data-testid="confirm-delete-attempt"
            >
              {t("delete")}
            </StudioButton>
          </>
        ) : unsaved.asking ? (
          unsaved.actions
        ) : (
          <>
            <StudioButton
              kind="danger"
              icon={Trash2}
              disabled={busy}
              onClick={() => setDeleting(true)}
              className="me-auto"
              data-testid="delete-attempt"
            >
              {t("delete")}
            </StudioButton>
            {/* Without a limit they already have as many tries as they like. */}
            {data.max_attempts !== null && !marking && (
              <StudioButton
                icon={CirclePlus}
                disabled={busy}
                onClick={() => void give()}
                data-testid="give-extra-attempt"
              >
                {t("give")}
              </StudioButton>
            )}
            {marking ? (
              <StudioButton
                kind="primary"
                disabled={busy}
                onClick={() => void saveMarks()}
                data-testid="save-marks"
              >
                {t(pending ? "marks.save" : "marks.saveChange")}
              </StudioButton>
            ) : (
              <>
                {toMark.length > 0 && (
                  <StudioButton
                    icon={PencilLine}
                    disabled={busy}
                    onClick={() => {
                      setSaved(false);
                      setChanging(true);
                    }}
                    data-testid="change-marks"
                  >
                    {t("marks.change")}
                  </StudioButton>
                )}
                {saved && onNext && (
                  <StudioButton kind="primary" icon={ArrowLeft} onClick={onNext} data-testid="next-paper">
                    {t("marks.next")}
                  </StudioButton>
                )}
              </>
            )}
          </>
        )
      }
    >
      {data === null ? (
        failed ? (
          <StudioNote
            tone="bad"
            action={
              <StudioButton size="sm" onClick={reload}>
                {tRetry("retry")}
              </StudioButton>
            }
          >
            {t("failed")}
          </StudioNote>
        ) : (
          <div className="grid grid-cols-1 gap-3" data-testid="quiz-paper-loading">
            <StudioSkeleton className="h-8 w-1/2" />
            <StudioSkeleton className="h-32 w-full" />
          </div>
        )
      ) : (
        <div ref={body} className="grid grid-cols-1 gap-5" data-testid="quiz-paper">
          {problem !== null && <StudioNote tone="bad">{problem}</StudioNote>}
          {deleting ? <StudioNote tone="wait">{t("deleteWarning")}</StudioNote> : unsaved.note}
          {saved && <StudioNote data-testid="marks-saved">{t("marks.saved")}</StudioNote>}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {pending ? (
              <StudioChip tone="wait">{tQuizzes("waiting.chip")}</StudioChip>
            ) : (
              <>
                <b className="font-studio text-studio-ink text-[24px] leading-none font-[650] tabular-nums">
                  {data.score ?? 0}%
                </b>
                <StudioChip tone={data.passed ? "ok" : "bad"}>
                  {tQuizzes(data.passed ? "passed" : "notPassed")}
                </StudioChip>
              </>
            )}
            {data.timed_out && <StudioChip tone="wait">{t("timedOut")}</StudioChip>}
            <p className="text-studio-muted min-w-0 text-[13px] leading-[1.7]">
              {[
                data.submitted_at !== null &&
                  t("submittedOn", { date: moment.format(new Date(data.submitted_at)) }),
                took !== null && t("took", { count: took }),
                data.pass_mark !== null && tQuizzes("passMark", { mark: data.pass_mark }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>

          <p className="text-studio-muted text-[13px] leading-[1.7]" role="status">
            {given && <b className="text-studio-ok">{t("given")} </b>}
            {data.max_attempts === null
              ? t("triesNoLimit", { used: number(data.attempts_used) })
              : t("tries", {
                  used: number(data.attempts_used),
                  max: number(data.max_attempts),
                })}
          </p>

          {given && data.quiz_closed && <StudioNote tone="wait">{t("givenClosed")}</StudioNote>}

          {marking && pending && <StudioNote>{t("marks.hint", { count: toMark.length })}</StudioNote>}

          {data.has_paper ? (
            <ol className="grid grid-cols-1 gap-4">
              {data.questions.map((question, i) => (
                <Question
                  key={question.id}
                  question={question}
                  n={i + 1}
                  mark={marking && toMark.includes(question) ? markOf(question) : null}
                  tried={tried}
                  onMark={(next) => {
                    setSaved(false);
                    setMarks((all) => ({ ...all, [question.id]: { ...markOf(question), ...next } }));
                  }}
                />
              ))}
            </ol>
          ) : (
            <StudioNote>{t("notKept")}</StudioNote>
          )}
        </div>
      )}
    </StudioDialog>
  );
}

function Question({
  question,
  n,
  mark,
  tried,
  onMark,
}: {
  question: QuizPaperQuestion;
  n: number;
  /** The mark being written for it; null where there is none to write. */
  mark: Mark | null;
  tried: boolean;
  onMark: (next: Partial<Mark>) => void;
}) {
  const t = useTranslations("studio.quizzes.paper");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const earned = question.points_earned;
  // Some of the points of an answer a person marked: a mark, not a mistake.
  const partly = isHandMarked(question) && (earned ?? 0) > 0;

  return (
    <li className="border-studio-rule rounded-studio grid min-w-0 grid-cols-1 gap-3 border p-3.5 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="text-studio-ink min-w-0 flex-1 basis-[14em] text-[15px] leading-[1.8] font-bold [overflow-wrap:anywhere] whitespace-pre-line">
          {n}. <bdi>{question.prompt}</bdi>
        </p>
        <StudioChip
          tone={earned === null ? "wait" : question.is_correct ? "ok" : partly ? "neutral" : "bad"}
        >
          {earned === null
            ? t("marks.none", { points: question.points })
            : t("earned", { earned, points: question.points })}
        </StudioChip>
      </div>
      <p className="text-studio-muted text-[13px]">
        {tBuilder(`types.${question.type}`)}
        {!wasAnswered(question) && ` · ${t("unanswered")}`}
      </p>
      {question.media && <StudioQuizMedia media={question.media} alt={tBuilder("media.question")} />}
      {question.parts.length > 0 && <Parts question={question} />}
      {question.text !== null && (
        <p
          dir="auto"
          className="border-studio-rule-strong rounded-studio-control text-studio-ink border px-3 py-2.5 text-[15px] leading-[1.9] [overflow-wrap:anywhere] whitespace-pre-line"
        >
          {question.text}
        </p>
      )}
      {question.files.length > 0 && (
        <ul className="grid grid-cols-1 gap-2">
          {question.files.map((file) => (
            <StudioQuizFile key={file.id} file={file} />
          ))}
        </ul>
      )}
      <ul className="grid grid-cols-1 gap-2 empty:hidden">
        {question.options.map((option, i) => {
          const wrong = option.chosen && !option.correct;
          return (
            <li
              key={option.id}
              className={cn(
                "rounded-studio-control flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border px-3 py-2 text-sm leading-[1.7]",
                option.correct
                  ? "border-studio-ok bg-studio-ok-tint"
                  : wrong
                    ? "border-studio-bad bg-studio-bad-tint"
                    : "border-studio-rule-strong",
              )}
            >
              {option.correct ? (
                <Check aria-hidden className="text-studio-ok size-[18px] shrink-0" />
              ) : wrong ? (
                <X aria-hidden className="text-studio-bad size-[18px] shrink-0" />
              ) : (
                <span aria-hidden className="size-[18px] shrink-0" />
              )}
              <span className="text-studio-ink grid min-w-0 flex-1 basis-[10em] gap-2 [overflow-wrap:anywhere]">
                {option.media && (
                  <StudioQuizMedia
                    media={option.media}
                    small
                    alt={option.text ? "" : tBuilder("option", { n: i + 1 })}
                  />
                )}
                <bdi>{option.text}</bdi>
              </span>
              {(option.chosen || option.correct) && (
                <span
                  className={cn(
                    "text-[13px] font-bold",
                    option.correct ? "text-studio-ok" : "text-studio-bad",
                  )}
                >
                  {t(option.chosen ? (option.correct ? "chosenRight" : "chosenWrong") : "correct")}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {question.explanation && (
        <p className="text-studio-muted text-[13px] leading-[1.8] [overflow-wrap:anywhere] whitespace-pre-line">
          <b className="text-studio-ink">{tBuilder("explanation")}: </b>
          <bdi>{question.explanation}</bdi>
        </p>
      )}
      {mark !== null ? (
        <div
          data-mark={question.id}
          className="bg-studio-sunken rounded-studio-control grid grid-cols-1 gap-3 p-3 sm:grid-cols-[9rem_minmax(0,1fr)]"
        >
          <StudioField label={t("marks.points", { points: question.points })}>
            {(field) => (
              <input
                {...field}
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                max={question.points}
                value={mark.points}
                aria-invalid={tried && !isMark(mark.points, question.points)}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => onMark({ points: e.target.value })}
                className={fieldClass}
              />
            )}
          </StudioField>
          <StudioField label={t("marks.comment")}>
            {(field) => (
              <textarea
                {...field}
                rows={2}
                dir="auto"
                maxLength={COMMENT_MAX}
                value={mark.comment}
                placeholder={t("marks.commentPlaceholder")}
                onChange={(e) => onMark({ comment: e.target.value })}
                className={textareaFieldClass}
              />
            )}
          </StudioField>
          {tried && !isMark(mark.points, question.points) && (
            <p role="alert" className="text-studio-bad text-[13px] font-bold sm:col-span-2">
              {t("marks.missing", { points: question.points })}
            </p>
          )}
        </div>
      ) : (
        question.comment && (
          <p className="text-studio-muted text-[13px] leading-[1.8] [overflow-wrap:anywhere] whitespace-pre-line">
            <b className="text-studio-ink">{t("marks.comment")}: </b>
            <bdi>{question.comment}</bdi>
          </p>
        )
      )}
    </li>
  );
}

/** An answer that is not a choice: each part of it, what the learner gave, and what was right. */
function Parts({ question }: { question: QuizPaperQuestion }) {
  const t = useTranslations("studio.quizzes.paper");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const locale = useLocale();
  const either = new Intl.ListFormat(locale, { type: "disjunction" });
  return (
    <ul className="grid grid-cols-1 gap-2">
      {question.parts.map((part, i) => {
        const label =
          part.label ??
          (question.type === "BLANKS"
            ? tBuilder("spec.blank", { n: i + 1 })
            : question.type === "ORDER"
              ? t("place", { n: i + 1 })
              : null);
        return (
          <li
            key={i}
            className={cn(
              "rounded-studio-control flex min-h-11 items-start gap-3 border px-3 py-2 text-sm leading-[1.7]",
              part.correct
                ? "border-studio-ok bg-studio-ok-tint"
                : part.given === null
                  ? "border-studio-rule-strong"
                  : "border-studio-bad bg-studio-bad-tint",
            )}
          >
            {part.correct ? (
              <Check role="img" aria-label={t("chosenRight")} className="text-studio-ok mt-[3px] size-[18px] shrink-0" />
            ) : (
              <X
                role="img"
                aria-label={t("partWrong")}
                className={cn(
                  "mt-[3px] size-[18px] shrink-0",
                  part.given === null ? "text-studio-muted" : "text-studio-bad",
                )}
              />
            )}
            <div className="text-studio-ink min-w-0 flex-1 [overflow-wrap:anywhere]">
              {label !== null && (
                <p className="font-bold">
                  <bdi>{label}</bdi>
                </p>
              )}
              <p>
                {part.given === null ? (
                  <span className="text-studio-muted">{t("leftEmpty")}</span>
                ) : (
                  <>
                    <span className="text-studio-muted">{t("theirs")}</span> <bdi>{part.given}</bdi>
                  </>
                )}
              </p>
              {!part.correct && (
                <p className="text-studio-ok font-bold">
                  {t("rightIs")} <bdi>{either.format(part.right)}</bdi>
                  {question.tolerance ? ` ${t("margin", { n: String(question.tolerance) })}` : ""}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
