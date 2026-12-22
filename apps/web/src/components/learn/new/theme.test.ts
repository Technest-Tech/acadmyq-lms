import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast, INK, MUTED, newLookPalette, newLookVars } from "./theme";

/**
 * A trainer picks one colour and it can be any colour. Whatever they pick, a learner must be able
 * to read the button and every line on a tint, on white and on the dark opening.
 */
const COLOURS = [
  "#2918bc", // what a new site starts with
  "#12836a", // the platform's fallback
  "#ffb04f", // the prototype's amber
  "#f97316", // a mid orange, where the classic theme puts white text at 2.8:1
  "#ffe066",
  "#ffffff",
  "#000000",
  "#808080",
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#00ffff",
  "#767676",
];
// And a sweep of the whole cube, so no hue is a blind spot.
for (const r of [0, 85, 170, 255])
  for (const g of [0, 85, 170, 255])
    for (const b of [0, 85, 170, 255])
      COLOURS.push(`#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`);

describe("the new look's colours", () => {
  it.each(COLOURS)("read on every ground they are used on, for %s", (colour) => {
    const p = newLookPalette(colour);

    expect(contrast(p.onBrand, p.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.onBrand, p.brandStrong)).toBeGreaterThanOrEqual(4.5);
    for (const ground of ["#ffffff", p.tint, p.tintStrong]) {
      expect(contrast(p.accent, ground)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(INK, ground)).toBeGreaterThanOrEqual(7);
    }
    expect(contrast(MUTED, p.tint)).toBeGreaterThanOrEqual(4.5);
    // Over a photo: worst case, a white picture under the scrim.
    expect(contrast(p.accentOnPhoto, "#404040")).toBeGreaterThanOrEqual(4.5);
    // The dark opening: white, the quiet line (`--ln-muted` there) and the brand as text.
    for (const text of ["#ffffff", "#c9cad0", p.accentOnPhoto]) {
      expect(contrast(text, p.night)).toBeGreaterThanOrEqual(4.5);
    }
    // The button stands out there, and its words read, at rest and pressed.
    expect(contrast(p.nightBrand, p.night)).toBeGreaterThanOrEqual(3);
    expect(contrast(p.onNightBrand, p.nightBrand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.onNightBrand, p.nightBrandStrong)).toBeGreaterThanOrEqual(4.5);
  });

  it("keep the trainer's own colour on the button, and an edge when it would vanish on white", () => {
    expect(newLookPalette("#ffb04f").brand).toBe("#ffb04f");
    expect(newLookPalette("#2918bc").brandEdge).toBe("transparent");
    expect(contrast(newLookPalette("#ffffff").brandEdge, "#ffffff")).toBeGreaterThan(1.6);
  });

  it("leave a colour that already reads exactly as it was", () => {
    expect(newLookPalette("#2918bc").accent).toBe("#2918bc");
  });

  it("fall back like the classic theme does when there is no usable colour", () => {
    expect(newLookPalette("indigo").brand).toBe("#12836a");
    expect(newLookPalette(undefined).brand).toBe("#12836a");
  });

  it("still carry the shared kit's names, for the screens not redrawn yet", () => {
    expect(newLookVars("#2918bc")).toMatchObject({ "--primary": "#2918bc", "--brand": "#2918bc" });
    expect(newLookVars("#ffe066")).not.toMatchObject({ "--primary": "#ffe066" });
  });

  it("use the ink and muted values the stylesheet declares", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/learn-look.css"), "utf8");
    expect(css).toContain(`--ln-ink: ${INK};`);
    expect(css).toContain(`--ln-muted: ${MUTED};`);
    expect(css).toContain("--ln-muted: #c9cad0;");
  });
});
