import { render, screen, waitFor, act, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AcademyPreview } from "./academy-preview";

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch }));
const assign = vi.fn();

beforeEach(() => {
  apiFetch.mockReset();
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: /Quran academy/ }));

it("goes straight in when an academy is waiting, and sends one request however often it is clicked", async () => {
  apiFetch.mockResolvedValue({ role: "ACADEMY_OWNER" });
  render(<AcademyPreview ar={false} />);
  open();
  open();
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/dashboard"));
  expect(apiFetch).toHaveBeenCalledTimes(1);
});

it("waits for the next academy when none is left, then opens it", async () => {
  vi.useFakeTimers();
  apiFetch
    .mockResolvedValueOnce({ status: "preparing" })
    .mockResolvedValueOnce({ ready: false })
    .mockResolvedValueOnce({ ready: true })
    .mockResolvedValueOnce({ role: "ACADEMY_OWNER" });
  render(<AcademyPreview ar={false} />);
  open();
  await act(() => vi.advanceTimersByTimeAsync(6100));
  expect(apiFetch.mock.calls.map(([path]) => path)).toEqual([
    "/api/public/showcase",
    "/api/public/showcase/quran",
    "/api/public/showcase/quran",
    "/api/public/showcase",
  ]);
  expect(assign).toHaveBeenCalledWith("/dashboard");
});

it("stops waiting after two minutes and offers a walkthrough instead", async () => {
  vi.useFakeTimers();
  apiFetch.mockImplementation((path: string) =>
    Promise.resolve(path.endsWith("/quran") ? { ready: false } : { status: "preparing" }),
  );
  render(<AcademyPreview ar={false} />);
  open();
  await act(() => vi.advanceTimersByTimeAsync(130_000));
  expect(screen.getByRole("link", { name: "ask us to show you" })).toBeTruthy();
  expect(assign).not.toHaveBeenCalled();
});
