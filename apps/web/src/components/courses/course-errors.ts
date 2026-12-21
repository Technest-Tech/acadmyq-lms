import { ApiError } from "@/lib/api";

const messages = {
  course_limit_reached: "alerts.courseLimit",
  learner_limit_reached: "alerts.learnerLimit",
} as const;

export function courseError(
  error: unknown,
  t: (
    key: (typeof messages)[keyof typeof messages] | "alerts.failed",
  ) => string,
) {
  if (error instanceof ApiError) {
    const code = (error.body as { code?: string } | undefined)?.code;
    if (code && Object.prototype.hasOwnProperty.call(messages, code)) {
      return t(messages[code as keyof typeof messages]);
    }
  }
  return error instanceof Error ? error.message : t("alerts.failed");
}
