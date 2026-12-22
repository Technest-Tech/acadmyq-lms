import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnApiError } from "@/lib/learn-api";
import { describeBothLooks, renderInSite, type LearnFixture } from "@/test/learn-site";
import arMessages from "../../../../../messages/ar.json";
import ForgotPasswordPage from "../forgot-password/page";
import ResetPasswordPage from "./page";

/** Asking for a new password, and choosing it. */

const api = vi.hoisted(() => ({ learnForgotPassword: vi.fn(), learnResetPassword: vi.fn() }));
const query = vi.hoisted(() => ({ value: "" }));
vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(query.value),
}));

const T = arMessages.learn;
const forgot = (fixture: LearnFixture = {}) =>
  renderInSite(<ForgotPasswordPage />, { locale: "ar", ...fixture });
const reset = (fixture: LearnFixture = {}) =>
  renderInSite(<ResetPasswordPage />, { locale: "ar", ...fixture });
const type = (field: Element, value: string) => fireEvent.change(field, { target: { value } });
const passwords = () => [...document.querySelectorAll('input[type="password"]')];

beforeEach(() => {
  query.value = "token=abc";
  for (const fn of Object.values(api)) fn.mockReset();
});

describeBothLooks("a forgotten password", () => {
  it("answers the same whoever the address belongs to", async () => {
    api.learnForgotPassword.mockResolvedValue({ ok: true });
    forgot();
    type(screen.getByRole("textbox"), " nobody@example.com ");
    fireEvent.click(screen.getByRole("button", { name: T.forgot.send }));
    expect(await screen.findByText(T.forgot.sentBody)).toBeInTheDocument();
    expect(api.learnForgotPassword).toHaveBeenCalledWith("noor", "nobody@example.com");
    expect(screen.getByRole("link", { name: T.auth.signIn })).toHaveAttribute(
      "href",
      "/learn/noor/login",
    );
  });

  it("saves the new one with the link's token", async () => {
    api.learnResetPassword.mockResolvedValue({ ok: true });
    reset();
    const [first, again] = passwords();
    type(first!, "long-enough");
    type(again!, "something-else");
    expect(screen.getByText(T.reset.mismatch)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: T.reset.submit })).toBeDisabled();
    type(again!, "long-enough");
    fireEvent.click(screen.getByRole("button", { name: T.reset.submit }));
    expect(await screen.findByText(T.reset.doneBody)).toBeInTheDocument();
    expect(api.learnResetPassword).toHaveBeenCalledWith("noor", {
      token: "abc",
      password: "long-enough",
      password_confirmation: "long-enough",
    });
  });

  it("says the link is cut short, and leads to a new one", () => {
    query.value = "";
    reset();
    expect(screen.getByText(T.reset.missingToken)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: T.forgot.title })).toHaveAttribute(
      "href",
      "/learn/noor/forgot-password",
    );
  });
});

describe("a forgotten password in the new look", () => {
  it("names every box, and offers a new link when this one is spent", async () => {
    api.learnResetPassword.mockRejectedValue(
      new LearnApiError(422, "x", { code: "reset_link_invalid" }),
    );
    reset({ value: { look: "new" } });
    type(screen.getByLabelText(T.reset.newPassword), "long-enough");
    type(screen.getByLabelText(T.reset.confirmPassword), "long-enough");
    fireEvent.click(screen.getByRole("button", { name: T.reset.submit }));
    expect(await screen.findByText(T.errors.resetLinkInvalid)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: T.forgot.title })).toBeInTheDocument();
  });
});
