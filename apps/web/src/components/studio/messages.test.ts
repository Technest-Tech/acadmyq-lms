import { describe, expect, it } from "vitest";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";

/** Every path to a string, and the `{names}` it fills in. */
function shape(node: unknown, path = ""): string[] {
  if (typeof node === "string") {
    const names = [...new Set([...node.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]))].sort();
    return [`${path} ${names.join(",")}`];
  }
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    shape(value, `${path}.${key}`),
  );
}

describe("the studio's words", () => {
  it("exist in Arabic and English, with the same values to fill in", () => {
    expect(shape(ar.studio).sort()).toEqual(shape(en.studio).sort());
  });
});
