import { describe, expect, it } from "vitest";
import ar from "../../../messages/ar.json";
import { followsScope, isPanelList, locate, SECTION_KEYS, SECTIONS, sectionsFor } from "./nav";

const everything = sectionsFor(() => true);
const at = (path: string) => {
  const here = locate(everything, path);
  return here && `${here.section.key}/${here.page.key}`;
};

describe("the panel's eleven sections", () => {
  it("lists them in the design's order, each with a name", () => {
    expect(SECTIONS.map((s) => s.key)).toEqual([...SECTION_KEYS]);
    expect(everything).toHaveLength(11);
    expect(Object.keys(ar.platform.section).sort()).toEqual([...SECTION_KEYS].sort());
    for (const page of SECTIONS.flatMap((s) => (s.pages.length > 1 ? s.pages : []))) expect(ar.platform.tabs).toHaveProperty(page.key);
  });

  it("knows which section every page of the panel is in", () => {
    expect(at("/admin")).toBe("today/today");
    expect(at("/admin/performance")).toBe("performance/performance");
    expect(at("/admin/clients/abc")).toBe("clients/clients");
    expect(at("/admin/automation/abc")).toBe("products/products");
    expect(at("/admin/accounts")).toBe("accounts/accounts");
    expect(at("/admin/accounts/payments")).toBe("accounts/accounts");
    expect(at("/admin/accounts/contracts")).toBe("accounts/accounts");
    expect(at("/admin/accounts/some-account")).toBe("accounts/accounts");
    expect(at("/admin/clients/deleted")).toBe("clients/clients");
    expect(at("/admin/subscriptions")).toBe("subscriptions/subscriptions");
    expect(at("/admin/demo-requests")).toBe("sales/sales");
    expect(at("/admin/help-videos")).toBe("support/support");
    expect(at("/audit")).toBe("operations/audit");
    expect(at("/help")).toBeNull();
  });

  it("follows the chosen scope on the rebuilt pages only", () => {
    for (const path of ["/admin", "/admin/clients", "/admin/clients/new", "/admin/clients/deleted", "/admin/subscriptions", "/admin/accounts", "/admin/sales", "/admin/support", "/admin/products"]) {
      expect(isPanelList(path)).toBe(true);
      expect(followsScope(path)).toBe(true);
    }
    // One client's file has a scope of its own: the client's.
    expect(isPanelList("/admin/clients/abc")).toBe(false);
    expect(followsScope("/admin/clients/abc")).toBe(true);
    expect(followsScope("/admin/health")).toBe(false);
  });

  it("leaves out what this person may not open, and sends a section to the first page they may", () => {
    const some = sectionsFor((permission) => ["academy.read", "audit.read"].includes(permission));
    expect(some.map((s) => s.key)).toEqual(["today", "performance", "clients", "operations"]);
    expect(some.find((s) => s.key === "operations")?.href).toBe("/audit");
  });
});
