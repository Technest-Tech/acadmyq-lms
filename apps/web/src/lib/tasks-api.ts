/**
 * متابعة المهام — the API client for /api/tasks: the office's shared list of what it has to come
 * back to (`task.manage`: management and supervision). Kept out of `api.ts` like the other feature
 * modules. Times are instants (ISO); the screens read and type them on the academy's clock.
 */
import { apiFetch } from "@/lib/api";

export interface AcademyTask {
  id: string;
  title: string;
  note: string | null;
  /** When it comes back up. Null, or already passed: it waits now. */
  due_at: string | null;
  created_by: string | null;
  created_at: string;
  done_at: string | null;
  done_by: string | null;
}

export interface TaskList {
  rows: AcademyTask[];
  counts: { waiting: number; later: number; done: number };
  more: boolean;
}

export interface TaskInput {
  title: string;
  note: string | null;
  due_at: string | null;
}

/** Mirrors the API's limits. */
export const TASK_TITLE_MAX = 200;
export const TASK_NOTE_MAX = 2000;

export function getOpenTasks(): Promise<TaskList> {
  return apiFetch("/api/tasks");
}

export function getDoneTasks(page: number): Promise<TaskList> {
  return apiFetch(`/api/tasks?view=done&page=${page}`);
}

export function getTaskSummary(): Promise<{ waiting: number }> {
  return apiFetch("/api/tasks/summary");
}

export function createTask(input: TaskInput): Promise<AcademyTask> {
  return apiFetch("/api/tasks", { method: "POST", body: JSON.stringify(input) });
}

export function updateTask(id: string, input: Partial<TaskInput>): Promise<AcademyTask> {
  return apiFetch(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function finishTask(id: string): Promise<AcademyTask> {
  return apiFetch(`/api/tasks/${id}/done`, { method: "POST" });
}

export function reopenTask(id: string): Promise<AcademyTask> {
  return apiFetch(`/api/tasks/${id}/reopen`, { method: "POST" });
}

export function deleteTask(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/tasks/${id}`, { method: "DELETE" });
}
