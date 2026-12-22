import { describe, expect, it } from "vitest";
import { clientPlace, clientViewHref, cyclesOf, moduleSlots, monthlyOf, planTotals } from "./client-summary";

type Interval = "MONTHLY" | "QUARTERLY" | "SEMI_ANNUAL" | "YEARLY";
const line = (interval: Interval, amount_minor: number, currency = "EGP") => ({ interval, currency, amount_minor });
const recurring = (interval: Interval, amount_minor: number) => ({ deal_id: "d", list_amount_minor: null, ...line(interval, amount_minor) });

describe("what a client pays again and again", () => {
  it("is every recurring line, not only the one its agreement manages", () => {
    const account = { recurring: recurring("MONTHLY", 99_900), cycles: [line("MONTHLY", 129_900)] };
    expect(cyclesOf(account)).toEqual([line("MONTHLY", 129_900)]);
    expect(monthlyOf(account)).toBe(129_900);
    // An older server sends no cycles: the agreement's line is what is known.
    expect(monthlyOf({ recurring: recurring("YEARLY", 1_200_000) })).toBe(100_000);
    expect(monthlyOf(null)).toBe(0);
  });

  it("is summed per cycle, each currency apart, with a suspended client counted but not its money", () => {
    const totals = planTotals([
      { status: "ACTIVE", account: { recurring: recurring("MONTHLY", 100_000) } },
      { status: "ACTIVE", account: { recurring: null, cycles: [line("MONTHLY", 50_000), line("MONTHLY", 1_000, "USD"), line("YEARLY", 1_200_000)] } },
      { status: "SUSPENDED", account: { recurring: recurring("MONTHLY", 70_000) } },
      { status: "TRIAL", account: null },
    ]);
    expect(totals.MONTHLY).toEqual({ clients: 2, suspended: 1, perCycle: { EGP: 150_000, USD: 1_000 }, perMonth: { EGP: 150_000, USD: 1_000 } });
    expect(totals.YEARLY).toMatchObject({ clients: 1, perCycle: { EGP: 1_200_000 }, perMonth: { EGP: 100_000 } });
    expect(totals.QUARTERLY.clients).toBe(0);
  });
});

describe("the place in a client's file that an address names", () => {
  it("reads today's addresses", () => {
    expect(clientPlace(null, null)).toEqual({ tab: "overview", view: null });
    expect(clientPlace("subscription", null)).toEqual({ tab: "subscription", view: null });
    expect(clientPlace("settings", "tools")).toEqual({ tab: "settings", view: "tools" });
    expect(clientViewHref("c1", "gateway")).toBe("/admin/clients/c1?tab=services&view=gateway");
  });

  it("still opens every address the old page had", () => {
    const old = { modules: "services", features: "services", connections: "services", whatsapp: "services", billing: "subscription", lms: "courses" };
    for (const [name, tab] of Object.entries(old)) expect(clientPlace(name, null)).toEqual({ tab, view: null });
    expect(clientPlace("payments", null)).toEqual({ tab: "services", view: "gateway" });
    expect(clientPlace("tools", null)).toEqual({ tab: "settings", view: "tools" });
    expect(clientPlace("deleted", null)).toEqual({ tab: "settings", view: "deleted" });
  });

  it("does not trust an address it does not know", () => {
    expect(clientPlace("nonsense", "tools")).toEqual({ tab: "overview", view: null });
    expect(clientPlace("constructor", "toString")).toEqual({ tab: "overview", view: null });
    // A view belongs to one tab.
    expect(clientPlace("services", "tools")).toEqual({ tab: "services", view: null });
  });
});

describe("the services a client may hold", () => {
  it("offers no retired one, and never hides one that is held", () => {
    expect(moduleSlots(["MANAGEMENT", "VIDEO", "WHATSAPP"], ["MANAGEMENT"])).toEqual(["MANAGEMENT", "WHATSAPP"]);
    expect(moduleSlots(["MANAGEMENT", "VIDEO", "WHATSAPP"], ["VIDEO", "LMS"])).toEqual(["MANAGEMENT", "VIDEO", "WHATSAPP", "LMS"]);
  });
});
