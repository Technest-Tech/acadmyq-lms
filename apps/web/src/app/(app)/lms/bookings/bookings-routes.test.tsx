import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bookingFixture, bookingFormFixture } from "@/components/studio/bookings/testing";
import { STUDIO_CAPABILITIES } from "@/components/studio/testing";
import { makeSession, withAuth } from "@/test/auth";
import { BookingsScreen } from "./screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listBookingRequests: vi.fn(),
  getBookingSummary: vi.fn(),
  listBookingForms: vi.fn(),
}));

import * as api from "@/lib/api";

const show = (capabilities: string[]) =>
  render(
    withAuth(
      makeSession("ACADEMY_OWNER", {
        permissions: ["booking.read", "booking.manage"],
        capabilities,
      }),
      <BookingsScreen />,
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listBookingRequests).mockResolvedValue({
    rows: [bookingFixture()],
    total: 1,
  } as Awaited<ReturnType<typeof api.listBookingRequests>>);
  vi.mocked(api.getBookingSummary).mockRejectedValue(new Error("none"));
  vi.mocked(api.listBookingForms).mockResolvedValue({
    forms: [bookingFormFixture()],
    site_url: null,
  });
});

describe("who gets which booking desk", () => {
  it("gives a course platform the studio's", async () => {
    show(STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-bookings-table")).toBeInTheDocument();
  });

  it("leaves a school its own", async () => {
    show(["lms"]);
    expect((await screen.findAllByText("Test Visitor")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("studio-bookings")).toBeNull();
  });
});
