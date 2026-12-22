"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useLearnLook } from "@/components/learn/context";
import { LearnQuiz } from "@/components/learn/new/quiz";
import { showQuizNotice, useQuiz, type QuizProps } from "@/components/learn/use-quiz";
import { cn } from "@/lib/utils";

/**
 * The learner quiz runner (docs/lms/04). Fetches the quiz (no correct-answer flags), collects the
 * learner's choices, and submits for server-side grading. On a pass it calls `onPassed` so the player
 * refreshes progress (the lesson flips to COMPLETED, and the course may issue a certificate).
 * Runs both a QUIZ lesson and the optional questions under any other lesson.
 *
 * What it knows and does is `useQuiz`; this is the classic drawing of it, and `LearnQuiz` the course
 * platform's, where `solid` says that sending the answers is the one thing the page is for.
 */
export function QuizRunner({ solid, ...props }: QuizProps & { solid?: boolean }) {
  return useLearnLook() === "new" ? (
    <LearnQuiz {...props} solid={solid} />
  ) : (
    <ClassicQuiz {...props} />
  );
}

function ClassicQuiz(props: QuizProps) {
  const t = useTranslations("learn.quiz");
  const tErrors = useTranslations("learn.errors");
  const { data, attempt, error, notice, start, result, selected, choose, submit, ...quiz } = useQuiz({
    ...props,
    autoStart: true,
  });

  if (error && !data) {
    return <div className="rounded-xl border border-dashed p-4 text-sm text-red-600">{error}</div>;
  }
  if (!data) {
    return <div className="text-muted-foreground rounded-xl border border-dashed p-6 text-sm">…</div>;
  }

  // ── handed in, and its trainer has still to mark it ──
  if (result?.grading === "PENDING") {
    return (
      <div className="space-y-2 rounded-xl border p-6 text-center">
        <p className="text-lg font-semibold">{t("waiting.title")}</p>
        <p className="text-muted-foreground text-sm">{t("waiting.text")}</p>
      </div>
    );
  }

  // ── result screen ──
  if (result) {
    return (
      <div className="space-y-4 rounded-xl border p-6 text-center">
        {result.passed ? (
          <CheckCircle2 className="mx-auto size-10 text-emerald-500" />
        ) : (
          <XCircle className="mx-auto size-10 text-red-500" />
        )}
        <p className="text-lg font-semibold">{t("score", { score: result.score ?? 0 })}</p>
        <p className={cn("text-sm", result.passed ? "text-emerald-600" : "text-red-600")}>
          {result.passed ? t("passed") : t("failed", { mark: data.quiz.pass_mark })}
        </p>
        {result.certificate && (
          <p className="text-sm font-medium text-emerald-600">{t("certificateEarned")}</p>
        )}
        {quiz.canRetry && (
          <button
            type="button"
            onClick={start}
            className="border-input hover:bg-muted rounded-lg border px-4 py-2 text-sm"
          >
            {t("retry")}
          </button>
        )}
      </div>
    );
  }

  // ── no paper is open: passed on a previous attempt, no tries left, or nothing to answer yet ──
  if (attempt === null) {
    const { passed, best_score, question_count, pass_mark, can_start, blocked } = data.quiz;
    // The course studio sets these; the wording is the server's refusal, without the date.
    const closed =
      blocked && data.quiz.attempts_left !== 0
        ? tErrors(
            (
              {
                NOT_OPEN: "quizNotOpenYet",
                CLOSED: "quizClosed",
                WAIT: "quizWait",
                GRADING: "quizInGrading",
              } as const
            )[blocked],
          )
        : null;
    return (
      <div className="space-y-3 rounded-xl border p-6 text-center">
        {passed && <CheckCircle2 className="mx-auto size-10 text-emerald-500" />}
        <p className="font-medium">
          {passed
            ? t("alreadyPassed", { score: best_score ?? 0 })
            : question_count === 0
              ? t("empty")
              : closed
                ? closed
                : can_start
                ? t("questions", { count: question_count })
                : t("usedUp", { score: best_score ?? 0, mark: pass_mark })}
        </p>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {can_start && (
          <button
            type="button"
            onClick={start}
            className="border-input hover:bg-muted rounded-lg border px-4 py-2 text-sm"
          >
            {t(passed ? "retake" : "start")}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {notice && (
        <p
          role="status"
          ref={showQuizNotice}
          className="bg-muted rounded-xl p-4 text-sm leading-relaxed"
        >
          {notice}
        </p>
      )}
      <div className="text-muted-foreground flex items-center justify-between text-xs">
        <span>{t("passMark", { mark: data.quiz.pass_mark })}</span>
        {quiz.attemptsLeft !== null && <span>{t("attemptsLeft", { n: quiz.attemptsLeft })}</span>}
      </div>

      {attempt.questions.map((q, i) => (
        <div key={q.id} className="space-y-2 rounded-xl border p-4">
          <p className="text-sm font-medium">
            {i + 1}. {q.prompt}
          </p>
          <ul className="space-y-1.5">
            {q.options.map((o) => {
              const isSel = selected(q.id, o.id);
              return (
                <li key={o.id}>
                  <label
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm transition-colors",
                      isSel ? "border-primary bg-primary/5" : "border-input hover:bg-muted",
                    )}
                  >
                    <input
                      type={q.type === "MULTIPLE" ? "checkbox" : "radio"}
                      name={`q-${q.id}`}
                      checked={isSel}
                      onChange={() => choose(q.id, o.id, q.type)}
                      className="size-4"
                    />
                    {o.text}
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {error && <div className="text-sm text-red-600">{error}</div>}

      <button
        type="button"
        onClick={submit}
        disabled={!quiz.canSubmit}
        className="bg-primary text-primary-foreground w-full rounded-lg px-4 py-2.5 text-sm font-medium disabled:opacity-50"
      >
        {t("submit")}
      </button>
    </div>
  );
}
