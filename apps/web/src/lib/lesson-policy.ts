import { useAuth } from "@/components/auth-provider";
import { apiFetch, type LessonPolicyOutcome, type LessonPolicyRule, type LessonPolicyRules } from "@/lib/api";

/**
 * Settings → سياسة الحصص (API: LessonPolicyController / App\Domain\LessonPolicy). An academy may
 * write down what an absence or a cancellation costs the student and pays the teacher; until it
 * switches that on, lessons are recorded the way they always were.
 */
export const LESSON_POLICY_OUTCOMES: readonly LessonPolicyOutcome[] = [
  "ABSENT_UNEXCUSED",
  "ABSENT_EXCUSED",
  "CANCELLED_BY_STUDENT",
  "CANCELLED_BY_TEACHER",
];

/** The two outcomes that exist only for an academy with a policy. */
export const ABSENCE_OUTCOMES: readonly LessonPolicyOutcome[] = ["ABSENT_UNEXCUSED", "ABSENT_EXCUSED"];

export function isAbsence(status: string | null | undefined): status is "ABSENT_UNEXCUSED" | "ABSENT_EXCUSED" {
  return status === "ABSENT_UNEXCUSED" || status === "ABSENT_EXCUSED";
}

export interface LessonPolicyState {
  enabled: boolean;
  rules: LessonPolicyRules;
}

export function getLessonPolicy(): Promise<LessonPolicyState> {
  return apiFetch("/api/academy/lesson-policy");
}

export function saveLessonPolicy(input: LessonPolicyState): Promise<LessonPolicyState> {
  return apiFetch("/api/academy/lesson-policy", { method: "PUT", body: JSON.stringify(input) });
}

/** The academy's rules in force, or null while it has no policy (then nothing changes anywhere). */
export function useLessonPolicy(): LessonPolicyRules | null {
  return useAuth().session?.academy?.lessonPolicy ?? null;
}

/** The policy's answer for one outcome, or null: no policy, or an outcome it does not cover. */
export function policyRule(rules: LessonPolicyRules | null, outcome: string | null | undefined): LessonPolicyRule | null {
  if (rules === null || outcome == null) return null;
  return (rules as Partial<Record<string, LessonPolicyRule>>)[outcome] ?? null;
}
