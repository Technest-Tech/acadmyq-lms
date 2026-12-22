import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/app-shell";
import { makeSession, withAuth } from "@/test/auth";
import { isStudioAccount } from "./account";
import { StudioGate } from "./studio-gate";
import { dashboardFixture, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "./testing";

// Who works in the studio and who keeps the school's shell (docs/lms/v1, the owner's decision of
// 22 December: the course platform gets its own design; nobody else's screen changes).

let pathname = "/lms";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => pathname,
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsDashboard: vi.fn(),
  getCourseSalesSummary: vi.fn(),
  getBookingSummary: vi.fn(),
  getNotificationsSummary: vi.fn(),
}));

import * as api from "@/lib/api";

beforeEach(() => {
  pathname = "/lms";
  localStorage.clear();
  delete document.documentElement.dataset.look;
  delete document.documentElement.dataset.palette;
  vi.mocked(api.getLmsDashboard).mockResolvedValue(dashboardFixture());
  vi.mocked(api.getCourseSalesSummary).mockResolvedValue({ currency: "EGP", stats: { under_review: 0 }, by_course: [] } as never);
  vi.mocked(api.getBookingSummary).mockResolvedValue({ stats: { new: 0 } } as never);
  vi.mocked(api.getNotificationsSummary).mockResolvedValue({ total: 0 } as never);
});

vi.mock("@/components/platform/platform-shell", () => ({
  PlatformShell: ({ children }: { children: ReactNode }) => <div data-testid="platform-shell">{children}</div>,
}));

const School = () => <div data-testid="school-shell">school</div>;

function renderGate(session: ReturnType<typeof makeSession> | null, overrides = {}) {
  return render(
    withAuth(
      session,
      <StudioGate school={<School />}>
        <p>page</p>
      </StudioGate>,
      overrides,
    ),
  );
}

describe("StudioGate: a course platform works in the studio", () => {
  it("gives the trainer the studio, around the page", async () => {
    renderGate(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities: STUDIO_CAPABILITIES }));

    expect(await screen.findByTestId("studio-shell")).toBeInTheDocument();
    expect(screen.getByText("page")).toBeInTheDocument();
    expect(screen.queryByTestId("school-shell")).toBeNull();
  });

  it("gives the trainer's staff the studio too, whatever their role", async () => {
    renderGate(makeSession("CR_assistant", { permissions: ["learner.read"], capabilities: STUDIO_CAPABILITIES }));

    expect(await screen.findByTestId("studio-shell")).toBeInTheDocument();
  });

  it("shows a Super Admin who entered a course platform what its owner sees, with the way out", async () => {
    renderGate(
      makeSession("SUPER_ADMIN", { academyId: "academy-9", permissions: TRAINER_PERMISSIONS, capabilities: STUDIO_CAPABILITIES }),
    );

    expect(await screen.findByTestId("studio-shell")).toBeInTheDocument();
    expect(screen.getByTestId("entered-academy")).toBeInTheDocument();
  });
});

describe("StudioGate: everyone else keeps the shell they have", () => {
  const others: [string, ReturnType<typeof makeSession> | null][] = [
    ["a school", makeSession("ACADEMY_OWNER")],
    ["a school that also sells courses", makeSession("ACADEMY_OWNER", { capabilities: ["invoicing", "payroll", "lms"] })],
    ["a video-only academy", makeSession("ACADEMY_OWNER", { capabilities: ["video.conferencing", "video.only"] })],
    ["a teacher", makeSession("TEACHER")],
    ["a Super Admin inside a school", makeSession("SUPER_ADMIN", { academyId: "academy-1", capabilities: ["invoicing"] })],
    ["nobody (signed out)", null],
  ];

  it.each(others)("%s", (_name, session) => {
    renderGate(session);

    expect(screen.getByTestId("school-shell")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-shell")).toBeNull();
    expect(isStudioAccount(session)).toBe(false);
  });

  it("waits in the school's shell while the session is loading, even for a course platform", () => {
    renderGate(makeSession("ACADEMY_OWNER", { capabilities: STUDIO_CAPABILITIES }), { loading: true });

    expect(screen.getByTestId("school-shell")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-shell")).toBeNull();
  });

  it("renders a school's shell through the gate exactly as it renders without it", async () => {
    const session = makeSession("ACADEMY_OWNER");
    const snapshot = (container: HTMLElement) =>
      // React's generated ids differ from one render to the next; nothing else may.
      container.innerHTML.replace(/(«|:|_)r[0-9a-z]+(»|:|_)/gi, "id").replace(/base-ui-[^"]+/g, "id");

    const bare = render(withAuth(session, <AppShell><p>page</p></AppShell>));
    await bare.findByTestId("sidebar");
    const before = snapshot(bare.container);
    const look = { ...document.documentElement.dataset };
    bare.unmount();

    const gated = render(withAuth(session, <StudioGate school={<AppShell><p>page</p></AppShell>}><p>page</p></StudioGate>));
    await gated.findByTestId("sidebar");

    expect(snapshot(gated.container)).toBe(before);
    expect({ ...document.documentElement.dataset }).toEqual(look);
    expect(document.documentElement.dataset.palette).toBeUndefined();
    expect(gated.queryByTestId("studio-shell")).toBeNull();
  });
});

describe("StudioGate: the Super Admin's own panel (docs/superadmin-v2)", () => {
  it("gives a Super Admin outside any academy the platform's panel, around the page", async () => {
    renderGate(makeSession("SUPER_ADMIN"));

    expect(await screen.findByTestId("platform-shell")).toHaveTextContent("page");
    expect(screen.queryByTestId("school-shell")).toBeNull();
  });

  it.each([
    ["a Super Admin inside an academy", makeSession("SUPER_ADMIN", { academyId: "academy-9", capabilities: [] })],
    ["an academy's owner", makeSession("ACADEMY_OWNER")],
    ["a teacher", makeSession("TEACHER")],
  ])("keeps %s in the academy's own shell", (_who, session) => {
    renderGate(session);

    expect(screen.getByTestId("school-shell")).toBeInTheDocument();
    expect(screen.queryByTestId("platform-shell")).toBeNull();
  });

  it("leaves the loading screen and the bounce to the login page to the school's shell", () => {
    renderGate(makeSession("SUPER_ADMIN"), { loading: true }).unmount();
    renderGate(null);

    expect(screen.getByTestId("school-shell")).toBeInTheDocument();
    expect(screen.queryByTestId("platform-shell")).toBeNull();
  });
});
