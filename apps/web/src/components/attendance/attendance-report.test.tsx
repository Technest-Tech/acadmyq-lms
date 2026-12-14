import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import type { Session } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { AttendanceReport } from "./attendance-report";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getSession: vi.fn(),
  markAttendance: vi.fn(),
  putSessionReport: vi.fn(),
  markWhatsappSent: vi.fn(),
  getStudentReports: vi.fn(),
  requestFree: vi.fn(),
  previewSessionDuration: vi.fn(),
  updateSessionDuration: vi.fn(),
  revertAttendance: vi.fn(),
}));

vi.mock("@/lib/subscriptions-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/subscriptions-api")>()),
  moveLessonSubscription: vi.fn(),
}));

import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import * as subsApi from "@/lib/subscriptions-api";

function detail(
  overrides: Partial<api.SessionDetailResponse> = {},
): api.SessionDetailResponse {
  return {
    session: {
      id: "se1",
      student_id: "st1",
      teacher_id: "t1",
      student_name: "Abdullah",
      teacher_name: "Ustadh",
      academy_name: "Test Academy",
      scheduled_at_utc: "2026-06-01T15:00:00Z",
      duration_minutes: 30,
      session_number: null,
      session_number_scope: null,
      status: "SCHEDULED",
      status_reason: null,
      billed: false,
      outcome_set_at: null,
      classification: { billableToStudent: false, countsForTeacher: false },
      pending_cancellation: null,
      pending_free: null,
    },
    report: null,
    reportFields: [
      {
        id: "f1",
        academy_id: "a1",
        key: "surah_from",
        label_ar: "من",
        label_en: "From surah",
        field_type: "TEXT",
        options: null,
        sort_order: 0,
        is_required: true,
        is_active: true,
      },
      {
        id: "f2",
        academy_id: "a1",
        key: "tajweed_rating",
        label_ar: "تجويد",
        label_en: "Tajweed",
        field_type: "SELECT",
        options: ["ممتاز", "جيد"],
        sort_order: 1,
        is_required: false,
        is_active: true,
      },
      {
        id: "f3",
        academy_id: "a1",
        key: "notes",
        label_ar: "ملاحظات",
        label_en: "Notes",
        field_type: "TEXTAREA",
        options: null,
        sort_order: 2,
        is_required: false,
        is_active: true,
      },
    ],
    inactiveReportFields: [],
    ...overrides,
  };
}

function ownerSession(): Session {
  return makeSession("ACADEMY_OWNER", {
    permissions: [
      "session.read",
      "session.mark_attendance",
      "session.write_report",
    ],
  });
}

/** An owner who may also take a recorded outcome back. */
function reverterSession(): Session {
  return makeSession("ACADEMY_OWNER", {
    permissions: [
      "session.read",
      "session.mark_attendance",
      "session.write_report",
      "session.revert_attendance",
    ],
  });
}

function renderPanel(session: Session = ownerSession()) {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue(session)}>
        <AttendanceReport sessionId="se1" onError={vi.fn()} />
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
}

