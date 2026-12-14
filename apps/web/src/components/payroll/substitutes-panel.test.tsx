import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import type { SubstituteReport } from "@/lib/api";
import { SubstitutesPanel } from "./substitutes-panel";

// أنا مسلم, support request #2 follow-up (2026-12-05): a "copy" of each substitute's week with the
// price of each kind and where the money goes, and one lesson given its own hourly price.

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getSubstituteReport: vi.fn(),
  getSubstituteSettings: vi.fn(),
  markSubstituteLessonsPaid: vi.fn(),
  setSubstituteLessonRate: vi.fn(),
}));

import * as api from "@/lib/api";

const lesson = (over: Partial<SubstituteReport["lessons"][number]> = {}): SubstituteReport["lessons"][number] => ({
  id: "l1",
  scheduled_at_utc: "2026-12-05T18:00:00Z",
  duration_minutes: 60,
  status: "ATTENDED",
  substitute_kind: "LEAVE",
  teacher_id: "t1",
  teacher_name: "Sara",
  original_teacher_name: "Soheila",
  student_name: "Rimas",
  currency: "EGP",
  pay_minor: 7000,
  rate_minor: null,
  hourly_minor: 7000,
  paid_outside: false,
  ...over,
});

const report = (lessons: SubstituteReport["lessons"]): SubstituteReport => ({
  from: "2026-12-05",
  to: "2026-12-11",
  teachers: [
    {
      teacher_id: "t1",
      teacher_name: "Sara",
      currency: "EGP",
      backup: { lessons: 0, minutes: 0, amount_minor: 0 },
      leave: { lessons: 1, minutes: 60, amount_minor: 7000 },
      rates: { backup: [], leave: [7000] },
      payout_method: "WALLET",
      payout_handle: "01012345678",
      message: "THE WEEK'S SUMMARY",
      total_minor: 7000,
      paid_minor: 0,
      pending: 0,
    },
  ],
  lessons,
});

const show = (canEdit = true) =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="Africa/Cairo">
      <SubstitutesPanel canEdit={canEdit} today="2026-12-06" />
    </NextIntlClientProvider>,
  );

describe("SubstitutesPanel", () => {
  const writeText = vi.fn(() => Promise.resolve());

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.mocked(api.getSubstituteReport).mockResolvedValue(report([lesson()]));
    vi.mocked(api.setSubstituteLessonRate).mockResolvedValue({ ok: true, rate_minor: 6000, pay_minor: 6000 });
  });

  it("shows where the substitute's money goes and each kind's hourly price, and copies the week's summary", async () => {
    show();

    const row = await screen.findByTestId("substitutes-row");
    expect(within(row).getByTestId("payout-handle")).toHaveTextContent("01012345678");
    expect(within(row).getByTestId("substitutes-rate-of-leave")).toHaveTextContent("70");

    fireEvent.click(within(row).getByTestId("substitutes-copy"));
    expect(writeText).toHaveBeenCalledWith("THE WEEK'S SUMMARY");
    expect(await within(row).findByText(enMessages.payroll.substitutes.copied)).toBeInTheDocument();
  });

  it("lists a substitute's lessons on demand and gives one its own hourly price", async () => {
    show();

    await screen.findByTestId("substitutes-row");
    expect(screen.queryByTestId("substitutes-lesson")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("substitutes-toggle"));

    const item = screen.getByTestId("substitutes-lesson");
    expect(item).toHaveTextContent("Rimas");
    expect(item).toHaveTextContent("for Soheila");

    fireEvent.click(within(item).getByTestId("substitutes-price-edit"));
    // It opens on the price the lesson was paid at.
    expect(within(item).getByTestId("substitutes-price-input")).toHaveValue("70");
    fireEvent.change(within(item).getByTestId("substitutes-price-input"), { target: { value: "60" } });
    fireEvent.click(within(item).getByTestId("substitutes-price-save"));

    await waitFor(() => expect(api.setSubstituteLessonRate).toHaveBeenCalledWith("l1", 6000));
    // The page is read again: the figures are payroll's, never worked out here.
    await waitFor(() => expect(api.getSubstituteReport).toHaveBeenCalledTimes(2));
  });

  it("takes a lesson's own price back, and locks a lesson already paid by hand", async () => {
    vi.mocked(api.getSubstituteReport).mockResolvedValue(
      report([lesson({ rate_minor: 6000, hourly_minor: 6000, pay_minor: 6000 }), lesson({ id: "l2", paid_outside: true })]),
    );
    show();

    await screen.findByTestId("substitutes-row");
    fireEvent.click(screen.getByTestId("substitutes-toggle"));
    const [own, paid] = screen.getAllByTestId("substitutes-lesson") as [HTMLElement, HTMLElement];

    expect(own).toHaveTextContent(enMessages.payroll.substitutes.ownPrice);
    fireEvent.click(within(own).getByTestId("substitutes-price-reset"));
    await waitFor(() => expect(api.setSubstituteLessonRate).toHaveBeenCalledWith("l1", null));

    expect(within(paid).queryByTestId("substitutes-price-edit")).not.toBeInTheDocument();
    expect(within(paid).queryByTestId("substitutes-price-reset")).not.toBeInTheDocument();
  });

  it("shows the prices but offers no change to someone who cannot adjust pay", async () => {
    show(false);

    await screen.findByTestId("substitutes-row");
    fireEvent.click(screen.getByTestId("substitutes-toggle"));
    expect(screen.getByTestId("substitutes-lesson-rate")).toHaveTextContent("70");
    expect(screen.queryByTestId("substitutes-price-edit")).not.toBeInTheDocument();
  });
});
