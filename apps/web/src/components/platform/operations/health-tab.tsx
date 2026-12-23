"use client";

import { RefreshCw } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { errorMessage } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import { dismissFailedJob, getSystemHealth, getVideoHealth, retryFailedJob, type FailedJob, type HealthProblem, type ScheduledTask, type SystemHealth, type VideoHealth } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { formatRelativeTime } from "@/lib/time";
import { momentText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PfDetail, PfDialog, PfEmpty, PfPanel, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";
import { failedRunOf, SERVICE_TONE, SERVICES, serviceState, sortTasks, TASK_TONE, type ServiceKey } from "./rules";

/** «صحة النظام»: whether what every client runs on is running, each task that runs by itself, and the jobs that died. */
export function HealthTab() {
  const t = useTranslations("platform.operations.health");
  const tPanel = useTranslations("platform");
  const tHealth = useTranslations("adminHealth");
  const locale = useLocale();
  const toast = useToast();
  const { now, refresh } = usePlatformData();
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const [video, setVideo] = useState<VideoHealth | false | null>(null);
  const [service, setService] = useState<ServiceKey | null>(null);
  const [task, setTask] = useState<ScheduledTask | null>(null);
  const [dropping, setDropping] = useState<FailedJob | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const read = useCallback(async () => {
    try {
      setHealth(await getSystemHealth());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read, now]);
  // The old rooms answer slowly when they are off: the page does not wait for them.
  useEffect(() => {
    let alive = true;
    getVideoHealth()
      .then((answer) => alive && setVideo(answer))
      .catch(() => alive && setVideo(false));
    return () => {
      alive = false;
    };
  }, [now]);

  const n = (value: number) => formatNumber(value, locale);
  const ago = (iso: string | null) => (iso === null ? tHealth("never") : formatRelativeTime(iso, locale));
  const taskName = (name: string) => (tHealth.has(`task.${name}`) ? tHealth(`task.${name}`) : name);
  /** A job's class is worded by the task it does, when it is one of those that run by themselves. */
  const jobName = (job: FailedJob) => {
    const own = health?.tasks.find((one) => one.job !== null && one.job === job.job);
    return own === undefined ? (job.job ?? job.queue) : taskName(own.name);
  };
  const problemText = (problem: HealthProblem) => {
    const params = Object.fromEntries(Object.entries(problem.params).map(([key, value]) => [key, typeof value === "number" ? n(value) : String(value)]));
    if (typeof problem.params.task === "string") params.task = taskName(problem.params.task);
    return tHealth(`problem.${problem.code}`, params);
  };

  const runAgain = async (job: FailedJob) => {
    setBusy(job.id);
    try {
      await retryFailedJob(job.id);
      toast.success(tHealth("failed.retried"));
      setTask(null);
      await read();
      refresh();
    } catch (e) {
      toast.error(errorMessage(e, tHealth("failed.actionError")));
    } finally {
      setBusy(null);
    }
  };
  const again = (job: FailedJob) => (
    <button type="button" className="pf-btn" disabled={busy !== null} onClick={() => void runAgain(job)} data-testid={`retry-${job.id}`}>
      <RefreshCw size={16} aria-hidden />
      {t("again")}
    </button>
  );

  if (health === null) {
    return (
      <PfPanel title={t("services")}>
        <PfEmpty title={failed ? t("unread") : tPanel("loading")} />
      </PfPanel>
    );
  }

  /** What is behind a service's state, in facts: one line each. */
  const facts: Record<ServiceKey, [string, ReactNode][]> = {
    server: [
      [t("fact.version"), health.app.commit === null ? "—" : <span dir="ltr">{health.app.commit}</span>],
      [t("fact.deployed"), health.app.deployed_at === null ? "—" : momentText(health.app.deployed_at, locale)],
      [t("fact.checked"), ago(health.checked_at)],
    ],
    database: [[t("fact.checked"), ago(health.checked_at)]],
    gateway: [
      [t("fact.numbers"), health.gateway.sessions === null ? "—" : t("of", { used: n(health.gateway.sessions.connected), total: n(health.gateway.sessions.total) })],
      [t("fact.checked"), ago(health.checked_at)],
    ],
    storage: [
      [t("fact.where"), t(`where.${health.storage.kind}`)],
      [t("fact.checked"), ago(health.checked_at)],
    ],
    video: [
      [t("fact.rooms"), video !== null && video !== false && video.livekit.ok ? n(video.livekit.rooms ?? 0) : "—"],
      [t("fact.recordings"), video !== null && video !== false && video.egress.ok ? n(video.egress.active ?? 0) : "—"],
    ],
    scheduler: [
      [t("fact.beat"), ago(health.scheduler.heartbeat_at)],
      [t("fact.roll"), ago(health.scheduler.last_roll_at)],
    ],
    queue: [
      [t("fact.waiting"), n(health.queue.pending)],
      [t("fact.oldest"), health.queue.oldest_pending_age_seconds === null || health.queue.pending === 0 ? "—" : t("minutes", { n: n(Math.floor(health.queue.oldest_pending_age_seconds / 60)) })],
      [t("fact.failed"), n(health.queue.failed_total)],
      [t("fact.failedToday"), n(health.queue.failed_24h)],
    ],
  };
  const link: Partial<Record<ServiceKey, { href: string; label: string }>> = {
    gateway: { href: "/admin/products?tab=whatsapp&view=gateway", label: t("open.gateway") },
    storage: { href: "/admin/products?tab=courses&view=space&state=near", label: t("open.storage") },
    video: { href: "/admin/video", label: t("open.video") },
  };
  const tag = (key: ServiceKey) => {
    const state = serviceState(key, health, video);
    return state === null ? tPanel("loading") : <PfTag tone={SERVICE_TONE[state]}>{t(`state.${state}`)}</PfTag>;
  };
  const run = task === null ? null : failedRunOf(task, health.failed_jobs);

  return (
    <div className="pf-pile" data-testid="health">
      {health.problems.length > 0 && (
        <PfPanel title={t("problems")} data-testid="problems">
          <div className="pf-pad">
            {health.problems.map((problem) => (
              <PfDetail key={`${problem.code}:${String(problem.params.task ?? "")}`} label={problemText(problem)}>
                <PfTag tone={problem.severity === "CRIT" ? "red" : "orange"}>{t(`severity.${problem.severity}`)}</PfTag>
              </PfDetail>
            ))}
          </div>
        </PfPanel>
      )}

      <PfPanel title={t("services")} action={failed ? <PfTag tone="orange">{t("unread")}</PfTag> : undefined}>
        <div className="pf-pad">
          {SERVICES.map((key) => (
            <PfDetail
              key={key}
              label={t(`service.${key}`)}
              data-testid={`service-${key}`}
              action={
                <button type="button" className="pf-btn" onClick={() => setService(key)}>
                  {t("details")}
                </button>
              }
            >
              {tag(key)}
            </PfDetail>
          ))}
        </div>
      </PfPanel>

      <PfPanel title={t("tasks")} data-testid="tasks">
        {health.tasks.length === 0 ? (
          <PfEmpty title={t("noTasks")} />
        ) : (
          <div className="pf-pad">
            {sortTasks(health.tasks).map((one) => {
              const job = failedRunOf(one, health.failed_jobs);
              return (
                <PfDetail
                  key={one.name}
                  label={taskName(one.name)}
                  hint={t("lastDone", { when: ago(one.last_ok_at) })}
                  data-testid={`task-${one.name}`}
                  action={
                    job !== null ? (
                      again(job)
                    ) : (
                      <button type="button" className="pf-btn" onClick={() => setTask(one)}>
                        {t("details")}
                      </button>
                    )
                  }
                >
                  <PfTag tone={TASK_TONE[one.state]}>{t(`taskState.${one.state}`)}</PfTag>
                </PfDetail>
              );
            })}
          </div>
        )}
      </PfPanel>

      <PfPanel title={t("failedJobs")} data-testid="failed-jobs">
        {health.failed_jobs.length === 0 ? (
          <PfEmpty title={t("noFailed")} />
        ) : (
          <div className="pf-pad">
            {health.failed_jobs.map((job) => (
              <PfDetail
                key={job.id}
                label={jobName(job)}
                hint={
                  <>
                    {ago(job.failed_at)}
                    <span dir="ltr" className="pf-code">
                      {job.error}
                    </span>
                  </>
                }
                data-testid={`job-${job.id}`}
                action={
                  <span className="pf-acts">
                    {again(job)}
                    <button type="button" className="pf-btn" disabled={busy !== null} onClick={() => setDropping(job)} data-testid={`dismiss-${job.id}`}>
                      {t("dismiss")}
                    </button>
                  </span>
                }
              />
            ))}
          </div>
        )}
      </PfPanel>

      {service !== null && (
        <PfDialog title={t(`service.${service}`)} onClose={() => setService(null)} data-testid="service-dialog">
          <div className="pf-pad">
            <PfDetail label={t("stateLabel")}>{tag(service)}</PfDetail>
            {facts[service].map(([label, value]) => (
              <PfDetail key={label} label={label}>
                {value}
              </PfDetail>
            ))}
            {service === "video" && <p className="pf-explain">{t("videoNote")}</p>}
          </div>
          <div className="pf-foot">
            {link[service] !== undefined && (
              <Link href={link[service].href} className="pf-btn">
                {link[service].label}
              </Link>
            )}
            <button type="button" className="pf-btn pf-primary" onClick={() => setService(null)}>
              {tPanel("close")}
            </button>
          </div>
        </PfDialog>
      )}

      {task !== null && (
        <PfDialog title={taskName(task.name)} onClose={() => setTask(null)} data-testid="task-dialog">
          <div className="pf-pad">
            <PfDetail label={t("stateLabel")}>
              <PfTag tone={TASK_TONE[task.state]}>{t(`taskState.${task.state}`)}</PfTag>
            </PfDetail>
            <PfDetail label={t("fact.lastOk")}>{task.last_ok_at === null ? tHealth("never") : momentText(task.last_ok_at, locale)}</PfDetail>
            <PfDetail label={t("fact.next")}>{task.next_due_at === null ? "—" : momentText(task.next_due_at, locale)}</PfDetail>
            {task.last_failed_at !== null && <PfDetail label={t("fact.lastFailed")}>{momentText(task.last_failed_at, locale)}</PfDetail>}
            {task.last_error !== null && (
              <p className="pf-warn" dir="ltr">
                {task.last_error}
              </p>
            )}
          </div>
          <div className="pf-foot">
            {run !== null && again(run)}
            <button type="button" className="pf-btn pf-primary" onClick={() => setTask(null)}>
              {tPanel("close")}
            </button>
          </div>
        </PfDialog>
      )}

      {dropping !== null && (
        <PfFormDialog
          title={t("dropTitle")}
          explain={t("dropExplain", { job: jobName(dropping) })}
          submit={t("dismiss")}
          danger
          onClose={() => setDropping(null)}
          onSubmit={async () => {
            await dismissFailedJob(dropping.id);
            toast.success(tHealth("failed.dismissed"));
            await read();
            refresh();
          }}
        />
      )}
    </div>
  );
}
