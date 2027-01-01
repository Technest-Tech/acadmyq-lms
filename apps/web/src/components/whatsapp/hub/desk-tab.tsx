"use client";

import { ArrowLeft, Eye, Plus, User, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { useReminderError } from "@/components/lesson-reminders/group-assignment";
import { useDeskError } from "@/components/whatsapp/desks/shared";
import { academyTimeZone } from "@/lib/academy-clock";
import { launchLessonReminders, stopLessonReminders } from "@/lib/lesson-reminders-api";
import { updateDesk, updateDeskJob, type DeskJob, type DeskState, type JobInput, type JobState, type SentRow } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import css from "./hub.module.css";
import { AgentForm, AlertsForm, ClaimsForm, FollowupsForm, LateForm, LessonsForm, TrialForm, useAgentWords, WatchForm } from "./job-forms";
import { ownLinked, Sw, Tag, useClock, useDateLocale, useWhen, type HubData } from "./pieces";

type Group = "ai" | "team" | "out";
const GROUPS: Group[] = ["ai", "team", "out"];

interface Job {
  id: string;
  group: Group;
  name: string;
  on: boolean;
  summary: string;
  /** Why it cannot be switched at all. */
  blocked?: string;
  toggle: (on: boolean) => Promise<unknown>;
  form?: () => ReactNode;
}

const STATUS_TONE: Partial<Record<SentRow["status"], "ok" | "bad">> = { READ: "ok", FAILED: "bad" };

/**
 * One desk: where its messages come from and go (read numbers → what Claude follows → who is
 * told), then everything it does as three lists of switches, then the last messages it sent.
 */
export function DeskTab({ desk, data }: { desk: DeskState; data: HubData }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const r = useTranslations("settings.lessonReminders");
  const locale = useLocale();
  const dates = useDateLocale();
  const when = useWhen();
  const clock = useClock();
  const errorText = useDeskError();
  const agentWords = useAgentWords(desk.desk);
  const reminderError = useReminderError();
  const { home, hub, reminders } = data;
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState("");

  const jobs = hub.jobs[desk.desk] ?? {};
  const readers = home.numbers.filter((n) => n.kind === "READ" && n.desk === desk.desk);
  // Payments has no number of its own: customers send their receipts to the sales and supervision
  // numbers, and a transfer is read off whichever read number it arrives on.
  const borrows = desk.desk === "PAYMENTS";
  const readFrom = borrows ? home.numbers.filter((n) => n.kind === "READ") : readers;
  const senders = home.numbers.filter((n) => n.kind === "SEND");
  const sender = senders.find((n) => n.id === desk.send_line_id) ?? null;
  const canSend = sender !== null ? sender.status === "CONNECTED" || ownLinked(home) : ownLinked(home);
  const noClaude = hub.claude.ready ? undefined : t("job.noClaude");
  const list = (items: string[]) => new Intl.ListFormat(locale, { type: "conjunction" }).format(items);
  const event = (e: string) => d(`events.${e}.label`);

  /** Save a job's choices; an alert job that is off has nowhere to keep them, so saving switches it on. */
  const saveJob = (job: DeskJob, turnsOn = false) => async (values: Omit<JobInput, "on">) => {
    await updateDeskJob(desk.desk, job, { on: turnsOn || (jobs[job]?.on ?? false), ...values });
    await data.refresh();
    data.say(t("job.saved"));
  };
  const switchJob = (job: DeskJob) => (on: boolean) => updateDeskJob(desk.desk, job, { on });

  const rows: Job[] = [];
  const hubJob = (job: DeskJob, group: Group, summary: (s: JobState) => string, form?: (s: JobState) => ReactNode) => {
    const state = jobs[job];
    if (!state) return;
    rows.push({ id: job, group, name: t(`job.${job}.name`), on: state.on, summary: summary(state), toggle: switchJob(job), form: form && (() => form(state)) });
  };
  const hears = (s: JobState) => (s.hears.length > 0 ? list(s.hears) : t("job.deskGroup"));

  // Claude in this desk
  if (desk.agent) {
    const a = desk.agent;
    // Switched on with no group chosen, a supervision or payments assistant hears nobody. Where the
    // desk has one team group, that is the one it is for.
    const teamGroups = desk.targets.filter((x) => x.type === "group" && x.is_active);
    const onlyGroup = desk.desk !== "SALES" && teamGroups.length === 1 ? (teamGroups[0]?.id ?? null) : null;
    rows.push({
      id: "agent",
      group: "ai",
      name: agentWords.title,
      on: a.enabled,
      blocked: noClaude,
      summary: t(a.mode === "DRY" ? "job.agent.dry" : desk.desk === "SALES" ? "job.agent.live" : "job.agent.liveTeam"),
      toggle: (on) =>
        updateDesk(desk.desk, {
          send_line_id: desk.send_line_id,
          agent: { enabled: on, mode: a.mode, acts: a.acts, every_minutes: a.every_minutes, group_id: a.group_id ?? (on ? onlyGroup : null), per_day: a.per_day, per_person_daily: a.per_person_daily },
        }),
      form: () => <AgentForm key={JSON.stringify([a.enabled, a.mode, a.every_minutes, a.group_id, a.per_day, a.per_person_daily, a.acts, a.instructions, a.sections])} desk={desk} data={data} />,
    });
  }
  hubJob("claims", "ai", (s) => t(s.mode === "ASK" ? "job.claims.ask" : "job.claims.auto"), (s) => <ClaimsForm key={s.mode} state={s} save={saveJob("claims")} />);
  rows.push({
    id: "watch",
    group: "ai",
    name: d("watch.title"),
    on: desk.watch.enabled,
    blocked: noClaude,
    summary: t("job.watch.summary", { n: desk.watch.every_minutes / 60 }),
    toggle: (on) => updateDesk(desk.desk, { send_line_id: desk.send_line_id, watch: { enabled: on, every_minutes: desk.watch.every_minutes } }),
    form: () => <WatchForm key={JSON.stringify([desk.watch.every_minutes, desk.watch.instructions])} desk={desk} data={data} hasReaders={readers.length > 0} />,
  });

  // To the team
  hubJob(
    "marks",
    "team",
    (s) => t("job.marks.summary", { minutes: s.not_marked_after_minutes ?? 0, hours: s.report_overdue_hours ?? 0 }),
    (s) => <AlertsForm key={JSON.stringify(s)} job="marks" state={s} timings={home.timings} save={saveJob("marks", true)} />,
  );
  hubJob(
    "money",
    "team",
    (s) => (s.events && s.events.length > 0 ? s.events.map(event).join("، ") : t("job.nothingChosen")),
    (s) => <AlertsForm key={JSON.stringify(s)} job="money" state={s} timings={home.timings} save={saveJob("money", true)} />,
  );
  hubJob(
    "late",
    "team",
    (s) => t("job.late.summary", { reply: s.reply_minutes ?? 0, escalate: s.escalate_minutes ?? 0, who: hears(s) }),
    (s) => <LateForm key={JSON.stringify(s)} state={s} allDay={data.home.reading.all_day ?? false} save={saveJob("late")} />,
  );
  hubJob(
    "followups",
    "team",
    (s) => t("job.followups.summary", { times: list((s.times ?? []).map(clock)) }),
    (s) => <FollowupsForm key={JSON.stringify(s)} state={s} save={saveJob("followups")} />,
  );
  hubJob(
    "trials",
    "team",
    (s) => (s.events && s.events.length > 0 ? s.events.map(event).join("، ") : t("job.nothingChosen")),
    (s) => <AlertsForm key={JSON.stringify(s)} job="trials" state={s} timings={home.timings} save={saveJob("trials", true)} />,
  );

  // To families and teachers
  if (desk.trial) {
    const trial = desk.trial;
    const to = [trial.parent && t("job.trial.parent"), trial.teacher && t("job.trial.teacher")].filter((x): x is string => Boolean(x));
    rows.push({
      id: "trial",
      group: "out",
      name: d("trial.title"),
      on: trial.enabled,
      summary: t("job.trial.summary", { lead: trial.lead_minutes, start: trial.at_start ? "yes" : "no", to: to.length > 0 ? list(to) : t("job.nobody") }),
      toggle: (on) => updateDesk(desk.desk, { send_line_id: desk.send_line_id, trial: { ...trial, enabled: on } }),
      form: () => <TrialForm key={JSON.stringify(trial)} desk={desk} data={data} />,
    });
  }
  if (desk.desk === "SUPERVISION" && reminders) {
    const s = reminders.settings;
    rows.push({
      id: "lessons",
      group: "out",
      name: t("job.lessons.name"),
      on: s.live,
      summary: t("job.lessons.summary", { channel: r(`channel.${s.channel}.title`), lead: s.lead_minutes, start: s.at_start ? "yes" : "no", to: r(`audience.${s.audience}`) }),
      toggle: (on) => (on ? launchLessonReminders() : stopLessonReminders()),
      form: () => <LessonsForm key={JSON.stringify(s)} data={data} />,
    });
  }
  hubJob("bills", "out", () => t("job.bills.summary"));

  const toggle = (job: Job, on: boolean) => {
    setBusy(job.id);
    void job
      .toggle(on)
      .then(async () => {
        await data.refresh();
        data.say(t(on ? "job.switchedOn" : "job.switchedOff", { name: job.name }));
      })
      .catch((err: unknown) => data.say(job.id === "lessons" ? reminderError(err) : errorText(err)))
      .finally(() => setBusy(""));
  };

  const chooseSender = (id: string) => {
    setBusy("sender");
    void updateDesk(desk.desk, { send_line_id: id || null })
      .then(async () => {
        await data.refresh();
        data.say(d("sender.saved"));
      })
      .catch((err: unknown) => data.say(errorText(err)))
      .finally(() => setBusy(""));
  };

  const active = desk.targets.filter((x) => x.is_active);
  const followed = rows.filter((j) => j.group === "ai" && j.on);
  const startsAt = (iso: string) => new Intl.DateTimeFormat(dates, { timeZone: academyTimeZone(), hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const sentTitle = (row: SentRow) => {
    const label = t.has(`log.kind.${row.kind}`) ? t(`log.kind.${row.kind}`) : d.has(`events.${row.kind}.label`) ? d(`events.${row.kind}.label`) : row.kind;
    return `${label}${row.starts_at ? ` ${startsAt(row.starts_at)}` : ""}${row.about ? ` · ${row.about}` : ""}`;
  };
  const sent = hub.log[desk.desk] ?? [];

  return (
    <div data-testid={`hub-desk-${desk.desk}`}>
      <section className={cn(css.card, css.route)} aria-label={t("route.label")}>
        <div>
          <h2>{t("route.reads")}</h2>
          <ul>
            {readFrom.length === 0 && <li>{t(borrows ? "route.noReadersPayments" : "route.noReaders")}</li>}
            {readFrom.map((n) => (
              <li key={n.id} data-testid={`hub-reader-${n.id}`}>
                <span className={cn(css.dot, n.status !== "CONNECTED" && css.bad)} />
                <div>
                  <b>{n.name}</b>
                  <small>
                    {borrows && n.kind === "READ" && n.desk !== desk.desk ? `${d(`desk.${n.desk}.title`)} · ` : ""}
                    {n.status === "CONNECTED" ? t("route.readOk") : d(`status.${n.status}`)}
                  </small>
                </div>
              </li>
            ))}
          </ul>
          {borrows ? (
            <p className={css.hint} data-testid="hub-readers-shared">
              {t("route.sharedReaders")}
            </p>
          ) : (
            <button type="button" className={cn(css.btn, css.plain)} onClick={() => data.addNumber("READ", desk.desk)} data-testid="hub-add-reader">
              <Plus className={css.ico} aria-hidden />
              {t("route.addReader")}
            </button>
          )}
        </div>
        <div>
          <span className={css.arr}>
            <ArrowLeft aria-hidden />
          </span>
          <h2>{t("route.claude")}</h2>
          <ul>
            {followed.length === 0 && (
              <li>
                <span className={cn(css.dot, css.off)} />
                {t("route.nothingOn")}
              </li>
            )}
            {followed.map((j) => (
              <li key={j.id}>
                <span className={css.dot} />
                <b>{j.name}</b>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <span className={css.arr}>
            <ArrowLeft aria-hidden />
          </span>
          <h2>{t("route.to")}</h2>
          <ul>
            {active.length === 0 && <li>{t("route.noTargets")}</li>}
            {active.slice(0, 4).map((x) => {
              const heard = [...x.events.map(event), ...x.notices.filter((n) => n !== "DAILY_REPORT").map((n) => d(`notices.${n}.label`))];
              return (
                <li key={x.id}>
                  {x.type === "group" ? <Users className={css.ico} aria-hidden /> : x.notices.includes("WATCH") ? <Eye className={css.ico} aria-hidden /> : <User className={css.ico} aria-hidden />}
                  <div>
                    <b>{x.label ?? x.name}</b>
                    <small>{heard.length > 0 ? `${heard.slice(0, 3).join("، ")}${heard.length > 3 ? "…" : ""}` : d("targets.hearsNothing")}</small>
                  </div>
                </li>
              );
            })}
            {active.length > 4 && <li className={css.hint}>{t("route.more", { n: active.length - 4 })}</li>}
          </ul>
          <button type="button" className={cn(css.btn, css.plain)} onClick={() => data.destinations(desk.desk)} data-testid="hub-edit-destinations">
            {t("route.edit")}
          </button>
        </div>
      </section>

      {GROUPS.map((group) => {
        const mine = rows.filter((j) => j.group === group);
        if (mine.length === 0) return null;
        return (
          <section key={group} className={cn(css.card, css.jobs, css.gap)} aria-label={t(`group.${group}.title`)}>
            <div className={css.head}>
              <h2>{t(`group.${group}.title`)}</h2>
              {group !== "out" ? (
                <p>{t(`group.${group}.sub`)}</p>
              ) : senders.length === 0 ? (
                <p>{canSend ? t("group.out.from", { name: d("numbers.own") }) : t("group.out.needsNumber")}</p>
              ) : (
                <p>
                  <label>
                    {t("group.out.fromLabel")}{" "}
                    <select className={css.inp} style={{ width: "auto", minHeight: 36, fontSize: 14, padding: "4px 10px" }} value={desk.send_line_id ?? ""} disabled={busy !== ""} onChange={(e) => chooseSender(e.target.value)} data-testid="hub-sender">
                      <option value="">{d("numbers.own")}</option>
                      {senders.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name}
                          {n.status !== "CONNECTED" ? ` — ${d("sender.notLinked")}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </p>
              )}
            </div>
            <ul>
              {mine.map((job) => {
                const expanded = open === job.id;
                return (
                  <li key={job.id} data-testid={`hub-job-${job.id}`}>
                    <div className={css.job}>
                      <Sw on={job.on} label={job.name} disabled={busy !== "" || (job.blocked !== undefined && !job.on)} onChange={(on) => toggle(job, on)} testId={`hub-switch-${job.id}`} />
                      <div>
                        <h3>{job.name}</h3>
                        <p data-testid={`hub-summary-${job.id}`}>{job.blocked ?? (job.on ? job.summary : t("job.off"))}</p>
                      </div>
                      {job.form ? (
                        <button type="button" className={cn(css.btn, css.plain)} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : job.id)} data-testid={`hub-edit-${job.id}`}>
                          {expanded ? t("job.close") : d("edit")}
                        </button>
                      ) : (
                        <span />
                      )}
                    </div>
                    {expanded && job.form?.()}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section className={css.card} aria-label={t("log.title")}>
        <div className={css.head}>
          <h2>{t("log.title")}</h2>
        </div>
        {sent.length === 0 ? (
          <div className={css.empty}>
            <b>{t("log.emptyTitle")}</b>
            {t("log.emptyBody")}
          </div>
        ) : (
          <ul className={css.log} data-testid="hub-log">
            {sent.map((row) => (
              <li key={`${row.kind}-${row.id}`}>
                <div>
                  <b>{sentTitle(row)}</b>
                  <small>
                    {t("log.to", { name: row.to })}
                    {row.at && (
                      <>
                        {" · "}
                        <span className={css.n}>{when(row.at)}</span>
                      </>
                    )}
                  </small>
                </div>
                <Tag tone={STATUS_TONE[row.status]}>{t(`log.status.${row.status}`)}</Tag>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
