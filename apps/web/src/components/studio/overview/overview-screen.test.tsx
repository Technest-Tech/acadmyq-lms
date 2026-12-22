import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { ApiError, type LmsAttention, type LmsDashboard } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../../messages/en.json";
import { StudioDataContext, type StudioData } from "../studio-data";
import {
  busyOverviewFixture,
  dashboardFixture,
  newAccountSetup,
  overviewFixture,
  STUDIO_CAPABILITIES,
  TRAINER_PERMISSIONS,
} from "../testing";
import { StudioOverviewScreen } from "./overview-screen";

// The studio's home: real numbers or plain words, never an invented figure; no money for someone
// who may not see the sales; the two periods.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/studio-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/studio-api")>()),
  getStudioOverview: vi.fn(),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getCourseOrder: vi.fn(),
  fetchCourseOrderReceipt: vi.fn(),
  approveCourseOrder: vi.fn(),
  rejectCourseOrder: vi.fn(),
}));

import * as api from "@/lib/api";
import * as studioApi from "@/lib/studio-api";

const O = enMessages.studio.overview;
const refresh = vi.fn();

const attention = (overrides: Partial<LmsAttention> = {}): LmsAttention => ({
  receipts: 0,
  off_sale: { count: 0, courses: [] },
  failed_videos: { count: 0, lessons: [] },
  ...overrides,
});

function renderOverview({
  permissions = TRAINER_PERMISSIONS,
  dashboard = dashboardFixture(),
  fullName = "Sara Hassan",
}: { permissions?: string[]; dashboard?: LmsDashboard | null; fullName?: string } = {}) {
  const session = makeSession("ACADEMY_OWNER", {
    user: { id: "u1", fullName, email: "sara@example.com" },
    permissions,
    capabilities: STUDIO_CAPABILITIES,
  });
  const data: StudioData = {
    dashboard,
    dashboardSettled: true,
    pendingReceipts: 0,
    newBookings: 0,
    papersWaiting: 0,
    seesOrders: true,
    seesBookings: true,
    refresh,
  };
  return render(
    <ThemeProvider>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <AuthContext.Provider value={authValue(session)}>
          <StudioDataContext.Provider value={data}>
            <StudioOverviewScreen />
          </StudioDataContext.Provider>
        </AuthContext.Provider>
      </NextIntlClientProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  refresh.mockClear();
  vi.mocked(studioApi.getStudioOverview).mockReset().mockImplementation(async (days) => overviewFixture(days));
  vi.mocked(api.getCourseOrder).mockReset();
  vi.mocked(api.fetchCourseOrderReceipt).mockReset().mockResolvedValue("blob:receipt");
  vi.mocked(api.approveCourseOrder).mockReset().mockResolvedValue({ ok: true } as never);
  vi.mocked(api.rejectCourseOrder).mockReset().mockResolvedValue({ ok: true } as never);
});

