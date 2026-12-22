import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ApiError, type CourseOrderDetail, type CourseOrderReceipt, type CourseOrderStatus, type LmsDashboard } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../../messages/en.json";
import { StudioDataContext, type StudioData } from "../studio-data";
import { dashboardFixture, newAccountSetup, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "../testing";
import { OrderDialog } from "./order-dialog";
import { StudioOrdersScreen } from "./orders-screen";
import { orderDetailFixture, orderRowFixture, receiptFixture, summaryFixture } from "./testing";

// The studio's orders: what waits comes first, each filter asks the server for exactly what it
// says, and one dialog decides, offering what the order's status and the person's role allow.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCourseOrders: vi.fn(),
  getCourseSalesSummary: vi.fn(),
  listCourses: vi.fn(),
  getCourseOrder: vi.fn(),
  approveCourseOrder: vi.fn(),
  rejectCourseOrder: vi.fn(),
  refundCourseOrder: vi.fn(),
  cancelCourseOrder: vi.fn(),
  fetchCourseOrderReceipt: vi.fn(),
}));
vi.mock("@/lib/export-excel", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/export-excel")>()),
  exportRowsToExcel: vi.fn(),
}));

import * as api from "@/lib/api";
import * as excel from "@/lib/export-excel";

const S = enMessages.courses.sales;
const O = enMessages.studio.orders;
const R = enMessages.studio.review;
const refresh = vi.fn();

function wrap(children: React.ReactNode, permissions = TRAINER_PERMISSIONS, dashboard: LmsDashboard | null = dashboardFixture()) {
  const session = makeSession("ACADEMY_OWNER", { permissions, capabilities: STUDIO_CAPABILITIES });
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
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue(session)}>
        <StudioDataContext.Provider value={data}>{children}</StudioDataContext.Provider>
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
}

const page = (rows = [orderRowFixture()], total = rows.length) => ({ rows, total, page: 1, pageSize: 25 });
const lastQuery = () => vi.mocked(api.listCourseOrders).mock.lastCall![0]!;
const table = () => screen.getByTestId("studio-orders-table");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getCourseSalesSummary).mockResolvedValue(summaryFixture({ orders: 9, under_review: 2, paid: 5, rejected: 2 }));
  vi.mocked(api.listCourseOrders).mockResolvedValue(page());
  vi.mocked(api.listCourses).mockResolvedValue({
    rows: [{ id: "c1", title: "Tajweed basics" }],
    total: 1,
    page: 1,
    pageSize: 100,
  } as never);
  vi.mocked(api.fetchCourseOrderReceipt).mockResolvedValue("blob:receipt");
  vi.mocked(api.getCourseOrder).mockResolvedValue({ order: orderDetailFixture(), receipts: [receiptFixture()] });
  for (const act of [api.approveCourseOrder, api.rejectCourseOrder, api.cancelCourseOrder]) {
    vi.mocked(act).mockResolvedValue({ ok: true } as never);
  }
  vi.mocked(api.refundCourseOrder).mockResolvedValue({ ok: true, access: { kept: false, because: null } } as never);
});

