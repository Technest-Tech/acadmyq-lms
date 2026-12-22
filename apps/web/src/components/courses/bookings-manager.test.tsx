import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bookingDetailFixture,
  bookingFixture,
  bookingFormFixture,
} from "@/components/studio/bookings/testing";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../messages/ar.json";
import { BookingsManager } from "./bookings-manager";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listBookingRequests: vi.fn(),
  getBookingSummary: vi.fn(),
  listBookingForms: vi.fn(),
  getBookingRequest: vi.fn(),
  updateBookingRequest: vi.fn(),
}));

import * as api from "@/lib/api";

const B = arMessages.bookings;
const session = makeSession("ACADEMY_OWNER", { permissions: ["booking.read", "booking.manage"] });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getBookingSummary).mockRejectedValue(new Error("none"));
  vi.mocked(api.listBookingForms).mockResolvedValue({
    forms: [bookingFormFixture()],
    site_url: null,
  });
});

describe("the school's booking desk", () => {
  it("names who moved the request just now, not who did before", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listBookingRequests).mockResolvedValue({
      rows: [bookingFixture()],
      total: 1,
    } as Awaited<ReturnType<typeof api.listBookingRequests>>);
    vi.mocked(api.getBookingRequest).mockResolvedValue({
      request: bookingDetailFixture({ handled_by_name: "Someone else" }),
    });
    vi.mocked(api.updateBookingRequest).mockResolvedValue({
      ok: true,
      request: bookingFixture({ status: "CONFIRMED" }),
    });
    render(withAuth(session, <BookingsManager />));
    await user.click((await screen.findAllByRole("button", { name: B.open }))[0]!);
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(await dialog.findByRole("button", { name: B.status.CONFIRMED }));

    const by = (name: string) => B.detail.handledBy.replace("{name}", name);
    expect(await dialog.findByText(by(session.user.fullName))).toBeInTheDocument();
    expect(dialog.queryByText(by("Someone else"))).toBeNull();
  });

  it("goes back a page when the last request of the last page is gone", async () => {
    const user = userEvent.setup();
    let total = 26;
    vi.mocked(api.listBookingRequests).mockImplementation(async (q) => {
      const page = q?.page ?? 1;
      const rows =
        page === 1
          ? [bookingFixture({ full_name: "First page" })]
          : total > 25
            ? [bookingFixture({ id: "last", full_name: "Last one" })]
            : [];
      return { rows, total } as Awaited<ReturnType<typeof api.listBookingRequests>>;
    });
    vi.mocked(api.getBookingRequest).mockResolvedValue({ request: bookingDetailFixture() });
    vi.mocked(api.updateBookingRequest).mockImplementation(async () => {
      total = 25;
      return { ok: true, request: bookingFixture({ status: "COMPLETED" }) };
    });
    render(withAuth(session, <BookingsManager />));
    await user.click(await screen.findByRole("button", { name: B.next }));
    await screen.findAllByText("Last one");
    await user.click(screen.getAllByRole("button", { name: B.open })[0]!);
    await user.click(
      await within(await screen.findByRole("dialog")).findByRole("button", {
        name: B.status.COMPLETED,
      }),
    );

    await waitFor(() => expect(screen.getAllByText("First page").length).toBeGreaterThan(0));
  });
});
