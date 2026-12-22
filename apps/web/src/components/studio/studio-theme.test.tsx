import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_INIT_SCRIPT } from "@/components/theme-provider";
import { makeSession, withAuth } from "@/test/auth";
import { StudioGate } from "./studio-gate";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "./testing";

// The studio's approved design is light. A device set to dark must not turn it dark on its own;
// a trainer who picks dark gets dark; and the school app goes on following the device.

vi.mock("./studio-shell", () => ({ StudioShell: () => <div data-testid="studio" /> }));
vi.mock("@/components/platform/platform-shell", () => ({ PlatformShell: () => <div data-testid="platform" /> }));

const root = document.documentElement;
const runInitScript = () => new Function(THEME_INIT_SCRIPT)();

beforeEach(() => {
  localStorage.clear();
  root.classList.remove("dark");
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  window.matchMedia = globalThis.matchMedia;
});
afterEach(() => vi.unstubAllGlobals());

const trainer = () => makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities: STUDIO_CAPABILITIES });
const open = (session: ReturnType<typeof makeSession>) =>
  render(withAuth(session, <StudioGate school={<div data-testid="school" />}>page</StudioGate>));

describe("the studio's theme on a device set to dark", () => {
  it("opens light for a trainer who never picked a theme", async () => {
    open(trainer());
    await screen.findByTestId("studio");
    await waitFor(() => expect(root).not.toHaveClass("dark"));
  });

  it.each(["dark", "system"])("keeps a trainer's own choice of %s", async (choice) => {
    localStorage.setItem("theme", choice);
    open(trainer());
    await screen.findByTestId("studio");
    expect(root).toHaveClass("dark");
  });

  it("opens the Super Admin's panel light too, from the first frame", async () => {
    localStorage.setItem("acq.workspace", "platform");
    runInitScript();
    expect(root).not.toHaveClass("dark");

    open(makeSession("SUPER_ADMIN"));
    await screen.findByTestId("platform");
    await waitFor(() => expect(root).not.toHaveClass("dark"));
  });

  it("leaves the school app following the device, even after a studio was open here", async () => {
    localStorage.setItem("acq.workspace", "studio");
    open(makeSession("ACADEMY_OWNER", { capabilities: [] }));
    await screen.findByTestId("school");
    await waitFor(() => expect(root).toHaveClass("dark"));
  });

  it("paints the first frame the same way, before the app loads", () => {
    runInitScript();
    expect(root).toHaveClass("dark");

    localStorage.setItem("acq.workspace", "studio");
    runInitScript();
    expect(root).not.toHaveClass("dark");

    localStorage.setItem("theme", "dark");
    runInitScript();
    expect(root).toHaveClass("dark");
  });
});