describe("the orders list", () => {
  it("opens on what waits for a decision, first in the row of tabs, with the counts", async () => {
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Orders");
    const tabs = within(screen.getByRole("group", { name: O.tabs })).getAllByRole("button");
    expect(tabs.map((b) => b.textContent)).toEqual(["Under review 2", "All 9", "Awaiting payment 0", "Paid 5", "Rejected 2"]);
    expect(tabs[0]).toHaveAttribute("aria-pressed", "true");
    // Asked once, for the right tab: never the whole list first.
    expect(api.listCourseOrders).toHaveBeenCalledTimes(1);
    expect(lastQuery().filter).toEqual({ status: "UNDER_REVIEW" });
  });

  it("opens on every order when nothing waits, and gives a rare status a tab once it has one", async () => {
    vi.mocked(api.getCourseSalesSummary).mockResolvedValue(summaryFixture({ orders: 3, paid: 2, cancelled: 1 }));
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");

    expect(lastQuery().filter).toEqual({});
    expect(screen.getByRole("button", { name: "All 3" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Cancelled 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Refunded/ })).toBeNull();
  });

  it("shows who bought, what, how much, how, where it stands and when, on both sizes of screen", async () => {
    vi.mocked(api.listCourseOrders).mockResolvedValue(
      page([orderRowFixture(), orderRowFixture({ id: "o2", order_number: "ORD-0002", buyer_name: null, buyer_email: null, item_type: "PRODUCT", item_title: "Workbook", currency: "USD", price_minor: 1_250, payment_method_type: null, status: "PAID" })]),
    );
    wrap(<StudioOrdersScreen />);

    for (const id of ["studio-orders-table", "studio-orders-cards"]) {
      const view = await screen.findByTestId(id);
      for (const text of ["Mona Adel", "Tajweed basics", "Under review", "Workbook", "Paid", enMessages.studio.overview.review.unknownBuyer]) {
        expect(within(view).getAllByText(text).length).toBeGreaterThan(0);
      }
      expect(view).toHaveTextContent("EGP 450");
      expect(view).toHaveTextContent("$12.50");
      expect(view).toHaveTextContent("InstaPay");
      expect(view).toHaveTextContent("Dec 20, 2026");
    }
  });

  it("asks the server for the tab, course, dates and words chosen, and drops the counts beside a narrowed list", async () => {
    const user = userEvent.setup();
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");

    await user.click(screen.getByRole("button", { name: "Paid 5" }));
    await waitFor(() => expect(lastQuery().filter).toEqual({ status: "PAID" }));

    await user.selectOptions(screen.getByRole("combobox", { name: O.course }), "c1");
    await user.type(screen.getByLabelText(S.from), "2026-12-01");
    await user.type(screen.getByLabelText(S.to), "2026-12-22");
    await user.type(screen.getByRole("searchbox", { name: O.search }), "mona");

    await waitFor(() =>
      expect(lastQuery()).toMatchObject({
        search: "mona",
        page: 1,
        filter: { status: "PAID", course_id: "c1", from: "2026-12-01", to: "2026-12-22" },
      }),
    );
    expect(screen.getByRole("button", { name: "Paid" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: O.clear }));
    await waitFor(() => expect(lastQuery().filter).toEqual({ status: "PAID" }));
    expect(lastQuery().search).toBeUndefined();
  });

  it("pages through a long list and starts again at the first page on another tab", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listCourseOrders).mockResolvedValue(page([orderRowFixture()], 60));
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");

    await user.click(screen.getByRole("button", { name: S.next }));
    await waitFor(() => expect(lastQuery().page).toBe(2));
    expect(await screen.findByText("Page 2 of 3 · 60 orders")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All 9" }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ page: 1, filter: {} }));
  });

  it("exports exactly what the list is showing", async () => {
    const user = userEvent.setup();
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");
    await user.click(screen.getByTestId("studio-orders-export"));

    await waitFor(() => expect(excel.exportRowsToExcel).toHaveBeenCalledTimes(1));
    expect(lastQuery().filter).toEqual({ status: "UNDER_REVIEW" });
    const sheet = vi.mocked(excel.exportRowsToExcel).mock.lastCall![0];
    expect(sheet.rows).toHaveLength(1);
    expect(sheet.columns.map((c) => c.header)).toContain("Amount (EGP)");
  });

  it("names the currency of each row in the file once two are mixed", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listCourseOrders).mockResolvedValue(page([orderRowFixture(), orderRowFixture({ id: "o2", currency: "USD" })]));
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");
    await user.click(screen.getByTestId("studio-orders-export"));

    await waitFor(() => expect(excel.exportRowsToExcel).toHaveBeenCalledTimes(1));
    const headers = vi.mocked(excel.exportRowsToExcel).mock.lastCall![0].columns.map((c) => c.header);
    expect(headers).toEqual(expect.arrayContaining(["Amount", "Currency"]));
    expect(headers).not.toContain("Amount (EGP)");
  });

  it("shows the money collected one currency at a time, and nothing before the first sale", async () => {
    vi.mocked(api.getCourseSalesSummary).mockResolvedValue(
      summaryFixture(
        { orders: 3, paid: 3, revenue_minor: 999_999 },
        {
          revenue_by_currency: [
            { currency: "EGP", paid: 2, revenue_minor: 135_000, this_month_minor: 45_000 },
            { currency: "USD", paid: 1, revenue_minor: 2_500, this_month_minor: 0 },
          ],
        },
      ),
    );
    const first = wrap(<StudioOrdersScreen />);
    const line = await screen.findByTestId("studio-orders-collected");
    expect(line).toHaveTextContent("Collected: EGP 1,350 (EGP 450 this month)");
    expect(line).toHaveTextContent("Collected: $25");
    expect(document.body).not.toHaveTextContent("9,999");
    first.unmount();

    vi.mocked(api.getCourseSalesSummary).mockResolvedValue(summaryFixture({ orders: 1, under_review: 1 }));
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");
    expect(screen.queryByTestId("studio-orders-collected")).toBeNull();
  });

  it("says the list could not be read, and reads it again on request", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listCourseOrders).mockRejectedValueOnce(new Error("down"));
    wrap(<StudioOrdersScreen />);

    const failed = await screen.findByTestId("studio-orders-failed");
    expect(screen.queryByTestId("studio-empty")).toBeNull();
    await user.click(within(failed).getByRole("button"));
    expect(await screen.findByTestId("studio-orders-table")).toBeInTheDocument();
  });

  it("is closed to someone who may not read orders, and asks the server for nothing", () => {
    wrap(<StudioOrdersScreen />, ["course.read"]);

    expect(screen.getByText(enMessages.studio.overview.noAccess)).toBeInTheDocument();
    expect(api.listCourseOrders).not.toHaveBeenCalled();
    expect(api.getCourseSalesSummary).not.toHaveBeenCalled();
  });
});

