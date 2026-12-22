import { describe, expect, it } from "vitest";
import { isCurrent, splitNav } from "./nav";

const items = (...labels: string[]) => labels.map((label, i) => ({ href: `/${i}`, label }));

describe("splitNav", () => {
  it("keeps the usual menu whole", () => {
    const usual = items("الرئيسية", "الدورات", "من نحن", "الأسئلة الشائعة", "تواصل معنا");
    expect(splitNav(usual)).toEqual({ bar: usual, more: [] });
  });

  it("moves what does not fit under More, from the end and in order", () => {
    const many = items(
      "Home",
      "Courses",
      "Books",
      "Blog",
      "Book a private consultation with me",
      "About",
      "FAQ",
      "Contact",
    );
    const { bar, more } = splitNav(many);
    expect([...bar, ...more]).toEqual(many);
    expect(more.length).toBeGreaterThan(0);
    expect(bar.length).toBeGreaterThan(2);
  });
});

describe("isCurrent", () => {
  const base = "/learn/noor";

  it("marks home only on the home page", () => {
    expect(isCurrent(base, base, base)).toBe(true);
    expect(isCurrent(base, `${base}/courses`, base)).toBe(false);
  });

  it("marks Courses on a course's own page", () => {
    expect(isCurrent(`${base}/courses`, `${base}/c/one`, base)).toBe(true);
  });

  it("does not take one address for another that starts the same way", () => {
    expect(isCurrent(`${base}/book/talk`, `${base}/book/talk-again`, base)).toBe(false);
    expect(isCurrent(`${base}/blog`, `${base}/blog/first`, base)).toBe(true);
  });
});
