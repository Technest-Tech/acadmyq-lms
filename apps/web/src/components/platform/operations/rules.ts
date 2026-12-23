import type { FailedJob, ScheduledTask, SystemHealth, VideoHealth } from "@/lib/api";
import type { OPERATIONS_TABS } from "../nav";
import type { Tone } from "../parts";

export type OperationsTab = (typeof OPERATIONS_TABS)[number]["key"];

export const operationsHref = (tab: OperationsTab) => (tab === "health" ? "/admin/operations" : `/admin/operations?tab=${tab}`);

/** How one of the machine's parts is. `unset` = never set up here; `unknown` = asked, and it would not say. */
export type ServiceState = "up" | "down" | "late" | "unset" | "unknown";
export const SERVICE_TONE: Record<ServiceState, Tone> = { up: "green", down: "red", late: "orange", unset: "gray", unknown: "gray" };

export const SERVICES = ["server", "database", "gateway", "storage", "video", "scheduler", "queue"] as const;
export type ServiceKey = (typeof SERVICES)[number];

/** `video` is null while it is being asked, and false when the question itself failed. */
export function serviceState(key: ServiceKey, health: SystemHealth, video: VideoHealth | false | null): ServiceState | null {
  const problem = (...codes: string[]) => health.problems.some((one) => codes.includes(one.code));
  switch (key) {
    // It is what answered.
    case "server":
      return "up";
    case "database":
      return health.database.ok ? "up" : "down";
    case "gateway":
      return !health.gateway.configured ? "unset" : health.gateway.up ? "up" : "down";
    case "storage":
      return health.storage.ok === null ? "unknown" : health.storage.ok ? "up" : "down";
    case "video":
      return video === null ? null : video === false ? "unknown" : video.livekit.ok ? "up" : "down";
    case "scheduler":
      return problem("scheduler_stopped", "scheduler_never_ran") ? "down" : problem("roll_stale") ? "late" : "up";
    case "queue":
      return problem("queue_stuck") ? "down" : "up";
  }
}

/** The tasks with something wrong come first; the rest keep the order they run in. */
const TASK_ORDER: Record<ScheduledTask["state"], number> = { FAILED: 0, LATE: 1, WAITING: 2, OK: 3 };
export const sortTasks = (tasks: readonly ScheduledTask[]) => [...tasks].sort((a, b) => TASK_ORDER[a.state] - TASK_ORDER[b.state]);
export const TASK_TONE: Record<ScheduledTask["state"], Tone> = { OK: "green", LATE: "orange", FAILED: "red", WAITING: "gray" };

/** The run of a task that died and can be put back: a task can only be run again where its failed job was kept. */
export const failedRunOf = (task: ScheduledTask, jobs: readonly FailedJob[]): FailedJob | null =>
  task.state === "FAILED" && task.job !== null ? (jobs.find((job) => job.job === task.job) ?? null) : null;

// ── The log ────────────────────────────────────────────────────────────────────────────────

/** What was done, read from the last word of an action's code. The first that fits is the one. */
const VERBS = [
  ["restored", /(restor|reactivat|resum|undone|undo|revert|reopen|returned|released|unarchiv)/],
  ["cancelled", /(cancel|void|reject|revok|withdraw|deny|refund)/],
  ["removed", /(delet|remov|purge|clear|unlink|trash|left|swept|logout)/],
  ["stopped", /(deactivat|suspend|paus|stop|ended|expir|archiv)/],
  ["paid", /(paid|payment|recorded|settled|topped|transfer|approve|earned)/],
  ["sent", /(sent|send|link_sent|reminder|test)/],
  ["moved", /(moved|move|handover|reassign|reschedul|postpon|promoted|migrat|import|convert)/],
  ["added", /(creat|added|add|invite|enabled|activat|assign|linked|opened|start|launch|register|intake|batch|connect|issued|logged)/],
] as const;
export const LOG_VERBS = [...VERBS.map(([verb]) => verb), "changed"] as const;
export type LogVerb = (typeof LOG_VERBS)[number];

export function verbOf(action: string): LogVerb {
  const last = action.slice(action.lastIndexOf(".") + 1);
  return VERBS.find(([, says]) => says.test(last))?.[0] ?? "changed";
}

/** What it was done to: the first word of the code. */
export const subjectOf = (action: string) => action.split(".")[0] ?? action;

/** What the log can be asked for by itself. The server takes one kind of record, or one action. */
export const LOG_KINDS = ["academy", "user", "company", "support_request", "module_subscription", "student", "teacher", "guardian", "session", "schedule", "subscription", "invoice", "payout"] as const;
export const LOG_ACTIONS = [
  "auth.login",
  "admin.enter_academy",
  "academy.create",
  "academy.configure",
  "academy.suspend",
  "academy.reactivate",
  "role.assign",
  "student.create",
  "student.teacher_reassigned",
  "session.attendance_override",
  "invoice.marked_paid",
  "payout.finalized",
] as const;

/** One value of a record before or after a change, as short text. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export interface Change {
  field: string;
  before: string;
  after: string;
  changed: boolean;
}

/** Field by field, what a change did: everything either side knows, with what really moved first. */
export function changesOf(before: Record<string, unknown> | null, after: Record<string, unknown> | null): Change[] {
  const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  return fields
    .map((field) => {
      const was = valueText(before?.[field]);
      const is = valueText(after?.[field]);
      return { field, before: was, after: is, changed: was !== is };
    })
    .sort((a, b) => Number(b.changed) - Number(a.changed));
}
