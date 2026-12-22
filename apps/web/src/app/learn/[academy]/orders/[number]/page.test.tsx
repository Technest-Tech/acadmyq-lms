import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LearnApiError,
  type LearnOrder,
  type LearnOrderPointer,
  type LearnOrderReceipt,
  type LearnPaymentMethod,
} from "@/lib/learn-api";
import { describeBothLooks, renderInSite } from "@/test/learn-site";
import arMessages from "../../../../../../messages/ar.json";
import enMessages from "../../../../../../messages/en.json";
import OrderPage from "./page";

/**
 * The order page answers "what now?" at every status (docs/lms/v1 BACKLOG V1-08): what happened,
 * what happens next, whose turn it is, and the one thing the learner can do. A learner who reads
 * this page should not need to call anyone.
 */

const api = vi.hoisted(() => ({
  learnOrder: vi.fn(),
  learnCancelOrder: vi.fn(),
  learnChooseMethod: vi.fn(),
  learnUploadReceipt: vi.fn(),
}));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ academy: "noor", number: "ORD-2026-000007" }),
  usePathname: () => "/learn/noor/orders/ORD-2026-000007",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const AR = arMessages.learn.orders;
/** The two looks word the same button differently. */
const RETRY = new RegExp(`${AR.retry}|${arMessages.learn.new.retry}`);
const EN = enMessages.learn.orders;
const ERR = arMessages.learn.errors;

const LEARNER = {
  id: "l1",
  full_name: "منى أحمد",
  email: "mona@example.com",
  phone: null,
};

const INSTAPAY: LearnPaymentMethod = {
  id: "m1",
  type: "INSTAPAY",
  label: "إنستا باي",
  account_name: "أكاديمية نور",
  account_number: "noor@instapay",
  bank_name: null,
  instructions: null,
};

function order(patch: Partial<LearnOrder> = {}): LearnOrder {
  return {
    id: "o1",
    order_number: "ORD-2026-000007",
    status: "AWAITING_PAYMENT",
    price_minor: 25000,
    currency: "EGP",
    channel: "MANUAL",
    payment_method_id: "m1",
    payment_method_type: "INSTAPAY",
    rejection_reason: null,
    refund_reason: null,
    submitted_at: null,
    confirmed_at: null,
    created_at: "2026-12-20T10:00:00Z",
    item_type: "COURSE",
    course_title: "التجويد للمبتدئين",
    course_slug: "tajweed",
    ...patch,
  };
}

function receipt(patch: Partial<LearnOrderReceipt> = {}): LearnOrderReceipt {
  return {
    id: "r1",
    method_type: "INSTAPAY",
    sender_name: null,
    sender_reference: null,
    amount_minor: null,
    paid_at: null,
    note: null,
    review_status: "PENDING",
    rejection_reason: null,
    created_at: "2026-12-20T11:00:00Z",
    ...patch,
  };
}

interface Answer {
  order?: Partial<LearnOrder>;
  has_access?: boolean;
  receipts?: LearnOrderReceipt[];
  methods?: LearnPaymentMethod[];
  book?: boolean;
  continue_with?: LearnOrderPointer | null;
}

function answer({
  order: patch,
  has_access,
  receipts = [],
  methods,
  book = false,
  continue_with = null,
}: Answer = {}) {
  const o = order({ ...(book ? { item_type: "PRODUCT" as const } : {}), ...patch });
  const item = {
    id: "c1",
    title: "التجويد للمبتدئين",
    slug: "tajweed",
    subtitle: null,
    cover_image_path: null,
    price_minor: 25000,
  };
  const open = ["AWAITING_PAYMENT", "UNDER_REVIEW", "REJECTED"].includes(o.status);
  return {
    order: o,
    has_access,
    course: item,
    item: { ...item, item_type: book ? ("PRODUCT" as const) : ("COURSE" as const) },
    receipts,
    payment_methods: methods ?? (open ? [INSTAPAY] : []),
    continue_with,
  };
}

async function open(a: Answer = {}, locale: "ar" | "en" = "ar", lapsed = false) {
  api.learnOrder.mockResolvedValue(answer(a));
  renderInSite(<OrderPage />, { locale, value: { learner: LEARNER, lapsed } });
  await screen.findByText("ORD-2026-000007");
}

