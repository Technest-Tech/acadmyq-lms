"use client";

import { Download, FileText, Loader2, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { LearnButton } from "@/components/learn/new/ui";
import { cn } from "@/lib/utils";

/** What a lesson shows besides a player that plays: its file, its text, and why it cannot open. */

/**
 * The stage when there is nothing to play yet, or at all. It keeps the video's own shape, so the
 * page does not jump when the video arrives.
 */
export function LearnStageNote({
  icon: Icon,
  busy = false,
  role,
  onRetry,
  children,
}: {
  icon?: LucideIcon;
  /** Something is under way: the icon turns. */
  busy?: boolean;
  role?: "status" | "alert";
  onRetry?: () => void;
  children?: string;
}) {
  const t = useTranslations("learn");
  const Shown = Icon ?? Loader2;
  return (
    <div
      role={role}
      className="bg-learn-ink rounded-xl flex aspect-video min-h-52 w-full flex-col items-center justify-center gap-3 px-6 py-8 text-center leading-[1.75] text-white"
    >
      <Shown className={cn("size-8", busy && "animate-spin")} aria-hidden />
      {children && <p className="max-w-md">{children}</p>}
      {onRetry && (
        <LearnButton kind="onPhoto" size="md" className="learn-on-photo" onClick={onRetry}>
          {t("new.retry")}
        </LearnButton>
      )}
    </div>
  );
}

export function LearnLessonFile({ href }: { href: string }) {
  const t = useTranslations("learn");
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="learn-focus learn-press bg-learn-tint hover:bg-learn-tint-strong rounded-learn flex items-center gap-4 p-4 font-bold sm:p-5"
    >
      <FileText className="text-learn-accent size-7 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{t("player.openPdf")}</span>
      <Download className="text-learn-accent size-5 shrink-0" aria-hidden />
    </a>
  );
}

/** The trainer's own text, at a size and a line length made for reading. */
export function LearnLessonText({ children }: { children: string }) {
  return (
    <div
      dir="auto"
      className="max-w-[44rem] text-[1.0625rem] leading-[2] break-words whitespace-pre-wrap"
    >
      {children}
    </div>
  );
}
