import { afterEach, describe, expect, it } from "vitest";
import { afterSignIn, signInPath } from "./after-sign-in";

const OWNER = { role: "ACADEMY_OWNER", academyId: "a1" } as const;
const ADMIN = { role: "SUPER_ADMIN", academyId: null } as const;

const at = (path: string) => window.history.replaceState(null, "", path);
const asking = (next: string) => at(`/login?next=${encodeURIComponent(next)}`);

afterEach(() => at("/"));

describe("signInPath", () => {
  it("remembers the whole address of the page the visitor was on", () => {
    at("/invoices?status=unpaid&page=2#row-7");
    expect(signInPath()).toBe(`/login?next=${encodeURIComponent("/invoices?status=unpaid&page=2#row-7")}`);
  });

  it("has nothing to remember on the home page or on a sign-in door", () => {
    for (const path of ["/", "/dashboard", "/login?next=%2Finvoices", "/forgot-password", "/reset-password?token=t"]) {
      at(path);
      expect(signInPath()).toBe("/login");
    }
  });
});

describe("afterSignIn", () => {
  it("goes back to the page that was asked for", () => {
    asking("/invoices?status=unpaid#row-7");
    expect(afterSignIn(OWNER)).toBe("/invoices?status=unpaid#row-7");
    asking("/admin/accounts?tab=payments");
    expect(afterSignIn(ADMIN)).toBe("/admin/accounts?tab=payments");
  });

  it("goes home when nothing was asked for", () => {
    at("/login");
    expect(afterSignIn(OWNER)).toBe("/dashboard");
    asking("/login?next=/login");
    expect(afterSignIn(OWNER)).toBe("/dashboard");
  });

  it("never leaves the site, however the link is written", () => {
    for (const next of [
      "https://evil.example/x",
      "//evil.example/x",
      "/\\evil.example/x",
      "/\t/evil.example/x",
      "/.//evil.example/x",
      "/a/..//evil.example/x",
      "javascript:alert(1)",
      "evil",
      "",
    ]) {
      asking(next);
      expect(afterSignIn(OWNER)).toBe("/dashboard");
    }
  });

  it("does not open one person's page for another kind of account", () => {
    asking("/admin/accounts");
    expect(afterSignIn(OWNER)).toBe("/dashboard");
    expect(afterSignIn({ role: "SUPER_ADMIN", academyId: "a1" })).toBe("/dashboard");
    asking("/students");
    expect(afterSignIn(ADMIN)).toBe("/dashboard");
    expect(afterSignIn({ role: "SUPER_ADMIN", academyId: "a1" })).toBe("/students");
    asking("/administration");
    expect(afterSignIn(OWNER)).toBe("/administration");
  });
});
