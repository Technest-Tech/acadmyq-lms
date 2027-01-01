import { describe, expect, it } from "vitest";
import { dialNumber } from "./countries";

describe("dialNumber", () => {
  it("joins a plain local number to its code", () => {
    expect(dialNumber("+44", "7700900123")).toBe("+447700900123");
    expect(dialNumber("+968", "91234567")).toBe("+96891234567");
  });

  it("drops the country's code when it was typed again, with or without 00", () => {
    expect(dialNumber("+44", "447700900123")).toBe("+447700900123");
    expect(dialNumber("+44", "00447700900123")).toBe("+447700900123");
    expect(dialNumber("+968", "96891234567")).toBe("+96891234567");
    expect(dialNumber("+33", "33612345678")).toBe("+33612345678");
    expect(dialNumber("+47", "4740123456")).toBe("+4740123456");
    expect(dialNumber("+1", "12025550123")).toBe("+12025550123");
    expect(dialNumber("+44", "4407700900123")).toBe("+447700900123");
  });

  it("drops a trunk zero, except in Italy", () => {
    expect(dialNumber("+20", "01012345678")).toBe("+201012345678");
    expect(dialNumber("+39", "0612345678")).toBe("+390612345678");
  });

  it("keeps a local number that only begins with the code's digits", () => {
    expect(dialNumber("+47", "47123456")).toBe("+4747123456");
    expect(dialNumber("+33", "331234567")).toBe("+33331234567");
    expect(dialNumber("+968", "96812345")).toBe("+96896812345");
  });

  it("is null when nothing was typed", () => {
    expect(dialNumber("+44", "")).toBeNull();
    expect(dialNumber("+44", "000")).toBeNull();
  });
});