describe("an empty list says what to do next", () => {
  const nothing = () => {
    vi.mocked(api.getCourseSalesSummary).mockResolvedValue(summaryFixture());
    vi.mocked(api.listCourseOrders).mockResolvedValue(page([]));
  };

  it("sends a new trainer to publish a course first, with no tabs, search or export of nothing", async () => {
    nothing();
    wrap(<StudioOrdersScreen />, undefined, dashboardFixture({ site: { ...dashboardFixture().site, published_courses: 0 } }));

    expect(await screen.findByText(S.empty)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: enMessages.studio.next.publishAction })).toHaveAttribute("href", "/lms/courses");
    expect(screen.queryByRole("group", { name: O.tabs })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByTestId("studio-orders-export")).toBeNull();
  });

  it("then to a way to be paid, then to sharing the site", async () => {
    nothing();
    const first = wrap(<StudioOrdersScreen />, undefined, dashboardFixture({ setup: newAccountSetup() }));
    expect(await screen.findByRole("link", { name: enMessages.studio.next.paymentAction })).toHaveAttribute("href", "/lms/payments");
    first.unmount();

    wrap(<StudioOrdersScreen />);
    expect(await screen.findByText(enMessages.studio.next.share)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: enMessages.studio.overview.site.copy })).toBeInTheDocument();
  });

  it("offers every order when a tab is empty, and the search in all of them when a search is", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listCourseOrders).mockResolvedValue(page([]));
    wrap(<StudioOrdersScreen />);

    expect(await screen.findByText(enMessages.studio.overview.review.emptyTitle)).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: O.search }), "nobody");
    expect(await screen.findByText(S.emptySearch)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: O.searchAll }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ search: "nobody", filter: {} }));
  });
});

