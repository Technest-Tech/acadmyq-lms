import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Answer, blocksOf, directionOf } from "./answer";

// The answer is plain text on the wire; the page gives it back its paragraphs and lists.

it("tells paragraphs from lists", () => {
  expect(blocksOf("عليهم 3598 جنيه:\n\n- النور: 1299 جنيه\n- الهدى: 499 جنيه\n\n1. أول\n2. تاني\nخلاص")).toEqual([
    { kind: "text", lines: ["عليهم 3598 جنيه:"] },
    { kind: "list", ordered: false, items: ["النور: 1299 جنيه", "الهدى: 499 جنيه"] },
    { kind: "list", ordered: true, items: ["أول", "تاني"] },
    { kind: "text", lines: ["خلاص"] },
  ]);
  // A date or a negative number opening a line is not a list.
  expect(blocksOf("2026-12-24 حصة\n-300 جنيه")).toEqual([{ kind: "text", lines: ["2026-12-24 حصة", "-300 جنيه"] }]);
});

it("reads one way from top to bottom, whatever a row opens on", () => {
  expect(directionOf("- Al-Furqan: عليه 1299 جنيه متأخرة من 13 يوم")).toBe("rtl");
  expect(directionOf("Khaled (خالد) still owes 300 EGP")).toBe("ltr");
  render(<Answer text={"المتأخر:\n- Al-Furqan: عليه 1299 جنيه\n- الحصة 5:30 م"} />);
  expect(screen.getByTestId("assistant-answer")).toHaveAttribute("dir", "rtl");
  expect(screen.getByText("Al-Furqan").tagName).toBe("BDI");
  // An hour is not a name.
  const lesson = screen.getByText("الحصة 5:30 م");
  expect(lesson.tagName).toBe("LI");
  // …and never leaves its «م» alone on the next line.
  expect(lesson.textContent).toBe("الحصة 5:30\u00A0م");
});
