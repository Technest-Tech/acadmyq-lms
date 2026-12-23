import { describe, expect, it } from "vitest";
import type { AutomationOverviewRow, LmsUsageRow } from "@/lib/api";
import { clientRows } from "../clients";
import { client, whatsappModule } from "../testing";
import { arrivedShare, arrivesBadly, courseEnd, gigabytes, linkOf, narrow, needsLink, productRows } from "./rules";

const number = (id: string, over: Partial<AutomationOverviewRow> = {}) =>
  ({ academy_id: id, has_token: true, wasender_session_status: "CONNECTED", sent_count: 0, failed_count: 0, tracked_count: 0, delivered_count: 0, ...over }) as AutomationOverviewRow;

const CLIENTS = [
  client("quran", { modules: [whatsappModule()] }),
  client("centre", { profile: "CENTRE" }),
  client("both", { modules: [{ module: "LMS", status: "ACTIVE" } as never] }),
  client("courses", { client_type: "LMS" }),
  client("line", { client_type: "WHATSAPP", status: "TRIAL" }),
];
const rows = clientRows(CLIENTS, null, []);
const ids = (list: readonly { client: { id: string } }[]) => list.map((row) => row.client.id).sort();

describe("which client is in which product", () => {
  it("lists a client under everything it holds", () => {
    expect(ids(productRows(rows, "academies", "all", [], []))).toEqual(["both", "centre", "quran"]);
    expect(ids(productRows(rows, "courses", "all", [], []))).toEqual(["both", "courses"]);
    expect(ids(productRows(rows, "whatsapp", "all", [], []))).toEqual(["line", "quran"]);
  });

  it("keeps the centres apart from the academies once one of them is chosen", () => {
    expect(ids(productRows(rows, "academies", "centre", [], []))).toEqual(["centre"]);
    expect(ids(productRows(rows, "academies", "quran", [], []))).toEqual(["both", "quran"]);
  });
});

describe("a WhatsApp number", () => {
  it("tells one that dropped from one never linked", () => {
    expect(linkOf(number("a"))).toBe("connected");
    expect(linkOf(number("a", { wasender_session_status: "QR" }))).toBe("pairing");
    expect(linkOf(number("a", { wasender_session_status: "DISCONNECTED" }))).toBe("down");
    expect(linkOf(number("a", { wasender_session_status: "LOGGED_OUT" }))).toBe("out");
    expect(linkOf(number("a", { has_token: false, wasender_session_status: null }))).toBe("none");
    expect(linkOf(undefined)).toBe("none");
    expect((["connected", "pairing", "down", "out", "none"] as const).filter(needsLink)).toEqual(["down", "out"]);
  });

  it("judges arrival only on enough messages", () => {
    expect(arrivedShare(number("a", { tracked_count: 4, delivered_count: 0 }))).toBeNull();
    expect(arrivedShare(number("a", { tracked_count: 10, delivered_count: 9 }))).toBe(90);
    expect(arrivesBadly(number("a", { tracked_count: 10, delivered_count: 6 }))).toBe(true);
    expect(arrivesBadly(number("a", { tracked_count: 10, delivered_count: 7 }))).toBe(false);
  });

  it("finds the ones that need a hand", () => {
    const list = productRows(rows, "whatsapp", "all", [], [number("quran", { wasender_session_status: "LOGGED_OUT" })]);
    expect(ids(narrow(list, "", "relink"))).toEqual(["quran"]);
    expect(ids(narrow(list, "", "unlinked"))).toEqual(["line"]);
    expect(ids(narrow(list, "line", null))).toEqual(["line"]);
    expect(ids(narrow(list, "line", "relink"))).toEqual([]);
  });
});

describe("a course platform", () => {
  it("is dated by its own period, not by the school it belongs to", () => {
    const usage = (over: Partial<LmsUsageRow>) => ({ academy_id: "both", ...over }) as LmsUsageRow;
    const end = (over: Partial<LmsUsageRow>) => courseEnd(productRows(rows, "courses", "all", [usage(over)], []).find((row) => row.client.id === "both")!);
    expect(end({ period_ends_at: "2027-01-01" })).toBe("2027-01-01");
    expect(end({ period_ends_at: null, period_ended_at: "2026-12-01" })).toBe("2026-12-01");
    expect(end({})).toBeNull();
  });

  it("does not call a small store empty", () => {
    expect(gigabytes(50 * 1024 ** 3)).toBe(50);
    expect(gigabytes(1.26 * 1024 ** 3)).toBe(1.3);
    expect(gigabytes(0.05 * 1024 ** 3)).toBe(0.05);
  });
});
