import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LearnApiError,
  type LearnCheckout,
  type LearnOrder,
  type LearnPaymentMethod,
} from "@/lib/learn-api";
import { describeBothLooks, renderInSite } from "@/test/learn-site";
import arMessages from "../../../messages/ar.json";
import { CheckoutScreen } from "./checkout-screen";

/** Checkout is where someone decides to send money: what it says and does, in both looks. */

const api = vi.hoisted(() => ({
  learnCheckout: vi.fn(),
  learnBookCheckout: vi.fn(),
  learnPlaceOrder: vi.fn(),
  learnPlaceBookOrder: vi.fn(),
  learnCouponQuote: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ academy: "noor", slug: "tajweed" }),
  usePathname: () => "/learn/noor/checkout/tajweed",
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const T = arMessages.learn;
const AR = T.checkout;
const LEARNER = { id: "l1", full_name: "منى أحمد", email: "mona@example.com", phone: null };
const COURSE = {
  id: "c1",
  title: "التجويد للمبتدئين",
  slug: "tajweed",
  subtitle: null,
  cover_image_path: null,
  price_minor: 25000,
};

const method = (patch: Partial<LearnPaymentMethod> = {}): LearnPaymentMethod => ({
  id: "m1",
  type: "INSTAPAY",
  label: "",
  account_name: "أكاديمية نور",
  account_number: "noor@instapay",
  bank_name: null,
  instructions: null,
  ...patch,
});
const SECOND = method({
  id: "m2",
  type: "BANK_TRANSFER",
  label: "بنك الواحة",
  account_number: "EG380019000500000000263180002",
  instructions: "اكتب رقم الطلب في خانة الملاحظات",
});

const checkout = (patch: Partial<LearnCheckout> = {}): LearnCheckout => ({
  already_enrolled: false,
  course: COURSE,
  currency: "EGP",
  payment_methods: [method(), SECOND],
  open_order: null,
  buyer: { full_name: LEARNER.full_name, email: LEARNER.email, phone: null },
  ...patch,
});

const openOrder = (patch: Partial<LearnOrder> = {}) =>
  ({
    id: "o1",
    order_number: "ORD-2026-000007",
    status: "AWAITING_PAYMENT",
    price_minor: 20000,
    currency: "EGP",
    payment_method_id: "m1",
    ...patch,
  }) as LearnOrder;

const show = (kind: "course" | "book" = "course") =>
  renderInSite(<CheckoutScreen kind={kind} />, { locale: "ar", value: { learner: LEARNER } });

const pressPlace = () => fireEvent.click(screen.getByRole("button", { name: AR.placeOrder }));
const agree = () => fireEvent.click(screen.getByRole("checkbox"));

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  push.mockReset();
});

