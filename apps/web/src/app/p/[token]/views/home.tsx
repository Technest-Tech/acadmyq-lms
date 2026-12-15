"use client";

import { CalendarClock, ChevronLeft, ChevronRight, NotebookPen, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { PortalChild, PortalHomework, PortalPayload } from "@/lib/portal-api";
import { COPY, dateText, dayLabel, hours, lessons, money, num, plainDate, timeText } from "../copy";
import { Avatar, DISPLAY, Empty, HUES, LessonTrack, Meter, Ring, SURFACE, type ViewCtx } from "../ui";

/**
 * Home: what needs the parent today (the next lesson, homework waiting, money due), then each child
 * as their progress — the month's lessons, the package, the homework, the attendance rate.
 */
export function HomePage({
  data,
  kids,
  homework,
  ctx,
}: {
  data: PortalPayload;
  /** The children in view — all of them, or the one picked in the switcher. */
  kids: PortalChild[];
  homework: PortalHomework[];
  ctx: ViewCtx;
}) {
  const { lang, tz, now } = ctx;
  const t = COPY[lang];
  const ids = new Set(kids.map((c) => c.id));
  const next = data.upcoming.find((l) => ids.has(l.child_id)) ?? null;
  const open = homework.filter((h) => h.status === "ASSIGNED");
  const soonest = open.find((h) => h.due_on !== null) ?? null;
  const owes = data.family_account ? data.family_account.due_minor > 0 : data.balance.length > 0;
  const dueText = data.family_account
    ? money(data.family_account.due_minor, data.family_account.currency, lang)
    : data.balance.map((b) => money(b.due_minor, b.currency, lang)).join(" + ");

  return (
    <div className="space-y-7">
      <header>
        <h1 className={`${DISPLAY} text-[26px] leading-tight text-[#12233d]`} data-testid="parent-hello">
          {t.hello(data.guardian.name)}
        </h1>
        <p className="mt-1 text-sm text-slate-500">{dateText(new Date(now).toISOString(), tz, lang)}</p>
      </header>

      {/* ── What needs you now: one list, each row opens its page ── */}
      <section aria-label={t.home.now} className={`${SURFACE} divide-y divide-slate-100 overflow-hidden`} data-testid="parent-now">
        <NowRow icon={CalendarClock} label={t.nextLesson} onOpen={() => ctx.go("lessons")} lang={lang} testId="parent-now-lesson">
          {next ? (
            <>
              <span className="block font-bold text-[#12233d]">
                {dayLabel(next.starts_at, tz, now, lang)}
                {t.comma}
                {timeText(next.starts_at, tz, lang)}
              </span>
              <span className="block truncate text-xs text-slate-500">
                {[ctx.nameOf.get(next.child_id), next.group_name, next.teacher].filter(Boolean).join(t.comma)}
              </span>
            </>
          ) : (
            <span className="text-slate-500">{t.noNextLesson}</span>
          )}
        </NowRow>

        <NowRow icon={NotebookPen} label={t.nav.homework} onOpen={() => ctx.go("homework")} lang={lang} accent={open.length > 0} testId="parent-now-homework">
          {open.length > 0 ? (
            <>
              <span className="block font-bold text-[#12233d]">{t.home.homeworkOpen(open.length)}</span>
              {soonest?.due_on && <span className="block text-xs text-slate-500">{t.home.soonest(plainDate(soonest.due_on, lang))}</span>}
            </>
          ) : (
            <span className="text-slate-500">{t.home.homeworkClear}</span>
          )}
        </NowRow>

        <NowRow icon={Wallet} label={t.outstanding} onOpen={() => ctx.go("bills")} lang={lang} accent={owes} testId="parent-now-bills">
          {owes ? (
            <span className={`${DISPLAY} block text-lg text-[#12233d] tabular-nums`} data-testid="parent-balance">
              {dueText}
            </span>
          ) : (
            <span className="text-slate-500">{t.nothingDue}</span>
          )}
        </NowRow>
      </section>

      {/* ── Each child, as their progress ── */}
      <section>
        {kids.length === 0 ? (
          <Empty>{t.noChildren}</Empty>
        ) : (
          <div className="space-y-4">
            {kids.map((child) => (
              <ChildProgress key={child.id} child={child} homework={homework.filter((h) => h.child_id === child.id)} ctx={ctx} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function NowRow({
  icon: Icon,
  label,
  onOpen,
  lang,
  accent = false,
  testId,
  children,
}: {
  icon: LucideIcon;
  label: string;
  onOpen: () => void;
  lang: "ar" | "en";
  accent?: boolean;
  testId: string;
  children: React.ReactNode;
}) {
  const Chevron = lang === "ar" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid={testId}
      className="flex w-full items-center gap-3 px-4 py-3.5 text-start transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#b8862b]"
    >
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${accent ? "bg-[#b8862b] text-white" : "bg-[#12233d]/[0.06] text-[#12233d]"}`}>
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-slate-500">{label}</span>
        <span className="mt-0.5 block text-[15px] leading-snug">{children}</span>
      </span>
      <Chevron className="size-4 shrink-0 text-slate-400" aria-hidden />
    </button>
  );
}

/** One child: who teaches them, then four readings of how they are doing. */
export function ChildProgress({ child, homework, ctx }: { child: PortalChild; homework: PortalHomework[]; ctx: ViewCtx }) {
  const { lang, tz, now } = ctx;
  const t = COPY[lang];
  const hue = ctx.hueOf.get(child.id) ?? HUES[0];
  const teachers = child.teachers.map((x) => (x.course ? `${x.name} (${x.course})` : x.name)).join(t.comma);
  const groups = child.groups.map((g) => g.name).join(t.comma);

  // Homework given to this child alone has a result; the bar counts those.
  const own = homework.filter((h) => h.group_name === null);
  const done = own.filter((h) => h.status === "DONE" || h.status === "PARTIAL").length;
  const subscriptions = child.subscriptions ?? [];
  const packages = subscriptions.length > 0 ? [] : child.packages;

  return (
    <article className={`${SURFACE} relative overflow-hidden`} data-testid="parent-child">
      <span className={`absolute inset-y-0 start-0 w-1 ${hue.edge}`} aria-hidden />
      <div className="flex items-center gap-3 px-5 pt-4">
        <Avatar name={child.name} hue={hue} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className={`${DISPLAY} truncate text-lg text-[#12233d]`}>{child.name}</h2>
          {(teachers || groups) && <p className="truncate text-xs text-slate-500">{[teachers, groups].filter(Boolean).join(t.comma)}</p>}
        </div>
        {child.attendance.rate !== null && (
          <div className="flex shrink-0 flex-col items-center">
            <Ring rate={child.attendance.rate} label={t.attendanceRate} lang={lang} size={56} />
            <span className="mt-0.5 text-[11px] text-slate-500">{t.attendanceRate}</span>
          </div>
        )}
      </div>

      <div className="space-y-4 px-5 pt-4 pb-5">
        <LessonTrack attended={child.month.attended} absent={child.month.absent} remaining={child.month.remaining} lang={lang} />

        {subscriptions.map((s, i) => {
          const low = s.status === "OPEN" && s.lessons_sold > 0 && s.lessons_left / s.lessons_sold <= 0.25;
          return (
            <Meter
              key={`sub-${i}`}
              testId="parent-subscription"
              label={[s.course ?? s.label, s.teacher_name].filter(Boolean).join(t.comma)}
              value={s.lessons_used}
              max={s.lessons_sold}
              text={t.usedOf(num(s.lessons_used, lang), lessons(s.lessons_sold, lang))}
              tone={s.status !== "OPEN" ? "bad" : low ? "warn" : "gold"}
              note={s.status === "FINISHED" ? t.subscriptionFinished : t.leftNote(lessons(s.lessons_left, lang))}
            />
          );
        })}

        {packages.map((p, i) => {
          const used = Math.max(0, p.total_minutes - p.remaining_minutes);
          const low = p.total_minutes > 0 && p.remaining_minutes / p.total_minutes <= 0.2;
          const inLessons = p.lesson_minutes ? p.lesson_minutes : null;
          const left = inLessons ? lessons(Math.floor(p.remaining_minutes / inLessons), lang) : hours(p.remaining_minutes, lang);
          return (
            <Meter
              key={`pkg-${i}`}
              testId="parent-package"
              label={p.course ?? p.label}
              value={used}
              max={p.total_minutes}
              text={
                inLessons
                  ? t.usedOf(num(Math.floor(used / inLessons), lang), lessons(Math.floor(p.total_minutes / inLessons), lang))
                  : t.usedOf(num(Math.round((used / 60) * 10) / 10, lang), hours(p.total_minutes, lang))
              }
              tone={low ? "warn" : "gold"}
              note={
                <>
                  {low ? t.leftLow(left) : t.leftNote(left)}
                  {p.expires_on && (
                    <>
                      {t.comma}
                      {t.expires(dateText(p.expires_on, "UTC", lang, false))}
                    </>
                  )}
                </>
              }
            />
          );
        })}

        {own.length > 0 && (
          <Meter
            testId="parent-homework-meter"
            label={t.nav.homework}
            value={done}
            max={own.length}
            text={t.home.homeworkDone(done, own.length)}
            tone="good"
          />
        )}

        {child.next_lesson && (
          <p className="flex items-center gap-2 border-t border-slate-100 pt-3 text-sm text-slate-600">
            <CalendarClock className="size-4 shrink-0 text-[#b8862b]" aria-hidden />
            <span className="min-w-0">
              {t.nextLesson}
              {t.colon}
              <b className="font-bold text-[#12233d]">
                {dayLabel(child.next_lesson.starts_at, tz, now, lang)}
                {t.comma}
                {timeText(child.next_lesson.starts_at, tz, lang)}
              </b>
            </span>
          </p>
        )}
      </div>
    </article>
  );
}
