"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { useReminderError } from "@/components/lesson-reminders/group-assignment";
import { AssignCard } from "@/components/settings/lesson-reminders-manager";
import { useDeskError, useSince } from "@/components/whatsapp/desks/shared";
import { TrialGroupDialog } from "@/components/whatsapp/desks/trial-reminders";
import { academyTimeZone } from "@/lib/academy-clock";
import { updateLessonReminderSettings, type LessonReminderChoices, type ReminderAudience, type ReminderChannel } from "@/lib/lesson-reminders-api";
import {
  getComingTrials,
  runAgentNow,
  runWatchNow,
  updateDesk,
  type AgentMode,
  type ComingTrial,
  type Desk,
  type DesksHome,
  type DeskState,
  type JobInput,
  type JobState,
  type DeskAgentState,
  type TargetSettings,
  type TrialReminders,
} from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import { AgentLog } from "./agent-log";
import css from "./hub.module.css";
import { Field, Ticks, useDateLocale, type HubData } from "./pieces";

type Save = (values: Omit<JobInput, "on">) => Promise<void>;

/** The choices offered for a number, with the saved one among them, smallest first. */
const choices = (offered: number[], saved: number | undefined, bounds?: [number, number]): number[] =>
  [...new Set([...offered, ...(saved !== undefined ? [saved] : [])])].filter((n) => !bounds || n === saved || (n >= bounds[0] && n <= bounds[1])).sort((a, b) => a - b);

/**
 * A job's form: its fields, what went wrong, and the save button. `run` does the saving and
 * throws what the API refused; the words for it come from `explain`.
 */
function JobForm({
  children,
  dirty,
  label,
  invalid,
  run,
  explain,
  extra,
  testId,
}: {
  children: ReactNode;
  dirty: boolean;
  label?: string;
  /** Why it cannot be saved as it stands. */
  invalid?: string;
  run: () => Promise<void>;
  explain?: (err: unknown) => string;
  extra?: ReactNode;
  testId: string;
}) {
  const d = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = () => {
    setBusy(true);
    setError("");
    void run()
      .catch((err: unknown) => setError((explain ?? errorText)(err)))
      .finally(() => setBusy(false));
  };

  return (
    <div className={css.form} data-testid={testId}>
      {children}
      {(invalid || error) && (
        <p className={css.err} role="alert">
          {invalid || error}
        </p>
      )}
      <div className={css.formEnd}>
        {extra}
        <button type="button" className={cn(css.btn, css.main)} disabled={busy || !dirty || Boolean(invalid)} onClick={save} data-testid={`${testId}-save`}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {label ?? d("save")}
        </button>
      </div>
    </div>
  );
}

/** "ساعة", "ساعتين", "نصف ساعة", "15 دقيقة". */
function useSpan(): (minutes: number) => string {
  const t = useTranslations("whatsappHub");
  return (minutes) => (minutes >= 60 && minutes % 60 === 0 ? t("span.hours", { n: minutes / 60 }) : t("span.minutes", { n: minutes }));
}

