import { describe, expect, it } from "vitest";
import { codeFixture } from "@/components/studio/codes/testing";
import { codesCsv, codeState } from "./use-access-codes";

const NOW = Date.parse("2026-12-22T10:00:00Z");
const past = "2026-12-21T21:59:59Z";
const later = "2027-01-15T21:59:59Z";

describe("codeState", () => {
  it.each([
    ["active", { expires_at: later }],
    ["active", { max_redemptions: null, redemptions_count: 40 }],
    ["active", { max_redemptions: 5, redemptions_count: 4 }],
    ["used", { redemptions_count: 1 }],
    ["expired", { expires_at: past, redemptions_count: 1 }],
    ["inactive", { is_active: false, expires_at: past, redemptions_count: 1 }],
  ] as const)("is %s, in the order the server refuses", (state, patch) => {
    expect(codeState(codeFixture(patch), NOW)).toBe(state);
  });
});

describe("codesCsv", () => {
  it("keeps a title with a quote in one cell and opens in Excel with Arabic intact", () => {
    const csv = codesCsv([codeFixture({ course_titles: ['دورة "التجويد"', "Fiqh"], expires_at: later })]);
    expect(csv.startsWith("\ufeffcode,courses,uses,max,expires,active\n")).toBe(true);
    expect(csv.split("\n")[1]).toBe(`K7F3-QD9M,"دورة ""التجويد""; Fiqh",0,1,${later},yes`);
  });
});
