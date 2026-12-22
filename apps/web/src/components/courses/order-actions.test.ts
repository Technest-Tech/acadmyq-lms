import { describe, expect, it } from "vitest";
import { deskActions } from "./order-actions";

/**
 * What the sales desk may do to an order, by its status (docs/lms/10, V1-08). The API is the
 * authority (`CourseOrders`): this table has to offer exactly what it accepts, no more and no less.
 */
describe("deskActions", () => {
  const none = { approve: false, confirmApprove: false, reject: false, refund: false, cancel: false };

  it("decides an order that is waiting: approve, reject, cancel", () => {
    for (const status of ["AWAITING_PAYMENT", "UNDER_REVIEW"] as const) {
      expect(deskActions(status, true)).toEqual({
        ...none,
        approve: true,
        reject: true,
        cancel: true,
      });
    }
  });

  it("can still approve a rejected order, behind a confirmation, and cannot reject it twice", () => {
    expect(deskActions("REJECTED", true)).toEqual({
      ...none,
      approve: true,
      confirmApprove: true,
      cancel: true,
    });
  });

  it("can only refund a paid order", () => {
    expect(deskActions("PAID", true)).toEqual({ ...none, refund: true });
  });

  it("can do nothing to an order that is over", () => {
    expect(deskActions("CANCELLED", true)).toEqual(none);
    expect(deskActions("REFUNDED", true)).toEqual(none);
  });

  it("offers nothing to someone who may only look", () => {
    for (const status of [
      "AWAITING_PAYMENT",
      "UNDER_REVIEW",
      "REJECTED",
      "PAID",
      "CANCELLED",
      "REFUNDED",
    ] as const) {
      expect(deskActions(status, false)).toEqual(none);
    }
  });
});
