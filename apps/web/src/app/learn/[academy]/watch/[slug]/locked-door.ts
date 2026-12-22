import { courseAction } from "@/components/learn/storefront";
import type { LearnCourseCard } from "@/lib/learn-api";

/**
 * What the player offers a signed-in learner who does not hold the course:
 *
 *  - `free`    join it here, one click;
 *  - `redeem`  type a code, on a course where a code is the way in;
 *  - `page`    go to the course's own page. That is where a course that is BOUGHT shows its buy
 *              button, the learner's open or refused order, and "not on sale right now": the player
 *              does not guess between them, and never asks for a code the site does not use.
 *
 * `null` is a course whose public page could not be read (unpublished since, or the request failed).
 */
export type LockedDoor = "free" | "redeem" | "page";

export function lockedDoor(
  course: Pick<
    LearnCourseCard,
    "is_free" | "sells_online" | "code_enabled" | "checkout_enabled" | "available"
  > | null,
): LockedDoor {
  if (course === null) return "page";
  const action = courseAction(course, false);
  return action === "free" || action === "redeem" ? action : "page";
}
