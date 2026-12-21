import { cleanup, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnApiError, type LearnRedeemResult } from "@/lib/learn-api";
import { renderInSite } from "@/test/learn-site";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { AuthForm, RedeemForm, redeemBanner } from "./auth-forms";

/**
 * Redeeming a code (docs/lms/v1/REVIEW-829cad4 §3).
 *
 * A code is used up only for something it opens, so the form has more than "it worked" to say: the
 * course is not open and the code is untouched; the learner already had it and the code is
 * untouched; some of the code's courses open later. Each has to read in the site's language.
 */

const api = vi.hoisted(() => ({ learnRedeem: vi.fn(), learnRegister: vi.fn() }));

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
  api.learnRegister.mockReset();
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

// ── a lapsed site (V1-07): learners keep signing in, nobody new gets in, and the site says why ──
describe("the forms on a lapsed site", () => {
  const lapsedRefusal = () =>
    new LearnApiError(422, "This site is not taking new sign-ups or orders right now.", {
      code: "site_lapsed",
    });

  it("says a code is not taken right now, in the site's language", async () => {
    api.learnRedeem.mockRejectedValue(lapsedRefusal());

    await redeem("ar");

    expect(await screen.findByText(arMessages.learn.errors.siteLapsed)).toBeInTheDocument();
  });

  it("says why a new account was refused instead of 'check your details'", async () => {
    api.learnRegister.mockRejectedValue(lapsedRefusal());
    renderInSite(
      <AuthForm academy="noor" mode="register" onModeChange={() => {}} onDone={() => {}} />,
    );
    const auth = enMessages.learn.auth;
    fireEvent.change(screen.getByLabelText(auth.fullName), { target: { value: "Carol" } });
    fireEvent.change(screen.getByLabelText(auth.email), { target: { value: "carol@example.com" } });
    fireEvent.change(screen.getByLabelText(auth.password), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: auth.register }));

    expect(await screen.findByText(enMessages.learn.errors.siteLapsed)).toBeInTheDocument();
    expect(screen.queryByText(auth.registerFailed)).not.toBeInTheDocument();
  });

  it("does not offer to create an account on a lapsed site, and still does on a live one", () => {
    const auth = enMessages.learn.auth;
    renderInSite(<AuthForm academy="noor" mode="login" onModeChange={() => {}} onDone={() => {}} />, {
      value: { lapsed: true },
    });
    expect(screen.queryByRole("button", { name: auth.createOne })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: auth.signIn })).toBeInTheDocument();
    cleanup();

    renderInSite(<AuthForm academy="noor" mode="login" onModeChange={() => {}} onDone={() => {}} />);
    expect(screen.getByRole("button", { name: auth.createOne })).toBeInTheDocument();
  });

  it("has its lines in both languages", () => {
    for (const messages of [arMessages, enMessages]) {
      expect(messages.learn.errors.siteLapsed).toBeTruthy();
      expect(messages.learn.lapsed.banner).toBeTruthy();
      expect(messages.learn.orders.siteLapsed).toBeTruthy();
      expect(messages.auth.planLapsed).toBeTruthy();
      expect(messages.auth.planLapsedPay).toBeTruthy();
      expect(messages.auth.planLapsedContact).toBeTruthy();
    }
  });
});
