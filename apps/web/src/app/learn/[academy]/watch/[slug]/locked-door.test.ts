import { describe, expect, it } from "vitest";
import { lockedDoor } from "./locked-door";

/**
 * A signed-in learner opens a player link for a course they do not hold (a link they kept after a
 * refund, a friend's link). The player used to say "use a code" to everyone who was not on a free
 * course, which is a dead end on a site that sells by transfer and has no codes (V1-08).
 */
describe("lockedDoor", () => {
  it("lets a free course be joined on the spot", () => {
    expect(lockedDoor({ is_free: true, available: true })).toBe("free");
  });

  it("asks for a code only where a code is the way in", () => {
    expect(
      lockedDoor({ is_free: false, sells_online: false, code_enabled: true, available: true }),
    ).toBe("redeem");
    // An older API sends neither flag: codes were the only door then.
    expect(lockedDoor({ is_free: false })).toBe("redeem");
  });

  it("sends a course that is bought to its page, where the buy button and any open order are", () => {
    expect(
      lockedDoor({ is_free: false, sells_online: true, code_enabled: false, available: true }),
    ).toBe("page");
    // Sold AND takes codes: the page offers both, the player does not pick for the learner.
    expect(
      lockedDoor({ is_free: false, sells_online: true, code_enabled: true, available: true }),
    ).toBe("page");
  });

  it("sends a course with no door open to its page, which says so", () => {
    expect(lockedDoor({ is_free: false, code_enabled: true, available: false })).toBe("page");
    expect(lockedDoor({ is_free: true, available: false })).toBe("page");
    expect(lockedDoor(null)).toBe("page");
  });
});
