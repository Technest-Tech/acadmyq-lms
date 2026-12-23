import { describe, expect, it } from "vitest";
import ar from "../../../messages/ar.json";
import { followsScope, isPanelList, locate, SECTION_KEYS, SECTIONS, sectionsFor } from "./nav";

const everything = sectionsFor(() => true);
const at = (path: string) => locate(everything, path)?.key ?? null;

describe("the panel's eleven sections", () => {
  it("lists them in the design's order, each with a name", () => {
    expect(SECTIONS.map((s) => s.key)).toEqual([...SECTION_KEYS]);
    expect(everything).toHaveLength(11);
    expect(Object.keys(ar.platform.section).sort()).toEqual([...SECTION_KEYS].sort());
  });

  it("knows which section every page of the panel is in", () => {
    expect(at("/admin")).toBe("today");
    expect(at("/admin/performance")).toBe("performance");
    expect(at("/admin/clients/abc")).toBe("clients");
    expect(at("/admin/automation/abc")).toBe("products");
    expect(at("/admin/accounts")).toBe("accounts");
    expect(at("/admin/accounts/payments")).toBe("accounts");
    expect(at("/admin/accounts/contracts")).toBe("accounts");
    expect(at("/admin/accounts/some-account")).toBe("accounts");
    expect(at("/admin/clients/deleted")).toBe("clients");
    expect(at("/admin/subscriptions")).toBe("subscriptions");
    expect(at("/admin/demo-requests")).toBe("sales");
    expect(at("/admin/help-videos")).toBe("support");
    for (const path of ["/audit", "/admin/health", "/admin/users", "/admin/video/abc"]) expect(at(path)).toBe("operations");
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
    expect(followsScope("/admin/operations")).toBe(false);
  });

  it("leaves out what this person may not open, and keeps a section where any one of its parts is theirs", () => {
    const some = sectionsFor((permission) => ["academy.read", "audit.read"].includes(permission));
    expect(some.map((s) => s.key)).toEqual(["today", "performance", "clients", "operations"]);
  });
});
