"use client";

import type { PortalChild, PortalLesson, PortalProgressReport, PortalTermReport } from "@/lib/portal-api";
import { COPY, type Lang, dateText, num, plainDate, yearMonthText } from "../copy";
import { Avatar, DISPLAY, Empty, HUES, PageTitle, Pill, Ring, SectionTitle, STATUS_TONE, SURFACE, type ViewCtx } from "../ui";
import { ReportBody } from "./lessons";

/**
 * Reports: how each child attends, the term reports a centre published, the monthly reports the
 * academy approved, and what the teacher wrote after each lesson.
 */
export function ReportsPage({
  kids,
  progress,
  recent,
  ctx,
}: {
  kids: PortalChild[];
  progress: PortalProgressReport[];
  recent: PortalLesson[];
  ctx: ViewCtx;
}) {
  const { lang, tz } = ctx;
  const t = COPY[lang];
  const lessonReports = recent.filter((l) => (l.report?.length ?? 0) > 0 || l.topic || l.homework);
  const termReports = kids.flatMap((c) => (c.term_reports ?? []).map((report) => ({ child: c, report })));
  const counted = kids.filter((c) => c.attendance.rate !== null);
  const nothing = counted.length === 0 && termReports.length === 0 && progress.length === 0 && lessonReports.length === 0;

  return (
    <div>
      <PageTitle>{t.nav.reports}</PageTitle>
      {nothing ? (
        <Empty>{t.noReports}</Empty>
      ) : (
        <div className="space-y-7">
          {counted.length > 0 && (
            <section data-testid="parent-attendance">
              <SectionTitle>
                {t.groups.attendance} <span className="text-xs font-medium text-slate-400">{t.groups.attendanceWindow}</span>
              </SectionTitle>
              <ul className={`${SURFACE} divide-y divide-slate-100`}>
                {counted.map((c) => (
                  <li key={c.id} className="flex items-center gap-4 px-4 py-3.5">
                    <Ring rate={c.attendance.rate ?? 0} label={t.attendanceRate} lang={lang} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-bold text-[#12233d]">{c.name}</p>
                      <p className="mt-0.5 text-sm text-slate-600">
                        {t.attended} <b className="font-bold text-emerald-700 tabular-nums">{num(c.attendance.attended, lang)}</b>
                        {t.comma}
                        {t.absent}{" "}
                        <b className={`font-bold tabular-nums ${c.attendance.absent > 0 ? "text-rose-700" : "text-slate-700"}`}>{num(c.attendance.absent, lang)}</b>
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {termReports.length > 0 && (
            <section data-testid="parent-term-reports">
              <SectionTitle count={termReports.length}>{t.termReports.title}</SectionTitle>
              <div className="space-y-3">
                {termReports.map(({ child, report }) => (
                  <TermReportCard key={`${child.id}-${report.group_id}`} child={child} report={report} ctx={ctx} />
                ))}
              </div>
            </section>
          )}

          {progress.length > 0 && (
            <section>
              <SectionTitle count={progress.length}>{t.monthlyReports}</SectionTitle>
              <div className="space-y-3">
                {progress.map((r) => {
                  const name = ctx.nameOf.get(r.child_id) ?? "";
                  return (
                    <article key={r.id} className={`${SURFACE} overflow-hidden`} data-testid="parent-progress-report">
                      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
                        <Avatar name={name} hue={ctx.hueOf.get(r.child_id) ?? HUES[0]} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-[#12233d]">{name}</p>
                          <p className="truncate text-xs text-slate-500">{[yearMonthText(r.month, lang), r.teacher].filter(Boolean).join(t.comma)}</p>
                        </div>
                      </div>
                      <div className="px-4 py-3.5">
                        <h3 className="text-[15px] font-bold text-[#12233d]">{r.title}</h3>
                        <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-slate-700">{r.body}</p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {lessonReports.length > 0 && (
            <section>
              <SectionTitle count={lessonReports.length}>{t.lessonReports}</SectionTitle>
              <div className="space-y-3">
                {lessonReports.map((l) => (
                  <article key={`${l.kind}-${l.id}`} className={`${SURFACE} p-4`} data-testid="parent-lesson-report">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#12233d]">
                          {[ctx.showChild ? ctx.nameOf.get(l.child_id) : null, dateText(l.starts_at, tz, lang)].filter(Boolean).join(t.comma)}
                        </p>
                        <p className="truncate text-xs text-slate-500">{[l.kind === "GROUP" ? l.group_name : null, l.teacher].filter(Boolean).join(t.comma)}</p>
                      </div>
                      <Pill tone={STATUS_TONE[l.status]}>{t.status[l.status]}</Pill>
                    </div>
                    <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2.5">
                      <ReportBody lesson={l} lang={lang} />
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

// ── A centre's term reports ─────────────────────────────────────────────────

/** The colour a percent reads in: under 50 a worry, 85 and up a win. */
function percentClass(p: number | null): string {
  if (p === null) return "text-slate-400";
  if (p < 50) return "text-rose-700";
  if (p >= 85) return "text-emerald-700";
  return "text-[#12233d]";
}

function percentText(p: number | null, lang: Lang): string {
  return p === null ? "—" : `${num(p, lang)}%`;
}

/** One published term report: the group and period, attendance, the grades table, the total, the teacher's word. */
function TermReportCard({ child, report, ctx }: { child: PortalChild; report: PortalTermReport; ctx: ViewCtx }) {
  const { lang } = ctx;
  const t = COPY[lang].termReports;
  const hue = ctx.hueOf.get(child.id) ?? HUES[0];
  const meta = [report.group_name, report.level ? COPY[lang].groups.level(report.level, ctx.word) : null, report.teacher_name ? COPY[lang].groups.teacher(report.teacher_name) : null]
    .filter(Boolean)
    .join(COPY[lang].comma);
  const att = report.attendance;

  return (
    <article className={`${SURFACE} overflow-hidden`} data-testid="parent-term-report">
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
        <Avatar name={child.name} hue={hue} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-bold text-[#12233d]">{t.childReports(child.name)}</h3>
          <p className="truncate text-xs text-slate-500">{meta}</p>
          <p className="text-[11px] text-slate-400 tabular-nums">{t.period(plainDate(report.period.from, lang, true), plainDate(report.period.to, lang, true))}</p>
        </div>
        {report.overall_grade && (
          <div className="shrink-0 rounded-xl bg-[#b8862b]/10 px-3 py-1.5 text-center" data-testid="parent-overall-grade">
            <p className="text-[10px] font-bold text-[#8a5a12]">{t.overallGrade}</p>
            <p className={`${DISPLAY} text-base text-[#12233d]`}>{report.overall_grade}</p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-[auto_minmax(0,1fr)]">
        <section data-testid="parent-report-attendance">
          <p className="text-xs font-bold text-slate-700">
            {t.attendance} <span className="font-normal text-slate-400">{t.lessonsHeld(num(att.lessons_held, lang))}</span>
          </p>
          {att.rate === null ? (
            <p className="mt-2 text-xs text-slate-500">{t.noAttendance}</p>
          ) : (
            <div className="mt-2 flex items-center gap-4">
              <Ring rate={att.rate} label={COPY[lang].attendanceRate} lang={lang} />
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                {(["PRESENT", "LATE", "ABSENT", "EXCUSED"] as const).map((mark) => {
                  const count = att[mark.toLowerCase() as "present" | "late" | "absent" | "excused"];
                  return (
                    <div key={mark} className="flex items-baseline justify-between gap-2">
                      <dt className="text-slate-500">{COPY[lang].groups.marks[mark]}</dt>
                      <dd className={`font-bold tabular-nums ${mark === "ABSENT" && count > 0 ? "text-rose-700" : "text-slate-800"}`}>{num(count, lang)}</dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          )}
        </section>

        <section className="min-w-0" data-testid="parent-report-grades">
          <p className="text-xs font-bold text-slate-700">{t.grades}</p>
          {report.grades.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">{t.noGrades}</p>
          ) : (
            <table className="mt-2 w-full text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="pb-1 text-start font-bold">{t.assessment}</th>
                  <th className="pb-1 text-end font-bold">{t.score}</th>
                  <th className="pb-1 text-end font-bold">{t.percent}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.grades.map((g, i) => (
                  <tr key={`${g.title}-${i}`}>
                    <td className="py-1.5">
                      <p className="font-medium text-slate-800">{g.title}</p>
                      <p className="text-[11px] text-slate-400">{t.kinds[g.kind] ?? g.kind}</p>
                    </td>
                    <td className="py-1.5 text-end tabular-nums">
                      {g.absent ? (
                        <span className="text-rose-700">{t.absent}</span>
                      ) : g.score === null ? (
                        <span className="text-slate-400">{t.notGraded}</span>
                      ) : (
                        <>
                          {num(g.score, lang)} <span className="text-slate-400">/ {num(g.max_score, lang)}</span>
                        </>
                      )}
                    </td>
                    <td className={`py-1.5 text-end font-bold tabular-nums ${percentClass(g.percent)}`}>{percentText(g.percent, lang)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200">
                  <td className="pt-2 font-bold text-[#12233d]">{t.total}</td>
                  <td className={`pt-2 text-end text-sm font-bold tabular-nums ${percentClass(report.total.weighted_percent)}`} colSpan={2} data-testid="parent-report-total">
                    {percentText(report.total.weighted_percent, lang)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </section>
      </div>

      {report.comment && (
        <section className="border-t border-slate-100 px-4 py-3" data-testid="parent-report-comment">
          <p className="text-xs font-bold text-slate-700">{t.comment}</p>
          <p className="mt-1 text-sm whitespace-pre-line text-slate-800">{report.comment}</p>
        </section>
      )}
      <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400">{t.publishedOn(plainDate(report.published_at.slice(0, 10), lang, true))}</p>
    </article>
  );
}
