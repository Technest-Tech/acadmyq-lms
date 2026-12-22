import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  LEARN_NOTIFICATIONS_READ_EVENT as NOTIFICATIONS_READ_EVENT,
  type LearnNotification,
  type LearnOrder,
} from "@/lib/learn-api";
import { formatMoney } from "@/lib/money";
import { describeBothLooks, renderInSite } from "@/test/learn-site";
import arMessages from "../../../../../messages/ar.json";
import enMessages from "../../../../../messages/en.json";
import MyOrdersPage from "./page";

/**
 * "My orders" (docs/lms/v1 BACKLOG V1-08): where a learner comes back to after the academy decided.
 * It has to say, in the site's language, what moved and lead to the order it moved on; and the
 * amount has to be readable on a phone.
 */

const api = vi.hoisted(() => ({
  learnOrders: vi.fn(),
  learnNotifications: vi.fn(),
  learnMarkNotificationsRead: vi.fn(),
}));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ academy: "noor" }),
  usePathname: () => "/learn/noor/orders",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const AR = arMessages.learn.orders;
/** The two looks word the same button differently. */
const RETRY = new RegExp(`${AR.retry}|${arMessages.learn.new.retry}`);
const EN = enMessages.learn.orders;

const LEARNER = { id: "l1", full_name: "منى أحمد", email: "mona@example.com", phone: null };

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
    submitted_at: null,
    confirmed_at: null,
    created_at: "2026-12-20T10:00:00Z",
    item_type: "COURSE",
    course_title: "التجويد للمبتدئين",
    course_slug: "tajweed",
    ...patch,
  };
}

function notice(patch: Partial<LearnNotification> = {}): LearnNotification {
  return {
    id: "n1",
    type: "ORDER_APPROVED",
    // What the API stores: an English sentence, written when nobody knew the reader's language.
    title: "Your course is now unlocked",
    body: null,
    data: {
      order_number: "ORD-2026-000007",
      course_title: "التجويد للمبتدئين",
      course_slug: "tajweed",
    },
    read_at: null,
    created_at: "2026-12-21T09:00:00Z",
    ...patch,
  };
}

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "");
}

async function open(
  {
    orders = [order()],
    notifications = [],
    unread = 0,
  }: { orders?: LearnOrder[]; notifications?: LearnNotification[]; unread?: number } = {},
  locale: "ar" | "en" = "ar",
) {
  api.learnOrders.mockResolvedValue({ orders });
  api.learnNotifications.mockResolvedValue({ notifications, unread });
  api.learnMarkNotificationsRead.mockResolvedValue({ ok: true });
  renderInSite(<MyOrdersPage />, { locale, value: { learner: LEARNER } });
  await waitFor(() => expect(api.learnNotifications).toHaveBeenCalled());
  if (orders.length > 0) await screen.findAllByText(orders[0]!.order_number);
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});

