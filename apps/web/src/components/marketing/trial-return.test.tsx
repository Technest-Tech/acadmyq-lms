import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ar } from "@/content/marketing/ar";
import { DemoForm } from "./demo-form";
import { trialPost } from "./trial-post";
import { readTrial, saveTrial } from "./trial-saved";

vi.mock("next/navigation", () => ({ usePathname: () => "/contact" }));
vi.mock("./trial-post", () => ({ trialPost: vi.fn() }));

const ready = {
  status: "READY",
  url: "https://trial.example.test/login",
  user: "owner@example.test",
  password: "fake-password",
  expires: "2026-12-20T10:00:00Z",
};

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/contact?intent=trial");
  vi.mocked(trialPost).mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: true })),
  );
});
afterEach(() => vi.unstubAllGlobals());

const open = () => render(<DemoForm t={ar} locale="ar" trial />);

it("picks up the build after the page was closed, without asking for another code", async () => {
  saveTrial({
    email: "v@example.test",
    ticket: "saved",
    until: Date.now() + 60_000,
  });
  vi.mocked(trialPost).mockResolvedValue(Response.json(ready));
  open();
  expect(await screen.findByText("أكاديميتك جاهزة")).toBeInTheDocument();
  expect(trialPost).toHaveBeenCalledWith(
    "progress",
    { ticket: "saved" },
    expect.anything(),
  );
  expect(localStorage.getItem("aq-trial")).not.toContain("fake-password");
});

it("opens the link from the email and takes it out of the address bar", async () => {
  const ticket = "a".repeat(64);
  window.history.replaceState(
    null,
    "",
    "/contact?intent=trial#trial=" + ticket,
  );
  vi.mocked(trialPost).mockResolvedValue(
    Response.json({ ...ready, password: null }),
  );
  open();
  expect(await screen.findByText("أكاديميتك جاهزة")).toBeInTheDocument();
  expect(window.location.hash).toBe("");
  expect(screen.queryByLabelText("كلمة المرور")).toBeNull();
  expect(
    screen.getByText(/كلمة المرور هي اللي إنت اخترتها/),
  ).toBeInTheDocument();
});

it("sends an old link to the email code, and says when there is no trial", async () => {
  saveTrial({ email: "", ticket: "old", until: Date.now() + 60_000 });
  vi.mocked(trialPost)
    .mockResolvedValueOnce(Response.json({}, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ nonce: "nonce" }))
    .mockResolvedValueOnce(Response.json({ status: "NONE" }));
  open();
  fireEvent.click(await screen.findByText("ارجع لتجربتك"));
  expect(readTrial()).toBeNull();

  fireEvent.change(
    await screen.findByLabelText("البريد الإلكتروني", {
      selector: "#trial-back-email",
    }),
    { target: { value: "v@example.test" } },
  );
  fireEvent.click(screen.getByText("ابعت الكود"));
  fireEvent.change(await screen.findByLabelText("كود التأكيد"), {
    target: { value: "123456" },
  });
  expect(readTrial()).toMatchObject({ nonce: "nonce" });
  fireEvent.click(screen.getByText("أكّد الكود"));
  await waitFor(() =>
    expect(
      screen.getByText(/مفيش تجربة مفتوحة بالبريد ده/),
    ).toBeInTheDocument(),
  );
  expect(trialPost).toHaveBeenCalledWith("back", { email: "v@example.test" });
});

it("drops what it remembered once it is out of date", () => {
  saveTrial({
    email: "v@example.test",
    nonce: "n",
    until: Date.now() - 1,
  });
  expect(readTrial()).toBeNull();
  expect(localStorage.getItem("aq-trial")).toBeNull();
});