function chooseFile(name: string, sizeMb = 1, type = "image/png") {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: sizeMb * 1024 * 1024 });
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  return file;
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});

describeBothLooks("what the order page says at each status", () => {
  it("awaiting payment: it is the learner's turn, with the account and the upload box", async () => {
    await open();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      AR.headline.AWAITING_PAYMENT,
    );
    expect(screen.getByText(AR.explain.AWAITING_PAYMENT)).toBeInTheDocument();
    expect(screen.getByText(AR.who.AWAITING_PAYMENT)).toBeInTheDocument();
    expect(screen.getByText("noor@instapay")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: AR.submitReceipt })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: AR.cancel })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: AR.openCourse })).not.toBeInTheDocument();
  });

  it("under review: it is the academy's turn, and the learner can only refresh", async () => {
    await open({ order: { status: "UNDER_REVIEW" }, receipts: [receipt()] });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline.UNDER_REVIEW);
    expect(screen.getByText(AR.who.UNDER_REVIEW)).toBeInTheDocument();
    // The box that asks for money is put away: nothing is owed while a receipt is being read.
    expect(screen.queryByRole("button", { name: AR.submitReceipt })).not.toBeInTheDocument();
    expect(screen.queryByText("noor@instapay")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: AR.refresh }));
    await waitFor(() => expect(api.learnOrder).toHaveBeenCalledTimes(2));
  });

  it("under review: a wrong receipt can still be replaced, one step away", async () => {
    await open({ order: { status: "UNDER_REVIEW" }, receipts: [receipt()] });

    fireEvent.click(screen.getByRole("button", { name: AR.otherReceipt }));

    expect(screen.getByRole("button", { name: AR.submitReceipt })).toBeInTheDocument();
  });

  it("rejected: the academy's reason, labelled, and the upload box for a correct receipt", async () => {
    await open({
      order: { status: "REJECTED", rejection_reason: "المبلغ المحوّل أقل من سعر الكورس" },
      receipts: [receipt({ review_status: "REJECTED" })],
    });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline.REJECTED);
    expect(screen.getByText(AR.who.REJECTED)).toBeInTheDocument();
    const reason = screen.getByText(AR.rejectionLabel).closest("div") as HTMLElement;
    expect(within(reason).getByText("المبلغ المحوّل أقل من سعر الكورس")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: AR.uploadAgainTitle })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: AR.submitReceipt })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: AR.cancel })).toBeInTheDocument();
  });

  it("paid: the course is open and the one action is to open it", async () => {
    await open({ order: { status: "PAID" }, has_access: true });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline.PAID);
    expect(screen.getByText(AR.who.PAID)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: AR.openCourse })).toHaveAttribute(
      "href",
      "/learn/noor/watch/tajweed",
    );
    expect(screen.queryByRole("button", { name: AR.cancel })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: AR.submitReceipt })).not.toBeInTheDocument();
  });

  it("paid, a book: the link goes to the book and not to a player that has nothing to play", async () => {
    await open({ order: { status: "PAID" }, has_access: true, book: true });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline.PAID_BOOK);
    expect(screen.getByRole("link", { name: AR.openBook })).toHaveAttribute(
      "href",
      "/learn/noor/b/tajweed",
    );
    expect(screen.queryByRole("link", { name: AR.openCourse })).not.toBeInTheDocument();
  });

  it("paid, but access was taken away since: it does not promise a course that will not open", async () => {
    await open({ order: { status: "PAID" }, has_access: false });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline.PAID_NO_ACCESS);
    expect(screen.getByText(AR.explain.PAID_NO_ACCESS)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: AR.openCourse })).not.toBeInTheDocument();
    // "Nothing is needed from you" would be wrong here: the step is theirs, and it has a button.
    expect(screen.queryByText(AR.who.PAID)).not.toBeInTheDocument();
    expect(screen.getByText(AR.who.PAID_NO_ACCESS)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: AR.contact })).toHaveAttribute(
      "href",
      "/learn/noor/contact",
    );
  });

  it.each([false, true])(
    "awaiting payment with no account to pay into (site lapsed: %s): it never says to send money",
    async (lapsed) => {
      await open({ methods: [] }, "ar", lapsed);

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        AR.headline.AWAITING_NO_ACCOUNT,
      );
      expect(screen.getByText(AR.who.AWAITING_NO_ACCOUNT)).toBeInTheDocument();
      expect(screen.queryByText(AR.explain.AWAITING_PAYMENT)).not.toBeInTheDocument();
      expect(screen.queryByText(AR.who.AWAITING_PAYMENT)).not.toBeInTheDocument();
      // A transfer already made can still be proven.
      expect(screen.getByRole("button", { name: AR.submitReceipt })).toBeInTheDocument();
    },
  );

  it.each([
    ["AWAITING_PAYMENT", "PAID", "ALREADY_PAID", "alreadyPaid"],
    ["UNDER_REVIEW", "PAID", "ALREADY_PAID", "alreadyPaid"],
    ["REJECTED", "AWAITING_PAYMENT", "REPLACED", "replaced"],
  ] as const)(
    "a %s order overtaken by a %s one leads to that one and asks for nothing here",
    async (status, other, headline, line) => {
      await open({
        order: { status, rejection_reason: status === "REJECTED" ? "المبلغ ناقص" : null },
        continue_with: { order_number: "ORD-2026-000009", status: other },
      });

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline[headline]);
      expect(screen.getByText(AR[line].replace("{number}", "ORD-2026-000009"))).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: AR.openOther.replace("{number}", "ORD-2026-000009") }),
      ).toHaveAttribute("href", "/learn/noor/orders/ORD-2026-000009");
      expect(screen.queryByText(AR.who[status])).not.toBeInTheDocument();
      expect(screen.queryByText("noor@instapay")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: AR.submitReceipt })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: AR.refresh })).not.toBeInTheDocument();
    },
  );

  it("paid, answered by an API that does not say: it still offers the course", async () => {
    await open({ order: { status: "PAID" } });

    expect(screen.getByRole("link", { name: AR.openCourse })).toBeInTheDocument();
  });

  it("refunded and closed: says so, shows the academy's note, and leads back to the course page", async () => {
    await open({
      order: { status: "REFUNDED", refund_reason: "طلب العميل الاسترداد" },
      has_access: false,
    });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline.REFUNDED);
    expect(screen.getByText(AR.explain.REFUNDED)).toBeInTheDocument();
    expect(screen.getByText(AR.who.REFUNDED)).toBeInTheDocument();
    const note = screen.getByText(AR.refundLabel).closest("div") as HTMLElement;
    expect(within(note).getByText("طلب العميل الاسترداد")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: AR.backToCourse })).toHaveAttribute(
      "href",
      "/learn/noor/c/tajweed",
    );
    expect(screen.queryByRole("link", { name: AR.openCourse })).not.toBeInTheDocument();
  });

  it("refunded but kept open: says the course is still theirs and opens it", async () => {
    await open({ order: { status: "REFUNDED" }, has_access: true });

    expect(screen.getByText(AR.explain.REFUNDED_KEPT)).toBeInTheDocument();
    expect(screen.queryByText(AR.explain.REFUNDED)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: AR.openCourse })).toHaveAttribute(
      "href",
      "/learn/noor/watch/tajweed",
    );
  });

  it("cancelled: nothing is waited for, and the one action is to order again", async () => {
    await open({ order: { status: "CANCELLED" } });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(AR.headline.CANCELLED);
    expect(screen.getByText(AR.who.CANCELLED)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: AR.orderAgain })).toHaveAttribute(
      "href",
      "/learn/noor/c/tajweed",
    );
    expect(screen.queryByRole("button", { name: AR.cancel })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: AR.submitReceipt })).not.toBeInTheDocument();
  });

  it("cancelled before anyone decided: its receipt closed with it, it was not refused", async () => {
    await open({
      order: { status: "CANCELLED" },
      receipts: [
        receipt({ id: "r1", review_status: "REJECTED", rejection_reason: "الصورة غير واضحة" }),
        receipt({ id: "r2", review_status: "REJECTED" }),
      ],
    });

    expect(screen.getAllByText(AR.receiptStatus.REJECTED)).toHaveLength(1);
    expect(screen.getByText(AR.receiptStatus.CLOSED)).toBeInTheDocument();
  });

  it("reads the same in English", async () => {
    await open({ order: { status: "UNDER_REVIEW" }, receipts: [receipt()] }, "en");

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(EN.headline.UNDER_REVIEW);
    expect(screen.getByText(EN.who.UNDER_REVIEW)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: EN.refresh })).toBeInTheDocument();
  });

  it("has every status line in both languages", () => {
    const statuses = [
      "AWAITING_PAYMENT",
      "UNDER_REVIEW",
      "REJECTED",
      "PAID",
      "REFUNDED",
      "CANCELLED",
    ] as const;
    for (const messages of [AR, EN]) {
      for (const status of statuses) {
        expect(messages.headline[status]).toBeTruthy();
        expect(messages.explain[status]).toBeTruthy();
        expect(messages.who[status]).toBeTruthy();
      }
    }
  });
});

