import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api";
import { courseError } from "./course-errors";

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
