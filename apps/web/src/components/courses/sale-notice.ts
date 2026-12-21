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
