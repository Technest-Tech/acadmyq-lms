import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ToastProvider } from "@/components/ui/toast";
import type { LmsAcademyDetail, LmsStorageUsage } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { ClientLmsTab } from "./client-lms";

// The client page's course-platform tab, storage tile (docs/lms/v1 V1-06): the figure is what the
// client's cap counts, and from 80% of the cap the line under it says how close the client is.

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsAcademy: vi.fn(),
}));

import * as api from "@/lib/api";

const GIB = 1024 ** 3;

function detail(storage: LmsStorageUsage | undefined, maxStorageGb: number | null = 5): LmsAcademyDetail {
  return {
    academy: {
      id: "c1",
      name: "Bright Steps",
      subdomain: "bright",
      created_at: "2026-03-01T00:00:00Z",
      currency: "EGP",
      plan_name: null,
      lms_plan_name: null,
      lms_status: "ACTIVE",
      lms_enabled: true,
      trial_start: null,
      trial_end: null,
      lms_limits: maxStorageGb === null ? {} : { maxStorageGb },
      lms_overrides: null,
    },
    subscription: null,
    stats: {
      courses_total: 4,
      courses_published: 3,
      courses_draft: 1,
      lessons: 40,
      learners: 25,
      active_learners: 20,
      enrollments: 30,
      active_enrollments: 28,
      codes: 50,
      active_codes: 20,
      redeemed_codes: 30,
      storage_bytes: storage?.used_bytes ?? 0,
      media_processing: 0,
      media_failed: 0,
      certificates: 5,
      quiz_attempts: 12,
      completed_lessons: 90,
    },
    courses: [],
    learners: [],
    recent_enrollments: [],
    site: { subdomain: "bright", url: "https://bright.acadmyq.com", root_domain: "acadmyq.com", configured: true },
    storage,
  } as LmsAcademyDetail;
}

const usage = (used: number, over: Partial<LmsStorageUsage> = {}): LmsStorageUsage => ({
  used_bytes: used,
  limit_bytes: 5 * GIB,
  percent: Math.floor((used * 100) / (5 * GIB)),
  state: "ok",
  over_bytes: 0,
  near_percent: 80,
  ...over,
});

const wrap = () => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    <AuthContext.Provider value={authValue(makeSession("SUPER_ADMIN", { permissions: ["platform.manage"] }))}>
      <ToastProvider>
        <ClientLmsTab clientId="c1" />
      </ToastProvider>
    </AuthContext.Provider>
  </NextIntlClientProvider>
);

describe("ClientLmsTab — storage against the cap", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows only the cap while the client is well inside it", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(2 * GIB)));
    render(wrap());

    const tile = await screen.findByTestId("lms-storage-tile");
    expect(tile).toHaveTextContent("of 5 GB");
    expect(tile).not.toHaveTextContent("close to the cap");
  });

  it("says the client is close to the cap from 80% of it", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(4.3 * GIB, { state: "near", percent: 86 })));
    render(wrap());

    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("86% of 5 GB, close to the cap");
  });

  it("says the storage is full at the cap, and by how much it is over past it", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(5 * GIB, { state: "full", percent: 100 })));
    const first = render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("Full: 100% of 5 GB");
    first.unmount();

    vi.mocked(api.getLmsAcademy).mockResolvedValue(
      detail(usage(5 * GIB + 3e8, { state: "full", percent: 105, over_bytes: 3e8 })),
    );
    render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("Over 5 GB by 300 MB");
  });

  it("stays as it was for a client with no cap, and for an API that sends no usage block", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(9 * GIB, { limit_bytes: null }), null));
    const first = render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent(enMessages.adminLms.detail.uncapped);
    first.unmount();

    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(undefined));
    render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("of 5 GB");
  });
});
