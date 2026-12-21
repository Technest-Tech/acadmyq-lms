import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api";
import { courseError, duplicatePaidOrder, refundKeptReason } from "./course-errors";

const t = (key: string) => `t:${key}`;

describe("courseError", () => {
  it("translates a refusal at the plan's cap by its code, not by the API's English text", () => {
    const atCap = (code: string) => new ApiError(402, "English from the API", { code });

    expect(courseError(atCap("course_limit_reached"), t)).toBe("t:alerts.courseLimit");
    expect(courseError(atCap("learner_limit_reached"), t)).toBe("t:alerts.learnerLimit");
  });

  it("translates a refused publish and a refused currency change the same way", () => {
    const refused = (code: string) => new ApiError(422, "English from the API", { code });

    expect(courseError(refused("course_not_purchasable"), t)).toBe("t:alerts.notPurchasable");
    expect(courseError(refused("course_content_not_ready"), t)).toBe("t:alerts.contentNotReady");
    expect(courseError(refused("currency_has_sales"), t)).toBe("t:payments.currencyHasSales");
    expect(courseError(refused("currency_has_open_orders"), t)).toBe(
      "t:payments.currencyHasOpenOrders",
    );
  });

  it("keeps the API's own message for any other refusal", () => {
    expect(courseError(new ApiError(422, "Add at least one lesson.", { errors: {} }), t)).toBe(
      "Add at least one lesson.",
    );
    // A code this screen has no words for (and one that names an Object.prototype member).
    expect(courseError(new ApiError(402, "Upgrade.", { code: "toString" }), t)).toBe("Upgrade.");
  });

  it("falls back to the generic failure when nothing useful was thrown", () => {
    expect(courseError("boom", t)).toBe("t:alerts.failed");
  });
});

describe("duplicatePaidOrder", () => {
  it("reads the paid order's number from a refused second approval", () => {
    const refused = new ApiError(409, "English from the API", {
      code: "duplicate_paid_order",
      order_number: "ORD-000007",
    });

    expect(duplicatePaidOrder(refused)).toBe("ORD-000007");
  });

  it("is null for any other failure, so the screen keeps its generic message", () => {
    expect(duplicatePaidOrder(new ApiError(422, "Only an open order can be approved."))).toBeNull();
    expect(duplicatePaidOrder(new ApiError(409, "x", { code: "duplicate_paid_order" }))).toBeNull();
    expect(duplicatePaidOrder(new Error("network"))).toBeNull();
  });
});

describe("refundKeptReason", () => {
  it("names why access stayed when the desk did not ask to keep it", () => {
    expect(refundKeptReason({ kept: true, because: "other_paid_order" })).toBe("other_paid_order");
    expect(refundKeptReason({ kept: true, because: "code" })).toBe("code");
    expect(refundKeptReason({ kept: true, because: "other_access" })).toBe("other_access");
  });

  it("says nothing when the refund did what was asked", () => {
    expect(refundKeptReason({ kept: false, because: null })).toBeNull();
    expect(refundKeptReason({ kept: true, because: "requested" })).toBeNull();
    // An older API build sends no `access` at all.
    expect(refundKeptReason(undefined)).toBeNull();
  });
});