describe("the studio's overview: an account with nothing yet", () => {
  it("greets the trainer by first name and says what is empty, in words", async () => {
    renderOverview();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Welcome, Sara");
    expect(screen.getByTestId("studio-create-course")).toHaveAttribute("href", "/lms/courses?new=1");

    expect(await screen.findByText("No sales in the last 7 days")).toBeInTheDocument();
    expect(screen.getByText(O.review.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(O.courses.emptyTitle)).toBeInTheDocument();

    // No large zero, no drawing of a flat line pretending to be data, and no list rows.
    expect(screen.queryByTestId("studio-sales-total")).toBeNull();
    expect(screen.queryByTestId("studio-sales-chart")).toBeNull();
    expect(screen.queryByTestId("studio-review-row")).toBeNull();
    expect(screen.queryByTestId("studio-performance-row")).toBeNull();
  });

  it("shows a new account its first steps, one line on sales and its link, not a wall of empty cards", async () => {
    renderOverview({ dashboard: dashboardFixture({ setup: newAccountSetup(), attention: attention() }) });

    expect(await screen.findByText("No sales in the last 7 days")).toBeInTheDocument();
    const setup = within(screen.getByTestId("studio-first")).getByTestId("lms-setup");
    // Above the cards.
    expect(setup.compareDocumentPosition(screen.getByTestId("studio-sales")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("studio-site")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-review")).toBeNull();
    expect(screen.queryByTestId("studio-performance")).toBeNull();
    expect(screen.queryByTestId("lms-needs-you")).toBeNull();
  });

  it("brings the other cards back as soon as there is something in them, even with steps still open", async () => {
    vi.mocked(studioApi.getStudioOverview).mockImplementation(async (days) => busyOverviewFixture(days));
    renderOverview({ dashboard: dashboardFixture({ setup: newAccountSetup() }) });

    expect(await screen.findAllByTestId("studio-review-row")).toHaveLength(2);
    expect(screen.getByTestId("lms-setup")).toBeInTheDocument();
    expect(screen.getByTestId("studio-performance")).toBeInTheDocument();
  });

  it("shows the site's real address, and says so when there is none", async () => {
    const withSite = renderOverview();
    expect(await screen.findByTestId("studio-site-url")).toHaveTextContent("bright.acadmyq.com");
    withSite.unmount();

    renderOverview({
      dashboard: dashboardFixture({ site: { subdomain: null, url: null, root_domain: null, configured: false, published_courses: 0 } }),
    });
    expect(await screen.findByTestId("studio-site-none")).toHaveTextContent(O.site.none);
  });
});

describe("the studio's overview: an account that is selling", () => {
  beforeEach(() => {
    vi.mocked(studioApi.getStudioOverview).mockImplementation(async (days) => busyOverviewFixture(days));
  });

  it("shows the period's total in the site's currency, the paid orders and the chart", async () => {
    renderOverview();

    expect(await screen.findByTestId("studio-sales-total")).toHaveTextContent("EGP 1,350");
    expect(screen.getByTestId("studio-sales-orders")).toHaveTextContent("3 paid orders");
    expect(screen.getByTestId("studio-sales-chart")).toBeInTheDocument();

    // Every day is reachable without the drawing: a table for a screen reader, seven rows.
    const rows = within(screen.getByTestId("studio-sales-table")).getAllByRole("row");
    expect(rows).toHaveLength(8);
    expect(rows[7]).toHaveTextContent("Today");
    expect(rows[7]).toHaveTextContent("EGP 900");
    expect(rows[1]).toHaveTextContent("EGP 0");
  });

  it("keeps another currency out of the total and lists it apart", async () => {
    renderOverview();

    const other = await screen.findByTestId("studio-sales-other");
    expect(other).toHaveTextContent("$25");
    expect(other).toHaveTextContent("1 paid order");
    expect(screen.getByTestId("studio-sales-total")).toHaveTextContent("EGP 1,350");
  });

  it("reads a day's figures when the chart is pointed at or walked with the keyboard", async () => {
    renderOverview();
    const chart = within(await screen.findByTestId("studio-sales-chart")).getByRole("group");

    expect(screen.queryByTestId("studio-sales-tip")).toBeNull();
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(screen.getByTestId("studio-sales-tip")).toHaveTextContent("EGP 900");
    expect(screen.getByTestId("studio-sales-tip")).toHaveTextContent("2 orders");

    fireEvent.keyDown(chart, { key: "Home" });
    expect(screen.getByTestId("studio-sales-tip")).toHaveTextContent("EGP 0");

    fireEvent.keyDown(chart, { key: "Escape" });
    expect(screen.queryByTestId("studio-sales-tip")).toBeNull();
  });

  it("lists the newest receipts with who paid, how and how much, and counts all that wait", async () => {
    renderOverview();

    const rows = await screen.findAllByTestId("studio-review-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Mona Adel");
    expect(rows[0]).toHaveTextContent("InstaPay");
    expect(rows[0]).toHaveTextContent("EGP 450");
    expect(rows[1]).toHaveTextContent(O.review.unknownBuyer);
    expect(within(screen.getByTestId("studio-review")).getByLabelText("4 receipts awaiting review")).toBeInTheDocument();
    expect(screen.getByTestId("studio-review-all")).toHaveAttribute("href", "/lms/sales");
  });

  it("opens a receipt's order for review, and re-reads everything once it is accepted", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getCourseOrder).mockResolvedValue({
      order: {
        id: "o2",
        order_number: "ORD-0002",
        status: "UNDER_REVIEW",
        price_minor: 45_000,
        currency: "EGP",
        payment_method_type: "INSTAPAY",
        buyer_name: "Mona Adel",
        buyer_email: null,
        buyer_phone: null,
        item_title: "Tajweed basics",
        course_title: "Tajweed basics",
        submitted_at: "2026-12-22T08:00:00Z",
        learner: { id: "l1", full_name: "Mona Adel", email: "mona@example.com", phone: null, status: "ACTIVE", since: null },
      },
      receipts: [
        {
          id: "r2",
          method_type: "INSTAPAY",
          sender_name: "Mona",
          sender_reference: "TX-77",
          amount_minor: 45_000,
          paid_at: null,
          note: null,
          review_status: "PENDING",
          rejection_reason: null,
          reviewed_at: null,
          created_at: "2026-12-22T08:00:00Z",
          is_pdf: false,
        },
      ],
    } as never);
    renderOverview();

    await user.click(within((await screen.findAllByTestId("studio-review-row"))[0]!).getByRole("button"));
    expect(api.getCourseOrder).toHaveBeenCalledWith("o2");
    expect(await screen.findByTestId("studio-review-order")).toHaveTextContent("EGP 450.00");
    expect(await screen.findByTestId("studio-review-receipt")).toHaveTextContent("TX-77");

    await user.click(screen.getByTestId("studio-review-approve"));
    await waitFor(() => expect(api.approveCourseOrder).toHaveBeenCalledWith("o2"));
    await waitFor(() => expect(studioApi.getStudioOverview).toHaveBeenCalledTimes(2));
    expect(refresh).toHaveBeenCalled();
  });

  it("shows an order to someone who may not decide it, without the two answers", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getCourseOrder).mockResolvedValue({
      order: {
        id: "o2",
        order_number: "ORD-0002",
        status: "UNDER_REVIEW",
        price_minor: 45_000,
        currency: "EGP",
        payment_method_type: "INSTAPAY",
        buyer_name: "Mona Adel",
        item_title: "Tajweed basics",
        submitted_at: null,
        learner: { id: "l1", full_name: "Mona Adel", email: null, phone: null, status: "ACTIVE", since: null },
      },
      receipts: [],
    } as never);
    renderOverview({ permissions: TRAINER_PERMISSIONS.filter((p) => p !== "course_order.manage") });

    await user.click(within((await screen.findAllByTestId("studio-review-row"))[0]!).getByRole("button"));
    expect(await screen.findByTestId("studio-review-order")).toHaveTextContent(enMessages.studio.review.readOnly);
    expect(screen.queryByTestId("studio-review-approve")).toBeNull();
    expect(screen.queryByTestId("studio-review-reject")).toBeNull();
  });

  it("ranks what sold, each row opening its course or its book", async () => {
    renderOverview();

    const rows = await screen.findAllByTestId("studio-performance-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Tajweed basics");
    expect(rows[0]).toHaveTextContent("2 sales");
    expect(rows[0]).toHaveTextContent("EGP 900");
    expect(within(rows[0]!).getByRole("link")).toHaveAttribute("href", "/lms/courses/c1");
    expect(rows[0]!.querySelector("img")).toHaveAttribute("src", "https://cdn.example/c1.jpg");
    expect(within(rows[1]!).getByRole("link")).toHaveAttribute("href", "/lms/books/p1");
    expect(rows[1]!.querySelector("img")).toBeNull();
  });

  it("does not link a course deleted since it sold", async () => {
    const busy = busyOverviewFixture(7);
    vi.mocked(studioApi.getStudioOverview).mockResolvedValue({
      ...busy,
      courses: busy.courses.map((item) => ({ ...item, in_catalogue: false })),
    });
    renderOverview();

    const rows = await screen.findAllByTestId("studio-performance-row");
    expect(rows[0]).toHaveTextContent("EGP 900");
    expect(within(rows[0]!).queryByRole("link")).toBeNull();
  });

  it("says the waiting receipts once, on their own card, and keeps the rest of what needs the trainer", async () => {
    const quiet = renderOverview({ dashboard: dashboardFixture({ attention: attention({ receipts: 4 }) }) });
    await screen.findAllByTestId("studio-review-row");
    expect(screen.queryByTestId("lms-needs-you")).toBeNull();
    quiet.unmount();

    renderOverview({
      dashboard: dashboardFixture({
        attention: attention({
          receipts: 4,
          failed_videos: {
            count: 1,
            lessons: [{ lesson_id: "x1", lesson_title: "Lesson one", course_id: "c1", course_title: "Tajweed basics" }],
          },
        }),
      }),
    });
    const needs = await screen.findByTestId("lms-needs-you");
    expect(needs).toHaveTextContent("Lesson one");
    expect(needs.querySelectorAll("[data-need]")).toHaveLength(1);
  });

  const anOrder = (status: string, rejection_reason: string | null = null) =>
    ({
      order: {
        id: "o2",
        order_number: "ORD-0002",
        status,
        rejection_reason,
        price_minor: 45_000,
        currency: "EGP",
        payment_method_type: "INSTAPAY",
        buyer_name: "Mona Adel",
        item_title: "Tajweed basics",
        submitted_at: null,
        learner: { id: "l1", full_name: "Mona Adel", email: null, phone: null, status: "ACTIVE", since: null },
      },
      receipts: [],
    }) as never;
  const refused = (code: string) => new ApiError(422, "refused", { code });

  it("shows where the order stands when someone else decided it first, with the decisions that still apply", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getCourseOrder)
      .mockResolvedValueOnce(anOrder("UNDER_REVIEW"))
      .mockResolvedValue(anOrder("REJECTED", "Wrong amount"));
    vi.mocked(api.approveCourseOrder).mockRejectedValueOnce(refused("order_not_approvable"));
    renderOverview();

    await user.click(within((await screen.findAllByTestId("studio-review-row"))[0]!).getByRole("button"));
    await user.click(await screen.findByTestId("studio-review-approve"));

    expect(await screen.findByText(enMessages.courses.sales.stateChanged)).toBeInTheDocument();
    expect(await screen.findByText(enMessages.courses.sales.status.REJECTED)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    // A rejected order is not rejected twice, and approving it asks first.
    expect(screen.queryByTestId("studio-review-reject")).toBeNull();
    await user.click(screen.getByTestId("studio-review-approve"));
    expect(api.approveCourseOrder).toHaveBeenCalledTimes(1);
    expect(screen.getByText(enMessages.courses.sales.approveRejectedWarning)).toBeInTheDocument();
    expect(screen.getByText(/Wrong amount/)).toBeInTheDocument();

    await user.click(screen.getByTestId("studio-review-confirm-approve"));
    await waitFor(() => expect(api.approveCourseOrder).toHaveBeenCalledTimes(2));
  });

  it("offers nothing on an order that was paid meanwhile, and keeps an ordinary failure ordinary", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getCourseOrder).mockResolvedValueOnce(anOrder("UNDER_REVIEW")).mockResolvedValue(anOrder("PAID"));
    vi.mocked(api.approveCourseOrder)
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(refused("order_not_approvable"));
    renderOverview();

    await user.click(within((await screen.findAllByTestId("studio-review-row"))[0]!).getByRole("button"));
    await user.click(await screen.findByTestId("studio-review-approve"));
    expect(await screen.findByText(enMessages.studio.review.failed)).toBeInTheDocument();
    expect(api.getCourseOrder).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("studio-review-approve"));
    await waitFor(() => expect(screen.queryByTestId("studio-review-approve")).toBeNull());
    expect(screen.getByText(enMessages.courses.sales.stateChanged)).toBeInTheDocument();
  });
});

