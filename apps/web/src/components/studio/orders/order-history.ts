import { receiptState } from "@/components/courses/order-actions";
import type { CourseOrderDetail, CourseOrderReceipt } from "@/lib/api";

export type OrderEventKind = "placed" | "receipt" | "receiptRejected" | "paid" | "refunded" | "cancelled";

export interface OrderEvent {
  key: string;
  kind: OrderEventKind;
  at: string;
  /** The words given with it: why a receipt was refused, the refund's note. */
  note: string | null;
}

/**
 * What happened to an order, oldest first, from the times the server recorded and nothing else: an
 * event with no recorded time is left out. A receipt that merely closed with its cancelled order
 * was refused by nobody, so it adds no refusal of its own.
 */
export function orderHistory(order: CourseOrderDetail, receipts: readonly CourseOrderReceipt[]): OrderEvent[] {
  const events: OrderEvent[] = [];
  const add = (key: string, kind: OrderEventKind, at: string | null | undefined, note: string | null = null) => {
    if (at) events.push({ key, kind, at, note });
  };

  add("placed", "placed", order.created_at);
  for (const receipt of receipts) {
    add(`receipt:${receipt.id}`, "receipt", receipt.created_at);
    if (receiptState(order.status, receipt) === "REJECTED") {
      add(`refused:${receipt.id}`, "receiptRejected", receipt.reviewed_at, receipt.rejection_reason);
    }
  }
  add("paid", "paid", order.confirmed_at);
  add("refunded", "refunded", order.refunded_at, order.refund_reason);
  add("cancelled", "cancelled", order.cancelled_at);

  return events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
