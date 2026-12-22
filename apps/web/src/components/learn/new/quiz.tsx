"use client";

import { CheckCircle2, RotateCw, XCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { LearnButton, LearnChip, LearnNote, LearnSkeleton } from "@/components/learn/new/ui";
import { showQuizNotice, useQuiz, type QuizProps } from "@/components/learn/use-quiz";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * A quiz in the new look: one question after another down the page, each answer a full-width row.
 * `solid` when sending the answers is what the page is for (a quiz lesson); the optional questions
 * under a video leave the solid button to the lesson.
 */
export function LearnQuiz({ solid = false, ...props }: QuizProps & { solid?: boolean }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const quiz = useQuiz(props);
  const { data, result, attemptsLeft } = quiz;

  if (data === null) {
    if (quiz.error === null) {
      return (
        <div role="status" className="space-y-4">
          <span className="sr-only">{t("catalog.loading")}</span>
          <LearnSkeleton className="h-7 w-3/5" />
          <LearnSkeleton className="h-14 w-full" />
          <LearnSkeleton className="h-14 w-full" />
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <LearnNote tone="bad">{quiz.error}</LearnNote>
        <LearnButton kind="outline" size="md" icon={RotateCw} onClick={quiz.load}>
          {t("new.retry")}
        </LearnButton>
      </div>
    );
  }

  if (result !== null) {
    return (
      <Outcome
        ok={result.passed}
        title={t("quiz.score", { score: result.score })}
        text={
          result.passed ? t("new.quiz.passed") : t("quiz.failed", { mark: data.quiz.pass_mark })
        }
      >
        {quiz.canRetry && (
          <LearnButton kind="outline" size="md" icon={RotateCw} onClick={quiz.load}>
            {t("quiz.retry")}
          </LearnButton>
        )}
      </Outcome>
    );
  }

  if (data.quiz.passed) {
    return (
      <Outcome ok title={t("quiz.alreadyPassed", { score: data.quiz.best_score ?? 0 })}>
        <LearnButton kind="outline" size="md" onClick={quiz.load}>
          {t("quiz.retake")}
        </LearnButton>
      </Outcome>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void quiz.submit();
      }}
    >
      {quiz.notice && (
        <div role="status" ref={showQuizNotice} className="mb-6">
          <LearnNote>{quiz.notice}</LearnNote>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <LearnChip>{t("quiz.passMark", { mark: data.quiz.pass_mark })}</LearnChip>
        {attemptsLeft !== null && (
          <LearnChip tone={attemptsLeft > 0 ? "neutral" : "bad"}>
            {attemptsLeft > 0
              ? t("new.quiz.attemptsLeft", { count: attemptsLeft })
              : t("new.quiz.noAttempts")}
          </LearnChip>
        )}
      </div>

      <ol className="mt-6 space-y-9">
        {data.questions.map((question, i) => (
          <li key={question.id}>
            <fieldset className="min-w-0">
              <legend className="mb-3 flex w-full items-start gap-3 text-lg leading-[1.65] font-bold">
                <span
                  aria-hidden
                  className="bg-learn-tint-strong text-learn-accent font-learn flex size-8 shrink-0 items-center justify-center rounded-full text-[0.9375rem]"
                >
                  {formatNumber(i + 1, locale)}
                </span>
                <span dir="auto" className="min-w-0 flex-1 break-words whitespace-pre-line">
                  {question.prompt}
                </span>
              </legend>
              {question.type === "MULTIPLE" && (
                <p className="text-learn-muted mb-3 text-[0.9375rem]">
                  {t("new.quiz.pickSeveral")}
                </p>
              )}
              <div className="space-y-2.5">
                {question.options.map((option) => {
                  const picked = quiz.selected(question.id, option.id);
                  return (
                    <label
                      key={option.id}
                      className={cn(
                        "rounded-learn-control flex min-h-13 cursor-pointer items-center gap-3.5 border px-4 py-3 leading-[1.65] transition-colors",
                        picked
                          ? "border-learn-accent bg-learn-tint"
                          : "border-learn-rule-strong hover:border-learn-accent",
                      )}
                    >
                      <input
                        type={question.type === "MULTIPLE" ? "checkbox" : "radio"}
                        name={`q-${question.id}`}
                        checked={picked}
                        onChange={() => quiz.choose(question.id, option.id, question.type)}
                        className="learn-focus accent-learn-accent size-5 shrink-0"
                      />
                      <span dir="auto" className="min-w-0 break-words">
                        {option.text}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </li>
        ))}
      </ol>

      {quiz.error && (
        <LearnNote tone="bad" className="mt-6">
          {quiz.error}
        </LearnNote>
      )}
      <LearnButton
        type="submit"
        kind={solid ? "solid" : "outline"}
        loading={quiz.busy}
        disabled={!quiz.canSubmit}
        className="mt-7 w-full sm:w-auto sm:min-w-56"
      >
        {t("quiz.submit")}
      </LearnButton>
    </form>
  );
}

function Outcome({
  ok,
  title,
  text,
  children,
}: {
  ok: boolean;
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <div
      role="status"
      className={cn(
        "rounded-learn px-6 py-9 text-center",
        ok ? "bg-learn-ok-tint" : "bg-learn-bad-tint",
      )}
    >
      <Icon
        className={cn("mx-auto size-10", ok ? "text-learn-ok" : "text-learn-bad")}
        aria-hidden
      />
      <p className="font-learn mt-3 text-xl font-bold">{title}</p>
      {text && <p className="mt-1.5 leading-relaxed">{text}</p>}
      {children && <div className="mt-5 flex justify-center">{children}</div>}
    </div>
  );
}
