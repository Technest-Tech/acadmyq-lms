import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { StudentForm } from "./student-form";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  createStudent: vi.fn(),
  putStudentSchedule: vi.fn(),
  listTeachers: vi.fn(),
  listGuardians: vi.fn(),
  listPaidBills: vi.fn(),
}));

import * as api from "@/lib/api";
import { academyToday } from "@/lib/academy-clock";

// The timetable's clock picker asks the server for the world's zones; it copes without them.
vi.mock("@/lib/clock-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/clock-api")>()),
  getClockZones: () => Promise.reject(new Error("offline")),
}));

const groupsApi = { listGroups: vi.fn(), addGroupMembers: vi.fn() };
vi.mock("@/lib/groups-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/groups-api")>()),
  listGroups: (...a: unknown[]) => groupsApi.listGroups(...a),
  addGroupMembers: (...a: unknown[]) => groupsApi.addGroupMembers(...a),
}));

/**
 * `student.set_price` is what gates the package fields, so it is spelled out per test rather
 * than inherited from the role fixture — the two halves of the "active student" card (with a
 * package, and without one) are exactly the difference between holding it and not.
 */
function renderForm({
  canPrice = true,
  canManagePackages = false,
  capabilities,
  extraPermissions = [],
  onCreated = vi.fn(),
  onCancel = vi.fn(),
}: {
  canPrice?: boolean;
  canManagePackages?: boolean;
  capabilities?: string[];
  extraPermissions?: string[];
  onCreated?: () => void;
  onCancel?: () => void;
} = {}) {
  const session = makeSession(
    "ACADEMY_OWNER",
    capabilities !== undefined ? { capabilities } : {},
  );
  const permissions = [
    ...session.permissions,
    ...(canPrice ? ["student.set_price"] : []),
    ...(canManagePackages ? ["package.manage"] : []),
    ...extraPermissions,
  ];

  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue({ ...session, permissions })}>
        <StudentForm onCreated={onCreated} onCancel={onCancel} />
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
  return { onCreated, onCancel };
}

