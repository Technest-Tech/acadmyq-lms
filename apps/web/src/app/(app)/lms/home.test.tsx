import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dashboardFixture, overviewFixture, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "@/components/studio/testing";
import { makeSession, withAuth } from "@/test/auth";
import { LmsHome } from "./home";

// `/lms` has two homes: the studio's overview for a course platform, the dashboard a school that
// also sells courses already had.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsDashboard: vi.fn(),
}));

vi.mock("@/lib/studio-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/studio-api")>()),
  getStudioOverview: vi.fn(),
}));

import * as api from "@/lib/api";
import * as studioApi from "@/lib/studio-api";

beforeEach(() => {
  vi.mocked(api.getLmsDashboard).mockReset().mockResolvedValue(dashboardFixture());
  vi.mocked(studioApi.getStudioOverview).mockReset().mockResolvedValue(overviewFixture());
});

describe("/lms", () => {
  it("is the studio's overview for a course platform", async () => {
    render(withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities: STUDIO_CAPABILITIES }), <LmsHome />));

    expect(await screen.findByTestId("studio-overview")).toBeInTheDocument();
    expect(studioApi.getStudioOverview).toHaveBeenCalledWith(7);
  });

  it("stays the dashboard it was for a school that also sells courses", async () => {
    render(
      withAuth(
        makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities: ["invoicing", "payroll", "lms"] }),
        <LmsHome />,
      ),
    );

    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.queryByTestId("studio-overview")).toBeNull();
    expect(api.getLmsDashboard).toHaveBeenCalled();
    expect(studioApi.getStudioOverview).not.toHaveBeenCalled();
  });
});