describe("the studio's overview: the period switch", () => {
  it("asks for seven days first, and for thirty when switched", async () => {
    const user = userEvent.setup();
    vi.mocked(studioApi.getStudioOverview).mockImplementation(async (days) => busyOverviewFixture(days));
    renderOverview();
    await screen.findByTestId("studio-sales-total");

    expect(studioApi.getStudioOverview).toHaveBeenCalledTimes(1);
    expect(studioApi.getStudioOverview).toHaveBeenLastCalledWith(7);
    const week = screen.getByRole("button", { name: O.sales.days7 });
    const month = screen.getByRole("button", { name: O.sales.days30 });
    expect(week).toHaveAttribute("aria-pressed", "true");
    expect(month).toHaveAttribute("aria-pressed", "false");

    await user.click(month);

    await waitFor(() => expect(studioApi.getStudioOverview).toHaveBeenLastCalledWith(30));
    expect(month).toHaveAttribute("aria-pressed", "true");
    expect(week).toHaveAttribute("aria-pressed", "false");
    // The month's table: thirty days. The course card names the same period.
    await waitFor(() => expect(within(screen.getByTestId("studio-sales-table")).getAllByRole("row")).toHaveLength(31));
    expect(within(screen.getByTestId("studio-performance")).getByText("Last 30 days")).toBeInTheDocument();
  });

  it("drops a slow answer for a period the trainer already left", async () => {
    const user = userEvent.setup();
    let releaseWeek: (value: ReturnType<typeof overviewFixture>) => void = () => {};
    vi.mocked(studioApi.getStudioOverview).mockImplementation((days) =>
      days === 7 ? new Promise((resolve) => (releaseWeek = resolve)) : Promise.resolve(busyOverviewFixture(30)),
    );
    renderOverview();

    await user.click(screen.getByRole("button", { name: O.sales.days30 }));
    expect(await screen.findByTestId("studio-sales-total")).toHaveTextContent("EGP 1,350");

    releaseWeek(overviewFixture(7));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId("studio-sales-total")).toHaveTextContent("EGP 1,350");
  });
});

