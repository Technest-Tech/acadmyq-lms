"use client";

import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Lightbulb,
  MessageSquareText,
  PencilLine,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { LearnQuizFile, LearnQuizMedia, useQuizMoment } from "@/components/learn/new/quiz-bits";
import { LearnButton, LearnChip, LearnNote } from "@/components/learn/new/ui";
import {
  isHandMarked,
  wasAnswered,
  type LearnQuizPayload,
  type QuizPaper,
  type QuizPaperQuestion,
} from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * What a learner sees of a quiz they have handed in: their attempts, and one of them read back
 * question by question. The server sends the right answers only when the trainer shows them, so
 * nothing here decides that.
 */

/** Their own attempts, newest first. `used` is how many there are in all: the list may be shorter. */
export function LearnQuizAttempts({
  attempts,
  used,
  canReview,
  busy,
  onReview,
}: {
  attempts: LearnQuizPayload["attempts"];
  used: number;
  canReview: boolean;
  busy: boolean;
  onReview: (id: string) => void;
}) {
  const t = useTranslations("learn.quiz.review");
  const locale = useLocale();
  const when = useQuizMoment();
  if (attempts.length === 0) return null;

  return (
    <section className="mt-7">
      <h3 className="font-learn text-lg font-bold">{t("mine")}</h3>
      <ul className="border-learn-rule divide-learn-rule rounded-learn mt-3 divide-y border">
        {attempts.map((attempt, i) => {
          const n = formatNumber(used - i, locale);
          return (
            <li
              key={attempt.id}
              className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5"
            >
              <div className="min-w-0 flex-1 basis-[11rem]">
                <p className="font-bold">{t("attempt", { n })}</p>
                <p className="text-learn-muted text-[0.9375rem]">
                  {[
                    attempt.submitted_at && when(attempt.submitted_at),
                    attempt.timed_out && t("timedOut"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {attempt.grading === "PENDING" ? (
                <LearnChip>{t("waiting")}</LearnChip>
              ) : (
                <LearnChip tone={attempt.passed ? "ok" : "bad"}>
                  {`${attempt.score ?? 0}% · ${t(attempt.passed ? "passed" : "notPassed")}`}
                </LearnChip>
              )}
              {attempt.can_review ? (
                <LearnButton
                  kind="soft"
                  size="md"
                  disabled={busy}
                  onClick={() => onReview(attempt.id)}
                  aria-label={t("openNamed", { n })}
                >
                  {t("open")}
                </LearnButton>
              ) : (
                canReview &&
                !attempt.has_paper && (
                  <span className="text-learn-muted text-[0.9375rem]">{t("noPaper")}</span>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LearnQuizReview({
  paper,
  fileUrl,
  onBack,
}: {
  paper: QuizPaper;
  /** One of the files on it, as something the page can show. */
  fileUrl: (fileId: string) => Promise<string>;
  onBack: () => void;
}) {
  const t = useTranslations("learn.quiz.review");
  const tQuiz = useTranslations("learn.quiz");
  const locale = useLocale();
  const when = useQuizMoment();
  const title = useRef<HTMLHeadingElement>(null);
  // The button they pressed is gone, and the paper is longer than what was here: start at its top.
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView?.({ block: "center" });
  }, []);
  const right = paper.questions.filter((q) => q.is_correct).length;

  return (
    <div data-testid="quiz-review">
      <LearnButton
        kind="quiet"
        size="md"
        icon={ArrowRight}
        onClick={onBack}
        className="-ms-3 ltr:[&_svg]:rotate-180"
      >
        {t("back")}
      </LearnButton>
      <h3
        ref={title}
        tabIndex={-1}
        className="font-learn mt-2 text-xl leading-[1.5] font-bold outline-none"
      >
        {t("title")}
      </h3>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <LearnChip tone={paper.passed ? "ok" : "bad"}>
          {tQuiz("score", { score: paper.score ?? 0 })}
        </LearnChip>
        {/* Nine points of ten are neither right nor wrong: a count would call them wrong. */}
        {!paper.questions.some(isHandMarked) && (
          <LearnChip>
            {t("rightOf", {
              right: formatNumber(right, locale),
              total: formatNumber(paper.questions.length, locale),
            })}
          </LearnChip>
        )}
        {paper.submitted_at && <LearnChip>{when(paper.submitted_at)}</LearnChip>}
      </div>

      {paper.answers_hidden && <LearnNote className="mt-5">{t("handMarkedOnly")}</LearnNote>}

      <ol className="mt-7 space-y-9">
        {paper.questions.map((question, i) => (
          <Question key={question.id} question={question} n={i + 1} fileUrl={fileUrl} />
        ))}
      </ol>
    </div>
  );
}

function Question({
  question,
  n,
  fileUrl,
}: {
  question: QuizPaperQuestion;
  n: number;
  fileUrl: (fileId: string) => Promise<string>;
}) {
  const t = useTranslations("learn.quiz.review");
  const tMedia = useTranslations("learn.quiz.media");
  const locale = useLocale();
  // Some of the points of an answer a person marked: a mark, not a mistake.
  const partly = isHandMarked(question) && !question.is_correct && (question.points_earned ?? 0) > 0;
  const Mark = question.is_correct ? CheckCircle2 : partly ? PencilLine : XCircle;

  return (
    <li>
      <div className="flex items-start gap-3">
        <Mark
          className={cn(
            "mt-0.5 size-7 shrink-0",
            question.is_correct ? "text-learn-ok" : partly ? "text-learn-accent" : "text-learn-bad",
          )}
          aria-label={t(question.is_correct ? "right" : partly ? "partly" : "wrong")}
          role="img"
        />
        <div className="min-w-0 flex-1">
          <p
            dir="auto"
            className="text-lg leading-[1.65] font-bold break-words whitespace-pre-line"
          >
            <span className="sr-only">{formatNumber(n, locale)}. </span>
            {question.prompt}
          </p>
          <p className="text-learn-muted text-[0.9375rem]">
            {t("points", {
              earned: formatNumber(question.points_earned ?? 0, locale),
              points: formatNumber(question.points, locale),
            })}
            {!wasAnswered(question) && ` · ${t("unanswered")}`}
          </p>
        </div>
      </div>

      {question.media && (
        <LearnQuizMedia media={question.media} alt={tMedia("question")} className="mt-3" />
      )}
      {question.parts.length > 0 && <Parts question={question} />}
      {question.text !== null && (
        <p
          dir="auto"
          className="border-learn-rule rounded-learn-control mt-3 border px-4 py-3 leading-[1.8] break-words whitespace-pre-line"
        >
          {question.text}
        </p>
      )}
      {question.files.length > 0 && (
        <ul className="mt-3 space-y-2.5">
          {question.files.map((file) => (
            <LearnQuizFile key={file.id} file={file} load={() => fileUrl(file.id)} />
          ))}
        </ul>
      )}
      {question.comment && (
        <Said icon={MessageSquareText} title={t("comment")}>
          {question.comment}
        </Said>
      )}
      <ul className="mt-3 space-y-2.5 empty:hidden">
        {question.options.map((option, i) => {
          const wrong = option.chosen && !option.correct;
          const Icon = option.correct ? CheckCircle2 : wrong ? XCircle : Circle;
          const says = option.chosen
            ? t(option.correct ? "chosenRight" : "chosenWrong")
            : option.correct
              ? t("correct")
              : null;
          return (
            <li
              key={option.id}
              className={cn(
                "rounded-learn-control flex min-h-13 flex-wrap items-center gap-x-3.5 gap-y-1 border px-4 py-3 leading-[1.65]",
                option.correct
                  ? "border-learn-ok bg-learn-ok-tint"
                  : wrong
                    ? "border-learn-bad bg-learn-bad-tint"
                    : "border-learn-rule",
              )}
            >
              <Icon
                aria-hidden
                className={cn(
                  "size-5 shrink-0",
                  option.correct ? "text-learn-ok" : wrong ? "text-learn-bad" : "text-learn-muted",
                )}
              />
              <span dir="auto" className="min-w-0 flex-1 basis-[10rem] space-y-2 break-words">
                {option.media && (
                  <LearnQuizMedia
                    media={option.media}
                    small
                    alt={option.text ? "" : tMedia("option", { n: formatNumber(i + 1, locale) })}
                  />
                )}
                {option.text}
              </span>
              {says && (
                <span
                  className={cn(
                    "text-[0.9375rem] font-bold",
                    option.correct ? "text-learn-ok" : "text-learn-bad",
                  )}
                >
                  {says}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {question.explanation && (
        <Said icon={Lightbulb} title={t("explanation")}>
          {question.explanation}
        </Said>
      )}
    </li>
  );
}

/** What the trainer wrote: about this answer, or for everyone who answers the question. */
function Said({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: string;
}) {
  return (
    <div className="bg-learn-tint rounded-learn-control mt-3 flex items-start gap-3 px-4 py-3.5 leading-[1.75]">
      <Icon className="text-learn-accent mt-1 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="text-learn-accent text-[0.9375rem] font-bold">{title}</p>
        <p dir="auto" className="break-words whitespace-pre-line">
          {children}
        </p>
      </div>
    </div>
  );
}

/** An answer that is not a choice: each part of it, what they gave, and what was right where they missed. */
function Parts({ question }: { question: QuizPaperQuestion }) {
  const t = useTranslations("learn.quiz.review");
  const tAnswer = useTranslations("learn.quiz.answer");
  const locale = useLocale();
  const either = new Intl.ListFormat(locale, { type: "disjunction" });
  return (
    <ul className="mt-3 space-y-2.5">
      {question.parts.map((part, i) => {
        const Icon = part.correct ? CheckCircle2 : part.given === null ? Circle : XCircle;
        const n = formatNumber(i + 1, locale);
        const label =
          part.label ??
          (question.type === "BLANKS"
            ? tAnswer("blank", { n })
            : question.type === "ORDER"
              ? t("place", { n })
              : null);
        return (
          <li
            key={i}
            className={cn(
              "rounded-learn-control flex min-h-13 items-start gap-3.5 border px-4 py-3 leading-[1.65]",
              part.correct
                ? "border-learn-ok bg-learn-ok-tint"
                : part.given === null
                  ? "border-learn-rule"
                  : "border-learn-bad bg-learn-bad-tint",
            )}
          >
            <Icon
              role="img"
              aria-label={t(part.correct ? "right" : "wrong")}
              className={cn(
                "mt-1 size-5 shrink-0",
                part.correct
                  ? "text-learn-ok"
                  : part.given === null
                    ? "text-learn-muted"
                    : "text-learn-bad",
              )}
            />
            <div className="min-w-0 flex-1 break-words">
              {label !== null && (
                <p dir="auto" className="font-bold">
                  {label}
                </p>
              )}
              <p>
                {part.given === null ? (
                  <span className="text-learn-muted">{t("leftEmpty")}</span>
                ) : (
                  <>
                    <span className="text-learn-muted">{t("yours")}</span> <bdi>{part.given}</bdi>
                  </>
                )}
              </p>
              {!part.correct && (
                <p className="text-learn-ok font-bold">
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
