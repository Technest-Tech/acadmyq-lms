"use client";

import { ChevronDown, Star, Users } from "lucide-react";
import { useState } from "react";
import type { PortalChild, PortalGroup, PortalLesson, PortalReportField } from "@/lib/portal-api";
import { COPY, type Lang, dayKey, dayLabel, minutesText, plainDate, shortDate, timeText, wallTime, weekdayName } from "../copy";
import { Avatar, ChildTag, Empty, HUES, PageTitle, Pill, SectionTitle, Segmented, STATUS_TONE, SURFACE, type ViewCtx } from "../ui";

type View = "upcoming" | "past";

/** Lessons: what is coming (by day, with each group's weekly times), and what was taken with its report. */
export function LessonsPage({
  upcoming,
  recent,
  kids,
  ctx,
}: {
  upcoming: PortalLesson[];
  recent: PortalLesson[];
  kids: PortalChild[];
  ctx: ViewCtx;
}) {
  const { lang, tz, now } = ctx;
  const t = COPY[lang];
  const [view, setView] = useState<View>("upcoming");

  // Upcoming lessons by day, in the viewer's zone.
  const days: { key: string; label: string; isToday: boolean; lessons: PortalLesson[] }[] = [];
  for (const l of upcoming) {
    const key = dayKey(l.starts_at, tz);
    let day = days.find((d) => d.key === key);
    if (!day) {
      day = { key, label: dayLabel(l.starts_at, tz, now, lang), isToday: key === dayKey(now, tz), lessons: [] };
      days.push(day);
    }
    day.lessons.push(l);
  }
  // A centre's groups carry their weekly times.
  const timetables = kids.filter((c) => c.groups.some((g) => g.slots !== undefined));

  return (
    <div>
      <PageTitle>{t.nav.lessons}</PageTitle>
      <Segmented
        label={t.nav.lessons}
        value={view}
        onChange={setView}
        options={[
          { key: "upcoming", label: t.comingUp, count: upcoming.length },
          { key: "past", label: t.recent },
        ]}
      />

      {view === "upcoming" ? (
        <div className="space-y-7">
          {days.length === 0 ? (
            <Empty>{t.noUpcoming}</Empty>
          ) : (
            <div className="space-y-5">
              {days.map((day) => (
                <section key={day.key}>
                  <h2 className={`mb-2 text-sm font-bold ${day.isToday ? "text-[#8a5a12]" : "text-slate-600"}`}>{day.label}</h2>
                  <ul className={`${SURFACE} divide-y divide-slate-100 ${day.isToday ? "ring-[#b8862b]/50" : ""}`}>
                    {day.lessons.map((l) => (
                      <li key={`${l.kind}-${l.id}`} className="flex items-center gap-3 px-4 py-3" data-testid="parent-upcoming">
                        <LessonTime top={timeText(l.starts_at, tz, lang)} bottom={minutesText(l.duration_minutes, lang)} />
                        <LessonWho lesson={l} ctx={ctx} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {timetables.length > 0 && (
            <section data-testid="parent-groups">
              <SectionTitle>{t.groups.weekly}</SectionTitle>
              <div className="space-y-3">
                {timetables.map((child) => (
                  <div key={child.id} className={`${SURFACE} overflow-hidden`} data-testid="parent-child-groups">
                    {(ctx.showChild || timetables.length > 1) && (
                      <div className="flex items-center gap-2.5 border-b border-slate-100 px-4 py-2.5">
                        <Avatar name={child.name} hue={ctx.hueOf.get(child.id) ?? HUES[0]} size="sm" />
                        <span className="text-sm font-bold text-[#12233d]">{child.name}</span>
                      </div>
                    )}
                    <div className="divide-y divide-slate-100">
                      {child.groups.map((g) => (
                        <GroupRow key={g.id ?? g.name} group={g} ctx={ctx} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : recent.length === 0 ? (
        <Empty>{t.noRecent}</Empty>
      ) : (
        <ul className={`${SURFACE} divide-y divide-slate-100`}>
          {recent.map((l) => (
            <PastLesson key={`${l.kind}-${l.id}`} lesson={l} ctx={ctx} />
          ))}
        </ul>
      )}
    </div>
  );
}

function LessonTime({ top, bottom }: { top: string; bottom: string }) {
  return (
    <div className="w-[4.5rem] shrink-0 border-e border-slate-200 pe-3 text-center">
      <p className="text-sm font-bold text-[#12233d] tabular-nums">{top}</p>
      <p className="text-[11px] text-slate-500 tabular-nums">{bottom}</p>
    </div>
  );
}

/** Who and with whom: the child (when several are shown), the group, the teacher. */
function LessonWho({ lesson, ctx }: { lesson: PortalLesson; ctx: ViewCtx }) {
  const t = COPY[ctx.lang];
  const line = [lesson.kind === "GROUP" ? `${t.group} ${lesson.group_name ?? ""}`.trim() : null, lesson.teacher].filter(Boolean).join(t.comma);

  return (
    <div className="min-w-0 flex-1">
      <ChildTag childId={lesson.child_id} ctx={ctx} />
      <p className={`truncate ${ctx.showChild ? "text-xs text-slate-500" : "text-sm font-medium text-slate-800"}`}>{line || "—"}</p>
    </div>
  );
}

function PastLesson({ lesson, ctx }: { lesson: PortalLesson; ctx: ViewCtx }) {
  const { lang, tz } = ctx;
  const t = COPY[lang];
  const hasReport = (lesson.report?.length ?? 0) > 0 || !!lesson.topic || !!lesson.homework;

  return (
    <li className="px-4 py-3" data-testid="parent-recent">
      <div className="flex items-center gap-3">
        <LessonTime top={shortDate(lesson.starts_at, tz, lang)} bottom={timeText(lesson.starts_at, tz, lang)} />
        <LessonWho lesson={lesson} ctx={ctx} />
        <Pill tone={STATUS_TONE[lesson.status]}>{t.status[lesson.status]}</Pill>
      </div>
      {hasReport && (
        <details className="group mt-2.5 rounded-xl bg-slate-50">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-bold text-[#12233d] [&::-webkit-details-marker]:hidden">
            {t.report}
            <ChevronDown className="size-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="border-t border-slate-200/70 px-3 py-2.5">
            <ReportBody lesson={lesson} lang={lang} />
          </div>
        </details>
      )}
    </li>
  );
}

/** A lesson's report as the teacher filled it, then what was taught and the homework. */
export function ReportBody({ lesson, lang }: { lesson: PortalLesson; lang: Lang }) {
  const t = COPY[lang];
  const rows: { label: string; field?: PortalReportField; text?: string }[] = [
    ...(lesson.report ?? []).map((f) => ({ label: lang === "ar" ? f.label_ar : f.label_en, field: f })),
    ...(lesson.topic ? [{ label: t.topic, text: lesson.topic }] : []),
    ...(lesson.homework ? [{ label: t.homework, text: lesson.homework }] : []),
  ];

  return (
    <dl className="space-y-2.5">
      {rows.map((row, i) => (
        <div key={i}>
          <dt className="text-[11px] font-bold text-slate-500">{row.label}</dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            {row.field ? <FieldValue field={row.field} /> : <span className="whitespace-pre-line">{row.text}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A score out of five reads as stars; everything else as the teacher wrote it. */
function FieldValue({ field }: { field: PortalReportField }) {
  const n = Number(field.value);
  if (field.type === "RATING" && Number.isFinite(n) && n > 0 && n <= 5) {
    const filled = Math.round(n);
    return (
      <span className="inline-flex items-center gap-0.5" aria-label={`${field.value} / 5`}>
        {[1, 2, 3, 4, 5].map((i) => (
          <Star key={i} className={`size-4 ${i <= filled ? "fill-[#b8862b] text-[#b8862b]" : "text-slate-300"}`} aria-hidden />
        ))}
      </span>
    );
  }
  return <span className={field.type === "TEXTAREA" ? "whitespace-pre-line" : undefined}>{field.value}</span>;
}

/** A group's name, level and teacher, with its weekly slots in the centre's own wall time. */
function GroupRow({ group, ctx }: { group: PortalGroup; ctx: ViewCtx }) {
  const { lang } = ctx;
  const t = COPY[lang].groups;
  const teacher = group.teacher_name ?? group.teacher;
  const meta = [group.level ? t.level(group.level, ctx.word) : null, teacher ? t.teacher(teacher) : null, group.joined_on ? t.since(plainDate(group.joined_on, lang, true)) : null]
    .filter(Boolean)
    .join(COPY[lang].comma);

  return (
    <div className="px-4 py-3" data-testid="parent-group">
      <div className="flex items-center gap-2">
        <Users className="size-4 shrink-0 text-slate-400" aria-hidden />
        <p className="min-w-0 truncate text-sm font-bold text-[#12233d]">{group.name}</p>
      </div>
      {meta && <p className="mt-0.5 text-xs text-slate-500">{meta}</p>}
      {group.slots !== undefined && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t.weekly}>
          {group.slots.length === 0 ? (
            <li className="text-xs text-slate-400">{t.noSlots}</li>
          ) : (
            group.slots.map((slot) => (
              <li key={`${slot.weekday}-${slot.start_time_local}`} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-700 tabular-nums">
                <b className="font-bold">{weekdayName(slot.weekday, lang)}</b> {wallTime(slot.start_time_local, lang)}
                <span className="text-slate-500"> ({minutesText(slot.duration_minutes, lang)})</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
