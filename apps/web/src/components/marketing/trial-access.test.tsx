import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TrialAccess } from "./trial-access";
import { trialPost } from "./trial-post";

vi.mock("./trial-post", () => ({ trialPost: vi.fn() }));

it("normalizes Arabic digits and reveals the password only on request", async () => {
  vi.mocked(trialPost)
    .mockResolvedValueOnce(Response.json({ ticket: "ticket" }))
    .mockResolvedValueOnce(
      Response.json({
        status: "READY",
        url: "https://trial.example.test/login",
        user: "owner@example.test",
        password: "fake-password",
        expires: "2026-12-20T10:00:00Z",
      }),
    );
  render(
    <TrialAccess
      ar
      nonce="nonce"
      email="trial@example.test"
      restart={vi.fn()}
      back={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText("كود التأكيد"), {
    target: { value: "١٢٣ ٤٥٦" },
  });
  fireEvent.click(screen.getByText("أكّد الكود"));
  const pass = await screen.findByLabelText("كلمة المرور");
  expect(trialPost).toHaveBeenCalledWith(
    "verify",
    { nonce: "nonce", code: "123456" },
    expect.anything(),
  );
  expect(pass).toHaveAttribute("type", "password");
  fireEvent.click(screen.getByText("إظهار"));
  expect(pass).toHaveAttribute("type", "text");
  expect(screen.getByRole("link")).toHaveAttribute(
    "href",
    "https://trial.example.test/login",
  );
});

it("offers normal login after conversion without showing trial credentials", async () => {
  vi.mocked(trialPost).mockResolvedValueOnce(
    Response.json({
      status: "READY",
      url: "https://trial.example.test/login",
      user: "owner@example.test",
      password: null,
      expires: null,
    }),
  );
  render(
    <TrialAccess
      ar
      email=""
      ticket="ticket"
      restart={vi.fn()}
      back={vi.fn()}
    />,
  );
  expect(await screen.findByText("الدخول لأكاديميتك")).toBeInTheDocument();
  expect(screen.queryByLabelText("كلمة المرور")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("اسم المستخدم")).not.toBeInTheDocument();
  expect(screen.getByText("ادخل على أكاديميتك")).toHaveAttribute(
    "href",
    "https://trial.example.test/login",
  );
});
