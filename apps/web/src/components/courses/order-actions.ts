import type { CourseOrderReceipt, CourseOrderStatus } from "@/lib/api";

/**
 * What the sales desk may do to an order, by its status (docs/lms/10).
 *
 * The API is the authority (`CourseOrders` on the server); this is the same table for the screen, so
 * the drawer offers exactly what the API accepts:
 *
 *   AWAITING_PAYMENT, UNDER_REVIEW   approve · reject · cancel
 *   REJECTED                         approve (after a confirmation) · cancel
 *   PAID                             refund
 *   CANCELLED, REFUNDED              nothing
 *
 * A rejected order can still be approved: the money arrived after all, or the refusal was a
 * mistake, and the buyer should not have to order again. It asks first, because it turns a refusal
 * the buyer was already told about into a sale. It cannot be rejected a second time.
 *
 * Without `course_order.manage` nothing is offered at all: looking is not deciding.
 */
export interface DeskActions {
  approve: boolean;
  /** Approving needs a second, deliberate step. */
  confirmApprove: boolean;
  reject: boolean;
  refund: boolean;
  cancel: boolean;
}

export function deskActions(status: CourseOrderStatus, canManage: boolean): DeskActions {
  const waiting = status === "AWAITING_PAYMENT" || status === "UNDER_REVIEW";
  const rejected = status === "REJECTED";
  return {
    approve: canManage && (waiting || rejected),
    confirmApprove: canManage && rejected,
    reject: canManage && waiting,
    refund: canManage && status === "PAID",
    cancel: canManage && (waiting || rejected),
  };
}

const MOVED = [
  "order_not_approvable",
  "order_not_rejectable",
  "order_not_refundable",
  "order_not_cancellable",
] as const;

/**
 * The API refused a decision because the order is no longer in a state that takes it: somebody else
 * decided it, or the buyer cancelled, while this drawer was open.
 */
export function orderMoved(code: string | undefined): boolean {
  return (MOVED as readonly string[]).includes(code ?? "");
}

export type ReceiptState = CourseOrderReceipt["review_status"] | "CLOSED";

/**
 * How a receipt reads beside its order. A cancelled order closes the receipts nobody had decided:
 * they are stored as REJECTED with no reason (a refusal always has one), and older ones may still
 * say PENDING. Neither was refused, and neither waits for anyone.
 */
export function receiptState(
  status: CourseOrderStatus,
  receipt: Pick<CourseOrderReceipt, "review_status" | "rejection_reason">,
): ReceiptState {
  const undecided = receipt.review_status === "PENDING" || (receipt.review_status === "REJECTED" && !receipt.rejection_reason);
  return status === "CANCELLED" && undecided ? "CLOSED" : receipt.review_status;
}