describe("AttendanceReport (Sprint 6 §2/§6)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getSession).mockResolvedValue(detail());
    vi.mocked(api.markAttendance).mockResolvedValue({
      status: "ATTENDED",
      billed: true,
      classification: { billableToStudent: true, countsForTeacher: true },
    });
    vi.mocked(api.putSessionReport).mockResolvedValue({ ok: true, values: {} });
    vi.mocked(api.getStudentReports).mockResolvedValue({
      reports: [],
      total: 0,
      page: 1,
      pageSize: 25,
    });
  });

  it("renders the rich lesson-report editor", async () => {
    renderPanel();

    expect(await screen.findByTestId("report-text")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bullet list" })).toBeInTheDocument();
  });

  it("stages an outcome and records it when the report is saved (AC-6.1)", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(api.markAttendance).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("save-report"));

    await waitFor(() =>
      expect(api.markAttendance).toHaveBeenCalledWith("se1", {
        status: "ATTENDED",
        override_timing: true,
      }),
    );
  });

  it("shows report validation errors returned by the API (AC-6.5)", async () => {
    const user = userEvent.setup();
    vi.mocked(api.putSessionReport).mockRejectedValueOnce(
      new ApiError(422, "invalid", {
        errors: { "values.surah_from": ["From surah is required."] },
      }),
    );
    renderPanel();

    await user.click(await screen.findByTestId("save-report"));

    expect(await screen.findByRole("alert")).toHaveTextContent("invalid");
  });

  it("surfaces a timing rejection from the API (AC-6.9)", async () => {
    const user = userEvent.setup();
    vi.mocked(api.markAttendance).mockRejectedValueOnce(
      new ApiError(422, "This session has not started yet."),
    );
    renderPanel();

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    await user.click(screen.getByTestId("save-report"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This session has not started yet.",
    );
  });

  it("composes the WhatsApp report and surfaces a deep link on click", async () => {
    const user = userEvent.setup();
    const d = detail({
      report: {
        values: { surah_from: "Al-Imran 85" },
        filled_by_user_id: "u1",
        filled_at: "2026-06-01T16:00:00Z",
        whatsapp_sent_at: null,
        whatsapp_channel: null,
      },
    });
    d.session.status = "ATTENDED"; // WhatsApp send is offered only once the lesson is attended
    vi.mocked(api.getSession).mockResolvedValue(d);
    vi.mocked(api.markWhatsappSent).mockResolvedValue({
      ok: true,
      sentAt: "2026-06-01T17:00:00Z",
      channel: "MANUAL_WHATSAPP",
      message: {
        text: "📋 Session Report\n• Surah from: Al-Imran 85",
        phone: "+201001234567",
        deeplink: "https://wa.me/201001234567?text=hi",
      },
    });
    renderPanel();

    // The button is enabled; clicking it records the send and reveals the deep link.
    const btn = await screen.findByTestId("compose-whatsapp");
    expect(btn).toBeEnabled();
    await user.click(btn);

    expect(api.markWhatsappSent).toHaveBeenCalledWith("se1");
    const result = await screen.findByTestId("whatsapp-result");
    expect(result).toHaveTextContent("Al-Imran 85");
    const openLink = within(result).getByRole("link");
    expect(openLink).toHaveAttribute(
      "href",
      "https://wa.me/201001234567?text=hi",
    );
  });

  it("shows a success alert after recording an outcome", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    await user.click(screen.getByTestId("save-report"));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Report saved.",
    );
  });

  it("opens the report-history popup (AC-6.11)", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByTestId("open-history"));

    // The history modal mounts the archive DataTable.
    expect(
      await screen.findByTestId("report-archive-table"),
    ).toBeInTheDocument();
  });

  it("previews invoice and salary changes before correcting an attended duration", async () => {
    const user = userEvent.setup();
    const d = detail();
    d.session.status = "ATTENDED";
    d.session.billed = true;
    d.session.duration_minutes = 30;
    d.session.classification = {
      billableToStudent: true,
      countsForTeacher: true,
    };
    vi.mocked(api.getSession).mockResolvedValue(d);
    vi.mocked(api.previewSessionDuration).mockResolvedValue({
      session_id: "se1",
      duration_before: 30,
      duration_after: 60,
      can_change: true,
      blockers: [],
      invoice: {
        invoice_id: "inv1",
        status: "OPEN",
        currency: "EGP",
        pricing_basis: "PER_HOUR",
        amount_before: 3000,
        amount_after: 6000,
      },
      package: null,
      payout: {
        payout_id: "pay1",
        currency: "EGP",
        finalized: false,
        amount_before: 5000,
        amount_after: 10000,
      },
    });
    vi.mocked(api.updateSessionDuration).mockResolvedValue({
      ok: true,
      impact: {
        session_id: "se1",
        duration_before: 30,
        duration_after: 60,
        can_change: true,
        blockers: [],
        invoice: null,
        package: null,
        payout: null,
      },
    });

    renderPanel(
      makeSession("ACADEMY_OWNER", {
        permissions: [
          "session.read",
          "session.mark_attendance",
          "session.write_report",
          "student.set_price",
        ],
      }),
    );

    await user.click(await screen.findByTestId("edit-session-duration"));
    const input = screen.getByLabelText("Correct duration");
    fireEvent.change(input, { target: { value: "60" } });
    await user.click(screen.getByTestId("review-duration-change"));

    expect(await screen.findByTestId("duration-impact")).toHaveTextContent(
      "Student invoice",
    );
    expect(api.updateSessionDuration).not.toHaveBeenCalled();
    const confirm = await screen.findByTestId("confirm-duration-change");
    expect(input).toHaveValue(60);
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() =>
      expect(api.updateSessionDuration).toHaveBeenCalledWith("se1", 60),
    );
  });

  const finishedPackageImpact = (over: {
    consumed_after: number;
    reopens: boolean;
    movedBack?: { sequence_no: number; lessons: number; remaining_after: number };
  }) => ({
    session_id: "se1",
    duration_before: 30,
    duration_after: 30,
    can_change: true,
    blockers: [] as [],
    invoice: null,
    payout: null,
    package: {
      package_id: "pk1",
      label: "6 hours",
      status: "COMPLETED",
      currency: "EGP",
      consumed_before: 360,
      consumed_after: over.consumed_after,
      remaining_before: 0,
      remaining_after: 360 - over.consumed_after,
      overdrawn_after: 0,
      credit_overdrawn_after: 0,
      will_complete: false,
      reopens: over.reopens,
      renewal_undone: over.reopens
        ? { sequence_no: 2, amount_minor: 36000, currency: "EGP" }
        : null,
      own_bill_voided: null,
      stays_closed: null,
      lessons_moved_back: over.movedBack ?? null,
      block_moves: over.reopens || over.movedBack !== undefined,
    },
  });

  async function openDurationAt(minutes: number) {
    const user = userEvent.setup();
    const d = detail();
    d.session.status = "ATTENDED";
    d.session.billed = true;
    d.session.duration_minutes = minutes;
    d.session.classification = {
      billableToStudent: true,
      countsForTeacher: true,
    };
    vi.mocked(api.getSession).mockResolvedValue(d);
    renderPanel(
      makeSession("ACADEMY_OWNER", {
        permissions: [
          "session.read",
          "session.mark_attendance",
          "session.write_report",
          "student.set_price",
        ],
      }),
    );
    await user.click(await screen.findByTestId("edit-session-duration"));
    return user;
  }

  it("corrects a finished package still holding the old length, and says what comes back", async () => {
    vi.mocked(api.previewSessionDuration).mockResolvedValue(
      finishedPackageImpact({ consumed_after: 330, reopens: true }),
    );
    vi.mocked(api.updateSessionDuration).mockResolvedValue({
      ok: true,
      impact: finishedPackageImpact({ consumed_after: 330, reopens: true }),
    });

    // Already 30 on the lesson (corrected on the payroll page), so the number does not change.
    const user = await openDurationAt(30);
    await user.click(screen.getByTestId("review-duration-change"));

    const impact = await screen.findByTestId("duration-impact");
    expect(impact).toHaveTextContent("goes back to open with 30 min left");
    expect(impact).toHaveTextContent("automatic renewal (package #2)");

    const confirm = screen.getByTestId("confirm-duration-change");
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() =>
      expect(api.updateSessionDuration).toHaveBeenCalledWith("se1", 30),
    );
  });

  it("says how many lessons come back from the next package, even on the same number", async () => {
    vi.mocked(api.previewSessionDuration).mockResolvedValue(
      finishedPackageImpact({
        consumed_after: 360,
        reopens: false,
        movedBack: { sequence_no: 2, lessons: 1, remaining_after: 300 },
      }),
    );

    const user = await openDurationAt(30);
    await user.click(screen.getByTestId("review-duration-change"));

    expect(await screen.findByTestId("duration-impact")).toHaveTextContent(
      "1 lesson moves back from package #2",
    );
    expect(screen.getByTestId("confirm-duration-change")).toBeEnabled();
  });

  it("offers nothing to confirm when the length is already right everywhere", async () => {
    vi.mocked(api.previewSessionDuration).mockResolvedValue(
      finishedPackageImpact({ consumed_after: 360, reopens: false }),
    );

    const user = await openDurationAt(30);
    await user.click(screen.getByTestId("review-duration-change"));

    expect(await screen.findByTestId("duration-impact")).toHaveTextContent(
      "already right everywhere",
    );
    expect(screen.getByTestId("confirm-duration-change")).toBeDisabled();
  });

  it("hides attendance controls when the user lacks the capability (AC-6.8)", async () => {
    renderPanel(makeSession("TEACHER", { permissions: ["session.read"] }));

    await screen.findByTestId("attendance-report");
    // No write capabilities → the outcome buttons are disabled and the save button is absent.
    expect(screen.getByTestId("outcome-ATTENDED")).toBeDisabled();
    expect(screen.queryByTestId("save-report")).not.toBeInTheDocument();
  });

  // ── FREE lesson: admin gets the billing popup; teacher goes through approval ──

  it("opens the billing popup when an OWNER marks a lesson free (like cancel)", async () => {
    const user = userEvent.setup();
    renderPanel(
      makeSession("ACADEMY_OWNER", {
        permissions: [
          "session.read",
          "session.mark_attendance",
          "session.write_report",
          "session.free",
        ],
      }),
    );

    await user.click(await screen.findByTestId("outcome-FREE"));

    // The shared charge-student / pay-teacher popup appears — same as a cancellation.
    expect(
      await screen.findByTestId("cancel-billing-confirm"),
    ).toBeInTheDocument();
    // Nothing is applied until the owner confirms the billing decision.
    expect(api.markAttendance).not.toHaveBeenCalled();
    expect(api.requestFree).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("cancel-billing-confirm"));
    expect(api.markAttendance).toHaveBeenCalledWith(
      "se1",
      expect.objectContaining({ status: "FREE" }),
    );
  });

  it("lets the office pay the teacher half of a lesson the student cancelled", async () => {
    const user = userEvent.setup();
    renderPanel(
      makeSession("ACADEMY_OWNER", {
        permissions: [
          "session.read",
          "session.mark_attendance",
          "session.write_report",
          "session.cancel",
          "session.bill_override",
        ],
      }),
    );

    await user.click(await screen.findByTestId("outcome-CANCELLED_BY_STUDENT"));
    // No, a quarter, a half, the whole lesson — "No" until the office picks.
    expect(await screen.findByTestId("teacher-share-0")).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByTestId("teacher-share-50"));
    await user.click(screen.getByTestId("cancel-billing-confirm"));

    expect(api.markAttendance).toHaveBeenCalledWith(
      "se1",
      expect.objectContaining({
        status: "CANCELLED_BY_STUDENT",
        pay_teacher: true,
        teacher_pay_percent: 50,
      }),
    );
  });

  it("keeps the reason a supervisor typed when the office re-decides a cancelled lesson's money", async () => {
    const user = userEvent.setup();
    const base = detail();
    vi.mocked(api.getSession).mockResolvedValue({
      ...base,
      session: { ...base.session, status: "CANCELLED_BY_STUDENT", status_reason: "الطالب مسافر" },
    });
    renderPanel(
      makeSession("ACADEMY_OWNER", {
        permissions: [
          "session.read",
          "session.mark_attendance",
          "session.write_report",
          "session.cancel",
          "session.bill_override",
        ],
      }),
    );

    await user.click(await screen.findByTestId("outcome-CANCELLED_BY_STUDENT"));
    // The popup opens with the supervisor's reason, not an empty box that would save over it.
    expect(await screen.findByRole("textbox", { name: "Reason" })).toHaveValue("الطالب مسافر");
    await user.click(screen.getByTestId("teacher-share-50"));
    await user.click(screen.getByTestId("cancel-billing-confirm"));

    expect(api.markAttendance).toHaveBeenCalledWith(
      "se1",
      expect.objectContaining({ status: "CANCELLED_BY_STUDENT", reason: "الطالب مسافر" }),
    );
  });

  it("sends a holiday's marker back untouched, showing it as the holiday label", async () => {
    const user = userEvent.setup();
    const base = detail();
    vi.mocked(api.getSession).mockResolvedValue({
      ...base,
      session: { ...base.session, status: "CANCELLED_BY_TEACHER", status_reason: "HOLIDAY" },
    });
    renderPanel(
      makeSession("ACADEMY_OWNER", {
        permissions: ["session.read", "session.mark_attendance", "session.write_report", "session.cancel"],
      }),
    );

    await user.click(await screen.findByTestId("outcome-CANCELLED_BY_TEACHER"));
    expect(await screen.findByRole("textbox", { name: "Reason" })).toHaveValue("Holiday");
    await user.click(screen.getByTestId("cancel-billing-confirm"));

    // Lifting the holiday finds its lessons by this marker.
    expect(api.markAttendance).toHaveBeenCalledWith(
      "se1",
      expect.objectContaining({ status: "CANCELLED_BY_TEACHER", reason: "HOLIDAY" }),
    );
  });

  it("routes a TEACHER's free mark through the approval request flow", async () => {
    const user = userEvent.setup();
    vi.mocked(api.requestFree).mockResolvedValue({
      requestId: "r1",
      status: "PENDING",
    });
    renderPanel(
      makeSession("TEACHER", {
        permissions: [
          "session.read",
          "session.mark_attendance",
          "session.write_report",
          "session.free_request",
        ],
      }),
    );

    // Picking FREE never opens the billing popup for a teacher…
    await user.click(await screen.findByTestId("outcome-FREE"));
    expect(
      screen.queryByTestId("cancel-billing-confirm"),
    ).not.toBeInTheDocument();

    // …saving raises a free request for the owner to approve, not a direct mark.
    await user.click(await screen.findByTestId("save-report"));
    expect(api.requestFree).toHaveBeenCalledWith("se1", {});
    expect(api.markAttendance).not.toHaveBeenCalled();
  });
  // ── Undoing a recorded outcome ───────────────────────────────────────────
  // Picking a different card CORRECTS a mis-marked lesson; this is the other case — the lesson
  // did not happen at all, and has to go back to pending (the only state a reschedule accepts).

  it("offers undo on a recorded lesson and reloads it once taken back", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getSession).mockResolvedValue(
      detail({
        session: { ...detail().session, status: "ATTENDED", billed: true },
      }),
    );
    vi.mocked(api.revertAttendance).mockResolvedValue({
      status: "SCHEDULED",
      billed: false,
      classification: { billableToStudent: false, countsForTeacher: false },
    });
    renderPanel(reverterSession());

    await user.click(await screen.findByTestId("revert-outcome"));
    // A charged lesson says so before it is undone — the money moving back is the part a status
    // word like "undo" hides.
    expect(
      screen.getByText(/removes it from the student's invoice/i),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId("revert-confirm"));

    await waitFor(() => expect(api.revertAttendance).toHaveBeenCalledWith("se1"));
    // Reloaded, so the outcome cards, the billing tags and the badge all come from the server.
    await waitFor(() => expect(api.getSession).toHaveBeenCalledTimes(2));
  });

  it("keeps the dialog open and shows the server's reason when the money is settled", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getSession).mockResolvedValue(
      detail({ session: { ...detail().session, status: "ATTENDED", billed: true } }),
    );
    vi.mocked(api.revertAttendance).mockRejectedValue(
      new Error("This session's invoice is already closed and can no longer be changed."),
    );
    renderPanel(reverterSession());

    await user.click(await screen.findByTestId("revert-outcome"));
    await user.click(screen.getByTestId("revert-confirm"));

    expect(await screen.findByTestId("revert-error")).toHaveTextContent(
      "invoice is already closed",
    );
    expect(api.getSession).toHaveBeenCalledTimes(1);
  });

  it("hides undo without the capability, and on a lesson nobody has marked", async () => {
    // Same recorded lesson, but the viewer only holds the marking capability.
    vi.mocked(api.getSession).mockResolvedValue(
      detail({ session: { ...detail().session, status: "ATTENDED" } }),
    );
    const { unmount } = render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <AuthContext.Provider value={authValue(ownerSession())}>
          <AttendanceReport sessionId="se1" onError={vi.fn()} />
        </AuthContext.Provider>
      </NextIntlClientProvider>,
    );
    expect(await screen.findByTestId("attendance-report")).toBeInTheDocument();
    expect(screen.queryByTestId("revert-outcome")).not.toBeInTheDocument();
    unmount();

    // And with the capability, but nothing recorded yet — there is nothing to take back.
    vi.mocked(api.getSession).mockResolvedValue(detail());
    renderPanel(reverterSession());
    expect(await screen.findByTestId("attendance-report")).toBeInTheDocument();
    expect(screen.queryByTestId("revert-outcome")).not.toBeInTheDocument();
  });
});