export function LateForm({ state, allDay, save }: { state: JobState; allDay: boolean; save: Save }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const span = useSpan();
  const saved = { reply: state.reply_minutes ?? 15, escalate: state.escalate_minutes ?? 45 };
  const [draft, setDraft] = useState(saved);
  return (
    <JobForm
      testId="hub-form-late"
      dirty={draft.reply !== saved.reply || draft.escalate !== saved.escalate}
      invalid={draft.escalate <= draft.reply ? d("reading.escalateAfter") : undefined}
      run={() => save({ reply_minutes: draft.reply, escalate_minutes: draft.escalate })}
    >
      <Field label={t("form.firstAlert")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.reply} onChange={(e) => setDraft({ ...draft, reply: Number(e.target.value) })}>
            {choices([5, 10, 15, 30], saved.reply).map((n) => (
              <option key={n} value={n}>
                {span(n)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={t("form.secondAlert")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.escalate} onChange={(e) => setDraft({ ...draft, escalate: Number(e.target.value) })}>
            {choices([30, 45, 60, 120], saved.escalate).map((n) => (
              <option key={n} value={n}>
                {span(n)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <p className={cn(css.hint, css.wide)}>{t(allDay ? "form.lateHintAllDay" : "form.lateHint")}</p>
    </JobForm>
  );
}

export function FollowupsForm({ state, save }: { state: JobState; save: Save }) {
  const t = useTranslations("whatsappHub");
  const saved = state.times ?? [];
  // Two hours a day as the page shows them; an academy that had set more keeps them all.
  const [times, setTimes] = useState<string[]>(() => (saved.length >= 2 ? saved : [saved[0] ?? "12:00", ""]));
  const kept = times.filter((x) => x !== "");
  return (
    <JobForm
      testId="hub-form-followups"
      dirty={JSON.stringify([...new Set(kept)].sort()) !== JSON.stringify([...saved].sort())}
      invalid={kept.length === 0 ? t("form.oneTime") : undefined}
      run={() => save({ times: kept })}
    >
      {times.map((time, i) => (
        <Field key={i} label={t("form.time", { n: i + 1 })}>
          {(id) => <input id={id} type="time" dir="ltr" className={css.inp} value={time} onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))} />}
        </Field>
      ))}
      <p className={cn(css.hint, css.wide)}>{t("form.followupsHint")}</p>
    </JobForm>
  );
}

/** A job that is a set of staff alerts: lessons nobody marked, money, trial results. */
export function AlertsForm({ job, state, timings, save }: { job: "marks" | "money" | "trials"; state: JobState; timings: DesksHome["timings"]; save: Save }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const span = useSpan();
  const offered = state.choices ?? [];
  const saved = {
    events: state.on ? (state.events ?? []) : offered,
    not_marked_after_minutes: state.not_marked_after_minutes ?? 15,
    report_overdue_hours: state.report_overdue_hours ?? 2,
    payment_reminder_days: state.payment_reminder_days ?? 2,
  };
  const [draft, setDraft] = useState(saved);
  const has = (...events: string[]) => events.some((e) => draft.events.includes(e));
  const number = (key: keyof TargetSettings, label: string, offeredNumbers: number[], show: (n: number) => string) => (
    <Field label={label}>
      {(id) => (
        <select id={id} className={css.inp} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })} data-testid={`hub-timing-${key}`}>
          {choices(offeredNumbers, saved[key], timings[key]).map((n) => (
            <option key={n} value={n}>
              {show(n)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  return (
    <JobForm
      testId={`hub-form-${job}`}
      dirty={!state.on || JSON.stringify(draft) !== JSON.stringify(saved)}
      label={state.on ? undefined : t("form.saveAndOn")}
      invalid={draft.events.length === 0 ? t("form.oneAlert") : undefined}
      run={() =>
        save({
          // In the order the desk lists them, whatever order they were ticked in.
          events: offered.filter((e) => draft.events.includes(e)),
          not_marked_after_minutes: draft.not_marked_after_minutes,
          report_overdue_hours: draft.report_overdue_hours,
          payment_reminder_days: draft.payment_reminder_days,
        })
      }
    >
      <Ticks label={t(`form.tells.${job}`)} options={offered.map((e) => ({ value: e, label: d(`events.${e}.label`) }))} value={draft.events} onChange={(events) => setDraft({ ...draft, events })} />
      {has("SESSION_NOT_MARKED", "GROUP_LESSON_NOT_MARKED", "TRIAL_NOT_MARKED") &&
        number("not_marked_after_minutes", t(job === "trials" ? "form.trialNotMarkedAfter" : "form.notMarkedAfter"), [15, 30, 60], span)}
      {has("REPORT_OVERDUE") && number("report_overdue_hours", t("form.reportAfter"), [2, 3, 6, 12], (n) => t("span.hours", { n }))}
      {has("PAYMENT_OVERDUE") && number("payment_reminder_days", t("form.remindEvery"), [2, 3, 7], (n) => t("span.days", { n }))}
    </JobForm>
  );
}

export function ClaimsForm({ state, save }: { state: JobState; save: Save }) {
  const d = useTranslations("whatsappDesks");
  const saved = state.mode ?? "AUTO";
  const [mode, setMode] = useState(saved);
  return (
    <JobForm testId="hub-form-claims" dirty={mode !== saved} run={() => save({ mode })}>
      <Field label={d("payments.mode.label")} wide>
        {(id) => (
          <select id={id} className={css.inp} value={mode} onChange={(e) => setMode(e.target.value as "AUTO" | "ASK")}>
            <option value="AUTO">{d("payments.mode.AUTO")}</option>
            <option value="ASK">{d("payments.mode.ASK")}</option>
          </select>
        )}
      </Field>
      <p className={cn(css.hint, css.wide)}>{d("payments.rule")}</p>
      {state.hears.length === 0 && <p className={css.note}>{d("payments.nobodyHears")}</p>}
    </JobForm>
  );
}

/** A section's group that was chosen on the sales page and is not among this desk's own. */
const ELSEWHERE = "elsewhere";

type AgentDraft = Pick<DeskAgentState, "mode" | "acts" | "every_minutes" | "group_id" | "per_day" | "per_person_daily" | "instructions"> & {
  /** Each sales section's group; "" = the main one. */
  sections: Record<string, string>;
};
const agentDraft = (a: DeskAgentState): AgentDraft => ({
  mode: a.mode,
  acts: a.acts,
  every_minutes: a.every_minutes,
  group_id: a.group_id,
  per_day: a.per_day,
  per_person_daily: a.per_person_daily,
  instructions: a.instructions,
  sections: Object.fromEntries((a.sections ?? []).map((s) => [s.code, s.group_id ?? (s.group_name ? ELSEWHERE : "")])),
});

/** The words that name the desk, for each desk's assistant. The sales desk's are the ones it always had. */
export function useAgentWords(desk: Desk) {
  const d = useTranslations("whatsappDesks");
  if (desk === "SALES") {
    return { title: d("agent.title"), never: d("agent.never"), addGroupFirst: d("agent.addGroupFirst"), liveHint: d("agent.mode.liveHint"), noNumber: d("agent.blocked.NO_NUMBER") };
  }
  const own = (key: "title" | "never" | "addGroupFirst" | "liveHint" | "noNumber") => d(`agent.forDesk.${desk}.${key}`);
  return { title: own("title"), never: own("never"), addGroupFirst: own("addGroupFirst"), liveHint: own("liveHint"), noNumber: own("noNumber") };
}

/**
 * A desk's assistant: trial run or live, how often, which group, its limits, the owner's
 * instructions, and what it did or would have done.
 */
export function AgentForm({ desk, data }: { desk: DeskState; data: HubData }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const since = useSince();
  const span = useSpan();
  const errorText = useDeskError();
  const words = useAgentWords(desk.desk);
  const saved = desk.agent as DeskAgentState;
  const [draft, setDraft] = useState<AgentDraft>(() => agentDraft(saved));
  const [asking, setAsking] = useState(false);
  const set = <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => setDraft((x) => ({ ...x, [key]: value }));
  const groups = desk.targets.filter((x) => x.type === "group");
  // Who hears privately of something urgent nobody acted on: whoever chose to, and is a person.
  const owners = desk.targets.filter((x) => x.type === "person" && x.is_active && x.notices.includes("URGENT"));
  const dirty = JSON.stringify(draft) !== JSON.stringify(agentDraft(saved));
  const numbersOk =
    Number.isInteger(draft.per_day) && draft.per_day >= 1 && draft.per_day <= 100 && Number.isInteger(draft.per_person_daily) && draft.per_person_daily >= 1 && draft.per_person_daily <= 30;

  const save = async () => {
    const { instructions, sections, ...rest } = draft;
    const before = agentDraft(saved).sections;
    const moved = Object.keys(sections).filter((code) => sections[code] !== before[code]);
    // The instructions and the sections' groups travel only when they were edited.
    await updateDesk(desk.desk, {
      send_line_id: desk.send_line_id,
      agent: {
        enabled: saved.enabled,
        ...rest,
        ...(instructions !== saved.instructions ? { instructions } : {}),
        ...(moved.length > 0 ? { sections: moved.map((code) => ({ code, group_id: sections[code] || null })) } : {}),
      },
    });
    await data.refresh();
    data.say(d("agent.saved"));
  };

  const lookNow = () => {
    setAsking(true);
    void runAgentNow(desk.desk)
      .then(async () => {
        await data.refresh();
        data.say(d("agent.runAsked"));
      })
      .catch((err: unknown) => data.say(errorText(err)))
      .finally(() => setAsking(false));
  };

  return (
    <JobForm
      testId="hub-form-agent"
      dirty={dirty}
      invalid={numbersOk ? undefined : t("form.agentLimits")}
      run={save}
      extra={
        <>
          <span className={css.hint}>
            {saved.last_run === null || saved.last_run.at === null ? d("agent.neverRan") : d(`agent.lastRun.${saved.last_run.status}`, { time: since(saved.last_run.at) })}
            {saved.last_run?.summary && ` — ${saved.last_run.summary}`}
          </span>
          {saved.enabled && (
            <button type="button" className={css.btn} disabled={asking || dirty || saved.run_requested} onClick={lookNow} data-testid="hub-agent-run">
              {saved.run_requested ? d("agent.runWaiting") : d("agent.runNow")}
            </button>
          )}
        </>
      }
    >
      {saved.blocked && draft.mode === "LIVE" && <p className={css.note}>{saved.blocked === "NO_NUMBER" ? words.noNumber : d("agent.blocked.NO_GROUP")}</p>}
      {saved.enabled && draft.group_id === null && !(saved.blocked && draft.mode === "LIVE") && (
        <p className={css.note} data-testid="hub-agent-deaf">
          {d("agent.deaf")}
        </p>
      )}
      <Field label={d("agent.mode.label")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.mode} onChange={(e) => set("mode", e.target.value as AgentMode)} data-testid="hub-agent-mode">
            <option value="DRY">{d("agent.mode.DRY")}</option>
            <option value="LIVE">{d("agent.mode.LIVE")}</option>
          </select>
        )}
      </Field>
      <Field label={d("agent.every")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.every_minutes} onChange={(e) => set("every_minutes", Number(e.target.value))}>
            {saved.every_choices.map((n) => (
              <option key={n} value={n}>
                {span(n)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={d("agent.group")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.group_id ?? ""} onChange={(e) => set("group_id", e.target.value || null)}>
            <option value="">{d("agent.noGroup")}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label ?? g.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      {(saved.sections ?? []).map((s) => (
        <Field key={s.code} label={d("agent.sectionGroup", { section: s.name })}>
          {(id) => (
            <select
              id={id}
              className={css.inp}
              value={draft.sections[s.code] ?? ""}
              onChange={(e) => set("sections", { ...draft.sections, [s.code]: e.target.value })}
              data-testid={`hub-agent-section-${s.code}`}
            >
              <option value="">{d("agent.sameGroup")}</option>
              {s.group_id === null && s.group_name && <option value={ELSEWHERE}>{s.group_name}</option>}
              {groups
                .filter((g) => g.id !== draft.group_id || g.id === draft.sections[s.code])
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label ?? g.name}
                  </option>
                ))}
            </select>
          )}
        </Field>
      ))}
      {(saved.sections ?? []).length > 0 && <p className={cn(css.hint, css.wide)}>{d("agent.sectionsHint")}</p>}
      <Field label={d("agent.perDay")}>
        {(id) => (
          <input id={id} type="number" inputMode="numeric" dir="ltr" min={1} max={100} className={css.inp} value={Number.isNaN(draft.per_day) ? "" : draft.per_day} onChange={(e) => set("per_day", e.target.valueAsNumber)} />
        )}
      </Field>
      <Field label={d("agent.perPerson")}>
        {(id) => (
          <input
            id={id}
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={1}
            max={30}
            className={css.inp}
            value={Number.isNaN(draft.per_person_daily) ? "" : draft.per_person_daily}
            onChange={(e) => set("per_person_daily", e.target.valueAsNumber)}
          />
        )}
      </Field>
      <div className={css.wide}>
        {desk.desk === "SALES" && (
          <div className={css.ticks}>
            <label>
              <input type="checkbox" className={css.box} checked={draft.acts} onChange={(e) => set("acts", e.target.checked)} />
              {d("agent.acts")}
            </label>
            <p className={css.hint}>{d("agent.actsHint")}</p>
          </div>
        )}
        <p className={css.hint}>{draft.mode === "DRY" ? d("agent.mode.dryHint") : words.liveHint}</p>
        {desk.desk === "SALES" && (
          <p className={css.hint} data-testid="hub-agent-urgent">
            {d("agent.urgentHint")}{" "}
            {owners.length > 0 ? d("agent.urgentOwner", { names: owners.map((x) => x.label ?? x.name).join("، ") }) : d("agent.urgentNobody")}
          </p>
        )}
      </div>
      {groups.length === 0 && <p className={css.note}>{words.addGroupFirst}</p>}
      <Field label={t("form.agentInstructions")} wide>
        {(id) => <textarea id={id} className={css.inp} value={draft.instructions} maxLength={6000} onChange={(e) => set("instructions", e.target.value)} data-testid="hub-agent-instructions" />}
      </Field>
      <div className={cn(css.wide, css.hint)}>
        {words.never}{" "}
        {draft.instructions.trim() !== saved.default_instructions.trim() && (
          <button type="button" className={cn(css.btn, css.plain)} onClick={() => set("instructions", saved.default_instructions)}>
            {d("agent.restoreDefault")}
          </button>
        )}
      </div>
      {(saved.enabled || saved.log.length > 0) && <AgentLog agent={saved} data={data} />}
    </JobForm>
  );
}

/** مراجعة المحادثات: how often, and the owner's own list of what to note. */
export function WatchForm({ desk, data, hasReaders }: { desk: DeskState; data: HubData; hasReaders: boolean }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const since = useSince();
  const span = useSpan();
  const errorText = useDeskError();
  const saved = desk.watch;
  const [draft, setDraft] = useState({ every_minutes: saved.every_minutes, instructions: saved.instructions });
  const [asking, setAsking] = useState(false);
  const dirty = draft.every_minutes !== saved.every_minutes || draft.instructions !== saved.instructions;

  const save = async () => {
    await updateDesk(desk.desk, {
      send_line_id: desk.send_line_id,
      watch: { enabled: saved.enabled, every_minutes: draft.every_minutes, ...(draft.instructions !== saved.instructions ? { instructions: draft.instructions } : {}) },
    });
    await data.refresh();
    data.say(d("watch.saved"));
  };

  const reviewNow = () => {
    setAsking(true);
    void runWatchNow(desk.desk)
      .then(async () => {
        await data.refresh();
        data.say(d("watch.runAsked"));
      })
      .catch((err: unknown) => data.say(errorText(err)))
      .finally(() => setAsking(false));
  };

  return (
    <JobForm
      testId="hub-form-watch"
      dirty={dirty}
      run={save}
      extra={
        <>
          <span className={css.hint}>
            {saved.last_run === null || saved.last_run.at === null
              ? d("watch.neverRan")
              : d(`watch.lastRun.${saved.last_run.status}`, { time: since(saved.last_run.at), chats: saved.last_run.chats, findings: saved.last_run.findings })}
          </span>
          {saved.enabled && (
            <button type="button" className={css.btn} disabled={asking || dirty || saved.run_requested} onClick={reviewNow} data-testid="hub-watch-run">
              {saved.run_requested ? d("watch.runWaiting") : d("watch.runNow")}
            </button>
          )}
        </>
      }
    >
      {!hasReaders && <p className={css.note}>{d("watch.noReaders")}</p>}
      <Field label={d("watch.every")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.every_minutes} onChange={(e) => setDraft({ ...draft, every_minutes: Number(e.target.value) })} data-testid="hub-watch-every">
            {saved.every_choices.map((n) => (
              <option key={n} value={n}>
                {span(n)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={t("form.watchInstructions")} wide>
        {(id) => <textarea id={id} className={css.inp} value={draft.instructions} maxLength={6000} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} data-testid="hub-watch-instructions" />}
      </Field>
      {draft.instructions.trim() !== saved.default_instructions.trim() && (
        <div className={css.wide}>
          <button type="button" className={cn(css.btn, css.plain)} onClick={() => setDraft({ ...draft, instructions: saved.default_instructions })}>
            {d("watch.restoreDefault")}
          </button>
        </div>
      )}
    </JobForm>
  );
}

/** The trial lesson's reminders, and under them the coming trials with each one's own group. */
export function TrialForm({ desk, data }: { desk: DeskState; data: HubData }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const locale = useDateLocale();
  const saved = desk.trial as TrialReminders;
  const [draft, setDraft] = useState(saved);
  const [trials, setTrials] = useState<ComingTrial[] | null>(null);
  const [picking, setPicking] = useState<ComingTrial | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void getComingTrials()
      .then((r) => {
        if (live) setTrials(r.trials);
      })
      .catch(() => {
        if (live) setTrials([]);
      });
    return () => {
      live = false;
    };
  }, [reload]);

  const to = [...(draft.parent ? ["parent" as const] : []), ...(draft.teacher ? ["teacher" as const] : [])];
  const never = draft.lead_minutes === 0 && !draft.at_start;
  const when = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: academyTimeZone() });

  return (
    <>
      <JobForm
        testId="hub-form-trial"
        dirty={JSON.stringify(draft) !== JSON.stringify(saved)}
        invalid={never ? d("trial.never") : undefined}
        run={async () => {
          await updateDesk(desk.desk, { send_line_id: desk.send_line_id, trial: draft });
          await data.refresh();
          data.say(d("trial.saved"));
        }}
      >
        <Field label={d("trial.lead")}>
          {(id) => (
            <select id={id} className={css.inp} value={draft.lead_minutes} onChange={(e) => setDraft({ ...draft, lead_minutes: Number(e.target.value) })} data-testid="hub-trial-lead">
              {data.home.lead_choices.map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? d("trial.noLead") : d("trial.leadMinutes", { n: m })}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t("form.atStart")}>
          {(id) => (
            <select id={id} className={css.inp} value={draft.at_start ? "yes" : "no"} onChange={(e) => setDraft({ ...draft, at_start: e.target.value === "yes" })}>
              <option value="yes">{t("form.yes")}</option>
              <option value="no">{t("form.no")}</option>
            </select>
          )}
        </Field>
        <Ticks
          label={t("form.reaches")}
          options={[
            { value: "parent" as const, label: t("job.trial.parent") },
            { value: "teacher" as const, label: t("job.trial.teacher") },
          ]}
          value={to}
          onChange={(next) => setDraft({ ...draft, parent: next.includes("parent"), teacher: next.includes("teacher") })}
        />
        {to.length === 0 && <p className={css.note}>{d("trial.nobody")}</p>}
        <div className={css.wide}>
          <span className={css.lab}>{d("trial.coming", { n: trials?.length ?? 0 })}</span>
          {trials === null ? (
            <Loader2 className="text-primary size-5 animate-spin" aria-hidden />
          ) : trials.length === 0 ? (
            <p className={css.hint}>{d("trial.noneComing")}</p>
          ) : (
            <table className={cn(css.table, css.stack)} data-testid="hub-trials">
              <thead>
                <tr>
                  <th>{t("form.trial")}</th>
                  <th>{t("form.when")}</th>
                  <th>{t("form.group")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {trials.slice(0, 12).map((trial) => (
                  <tr key={trial.id}>
                    <td data-l={t("form.trial")}>
                      <b>{trial.student ?? d("trial.unnamed")}</b>
                      {trial.teacher && <small>{trial.teacher}</small>}
                    </td>
                    <td data-l={t("form.when")}>{when.format(new Date(trial.starts_at))}</td>
                    <td data-l={t("form.group")}>{trial.group_name ?? d("trial.private")}</td>
                    <td>
                      <button type="button" className={css.btn} onClick={() => setPicking(trial)}>
                        {d(trial.group_jid ? "trial.changeGroup" : "trial.pickGroup")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </JobForm>
      {picking && (
        <TrialGroupDialog
          trial={picking}
          sender={desk.send_line_id}
          onClose={() => setPicking(null)}
          onSaved={() => {
            setPicking(null);
            setReload((n) => n + 1);
            data.say(d("trial.groupSaved"));
          }}
        />
      )}
    </>
  );
}

const CHANNELS: ReminderChannel[] = ["GROUPS", "PRIVATE", "BOTH"];
const AUDIENCES: ReminderAudience[] = ["BOTH", "STUDENTS", "TEACHERS"];

/** The lesson reminders: how they travel, when, to whom, in which words, and each student's group. */
export function LessonsForm({ data }: { data: HubData }) {
  const t = useTranslations("whatsappHub");
  const r = useTranslations("settings.lessonReminders");
  const { can } = useAuth();
  const explain = useReminderError();
  const overview = data.reminders;
  const settings = overview?.settings;
  const [draft, setDraft] = useState<LessonReminderChoices | null>(() =>
    settings
      ? {
          lead_minutes: settings.lead_minutes,
          at_start: settings.at_start,
          language: settings.language,
          channel: settings.channel,
          audience: settings.audience,
          reminder_text: settings.reminder_text ?? null,
          starting_text: settings.starting_text ?? null,
        }
      : null,
  );
  if (!overview || !settings || !draft) return null;

  const same =
    draft.lead_minutes === settings.lead_minutes &&
    draft.at_start === settings.at_start &&
    draft.language === settings.language &&
    draft.channel === settings.channel &&
    draft.audience === settings.audience &&
    (draft.reminder_text ?? "") === (settings.reminder_text ?? "") &&
    (draft.starting_text ?? "") === (settings.starting_text ?? "");
  const set = (patch: Partial<LessonReminderChoices>) => setDraft({ ...draft, ...patch });
  const text = (value: string) => (value.trim() === "" ? null : value);

  return (
    <JobForm
      testId="hub-form-lessons"
      dirty={!same}
      invalid={draft.lead_minutes === 0 && !draft.at_start ? r("errors.no_timing") : undefined}
      explain={explain}
      run={async () => {
        await updateLessonReminderSettings(draft);
        await data.refresh();
        data.say(r("saved"));
      }}
    >
      <Field label={t("form.channel")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.channel} onChange={(e) => set({ channel: e.target.value as ReminderChannel })} data-testid="hub-lessons-channel">
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {r(`channel.${c}.title`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={r("lead")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.lead_minutes} onChange={(e) => set({ lead_minutes: Number(e.target.value) })}>
            {overview.lead_choices.map((m) => (
              <option key={m} value={m}>
                {m === 0 ? r("leadOff") : r("leadMinutes", { n: m })}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={t("form.atStart")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.at_start ? "yes" : "no"} onChange={(e) => set({ at_start: e.target.value === "yes" })}>
            <option value="yes">{t("form.yes")}</option>
            <option value="no">{t("form.no")}</option>
          </select>
        )}
      </Field>
      <Field label={t("form.reaches")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.audience} onChange={(e) => set({ audience: e.target.value as ReminderAudience })}>
            {AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {r(`audience.${a}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={r("language")}>
        {(id) => (
          <select id={id} className={css.inp} value={draft.language} onChange={(e) => set({ language: e.target.value as "ar" | "en" })}>
            <option value="ar">{r("arabic")}</option>
            <option value="en">{r("english")}</option>
          </select>
        )}
      </Field>
      <Field label={r("ownTextBefore")} wide>
        {(id) => <textarea id={id} className={css.inp} style={{ minHeight: 76 }} value={draft.reminder_text ?? ""} maxLength={600} placeholder={r("ownTextPlaceholder")} onChange={(e) => set({ reminder_text: text(e.target.value) })} />}
      </Field>
      <Field label={r("ownTextStart")} wide>
        {(id) => <textarea id={id} className={css.inp} style={{ minHeight: 76 }} value={draft.starting_text ?? ""} maxLength={600} placeholder={r("ownTextPlaceholder")} onChange={(e) => set({ starting_text: text(e.target.value) })} />}
      </Field>
      <p className={cn(css.hint, css.wide)}>{r("ownTextHint")}</p>
      {draft.channel !== "PRIVATE" && (
        <div className={css.wide} data-testid="hub-lessons-groups">
          <AssignCard
            connected={overview.whatsapp.state === "connected"}
            canEditStudents={can("student.update")}
            canEditTeachers={can("teacher.update")}
            canSeeTeachers={can("teacher.read")}
            canEditClasses={overview.assigned.classes !== null && can("group.manage")}
            onChanged={data.refresh}
          />
        </div>
      )}
    </JobForm>
  );
}