describeBothLooks("checkout", () => {
  it("says what is bought, for how much, and into which account", async () => {
    api.learnCheckout.mockResolvedValue(checkout());
    show();

    expect(await screen.findByText(COURSE.title)).toBeInTheDocument();
    expect(screen.getByText(AR.total)).toBeInTheDocument();
    expect(screen.getAllByText(/٢٥٠|250/).length).toBeGreaterThan(0);
    expect(screen.getByText("noor@instapay")).toBeInTheDocument();
    // An account the trainer did not name is called by its kind.
    expect(screen.getByText(AR.method.INSTAPAY)).toBeInTheDocument();
    // Only what the trainer set up: nothing that asks for a card.
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/card|بطاقة|فيزا/i);
  });

  it("places nothing until the terms are accepted, then leads to the order", async () => {
    api.learnCheckout.mockResolvedValue(checkout());
    api.learnPlaceOrder.mockResolvedValue({ order: openOrder() });
    show();
    await screen.findByText(COURSE.title);

    expect(screen.getByRole("button", { name: AR.placeOrder })).toBeDisabled();
    fireEvent.click(screen.getAllByRole("radio")[1]!);
    agree();
    pressPlace();

    await waitFor(() => expect(push).toHaveBeenCalledWith("/learn/noor/orders/ORD-2026-000007"));
    expect(api.learnPlaceOrder).toHaveBeenCalledTimes(1);
    expect(api.learnPlaceOrder).toHaveBeenCalledWith("noor", "tajweed", {
      payment_method_id: "m2",
      accept_terms: true,
    });
  });

  it("says a refusal in the site's language and stays on the page", async () => {
    api.learnCheckout.mockResolvedValue(checkout());
    api.learnPlaceOrder.mockRejectedValue(new LearnApiError(500, "SQLSTATE[08006]", null));
    show();
    await screen.findByText(COURSE.title);
    agree();
    pressPlace();

    expect(await screen.findByText(AR.failed)).toBeInTheDocument();
    expect(screen.queryByText(/SQLSTATE/)).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: AR.placeOrder })).toBeEnabled();
  });

  it("leads to the order already open for the same course", async () => {
    api.learnCheckout.mockResolvedValue(
      checkout({ open_order: openOrder({ status: "REJECTED" }) }),
    );
    show();

    expect(
      await screen.findByText(AR.resumeRejected.replace("{number}", "ORD-2026-000007")),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: AR.resumeCta })).toHaveAttribute(
      "href",
      "/learn/noor/orders/ORD-2026-000007",
    );
  });

  it("does not sell a course twice", async () => {
    api.learnCheckout.mockResolvedValue(checkout({ already_enrolled: true }));
    show();

    expect(await screen.findByRole("link", { name: T.course.continue })).toHaveAttribute(
      "href",
      "/learn/noor/watch/tajweed",
    );
    expect(screen.queryByRole("button", { name: AR.placeOrder })).not.toBeInTheDocument();
  });

  it("does not take an order when there is no account to pay into", async () => {
    api.learnCheckout.mockResolvedValue(checkout({ payment_methods: [] }));
    show();

    expect(await screen.findByText(AR.noMethods)).toBeInTheDocument();
    const button = screen.queryByRole("button", { name: AR.placeOrder });
    if (button) expect(button).toBeDisabled();
  });

  it("sells a book through the same page", async () => {
    api.learnBookCheckout.mockResolvedValue({
      already_owned: false,
      product: { ...COURSE, slug: "book" },
      currency: "EGP",
      payment_methods: [method()],
      open_order: null,
      buyer: null,
    });
    api.learnPlaceBookOrder.mockResolvedValue({ order: openOrder() });
    show("book");
    await screen.findByText(COURSE.title);
    agree();
    pressPlace();

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(api.learnPlaceBookOrder).toHaveBeenCalledTimes(1);
    expect(api.learnPlaceOrder).not.toHaveBeenCalled();
  });

  it("asks an anonymous visitor to sign in, and asks the site for nothing", () => {
    const openAuth = vi.fn();
    renderInSite(<CheckoutScreen kind="course" />, { locale: "ar", value: { openAuth } });

    expect(openAuth).toHaveBeenCalledWith("login");
    expect(api.learnCheckout).not.toHaveBeenCalled();
  });
});

