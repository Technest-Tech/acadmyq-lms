import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import arMessages from "../../../../../messages/ar.json";
import { Bookings } from "./bookings";
import { PlatformWhatsApp } from "./platform-whatsapp";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  apiFetch: vi.fn(),
  listDemoBookings: vi.fn(),
  moveDemoBooking: vi.fn(),
  cancelDemoBooking: vi.fn(),
  setDemoBookingLink: vi.fn(),
  getPlatformWhatsApp: vi.fn(),
  connectPlatformWhatsApp: vi.fn(),
  logoutPlatformWhatsApp: vi.fn(),
  setPlatformNotifyPhone: vi.fn(),
  testPlatformWhatsApp: vi.fn(),
}));

import * as api from "@/lib/api";

const AT = 1_800_000_000;
const row: api.DemoBooking = {
  id: "b1",
  at: AT,
  way: "MEETING",
  phone: "+201112223334",
  meeting_url: null,
  name: "زائر",
  product: "CUSTOM_BUILD",
  message: null,
  message_kind: "BOOKED",
  message_status: "FAILED",
  message_delivered: false,
};

beforeEach(() => vi.resetAllMocks());

it("says when a confirmation failed, and sends a meeting link and a cancellation", async () => {
  vi.mocked(api.listDemoBookings).mockResolvedValue({ bookings: [row] });
  vi.mocked(api.setDemoBookingLink).mockResolvedValue({
    bookings: [{ ...row, meeting_url: "https://meet.test/a" }],
  });
  vi.mocked(api.cancelDemoBooking).mockResolvedValue({ bookings: [] });
  const changed = vi.fn();
  render(<Bookings ar onChanged={changed} />);

  expect(
    await screen.findByText(/التأكيد: موصلش، كلّمه بنفسك/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByText("إضافة لينك الميتنج"));
  fireEvent.change(screen.getByLabelText("اللينك"), {
    target: { value: "https://meet.test/a" },
  });
  fireEvent.click(screen.getByText("حفظ"));
  fireEvent.click(await screen.findByText("إلغاء"));
  expect(api.setDemoBookingLink).toHaveBeenCalledWith(
    "b1",
    "https://meet.test/a",
  );
  fireEvent.click(screen.getByRole("button", { name: "إلغاء الميعاد" }));
  expect(await screen.findByText(/مفيش مواعيد محجوزة/)).toBeInTheDocument();
  expect(changed).toHaveBeenCalledTimes(2);
});

it("moves a booking to a free time only", async () => {
  vi.mocked(api.listDemoBookings).mockResolvedValue({ bookings: [row] });
  vi.mocked(api.apiFetch).mockResolvedValue({
    slots: [
      { at: AT, booked: true },
      { at: AT + 3600, booked: false },
    ],
  });
  vi.mocked(api.moveDemoBooking).mockResolvedValue({
    bookings: [{ ...row, at: AT + 3600 }],
  });
  render(<Bookings ar onChanged={() => {}} />);
  fireEvent.click(await screen.findByText("تغيير الميعاد"));
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: String(AT + 3600) },
  });
  fireEvent.click(screen.getByText("حفظ"));
  await waitFor(() =>
    expect(api.moveDemoBooking).toHaveBeenCalledWith("b1", AT + 3600),
  );
});

it("links the platform's number and warns when reminders would go to that same number", async () => {
  const wa = {
    state: "connected",
    qr: null,
    phone: "201000000001",
    last_connected_at: null,
    notify_phone: "+201000000001",
  };
  vi.mocked(api.getPlatformWhatsApp).mockResolvedValue(wa);
  vi.mocked(api.setPlatformNotifyPhone).mockResolvedValue({
    notify_phone: "+201000000009",
  });
  vi.mocked(api.testPlatformWhatsApp).mockResolvedValue({ sent: true });
  render(
    <NextIntlClientProvider locale="ar" messages={arMessages}>
      <PlatformWhatsApp ar />
    </NextIntlClientProvider>,
  );
  expect(await screen.findByText("واتساب المواعيد")).toBeInTheDocument();
  expect(await screen.findByText(/ده نفس الرقم المربوط/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("ابعتلي التذكيرات على"), {
    target: { value: "01000000009" },
  });
  fireEvent.click(screen.getByText("حفظ الرقم"));
  expect(await screen.findByText("اتحفظ.")).toBeInTheDocument();
  expect(screen.queryByText(/ده نفس الرقم المربوط/)).toBeNull();
  fireEvent.click(screen.getByText("ابعت رسالة تجربة"));
  expect(await screen.findByText(/اتبعتت رسالة التجربة/)).toBeInTheDocument();
});
