"use client";

import { ArrowRight, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { LearnQuizFacts } from "@/components/learn/new/quiz-bits";
import { LearnButton, LearnNote } from "@/components/learn/new/ui";
import { showQuizNotice, type QuizState } from "@/components/learn/use-quiz";
import type { LearnQuizAttempt, LearnQuizPayload, LearnQuizQuestion } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/** From this many questions a paper has its map even when it is one long page. */
const MAP_FROM = 6;

/**
 * The paper being written: every question down the page, or one at a time when the trainer chose that,
 * with a map of what is answered. It may be handed in with blanks, once that was said.
 */
export function LearnQuizPaper({
  quiz,
  attempt,
  data,
  solid,
}: {
  quiz: QuizState;
  attempt: LearnQuizAttempt;
  data: LearnQuizPayload;
  solid: boolean;
}) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const { questions } = attempt;
  const { blank, timeUp } = quiz;
  const oneByOne = data.quiz.one_by_one && questions.length > 1;
  /** One at a time: the question on screen. It opens on the first one still to answer. */
  const [at, setAt] = useState(() => (oneByOne ? (blank[0] ?? questions.length - 1) : 0));
  /** They pressed the button with questions left empty, and are asked once. */
  const [asking, setAsking] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const moved = useRef(false);
  const last = !oneByOne || at === questions.length - 1;

  useEffect(() => {
    if (blank.length === 0) setAsking(false);
  }, [blank.length]);

  function show(index: number) {
    setAsking(false);
    moved.current = true;
    if (oneByOne) setAt(index);
    else focusQuestion(index);
  }
  function focusQuestion(index: number) {
    const node = list.current?.querySelector<HTMLElement>(`[data-question="${index}"]`);
    node?.focus({ preventScroll: true });
    node?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }
  // The next question took the place of the one they were on: the page starts at it.
  useEffect(() => {
    if (moved.current) focusQuestion(at);
    moved.current = false;
  }, [at]);

  const shown = oneByOne ? questions.slice(at, at + 1) : questions;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // Enter, on a question that is not the last one.
        if (!last && !timeUp && !asking) show(at + 1);
        else if (blank.length > 0 && !timeUp && !asking) setAsking(true);
        else void quiz.submit();
      }}
    >
      {quiz.notice && (
        <div role="status" ref={showQuizNotice} className="mb-6">
          <LearnNote>{quiz.notice}</LearnNote>
        </div>
      )}
      <LearnQuizFacts data={data} attemptsLeft={quiz.attemptsLeft} />
      {quiz.endsAt !== null && <Countdown endsAt={quiz.endsAt} />}

      {(oneByOne || questions.length >= MAP_FROM) && (
        <QuestionMap
          count={questions.length}
          blank={blank}
          current={oneByOne ? at : null}
          onShow={show}
        />
      )}

      <ol ref={list} start={oneByOne ? at + 1 : undefined} className="mt-6 space-y-9">
        {shown.map((question, i) => (
          <Question
            key={question.id}
            question={question}
            index={oneByOne ? at : i}
            of={oneByOne ? questions.length : null}
            quiz={quiz}
          />
        ))}
      </ol>

      {asking && (
        <div role="alert" className="bg-learn-tint rounded-learn-control mt-7 px-4 py-4 sm:px-5">
          <p className="leading-relaxed font-bold">
            {t("quiz.blank", {
              count: blank.length,
              list: new Intl.ListFormat(locale, { type: "conjunction" }).format(
                blank.map((i) => formatNumber(i + 1, locale)),
              ),
            })}
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <LearnButton type="submit" kind="outline" size="md" loading={quiz.busy}>
              {t("quiz.submitAnyway")}
            </LearnButton>
            <LearnButton kind="quiet" size="md" onClick={() => show(blank[0]!)}>
              {t("quiz.backToBlank")}
            </LearnButton>
          </div>
        </div>
      )}
      {quiz.error && (
        <LearnNote tone="bad" className="mt-6">
          {quiz.error}
        </LearnNote>
      )}

      {!asking && (
        <div className="mt-7 flex flex-wrap items-center gap-3">
          {oneByOne && at > 0 && (
            <LearnButton
              kind="outline"
              icon={ArrowRight}
              onClick={() => show(at - 1)}
              className="ltr:[&_svg]:rotate-180"
            >
              {t("quiz.previous")}
            </LearnButton>
          )}
          {last || timeUp ? (
            <LearnButton
              key="submit"
              type="submit"
              kind={solid ? "solid" : "outline"}
              loading={quiz.busy}
              className="min-w-40 flex-1 sm:min-w-56 sm:flex-none"
            >
              {t(timeUp ? "quiz.seeResult" : "quiz.submit")}
            </LearnButton>
          ) : (
            <LearnButton
              key="next"
              kind={solid ? "solid" : "outline"}
              onClick={() => show(at + 1)}
              arrow
              className="min-w-40 flex-1 sm:min-w-56 sm:flex-none"
            >
              {t("quiz.next")}
            </LearnButton>
          )}
        </div>
      )}
    </form>
  );
}

