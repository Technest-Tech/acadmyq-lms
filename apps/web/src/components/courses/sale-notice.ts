import type { CourseRow } from "@/lib/api";

/**
 * What the editor tells the trainer about a course that cannot be acquired, and where the fix is.
 *
 * The rule itself is the server's (App\Services\Lms\CourseSale) and travels as `sale_blocker`; this
 * only picks the words. `fix` says whether the way out is in the course's own content (add a lesson,
 * wait for or retry a video) or on the payments page — the "Payment methods" shortcut is offered
 * only for the second.
 */
export type SaleNoticeKey =
  | "editor.offSaleNoLessons"
  | "editor.offSaleNotReady"
  | "editor.offSaleNoRoute"
  | "editor.notReadyToPublish"
  | "editor.needsSaleRoute";

export interface SaleNotice {
  key: SaleNoticeKey;
  fix: "content" | "payments";
}

export function courseSaleNotice(
  course: Pick<
    CourseRow,
    "status" | "sale_blocker" | "is_free" | "sells_online" | "code_enabled"
  >,
): SaleNotice | null {
  // A live course reports its own blocker: it is published, and not on offer.
  if (course.status === "PUBLISHED") {
    switch (course.sale_blocker) {
      case "NO_LESSONS":
        return { key: "editor.offSaleNoLessons", fix: "content" };
      case "NO_READY_LESSON":
        return { key: "editor.offSaleNotReady", fix: "content" };
      case "NO_PAYMENT_ROUTE":
        return { key: "editor.offSaleNoRoute", fix: "payments" };
      default:
        return null;
    }
  }

  // Before publishing: what the API would refuse the publish for. (No lessons at all has its own
  // hint next to the Publish button.)
  if (course.sale_blocker === "NO_READY_LESSON") {
    return { key: "editor.notReadyToPublish", fix: "content" };
  }
  if (!course.is_free && !course.sells_online && !course.code_enabled) {
    return { key: "editor.needsSaleRoute", fix: "payments" };
  }
  return null;
}

/** One thing between a course and being on sale. */
export interface MissingForSale {
  key: SaleNoticeKey | "editor.publishHint";
  fix: "content" | "payments";
}

/**
 * EVERY thing missing before a course that is not published can be sold, as far as the last saved
 * version goes. `sale_blocker` names only the first reason (an empty course hides a missing payment
 * method behind it); a trainer who fixes one should not then discover the next. The rules are the
 * same two the publish endpoint refuses on, plus "it has a lesson". A published course has one
 * answer, `courseSaleNotice`.
 */
export function missingBeforeSale(
  course: Pick<CourseRow, "sale_blocker" | "is_free" | "sells_online" | "code_enabled">,
  lessonCount: number,
): MissingForSale[] {
  const missing: MissingForSale[] = [];
  if (lessonCount === 0) {
    missing.push({ key: "editor.publishHint", fix: "content" });
  } else if (course.sale_blocker === "NO_READY_LESSON") {
    missing.push({ key: "editor.notReadyToPublish", fix: "content" });
  }
  if (!course.is_free && !course.sells_online && !course.code_enabled) {
    missing.push({ key: "editor.needsSaleRoute", fix: "payments" });
  }
  return missing;
}