describe("AttendanceReport — the academy's own lesson report (lesson_report)", () => {
  const field = (over: Partial<api.ReportField>): api.ReportField => ({
    id: over.key ?? "f",
    academy_id: "a1",
    key: "k",
    label_ar: "ح",
    label_en: "Field",
    field_type: "TEXT",
    options: null,
    sort_order: 0,
    is_required: false,
    is_active: true,
    section: null,
    max_value: null,
    ...over,
  });
  const structuredFields = [
    field({ key: "hifz_score", label_en: "Memorisation", field_type: "NUMBER", max_value: 10, section: "Evaluation" }),
    field({ key: "next_hifz", label_en: "New memorisation", section: "Next homework" }),
  ];

  function structuredSession(withCapability = true): Session {
    return makeSession("ACADEMY_OWNER", {
      permissions: ["session.read", "session.mark_attendance", "session.write_report"],
      capabilities: withCapability ? ["report_card", "lesson_report"] : ["report_card"],
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getSession).mockResolvedValue(detail({ reportFields: structuredFields }));
    vi.mocked(api.markAttendance).mockResolvedValue({
      status: "ATTENDED",
      billed: true,
      classification: { billableToStudent: true, countsForTeacher: true },
    });
    vi.mocked(api.putSessionReport).mockResolvedValue({ ok: true, values: {} });
  });

  it("shows the academy's form under its sections instead of the free-text box, and saves the answers", async () => {
    const user = userEvent.setup();
    renderPanel(structuredSession());

    expect(await screen.findByTestId("structured-report")).toBeInTheDocument();
    expect(screen.queryByTestId("report-text")).not.toBeInTheDocument();
    expect(screen.getByText("Evaluation")).toBeInTheDocument();
    expect(screen.getByText("Next homework")).toBeInTheDocument();

    await user.click(screen.getByTestId("outcome-ATTENDED"));
    await user.click(screen.getByTestId("score-hifz_score-9"));
    await user.type(screen.getByLabelText("New memorisation"), "Al-Ma'idah 61-81");
    await user.click(screen.getByTestId("save-report"));

    await waitFor(() =>
      expect(api.putSessionReport).toHaveBeenCalledWith("se1", {
        hifz_score: 9,
        next_hifz: "Al-Ma'idah 61-81",
        is_free_trial: false,
      }),
    );
  });

  it("shows a saved report as label and answer, a score with its out-of", async () => {
    vi.mocked(api.getSession).mockResolvedValue(
      detail({
        reportFields: structuredFields,
        report: {
          values: { hifz_score: 8 },
          filled_by_user_id: "u1",
          filled_at: "2026-06-01T16:00:00Z",
          whatsapp_sent_at: null,
          whatsapp_channel: null,
        },
      }),
    );
    renderPanel(structuredSession());

    const readonly = await screen.findByTestId("report-readonly");
    expect(readonly).toHaveTextContent("Memorisation:");
    expect(readonly).toHaveTextContent("8 / 10");
    expect(readonly).not.toHaveTextContent("New memorisation");
  });

  it("keeps the free-text box for a client that doesn't have it switched on", async () => {
    renderPanel(structuredSession(false));

    expect(await screen.findByTestId("report-text")).toBeInTheDocument();
    expect(screen.queryByTestId("structured-report")).not.toBeInTheDocument();
  });
});

