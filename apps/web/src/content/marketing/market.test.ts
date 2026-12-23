import { it, expect } from "vitest";
import { market, priceFor, money, moneyParts } from "./market";
it("prices each tier and each started extension block in minor units", () => {
  expect(
    [1, 50, 51, 100, 101, 200, 201, 400, 401, 500, 501].map(
      (n) => priceFor(n).total,
    ),
  ).toEqual([
    69900, 69900, 99900, 99900, 149900, 149900, 229900, 229900, 259900, 259900,
    289900,
  ]);
  expect(priceFor(80, true, true).total).toBe(1299000);
  expect(priceFor(150, false, true).total).toBe(199900);
  expect(priceFor(401, true, true).total).toBe(3349000);
  expect(() => priceFor(0)).toThrow();
});
it("keeps currency tied to market, independent of language", () => {
  expect(money(99900, "en")).toContain("EGP");
  expect(money(99900, "ar")).toContain("999");
  expect(
    money(99900, "en", { ...market, country: "SA", currency: "SAR" }),
  ).toContain("SAR");
});
it("splits an amount from its currency mark", () => {
  expect(moneyParts(99900, "ar")).toEqual({ amount: "999", currency: "ج.م" });
  expect(moneyParts(2299000, "en")).toEqual({
    amount: "22,990",
    currency: "EGP",
  });
});
