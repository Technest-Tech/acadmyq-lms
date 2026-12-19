"use client";

import { ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { dayLabel } from "@/components/accounting/accounting-ui";
import { PASTEL, SoftBadge } from "@/components/groups/group-look";
import { academyTimeZone } from "@/lib/academy-clock";
import type { GroupAttendanceStatus, GroupPeriod, GroupSubscription } from "@/lib/groups-api";
import { formatMoney } from "@/lib/money";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const MARK_TONE: Record<GroupAttendanceStatus, string> = { PRESENT: PASTEL.emerald, LATE: PASTEL.amber, ABSENT: PASTEL.rose, EXCUSED: PASTEL.sky };

/** How many of the latest subscriptions stay in view; older ones fold, unless money is owed on one. */
const RECENT = 3;

/** "3 ديسمبر" — the year only clutters a row of lessons a month apart. */
function shortDay(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * A student's subscriptions in one group — the first with its lessons, the second with its own —
 * on the student's card, as a private subscription shows there (Lingo, 2026-12-19: nobody should
 * have to open every group to see them). The running one is open; the others open on a tap.
 */
export function GroupPeriods({ subscription }: { subscription: GroupSubscription }) {
  const t = useTranslations("students.subscriptions.periods");
  const ts = useTranslations("subscriptions.row");
  const locale = useLocale();
  const [showOlder, setShowOlder] = useState(false);
  const { periods, unit } = subscription;
  if (periods.length === 0) return <p className="text-muted-foreground text-xs">{t("none")}</p>;

  const last = periods.length - 1;
  // A month just raised has no lessons yet: the one before it is still the one to look at.
  const openFrom = periods[last]!.lessons.length === 0 ? Math.max(0, last - 1) : last;
  const folded = periods.filter((p, i) => i < periods.length - RECENT && !((p.bill?.outstanding_minor ?? 0) > 0));
  const shown = showOlder ? periods : periods.filter((p) => !folded.includes(p));

  return (
    <div className="space-y-2" data-testid="group-periods">
      {folded.length > 0 && (
        <button type="button" className="text-muted-foreground text-xs hover:underline" onClick={() => setShowOlder((v) => !v)} data-testid="group-periods-older">
          {showOlder ? t("hideOlder") : t("showOlder", { count: folded.length })}
        </button>
      )}
      {shown.map((p) => (
        <Period key={p.key} period={p} unit={unit} startOpen={periods.indexOf(p) >= openFrom} />
      ))}
      {subscription.next_lesson_at && <p className="text-muted-foreground text-xs">{ts("nextLesson", { when: formatDateTime(subscription.next_lesson_at, academyTimeZone(), locale) })}</p>}
    </div>
  );
}

function Period({ period: p, unit, startOpen }: { period: GroupPeriod; unit: GroupSubscription["unit"]; startOpen: boolean }) {
  const t = useTranslations("students.subscriptions.periods");
  const tg = useTranslations("groups.attendance");
  const ts = useTranslations("subscriptions.row");
  const locale = useLocale();
  const [open, setOpen] = useState(startOpen);

  const title = {
    CYCLE: () => t("cycle", { number: p.number ?? 0 }),
    MONTH: () => new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${p.starts_on}T00:00:00Z`)),
    COURSE: () => t("course"),
    CARRIED: () => t("carried"),
    UNBILLED: () => t("unbilled"),
  }[p.kind]();
  const hours = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);
  const count =
    p.sold === null
      ? unit === "MINUTES"
        ? t("hours", { hours: hours(p.used) })
        : t("lessons", { count: p.used })
      : unit === "MINUTES"
        ? t("hoursOf", { used: hours(p.used), sold: hours(p.sold) })
        : ts("usedOf", { used: p.used, sold: p.sold });
  const share = p.sold ? Math.min(100, Math.round((p.used / (p.sold - p.moved_out || 1)) * 100)) : null;

  return (
    <div className="bg-muted/30 rounded-lg border" data-testid={`group-period-${p.key}`}>
      <button type="button" className="w-full px-3 py-2 text-start" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold">{title}</span>
          {p.kind === "CYCLE" && p.starts_on && <span className="text-muted-foreground text-xs">{ts("since", { date: dayLabel(p.starts_on, locale) })}</span>}
          <span className="ms-auto flex items-center gap-2">
            {p.bill && <Bill bill={p.bill} />}
            <span dir={p.sold !== null && unit === "LESSONS" ? "ltr" : undefined} className="text-xs font-extrabold tabular-nums">
              {count}
            </span>
            <ChevronDown className={cn("text-muted-foreground size-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
          </span>
        </span>
        {share !== null && (
          <span className="bg-muted mt-1.5 block h-1.5 overflow-hidden rounded-full">
            <span className="bg-primary block h-full rounded-full" style={{ width: `${share}%` }} />
          </span>
        )}
      </button>
      {open && (
        <div className="px-3 pb-3">
          {p.lessons.length === 0 ? (
            <p className="text-muted-foreground text-xs">{t("noLessons")}</p>
          ) : (
            <ol className="flex flex-wrap gap-1.5">
              {p.lessons.map((l) => (
                <li
                  key={l.lesson_id}
                  className={cn("inline-flex items-center gap-1.5 rounded-full py-0.5 ps-1 pe-2.5 text-xs font-medium", l.mark ? MARK_TONE[l.mark] : PASTEL.slate)}
                  data-testid={`group-lesson-${l.lesson_id}`}
                >
                  <span className="bg-background/70 flex size-5 items-center justify-center rounded-full text-[11px] font-bold tabular-nums">{l.number}</span>
                  {shortDay(l.date, locale)}
                  {/* Present is the colour; anything else is said in words too. */}
                  <span className={l.mark === "PRESENT" ? "sr-only" : "font-bold"}>{l.mark ? tg(l.mark) : t("unmarked")}</span>
                </li>
              ))}
            </ol>
          )}
          {p.moved_out > 0 && <p className="text-muted-foreground mt-2 text-xs">{unit === "MINUTES" ? t("movedOutHours", { hours: hours(p.moved_out) }) : t("movedOut", { count: p.moved_out })}</p>}
        </div>
      )}
    </div>
  );
}

function Bill({ bill }: { bill: NonNullable<GroupPeriod["bill"]> }) {
  const t = useTranslations("students.subscriptions.periods");
  const ts = useTranslations("subscriptions.row");
  const locale = useLocale();
  if (bill.outstanding_minor > 0) {
    return (
      <SoftBadge tone="rose" className="tabular-nums">
        {ts("due", { amount: formatMoney({ amount: bill.outstanding_minor, currency: bill.currency }, locale) })}
      </SoftBadge>
    );
  }
  if (bill.let_go) return <SoftBadge tone="slate">{t("letGo")}</SoftBadge>;
  return bill.amount_minor > 0 ? <SoftBadge tone="emerald">{ts("paid")}</SoftBadge> : <SoftBadge tone="slate">{t("free")}</SoftBadge>;
}
