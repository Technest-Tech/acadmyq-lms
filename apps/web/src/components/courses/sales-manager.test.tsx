import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type CourseOrderDetail, type CourseOrderReceipt, type CourseOrderStatus } from "@/lib/api";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { OrderDrawer } from "./sales-manager";

/**
 * The review drawer of the sales desk (docs/lms/10, V1-08).
 *
 *  - It offers what the API accepts for the order's status. A REJECTED order can still be approved
 *    (the money arrived after all, or the refusal was a mistake), behind a confirmation step.
 *  - Someone who may only look (`course_order.read` without `course_order.manage`) is offered no
 *    decision at all.
 *  - A decision the API refuses because the order moved meanwhile is said in words, and the drawer
 *    shows the order as it now is.
 */

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getCourseOrder: vi.fn(),
  approveCourseOrder: vi.fn(),
  rejectCourseOrder: vi.fn(),
  refundCourseOrder: vi.fn(),
  cancelCourseOrder: vi.fn(),
  fetchCourseOrderReceipt: vi.fn(),
}));

import * as api from "@/lib/api";

const S = arMessages.courses.sales;

function order(status: CourseOrderStatus, patch: Partial<CourseOrderDetail> = {}): CourseOrderDetail {
  return {
    id: "o1",
    order_number: "ORD-2026-000007",
    status,
    channel: "MANUAL",
    price_minor: 25000,
    currency: "EGP",
    payment_method_type: "INSTAPAY",
    buyer_name: "منى أحمد",
    buyer_email: "mona@example.com",
    buyer_phone: null,
    rejection_reason: status === "REJECTED" ? "المبلغ ناقص" : null,
    submitted_at: null,
    confirmed_at: null,
    created_at: "2026-12-20T10:00:00Z",
    item_type: "COURSE",
    item_id: "c1",
    item_title: "التجويد للمبتدئين",
    item_slug: "tajweed",
    course_id: "c1",
    product_id: null,
    course_title: "التجويد للمبتدئين",
    course_slug: "tajweed",
    learner_id: "l1",
    terms_accepted_at: null,
    refunded_at: null,
    refund_reason: null,
    staff_note: null,
    learner: {
      id: "l1",
      full_name: "منى أحمد",
      email: "mona@example.com",
      phone: null,
      status: "ACTIVE",
      since: "2026-12-01T10:00:00Z",
    },
    enrollment: null,
    ...patch,
  } as CourseOrderDetail;
}

const handlers = {
  onClose: vi.fn(),
  onChanged: vi.fn(),
  onError: vi.fn(),
  onNotice: vi.fn(),
};

async function open(status: CourseOrderStatus, canManage = true) {
  vi.mocked(api.getCourseOrder).mockResolvedValue({ order: order(status), receipts: [] });
  render(
    <NextIntlClientProvider locale="ar" messages={arMessages}>
      <OrderDrawer orderId="o1" canManage={canManage} {...handlers} />
    </NextIntlClientProvider>,
  );
  await screen.findByText(S.status[status]);
}

const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("what the desk is offered, by status", () => {
  it("approves, rejects or cancels an order under review", async () => {
    await open("UNDER_REVIEW");

    expect(button(S.approve)).toBeInTheDocument();
    expect(button(S.reject)).toBeInTheDocument();
    expect(button(S.cancel)).toBeInTheDocument();
    expect(button(S.refund)).not.toBeInTheDocument();
  });

  it("approves an order under review in one step", async () => {
    await open("UNDER_REVIEW");
    vi.mocked(api.approveCourseOrder).mockResolvedValue({ ok: true } as never);

    fireEvent.click(button(S.approve)!);

    await waitFor(() => expect(api.approveCourseOrder).toHaveBeenCalledWith("o1"));
    await waitFor(() => expect(handlers.onChanged).toHaveBeenCalled());
  });

  it("offers to approve a rejected order, and no second rejection", async () => {
    await open("REJECTED");

    expect(button(S.approve)).toBeInTheDocument();
    expect(button(S.cancel)).toBeInTheDocument();
    expect(button(S.reject)).not.toBeInTheDocument();
    expect(button(S.refund)).not.toBeInTheDocument();
  });

  it("asks before approving a rejected order, and says what approving does", async () => {
    await open("REJECTED");
    vi.mocked(api.approveCourseOrder).mockResolvedValue({ ok: true } as never);

    fireEvent.click(button(S.approve)!);

    expect(api.approveCourseOrder).not.toHaveBeenCalled();
    expect(screen.getByText(S.approveRejectedWarning)).toBeInTheDocument();

    fireEvent.click(button(S.confirmApprove)!);

    await waitFor(() => expect(api.approveCourseOrder).toHaveBeenCalledWith("o1"));
    await waitFor(() => expect(handlers.onChanged).toHaveBeenCalled());
  });

  it("can step back from approving a rejected order", async () => {
    await open("REJECTED");

    fireEvent.click(button(S.approve)!);
    fireEvent.click(button(S.back)!);

    expect(api.approveCourseOrder).not.toHaveBeenCalled();
    expect(button(S.approve)).toBeInTheDocument();
  });

  it("only refunds a paid order", async () => {
    await open("PAID");

    expect(button(S.refund)).toBeInTheDocument();
    expect(button(S.approve)).not.toBeInTheDocument();
    expect(button(S.reject)).not.toBeInTheDocument();
    expect(button(S.cancel)).not.toBeInTheDocument();
  });

  it.each(["CANCELLED", "REFUNDED"] as const)("offers nothing on a %s order", async (status) => {
    await open(status);

    for (const name of [S.approve, S.reject, S.refund, S.cancel]) {
      expect(button(name)).not.toBeInTheDocument();
    }
  });
});

