import { apiFetch, type PaymentMethodType } from "@/lib/api";

/**
 * The studio's own reads (components/studio). Kept beside `lib/api.ts`, not inside it: that file is
 * the whole product's client, and the studio only adds to it.
 */

export type StudioOverviewDays = 7 | 30;

export interface StudioOverviewDay {
  /** A calendar day on the ACADEMY's clock, `YYYY-MM-DD`. */
  date: string;
  total_minor: number;
  orders: number;
}

export interface StudioOverviewReceipt {
  order_id: string;
  order_number: string;
  buyer_name: string | null;
  method_type: PaymentMethodType | null;
  /** The ORDER's price in its own currency: what approving the receipt books. */
  price_minor: number;
  currency: string;
  item_type: "COURSE" | "PRODUCT";
  item_title: string | null;
  received_at: string | null;
}

export interface StudioOverviewItem {
  item_type: "COURSE" | "PRODUCT";
  id: string;
  title: string;
  cover_url: string | null;
  /** False for one deleted since: its sales still count, but it has no page to open. */
  in_catalogue: boolean;
  /** Paid orders in the period. */
  orders: number;
  revenue_minor: number;
}

/**
 * GET /api/courses/overview: what the studio's home shows about money, for the last 7 or 30 days
 * ending today on the academy's clock.
 *
 * A sale is a PAID order, dated by the day it was confirmed. A refunded order is not a sale.
 * `sales` and `courses` are in the site's currency ONLY; anything sold in another currency is
 * listed apart in `other_currencies` and is never added to the total.
 */
export interface StudioOverview {
  days: StudioOverviewDays;
  timezone: string;
  /** The site's currency: what `sales` and `courses` are in. */
  currency: string;
  from: string;
  to: string;
  sales: {
    total_minor: number;
    orders: number;
    /** One entry per day of the window, oldest first, zero days included. */
    series: StudioOverviewDay[];
    other_currencies: { currency: string; total_minor: number; orders: number }[];
  };
  review: {
    /** Every order waiting for a decision, not only the ones listed. */
    count: number;
    /** The newest few, one row per order. */
    receipts: StudioOverviewReceipt[];
  };
  /** Best sellers of the period, courses and digital products together, best first. */
  courses: StudioOverviewItem[];
}

/** Needs `course_order.read`: without it the server answers 403, and the caller should not ask. */
export function getStudioOverview(days: StudioOverviewDays): Promise<StudioOverview> {
  return apiFetch(`/api/courses/overview?days=${days}`);
}

/**
 * Order messages from the trainer's own WhatsApp number: on or off. Needs `settings.manage` and a
 * plan with WhatsApp.
 */
export function getCourseMessages(): Promise<{ enabled: boolean }> {
  return apiFetch("/api/courses/whatsapp-messages");
}

export function setCourseMessages(enabled: boolean): Promise<{ enabled: boolean }> {
  return apiFetch("/api/courses/whatsapp-messages", { method: "PUT", body: JSON.stringify({ enabled }) });
}
