import type { CourseOrderDetail, CourseOrderReceipt, CourseOrderRow, CourseSalesSummary } from "@/lib/api";

/** Orders shaped as the server sends them. Test-only. */

export function orderRowFixture(patch: Partial<CourseOrderRow> = {}): CourseOrderRow {
  return {
    id: "o1",
    order_number: "ORD-0001",
    status: "UNDER_REVIEW",
    channel: "MANUAL",
    price_minor: 45_000,
    currency: "EGP",
    payment_method_type: "INSTAPAY",
    buyer_name: "Mona Adel",
    buyer_email: "mona@example.com",
    buyer_phone: null,
    rejection_reason: null,
    submitted_at: "2026-12-20T11:00:00Z",
    confirmed_at: null,
    created_at: "2026-12-20T10:00:00Z",
    item_type: "COURSE",
    item_id: "c1",
    item_title: "Tajweed basics",
    item_slug: "tajweed-basics",
    course_id: "c1",
    product_id: null,
    course_title: "Tajweed basics",
    course_slug: "tajweed-basics",
    learner_id: "l1",
    learner_status: "ACTIVE",
    receipt_count: 1,
    ...patch,
  };
}

export function orderDetailFixture(patch: Partial<CourseOrderDetail> = {}): CourseOrderDetail {
  return {
    ...orderRowFixture(),
    terms_accepted_at: null,
    refunded_at: null,
    refund_reason: null,
    cancelled_at: null,
    staff_note: null,
    learner: {
      id: "l1",
      full_name: "Mona Adel",
      email: "mona@example.com",
      phone: "+201000000001",
      status: "ACTIVE",
      since: "2026-12-01T10:00:00Z",
    },
    enrollment: null,
    ...patch,
  };
}

export function receiptFixture(patch: Partial<CourseOrderReceipt> = {}): CourseOrderReceipt {
  return {
    id: "r1",
    method_type: "INSTAPAY",
    sender_name: "Adel Samir",
    sender_reference: "REF-77",
    amount_minor: 45_000,
    paid_at: null,
    note: null,
    review_status: "PENDING",
    rejection_reason: null,
    reviewed_at: null,
    created_at: "2026-12-20T11:00:00Z",
    is_pdf: false,
    ...patch,
  };
}

export function summaryFixture(
  stats: Partial<CourseSalesSummary["stats"]> = {},
  patch: Partial<CourseSalesSummary> = {},
): CourseSalesSummary {
  return {
    currency: "EGP",
    revenue_by_currency: [],
    stats: {
      orders: 0,
      paid: 0,
      under_review: 0,
      awaiting_payment: 0,
      rejected: 0,
      cancelled: 0,
      refunded: 0,
      pending_receipts: 0,
      revenue_minor: 0,
      refunded_minor: 0,
      orders_this_month: 0,
      revenue_this_month_minor: 0,
      product_orders: 0,
      product_revenue_minor: 0,
      ...stats,
    },
    by_course: [],
    ...patch,
  };
}
