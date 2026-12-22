"use client";

import { ArrowRight, CheckCircle2, Circle, Lightbulb, XCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { LearnButton, LearnChip } from "@/components/learn/new/ui";
import type { QuizAttemptLine, QuizPaper, QuizPaperQuestion } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";

/**
 * What a learner sees of a quiz they have handed in: their attempts, and one of them read back
 * question by question. The server sends the right answers only when the trainer shows them, so
 * nothing here decides that.
 */

function useWhen() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(numeralLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (iso: string | null) => (iso === null ? null : format.format(new Date(iso)));
}

/** Their own attempts, newest first. `used` is how many there are in all: the list may be shorter. */
export function LearnQuizAttempts({
  attempts,
  used,
  canReview,
  busy,
  onReview,
}: {
  attempts: QuizAttemptLine[];
  used: number;
  canReview: boolean;
  busy: boolean;
  onReview: (id: string) => void;
}) {
  const t = useTranslations("learn.quiz.review");
  const locale = useLocale();
  const when = useWhen();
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
                <p className="text-learn-muted text-[0.9375rem]">{when(attempt.submitted_at)}</p>
              </div>
              <LearnChip tone={attempt.passed ? "ok" : "bad"}>
                {`${attempt.score ?? 0}% · ${t(attempt.passed ? "passed" : "notPassed")}`}
              </LearnChip>
              {canReview &&
                (attempt.has_paper ? (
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
                  <span className="text-learn-muted text-[0.9375rem]">{t("noPaper")}</span>
                ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LearnQuizReview({ paper, onBack }: { paper: QuizPaper; onBack: () => void }) {
  const t = useTranslations("learn.quiz.review");
  const tQuiz = useTranslations("learn.quiz");
  const locale = useLocale();
  const when = useWhen();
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
        <LearnChip>
          {t("rightOf", {
            right: formatNumber(right, locale),
            total: formatNumber(paper.questions.length, locale),
          })}
        </LearnChip>
        {paper.submitted_at && <LearnChip>{when(paper.submitted_at)}</LearnChip>}
      </div>

      <ol className="mt-7 space-y-9">
        {paper.questions.map((question, i) => (
          <Question key={question.id} question={question} n={i + 1} />
        ))}
      </ol>
    </div>
  );
}

function Question({ question, n }: { question: QuizPaperQuestion; n: number }) {
  const t = useTranslations("learn.quiz.review");
  const locale = useLocale();
  const answered = question.options.some((o) => o.chosen);
  const Mark = question.is_correct ? CheckCircle2 : XCircle;

  return (
    <li>
      <div className="flex items-start gap-3">
        <Mark
          className={cn(
            "mt-0.5 size-7 shrink-0",
            question.is_correct ? "text-learn-ok" : "text-learn-bad",
          )}
          aria-label={t(question.is_correct ? "right" : "wrong")}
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
              earned: formatNumber(question.points_earned, locale),
              points: formatNumber(question.points, locale),
            })}
            {!answered && ` · ${t("unanswered")}`}
          </p>
        </div>
      </div>

      <ul className="mt-3 space-y-2.5">
        {question.options.map((option) => {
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
              <span dir="auto" className="min-w-0 flex-1 basis-[10rem] break-words">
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
        <div className="bg-learn-tint rounded-learn-control mt-3 flex items-start gap-3 px-4 py-3.5 leading-[1.75]">
          <Lightbulb className="text-learn-accent mt-1 size-5 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="text-learn-accent text-[0.9375rem] font-bold">{t("explanation")}</p>
            <p dir="auto" className="break-words whitespace-pre-line">
              {question.explanation}
            </p>
          </div>
        </div>
      )}
    </li>
  );
}
