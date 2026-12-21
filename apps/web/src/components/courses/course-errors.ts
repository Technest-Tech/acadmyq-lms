import { ApiError } from "@/lib/api";

const messages = {
  course_limit_reached: "alerts.courseLimit",
  learner_limit_reached: "alerts.learnerLimit",
  // A paid course with no live payment method and no codes cannot be published (CourseSale).
  course_not_purchasable: "alerts.notPurchasable",
  // The selling currency is fixed by a sale, or held by an order that can still be paid.
  currency_has_sales: "payments.currencyHasSales",
  currency_has_open_orders: "payments.currencyHasOpenOrders",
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