describe("deciding an order", () => {
  it("opens a row, accepts it, and reads the list, the counts and the sidebar again", async () => {
    const user = userEvent.setup();
    wrap(<StudioOrdersScreen />);
    await screen.findByTestId("studio-orders-table");

    await user.click(within(table()).getByRole("button", { name: "Open order ORD-0001 from Mona Adel" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("img", { name: S.receiptAlt })).toHaveAttribute("src", "blob:receipt");
    expect(within(dialog).getByText("REF-77")).toBeInTheDocument();
    // On its own page there is nowhere else to send them.
    expect(within(dialog).queryByRole("link", { name: R.allOrders })).toBeNull();

    await user.click(within(dialog).getByTestId("studio-review-approve"));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.approveCourseOrder).toHaveBeenCalledWith("o1");
    expect(refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.getCourseSalesSummary).toHaveBeenCalledTimes(2));
    expect(api.listCourseOrders).toHaveBeenCalledTimes(2);
  });

  const open = async (
    status: CourseOrderStatus,
    { permissions = TRAINER_PERMISSIONS, patch = {}, receipts = [] }: { permissions?: string[]; patch?: Partial<CourseOrderDetail>; receipts?: CourseOrderReceipt[] } = {},
  ) => {
    vi.mocked(api.getCourseOrder).mockResolvedValue({ order: orderDetailFixture({ status, ...patch }), receipts });
    const onClose = vi.fn();
    const onDecided = vi.fn();
    wrap(<OrderDialog orderId="o1" onClose={onClose} onDecided={onDecided} />, permissions);
    await screen.findByTestId("studio-review-order");
    return { onClose, onDecided, user: userEvent.setup() };
  };
  const offered = () =>
    (["approve", "reject", "cancel", "refund"] as const).filter((a) => screen.queryByTestId(`studio-review-${a}`) !== null);

  it.each([
    ["AWAITING_PAYMENT", ["approve", "reject", "cancel"]],
    ["UNDER_REVIEW", ["approve", "reject", "cancel"]],
    ["REJECTED", ["approve", "cancel"]],
    ["PAID", ["refund"]],
    ["CANCELLED", []],
    ["REFUNDED", []],
  ] as const)("offers on a %s order exactly what it takes", async (status, actions) => {
    await open(status);
    expect(offered()).toEqual(actions);
  });

  it.each(["AWAITING_PAYMENT", "UNDER_REVIEW", "REJECTED", "PAID"] as const)(
    "offers nothing on a %s order to someone who may only look, not even the note",
    async (status) => {
      await open(status, { permissions: ["course_order.read"] });
      expect(offered()).toEqual([]);
      expect(screen.queryByRole("button", { name: R.addNote })).toBeNull();
    },
  );

  it("asks before accepting a refused order, and sends the office's note with it", async () => {
    const { user, onClose, onDecided } = await open("REJECTED", { patch: { rejection_reason: "Wrong amount" } });

    await user.click(screen.getByRole("button", { name: R.addNote }));
    await user.type(screen.getByRole("textbox", { name: R.note }), "Paid in cash");
    await user.click(screen.getByTestId("studio-review-approve"));
    expect(api.approveCourseOrder).not.toHaveBeenCalled();
    expect(screen.getByText(S.approveRejectedWarning)).toBeInTheDocument();
    expect(screen.getByText(/Wrong amount/)).toBeInTheDocument();

    await user.click(screen.getByTestId("studio-review-confirm-approve"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.approveCourseOrder).toHaveBeenCalledWith("o1", "Paid in cash");
    expect(onDecided).toHaveBeenCalledTimes(1);
  });

  it("refuses only with a reason, which goes to the buyer as typed", async () => {
    const { user, onClose } = await open("UNDER_REVIEW");
    await user.click(screen.getByTestId("studio-review-reject"));
    const confirm = screen.getByTestId("studio-review-confirm-reject");
    await user.type(screen.getByRole("textbox"), "no");
    expect(confirm).toBeDisabled();

    await user.type(screen.getByRole("textbox"), "t your receipt ");
    await user.click(confirm);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.rejectCourseOrder).toHaveBeenCalledWith("o1", "not your receipt");
  });

  it("asks before cancelling, and can be left", async () => {
    const { user, onClose } = await open("UNDER_REVIEW");
    await user.click(screen.getByTestId("studio-review-cancel"));
    expect(screen.getByText(R.cancelWarning)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: S.back }));
    expect(api.cancelCourseOrder).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("studio-review-cancel"));
    await user.click(screen.getByTestId("studio-review-confirm-cancel"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.cancelCourseOrder).toHaveBeenCalledWith("o1");
  });

  it("refunds closing the access, or keeping it when asked", async () => {
    const closing = await open("PAID");
    await closing.user.click(screen.getByTestId("studio-review-refund"));
    await closing.user.click(screen.getByTestId("studio-review-confirm-refund"));
    await waitFor(() => expect(closing.onClose).toHaveBeenCalled());
    expect(api.refundCourseOrder).toHaveBeenLastCalledWith("o1", { reason: null, keep_access: false });
  });

  it("keeps the access on a goodwill refund", async () => {
    const { user, onClose } = await open("PAID");
    await user.click(screen.getByTestId("studio-review-refund"));
    await user.type(screen.getByRole("textbox"), "Goodwill");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByTestId("studio-review-confirm-refund"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.refundCourseOrder).toHaveBeenLastCalledWith("o1", { reason: "Goodwill", keep_access: true });
  });

  it("stays open to say the buyer still has it another way", async () => {
    const { user, onClose, onDecided } = await open("PAID");
    vi.mocked(api.refundCourseOrder).mockResolvedValue({ ok: true, access: { kept: true, because: "code" } } as never);
    vi.mocked(api.getCourseOrder).mockResolvedValue({ order: orderDetailFixture({ status: "REFUNDED" }), receipts: [] });

    await user.click(screen.getByTestId("studio-review-refund"));
    await user.click(screen.getByTestId("studio-review-confirm-refund"));

    expect(await screen.findByText(S.refundKept.code)).toBeInTheDocument();
    expect(await screen.findByText(S.status.REFUNDED)).toBeInTheDocument();
    expect(onDecided).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(offered()).toEqual([]));
  });

  it("says which order is already paid, on the step where the way out is", async () => {
    const { user, onClose } = await open("REJECTED");
    vi.mocked(api.approveCourseOrder).mockRejectedValue(new ApiError(409, "x", { code: "duplicate_paid_order", order_number: "ORD-0009" }));
    await user.click(screen.getByTestId("studio-review-approve"));
    await user.click(screen.getByTestId("studio-review-confirm-approve"));

    expect(await screen.findByText(/already paid for this item in order ORD-0009/)).toBeInTheDocument();
    expect(offered()).toContain("cancel");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps a typed reason, and says so, when the decision did not go through", async () => {
    const { user } = await open("UNDER_REVIEW");
    vi.mocked(api.rejectCourseOrder).mockRejectedValue(new Error("offline"));
    await user.click(screen.getByTestId("studio-review-reject"));
    await user.type(screen.getByRole("textbox"), "Wrong amount");
    await user.click(screen.getByTestId("studio-review-confirm-reject"));

    expect(await screen.findByText(R.failed)).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("Wrong amount");
  });

  it("tells the order's story in order, with the reason of each refusal", async () => {
    await open("REFUNDED", {
      patch: { confirmed_at: "2026-12-21T09:00:00Z", refunded_at: "2026-12-22T09:00:00Z", refund_reason: "Changed their mind", staff_note: "Called them" },
      receipts: [
        receiptFixture({ id: "r2", review_status: "APPROVED", reviewed_at: "2026-12-21T09:00:00Z", created_at: "2026-12-20T15:00:00Z" }),
        receiptFixture({ id: "r1", review_status: "REJECTED", rejection_reason: "Blurry", reviewed_at: "2026-12-20T12:00:00Z" }),
      ],
    });

    const steps = within(screen.getByTestId("studio-order-history")).getAllByRole("listitem").map((li) => li.textContent);
    expect(steps).toHaveLength(6);
    expect(steps[0]).toContain(R.event.placed);
    expect(steps[1]).toContain(R.event.receipt);
    expect(steps[2]).toContain(`${R.event.receiptRejected}`);
    expect(steps[2]).toContain("Blurry");
    expect(steps[3]).toContain(R.event.receipt);
    expect(steps[4]).toContain(R.event.paid);
    expect(steps[5]).toContain("Changed their mind");
    expect(screen.getByText("Called them")).toBeInTheDocument();
  });

  it("does not call a receipt refused because its order was cancelled", async () => {
    await open("CANCELLED", {
      patch: { cancelled_at: "2026-12-21T09:00:00Z" },
      receipts: [receiptFixture({ review_status: "REJECTED", reviewed_at: "2026-12-21T09:00:00Z" })],
    });

    expect(screen.getByText(S.receiptStatus.CLOSED)).toBeInTheDocument();
    const history = screen.getByTestId("studio-order-history");
    expect(history).toHaveTextContent(R.event.cancelled);
    expect(history).not.toHaveTextContent(R.event.receiptRejected);
  });
});