describeBothLooks("sending a receipt", () => {
  it("states the size and the file types it takes", async () => {
    await open();

    const hint = screen.getByText(AR.fileHint.replace("{max}", "8"));
    expect(hint).toHaveTextContent("PDF");
    expect(hint).toHaveTextContent("JPG");
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toContain("application/pdf");
    expect(input.accept).not.toContain("image/*");
  });

  it("refuses a file that is not a photo or a PDF before sending it", async () => {
    await open();

    chooseFile("transfer.docx", 1, "application/msword");

    expect(screen.getByText(ERR.receiptWrongType)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: AR.submitReceipt })).toBeDisabled();
    expect(api.learnUploadReceipt).not.toHaveBeenCalled();
  });

  it("refuses a file over the limit before sending it, and says the limit", async () => {
    await open();

    chooseFile("transfer.png", 12);

    expect(screen.getByText(ERR.receiptTooLarge.replace("{max}", "8"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: AR.submitReceipt })).toBeDisabled();
  });

  it("sends a good file and reads the order again", async () => {
    await open();
    api.learnUploadReceipt.mockResolvedValue({
      ok: true,
      order: order({ status: "UNDER_REVIEW" }),
    });

    const file = chooseFile("transfer.png");
    fireEvent.click(screen.getByRole("button", { name: AR.submitReceipt }));

    await waitFor(() => expect(api.learnOrder).toHaveBeenCalledTimes(2));
    expect(api.learnUploadReceipt).toHaveBeenCalledWith(
      "noor",
      "ORD-2026-000007",
      expect.objectContaining({ receipt: file, payment_method_id: "m1" }),
    );
  });

  it("says the server's refusal in the site's language", async () => {
    await open();
    api.learnUploadReceipt.mockRejectedValue(
      new LearnApiError(422, "The receipt must not be larger than 8 MB.", {
        code: "receipt_too_large",
        max_mb: 8,
      }),
    );

    chooseFile("transfer.png");
    fireEvent.click(screen.getByRole("button", { name: AR.submitReceipt }));

    expect(await screen.findByText(ERR.receiptTooLarge.replace("{max}", "8"))).toBeInTheDocument();
    expect(screen.queryByText(/must not be larger/)).not.toBeInTheDocument();
  });

  it("never prints a server sentence for a failure without a code", async () => {
    await open();
    api.learnUploadReceipt.mockRejectedValue(
      new LearnApiError(500, "SQLSTATE[08006] connection failure", null),
    );

    chooseFile("transfer.png");
    fireEvent.click(screen.getByRole("button", { name: AR.submitReceipt }));

    expect(await screen.findByText(AR.uploadFailed)).toBeInTheDocument();
    expect(screen.queryByText(/SQLSTATE/)).not.toBeInTheDocument();
  });

  it("says why the account could not be switched", async () => {
    const second: LearnPaymentMethod = { ...INSTAPAY, id: "m2", type: "VODAFONE_CASH", label: "" };
    await open({ methods: [INSTAPAY, second] });
    api.learnChooseMethod.mockRejectedValue(
      new LearnApiError(422, "That payment method is not available.", {
        code: "payment_method_unavailable",
      }),
    );

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "m2" } });

    expect(await screen.findByText(ERR.paymentMethodUnavailable)).toBeInTheDocument();
    expect(screen.queryByText(/is not available/)).not.toBeInTheDocument();
  });
});

