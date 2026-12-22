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

// The trainer's plan (docs/lms/v1 V1-07): where it stands, what is used against the caps, their own
// agreed price only, and how to renew — the pay page for the owner, "contact us" for anyone else.
// The server decides when to warn (`standing.warn`); the screen only says it.

type Plan = NonNullable<LmsDashboard["plan"]>;

const P = enMessages.lms.dashboard.plan;
const NOON = "2027-03-10T12:00:00Z";

const okStorage: LmsStorageUsage = { used_bytes: GIB, limit_bytes: null, percent: null, state: "ok", over_bytes: 0 };

const withPlan = (plan: Partial<Plan> & { standing: Plan["standing"] }, storage: LmsStorageUsage = okStorage) => ({
  ...dashboard(storage),
  plan: {
    usage: { courses: { used: 1, limit: null }, learners: { used: 4, limit: null } },
    price: null,
    pay_url: null,
    ...plan,
  },
});

describe("LmsDashboardScreen — the trainer's plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows a trial with the days left, no price, and no warning yet", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      withPlan({
        standing: { state: "trial", ends_at: NOON, days_left: 5, since: null, interval: null, warn: false },
      }),
    );
    render(wrap());

    const card = await screen.findByTestId("plan-card");
    expect(card).toHaveAttribute("data-state", "trial");
    expect(screen.getByTestId("plan-standing")).toHaveTextContent("Free trial: 5 days left, ends");
    expect(screen.queryByTestId("plan-notice")).toBeNull();
    expect(screen.queryByTestId("plan-price")).toBeNull();
    expect(screen.getByTestId("plan-contact")).toHaveTextContent(P.contact);
    expect(screen.queryByTestId("plan-pay")).toBeNull();
  });

  it("says 'no limit set' for a cap nobody set, and never 'unlimited'", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      withPlan({
        standing: { state: "active", ends_at: NOON, days_left: 200, since: null, interval: "YEARLY", warn: false },
      }),
    );
    render(wrap());

    await screen.findByTestId("plan-card");
    expect(screen.getByTestId("plan-usage-courses")).toHaveTextContent("1 · no limit set");
    expect(screen.getByTestId("plan-usage-learners")).toHaveTextContent("4 · no limit set");
    expect(screen.getByTestId("plan-usage-storage")).toHaveTextContent("no limit set");
    expect(document.body.textContent ?? "").not.toMatch(/unlimited|uncapped/i);
  });

  it("counts against the caps once they are set", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      withPlan(
        {
          standing: { state: "active", ends_at: NOON, days_left: 200, since: null, interval: "YEARLY", warn: false },
          usage: { courses: { used: 1, limit: 3 }, learners: { used: 4, limit: 50 } },
        },
        { used_bytes: GIB, limit_bytes: 5 * GIB, percent: 20, state: "ok", over_bytes: 0 },
      ),
    );
    render(wrap());

    await screen.findByTestId("plan-card");
    expect(screen.getByTestId("plan-usage-courses")).toHaveTextContent("1 of 3");
    expect(screen.getByTestId("plan-usage-learners")).toHaveTextContent("4 of 50");
    expect(screen.getByTestId("plan-usage-storage")).toHaveTextContent("of 5 GB");
  });

  it("warns the owner before a paid period ends, with their price and the pay page", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      withPlan({
        standing: { state: "active", ends_at: NOON, days_left: 10, since: null, interval: "YEARLY", warn: true },
        price: { amount_minor: 600000, currency: "EGP", interval: "YEARLY" },
        pay_url: "https://pay.example.test/a/tok",
      }),
    );
    render(wrap());

    const notice = await screen.findByTestId("plan-notice");
    expect(notice).toHaveAttribute("data-state", "active");
    expect(notice).toHaveTextContent("Your paid period ends on");
    expect(notice).toHaveTextContent("in 10 days");
    expect(notice).toHaveTextContent(P.payHint);
    expect(screen.getByTestId("plan-price")).toHaveTextContent("6,000");
    expect(screen.getByTestId("plan-price")).toHaveTextContent("Yearly");
    expect(screen.getByTestId("plan-pay")).toHaveAttribute("href", "https://pay.example.test/a/tok");
    expect(screen.queryByTestId("plan-contact")).toBeNull();
  });

  it("says a paid period ran out without a renewal, and to contact us when there is no pay page", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      withPlan({
        standing: { state: "ended", ends_at: NOON, days_left: null, since: NOON, interval: "YEARLY", warn: true },
      }),
    );
    render(wrap());

    const notice = await screen.findByTestId("plan-notice");
    expect(notice).toHaveAttribute("data-state", "ended");
    expect(notice).toHaveTextContent("has not been renewed");
    expect(notice).toHaveTextContent(P.contact);
    expect(screen.getByTestId("plan-card")).toHaveAttribute("data-state", "ended");
    expect(screen.getByTestId("plan-standing")).toHaveTextContent("Your paid period ended on");
    expect(screen.getByTestId("plan-contact")).toBeInTheDocument();
  });

  it("warns as a trial runs out", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      withPlan({
        standing: { state: "trial", ends_at: NOON, days_left: 2, since: null, interval: null, warn: true },
      }),
    );
    render(wrap());

    const notice = await screen.findByTestId("plan-notice");
    expect(notice).toHaveAttribute("data-state", "trial");
    expect(notice).toHaveTextContent("Your trial ends on");
    expect(notice).toHaveTextContent("in 2 days");
  });

  it("shows no plan card when the API sends none", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(dashboard(okStorage));
    render(wrap());

    expect(await screen.findByText(D.storageUncapped)).toBeInTheDocument();
    expect(screen.queryByTestId("plan-card")).toBeNull();
    expect(screen.queryByTestId("plan-notice")).toBeNull();
  });
});

