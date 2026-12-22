import type { LmsDashboard, LmsSetup } from "@/lib/api";
import type { StudioOverview, StudioOverviewDays } from "@/lib/studio-api";

/**
 * Fixtures for the studio's own tests: a dashboard and an overview shaped exactly as the server
 * sends them. Test-only; nothing in the app imports this.
 */

const GIB = 1024 ** 3;

/** Everything a trainer (the owner of a course platform) may do. */
export const TRAINER_PERMISSIONS = [
  "course.read",
  "course.manage",
  "learner.read",
  "access_code.manage",
  "course_coupon.manage",
  "course_order.read",
  "course_order.manage",
  "booking.read",
  "payment_method.manage",
  "notification.read",
];

export const STUDIO_CAPABILITIES = ["lms", "lms.only"];

export function dashboardFixture(overrides: Partial<LmsDashboard> = {}): LmsDashboard {
  return {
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
    storage: { used_bytes: 2 * GIB, limit_bytes: 10 * GIB, percent: 20, state: "ok", over_bytes: 0 },
    plan: {
      standing: { state: "active", ends_at: "2027-01-20T00:00:00Z", days_left: 29, since: null, interval: "MONTHLY", warn: false },
      usage: { courses: { used: 1, limit: 5 }, learners: { used: 4, limit: null } },
      price: null,
      pay_url: null,
    },
    site: {
      subdomain: "bright",
      url: "https://bright.acadmyq.com",
      root_domain: "acadmyq.com",
      configured: true,
      published_courses: 1,
    },
    recent_enrollments: [],
    top_courses: [{ id: "c1", title: "Tajweed basics", slug: "tajweed", status: "PUBLISHED", learners: 4 }],
    ...overrides,
  };
}

/** The setup steps of an account opened a minute ago. */
export function newAccountSetup(overrides: Partial<LmsSetup> = {}): LmsSetup {
  return {
    show: true,
    done: { site: false, payment: false, lesson: false, publish: false, learner: false },
    payment_not_needed: false,
    course_id: null,
    share: null,
    ...overrides,
  };
}

/** A window of `days` zero days ending 2026-12-22, with whatever the test lays over it. */
export function overviewFixture(days: StudioOverviewDays = 7, overrides: Partial<StudioOverview> = {}): StudioOverview {
  const end = Date.UTC(2026, 11, 22);
  const series = Array.from({ length: days }, (_, i) => ({
    date: new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    total_minor: 0,
    orders: 0,
  }));
  return {
    days,
    timezone: "Africa/Cairo",
    currency: "EGP",
    from: series[0]!.date,
    to: series[series.length - 1]!.date,
    sales: { total_minor: 0, orders: 0, series, other_currencies: [] },
    review: { count: 0, receipts: [] },
    courses: [],
    ...overrides,
  };
}

/** The same window with two paid days, two receipts waiting and two best sellers. */
export function busyOverviewFixture(days: StudioOverviewDays = 7): StudioOverview {
  const base = overviewFixture(days);
  const series = base.sales.series.map((day, i, all) =>
    i === all.length - 1
      ? { ...day, total_minor: 90_000, orders: 2 }
      : i === all.length - 3
        ? { ...day, total_minor: 45_000, orders: 1 }
        : day,
  );
  return {
    ...base,
    sales: {
      total_minor: 135_000,
      orders: 3,
      series,
      other_currencies: [{ currency: "USD", total_minor: 2_500, orders: 1 }],
    },
    review: {
      count: 4,
      receipts: [
        {
          order_id: "o2",
          order_number: "ORD-0002",
          buyer_name: "Mona Adel",
          method_type: "INSTAPAY",
          price_minor: 45_000,
          currency: "EGP",
          item_type: "COURSE",
          item_title: "Tajweed basics",
          received_at: "2026-12-22T08:00:00Z",
        },
        {
          order_id: "o1",
          order_number: "ORD-0001",
          buyer_name: null,
          method_type: "VODAFONE_CASH",
          price_minor: 30_000,
          currency: "EGP",
          item_type: "PRODUCT",
          item_title: "Workbook",
          received_at: "2026-12-21T08:00:00Z",
        },
      ],
    },
    courses: [
      { item_type: "COURSE", id: "c1", title: "Tajweed basics", cover_url: "https://cdn.example/c1.jpg", in_catalogue: true, orders: 2, revenue_minor: 90_000 },
      { item_type: "PRODUCT", id: "p1", title: "Workbook", cover_url: null, in_catalogue: true, orders: 1, revenue_minor: 45_000 },
    ],
  };
}