/** The questions by number: which are answered, and the way to any of them. */
function QuestionMap({
  count,
  blank,
  current,
  onShow,
}: {
  count: number;
  blank: number[];
  current: number | null;
  onShow: (index: number) => void;
}) {
  const t = useTranslations("learn.quiz.map");
  const locale = useLocale();
  return (
    <nav aria-label={t("label")} className="border-learn-rule rounded-learn mt-5 border p-4">
      <p className="text-learn-muted mb-3 text-[0.9375rem]">
        {t("answered", {
          done: formatNumber(count - blank.length, locale),
          total: formatNumber(count, locale),
        })}
      </p>
      <ul className="flex flex-wrap gap-2">
        {Array.from({ length: count }, (_, i) => {
          const empty = blank.includes(i);
          const n = formatNumber(i + 1, locale);
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => onShow(i)}
                aria-current={current === i ? "step" : undefined}
                aria-label={t(empty ? "empty" : "done", { n })}
                className={cn(
                  "learn-focus learn-press font-learn flex size-10 items-center justify-center rounded-full border font-bold",
                  empty
                    ? "border-learn-rule-strong text-learn-muted"
                    : "bg-learn-tint-strong text-learn-accent border-transparent",
                  current === i && "ring-learn-accent ring-2 ring-offset-2",
                )}
              >
                {n}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Question({
  question,
  index,
  of,
  quiz,
}: {
  question: LearnQuizQuestion;
  index: number;
  /** One at a time: how many there are. */
  of: number | null;
  quiz: QuizState;
}) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const n = formatNumber(index + 1, locale);
  return (
    <li data-question={index} tabIndex={-1} className="scroll-mt-32 outline-none">
      <fieldset className="min-w-0" disabled={quiz.timeUp}>
        <legend className="mb-3 flex w-full items-start gap-3 text-lg leading-[1.65] font-bold">
          <span
            aria-hidden
            className="bg-learn-tint-strong text-learn-accent font-learn flex size-8 shrink-0 items-center justify-center rounded-full text-[0.9375rem]"
          >
            {n}
          </span>
          {of !== null && (
            <span className="sr-only">
              {t("quiz.questionOf", { n, total: formatNumber(of, locale) })}
            </span>
          )}
          <span dir="auto" className="min-w-0 flex-1 break-words whitespace-pre-line">
            {question.prompt}
          </span>
        </legend>
        {question.type === "MULTIPLE" && (
          <p className="text-learn-muted mb-3 text-[0.9375rem]">{t("new.quiz.pickSeveral")}</p>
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
  );
}

/** Said aloud when this many seconds are left. */
const SAY_AT = [300, 60];

/** The time left, always in view. An end that is days away (the quiz's own closing) is not counted down. */
function Countdown({ endsAt }: { endsAt: number }) {
  const t = useTranslations("learn.quiz.timer");
  const locale = useLocale();
  const secondsLeft = () => Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    const tick = setInterval(() => setLeft(secondsLeft()), 1000);
    return () => clearInterval(tick);
  }, [endsAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (left > 24 * 60 * 60) return null;
  const two = (n: number) =>
    formatNumber(n, locale).padStart(2, formatNumber(0, locale));
  const hours = Math.floor(left / 3600);
  const clock = [
    ...(hours > 0 ? [formatNumber(hours, locale)] : []),
    two(Math.floor(left / 60) % 60),
    two(left % 60),
  ].join(":");
  const near = SAY_AT.find((s) => left <= s && left > s - 5);

  return (
    <div className="pointer-events-none sticky top-18 z-20 mt-4 flex justify-end">
      <p
        role="timer"
        aria-label={t("label")}
        className={cn(
          "rounded-learn-control flex items-center gap-2 border px-3.5 py-2 font-bold shadow-sm",
          left <= 60
            ? "bg-learn-bad-tint text-learn-bad border-learn-bad"
            : "bg-learn-ground text-learn-ink border-learn-rule-strong",
        )}
      >
        <Clock className="size-[1.125rem] shrink-0" aria-hidden />
        <span className="text-[0.9375rem]">{t("left")}</span>
        <bdi dir="ltr" className="font-learn min-w-[3.25rem] text-center tabular-nums">
          {clock}
        </bdi>
      </p>
      <span role="status" className="sr-only">
        {near !== undefined && t("near", { count: near / 60 })}
      </span>
    </div>
  );
}
