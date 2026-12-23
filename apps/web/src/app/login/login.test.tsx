import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { WHATSAPP } from "@/content/marketing/site";
import { ApiError } from "@/lib/api";
import { LoginScreen, planLapsedRenewal } from "./login-screen";

const replace = vi.fn();
const prefetch = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace, prefetch }),
}));

const login = vi.fn();
const getMe = vi.fn();
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    login: (...args: unknown[]) => login(...args),
    getMe: () => getMe(),
  };
});

const NOOR = { handle: "noor", name: "Noor Academy", logoUrl: null };

function renderLogin(
  brand: { handle: string; name: string; logoUrl: string | null } | null = null,
  locale: "ar" | "en" = "en",
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "ar" ? arMessages : enMessages}
    >
      <LoginScreen brand={brand} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  replace.mockClear();
  prefetch.mockClear();
  login.mockReset();
  getMe.mockReset();
  getMe.mockRejectedValue(new ApiError(401, "unauthenticated"));
});

describe("LoginPage (TC-2.1 / TC-2.2)", () => {
  it("submits credentials and redirects to the dashboard on success", async () => {
    login.mockResolvedValue({ role: "ACADEMY_OWNER", academyId: "a1" });
    const user = userEvent.setup();
    renderLogin();

    await user.type(
      screen.getByLabelText(enMessages.auth.email),
      "owner@noor.test",
    );
    await user.type(
      screen.getByLabelText(enMessages.auth.password),
      "password",
    );
    await user.click(
      screen.getByRole("button", { name: enMessages.auth.signIn }),
    );

    await waitFor(() =>
      expect(login).toHaveBeenCalledWith(
        "owner@noor.test",
        "password",
        undefined,
      ),
    );
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it("shows a neutral error and does not redirect on bad credentials", async () => {
    login.mockRejectedValue(new ApiError(422, "nope"));
    const user = userEvent.setup();
    renderLogin();

    await user.type(
      screen.getByLabelText(enMessages.auth.email),
      "owner@noor.test",
    );
    await user.type(screen.getByLabelText(enMessages.auth.password), "wrong");
    await user.click(
      screen.getByRole("button", { name: enMessages.auth.signIn }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      enMessages.auth.invalidCredentials,
    );
    expect(replace).not.toHaveBeenCalled();
  });
});

// ── the client's own door: branded, tenant-bound, and skipped for a live session ──
describe("LoginScreen on a client subdomain", () => {
  it("wears the client's identity and posts its handle with the attempt", async () => {
    login.mockResolvedValue({ role: "ACADEMY_OWNER", academyId: "a1" });
    const user = userEvent.setup();
    renderLogin(NOOR);

    // The card carries the client's identity — their name, and the neutral card line under it.
    expect(await screen.findByRole("heading", { name: NOOR.name })).toBeInTheDocument();
    expect(screen.getByText(enMessages.login.cardSubtitle)).toBeInTheDocument();
    // ...and none of the platform's sales copy.
    expect(screen.queryByText(enMessages.login.heroSubtitle)).not.toBeInTheDocument();

    await user.type(
      screen.getByLabelText(enMessages.auth.email),
      "owner@noor.test",
    );
    await user.type(screen.getByLabelText(enMessages.auth.password), "password");
    await user.click(
      screen.getByRole("button", { name: enMessages.auth.signIn }),
    );

    await waitFor(() =>
      expect(login).toHaveBeenCalledWith("owner@noor.test", "password", "noor"),
    );
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it("sends a visitor who already has a session straight to the dashboard", async () => {
    getMe.mockResolvedValue({ role: "ACADEMY_OWNER", academyId: "a1" });
    renderLogin(NOOR);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(login).not.toHaveBeenCalled();
  });

  it("sends a visitor who already has a session straight in on the platform door too", async () => {
    getMe.mockResolvedValue({ role: "SUPER_ADMIN", academyId: null });
    renderLogin(null);

    expect(screen.getByText(enMessages.auth.signInSubtitle)).toBeInTheDocument();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(login).not.toHaveBeenCalled();
  });
});

// ── one sign-in is always enough ──
describe("LoginScreen after the password is accepted", () => {
  async function signIn() {
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText(enMessages.auth.email), "owner@noor.test");
    await user.type(screen.getByLabelText(enMessages.auth.password), "password");
    await user.click(screen.getByRole("button", { name: enMessages.auth.signIn }));
    return user;
  }

  it("stays busy until the dashboard takes over, so nobody signs in a second time", async () => {
    login.mockResolvedValue({ role: "ACADEMY_OWNER", academyId: "a1" });
    await signIn();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    const button = screen.getByRole("button", { name: enMessages.auth.signingIn });
    expect(button).toBeDisabled();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it("warms the dashboard route as soon as the form opens", () => {
    renderLogin();
    expect(prefetch).toHaveBeenCalledWith("/dashboard");
  });

  it("says 'try again', not 'wrong password', when the CSRF retry still fails", async () => {
    login.mockRejectedValue(new ApiError(419, "CSRF token mismatch."));
    await signIn();

    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.auth.serverError);
    expect(screen.getByRole("button", { name: enMessages.auth.signIn })).toBeEnabled();
  });
});

// ── a course trainer whose plan ran out (V1-07): told why, and shown the way back ──
describe("LoginScreen for a lapsed course plan", () => {
  async function signIn() {
    const user = userEvent.setup();
    renderLogin(NOOR);
    await user.type(screen.getByLabelText(enMessages.auth.email), "trainer@noor.test");
    await user.type(screen.getByLabelText(enMessages.auth.password), "password");
    await user.click(screen.getByRole("button", { name: enMessages.auth.signIn }));
  }

  it("says the plan ended and links to the account's own pay page", async () => {
    login.mockRejectedValue(
      new ApiError(403, "Your course platform plan has ended.", {
        code: "plan_lapsed",
        pay_url: "https://app.example.test/a/tok123",
      }),
    );
    await signIn();

    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.auth.planLapsed);
    expect(screen.getByRole("link", { name: enMessages.auth.planLapsedPay })).toHaveAttribute(
      "href",
      "https://app.example.test/a/tok123",
    );
    expect(screen.queryByText(enMessages.auth.academySuspended)).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("points to us on WhatsApp when there is no pay page yet", async () => {
    login.mockRejectedValue(
      new ApiError(403, "Your course platform plan has ended.", { code: "plan_lapsed", pay_url: null }),
    );
    await signIn();

    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.auth.planLapsed);
    expect(screen.getByRole("link", { name: enMessages.auth.planLapsedContact })).toHaveAttribute(
      "href",
      WHATSAPP.url,
    );
    expect(screen.queryByRole("link", { name: enMessages.auth.planLapsedPay })).not.toBeInTheDocument();
  });

  it("keeps a deliberate suspension as it was: no renewal line", async () => {
    login.mockRejectedValue(new ApiError(403, "This academy is suspended.", { code: "academy_suspended" }));
    await signIn();

    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.auth.academySuspended);
    expect(screen.queryByRole("link", { name: enMessages.auth.planLapsedPay })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: enMessages.auth.planLapsedContact })).not.toBeInTheDocument();
  });

  it("follows only an http(s) pay link, and only on a plan_lapsed refusal", () => {
    const lapsed = (payUrl: unknown) => new ApiError(403, "x", { code: "plan_lapsed", pay_url: payUrl });
    expect(planLapsedRenewal(lapsed("https://app.example.test/a/t"))).toBe("https://app.example.test/a/t");
    expect(planLapsedRenewal(lapsed("javascript:alert(1)"))).toBeNull();
    expect(planLapsedRenewal(lapsed(undefined))).toBeNull();
    expect(planLapsedRenewal(new ApiError(403, "x", { code: "academy_suspended" }))).toBeUndefined();
    expect(planLapsedRenewal(new ApiError(422, "x", { code: "plan_lapsed" }))).toBeUndefined();
  });
});

// ── back to the page the visitor was after ──
describe("LoginScreen with a page to go back to", () => {
  const PAGE = "/admin/accounts?tab=payments";
  beforeEach(() => window.history.replaceState(null, "", `/login?next=${encodeURIComponent(PAGE)}`));
  afterEach(() => window.history.replaceState(null, "", "/"));

  async function signIn() {
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText(enMessages.auth.email), "someone@example.test");
    await user.type(screen.getByLabelText(enMessages.auth.password), "password");
    await user.click(screen.getByRole("button", { name: enMessages.auth.signIn }));
  }

  it("opens that page after the sign-in, for the account it belongs to", async () => {
    login.mockResolvedValue({ role: "SUPER_ADMIN", academyId: null });
    await signIn();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(PAGE));
  });

  it("opens the dashboard when somebody else signs in", async () => {
    login.mockResolvedValue({ role: "TEACHER", academyId: "a1" });
    await signIn();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(replace).not.toHaveBeenCalledWith(PAGE);
  });

  it("opens it at once for a visitor who is signed in already", async () => {
    getMe.mockResolvedValue({ role: "SUPER_ADMIN", academyId: null });
    renderLogin();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(PAGE));
  });
});

// ── too many wrong passwords ──
describe("LoginScreen after too many tries", () => {
  it.each([
    ["en", 61, "Too many attempts. Try again in 2 minutes"],
    ["en", 20, "Too many attempts. Try again in 1 minute,"],
    ["ar", 61, "حاول مرة أخرى بعد دقيقتين"],
  ] as const)("says how long to wait (%s, %i s)", async (locale, seconds, words) => {
    login.mockRejectedValue(
      new ApiError(429, "Too many sign-in attempts.", { code: "too_many_attempts", retry_after: seconds }),
    );
    const { auth } = locale === "ar" ? arMessages : enMessages;
    const user = userEvent.setup();
    renderLogin(null, locale);
    await user.type(screen.getByLabelText(auth.email), "someone@example.test");
    await user.type(screen.getByLabelText(auth.password), "wrong");
    await user.click(screen.getByRole("button", { name: auth.signIn }));

    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(screen.getByRole("button", { name: auth.signIn })).toBeEnabled();
  });
});
