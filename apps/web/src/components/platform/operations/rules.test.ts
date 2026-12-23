import { describe, expect, it } from "vitest";
import type { FailedJob, ScheduledTask, SystemHealth } from "@/lib/api";
import { changesOf, failedRunOf, serviceState, sortTasks, subjectOf, valueText, verbOf } from "./rules";

const machine = (over: Partial<SystemHealth> = {}): SystemHealth => ({
  status: "OK",
  problems: [],
  app: { environment: "local", commit: null, deployed_at: null },
  database: { ok: true },
  scheduler: { heartbeat_at: null, heartbeat_age_seconds: null, last_roll_at: null, last_roll_age_hours: null },
  queue: { pending: 0, oldest_pending_age_seconds: null, failed_total: 0, failed_24h: 0 },
  tasks: [],
  failed_jobs: [],
  gateway: { configured: true, up: true, sessions: null },
  storage: { kind: "remote", ok: true },
  checked_at: "2026-12-22T08:00:00Z",
  ...over,
});
const task = (name: string, state: ScheduledTask["state"], job: string | null = name): ScheduledTask => ({ name, job, cron: "", last_due_at: null, next_due_at: null, last_ok_at: null, last_failed_at: null, last_error: null, state });
const job = (id: string, name: string): FailedJob => ({ id, job: name, queue: "default", failed_at: "2026-12-22T08:00:00Z", error: "x" });

describe("what each part of the machine is doing", () => {
  it("says a thing works only when it was seen working", () => {
    expect(serviceState("gateway", machine(), null)).toBe("up");
    expect(serviceState("gateway", machine({ gateway: { configured: false, up: false, sessions: null } }), null)).toBe("unset");
    expect(serviceState("storage", machine({ storage: { kind: "remote", ok: null } }), null)).toBe("unknown");
    expect(serviceState("storage", machine({ storage: { kind: "local", ok: false } }), null)).toBe("down");
    expect(serviceState("video", machine(), null)).toBeNull();
    expect(serviceState("video", machine(), false)).toBe("unknown");
    expect(serviceState("video", machine(), { livekit: { ok: false, error: "x" } } as never)).toBe("down");
  });

  it("reads the scheduler and the queue from what the server found wrong", () => {
    const wrong = (code: string) => machine({ problems: [{ code, severity: "CRIT", params: {} } as never] });
    expect(serviceState("scheduler", machine(), null)).toBe("up");
    expect(serviceState("scheduler", wrong("scheduler_stopped"), null)).toBe("down");
    expect(serviceState("scheduler", wrong("roll_stale"), null)).toBe("late");
    expect(serviceState("queue", wrong("queue_stuck"), null)).toBe("down");
  });
});

describe("the scheduled tasks", () => {
  it("puts what went wrong first and leaves the rest in its order", () => {
    expect(sortTasks([task("a", "OK"), task("b", "LATE"), task("c", "OK"), task("d", "FAILED")]).map((one) => one.name)).toEqual(["d", "b", "a", "c"]);
  });

  it("offers another run only where the failed one was kept", () => {
    expect(failedRunOf(task("a", "FAILED", "RollJob"), [job("1", "Other"), job("2", "RollJob")])?.id).toBe("2");
    expect(failedRunOf(task("a", "OK", "RollJob"), [job("2", "RollJob")])).toBeNull();
    expect(failedRunOf(task("a", "FAILED", null), [job("2", "RollJob")])).toBeNull();
  });
});

describe("the log's words", () => {
  it.each([
    ["student.create", "added"],
    ["student.update", "changed"],
    ["class_group.member_undone", "restored"],
    ["student.deactivate", "stopped"],
    ["user.reactivate", "restored"],
    ["invoice.voided", "cancelled"],
    ["guardian.delete", "removed"],
    ["receipt.recorded", "paid"],
    ["session.rescheduled", "moved"],
    ["receipt.sent", "sent"],
    ["module_subscription.ended", "stopped"],
    ["academy.configure", "changed"],
  ])("reads %s as %s", (action, verb) => {
    expect(verbOf(action)).toBe(verb);
  });

  it("takes what it was done to from the first word", () => {
    expect(subjectOf("class_group_lesson.added")).toBe("class_group_lesson");
    expect(subjectOf("login")).toBe("login");
  });

  it("shows what moved first, and nothing as a dash", () => {
    expect(changesOf({ name: "A", price: 5 }, { price: 7, name: "A", note: "" })).toEqual([
      { field: "price", before: "5", after: "7", changed: true },
      { field: "name", before: "A", after: "A", changed: false },
      { field: "note", before: "—", after: "—", changed: false },
    ]);
    expect(changesOf(null, null)).toEqual([]);
    expect(valueText({ a: 1 })).toBe('{"a":1}');
    expect(valueText(false)).toBe("false");
  });
});
