import { describe, expect, it } from "vitest";
import { headlineSize, splitHeadline } from "./headline";

describe("a headline in two tones", () => {
  it("colours the second half, which is where the name or the object is", () => {
    expect(splitHeadline("اتعلّم مهارة جديدة وافتح فرص أكبر")).toEqual({
      lead: "اتعلّم مهارة جديدة",
      accent: "وافتح فرص أكبر",
    });
    expect(splitHeadline("Learn with Noor")).toEqual({ lead: "Learn with", accent: "Noor" });
  });

  it("breaks at the trainer's own punctuation when it is near the middle", () => {
    expect(splitHeadline("صوّر بثقة، ثم عدّل صورك باحتراف")).toEqual({
      lead: "صوّر بثقة،",
      accent: "ثم عدّل صورك باحتراف",
    });
    // Too near the edge to carry a line of its own.
    expect(splitHeadline("Now: learn to cook at home for your whole family").lead).not.toBe("Now:");
  });

  it("never loses or adds a word", () => {
    for (const title of [
      "a",
      "a b",
      "  a   b  c ",
      "كورس، واحد",
      "one two three four five six seven",
    ]) {
      const { lead, accent } = splitHeadline(title);
      expect([lead, accent].filter(Boolean).join(" ")).toBe(title.trim().replace(/\s+/g, " "));
    }
  });

  it("leaves one word, or none, in one tone", () => {
    expect(splitHeadline("Photography")).toEqual({ lead: "Photography", accent: "" });
    expect(splitHeadline("")).toEqual({ lead: "", accent: "" });
  });

  it("sets a long title smaller", () => {
    expect(headlineSize("Learn with Noor")).toBe("short");
    expect(headlineSize("x".repeat(50))).toBe("medium");
    expect(headlineSize("x".repeat(120))).toBe("long");
  });
});