describe("someone who may look at orders but not decide them", () => {
  it.each(["AWAITING_PAYMENT", "UNDER_REVIEW", "REJECTED", "PAID"] as const)(
    "is offered no decision on a %s order",
    async (status) => {
      await open(status, false);

      for (const name of [S.approve, S.reject, S.refund, S.cancel]) {
        expect(button(name)).not.toBeInTheDocument();
      }
    },
  );
});

describe("a decision the API refuses", () => {
  it("says the order moved meanwhile, and shows it as it now is", async () => {
    await open("UNDER_REVIEW");
    vi.mocked(api.approveCourseOrder).mockRejectedValue(
      new ApiError(422, "Only an open or rejected order can be approved.", {
        code: "order_not_approvable",
      }),
    );
    vi.mocked(api.getCourseOrder).mockResolvedValue({ order: order("CANCELLED"), receipts: [] });

    fireEvent.click(button(S.approve)!);

    expect(await screen.findByText(S.stateChanged)).toBeInTheDocument();
    expect(await screen.findByText(S.status.CANCELLED)).toBeInTheDocument();
    expect(screen.queryByText(/Only an open or rejected/)).not.toBeInTheDocument();
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(handlers.onChanged).not.toHaveBeenCalled();
    expect(button(S.approve)).not.toBeInTheDocument();
  });

  it("says which order is already paid when a rejected order cannot be approved, back on the step that shows it", async () => {
    await open("REJECTED");
    vi.mocked(api.approveCourseOrder).mockRejectedValue(
      new ApiError(409, "This learner has already paid for this item.", {
        code: "duplicate_paid_order",
        order_number: "ORD-2026-000003",
      }),
    );

    fireEvent.click(button(S.approve)!);
    fireEvent.click(button(S.confirmApprove)!);

    expect(await screen.findByText(S.duplicatePaid.replace("{number}", "ORD-2026-000003"))).toBeInTheDocument();
    // The way out the message names is on screen with it.
    expect(button(S.cancel)).toBeInTheDocument();
    expect(button(S.confirmApprove)).not.toBeInTheDocument();
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(handlers.onChanged).not.toHaveBeenCalled();
  });

  it("stays on the step, with the typed reason, when the decision simply did not go through", async () => {
    await open("UNDER_REVIEW");
    vi.mocked(api.rejectCourseOrder).mockRejectedValue(new Error("offline"));

    fireEvent.click(button(S.reject)!);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "المبلغ ناقص" } });
    fireEvent.click(button(S.confirmReject)!);

    await waitFor(() => expect(handlers.onError).toHaveBeenCalled());
    expect(screen.getByRole("textbox")).toHaveValue("المبلغ ناقص");
    expect(handlers.onChanged).not.toHaveBeenCalled();
  });

  it("has its lines in both languages", () => {
    for (const messages of [arMessages, enMessages]) {
      expect(messages.courses.sales.approveRejectedWarning).toBeTruthy();
      expect(messages.courses.sales.confirmApprove).toBeTruthy();
      expect(messages.courses.sales.stateChanged).toBeTruthy();
    }
  });
});

describe("the receipt of a cancelled order", () => {
  const receipt = (patch: Partial<CourseOrderReceipt>): CourseOrderReceipt => ({
    id: "r1",
    method_type: "INSTAPAY",
    sender_name: null,
    sender_reference: null,
    amount_minor: null,
    paid_at: null,
    note: null,
    review_status: "REJECTED",
    rejection_reason: null,
    reviewed_at: "2026-12-20T12:00:00Z",
    created_at: "2026-12-20T11:00:00Z",
    is_pdf: true,
    ...patch,
  });

  it.each([
    ["closed with the order", receipt({})],
    ["left undecided by an older build", receipt({ review_status: "PENDING", reviewed_at: null })],
  ])("reads as closed, neither refused nor waiting (%s)", async (_, row) => {
    vi.mocked(api.fetchCourseOrderReceipt).mockResolvedValue("blob:receipt");
    vi.mocked(api.getCourseOrder).mockResolvedValue({ order: order("CANCELLED"), receipts: [row] });
    render(
      <NextIntlClientProvider locale="ar" messages={arMessages}>
        <OrderDrawer orderId="o1" canManage {...handlers} />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText(S.receiptStatus.CLOSED)).toBeInTheDocument();
    expect(screen.queryByText(S.receiptStatus.REJECTED)).not.toBeInTheDocument();
    expect(screen.queryByText(S.receiptStatus.PENDING)).not.toBeInTheDocument();
  });
});
