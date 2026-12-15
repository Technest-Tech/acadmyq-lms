/**
 * الواجبات والمواد — homework and study material a teacher hands a student or a whole group
 * (`/api/study-items`, StudyItemController). The parent reads them on their page (`/p/{token}`).
 * Kept out of `api.ts` like `portal-api.ts`.
 */
import { apiFetch } from "@/lib/api";

export type StudyKind = "HOMEWORK" | "MATERIAL";
export type StudyStatus = "ASSIGNED" | "DONE" | "PARTIAL" | "NOT_DONE";

/** Who the item is for: one student, or everyone sitting in a group. */
export type StudyTarget = { studentId: string } | { groupId: string };

export interface StudyItem {
  id: string;
  kind: StudyKind;
  title: string;
  body: string | null;
  /** "YYYY-MM-DD" — homework only. */
  due_on: string | null;
  link_url: string | null;
  /** `url` is signed and short-lived: open it, never store it. */
  file: { name: string; size: number; mime: string; url: string } | null;
  status: StudyStatus;
  status_at: string | null;
  created_at: string;
  teacher_name: string | null;
  /** Set when the item was given to a whole group — it has no single student's result. */
  group_id: string | null;
  group_name: string | null;
}

export interface StudyItemInput {
  kind: StudyKind;
  title: string;
  body?: string;
  due_on?: string;
  link_url?: string;
  file?: File | null;
}

function query(target: StudyTarget): string {
  return "studentId" in target ? `student_id=${target.studentId}` : `group_id=${target.groupId}`;
}

export function listStudyItems(target: StudyTarget): Promise<{ items: StudyItem[]; can_write: boolean }> {
  return apiFetch(`/api/study-items?${query(target)}`);
}

export function createStudyItem(target: StudyTarget, input: StudyItemInput): Promise<StudyItem> {
  const body = new FormData();
  body.append("kind", input.kind);
  if ("studentId" in target) body.append("student_id", target.studentId);
  else body.append("group_id", target.groupId);
  body.append("title", input.title);
  if (input.body) body.append("body", input.body);
  if (input.due_on) body.append("due_on", input.due_on);
  if (input.link_url) body.append("link_url", input.link_url);
  if (input.file) body.append("file", input.file);
  return apiFetch("/api/study-items", { method: "POST", body });
}

/** Record how a homework went (or put it back to waiting). */
export function setStudyStatus(id: string, status: StudyStatus): Promise<StudyItem> {
  return apiFetch(`/api/study-items/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
}

export function deleteStudyItem(id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/study-items/${id}`, { method: "DELETE" });
}
