"use client";

import { CalendarClock, PauseCircle } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useTermBreak } from "@/lib/capabilities";
import { getTermBreak, TERM_BREAK_CHANGED, type TermBreak } from "@/lib/term-break-api";
import { cn } from "@/lib/utils";

/** How many days before the term's last day the panel starts saying it is near. */
const UPCOMING_DAYS = 14;

function dayText(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/** Whole days from now to the start of that calendar date — a guide for the notice, not a rule. */
function daysUntil(date: string): number {
  return Math.ceil((new Date(`${date}T00:00:00`).getTime() - Date.now()) / 86_400_000);
}

/**
 * On every page, for everyone in the panel: work is stopped between two terms, and the day it
 * resumes (`term_break`, Lingo 2026-12-12: "إشعار كبير إن الشغل متوقف"). In the last two weeks of the
 * term a slimmer line says the end is near. Silent without the switch or a break. Re-read on each
 * page change, every ten minutes, and the moment the settings card changes the dates.
 */
export function TermBreakNotice({ pathname, className }: { pathname: string; className?: string }) {
  const t = useTranslations("termBreak.notice");
  const locale = useLocale();
  const { session, can } = useAuth();
  const enabled = useTermBreak();
  const applies = enabled && session !== null && session.academyId !== null;
  const [termBreak, setTermBreak] = useState<TermBreak | null>(null);

  useEffect(() => {
    if (!applies) {
      setTermBreak(null);
      return;
    }
    let alive = true;
    const read = () =>
      getTermBreak()
        .then((res) => alive && setTermBreak(res.term_break))
        .catch(() => {});
    void read();
    const id = window.setInterval(read, 600_000);
    window.addEventListener(TERM_BREAK_CHANGED, read);
    return () => {
      alive = false;
      window.clearInterval(id);
      window.removeEventListener(TERM_BREAK_CHANGED, read);
    };
  }, [applies, pathname]);

  if (!applies || termBreak === null) return null;

  const settingsLink = can("settings.manage") ? (
    <Link href="/settings?tab=holidays" className="shrink-0 font-semibold underline underline-offset-2">
      {t("action")}
    </Link>
  ) : null;

  if (termBreak.state === "UPCOMING") {
    if (daysUntil(termBreak.term_ends_on) > UPCOMING_DAYS) return null;

    return (
      <div
        role="status"
        data-testid="term-break-upcoming"
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
          className,
        )}
      >
        <CalendarClock className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 font-medium">
          {t("upcoming", { ends: dayText(termBreak.term_ends_on, locale), resumes: dayText(termBreak.resumes_on, locale) })}
        </span>
        {settingsLink}
      </div>
    );
  }

  return (
    <div
      role="alert"
      data-testid="term-break-stopped"
      className={cn(
        "flex flex-col gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-950 shadow-sm sm:flex-row sm:items-center sm:gap-4 sm:p-5 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100",
        className,
      )}
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-amber-400 text-amber-950 dark:bg-amber-600 dark:text-amber-50">
        <PauseCircle className="size-7" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-lg font-bold leading-snug sm:text-xl">{t("stoppedTitle")}</p>
        <p className="mt-1 text-sm font-medium leading-relaxed">{t("stoppedBody", { resumes: dayText(termBreak.resumes_on, locale) })}</p>
      </div>
      {settingsLink}
    </div>
  );
}
