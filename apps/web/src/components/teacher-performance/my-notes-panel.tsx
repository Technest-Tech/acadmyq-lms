"use client";

import { MessageSquareText, Star } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { getMyTeacherPerformance, type MyTeacherPerformance } from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";

/**
 * The teacher's own view of what the office wrote for them: the notes and the lesson ratings that
 * were saved with "show to the teacher" (Sobol, 2026-12-05 — the supervisor wrote a note for the
 * teacher to mind, and the teacher had nowhere to read it).
 *
 * No score, no points and no author. Nothing shared, or the academy does not use the page: nothing
 * is rendered.
 */
export function MyNotesPanel() {
  const t = useTranslations("teacherPerformance.mine");
  const tKind = useTranslations("teacherPerformance.note.kinds");
  const locale = useLocale();
  const [data, setData] = useState<MyTeacherPerformance | null>(null);

  useEffect(() => {
    let live = true;
    getMyTeacherPerformance()
      .then((res) => {
        if (live) setData(res);
      })
      .catch(() => {
        if (live) setData({ notes: [], visits: [] });
      });
    return () => {
      live = false;
    };
  }, []);

  const dayFmt = useMemo(
    () => new Intl.DateTimeFormat(numeralLocale(locale), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }),
    [locale],
  );
  const day = (ymd: string) => dayFmt.format(new Date(`${ymd}T00:00:00Z`));

  if (data === null || (data.notes.length === 0 && data.visits.length === 0)) return null;

  return (
    <section className="space-y-3" data-testid="my-notes-panel">
      <div className="flex items-center gap-2">
        <MessageSquareText className="text-primary size-4" aria-hidden />
        <h2 className="text-sm font-semibold">{t("title")}</h2>
      </div>

      <ul className="bg-card divide-y overflow-hidden rounded-2xl border shadow-sm">
        {data.notes.map((n) => (
          <li key={n.id} className="space-y-1 px-4 py-3" data-testid="my-note">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                {tKind(n.kind)}
              </span>
              <span className="text-muted-foreground">{day(n.occurred_on)}</span>
              {n.lesson_student && <span className="text-muted-foreground">{t("lessonWith", { name: n.lesson_student })}</span>}
            </div>
            {n.rule && <p className="text-sm font-medium">{n.rule}</p>}
            {n.note && <p className="text-sm whitespace-pre-line">{n.note}</p>}
          </li>
        ))}
        {data.visits.map((v) => (
          <li key={v.id} className="space-y-1.5 px-4 py-3" data-testid="my-visit">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 font-semibold text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">
                <Star className="size-3" aria-hidden />
                {t("rating", { score: v.score })}
              </span>
              <span className="text-muted-foreground">{day(v.visited_on)}</span>
              {v.lesson_student && <span className="text-muted-foreground">{t("lessonWith", { name: v.lesson_student })}</span>}
            </div>
            {v.items.length > 0 && (
              <p className="text-muted-foreground text-xs">
                {v.items.map((i) => `${i.name} ${i.rating}/5`).join(" · ")}
              </p>
            )}
            {v.strengths && (
              <p className="text-sm whitespace-pre-line">
                <span className="font-medium">{t("strengths")}: </span>
                {v.strengths}
              </p>
            )}
            {v.improvements && (
              <p className="text-sm whitespace-pre-line">
                <span className="font-medium">{t("improvements")}: </span>
                {v.improvements}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
