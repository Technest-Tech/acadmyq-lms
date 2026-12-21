import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import type { LmsDashboard, LmsStorageUsage } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../../messages/en.json";
import { LmsDashboardScreen } from "./screen";

// The course platform's home, storage notice (docs/lms/v1 V1-06): the trainer is warned before the
// plan's media storage runs out, and told plainly when it has — nothing of theirs stops working.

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

import * as api from "@/lib/api";

const D = enMessages.lms.dashboard;
const GIB = 1024 ** 3;

const dashboard = (storage: LmsStorageUsage): LmsDashboard => ({
  stats: {
    courses: 2,
    published_courses: 1,
    draft_courses: 1,
    lessons: 8,
    learners: 5,
    active_learners: 4,
    enrollments: 6,
    active_enrollments: 5,
    codes: 0,
    active_codes: 0,
    redeemed_codes: 0,
    certificates: 0,
    products: 0,
    published_products: 0,
    draft_products: 0,
    product_owners: 0,
  },
  storage,
  site: {
    subdomain: "bright",
    url: "https://bright.acadmyq.com",
    root_domain: "acadmyq.com",
    configured: true,
    published_courses: 1,
  },
  recent_enrollments: [],
  top_courses: [],
});

const wrap = () => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    <AuthContext.Provider value={authValue(makeSession("ACADEMY_OWNER", { permissions: ["course.read"] }))}>
      <LmsDashboardScreen />
    </AuthContext.Provider>
  </NextIntlClientProvider>
);

describe("LmsDashboardScreen — storage notice", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says nothing while there is room", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      dashboard({ used_bytes: GIB, limit_bytes: 5 * GIB, percent: 20, state: "ok", over_bytes: 0 }),
    );
    render(wrap());

    expect(await screen.findByText("of 5 GB")).toBeInTheDocument();
    expect(screen.queryByTestId("storage-notice")).toBeNull();
  });

  it("warns before the limit", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      dashboard({ used_bytes: 4.3 * GIB, limit_bytes: 5 * GIB, percent: 86, state: "near", over_bytes: 0 }),
    );
    render(wrap());

    const notice = await screen.findByTestId("storage-notice");
    expect(notice).toHaveAttribute("data-state", "near");
    expect(notice).toHaveTextContent(D.storageNear.replace("{percent}", "86"));
  });

  it("says the storage is full, and that current files keep working", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      dashboard({ used_bytes: 5 * GIB, limit_bytes: 5 * GIB, percent: 100, state: "full", over_bytes: 0 }),
    );
    render(wrap());

    const notice = await screen.findByTestId("storage-notice");
    expect(notice).toHaveAttribute("data-state", "full");
    expect(notice).toHaveTextContent(D.storageFull);
  });

  it("says by how much a finished video put the academy over", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      dashboard({
        used_bytes: 5 * GIB + 300 * 1024 * 1024,
        limit_bytes: 5 * GIB,
        percent: 105,
        state: "full",
        over_bytes: 300 * 1024 * 1024,
      }),
    );
    render(wrap());

    expect(await screen.findByTestId("storage-notice")).toHaveTextContent(D.storageOver.replace("{over}", "300 MB"));
  });

  it("keeps quiet for an academy with no cap", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      dashboard({ used_bytes: 9 * GIB, limit_bytes: null, percent: null, state: "ok", over_bytes: 0 }),
    );
    render(wrap());

    expect(await screen.findByText(D.storageUncapped)).toBeInTheDocument();
    expect(screen.queryByTestId("storage-notice")).toBeNull();
  });
});
