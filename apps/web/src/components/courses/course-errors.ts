import { ApiError } from "@/lib/api";

const messages = {
  course_limit_reached: "alerts.courseLimit",
  learner_limit_reached: "alerts.learnerLimit",
  // A paid course with no live payment method and no codes cannot be published (CourseSale).
  course_not_purchasable: "alerts.notPurchasable",
  // Its lessons all wait on a video that is still processing, or that failed (CourseSale).
  course_content_not_ready: "alerts.contentNotReady",
  coupon_code_taken: "alerts.couponCodeTaken",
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

/**
 * The number of the order that already paid for the item, when an approval was refused as a second
 * sale of the same purchase (`duplicate_paid_order`). Null for any other failure.
 */
export function duplicatePaidOrder(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const body = error.body as { code?: string; order_number?: unknown } | undefined;
  if (body?.code !== "duplicate_paid_order") return null;
  return typeof body.order_number === "string" && body.order_number !== ""
    ? body.order_number
    : null;
}

const KEPT_REASONS = ["other_paid_order", "code", "other_access"] as const;
export type RefundKeptReason = (typeof KEPT_REASONS)[number];

/**
 * Why a refund left the buyer's access in place when the desk did not ask for that, or null when
 * the refund did what was asked (access pulled, or kept on request).
 */
export function refundKeptReason(
  access: { kept?: boolean; because?: string | null } | null | undefined,
): RefundKeptReason | null {
  if (!access?.kept) return null;
  return (KEPT_REASONS as readonly string[]).includes(access.because ?? "")
    ? (access.because as RefundKeptReason)
    : null;
}