// The first steps and "needs you now" (docs/lms/v1 V1-08): a new account meets its steps before any
// number, and what waits on the trainer is on the same screen. Each is its own component with its
// own test (components/courses/setup-card, needs-you); here, only that the screen mounts them.

describe("LmsDashboardScreen — first steps and what needs the trainer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const asBuilder = () => (
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider
        value={authValue(
          makeSession("ACADEMY_OWNER", {
            permissions: ["course.read", "course.manage", "course_order.read", "payment_method.manage"],
          }),
        )}
      >
        <LmsDashboardScreen />
      </AuthContext.Provider>
    </NextIntlClientProvider>
  );

  const fresh: Pick<LmsDashboard, "setup" | "attention"> = {
    setup: {
      show: true,
      done: { site: false, payment: false, lesson: false, publish: false, learner: false },
      payment_not_needed: false,
      course_id: null,
      share: null,
    },
    attention: { receipts: 0, off_sale: { count: 0, courses: [] }, failed_videos: { count: 0, lessons: [] } },
  };

  it("puts a new account's first steps above the numbers", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue({ ...dashboard(okStorage), ...fresh });
    render(asBuilder());

    const card = await screen.findByTestId("lms-setup");
    const overview = screen.getByText(D.sections.overview);
    expect(card.compareDocumentPosition(overview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card).toHaveTextContent(enMessages.lms.setup.steps.site.title);
    // Nothing waits on a new account, so there is no "needs you" box at all.
    expect(screen.queryByTestId("lms-needs-you")).toBeNull();
  });

  it("says what is waiting, with the way to it", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue({
      ...dashboard(okStorage),
      setup: { ...fresh.setup!, show: false },
      attention: { ...fresh.attention!, receipts: 2 },
    });
    render(asBuilder());

    const panel = await screen.findByTestId("lms-needs-you");
    expect(panel).toHaveTextContent("2 transfer receipts are waiting for your review");
    expect(panel.querySelector('a[href="/lms/sales"]')).not.toBeNull();
    expect(screen.queryByTestId("lms-setup")).toBeNull();
  });

  it("shows neither for an answer that carries neither", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(dashboard(okStorage));
    render(asBuilder());

    expect(await screen.findByText(D.sections.overview)).toBeInTheDocument();
    expect(screen.queryByTestId("lms-setup")).toBeNull();
    expect(screen.queryByTestId("lms-needs-you")).toBeNull();
  });
});
