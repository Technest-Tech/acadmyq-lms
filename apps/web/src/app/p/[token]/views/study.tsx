"use client";

import { CalendarDays, CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { useState } from "react";
import type { PortalHomework, PortalHomeworkStatus, PortalLesson, PortalMaterial } from "@/lib/portal-api";
import { COPY, type Lang, dayKey, plainDate, shortDate } from "../copy";
import { Attachments, ChildTag, Empty, Meter, PageTitle, Pill, SectionTitle, Segmented, SURFACE, type ViewCtx } from "../ui";

type View = "homework" | "materials";

const RESULT_TONE: Record<Exclude<PortalHomeworkStatus, "ASSIGNED">, string> = {
  DONE: "bg-emerald-50 text-emerald-800",
  PARTIAL: "bg-amber-50 text-amber-900",
  NOT_DONE: "bg-rose-50 text-rose-800",
};

const RESULT_ICON = { DONE: CheckCircle2, PARTIAL: CircleDashed, NOT_DONE: XCircle } as const;

/** Homework and study material: what is waiting (soonest first), what the teacher checked, and the files to study from. */
export function StudyPage({
  homework,
  materials,
  recent,
  ctx,
}: {
  homework: PortalHomework[];
  materials: PortalMaterial[];
  /** The lessons taken — a group lesson's sheet may carry the homework the teacher said in class. */
  recent: PortalLesson[];
  ctx: ViewCtx;
}) {
  const { lang } = ctx;
  const t = COPY[lang];
  const [view, setView] = useState<View>("homework");

  const open = homework.filter((h) => h.status === "ASSIGNED");
  const checked = homework.filter((h) => h.status !== "ASSIGNED");
  const done = checked.filter((h) => h.status === "DONE" || h.status === "PARTIAL").length;
  const fromLessons = recent.filter((l) => !!l.homework).slice(0, 6);

  return (
    <div>
      <PageTitle note={t.study.note}>{t.study.title}</PageTitle>
      <Segmented
        label={t.study.title}
        value={view}
        onChange={setView}
        options={[
          { key: "homework", label: t.nav.homework, count: open.length },
          { key: "materials", label: t.study.materials, count: materials.length },
        ]}
      />

      {view === "homework" ? (
        <div className="space-y-7">
          {checked.length > 0 && (
            <div className={`${SURFACE} px-4 py-3.5`}>
              <Meter
                testId="parent-homework-progress"
                label={t.study.progress}
                value={done}
                max={checked.length}
                text={t.home.homeworkDone(done, checked.length)}
                tone="good"
              />
            </div>
          )}

          <section>
            <SectionTitle count={open.length}>{t.study.open}</SectionTitle>
            {open.length === 0 ? (
              <Empty>{homework.length === 0 && fromLessons.length === 0 ? t.study.noHomework : t.study.noOpen}</Empty>
            ) : (
              <ul className="space-y-3">
                {open.map((h) => (
                  <HomeworkCard key={`${h.id}-${h.child_id}`} item={h} ctx={ctx} />
                ))}
              </ul>
            )}
          </section>

          {fromLessons.length > 0 && (
            <section data-testid="parent-lesson-homework">
              <SectionTitle>{t.study.fromLessons}</SectionTitle>
              <ul className={`${SURFACE} divide-y divide-slate-100`}>
                {fromLessons.map((l) => (
                  <li key={`${l.kind}-${l.id}`} className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                      <ChildTag childId={l.child_id} ctx={ctx} />
                      <span className="text-xs text-slate-500">
                        {[l.group_name, shortDate(l.starts_at, ctx.tz, lang)].filter(Boolean).join(t.comma)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm whitespace-pre-line text-slate-800">{l.homework}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {checked.length > 0 && (
            <section>
              <SectionTitle count={checked.length}>{t.study.checked}</SectionTitle>
              <ul className="space-y-3">
                {checked.map((h) => (
                  <HomeworkCard key={`${h.id}-${h.child_id}`} item={h} ctx={ctx} />
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : materials.length === 0 ? (
        <Empty>{t.study.noMaterials}</Empty>
      ) : (
        <ul className="space-y-3">
          {materials.map((m) => (
            <li key={`${m.id}-${m.child_id}`} className={`${SURFACE} px-4 py-3.5`} data-testid="parent-material">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <ChildTag childId={m.child_id} ctx={ctx} />
                <span className="text-xs text-slate-500">{[m.group_name, m.teacher, shortDate(m.given_at, ctx.tz, lang)].filter(Boolean).join(t.comma)}</span>
              </div>
              <h3 className="mt-1 text-[15px] font-bold text-[#12233d]">{m.title}</h3>
              {m.body && <p className="mt-1 text-sm leading-relaxed whitespace-pre-line text-slate-700">{m.body}</p>}
              <Attachments id={m.id} file={m.file} link={m.link_url} ctx={ctx} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Due today" / "Due tomorrow" / "Late — was due 3 June" / "Due 12 June": the one thing a parent checks first. */
function dueLabel(dueOn: string, ctx: ViewCtx): { text: string; late: boolean; soon: boolean } {
  const t = COPY[ctx.lang].study;
  const today = dayKey(ctx.now, ctx.tz);
  const tomorrow = dayKey(ctx.now + 86_400_000, ctx.tz);
  if (dueOn === today) return { text: t.dueToday, late: false, soon: true };
  if (dueOn === tomorrow) return { text: t.dueTomorrow, late: false, soon: true };
  if (dueOn < today) return { text: t.late(plainDate(dueOn, ctx.lang)), late: true, soon: false };
  return { text: t.due(plainDate(dueOn, ctx.lang)), late: false, soon: false };
}

function HomeworkCard({ item, ctx }: { item: PortalHomework; ctx: ViewCtx }) {
  const lang: Lang = ctx.lang;
  const t = COPY[lang];
  const isOpen = item.status === "ASSIGNED";
  const due = item.due_on && isOpen ? dueLabel(item.due_on, ctx) : null;
  const ResultIcon = isOpen ? null : RESULT_ICON[item.status as Exclude<PortalHomeworkStatus, "ASSIGNED">];

  return (
    <li className={`${SURFACE} px-4 py-3.5 ${due?.late ? "ring-rose-300" : due?.soon ? "ring-[#b8862b]/60" : ""}`} data-testid="parent-homework">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <ChildTag childId={item.child_id} ctx={ctx} />
        {due && (
          <span className={`inline-flex items-center gap-1 text-xs font-bold ${due.late ? "text-rose-700" : due.soon ? "text-[#8a5a12]" : "text-slate-500"}`} data-testid="parent-homework-due">
            <CalendarDays className="size-3.5" aria-hidden />
            {due.text}
          </span>
        )}
        {!isOpen && ResultIcon && (
          <Pill tone={RESULT_TONE[item.status as Exclude<PortalHomeworkStatus, "ASSIGNED">]}>
            <ResultIcon className="me-1 size-3.5" aria-hidden />
            {t.study.result[item.status]}
          </Pill>
        )}
      </div>
      <h3 className="mt-1 text-[15px] font-bold text-[#12233d]">{item.title}</h3>
      {item.body && <p className="mt-1 text-sm leading-relaxed whitespace-pre-line text-slate-700">{item.body}</p>}
      <Attachments id={item.id} file={item.file} link={item.link_url} ctx={ctx} />
      {(item.teacher || item.group_name) && (
        <p className="mt-2.5 text-xs text-slate-500">
          {[item.group_name ? `${t.group} ${item.group_name}` : null, item.teacher ? t.groups.teacher(item.teacher) : null].filter(Boolean).join(t.comma)}
        </p>
      )}
    </li>
  );
}
