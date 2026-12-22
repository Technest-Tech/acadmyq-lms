import { expect, it } from "vitest";
import { headlineSize } from "./headline";

it("sets a long title smaller", () => {
  expect(headlineSize("Learn with Noor")).toBe("short");
  expect(headlineSize("x".repeat(50))).toBe("medium");
  expect(headlineSize("x".repeat(120))).toBe("long");
});
