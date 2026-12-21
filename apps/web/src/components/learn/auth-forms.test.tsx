import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnApiError, type LearnRedeemResult } from "@/lib/learn-api";
import { renderInSite } from "@/test/learn-site";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { RedeemForm, redeemBanner } from "./auth-forms";

/**
 * Redeeming a code (docs/lms/v1/REVIEW-829cad4 §3).
 *
 * A code is used up only for something it opens, so the form has more than "it worked" to say: the
 * course is not open and the code is untouched; the learner already had it and the code is
 * untouched; some of the code's courses open later. Each has to read in the site's language.
 */

const api = vi.hoisted(() => ({ learnRedeem: vi.fn() }));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

const AR = arMessages.learn.redeem;
const EN = enMessages.learn.redeem;

function result(patch: Partial<LearnRedeemResult> = {}): LearnRedeemResult {
  return {
    ok: true,
    already_redeemed: false,
    already_enrolled: false,
    courses: [{ id: "c1", title: "Tajweed", slug: "tajweed" }],
    pending_count: 0,
    ...patch,
  };
}

async function redeem(locale: "ar" | "en" = "en") {
  renderInSite(<RedeemForm academy="noor" onDone={() => {}} />, { locale });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "ABCD-1234" } });
  fireEvent.click(
    screen.getByRole("button", { name: locale === "ar" ? AR.submit : EN.submit }),
  );
}

beforeEach(() => {
  api.learnRedeem.mockReset();
});

describe("RedeemForm", () => {
  it("lists what the code unlocked", async () => {
    api.learnRedeem.mockResolvedValue(result());

    await redeem();

    expect(await screen.findByText(EN.unlocked)).toBeInTheDocument();
    expect(screen.getByText("Tajweed")).toBeInTheDocument();
    expect(api.learnRedeem).toHaveBeenCalledWith("noor", "ABCD-1234");
  });

  it("says in Arabic that the course is not open and the code was not used", async () => {
    api.learnRedeem.mockRejectedValue(
      new LearnApiError(422, "The course this code opens is not available right now.", {
        code: "code_course_unavailable",
      }),
    );

    await redeem("ar");

    expect(await screen.findByText(AR.notOpenYet)).toBeInTheDocument();
    expect(
      screen.queryByText("The course this code opens is not available right now."),
    ).not.toBeInTheDocument();
    // Still on the form: the learner can try again later with the same code.
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("keeps the API's own sentence for the refusals that have no code", async () => {
    api.learnRedeem.mockRejectedValue(
      new LearnApiError(422, "That code has been fully used.", {
        errors: { code: ["That code has been fully used."] },
      }),
    );

    await redeem();

    expect(await screen.findByText("That code has been fully used.")).toBeInTheDocument();
  });

  it("tells a learner who already has the course that the code was left unused", async () => {
    api.learnRedeem.mockResolvedValue(result({ already_enrolled: true }));

    await redeem("ar");

    expect(await screen.findByText(AR.alreadyEnrolled)).toBeInTheDocument();
    expect(screen.getByText("Tajweed")).toBeInTheDocument();
    expect(screen.queryByText(AR.unlocked)).not.toBeInTheDocument();
  });

  it("says some of the code's courses open later, and that the same code opens them", async () => {
    api.learnRedeem.mockResolvedValue(result({ pending_count: 2 }));

    await redeem();

    expect(await screen.findByText(EN.unlocked)).toBeInTheDocument();
    expect(screen.getByText(/2 more courses on this code are not open yet\./)).toBeInTheDocument();
    expect(screen.getByText(/It will not be counted twice\./)).toBeInTheDocument();
  });

  it("does not claim anything was unlocked when the code had been used and nothing new is open", async () => {
    api.learnRedeem.mockResolvedValue(
      result({ already_redeemed: true, courses: [], pending_count: 1 }),
    );

    await redeem();

    expect(await screen.findByText(EN.alreadyUsed)).toBeInTheDocument();
    expect(screen.queryByText(EN.unlocked)).not.toBeInTheDocument();
    expect(screen.getByText(/One more course on this code is not open yet\./)).toBeInTheDocument();
  });
});

describe("redeemBanner", () => {
  it("reads an answer from an older API, which sends neither new field, as unlocked", () => {
    expect(
      redeemBanner({ courses: [{ id: "c1", title: "Tajweed", slug: "tajweed" }] }),
    ).toEqual({ variant: "success", key: "redeem.unlocked" });
  });

  it("has every line it can show in both languages", () => {
    for (const messages of [AR, EN]) {
      for (const key of ["unlocked", "alreadyEnrolled", "alreadyUsed", "pending", "notOpenYet"] as const) {
        expect(messages[key]).toBeTruthy();
      }
    }
  });
});
