import { describe, expect, it } from "vitest";
import { lead } from "../testing";
import { atStage, cairoMoment, cleanPhone, dateFromToday, dayMonth, defaultTrialKind, leadsOf, newClientHref, stagesIn, trialMessage, whatsappLink } from "./rules";

describe("trialMessage", () => {
  it("writes the approved Arabic message with the account's own values", () => {
    const text = trialMessage({
      academy_name: "أكاديمية النور",
      url: "https://try-noor.acadmyq.com/login",
      email: "owner@try-noor.demo",
      password: "Noor-4821",
      expires_at: "2026-12-07T10:00:00+00:00",
    });

    expect(text).toBe(
      [
        "جهزتلك الحساب التجريبي باسم أكاديمية النور:",
        "https://try-noor.acadmyq.com/login",
        "الإيميل: owner@try-noor.demo",
        "الباسورد: Noor-4821",
        "",
        "فيه طلاب ومعلمين وحصص جاهزين. جرب تسجل حضور حصة وشوف الفاتورة والمرتب بيتحسبوا لوحدهم.",
        "الحساب شغال لحد 7/12.",
      ].join("\n"),
    );
  });

  it("leaves the last line out when the account has no end date", () => {
    const text = trialMessage({
      academy_name: "Noor",
      url: "https://x.test/login",
      email: "a@b.demo",
      password: "p",
      expires_at: null,
    });

    expect(text.endsWith("بيتحسبوا لوحدهم.")).toBe(true);
  });
});

describe("dayMonth", () => {
  it("reads the day in Cairo, not in UTC", () => {
    // 23:30 UTC on the 6th is already the 7th in Cairo.
    expect(dayMonth("2026-12-06T23:30:00Z")).toBe("7/12");
    expect(dayMonth("2026-01-05T09:00:00Z")).toBe("5/1");
  });
});

describe("small helpers", () => {
  it("picks the Quran sample only for a Quran academy", () => {
    expect(defaultTrialKind("QURAN")).toBe("quran");
    expect(defaultTrialKind("COURSES")).toBe("centre");
    expect(defaultTrialKind("NURSERY")).toBe("centre");
    expect(defaultTrialKind("UNKNOWN")).toBe("centre");
  });

  it("builds a wa.me link from the digits only", () => {
    expect(whatsappLink("+20 10 1234 5678")).toBe("https://wa.me/201012345678");
    expect(whatsappLink(null)).toBeNull();
    expect(whatsappLink("@handle")).toBeNull();
  });

  it("counts follow-up days from today on the device calendar", () => {
    const now = new Date(2026, 11, 30, 23, 0);
    expect(dateFromToday(1, now)).toBe("2026-12-31");
    expect(dateFromToday(3, now)).toBe("2027-01-02");
  });
});

describe("which leads a tab shows", () => {
  const all = { scope: "all", trials: false, kind: null, source: null, search: "" } as const;
  const rows = [
    lead("new", { follow_up_on: null, follow_up_due: false, created_at: "2026-12-20T10:00:00Z", phone: "+201012345678" }),
    lead("late", { follow_up_on: "2026-12-18", kind: "COURSES", stage: "TRIAL" }),
    lead("later", { follow_up_on: "2026-12-21", kind: "UNKNOWN", academy_name: "Bright" }),
  ];
  const ids = (list: typeof rows) => list.map((row) => row.id);

  it("puts who is owed a message first, the longest waiting on top, then the newest", () => {
    expect(ids(leadsOf(rows, all))).toEqual(["late", "later", "new"]);
  });

  it("follows the scope, the tab, and a search by name or by part of a number", () => {
    expect(ids(leadsOf(rows, { ...all, scope: "courses" }))).toEqual(["late"]);
    expect(ids(leadsOf(rows, { ...all, trials: true }))).toEqual(["late"]);
    expect(ids(leadsOf(rows, { ...all, search: "bri" }))).toEqual(["later"]);
    expect(ids(leadsOf(rows, { ...all, search: "010 1234" }))).toEqual(["new"]);
  });

  it("keeps one stage, or only those due", () => {
    expect(ids(atStage(rows, "TRIAL"))).toEqual(["late"]);
    expect(ids(atStage(rows, "due"))).toEqual(["late", "later"]);
  });
});

it("takes a number however it is spaced, and refuses what is not one", () => {
  expect(cleanPhone("+20 100-123 4567")).toBe("+201001234567");
  expect(cleanPhone("")).toBe("");
  expect(cleanPhone("call me")).toBeNull();
});

it("reads the stages out of the server's own lines and leaves other text alone", () => {
  expect(stagesIn("NEW → QUALIFIED")).toEqual({ from: "NEW", to: "QUALIFIED" });
  expect(stagesIn("Lead added (NEW)")).toEqual({ from: null, to: "NEW" });
  expect(stagesIn("Said yes (NEW)")).toBeNull();
});

it("knows the moment of a Cairo time, in summer, in winter and on the day the clock moves", () => {
  const iso = (day: string, time: string) => new Date(cairoMoment(day, time) * 1000).toISOString();
  expect(iso("2026-12-23", "14:00")).toBe("2026-12-23T12:00:00.000Z");
  expect(iso("2026-07-01", "14:00")).toBe("2026-07-01T11:00:00.000Z");
  // Egypt's clock goes forward at midnight on the last Friday of April.
  expect(iso("2026-04-24", "09:00")).toBe("2026-04-24T06:00:00.000Z");
  expect(iso("2026-04-23", "23:30")).toBe("2026-04-23T21:30:00.000Z");
});

it("opens the new-client form with what the lead already said", () => {
  expect(newClientHref({ name: "Mona", academy_name: "Bright", phone: "+201", kind: "COURSES" })).toBe("/admin/clients/new?name=Bright&owner=Mona&phone=%2B201&for=courses");
  expect(newClientHref({ name: "Mona", academy_name: null, phone: null, kind: "UNKNOWN" })).toBe("/admin/clients/new?owner=Mona");
});