describeBothLooks("cancelling an order", () => {
  it("asks first, and warns someone whose receipt is being reviewed", async () => {
    await open({ order: { status: "UNDER_REVIEW" }, receipts: [receipt()] });

    fireEvent.click(screen.getByRole("button", { name: AR.cancel }));

    expect(api.learnCancelOrder).not.toHaveBeenCalled();
    expect(screen.getByText(AR.cancelWarnReview)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: AR.cancelKeep }));
    expect(screen.queryByText(AR.cancelWarnReview)).not.toBeInTheDocument();
    expect(api.learnCancelOrder).not.toHaveBeenCalled();
  });

  it("cancels on the second step and reads the order again", async () => {
    await open();
    api.learnCancelOrder.mockResolvedValue({ ok: true });

    fireEvent.click(screen.getByRole("button", { name: AR.cancel }));
    expect(screen.getByText(AR.cancelWarn)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: AR.cancelYes }));

    await waitFor(() =>
      expect(api.learnCancelOrder).toHaveBeenCalledWith("noor", "ORD-2026-000007"),
    );
    await waitFor(() => expect(api.learnOrder).toHaveBeenCalledTimes(2));
  });

  it("says in the site's language that the order can no longer be cancelled", async () => {
    await open();
    api.learnCancelOrder.mockRejectedValue(
      new LearnApiError(422, "Only an open or rejected order can be cancelled.", {
        code: "order_not_cancellable",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: AR.cancel }));
    fireEvent.click(screen.getByRole("button", { name: AR.cancelYes }));

    expect(await screen.findByText(ERR.orderNotCancellable)).toBeInTheDocument();
    expect(screen.queryByText(/Only an open or rejected/)).not.toBeInTheDocument();
  });
});

