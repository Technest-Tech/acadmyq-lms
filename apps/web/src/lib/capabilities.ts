"use client";

import { useContext } from "react";
import { AuthContext, useAuth } from "@/components/auth-provider";
import type { AcademyKind } from "@/lib/api";

/**
 * Does the signed-in academy hold `capability`?
 *
 * The answer the sidebar already gives (app-shell's NAV_CAPABILITY), lifted out so a screen can hide
 * a single button the same way: a client gets every feature its modules own, so a MISSING key means
 * a Super Admin switched that feature off for this client (05-MODULES-NOT-PACKAGES §6) and the
 * control should not exist for them. `null` capabilities (a platform Super Admin with no academy
 * entered) gate nothing. The server still enforces the gate (entitled: → 402); this is UX only.
 */
/**
 * A lesson the student cancels is charged unless the office says not to (`student_cancel_charged`,
 * Alrayan 2026-11-17). Strict: only a session that lists it — the "charge the student?" question
 * starts at Yes for a student's cancellation, and must not anywhere else.
 */
export function useStudentCancelCharged(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("student_cancel_charged") ?? false;
}

/**
 * Students who come for one group or course only (`course_students`, Ana Muslim 2026-11-21). Strict:
 * only a session that lists it — a platform Super Admin with no academy entered sees none of it.
 */
export function useCourseStudents(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("course_students") ?? false;
}

/**
 * A salary's lessons read group by group — and student by student — instead of one list by date
 * (`payroll_by_group`, Lingo 2026-11-26). Strict: only a session that lists it.
 */
export function usePayrollByGroup(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("payroll_by_group") ?? false;
}

/**
 * An hourly teacher may carry a fixed price for a 40-minute lesson (`lesson40_price`, Lingo
 * 2026-11-26). Strict: only a session that lists it — nowhere else does the field exist.
 */
export function useLesson40Price(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("lesson40_price") ?? false;
}

/**
 * A change to a group's teacher pay asks whether the lessons already paid follow it too
 * (`group_pay_backdate`, Lingo 2026-11-26). Strict: only a session that lists it.
 */
export function useGroupPayBackdate(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("group_pay_backdate") ?? false;
}

/**
 * Every reward or deduction carries the day it is for, and is added from the salary table's row too
 * (`salary_rewards`, 2026-11-29 and 12-26). Strict: only a session that lists it.
 */
export function useSalaryRewards(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("salary_rewards") ?? false;
}

/**
 * A teacher or an employee is archived and brought back, or deleted for good with what they taught
 * kept (`roster_archive`, 2026-12-24 and 12-26). Strict: only a session that lists it.
 */
export function useRosterArchive(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("roster_archive") ?? false;
}

/**
 * The break between two terms: the office types the term's last day and the day work resumes
 * (`term_break`, Lingo 2026-12-12). Strict: only a session that lists it.
 */
export function useTermBreak(): boolean {
  const { session } = useAuth();
  return session?.capabilities?.includes("term_break") ?? false;
}

/**
 * صرف من الأرباح — the owner's draws and her month's report (`profit_draws`, Lingo 2026-11-30).
 * The academy's owner alone, whatever a role was handed: "لا بتبان للحسابات ولا … لأي حد".
 */
export function useProfitDraws(): boolean {
  const { session } = useAuth();
  return session?.role === "ACADEMY_OWNER" && (session.capabilities?.includes("profit_draws") ?? false);
}

export function useCapability(capability: string): boolean {
  const { session } = useAuth();
  return (
    session?.capabilities == null || session.capabilities.includes(capability)
  );
}

/**
 * Do this academy's packages count lessons, not minutes? A centre always does; any other academy once
 * a Super Admin switched `packages_in_lessons` on for it. Then a block is sold as lessons of a length
 * and every lesson takes one off it, whatever it ran (the server decides; this only shapes the forms).
 */
export function usePackagesInLessons(): boolean {
  const centre = useCapability("centre");
  const inLessons = useCapability("packages_in_lessons");
  return centre || inLessons;
}

/**
 * Which kind of school the signed-in academy is (`SessionAcademy.profile`): QURAN — the one-to-one
 * academy — or CENTRE — a learning centre that teaches groups. The profile shapes the WORKSPACE
 * (sidebar order, dashboard, wording) and nothing else: a behaviour that differs between the two
 * keys on its own feature switch through `useCapability`, never on this. A session with no academy
 * (a platform Super Admin), or one from before profiles existed, reads as QURAN.
 */
export function useProfile(): AcademyKind {
  const { session } = useAuth();
  return session?.academy?.profile ?? "QURAN";
}

/**
 * Do the online surfaces — the Enter button, the teacher's meeting link, the Punctuality tab — exist
 * here? Only a centre can be without them (`centre` + `academy.onlineLessons` false, the setting or
 * its automatic answer); every other academy keeps them whatever it set, and an older session reads
 * as yes. Safe outside an AuthProvider, so a shared component can ask.
 */
export function useOnlineLessons(): boolean {
  const session = useContext(AuthContext)?.session;
  return !(session?.capabilities?.includes("centre") && session.academy?.onlineLessons === false);
}

/**
 * Is this workspace in a learning centre's look (`centre-look.css`)? Safe outside an AuthProvider, so a
 * shared component can ask without every test around it having to supply a session.
 */
export function useCentreLook(): boolean {
  return useContext(AuthContext)?.session?.academy?.profile === "CENTRE";
}

/**
 * Is this workspace in the modern design (`html[data-look="modern"]`, centre-look.css)? A centre always
 * is; any other academy only once a Super Admin switched `modern_look` on for it. The look and nothing
 * else: a behaviour never keys on this, and `useCentreLook` stays the centre's own question. Safe outside
 * an AuthProvider.
 */
export function useModernLook(): boolean {
  const session = useContext(AuthContext)?.session;
  // The courses & curricula theme (`courses_art`) is the modern design too, in its own colours.
  return (
    session?.academy?.profile === "CENTRE" ||
    (session?.capabilities?.includes("modern_look") ?? false) ||
    (session?.capabilities?.includes("courses_art") ?? false)
  );
}