describe("checkout, what the new look adds", () => {
  const showNew = (kind: "course" | "book" = "course", value = {}) =>
    renderInSite(<CheckoutScreen kind={kind} />, {
      locale: "ar",
      value: { learner: LEARNER, look: "new", ...value },
    });

  it("opens the picked account only, with its number ready to copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    api.learnCheckout.mockResolvedValue(checkout());
    showNew();
    await screen.findByText("noor@instapay");
    expect(screen.queryByText(SECOND.account_number!)).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("radio")[1]!);
    expect(screen.queryByText("noor@instapay")).not.toBeInTheDocument();
    expect(screen.getByText(SECOND.instructions!)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: AR.copy }));

    expect(await screen.findByRole("button", { name: AR.copied })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(SECOND.account_number);
    vi.unstubAllGlobals();
  });

  it("shows an open order at the price it was made at, and asks for nothing else", async () => {
    api.learnCheckout.mockResolvedValue(checkout({ open_order: openOrder() }));
    showNew();

    const summary = await screen.findByRole("complementary");
    expect(summary).toHaveTextContent(/٢٠٠|200/);
    expect(summary).not.toHaveTextContent(/٢٥٠|250/);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  describe("a coupon", () => {
    const C = T.coupon;
    const quote = (patch = {}) => ({
      coupon: {
        code: "RAMADAN20",
        list_price_minor: 25000,
        discount_minor: 5000,
        total_minor: 20000,
        ...patch,
      },
    });
    const type = (code: string) => {
      fireEvent.change(screen.getByRole("textbox", { name: C.label }), { target: { value: code } });
      fireEvent.click(screen.getByRole("button", { name: C.apply }));
    };
    const openWithCoupons = async (value = {}, patch: Partial<LearnCheckout> = {}) => {
      api.learnCheckout.mockResolvedValue(checkout({ takes_coupon: true, ...patch }));
      showNew("course", value);
      await screen.findByText(COURSE.title);
    };

    it("asks for one only where the server says one would work", async () => {
      api.learnCheckout.mockResolvedValue(checkout());
      showNew();
      await screen.findByText(COURSE.title);
      expect(screen.queryByRole("textbox", { name: C.label })).not.toBeInTheDocument();
    });

    it("shows the server's new total, and places the order with the coupon", async () => {
      api.learnCouponQuote.mockResolvedValue(quote());
      api.learnPlaceOrder.mockResolvedValue({ order: openOrder() });
      await openWithCoupons();
      type(" ramadan20 ");

      expect(await screen.findByTestId("coupon-applied")).toHaveTextContent("RAMADAN20");
      expect(api.learnCouponQuote).toHaveBeenCalledWith("noor", "tajweed", "ramadan20");
      const summary = screen.getByRole("complementary");
      expect(summary).toHaveTextContent(/٢٥٠|250/);
      expect(summary).toHaveTextContent(/٥٠|50/);
      expect(summary).toHaveTextContent(/٢٠٠|200/);

      agree();
      pressPlace();
      await waitFor(() =>
        expect(api.learnPlaceOrder).toHaveBeenCalledWith("noor", "tajweed", {
          payment_method_id: "m1",
          accept_terms: true,
          coupon_code: "RAMADAN20",
        }),
      );
      await waitFor(() => expect(push).toHaveBeenCalledWith("/learn/noor/orders/ORD-2026-000007"));
    });

    it("can be taken off again, and the order is then at the full price", async () => {
      api.learnCouponQuote.mockResolvedValue(quote());
      api.learnPlaceOrder.mockResolvedValue({ order: openOrder() });
      await openWithCoupons();
      type("RAMADAN20");
      fireEvent.click(await screen.findByRole("button", { name: C.remove }));

      expect(screen.queryByText(C.discount)).not.toBeInTheDocument();
      agree();
      pressPlace();
      await waitFor(() => expect(api.learnPlaceOrder).toHaveBeenCalled());
      expect(api.learnPlaceOrder.mock.calls[0]![2]).not.toHaveProperty("coupon_code");
    });

    it("says why one is refused, and leaves the price as it is", async () => {
      api.learnCouponQuote.mockRejectedValue(
        new LearnApiError(422, "expired", { code: "coupon_expired" }),
      );
      await openWithCoupons();
      type("OLD");

      expect(await screen.findByRole("alert")).toHaveTextContent(T.errors.couponExpired);
      expect(screen.queryByText(C.discount)).not.toBeInTheDocument();
    });

    it("goes back to the full price when the last use went to someone else meanwhile", async () => {
      api.learnCouponQuote.mockResolvedValue(quote());
      api.learnPlaceOrder.mockRejectedValue(
        new LearnApiError(422, "used up", { code: "coupon_used_up" }),
      );
      await openWithCoupons();
      type("RAMADAN20");
      await screen.findByTestId("coupon-applied");
      agree();
      pressPlace();

      expect(await screen.findByText(T.errors.couponUsedUp)).toBeInTheDocument();
      expect(screen.queryByText(C.discount)).not.toBeInTheDocument();
      expect(push).not.toHaveBeenCalled();
    });

    it("with nothing left to pay, asks for no transfer and opens the course", async () => {
      const refresh = vi.fn().mockResolvedValue(undefined);
      api.learnCouponQuote.mockResolvedValue(quote({ discount_minor: 25000, total_minor: 0 }));
      api.learnPlaceOrder.mockResolvedValue({
        order: openOrder({ status: "PAID", price_minor: 0 }),
      });
      // Even on a site that has no receiving account today.
      await openWithCoupons({ refresh }, { payment_methods: [] });
      type("GIFT");

      expect(await screen.findByText(C.nothingToPay)).toBeInTheDocument();
      expect(screen.queryByRole("radio")).not.toBeInTheDocument();
      agree();
      fireEvent.click(screen.getByRole("button", { name: C.open }));

      await waitFor(() => expect(push).toHaveBeenCalledWith("/learn/noor/watch/tajweed"));
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });

  it("names who the order is made out to", async () => {
    api.learnCheckout.mockResolvedValue(checkout());
    showNew();
    expect(
      within(await screen.findByRole("complementary")).getByText(LEARNER.email),
    ).toBeInTheDocument();
  });

  it("says a book is already theirs, not a course", async () => {
    api.learnBookCheckout.mockResolvedValue({ already_owned: true, product: COURSE });
    showNew("book");

    expect(await screen.findByText(T.books.youOwnIt)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: T.books.download })).toHaveAttribute(
      "href",
      "/learn/noor/b/tajweed",
    );
  });

  it("can be tried again when it did not open", async () => {
    api.learnCheckout.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.learnCheckout.mockResolvedValue(checkout());
    showNew();

    expect(await screen.findByText(T.errors.network)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: T.new.retry }));
    expect(await screen.findByText(COURSE.title)).toBeInTheDocument();
  });

  it("leaves a way to sign in after the window was closed", () => {
    const openAuth = vi.fn();
    showNew("course", { learner: null, openAuth });
    openAuth.mockClear();

    fireEvent.click(screen.getByRole("button", { name: T.auth.signIn }));
    expect(openAuth).toHaveBeenCalledWith("login");
  });
});
