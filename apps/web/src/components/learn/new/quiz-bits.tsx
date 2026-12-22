"use client";

import { CalendarClock, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { LearnChip } from "@/components/learn/new/ui";
import type { LearnQuizPayload } from "@/lib/learn-api";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";

/** What the screens of a quiz share (quiz.tsx, quiz-paper.tsx, quiz-review.tsx). */

/** A day and an hour as the learner's own clock has them, wherever the trainer is. */
export function useQuizMoment(): (iso: string) => string {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(numeralLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (iso) => format.format(new Date(iso));
}

/** The quiz in a line: how many questions, what passes, how long, until when, and the tries left. */
export function LearnQuizFacts({
  data,
  attemptsLeft,
  className,
}: {
  data: LearnQuizPayload;
  attemptsLeft: number | null;
  className?: string;
}) {
  const t = useTranslations("learn");
  const when = useQuizMoment();
  const { question_count, pass_mark, duration_minutes, closes_at, blocked } = data.quiz;
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <LearnChip>{t("quiz.questions", { count: question_count })}</LearnChip>
      <LearnChip>{t("quiz.passMark", { mark: pass_mark })}</LearnChip>
      {duration_minutes !== null && (
        <LearnChip icon={Clock}>{t("quiz.duration", { count: duration_minutes })}</LearnChip>
      )}
      {closes_at !== null && blocked !== "CLOSED" && (
        <LearnChip icon={CalendarClock}>{t("quiz.closesAt", { date: when(closes_at) })}</LearnChip>
      )}
      {attemptsLeft !== null && (
        <LearnChip tone={attemptsLeft > 0 ? "neutral" : "bad"}>
          {attemptsLeft > 0
            ? t("new.quiz.attemptsLeft", { count: attemptsLeft })
            : t("new.quiz.noAttempts")}
        </LearnChip>
      )}
    </div>
  );
}
