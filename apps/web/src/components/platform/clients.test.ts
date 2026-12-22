import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  clientRows,
  endOf,
  filterRows,
  hasProduct,
  inPeriodTab,
  matchesSearch,
  NO_CLIENT_FILTERS,
  owedByClient,
  PERIOD_TABS,
  sortRows,
  troubleOf,
  type ClientRow,
} from "./clients";
import { account, attention, client, due, NOW, trouble, usage, whatsappModule } from "./testing";
import type { ClientDirectoryEntry } from "./types";

const TODAY = "2026-12-22";
beforeAll(() => void vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterAll(() => void vi.useRealTimers());

const chip = (over: Record<string, unknown> = {}) =>
  ({ module: "MANAGEMENT", status: "ACTIVE", is_trial: false, trial_end: null, current_period_end: null, overrides: null, ...over }) as ClientDirectoryEntry["modules"][number];
const listed = (id: string, over: Partial<ClientDirectoryEntry> = {}) =>
  client(id, {
    modules: [chip()],
    account: account(),
    owner_name: null,
    owner_phone: null,
    owner_email: null,
    subdomain: null,
    student_count: 10,
    teacher_count: 2,
    lessons_this_month: 5,
    last_login_at: new Date().toISOString(),
    created_at: "2026-01-01T00:00:00Z",
    ...over,
  });
const row = (over: Partial<ClientDirectoryEntry> = {}, codes = attention()): ClientRow => clientRows([listed("a", over)], codes, [])[0]!;

describe("a client in the lists: what is wrong with it", () => {
  it("says the worst thing, and the status when nothing is wrong", () => {
    expect(troubleOf({ status: "ACTIVE" }, [])).toBeNull();
    expect(troubleOf({ status: "ACTIVE" }, ["whatsapp_failing", "trial_ended"])).toBe("ended");
    expect(troubleOf({ status: "SUSPENDED" }, ["trial_ended"])).toBe("suspended");
    expect(troubleOf({ status: "SUSPENDED", deleted_at: "2026-12-01" }, [])).toBe("deleted");
    // Quiet is not broken: it is work to do, not a service that stopped.
    expect(troubleOf({ status: "ACTIVE" }, ["inactive"])).toBeNull();
  });

  it("puts the pressing ones first: late or broken, then what is near, then the rest, then the closed", () => {
    const rows = clientRows(
      [
        listed("closed", { status: "SUSPENDED" }),
        listed("fine"),
        listed("quiet", { last_login_at: "2026-01-01T00:00:00Z" }),
        listed("late", { account: account({ has_overdue: true, next_due_on: "2026-12-01" }) }),
        listed("broken"),
      ],
      attention(trouble("broken", "whatsapp_disconnected", "CRIT")),
      [],
    );
    expect(sortRows(rows, null).map((r) => r.client.id)).toEqual(["late", "broken", "quiet", "fine", "closed"]);
  });
});

describe("a client in the lists: when its period ends", () => {
  const trial = chip({ is_trial: true, trial_end: "2026-12-25" });

  it("is the trial's end on a trial, and the next payment for whoever pays", () => {
    expect(endOf(listed("a", { status: "TRIAL", modules: [trial], account: null }))).toBe("2026-12-25");
    expect(endOf(listed("a"))).toBe("2027-01-10");
    // It pays for its panel and only tries WhatsApp: the payment is its date.
    expect(endOf(listed("a", { modules: [chip(), { ...trial, module: "WHATSAPP" }] }))).toBe("2027-01-10");
    expect(endOf(listed("a", { account: null }))).toBeNull();
  });

  it("is a course platform's own paid period, not the date of a payment", () => {
    const courses = { client_type: "LMS" as const, modules: [chip({ module: "LMS", current_period_end: "2027-03-01T00:00:00Z" })] };
    expect(endOf(listed("a", courses))).toBe("2027-03-01T00:00:00Z");
  });

  it("answers the subscriptions list's five questions", () => {
    const tabs = (over: Partial<ClientDirectoryEntry>, owed: ClientRow["owed"] = []) =>
      PERIOD_TABS.filter((tab) => inPeriodTab({ ...row(over), owed }, tab, TODAY));

    expect(tabs({ account: account({ next_due_on: TODAY }) })).toEqual(["all", "week"]);
    expect(tabs({ account: account({ next_due_on: "2026-12-29" }) })).toEqual(["all", "week"]);
    expect(tabs({ account: account({ next_due_on: "2026-12-30" }) })).toEqual(["all"]);
    expect(tabs({ account: account({ next_due_on: "2026-12-21" }) }, [{ currency: "EGP", minor: 1 }])).toEqual(["all", "ended", "unpaid"]);
    expect(tabs({ status: "TRIAL", modules: [trial], account: null })).toEqual(["all", "week", "trials"]);
    expect(tabs({ deleted_at: "2026-12-01" })).toEqual([]);
  });
});

describe("a client in the lists: what it owes", () => {
  const school = client("q", { modules: [whatsappModule()] });
  const late = [due("q", { id: "1" }), due("q", { id: "2", service: "WHATSAPP_SERVICE", remaining_minor: 30_000 }), due(null)];

  it("counts only the money of the service looked at", () => {
    expect(owedByClient(late, [school], "all").get("q")).toEqual([{ currency: "EGP", minor: 130_000 }]);
    expect(owedByClient(late, [school], "quran").get("q")).toEqual([{ currency: "EGP", minor: 100_000 }]);
    expect(owedByClient(late, [school], "whatsapp").get("q")).toEqual([{ currency: "EGP", minor: 30_000 }]);
  });

  it("falls back to the account's own late total while the dues are not read", () => {
    const owing = listed("a", { account: account({ has_overdue: true, overdue: { EGP: 5_000 } }) });
    expect(clientRows([owing], null, [], null)[0]!.owed).toEqual([{ currency: "EGP", minor: 5_000 }]);
    expect(clientRows([owing], null, [], new Map())[0]!.owed).toEqual([]);
  });
});

describe("the clients list: search and filters", () => {
  const omar = listed("a", { name: "Bright Steps", owner_name: "عمر سالم", owner_phone: "+20 100 123 4567", owner_email: "o@bright.test", subdomain: "bright" });

  it("finds a client by name, owner, address or phone, however the phone is written", () => {
    for (const q of ["bright", "سالم", "O@BRIGHT", "0100 123", "٠١٠٠١٢٣", "+20100"]) expect(matchesSearch(omar, q)).toBe(true);
    for (const q of ["zzz", "0111", "01"]) expect(matchesSearch(omar, q)).toBe(false);
  });

  it("knows what each client takes", () => {
    const withWhatsapp = client("q", { modules: [whatsappModule()] });
    expect(hasProduct(withWhatsapp, "management")).toBe(true);
    expect(hasProduct(withWhatsapp, "whatsapp")).toBe(true);
    expect(hasProduct(withWhatsapp, "courses")).toBe(false);
    expect(hasProduct(client("l", { client_type: "LMS" }), "courses")).toBe(true);
  });

  it("applies the scope, the search and the filters together", () => {
    const rows = clientRows(
      [
        omar,
        listed("centre", { profile: "CENTRE" }),
        listed("trial", { status: "TRIAL", last_login_at: null, created_at: NOW.toISOString() }),
        listed("full", { student_count: 170, modules: [chip({ overrides: { limits: { maxStudents: 200 } } })] }),
        listed("platform", { client_type: "LMS", modules: [chip({ module: "LMS" })] }),
      ],
      attention(trouble("a", "whatsapp_disconnected", "CRIT")),
      [{ ...usage("platform", 0), storage_state: "near" } as never],
    );
    const ids = (scope: Parameters<typeof filterRows>[1], over: Partial<typeof NO_CLIENT_FILTERS> = {}) =>
      filterRows(rows, scope, { ...NO_CLIENT_FILTERS, sort: "name", ...over }).map((r) => r.client.id).sort();

    expect(ids("centre")).toEqual(["centre"]);
    expect(ids("all", { status: "trouble" })).toEqual(["a"]);
    expect(ids("all", { status: "unstarted" })).toEqual(["trial"]);
    expect(ids("all", { status: "capacity" })).toEqual(["full", "platform"]);
    expect(ids("quran", { status: "capacity" })).toEqual(["full"]);
    expect(ids("all", { product: "courses" })).toEqual(["platform"]);
    expect(ids("quran", { search: "bright", status: "TRIAL" })).toEqual([]);
  });
});
