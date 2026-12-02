import { describe, expect, it } from "vitest";
import { dateFromToday, dayMonth, defaultTrialKind, trialMessage, whatsappLink } from "./helpers";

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