// ── A learning centre: the outcome and the WhatsApp message, not the report box ──
// The free-text report is the Quran academy's machinery; a centre (`centre`) that never opted into
// the structured report (`lesson_report`) records the outcome and keeps the report editor, its edit
// button and the archive out of the way. Any academy that is not a centre is untouched (above).
describe("AttendanceReport — a learning centre without the lesson report", () => {
  function centreSession(withLessonReport = false): Session {
    return makeSession("ACADEMY_OWNER", {
      permissions: ["session.read", "session.mark_attendance", "session.write_report"],
      capabilities: withLessonReport ? ["groups", "accounting", "centre", "lesson_report"] : ["groups", "accounting", "centre"],
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getSession).mockResolvedValue(detail());
    vi.mocked(api.getStudentReports).mockResolvedValue({ reports: [], total: 0, page: 1, pageSize: 25 });
  });

  it("keeps the outcome and drops the report editor, its edit button and the archive", async () => {
    renderPanel(centreSession());

    expect(await screen.findByTestId("current-status")).toBeInTheDocument();
    expect(screen.queryByTestId("report-text")).not.toBeInTheDocument();
    expect(screen.queryByTestId("edit-report")).not.toBeInTheDocument();
    expect(screen.queryByTestId("open-history")).not.toBeInTheDocument();
    expect(screen.queryByTestId("save-report")).not.toBeInTheDocument();
  });

  // Live at Lingo 2026-11-05: with the box gone the save went too, so "حضر" was picked and never
  // saved — no private lesson could be marked. Picking an outcome has to bring the save back.
  it("saves the outcome it picked, with no report box", async () => {
    const user = userEvent.setup();
    renderPanel(centreSession());

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(screen.queryByTestId("report-text")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("save-report"));

    await waitFor(() =>
      expect(api.markAttendance).toHaveBeenCalledWith("se1", {
        status: "ATTENDED",
        override_timing: true,
      }),
    );
  });

  // Lingo 2026-11-05: the desk chooses which subscription a delivered lesson counts on.
  it("shows the subscription an attended lesson counts on, and moves it to another", async () => {
    const user = userEvent.setup();
    const d = detail();
    d.session.status = "ATTENDED";
    d.subscription_choices = {
      current: "b1",
      options: [
        { id: "b1", label: "8 lessons", course: "English", sequence_no: 1, teacher_name: "Ms Salma", lessons_sold: 8, lessons_used: 3, status: "OPEN", available: true },
        { id: "b2", label: "4 lessons", course: "Talk", sequence_no: 2, teacher_name: "Ms Salma", lessons_sold: 4, lessons_used: 0, status: "OPEN", available: true },
        { id: "b3", label: "2 lessons", course: null, sequence_no: 3, teacher_name: null, lessons_sold: 2, lessons_used: 2, status: "FINISHED", available: false },
      ],
    };
    vi.mocked(api.getSession).mockResolvedValue(d);
    vi.mocked(subsApi.moveLessonSubscription).mockResolvedValue({ subscription_choices: null });
    const owner = makeSession("ACADEMY_OWNER", {
      permissions: ["session.read", "session.mark_attendance", "session.write_report", "package.manage"],
      capabilities: ["groups", "accounting", "centre"],
    });
    renderPanel(owner);

    const select = (await screen.findByTestId("lesson-subscription-select")) as HTMLSelectElement;
    expect(select.value).toBe("b1");
    expect(select).toBeEnabled();
    expect((within(select).getByRole("option", { name: /#3/ }) as HTMLOptionElement).disabled).toBe(true);
    await user.selectOptions(select, "b2");
    await waitFor(() => expect(subsApi.moveLessonSubscription).toHaveBeenCalledWith("se1", "b2"));
    await user.selectOptions(select, "__outside__");
    await waitFor(() => expect(subsApi.moveLessonSubscription).toHaveBeenCalledWith("se1", null));
  });

  it("shows where the lesson counts but locks the choice without package.manage", async () => {
    const d = detail();
    d.session.status = "ATTENDED";
    d.subscription_choices = { current: null, options: [] };
    vi.mocked(api.getSession).mockResolvedValue(d);
    renderPanel(centreSession());
    const select = (await screen.findByTestId("lesson-subscription-select")) as HTMLSelectElement;
    expect(select.value).toBe("__outside__");
    expect(select).toBeDisabled();
  });

  it("still offers the WhatsApp message once the lesson is attended and recorded", async () => {
    const d = detail();
    d.session.status = "ATTENDED";
    d.report = { values: { report_text: "" }, filled_by_user_id: "u1", filled_at: "2026-06-01T16:00:00Z", whatsapp_sent_at: null, whatsapp_channel: null };
    vi.mocked(api.getSession).mockResolvedValue(d);
    renderPanel(centreSession());

    expect(await screen.findByTestId("compose-whatsapp")).toBeInTheDocument();
    expect(screen.queryByTestId("report-text")).not.toBeInTheDocument();
  });

  it("brings the report back for a centre that opted into the structured lesson report", async () => {
    renderPanel(centreSession(true));

    expect(await screen.findByTestId("open-history")).toBeInTheDocument();
  });
});

describe("AttendanceReport — a double lesson on a block counted in lessons", () => {
  const managerSession = () =>
    makeSession("ACADEMY_OWNER", {
      permissions: ["session.read", "session.mark_attendance", "session.write_report", "package.manage"],
    });
  const onLessonsBlock = () =>
    detail({ session: { ...detail().session, counts_in_lessons: true, package_lessons: 1 } });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.markAttendance).mockResolvedValue({
      status: "ATTENDED",
      billed: true,
      classification: { billableToStudent: true, countsForTeacher: true },
    });
    vi.mocked(api.putSessionReport).mockResolvedValue({ ok: true, values: {} });
    vi.mocked(api.getStudentReports).mockResolvedValue({ reports: [], total: 0, page: 1, pageSize: 25 });
  });

  it("records the lesson as two when the office ticks it", async () => {
    vi.mocked(api.getSession).mockResolvedValue(onLessonsBlock());
    const user = userEvent.setup();
    renderPanel(managerSession());

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    await user.click(screen.getByTestId("double-lesson-toggle"));
    await user.click(screen.getByTestId("save-report"));

    await waitFor(() =>
      expect(api.markAttendance).toHaveBeenCalledWith("se1", {
        status: "ATTENDED",
        override_timing: true,
        package_lessons: 2,
      }),
    );
  });

  it("offers it only on a block counted in lessons, to someone who manages packages, for an attended lesson", async () => {
    vi.mocked(api.getSession).mockResolvedValue(onLessonsBlock());
    const user = userEvent.setup();
    renderPanel(ownerSession());
    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(screen.queryByTestId("double-lesson")).not.toBeInTheDocument();
  });

  it("is not offered when the block counts minutes", async () => {
    vi.mocked(api.getSession).mockResolvedValue(detail());
    const user = userEvent.setup();
    renderPanel(managerSession());
    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(screen.queryByTestId("double-lesson")).not.toBeInTheDocument();
  });
});

// Settings → Controls "report required" (2026-11-21): a teacher records a lesson as attended only
// once its report is written. The API refuses it too; the popup holds the button and saves the
// report FIRST, so the API finds it when the lesson is recorded.
describe("AttendanceReport — report required before a teacher records the lesson", () => {
  const teacherPerms = ["session.read", "session.mark_attendance", "session.write_report"];
  const academy = { name: "Noor Academy", displayName: "Noor Academy", logoUrl: null, country: "EG", defaultCurrency: "EGP" };
  const teacher = (required: boolean, capabilities?: string[]): Session =>
    makeSession("TEACHER", {
      permissions: teacherPerms,
      academy: { ...academy, teacherReportRequired: required },
      ...(capabilities ? { capabilities } : {}),
    });

  /** Type into the rich editor the way the browser does: content, then an input event. */
  function typeReport(html: string) {
    const editor = screen.getByTestId("report-text");
    editor.innerHTML = html;
    fireEvent.input(editor);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getSession).mockResolvedValue(detail());
    vi.mocked(api.markAttendance).mockResolvedValue({
      status: "ATTENDED",
      billed: true,
      classification: { billableToStudent: true, countsForTeacher: true },
    });
    vi.mocked(api.putSessionReport).mockResolvedValue({ ok: true, values: {} });
  });

  it("holds the save button until the report is written, then saves the report before the attendance", async () => {
    const user = userEvent.setup();
    renderPanel(teacher(true));

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(screen.getByTestId("save-report")).toBeDisabled();
    expect(screen.getByTestId("report-required-hint")).toHaveTextContent(
      "Write the lesson report first, then you can record attendance.",
    );

    // Blank lines are not a report.
    typeReport("<p>&nbsp;</p>");
    expect(screen.getByTestId("save-report")).toBeDisabled();

    typeReport("<p>Al-Mulk 1-10</p>");
    expect(screen.queryByTestId("report-required-hint")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("save-report"));

    await waitFor(() => expect(api.markAttendance).toHaveBeenCalled());
    expect(api.putSessionReport).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.putSessionReport).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(api.markAttendance).mock.invocationCallOrder[0]!,
    );
  });

  it("takes one answer on the academy's own form as a written report", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getSession).mockResolvedValue(
      detail({
        reportFields: [
          {
            id: "f1", academy_id: "a1", key: "hifz_score", label_ar: "حفظ", label_en: "Memorisation",
            field_type: "NUMBER", options: null, sort_order: 0, is_required: false, is_active: true,
            section: null, max_value: 10,
          },
        ],
      }),
    );
    renderPanel(teacher(true, ["report_card", "lesson_report"]));

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(screen.getByTestId("save-report")).toBeDisabled();
    await user.click(screen.getByTestId("score-hifz_score-9"));
    expect(screen.getByTestId("save-report")).toBeEnabled();
  });

  it("changes nothing where the academy has not switched it on", async () => {
    const user = userEvent.setup();
    renderPanel(teacher(false));

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(screen.getByTestId("save-report")).toBeEnabled();
    expect(screen.queryByTestId("report-required-hint")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("save-report"));

    // The old order: the outcome, then the report.
    await waitFor(() => expect(api.putSessionReport).toHaveBeenCalled());
    expect(vi.mocked(api.markAttendance).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(api.putSessionReport).mock.invocationCallOrder[0]!,
    );
  });

  it("never holds the office to it", async () => {
    const user = userEvent.setup();
    renderPanel(
      makeSession("ACADEMY_OWNER", {
        permissions: teacherPerms,
        academy: { ...academy, teacherReportRequired: true },
      }),
    );

    await user.click(await screen.findByTestId("outcome-ATTENDED"));
    expect(screen.getByTestId("save-report")).toBeEnabled();
  });
});

