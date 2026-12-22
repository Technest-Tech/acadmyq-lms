"use client";

import { AudioLines, CalendarClock, Clock, FileText, ImageIcon, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { LearnButton, LearnChip, LearnSkeleton } from "@/components/learn/new/ui";
import type { LearnQuizPayload, QuizFile, QuizKind, QuizMedia } from "@/lib/learn-api";
import { numeralLocale } from "@/lib/numerals";
import { fileSize, useFileUrl } from "@/lib/use-file-url";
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

/** The lines that say "assignment" where a quiz says "quiz": the same keys, under `quiz.assignment`. */
type KindLine =
  | "start"
  | "submit"
  | "empty"
  | "retake"
  | "alreadyPassed"
  | "opensAt"
  | "closesAt"
  | "closedAt";

export function useQuizWords(kind: QuizKind) {
  const t = useTranslations("learn.quiz");
  return (line: KindLine, values?: Record<string, string | number>): string =>
    t(kind === "ASSIGNMENT" ? `assignment.${line}` : line, values);
}

/**
 * A file they handed in: its name and size, and the picture or the sound itself, because three photos
 * from a phone have one name. `onRemove` while the paper is open.
 */
export function LearnQuizFile({
  file,
  load,
  onRemove,
}: {
  file: QuizFile;
  load: () => Promise<string>;
  onRemove?: () => void;
}) {
  const t = useTranslations("learn.quiz.files");
  const locale = useLocale();
  const shown = file.kind !== "PDF";
  const { url, state, retry, openTab } = useFileUrl(load, { now: shown });
  const Icon = { IMAGE: ImageIcon, PDF: FileText, AUDIO: AudioLines }[file.kind];
  return (
    <li className="border-learn-rule rounded-learn-control min-w-0 border px-4 py-3">
      <div className="flex items-center gap-3">
        <Icon className="text-learn-accent size-5 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 leading-[1.6]">
          <span className="block font-bold [overflow-wrap:anywhere]">
            <bdi>{file.name}</bdi>
          </span>
          <span className="text-learn-muted text-[0.9375rem]">
            {fileSize(file.size_bytes, numeralLocale(locale))}
          </span>
        </p>
        {(!shown || state === "failed") && (
          <LearnButton
            kind="quiet"
            size="md"
            loading={state === "loading"}
            onClick={shown ? retry : openTab}
            aria-label={t("openNamed", { name: file.name })}
          >
            {t(state === "failed" ? "again" : "open")}
          </LearnButton>
        )}
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={t("remove", { name: file.name })}
            className="learn-focus learn-press text-learn-muted hover:text-learn-bad flex size-11 shrink-0 items-center justify-center rounded-full"
          >
            <X className="size-5" aria-hidden />
          </button>
        )}
      </div>
      {shown && state === "loading" && <LearnSkeleton className="mt-3 h-24 w-full max-w-60" />}
      {url !== null && file.kind === "IMAGE" && (
        <a
          href={url}
          target="_blank"
          rel="noopener"
          className="learn-focus mt-3 inline-block rounded-[7px]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={t("openNamed", { name: file.name })}
            className="border-learn-rule block h-auto max-h-44 w-auto max-w-full rounded-[7px] border object-contain"
          />
        </a>
      )}
      {url !== null && file.kind === "AUDIO" && (
        <audio controls src={url} aria-label={file.name} className="mt-3 block w-full max-w-md" />
      )}
      {state === "failed" && (
        <p role="alert" className="text-learn-bad mt-2 text-[0.9375rem] font-bold">
          {t("failed")}
        </p>
      )}
    </li>
  );
}

/** The picture or the sound of a question, or the picture that is an answer (`small`). */
export function LearnQuizMedia({
  media,
  alt,
  small = false,
  className,
}: {
  media: QuizMedia;
  alt: string;
  small?: boolean;
  className?: string;
}) {
  return media.kind === "AUDIO" ? (
    // The question is what is being listened to; there is no written version to offer here.
    <audio
      controls
      preload="metadata"
      src={media.url}
      aria-label={alt}
      className={cn("block w-full max-w-md", className)}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={media.url}
      alt={alt}
      className={cn(
        "rounded-learn-control border-learn-rule bg-learn-sunken block h-auto w-auto max-w-full border object-contain",
        small ? "max-h-44" : "max-h-[26rem]",
        className,
      )}
    />
  );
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
  const words = useQuizWords(data.quiz.kind);
  const { question_count, pass_mark, duration_minutes, closes_at, blocked } = data.quiz;
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <LearnChip>{t("quiz.questions", { count: question_count })}</LearnChip>
      <LearnChip>{t("quiz.passMark", { mark: pass_mark })}</LearnChip>
      {duration_minutes !== null && (
        <LearnChip icon={Clock}>{t("quiz.duration", { count: duration_minutes })}</LearnChip>
      )}
      {closes_at !== null && blocked !== "CLOSED" && (
        <LearnChip icon={CalendarClock}>{words("closesAt", { date: when(closes_at) })}</LearnChip>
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
