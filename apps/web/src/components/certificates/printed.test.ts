import { describe, expect, it } from "vitest";
import { contrast } from "@/components/learn/new/theme";
import { CERTIFICATE_DESIGNS } from "./certificate-designs";
import { printedAccent } from "./printed";

/** Behind the lettering of the dark designs, at its lightest, and of the light ones, at its darkest. */
const GROUND = { dark: "#25388a", light: "#f7efdd" };

describe("printedAccent", () => {
  it("prints any site colour so it can be read on every design", () => {
    for (const { number, ground } of CERTIFICATE_DESIGNS) {
      for (const color of ["#000000", "#2a1fd6", "#0b3d2e", "#7c3aed", "#ffffff", "#fde047", "#f97316"]) {
        expect(contrast(printedAccent(color, number), GROUND[ground]), `${color} on ${number}`).toBeGreaterThanOrEqual(
          ground === "dark" ? 4.5 : 3,
        );
      }
    }
  });

  it("leaves a colour that reads as the trainer chose it, and a design's own colour to the design", () => {
    expect(printedAccent("#0e7c5a", 2)).toBe("#0e7c5a");
    expect(printedAccent("#2a1fd6", 6)).toBe("#2a1fd6");
    expect(printedAccent("#f4c542", 9)).toBe("#f4c542");
    expect(printedAccent("", 1)).toBe("");
  });
});