// Settings → سياسة الحصص: an academy that wrote down what an absence or a cancellation costs and
// pays. Without one nothing here changes; with one, absence is an outcome and the money questions
// open on the academy's own answers.
describe("AttendanceReport — an academy with a lesson policy", () => {
  const rules = {
    ABSENT_UNEXCUSED: { student: true, teacher: 50 },
    ABSENT_EXCUSED: { student: false, teacher: 0 },
    CANCELLED_BY_STUDENT: { student: true, teacher: 25 },
    CANCELLED_BY_TEACHER: { student: false, teacher: 0 },
  } as const;
  const academy = { name: "Noor", displayName: "Noor", logoUrl: null, country: "EG", defaultCurrency: "EGP" };
  const office = (lessonPolicy: typeof rules | null) =>
    makeSession("ACADEMY_OWNER", {
      permissions: ["session.read", "session.mark_attendance", "session.write_report", "session.cancel", "session.bill_override"],
      academy: { ...academy, lessonPolicy },
    });
  const teacher = (lessonPolicy: typeof rules | null) =>
    makeSession("TEACHER", {
      permissions: ["session.read", "session.mark_attendance", "session.write_report", "session.cancel_request"],
      academy: { ...academy, lessonPolicy },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getSession).mockResolvedValue(detail());
    vi.mocked(api.markAttendance).mockResolvedValue({
      status: "ABSENT_UNEXCUSED",
      billed: true,
      classification: { billableToStudent: true, countsForTeacher: true },
    });
    vi.mocked(api.putSessionReport).mockResolvedValue({ ok: true, values: {} });
  });

  it("offers no absence, and opens a cancellation on No / No, where the academy has no policy", async () => {
    const user = userEvent.setup();
    renderPanel(office(null));

    await screen.findByTestId("outcome-ATTENDED");
    expect(screen.queryByTestId("outcome-ABSENT_UNEXCUSED")).not.toBeInTheDocument();
    expect(screen.queryByTestId("outcome-ABSENT_EXCUSED")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("outcome-CANCELLED_BY_STUDENT"));
    expect(await screen.findByTestId("teacher-share-0")).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByTestId("cancel-billing-policy")).not.toBeInTheDocument();
  });

  it("opens the office's cancellation on the policy's answers, still theirs to change", async () => {
    const user = userEvent.setup();
    renderPanel(office(rules));

    await user.click(await screen.findByTestId("outcome-CANCELLED_BY_STUDENT"));
    expect(await screen.findByTestId("cancel-billing-policy")).toBeInTheDocument();
    expect(screen.getByTestId("teacher-share-25")).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByTestId("cancel-billing-confirm"));

    await waitFor(() =>
      expect(api.markAttendance).toHaveBeenCalledWith(
        "se1",
        expect.objectContaining({ status: "CANCELLED_BY_STUDENT", charge_student: true, pay_teacher: true, teacher_pay_percent: 25 }),
      ),
    );
  });

  it("lets the office record an absence through the same popup, on the policy's answers", async () => {
    const user = userEvent.setup();
    renderPanel(office(rules));

    await user.click(await screen.findByTestId("outcome-ABSENT_UNEXCUSED"));
    expect(await screen.findByText(enMessages.attendance.cancelBilling.absenceTitle)).toBeInTheDocument();
    expect(screen.getByTestId("teacher-share-50")).toHaveAttribute("aria-checked", "true");
    // For this one lesson the office pays the teacher nothing.
    await user.click(screen.getByTestId("teacher-share-0"));
    await user.click(screen.getByTestId("cancel-billing-confirm"));

    await waitFor(() =>
      expect(api.markAttendance).toHaveBeenCalledWith(
        "se1",
        expect.objectContaining({ status: "ABSENT_UNEXCUSED", charge_student: true, pay_teacher: false }),
      ),
    );
  });

  it("lets a teacher record an absence directly, with no money question", async () => {
    const user = userEvent.setup();
    renderPanel(teacher(rules));

    await user.click(await screen.findByTestId("outcome-ABSENT_EXCUSED"));
    expect(screen.queryByTestId("cancel-billing-confirm")).not.toBeInTheDocument();
    expect(api.markAttendance).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("save-report"));

    await waitFor(() =>
      expect(api.markAttendance).toHaveBeenCalledWith("se1", { status: "ABSENT_EXCUSED", override_timing: true }),
    );
  });
});