describeBothLooks("the list of orders", () => {
  it("shows the amount on every row, on a phone too", async () => {
    await open();

    const row = screen.getByRole("link", { name: /ORD-2026-000007/ });
    // Compared as written: the formatted amount carries direction marks and a non-breaking space.
    const amount = within(row).getByText(
      // The new look drops the zeros of a round price, the classic one writes them.
      (text) =>
        [false, true].some(
          (trimZeroDecimals) =>
            text === formatMoney({ amount: 25000, currency: "EGP" }, "ar", { trimZeroDecimals }),
        ),
      { normalizer: (text) => text },
    );
    // Not hidden below the `sm` breakpoint, and never cut short.
    for (let node: HTMLElement | null = amount; node && node !== row; node = node.parentElement) {
      expect(node.className).not.toMatch(/(^|\s)hidden(\s|$)/);
      expect(node.className).not.toMatch(/truncate/);
    }
    expect(row).toHaveAttribute("href", "/learn/noor/orders/ORD-2026-000007");
  });

  it("says on the row what an unfinished order waits for", async () => {
    await open({
      orders: [
        order(),
        order({ id: "o2", order_number: "ORD-2026-000008", status: "UNDER_REVIEW" }),
        order({ id: "o3", order_number: "ORD-2026-000009", status: "REJECTED" }),
        order({ id: "o4", order_number: "ORD-2026-000010", status: "PAID" }),
      ],
    });

    expect(screen.getByText(AR.hint.AWAITING_PAYMENT)).toBeInTheDocument();
    expect(screen.getByText(AR.hint.UNDER_REVIEW)).toBeInTheDocument();
    expect(screen.getByText(AR.hint.REJECTED)).toBeInTheDocument();
  });

  it("does not call a dropped connection 'no orders yet'", async () => {
    api.learnOrders.mockRejectedValue(new TypeError("Failed to fetch"));
    api.learnNotifications.mockRejectedValue(new TypeError("Failed to fetch"));
    renderInSite(<MyOrdersPage />, { locale: "ar", value: { learner: LEARNER } });

    expect(await screen.findByText(arMessages.learn.errors.network)).toBeInTheDocument();
    expect(screen.queryByText(AR.empty)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument();
  });
});

describeBothLooks("the academy's decisions", () => {
  it("says an approval in the site's language and leads to the order", async () => {
    await open({ notifications: [notice()], unread: 1 });

    const line = fill(AR.notice.ORDER_APPROVED, {
      number: "ORD-2026-000007",
      item: "التجويد للمبتدئين",
    });
    const link = (await screen.findByText(line)).closest("a") as HTMLAnchorElement;
    expect(link).toHaveAttribute("href", "/learn/noor/orders/ORD-2026-000007");
    // The stored English title is for the record, not for the page.
    expect(screen.queryByText("Your course is now unlocked")).not.toBeInTheDocument();
    expect(within(link).getByText(AR.noticeNew)).toBeInTheDocument();
  });

  it("shows a refusal with the academy's reason as written", async () => {
    await open({
      notifications: [
        notice({
          type: "ORDER_REJECTED",
          title: "We could not confirm your payment",
          body: "المبلغ المحوّل أقل من سعر الكورس",
          read_at: "2026-12-21T10:00:00Z",
        }),
      ],
    });

    const line = fill(AR.notice.ORDER_REJECTED, { number: "ORD-2026-000007" });
    const link = (await screen.findByText(line)).closest("a") as HTMLAnchorElement;
    expect(within(link).getByText("المبلغ المحوّل أقل من سعر الكورس")).toBeInTheDocument();
    expect(within(link).queryByText(AR.noticeNew)).not.toBeInTheDocument();
    expect(screen.queryByText("We could not confirm your payment")).not.toBeInTheDocument();
  });

  it("has a line for a kind of notice it does not know", async () => {
    await open({ notifications: [notice({ type: "SOMETHING_NEW", title: "Order update" })] });

    expect(
      await screen.findByText(fill(AR.notice.other, { number: "ORD-2026-000007" })),
    ).toBeInTheDocument();
    expect(screen.queryByText("Order update")).not.toBeInTheDocument();
  });

  it("marks them read once they are on the page, and tells the header", async () => {
    const heard = vi.fn();
    window.addEventListener(NOTIFICATIONS_READ_EVENT, heard);

    await open({ notifications: [notice()], unread: 1 });

    await waitFor(() => expect(api.learnMarkNotificationsRead).toHaveBeenCalledWith("noor"));
    await waitFor(() => expect(heard).toHaveBeenCalled());
    window.removeEventListener(NOTIFICATIONS_READ_EVENT, heard);
  });

  it("does not write anything when there is nothing new", async () => {
    await open({ notifications: [notice({ read_at: "2026-12-21T10:00:00Z" })], unread: 0 });

    await screen.findByText(AR.noticesTitle);
    expect(api.learnMarkNotificationsRead).not.toHaveBeenCalled();
  });

  it("shows no updates block to someone who has none", async () => {
    await open();

    expect(screen.queryByText(AR.noticesTitle)).not.toBeInTheDocument();
  });

  it("reads the same in English, with every kind of notice in both languages", async () => {
    await open({ notifications: [notice({ type: "ORDER_REFUNDED" })] }, "en");

    expect(
      await screen.findByText(fill(EN.notice.ORDER_REFUNDED, { number: "ORD-2026-000007" })),
    ).toBeInTheDocument();
    for (const messages of [AR, EN]) {
      for (const type of [
        "RECEIPT_RECEIVED",
        "ORDER_APPROVED",
        "ORDER_REJECTED",
        "ORDER_REFUNDED",
        "other",
      ] as const) {
        expect(messages.notice[type]).toBeTruthy();
      }
    }
  });
});
