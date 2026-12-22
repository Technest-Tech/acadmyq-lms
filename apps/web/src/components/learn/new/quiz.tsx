"use client";

import { CheckCircle2, Hourglass, ListChecks, RotateCw, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { LearnQuizFacts, useQuizMoment, useQuizWords } from "@/components/learn/new/quiz-bits";
import { LearnQuizPaper } from "@/components/learn/new/quiz-paper";
import { LearnQuizAttempts, LearnQuizReview } from "@/components/learn/new/quiz-review";
import { LearnButton, LearnNote, LearnSkeleton } from "@/components/learn/new/ui";
import { showQuizNotice, useQuiz, type QuizProps } from "@/components/learn/use-quiz";
import type { LearnQuizPayload } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/**
 * A quiz in the new look: what it is before it starts, then one question after another down the page,
 * each answer a full-width row.
 * `solid` when sending the answers is what the page is for (a quiz lesson); the optional questions
 * under a video leave the solid button to the lesson.
 */
export function LearnQuiz({ solid = false, ...props }: QuizProps & { solid?: boolean }) {
  const t = useTranslations("learn");
  const when = useQuizMoment();
  const quiz = useQuiz(props);
  const { data, attempt, result } = quiz;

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

  if (quiz.review !== null) {
    return <LearnQuizReview paper={quiz.review} fileUrl={quiz.fileUrl} onBack={quiz.closeReview} />;
  }

  if (result?.grading === "PENDING") {
    return (
      <div ref={showQuizNotice}>
        <Waiting timedOut={result.timed_out} />
      </div>
    );
  }

  if (result !== null) {
    return (
      <div ref={showQuizNotice}>
        <Outcome
          ok={result.passed}
          title={t("quiz.score", { score: result.score ?? 0 })}
          text={[
            result.timed_out && t("quiz.timer.ended"),
            result.passed ? t("new.quiz.passed") : t("quiz.failed", { mark: data.quiz.pass_mark }),
            !result.passed && result.retry_at && t("quiz.retryAt", { date: when(result.retry_at) }),
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {quiz.canRetry && (
            <LearnButton
              kind="outline"
              size="md"
              icon={RotateCw}
              disabled={quiz.busy}
              onClick={quiz.start}
            >
              {t("quiz.retry")}
            </LearnButton>
          )}
          {result.can_review && (
            <LearnButton
              kind="outline"
              size="md"
              icon={ListChecks}
              disabled={quiz.busy}
              onClick={() => quiz.openReview(result.attempt_id)}
            >
              {t("quiz.review.open")}
            </LearnButton>
          )}
          {quiz.error && <LearnNote tone="bad">{quiz.error}</LearnNote>}
        </Outcome>
      </div>
    );
  }

  if (attempt === null) {
    return (
      <>
        <Standing quiz={quiz} data={data} solid={solid} />
        <LearnQuizAttempts
          attempts={data.attempts}
          used={data.quiz.attempts_used}
          canReview={data.quiz.can_review}
          busy={quiz.busy}
          onReview={quiz.openReview}
        />
      </>
    );
  }

  return <LearnQuizPaper quiz={quiz} attempt={attempt} data={data} solid={solid} />;
}

/** No paper is open: passed already, no tries left, nothing to answer yet, or the way in. */
function Standing({
  quiz,
  data,
  solid,
}: {
  quiz: ReturnType<typeof useQuiz>;
  data: LearnQuizPayload;
  solid: boolean;
}) {
  const t = useTranslations("learn");
  const when = useQuizMoment();
  const words = useQuizWords(data.quiz.kind);
  const { can_start, passed, best_score, question_count, pass_mark, attempts_left, blocked } =
    data.quiz;
  const failed = quiz.error && (
    <LearnNote tone="bad" className="mt-5">
      {quiz.error}
    </LearnNote>
  );

  if (passed) {
    return (
      <>
        <Outcome
          ok
          title={words("alreadyPassed", { score: best_score ?? 0 })}
          text={blocked === "GRADING" ? t("quiz.waiting.last") : undefined}
        >
          {can_start && (
            <LearnButton kind="outline" size="md" loading={quiz.busy} onClick={quiz.start}>
              {words("retake")}
            </LearnButton>
          )}
        </Outcome>
        {failed}
      </>
    );
  }
  if (blocked === "GRADING") {
    return <Waiting />;
  }
  if (question_count === 0) {
    return <LearnNote>{words("empty")}</LearnNote>;
  }
  if (blocked !== null && attempts_left !== 0) {
    const { opens_at, closes_at, retry_at } = data.quiz;
    const line = {
      NOT_OPEN: opens_at && words("opensAt", { date: when(opens_at) }),
      CLOSED: closes_at && words("closedAt", { date: when(closes_at) }),
      WAIT: retry_at && t("quiz.retryAt", { date: when(retry_at) }),
    }[blocked];
    return (
      <div className="border-learn-rule rounded-learn border px-5 py-6 sm:px-7">
        <LearnQuizFacts data={data} attemptsLeft={quiz.attemptsLeft} />
        <p role="status" className="mt-4 text-lg leading-relaxed font-bold">
          {line}
        </p>
        {best_score !== null && (
          <p className="text-learn-muted mt-1 leading-relaxed">
            {t("quiz.bestSoFar", { score: best_score, mark: pass_mark })}
          </p>
        )}
      </div>
    );
  }
  if (!can_start) {
    return (
      <Outcome
        ok={false}
        title={t("new.quiz.noAttempts")}
        text={t("quiz.usedUp", { score: best_score ?? 0, mark: pass_mark })}
      />
    );
  }
  return (
    <div className="border-learn-rule rounded-learn border px-5 py-6 sm:px-7">
      <LearnQuizFacts data={data} attemptsLeft={quiz.attemptsLeft} />
      <p className="text-learn-muted mt-4 leading-relaxed">
        {t(data.quiz.duration_minutes === null ? "quiz.startHint" : "quiz.startHintTimed")}
      </p>
      {failed}
      <LearnButton
        kind={solid ? "solid" : "outline"}
        loading={quiz.busy}
        onClick={quiz.start}
        className="mt-5 w-full sm:w-auto sm:min-w-56"
      >
        {words("start")}
      </LearnButton>
    </div>
  );
}

/** Handed in, and its trainer has still to mark it. */
function Waiting({ timedOut = false }: { timedOut?: boolean }) {
  const t = useTranslations("learn.quiz");
  return (
    <div role="status" className="bg-learn-tint rounded-learn px-6 py-9 text-center">
      <Hourglass className="text-learn-accent mx-auto size-10" aria-hidden />
      <p className="font-learn mt-3 text-xl font-bold">{t("waiting.title")}</p>
      <p className="mt-1.5 leading-relaxed">
        {timedOut && `${t("timer.ended")} `}
        {t("waiting.text")}
      </p>
    </div>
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
      {children && (
        <div className="mt-5 flex flex-wrap justify-center gap-3 empty:hidden">{children}</div>
      )}
    </div>
  );
}
