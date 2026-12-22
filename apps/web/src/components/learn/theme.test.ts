import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { brandVars, normalizeColor, readableOn } from "./theme";

/**
 * The colour a course site starts with when a trainer opens it from the public site (docs/lms/v1,
 * V1-08). The API writes it at sign-up (LmsSiteProfile::SIGNUP_COLOR); it is read from there so the
 * two sides cannot drift, and held here to what the site kit needs from a brand colour.
 */
const SIGNUP_COLOR = (() => {
  const php = readFileSync(resolve(process.cwd(), "../api/app/Support/LmsSiteProfile.php"), "utf8");
  return /SIGNUP_COLOR = '(#[0-9a-f]{6})'/.exec(php)?.[1] ?? "";
})();

/** WCAG 2 contrast ratio of two `#rrggbb` colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const channel = (i: number) => {
      const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
  };
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("the colour a trainer's new site starts with", () => {
  it("is a colour the theme accepts as it is", () => {
    expect(SIGNUP_COLOR).toMatch(/^#[0-9a-f]{6}$/);
    expect(normalizeColor(SIGNUP_COLOR)).toBe(SIGNUP_COLOR);
    expect(brandVars(SIGNUP_COLOR)).toMatchObject({ "--primary": SIGNUP_COLOR, "--brand": SIGNUP_COLOR });
  });

  it("gets white button text, and white passes on it with room to spare", () => {
    expect(readableOn(SIGNUP_COLOR)).toBe("oklch(0.99 0 0)");
    // 4.5:1 is the floor for body text; a button label on the brand colour should clear 7:1.
    expect(contrast("#ffffff", SIGNUP_COLOR)).toBeGreaterThan(7);
  });

  it("is a blue-violet, not the platform emerald", () => {
    const part = (i: number) => parseInt(SIGNUP_COLOR.slice(i, i + 2), 16);
    const [red, green, blue] = [part(1), part(3), part(5)];
    expect(blue).toBeGreaterThan(red);
    expect(red).toBeGreaterThan(green);
  });
});

describe("a site with no colour of its own", () => {
  it("still falls back to the platform emerald", () => {
    for (const none of [undefined, "", "indigo", "#fff"]) {
      expect(normalizeColor(none)).toBe("#12836a");
      expect(brandVars(none)).toMatchObject({ "--primary": "#12836a" });
    }
  });
});