describe("the studio's overview: without the right to see sales", () => {
  const noMoney = TRAINER_PERMISSIONS.filter((p) => !p.startsWith("course_order."));

  it("shows the home with no money on it, and never asks the server for the sales", async () => {
    renderOverview({ permissions: noMoney });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Welcome, Sara");
    expect(screen.getByTestId("studio-catalogue")).toHaveTextContent("Tajweed basics");
    expect(screen.getByTestId("studio-catalogue")).toHaveTextContent("4 learners");
    expect(screen.getByTestId("studio-site")).toBeInTheDocument();

    expect(screen.queryByTestId("studio-sales")).toBeNull();
    expect(screen.queryByTestId("studio-review")).toBeNull();
    expect(screen.queryByTestId("studio-performance")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.body).not.toHaveTextContent("EGP");
    expect(studioApi.getStudioOverview).not.toHaveBeenCalled();
  });

  it("offers no create button to someone who may not manage courses", () => {
    renderOverview({ permissions: ["course.read"] });

    expect(screen.queryByTestId("studio-create-course")).toBeNull();
  });
});

describe("the studio's overview: when the read fails or the plan needs attention", () => {
  it("says the sales could not be loaded and tries again on request", async () => {
    const user = userEvent.setup();
    vi.mocked(studioApi.getStudioOverview).mockRejectedValueOnce(new Error("down"));
    renderOverview();

    const failed = await screen.findByTestId("studio-sales-failed");
    expect(failed).toHaveTextContent(O.sales.failed);

    await user.click(within(failed).getByRole("button", { name: O.sales.retry }));
    expect(await screen.findByText("No sales in the last 7 days")).toBeInTheDocument();
  });

  it("does not say the site or the courses are missing when the account's facts could not be read", async () => {
    const owner = renderOverview({ dashboard: null });
    await screen.findByText("No sales in the last 7 days");
    expect(screen.queryByTestId("studio-site")).toBeNull();
    expect(screen.queryByTestId("lms-setup")).toBeNull();
    owner.unmount();

    renderOverview({ dashboard: null, permissions: ["course.read"] });
    expect(screen.getByTestId("studio-catalogue")).toHaveTextContent(O.catalogue.failed);
  });

  it("warns once, at the top, when the trial is about to end or the storage is full", async () => {
    renderOverview({
      dashboard: dashboardFixture({
        storage: { used_bytes: 11 * 1024 ** 3, limit_bytes: 10 * 1024 ** 3, percent: 110, state: "full", over_bytes: 1024 ** 3 },
        plan: {
          standing: { state: "trial", ends_at: "2026-12-24T00:00:00Z", days_left: 2, since: null, interval: null, warn: true },
          usage: { courses: { used: 1, limit: 3 }, learners: { used: 4, limit: 50 } },
          price: null,
          pay_url: null,
        },
      }),
    });

    expect(await screen.findByTestId("plan-notice")).toHaveAttribute("data-state", "trial");
    const storage = screen.getByTestId("storage-notice");
    expect(storage).toHaveAttribute("data-state", "full");
    expect(within(storage).getByRole("link")).toHaveAttribute("href", "/lms/plan");
  });
});
