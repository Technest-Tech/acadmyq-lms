import { describe, expect, it } from "vitest";

import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { courseSaleNotice } from "./sale-notice";

type Course = Parameters<typeof courseSaleNotice>[0];

function course(patch: Partial<Course> = {}): Course {
  return {
    status: "PUBLISHED",
    sale_blocker: null,
    is_free: false,
    sells_online: true,
    code_enabled: false,
    ...patch,
  };
}

describe("courseSaleNotice", () => {
  it("says nothing about a course that is on sale", () => {
    expect(courseSaleNotice(course())).toBeNull();
    expect(courseSaleNotice(course({ status: "DRAFT" }))).toBeNull();
  });

  it("tells a live course's three blockers apart, and where each is fixed", () => {
    expect(courseSaleNotice(course({ sale_blocker: "NO_LESSONS" }))).toEqual({
      key: "editor.offSaleNoLessons",
      fix: "content",
    });
    expect(courseSaleNotice(course({ sale_blocker: "NO_PAYMENT_ROUTE" }))).toEqual({
      key: "editor.offSaleNoRoute",
      fix: "payments",
    });
    // Lessons exist, but each waits on a video that is processing or failed: the payments page
    // has nothing to do with it, so it is not offered.
    expect(courseSaleNotice(course({ sale_blocker: "NO_READY_LESSON" }))).toEqual({
      key: "editor.offSaleNotReady",
      fix: "content",
    });
  });

  it("warns before publishing a course whose lessons cannot be opened yet", () => {
    expect(
      courseSaleNotice(course({ status: "DRAFT", sale_blocker: "NO_READY_LESSON" })),
    ).toEqual({ key: "editor.notReadyToPublish", fix: "content" });
    // …ahead of the missing payment route: there is nothing to sell yet either way.
    expect(
      courseSaleNotice(
        course({
          status: "DRAFT",
          sale_blocker: "NO_READY_LESSON",
          sells_online: false,
        }),
      ),
    ).toEqual({ key: "editor.notReadyToPublish", fix: "content" });
  });

  it("still asks a paid draft for a way to be bought", () => {
    expect(
      courseSaleNotice(
        course({ status: "DRAFT", sale_blocker: "NO_PAYMENT_ROUTE", sells_online: false }),
      ),
    ).toEqual({ key: "editor.needsSaleRoute", fix: "payments" });
    expect(
      courseSaleNotice(
        course({ status: "DRAFT", is_free: true, sells_online: false }),
      ),
    ).toBeNull();
  });

  it("has Arabic and English words for every notice and for the refused publish", () => {
    for (const messages of [arMessages, enMessages]) {
      const { editor, alerts } = messages.courses;
      for (const text of [
        editor.offSaleNoLessons,
        editor.offSaleNotReady,
        editor.offSaleNoRoute,
        editor.notReadyToPublish,
        editor.needsSaleRoute,
        alerts.contentNotReady,
      ]) {
        expect(text).toEqual(expect.any(String));
        expect(text.length).toBeGreaterThan(10);
      }
    }
  });
});