describeBothLooks("an order that cannot be read", () => {
  it("says it was not found, and leads to the list", async () => {
    api.learnOrder.mockRejectedValue(
      new LearnApiError(404, "Order not found.", { code: "order_not_found" }),
    );
    renderInSite(<OrderPage />, { locale: "ar", value: { learner: LEARNER } });

    expect(await screen.findByText(AR.notFound)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: AR.title })).toHaveAttribute(
      "href",
      "/learn/noor/orders",
    );
  });

  it("does not call a dropped connection a missing order", async () => {
    api.learnOrder.mockRejectedValue(new TypeError("Failed to fetch"));
    renderInSite(<OrderPage />, { locale: "ar", value: { learner: LEARNER } });

    expect(await screen.findByText(ERR.network)).toBeInTheDocument();
    expect(screen.queryByText(AR.notFound)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument();
  });
});

describe("the order page, what the new look adds", () => {
  const show = (value = {}) =>
    renderInSite(<OrderPage />, {
      locale: "ar",
      value: { look: "new", learner: LEARNER, ...value },
    });

  it("moves to the new answer when the order changes under the button that was pressed", async () => {
    api.learnOrder.mockResolvedValueOnce(answer());
    api.learnOrder.mockResolvedValue(
      answer({ order: { status: "UNDER_REVIEW" }, receipts: [receipt()] }),
    );
    api.learnUploadReceipt.mockResolvedValue({ ok: true });
    show();
    await screen.findByText(AR.headline.AWAITING_PAYMENT);
    // Opening the page moves nobody anywhere.
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus();

    chooseFile("transfer.png");
    fireEvent.click(screen.getByRole("button", { name: AR.submitReceipt }));

    const heading = await screen.findByRole("heading", { name: AR.headline.UNDER_REVIEW });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it("puts the amount beside the account it goes to", async () => {
    api.learnOrder.mockResolvedValue(answer());
    show();
    const payTo = await screen.findByRole("heading", { name: AR.payTo });
    expect(payTo.parentElement).toHaveTextContent(/٢٥٠/);
  });

  it("leaves a way to sign in after the window was closed", () => {
    show({ learner: null });
    expect(screen.getByRole("button", { name: arMessages.learn.auth.signIn })).toBeInTheDocument();
    expect(api.learnOrder).not.toHaveBeenCalled();
  });
});