describe("StudentForm (Sprint 4 §5.1)", () => {
  beforeEach(() => {
    // Call counts are asserted per test (a refused save must not have reached the API), so
    // they cannot carry over from the previous one.
    vi.clearAllMocks();
    vi.mocked(api.listTeachers).mockResolvedValue({
      rows: [
        {
          id: "t1",
          user_id: null,
          full_name: "Teacher One",
          phone: null,
          specialization: null,
          session_rate_minor: 5000,
          pay_type: "HOURLY",
          fixed_salary_minor: 0,
          currency: "EGP",
          timezone: null,
          payout_method: null,
          payout_handle: null,
          availability: [],
          is_active: true,
          deleted_at: null,
          created_at: "",
        },
      ],
      total: 1,
      page: 1,
      pageSize: 50,
    });
    vi.mocked(api.listGuardians).mockResolvedValue({
      rows: [
        {
          id: "g1",
          full_name: "Guardian One",
          whatsapp_phone: "+201000000000",
          country: "EG",
          currency: "EGP",
          notes: null,
          deleted_at: null,
          created_at: "",
        },
      ],
      total: 1,
      page: 1,
      pageSize: 50,
    });
    vi.mocked(api.createStudent).mockResolvedValue({
      studentId: "s1",
      guardianId: "g1",
    });
  });

  // AC-4.2 / TC-4.3: picking "single" over "family" hides the separate guardian section
  // and sends is_self_guardian to the server.
  it("hides the guardian picker for an adult-solo student", async () => {
    const user = userEvent.setup();
    renderForm();

    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    // These intake flows are the trial path; the form now opens on "active".
    await user.click(screen.getByTestId("intent-trial"));
    expect(screen.getByTestId("guardian-select")).toBeInTheDocument();

    await user.click(screen.getByTestId("guardian-mode-single"));
    expect(screen.queryByTestId("guardian-select")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Full name"), "Adult Learner");
    await user.click(screen.getByRole("button", { name: "Create student" }));

    await waitFor(() =>
      expect(api.createStudent).toHaveBeenCalledWith(
        expect.objectContaining({
          full_name: "Adult Learner",
          is_self_guardian: true,
        }),
      ),
    );
  });

  // AC-4.1: a guardian-linked student is created as a TRIAL — pricing/teacher/schedule are
  // completed later from the student's profile (the form no longer has those steps).
  it("creates a guardian-linked student as a trial", async () => {
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    // These intake flows are the trial path; the form now opens on "active".
    await user.click(screen.getByTestId("intent-trial"));

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    // Open the guardian combobox and pick "Guardian One"
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByRole("button", { name: "Create student" }));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith("s1", { packageOpened: false }),
    );
    expect(api.createStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        guardian_id: "g1",
        status: "TRIAL",
      }),
    );
  });

  // A student may study different courses with different teachers, so the form takes a list.
  it("creates a student with two teachers, each with their course", async () => {
    const base = (await api.listTeachers()).rows[0]!;
    vi.mocked(api.listTeachers).mockResolvedValue({
      rows: [
        { ...base, id: "t1", full_name: "Teacher One", specialization: "Quran" },
        { ...base, id: "t2", full_name: "Teacher Two", specialization: null },
      ],
      total: 2,
      page: 1,
      pageSize: 50,
    });
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    // These intake flows are the trial path; the form now opens on "active".
    await user.click(screen.getByTestId("intent-trial"));

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));

    await user.click(await screen.findByTestId("add-teacher-link"));
    await user.click(screen.getByTestId("teacher-link-select-0"));
    await user.click(await screen.findByRole("option", { name: /Teacher One/ }));
    // The course is pre-filled from the teacher's specialization.
    expect(screen.getByTestId("teacher-link-course-0")).toHaveValue("Quran");

    await user.click(screen.getByTestId("add-teacher-link"));
    await user.click(screen.getByTestId("teacher-link-select-1"));
    await user.click(await screen.findByRole("option", { name: /Teacher Two/ }));
    await user.type(screen.getByTestId("teacher-link-course-1"), "Arabic");

    await user.click(screen.getByRole("button", { name: "Create student" }));

    await waitFor(() =>
      expect(api.createStudent).toHaveBeenCalledWith(
        expect.objectContaining({
          teachers: [
            { teacher_id: "t1", course: "Quran" },
            { teacher_id: "t2", course: "Arabic" },
          ],
        }),
      ),
    );
  });

  // The intake form is no longer trial-only: the two cards decide the lifecycle, and the
  // package fields exist only behind the "active student" one — which is the default now.
  it("starts on the active card, and hides the package once the trial card is picked", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());

    expect(screen.getByTestId("intent-enrolled")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("billing-details")).toBeInTheDocument();

    await user.click(screen.getByTestId("intent-trial"));
    expect(screen.getByTestId("intent-enrolled")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("billing-details")).not.toBeInTheDocument();
  });

  it("folds the student's own numbers away while a family is on the record, and shows them for a self-guardian", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    // A family's child: only the parent's numbers by default.
    expect(screen.queryByTestId("student-secondary-phone")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("own-phones-toggle"));
    expect(screen.getByTestId("student-secondary-phone")).toBeInTheDocument();
  });

  it("creates an active student with their package in one save", async () => {
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByTestId("intent-enrolled"));
    await user.type(screen.getByLabelText("Hourly rate"), "150");
    await user.type(screen.getByLabelText(enMessages.students.monthly.lessons), "8");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith("s1", { packageOpened: false }),
    );
    expect(api.createStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        guardian_id: "g1",
        status: "REGULAR",
        // Money crosses the wire in minor units, and the quota rides along as the plan label.
        subscription: expect.objectContaining({
          price_minor: 15000,
          sessions_per_month: 8,
          lesson_minutes: 60,
          price_basis: "PER_HOUR",
        }),
      }),
    );
  });

  // The desk counts "8 lessons of 40 minutes" — 5.33 hours, which the old whole-hours field refused.
  it("takes a month as lessons of a length, priced by the lesson, and saves the hourly rate", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByTestId("intent-enrolled"));
    await user.type(screen.getByLabelText(enMessages.students.monthly.lessons), "8");
    await user.selectOptions(screen.getByTestId("new-student-monthly-length"), "40");
    await user.click(screen.getByTestId("new-student-monthly-unit-lesson"));
    await user.type(screen.getByLabelText("Price of a 40-minute lesson"), "50");

    // 8 × 40 min = 5h 20m; 50 a lesson is 75 an hour and about 400 a month.
    expect(screen.getByTestId("new-student-monthly-readout")).toHaveTextContent("5h 20m");
    expect(screen.getByTestId("new-student-monthly-readout")).toHaveTextContent("400");

    await user.click(screen.getByRole("button", { name: "Add student" }));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalled());
    expect(api.createStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription: expect.objectContaining({
          sessions_per_month: 8,
          lesson_minutes: 40,
          price_minor: 7500,
          price_basis: "PER_HOUR",
        }),
      }),
    );
  });

  // "60 a month for 12 half-hours" saved as an hourly rate came back as 59.96 on the bill (انا مسلم,
  // 2026-11-23): the whole month is saved as the month, exactly.
  it("takes the price of the whole month and saves it as the month, exactly", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByTestId("intent-enrolled"));
    await user.type(screen.getByLabelText(enMessages.students.monthly.lessons), "12");
    await user.selectOptions(screen.getByTestId("new-student-monthly-length"), "30");
    await user.click(screen.getByTestId("new-student-monthly-unit-month"));
    await user.type(screen.getByLabelText(enMessages.students.monthly.priceMonth), "100");

    const readout = screen.getByTestId("new-student-monthly-readout");
    expect(readout).toHaveTextContent("100");
    expect(readout).toHaveTextContent(enMessages.students.monthly.readoutNoteFixed);

    await user.click(screen.getByRole("button", { name: "Add student" }));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalled());
    expect(api.createStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription: expect.objectContaining({
          sessions_per_month: 12,
          lesson_minutes: 30,
          price_minor: 10000,
          price_basis: "PER_MONTH",
        }),
      }),
    );
  });

  it("restates a monthly price in the hour and back, and asks for the lessons a month pays for", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    await user.click(screen.getByTestId("intent-enrolled"));
    await user.type(screen.getByLabelText(enMessages.students.monthly.lessons), "8");
    await user.selectOptions(screen.getByTestId("new-student-monthly-length"), "30");
    await user.type(screen.getByLabelText("Hourly rate"), "60");
    await user.click(screen.getByTestId("new-student-monthly-unit-month"));
    // 8 × 30 min at 60 an hour is 240 a month.
    expect(screen.getByLabelText(enMessages.students.monthly.priceMonth)).toHaveValue(240);
    await user.click(screen.getByTestId("new-student-monthly-unit-lesson"));
    expect(screen.getByLabelText("Price of a 30-minute lesson")).toHaveValue(30);
  });

  it("restates the typed price when the unit is switched, never changing the deal", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    await user.click(screen.getByTestId("intent-enrolled"));
    await user.selectOptions(screen.getByTestId("new-student-monthly-length"), "30");
    await user.type(screen.getByLabelText("Hourly rate"), "100");
    await user.click(screen.getByTestId("new-student-monthly-unit-lesson"));
    expect(screen.getByLabelText("Price of a 30-minute lesson")).toHaveValue(50);
  });

  it("enrols a free student: no price asked, nothing billed, lessons still counted", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByTestId("intent-enrolled"));
    await user.click(within(screen.getByTestId("new-student-monthly-free")).getByRole("checkbox"));
    expect(screen.queryByLabelText("Hourly rate")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(enMessages.students.monthly.lessons), "8");

    await user.click(screen.getByRole("button", { name: "Add student" }));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalled());
    expect(api.createStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "REGULAR",
        subscription: expect.objectContaining({ price_basis: "FREE", price_minor: 0, sessions_per_month: 8 }),
      }),
    );
  });

  // A REGULAR student with no package is a learner nobody ever invoices.
  it("refuses to activate a student with no price named", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByTestId("intent-enrolled"));
    await user.click(screen.getByRole("button", { name: "Add student" }));

    expect(
      await screen.findByText(enMessages.students.form.packageRequired),
    ).toBeInTheDocument();
    expect(api.createStudent).not.toHaveBeenCalled();
  });

  // Without `student.set_price` the learner is still creatable — the package is simply not
  // this user's to name, so it is added later by someone who may price.
  it("creates the active student without a package when the user may not price", async () => {
    const user = userEvent.setup();
    renderForm({ canPrice: false });
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByTestId("intent-enrolled"));
    expect(screen.queryByTestId("billing-details")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalled());
    expect(api.createStudent).toHaveBeenCalledWith(
      expect.not.objectContaining({ subscription: expect.anything() }),
    );
    expect(api.createStudent).toHaveBeenCalledWith(
      expect.objectContaining({ status: "REGULAR" }),
    );
  });

  /*
   * Monthly or package is asked inside the active student's billing card, and the package path
   * does the whole setup in the one save — the package is opened by the same request that creates
   * the student, so they are on /packages the moment they exist.
   */

  async function fillActiveStudent(user: ReturnType<typeof userEvent.setup>) {
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.click(screen.getByTestId("intent-enrolled"));
  }

  it("starts a centre's new student on a subscription, with that word — and everyone else monthly", async () => {
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages", "centre"] });
    await fillActiveStudent(user);
    // The subscription's own fields are already open: no click on the billing tile needed — in lessons.
    expect(screen.getByTestId("new-student-sub-subscription")).toBeInTheDocument();
    expect(screen.queryByTestId("new-student-pkg-hours")).not.toBeInTheDocument();
    expect(screen.getByTestId("billing-package").textContent).toContain(enMessages.students.form.billingSubscription);
  });

  it("sells a centre's new student a block for one of the teacher links typed above — sent as `subscription` (docs/centre-profile/01)", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s7", guardianId: "g1", subscriptionId: "sub1" });
    const user = userEvent.setup();
    const { onCreated } = renderForm({ canManagePackages: true, capabilities: ["invoicing", "centre"] });
    await fillActiveStudent(user);
    // A teacher link is a subject: it appears in the picker as the block's subject.
    await user.click(await screen.findByTestId("add-teacher-link"));
    await user.click(screen.getByTestId("teacher-link-select-0"));
    // The subscription tile's own teacher list holds the same name: pick from the open dropdown.
    await user.click(within(await screen.findByRole("listbox")).getByRole("option", { name: /Teacher One/ }));
    await user.clear(screen.getByTestId("teacher-link-course-0"));
    await user.type(screen.getByTestId("teacher-link-course-0"), "English");
    const subject = screen.getByTestId("new-student-sub-subject") as HTMLSelectElement;
    await waitFor(() => expect(subject.value).toBe("t1::english"));
    expect(within(subject).getByRole("option", { name: "English · Teacher One" })).toBeInTheDocument();

    await user.click(screen.getByTestId("submit-student"));
    expect(await screen.findByText(enMessages.subscriptions.studentForm.termsRequired)).toBeInTheDocument();
    expect(api.createStudent).not.toHaveBeenCalled();

    await user.type(screen.getByTestId("new-student-sub-lessons"), "8");
    await user.selectOptions(screen.getByTestId("new-student-sub-length"), "40");
    await user.type(screen.getByTestId("new-student-sub-unit-price"), "90");
    expect(screen.getByTestId("new-student-sub-total")).toHaveValue(720);
    await user.click(screen.getByTestId("submit-student"));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.createStudent).mock.calls[0]![0];
    expect(sent).toMatchObject({
      status: "REGULAR",
      teachers: [{ teacher_id: "t1", course: "English" }],
      subscription: { teacher_id: "t1", course: "English", lessons_sold: 8, lesson_minutes: 40, lesson_price_minor: 9000, price_minor: 72000 },
    });
    expect(sent).not.toHaveProperty("package");
    expect(sent.subscription).not.toHaveProperty("plan_label");
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("s7", { packageOpened: true }));
  });

  it("sells a centre's new student a block for a new subject when no teacher link was typed", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s8", guardianId: "g1", subscriptionId: "sub2" });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "centre"] });
    await fillActiveStudent(user);
    expect((screen.getByTestId("new-student-sub-subject") as HTMLSelectElement).value).toBe("__new__");
    await user.type(screen.getByTestId("new-student-sub-new-course"), "Maths");
    await user.selectOptions(screen.getByTestId("new-student-sub-new-teacher"), "t1");
    await user.type(screen.getByTestId("new-student-sub-lessons"), "4");
    await user.type(screen.getByTestId("new-student-sub-unit-price"), "100");
    await user.click(screen.getByTestId("submit-student"));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createStudent).mock.calls[0]![0]).toMatchObject({
      subscription: { teacher_id: "t1", course: "Maths", new_subject: true, lessons_sold: 4, lesson_price_minor: 10000, price_minor: 40000 },
    });
  });

  it("starts a Quran academy's new student on a lesson package: no name, paid up front from today", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: "i1" });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"] });
    await fillActiveStudent(user);

    expect(screen.getByTestId("billing-package")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("billing-package").textContent).toContain(enMessages.students.form.billingPackage);
    // The package's own fields, without a name to type or a fold of dates to open.
    expect(screen.getByLabelText(enMessages.packages.form.lessons)).toBeInTheDocument();
    expect(screen.queryByLabelText(enMessages.packages.form.label)).not.toBeInTheDocument();
    expect(screen.queryByTestId("package-advanced-toggle")).not.toBeInTheDocument();
    // Paid up front unless the desk says otherwise.
    expect(screen.getByTestId("package-timing-ON_START")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("package-timing-ON_COMPLETION")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("package-simple-terms")).toHaveTextContent(enMessages.packages.form.simpleStartsToday);

    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.createStudent).mock.calls[0]![0];
    expect(sent.package).toMatchObject({ bill_timing: "ON_START", starts_on: academyToday(), auto_renew: true, price_minor: 80000 });
    // The name writes itself.
    expect(sent.package?.label).not.toBe("");
    expect(sent).not.toHaveProperty("subscription");
  });

  it("opens the package paid at the end when the desk says so, with no 'already paid' to tick", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: null });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["invoice.mark_paid"] });
    await fillActiveStudent(user);
    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");

    await user.click(screen.getByTestId("package-timing-ON_COMPLETION"));
    expect(screen.queryByTestId("paid-first-package")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.createStudent).mock.calls[0]![0];
    expect(sent.package).toMatchObject({ bill_timing: "ON_COMPLETION", price_minor: 80000 });
    expect(sent.package).not.toHaveProperty("paid_first");
  });

  it("finds the hand-made bill under the student's name and opens the first package on it", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: "bill-1" });
    vi.mocked(api.listPaidBills).mockResolvedValue({
      bills: [
        { id: "bill-1", payer_name: "Yusuf", from_family: false, description: "First package", total_minor: 70000, amount_paid_minor: 0, currency: "EGP", raised_on: "2026-11-10" },
      ],
    });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["invoice.mark_paid"] });
    await fillActiveStudent(user);
    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");

    // Nothing is asked until the box is ticked; then by the student's name.
    expect(api.listPaidBills).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("paid-first-toggle"));
    const picker = await screen.findByTestId("paid-first-bill");
    expect(vi.mocked(api.listPaidBills).mock.calls.at(-1)![0]).toMatchObject({ name: "Yusuf" });

    // Picked by itself; not paid yet, so it will be marked paid — and how the money came in is asked.
    expect(picker).toHaveValue("bill-1");
    expect(screen.getByTestId("paid-first-outcome")).toHaveTextContent(enMessages.packages.form.paidFirstUnpaid);
    expect(screen.getByTestId("paid-first-differs")).toBeInTheDocument();
    await user.selectOptions(screen.getByTestId("paid-first-method"), "BANK_TRANSFER");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createStudent).mock.calls[0]![0].package).toMatchObject({
      paid_first: true,
      paid_invoice_id: "bill-1",
      paid_method: "BANK_TRANSFER",
      price_minor: 80000,
    });
  });

  it("opens the first package on a new paid bill when no hand-made bill has the name", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: "i1" });
    vi.mocked(api.listPaidBills).mockResolvedValue({ bills: [] });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["invoice.mark_paid"] });
    await fillActiveStudent(user);
    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");
    await user.click(screen.getByTestId("paid-first-toggle"));

    expect(await screen.findByTestId("paid-first-none")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.createStudent).mock.calls[0]![0].package;
    expect(sent).toMatchObject({ paid_first: true, paid_method: "CASH" });
    expect(sent).not.toHaveProperty("paid_invoice_id");
  });

  it("never picks a family bill for another amount, and asks no method for a bill already paid", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: "fam-2" });
    vi.mocked(api.listPaidBills).mockResolvedValue({
      bills: [
        { id: "fam-1", payer_name: "Guardian One", from_family: true, description: "Books", total_minor: 15000, amount_paid_minor: 0, currency: "EGP", raised_on: "2026-11-08" },
        { id: "fam-2", payer_name: "Guardian One", from_family: true, description: "First package", total_minor: 80000, amount_paid_minor: 80000, currency: "EGP", raised_on: "2026-11-09" },
      ],
    });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["invoice.mark_paid"] });
    await fillActiveStudent(user);
    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");
    await user.click(screen.getByTestId("paid-first-toggle"));

    // The family's bill for exactly the package price, already paid: nothing more to record.
    expect(await screen.findByTestId("paid-first-bill")).toHaveValue("fam-2");
    expect(screen.queryByTestId("paid-first-method")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.createStudent).mock.calls[0]![0].package;
    expect(sent).toMatchObject({ paid_first: true, paid_invoice_id: "fam-2" });
    expect(sent).not.toHaveProperty("paid_method");
  });

  it("does not offer \"first package already paid\" to someone who cannot mark bills paid", async () => {
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"] });
    await fillActiveStudent(user);
    expect(screen.getByLabelText(enMessages.packages.form.lessons)).toBeInTheDocument();
    expect(screen.queryByTestId("paid-first-toggle")).not.toBeInTheDocument();
  });

  it("sends no paid bill when the box is left alone", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: "i1" });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["invoice.mark_paid"] });
    await fillActiveStudent(user);
    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.createStudent).mock.calls[0]![0].package;
    expect(sent).not.toHaveProperty("paid_invoice_id");
    expect(sent).not.toHaveProperty("paid_first");
  });

  it("still sells a Quran student monthly when that card is picked", async () => {
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"] });
    await fillActiveStudent(user);
    await user.click(screen.getByTestId("billing-monthly"));
    expect(screen.queryByLabelText(enMessages.packages.form.lessons)).not.toBeInTheDocument();
    expect(screen.getByTestId("billing-monthly")).toHaveAttribute("aria-pressed", "true");
  });

  async function pickTeacherOne(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByTestId("add-teacher-link"));
    await user.click(screen.getByTestId("teacher-link-select-0"));
    await user.click(await screen.findByRole("option", { name: /Teacher One/ }));
  }

  it("saves the weekly timetable right after the student, at the package's lesson length, from today", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: "i1" });
    vi.mocked(api.putStudentSchedule).mockResolvedValue({ scheduleId: "sc1", generated: { created: 8, removed: 0 } } as never);
    const user = userEvent.setup();
    const { onCreated } = renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["schedule.manage"] });
    await fillActiveStudent(user);
    await pickTeacherOne(user);

    // Folded until asked for; opening it picks the first day of the week (Saturday).
    expect(screen.queryByTestId("new-student-timetable")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("timetable-open"));
    expect(screen.getByTestId("timetable-day-6")).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByTestId("timetable-day-2"));

    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.selectOptions(screen.getByTestId("new-student-pkg-count-length"), "45");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() => expect(api.putStudentSchedule).toHaveBeenCalledTimes(1));
    expect(api.putStudentSchedule).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        teacher_id: "t1",
        start_date: academyToday(),
        slots: [
          { weekday: 6, start_time_local: "17:00", duration_minutes: 45 },
          { weekday: 2, start_time_local: "17:00", duration_minutes: 45 },
        ],
      }),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("s1", { packageOpened: true }));
  });

  it("refuses a timetable with no teacher, before anything is saved", async () => {
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["schedule.manage"] });
    await fillActiveStudent(user);
    await user.click(await screen.findByTestId("timetable-open"));
    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    expect(await screen.findByText(enMessages.students.form.timetableTeacherRequired)).toBeInTheDocument();
    expect(api.createStudent).not.toHaveBeenCalled();
  });

  it("keeps the student when the timetable fails, and says where to add it", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1", packageId: "p1", packageInvoiceId: "i1" });
    vi.mocked(api.putStudentSchedule).mockRejectedValue(new api.ApiError(422, "Clash with another lesson"));
    const user = userEvent.setup();
    const { onCreated } = renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages"], extraPermissions: ["schedule.manage"] });
    await fillActiveStudent(user);
    await pickTeacherOne(user);
    await user.click(screen.getByTestId("timetable-open"));
    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "8");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "800");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    expect(await screen.findByText(/Clash with another lesson/)).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(api.createStudent).toHaveBeenCalledTimes(1);
  });

  it("offers no timetable on a trial", async () => {
    const user = userEvent.setup();
    renderForm({ extraPermissions: ["schedule.manage"] });
    // An active student (the default) is offered one…
    expect(await screen.findByTestId("timetable-open")).toBeInTheDocument();
    await user.click(screen.getByTestId("intent-trial"));
    expect(screen.queryByTestId("timetable-open")).not.toBeInTheDocument();
  });

  const centreGroups = () =>
    groupsApi.listGroups.mockResolvedValue({
      groups: [
        { id: "g1", name: "English A1", teacher_name: "Miss Mona", start_date: "2026-01-10", lessons: { held: 5 }, pricing: { billing_mode: "MONTHLY", price_minor: 60000, currency: "EGP", charge_absent: false, prorate_join: true, month_minutes: 480, solo_billed_minutes: null } },
        { id: "g2", name: "Math B2", teacher_name: "Mr Ali", start_date: "2026-02-01", lessons: { held: 0 }, pricing: null },
      ],
      counts: {},
    });

  it("enrols a centre's new student in groups only — no private subscription, no hourly price asked", async () => {
    centreGroups();
    groupsApi.addGroupMembers.mockResolvedValue({ added: 1, group: {} });
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s9", guardianId: "g1" });
    const user = userEvent.setup();
    const { onCreated } = renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages", "groups", "centre"], extraPermissions: ["group.manage"] });
    await fillActiveStudent(user);
    await user.click(screen.getByTestId("billing-monthly"));
    // Groups only: none of the private fields.
    expect(screen.queryByLabelText(enMessages.students.subscription.priceHourly)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(enMessages.packages.form.hours)).not.toBeInTheDocument();

    const pick = await screen.findByTestId("group-subs-pick");
    await waitFor(() => expect(within(pick).getAllByRole("option").length).toBeGreaterThan(1));
    expect(within(pick).getAllByRole("option")[0]!.textContent).toBe(enMessages.students.form.addGroup);
    await user.selectOptions(pick, "g1");
    // The next one is added from the same, always-visible control, which now says so.
    expect(within(screen.getByTestId("group-subs-pick")).getAllByRole("option")[0]!.textContent).toBe(enMessages.students.form.addAnotherGroup);
    await user.selectOptions(screen.getByTestId("group-subs-pick"), "g2");
    const list = screen.getByTestId("group-subs-list");
    expect(within(list).getByText("English A1")).toBeInTheDocument();
    expect(within(list).getByText(/8/)).toBeInTheDocument();
    // A class nobody has attended yet takes them from its first lesson.
    expect(screen.getByTestId("group-sub-from-g2")).toHaveValue("2026-02-01");

    await user.click(screen.getByTestId("submit-student"));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(api.createStudent).mock.calls[0]![0];
    expect(payload).not.toHaveProperty("subscription");
    expect(payload).not.toHaveProperty("package");
    expect(payload.status).toBe("REGULAR");
    await waitFor(() => expect(groupsApi.addGroupMembers).toHaveBeenCalledTimes(2));
    expect(groupsApi.addGroupMembers).toHaveBeenCalledWith("g1", expect.objectContaining({ student_ids: ["s9"] }));
    expect(groupsApi.addGroupMembers).toHaveBeenCalledWith("g2", { student_ids: ["s9"], joined_on: "2026-02-01" });
    expect(onCreated).toHaveBeenCalledWith("s9", expect.anything());
  });

  it("refuses a groups-only student with no group picked", async () => {
    centreGroups();
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages", "groups", "centre"], extraPermissions: ["group.manage"] });
    await fillActiveStudent(user);
    await user.click(screen.getByTestId("billing-monthly"));
    await user.click(screen.getByTestId("submit-student"));
    expect(await screen.findByText(enMessages.students.form.groupOrPrivateRequired)).toBeInTheDocument();
    expect(api.createStudent).not.toHaveBeenCalled();
  });

  it("gives a Quran academy with course-only students a third card: group or course only (course_students)", async () => {
    centreGroups();
    groupsApi.addGroupMembers.mockResolvedValue({ added: 1, group: {} });
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s7", guardianId: "g1" });
    const user = userEvent.setup();
    const { onCreated } = renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages", "groups", "course_students"], extraPermissions: ["group.manage"] });
    await fillActiveStudent(user);
    // Package and monthly exactly as before — the package still leads — and the new card beside them.
    const cards = screen.getByTestId("course-only-choice");
    expect(within(cards).getByTestId("billing-package")).toHaveAttribute("aria-pressed", "true");
    expect(within(cards).getByTestId("billing-monthly")).toHaveTextContent(enMessages.students.form.billingMonthly);
    expect(screen.queryByTestId("group-subs")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("billing-course-only"));
    expect(screen.queryByLabelText(enMessages.packages.form.hours)).not.toBeInTheDocument();
    const pick = await screen.findByTestId("group-subs-pick");
    await waitFor(() => expect(within(pick).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(pick, "g2");

    await user.click(screen.getByTestId("submit-student"));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(api.createStudent).mock.calls[0]![0];
    expect(payload).not.toHaveProperty("subscription");
    expect(payload).not.toHaveProperty("package");
    expect(payload.status).toBe("REGULAR");
    await waitFor(() => expect(groupsApi.addGroupMembers).toHaveBeenCalledWith("g2", { student_ids: ["s7"], joined_on: "2026-02-01" }));
    expect(onCreated).toHaveBeenCalledWith("s7", expect.anything());
  });

  it("does not join a group picked on the course-only card when another card is chosen after", async () => {
    centreGroups();
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s8", guardianId: "g1" });
    const user = userEvent.setup();
    renderForm({ capabilities: ["groups", "course_students"], extraPermissions: ["group.manage"] });
    await fillActiveStudent(user);
    await user.click(screen.getByTestId("billing-course-only"));
    const pick = await screen.findByTestId("group-subs-pick");
    await waitFor(() => expect(within(pick).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(pick, "g1");
    // Back to monthly, free: a private student after all.
    await user.click(screen.getByTestId("billing-monthly"));
    expect(screen.queryByTestId("group-subs")).not.toBeInTheDocument();
    await user.click(within(screen.getByTestId("new-student-monthly-free")).getByRole("checkbox"));
    await user.click(screen.getByTestId("submit-student"));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createStudent).mock.calls[0]![0]).toHaveProperty("subscription");
    expect(groupsApi.addGroupMembers).not.toHaveBeenCalled();
  });

  it("leaves a Quran academy's form exactly as it was without the switch, groups or not", async () => {
    centreGroups();
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages", "groups"], extraPermissions: ["group.manage"] });
    await fillActiveStudent(user);
    expect(screen.queryByTestId("course-only-choice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("billing-course-only")).not.toBeInTheDocument();
    expect(screen.queryByTestId("group-subs")).not.toBeInTheDocument();
    expect(screen.getByTestId("billing-package")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("billing-monthly")).toHaveTextContent(enMessages.students.form.billingMonthly);
    expect(groupsApi.listGroups).not.toHaveBeenCalled();
  });

  it("still lets a centre add a group beside a private subscription", async () => {
    centreGroups();
    groupsApi.addGroupMembers.mockResolvedValue({ added: 1, group: {} });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages", "groups", "centre"], extraPermissions: ["group.manage"] });
    await fillActiveStudent(user);
    // Starts on "no private subscription": nothing private is sold unless picked (lingo sold blocks
    // to group-only students whose tile nobody touched).
    expect(await screen.findByTestId("group-subs")).toBeInTheDocument();
    expect(screen.queryByLabelText(enMessages.packages.form.lessons)).not.toBeInTheDocument();
    // Picking the private tile brings the block's fields; the group list stays above them.
    await user.click(screen.getByTestId("billing-package"));
    expect(screen.getByLabelText(enMessages.packages.form.lessons)).toBeInTheDocument();
    expect(screen.getByTestId("group-subs")).toBeInTheDocument();
  });

  it("never sells a centre's group-only student a private subscription nobody picked", async () => {
    centreGroups();
    groupsApi.addGroupMembers.mockResolvedValue({ added: 1, group: {} });
    vi.mocked(api.createStudent).mockResolvedValue({ studentId: "s1", guardianId: "g1" });
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["invoicing", "packages", "groups", "centre"], extraPermissions: ["group.manage"] });
    await fillActiveStudent(user);
    const pick = await screen.findByTestId("group-subs-pick");
    await waitFor(() => expect(within(pick).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(pick, within(pick).getAllByRole("option")[1]!.getAttribute("value")!);
    await user.click(screen.getByTestId("submit-student"));
    await waitFor(() => expect(api.createStudent).toHaveBeenCalled());
    const sent = vi.mocked(api.createStudent).mock.calls[0]?.[0];
    expect(sent).not.toHaveProperty("subscription");
    expect(sent).not.toHaveProperty("package");
    expect(groupsApi.addGroupMembers).toHaveBeenCalled();
  });

  it("creates an active student straight onto a lesson package in one save", async () => {
    vi.mocked(api.createStudent).mockResolvedValue({
      studentId: "s1",
      guardianId: "g1",
      packageId: "p1",
      packageInvoiceId: "i1",
    });
    const user = userEvent.setup();
    const { onCreated } = renderForm({ canManagePackages: true });
    await fillActiveStudent(user);

    await user.click(screen.getByTestId("billing-package"));
    // The monthly quota is not a package field; the package's own fields replace it.
    expect(screen.queryByLabelText(enMessages.students.monthly.lessons)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(enMessages.packages.form.lessons), "20");
    await user.type(screen.getByLabelText(enMessages.packages.form.price), "4000");
    await user.click(screen.getByRole("button", { name: "Add student" }));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith("s1", { packageOpened: true }),
    );
    const sent = vi.mocked(api.createStudent).mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      status: "REGULAR",
      package: {
        hours: 20,
        price_minor: 400000,
        // The guardian pays, so their currency seeds the package's.
        currency: "EGP",
        bill_timing: "ON_START",
      },
    });
    // One clock only: the package path never also sends a monthly subscription.
    expect(sent).not.toHaveProperty("subscription");
  });

  it("refuses a package student with no package terms", async () => {
    const user = userEvent.setup();
    renderForm({ canManagePackages: true });
    await fillActiveStudent(user);

    await user.click(screen.getByTestId("billing-package"));
    await user.click(screen.getByRole("button", { name: "Add student" }));

    expect(
      await screen.findByText(enMessages.students.form.packageTermsRequired),
    ).toBeInTheDocument();
    expect(api.createStudent).not.toHaveBeenCalled();
  });

  it("offers no package option to a role that cannot manage packages", async () => {
    const user = userEvent.setup();
    renderForm({ canManagePackages: false });
    await fillActiveStudent(user);

    expect(screen.getByTestId("billing-details")).toBeInTheDocument();
    expect(screen.queryByTestId("billing-package")).not.toBeInTheDocument();
  });

  it("offers no package option when invoicing is switched off for this client", async () => {
    const user = userEvent.setup();
    renderForm({ canManagePackages: true, capabilities: ["payroll", "trials"] });
    await fillActiveStudent(user);

    expect(screen.queryByTestId("billing-package")).not.toBeInTheDocument();
  });

  // No parent on file yet: they are typed in beside the picker and created in the same save.
  it("creates the student with a brand-new parent in one save", async () => {
    const user = userEvent.setup();
    const { onCreated } = renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    // These intake flows are the trial path; the form now opens on "active".
    await user.click(screen.getByTestId("intent-trial"));

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-new-toggle"));
    expect(screen.queryByTestId("guardian-select")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Parent's name"), "Hassan Ali");
    await user.type(screen.getByTestId("new-guardian-phone"), "100000001");
    await user.click(screen.getByRole("button", { name: "Create student" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const sent = vi.mocked(api.createStudent).mock.calls[0]![0];
    expect(sent.guardian_id).toBeUndefined();
    expect(sent.new_guardian).toEqual(
      // The dial code follows the academy's country (EG in the test session), not a fixed +966.
      expect.objectContaining({ full_name: "Hassan Ali", whatsapp_phone: "+20100000001" }),
    );
  });

  it("refuses a new parent without a WhatsApp number", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    // These intake flows are the trial path; the form now opens on "active".
    await user.click(screen.getByTestId("intent-trial"));

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-new-toggle"));
    await user.type(screen.getByLabelText("Parent's name"), "Hassan Ali");
    await user.click(screen.getByRole("button", { name: "Create student" }));

    expect(await screen.findByText("Enter the new parent's name and WhatsApp number.")).toBeInTheDocument();
    expect(api.createStudent).not.toHaveBeenCalled();
  });

  it("starts on a new parent when the academy has none yet", async () => {
    vi.mocked(api.listGuardians).mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 200 });
    renderForm();

    expect(await screen.findByTestId("new-guardian")).toBeInTheDocument();
    expect(screen.queryByTestId("guardian-select")).not.toBeInTheDocument();
  });

  it("sends the optional second phone", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(api.listGuardians).toHaveBeenCalled());
    // These intake flows are the trial path; the form now opens on "active".
    await user.click(screen.getByTestId("intent-trial"));
    await user.click(screen.getByTestId("own-phones-toggle"));

    await user.type(screen.getByLabelText("Full name"), "Yusuf");
    await user.click(screen.getByTestId("guardian-select"));
    await user.click(await screen.findByRole("option", { name: /Guardian One/ }));
    await user.type(screen.getByTestId("student-secondary-phone"), "1234567");
    await user.click(screen.getByRole("button", { name: "Create student" }));

    await waitFor(() => expect(api.createStudent).toHaveBeenCalled());
    // Picking the Egyptian parent moved the empty second number onto +20 too.
    expect(vi.mocked(api.createStudent).mock.calls[0]![0].secondary_phone).toBe("+201234567");
  });
});
