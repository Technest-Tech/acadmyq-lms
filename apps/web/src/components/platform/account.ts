import type { Session } from "@/lib/api";

/**
 * Who works in the platform panel: a Super Admin who is not inside an academy. Entering one hands them
 * that academy's own workspace, as its owner sees it, so the same person is NOT here while inside.
 */
export function isPlatformAccount(session: Pick<Session, "role" | "academyId"> | null | undefined): boolean {
  return session?.role === "SUPER_ADMIN" && session.academyId === null;
}
