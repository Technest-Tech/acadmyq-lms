import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import { makeSession, withAuth } from "@/test/auth";
import { OpenPackageForm } from "./open-package-form";

/**
 * This form is the ONLY place a package is created, and these tests hold that line.
 *
 * Two facts it has to get right. The currency is a FIELD, not a caption: the price, the derived
 * hourly rate, the invoice and every later overdraft are snapshotted in it and nothing downstream
 * ever converts, so it has to be chosen deliberately with the student's own as the default rather
 * than the ceiling. And the picker lists EVERY student, including those still on monthly billing —
 * saving moves them over, which is what removed the invisible "go flip this on their profile
 * first" step that made the feature feel like it lived in two places.
 */

const listPackageStudents = vi.fn();
const openLessonPackage = vi.fn();
const listLessonPackages = vi.fn();
const topUpLessonPackage = vi.fn();
const listTeachers = vi.fn();
const listStudentHandBills = vi.fn();

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  listPackageStudents: () => listPackageStudents(),
  openLessonPackage: (input: unknown) => openLessonPackage(input),
  listTeachers: (...a: unknown[]) => listTeachers(...a),
  listStudentHandBills: (...a: unknown[]) => listStudentHandBills(...a),
  listLessonPackages: (...a: unknown[]) => listLessonPackages(...a),
  topUpLessonPackage: (...a: unknown[]) => topUpLessonPackage(...a),
}));

const SARA = {
  id: "s1",
  full_name: "Sara",
  currency: "USD",
  default_hourly_rate_minor: 2000,
  price_basis: "PER_PACKAGE",
  plan_label: "Package billing",
  on_package_billing: true,
  active_package_id: null,
  active_package_label: null,
};

/** Still on the monthly clock — the case the old picker refused to show at all. */
const OMAR = {
  ...SARA,
  id: "s2",
  full_name: "Omar",
  price_basis: "PER_HOUR",
  plan_label: "8 hrs/month",
  on_package_billing: false,
};

function renderForm(props: Partial<Parameters<typeof OpenPackageForm>[0]> = {}) {
  return render(
    withAuth(
      makeSession("ACADEMY_OWNER", { permissions: ["package.read", "package.manage"] }),
      <OpenPackageForm onSaved={() => {}} onCancel={() => {}} {...props} />,
    ),
  );
}

/** Pick a student through the combobox: open it, then click the name in the portal list. */
async function pickStudent(name: string) {
  await userEvent.click(screen.getByTestId("package-student"));
  await userEvent.click(await screen.findByRole("option", { name: new RegExp(name) }));
}

beforeEach(() => {
  listLessonPackages.mockResolvedValue({ packages: [] });
  topUpLessonPackage.mockReset();
  listStudentHandBills.mockResolvedValue({ bills: [] });
  listPackageStudents.mockResolvedValue({ students: [SARA, OMAR] });
  openLessonPackage.mockResolvedValue({
    id: "p1",
    invoice_id: "i1",
    carried_over_minutes: 0,
    imported_lessons: 0,
    skipped_locked_lessons: 0,
    switched_to_package_billing: false,
  });
});

describe("OpenPackageForm", () => {
  it("offers a currency field and defaults it to the student's own", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    expect(screen.getByText(arMessages.packages.form.currency)).toBeInTheDocument();
    await pickStudent("Sara");

    // Picking the student seeds the currency rather than leaving it blank.
    await waitFor(() =>
      expect(within(screen.getByTestId("package-currency")).getByText("USD")).toBeInTheDocument(),
    );
  });

  it("keeps the suggested package total in step while a multi-digit hour count is typed", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Sara");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "16");

    // 16 hours at the student's USD 20/hour is USD 320. The old `price !== ""` guard froze
    // the suggestion after the first digit and produced USD 20 total (USD 1.25/hour).
    await waitFor(() =>
      expect(screen.getByLabelText(arMessages.packages.form.price)).toHaveValue(320),
    );
    expect(screen.getByTestId("package-rate-readout")).toHaveTextContent(/US\$/);
  });

  it("preserves a total the owner explicitly enters", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Sara");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "10");

    const total = screen.getByLabelText(arMessages.packages.form.price);
    await userEvent.clear(total);
    await userEvent.type(total, "175");
    await userEvent.clear(screen.getByLabelText(arMessages.packages.form.lessons));
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "12");

    expect(total).toHaveValue(175);
  });

  it("sends the chosen currency with the package", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Sara");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "10");

    await userEvent.click(
      screen.getByRole("button", { name: arMessages.packages.actions.open }),
    );

    await waitFor(() =>
      expect(openLessonPackage).toHaveBeenCalledWith(
        // Renewal is on unless someone turns it off.
        expect.objectContaining({ currency: "USD", hours: 10, auto_renew: true }),
      ),
    );
  });

  it("names the package from its size and start month until the owner types over it", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Sara");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "20");

    const name = screen.getByLabelText(arMessages.packages.form.label);
    await waitFor(() => expect((name as HTMLInputElement).value).toContain("20"));

    await userEvent.clear(name);
    await userEvent.type(name, "Autumn term");
    await userEvent.clear(screen.getByLabelText(arMessages.packages.form.lessons));
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "30");

    expect(name).toHaveValue("Autumn term");
  });

  it("lists a student who is still on monthly billing, and says the package will move them", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Omar");

    expect(await screen.findByTestId("package-switch-note")).toHaveTextContent("Omar");

    // The switch never blocks the sale — it is a consequence stated, not a gate. With the block
    // itself filled in, the form is as ready to save for a monthly student as for any other.
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "10");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: arMessages.packages.actions.open }),
      ).toBeEnabled(),
    );
  });

  it("says so in the confirmation when the save also moved the student onto package billing", async () => {
    openLessonPackage.mockResolvedValue({
      id: "p1",
      invoice_id: "i1",
      carried_over_minutes: 0,
      imported_lessons: 0,
      skipped_locked_lessons: 0,
      switched_to_package_billing: true,
    });
    const onSaved = vi.fn();
    renderForm({ onSaved });
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Omar");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "10");
    await userEvent.click(
      screen.getByRole("button", { name: arMessages.packages.actions.open }),
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(String(onSaved.mock.calls[0]?.[0])).toContain("Omar");
  });

  it("hides carry-over for a student with no closed package to carry hours from", async () => {
    renderForm({ studentsWithHistory: new Set<string>() });
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Sara");
    await userEvent.click(screen.getByTestId("package-advanced-toggle"));

    expect(
      screen.queryByText(arMessages.packages.form.carryOver),
    ).not.toBeInTheDocument();
  });

  it("offers carry-over once the student has a package behind them", async () => {
    renderForm({ studentsWithHistory: new Set(["s1"]) });
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Sara");
    await userEvent.click(screen.getByTestId("package-advanced-toggle"));

    expect(screen.getByText(arMessages.packages.form.carryOver)).toBeInTheDocument();
  });

  // 8 lessons of 40 minutes is 5h20m — not a whole or half hour, so it could not be typed before.
  it("counts the block in lessons of a length and sends the exact minutes", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());

    await pickStudent("Sara");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "8");
    await userEvent.selectOptions(screen.getByTestId("pkg-count-length"), "40");

    // USD 20/hour × 5h20m.
    await waitFor(() =>
      expect(screen.getByLabelText(arMessages.packages.form.price)).toHaveValue(106.67),
    );
    await userEvent.click(
      screen.getByRole("button", { name: arMessages.packages.actions.open }),
    );
    await waitFor(() => expect(openLessonPackage).toHaveBeenCalled());
    const sent = openLessonPackage.mock.lastCall?.[0] as { hours: number; price_minor: number };
    expect(Math.round(sent.hours * 60)).toBe(320);
    expect(sent.price_minor).toBe(10667);
  });

  it("pre-selects the student a deep link from their profile named", async () => {
    renderForm({ initialStudentId: "s2" });

    expect(await screen.findByTestId("package-switch-note")).toHaveTextContent("Omar");
  });
});

describe("OpenPackageForm — a centre prices by the lesson", () => {
  it("asks the lesson length and its price, works the total out from the hours, and sends that total", async () => {
    render(
      withAuth(
        makeSession("ACADEMY_OWNER", { permissions: ["package.read", "package.manage"], capabilities: ["invoicing", "packages", "centre"] }),
        <OpenPackageForm onSaved={() => {}} onCancel={() => {}} />,
      ),
    );
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Sara");
    // No total to type: it is worked out.
    expect(screen.queryByLabelText(arMessages.packages.form.price)).not.toBeInTheDocument();

    // Lessons, not hours.
    expect(screen.queryByLabelText(arMessages.packages.form.hours)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "15");
    await userEvent.selectOptions(screen.getByTestId("pkg-lesson-unit"), "40");
    const unitPrice = screen.getByTestId("pkg-lesson-unit-price");
    await userEvent.clear(unitPrice);
    await userEvent.type(unitPrice, "90");
    // 15 lessons of 40 minutes × 90 = 1,350.
    const readout = screen.getByTestId("pkg-lesson-total");
    expect(readout.textContent).toContain("15");

    await userEvent.click(screen.getByRole("button", { name: arMessages.packages.actions.open }));
    // 15 × 40 min = 10 hours on the server, and the lesson's length goes with it.
    await waitFor(() => expect(openLessonPackage).toHaveBeenCalledWith(expect.objectContaining({ hours: 10, price_minor: 135000, lesson_minutes: 40 })));
  });

  it("keeps the total-price field for an academy that is not a centre", async () => {
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Sara");
    expect(screen.getByLabelText(arMessages.packages.form.price)).toBeInTheDocument();
    expect(screen.queryByTestId("pkg-lesson-unit")).not.toBeInTheDocument();
  });
});

describe("OpenPackageForm — a centre sells one subscription per subject", () => {
  const centreSession = () =>
    makeSession("ACADEMY_OWNER", { permissions: ["package.read", "package.manage"], capabilities: ["invoicing", "packages", "centre"] });
  const LAYLA = {
    ...SARA,
    id: "s3",
    full_name: "Layla",
    // "Any lesson" is already open, and so is Maths — English is the one still free.
    active_package_id: "p-any",
    subjects: [
      { teacher_id: "t-maths", teacher_name: "Ms Rahma", course: "Maths" },
      { teacher_id: "t-eng", teacher_name: "Mr Ali", course: "English" },
    ],
    open_subjects: ["t-maths"],
    open_blocks: [{ teacher_id: "t-maths", course: "Maths" }],
  };

  it("offers the student's subjects, starts on the free one, and ties the subscription to its teacher", async () => {
    listPackageStudents.mockResolvedValue({ students: [LAYLA] });
    render(withAuth(centreSession(), <OpenPackageForm onSaved={() => {}} onCancel={() => {}} />));
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Layla");

    const subject = screen.getByTestId("package-subject");
    expect(subject).toHaveValue("t-eng::english");
    expect(screen.queryByTestId("package-already-open")).toBeNull();
    // Maths already has one: picking it says so and blocks the save.
    await userEvent.selectOptions(subject, "t-maths::maths");
    expect(screen.getByTestId("package-already-open").textContent).toContain(arMessages.packages.form.alreadyOpenSubject);
    await userEvent.selectOptions(subject, "t-eng::english");

    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "8");
    await userEvent.type(screen.getByTestId("pkg-lesson-unit-price"), "100");
    await userEvent.click(screen.getByRole("button", { name: arMessages.packages.actions.open }));
    await waitFor(() => expect(openLessonPackage).toHaveBeenCalledWith(expect.objectContaining({ teacher_id: "t-eng", hours: 8, lesson_minutes: 60 })));
  });

  describe("adding lessons to the subject's open subscription", () => {
    const BLOCK = {
      id: "p-maths", student_id: "s3", label: "Maths", status: "ACTIVE", currency: "USD", auto_renew: true, lesson_minutes: 60,
      minutes_total: 480, minutes_sold: 480, minutes_remaining: 240, minutes_consumed: 240, price_minor: 200000, hourly_rate_minor: 25000,
      subject: { teacher_id: "t-maths", teacher_name: "Ms Rahma", course: "Maths" },
    };

    async function refuseMaths() {
      listPackageStudents.mockResolvedValue({ students: [LAYLA] });
      listLessonPackages.mockResolvedValue({ packages: [{ ...BLOCK, student_id: LAYLA.id }] });
      const onSaved = vi.fn();
      render(withAuth(centreSession(), <OpenPackageForm onSaved={onSaved} onCancel={() => {}} />));
      await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
      await pickStudent("Layla");
      await userEvent.selectOptions(screen.getByTestId("package-subject"), "t-maths::maths");
      return onSaved;
    }

    it("offers the block from the refusal, at its own lesson price, and sends what was typed", async () => {
      topUpLessonPackage.mockResolvedValue({ ok: true, invoice_id: "i1", lessons_added: 8, lessons_total: 16, added_minor: 200000, due_minor: 200000 });
      const onSaved = await refuseMaths();

      await userEvent.click(await screen.findByTestId("package-add-lessons"));
      expect(screen.getByTestId("pkg-top-up-price")).toHaveValue(250);
      expect(screen.getByTestId("pkg-top-up-renewal")).toBeInTheDocument();
      expect(screen.getByTestId("save-package-top-up")).toBeDisabled();

      await userEvent.type(screen.getByTestId("pkg-top-up-lessons"), "8");
      expect(screen.getByTestId("pkg-top-up-readout").textContent).toContain("16");
      await userEvent.click(screen.getByTestId("save-package-top-up"));

      await waitFor(() => expect(topUpLessonPackage).toHaveBeenCalledWith("p-maths", { lessons: 8, lesson_price_minor: 25000 }));
      expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it("comes back to the refusal on cancel", async () => {
      await refuseMaths();
      await userEvent.click(await screen.findByTestId("package-add-lessons"));
      await userEvent.click(screen.getByRole("button", { name: arMessages.packages.actions.cancel }));
      expect(screen.getByTestId("package-already-open")).toBeInTheDocument();
      expect(topUpLessonPackage).not.toHaveBeenCalled();
    });

    it("does not offer it for a block sold in hours", async () => {
      listPackageStudents.mockResolvedValue({ students: [LAYLA] });
      listLessonPackages.mockResolvedValue({ packages: [{ ...BLOCK, student_id: LAYLA.id, lesson_minutes: null }] });
      render(withAuth(centreSession(), <OpenPackageForm onSaved={() => {}} onCancel={() => {}} />));
      await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
      await pickStudent("Layla");
      await userEvent.selectOptions(screen.getByTestId("package-subject"), "t-maths::maths");
      await waitFor(() => expect(listLessonPackages).toHaveBeenCalled());
      expect(screen.queryByTestId("package-add-lessons")).toBeNull();
    });
  });

  it("starts the lesson length at the subject's timetable, and says so if it is changed", async () => {
    const TIMED = { ...LAYLA, subjects: LAYLA.subjects.map((sub) => (sub.teacher_id === "t-eng" ? { ...sub, lesson_minutes: 40 } : sub)) };
    listPackageStudents.mockResolvedValue({ students: [TIMED] });
    render(withAuth(centreSession(), <OpenPackageForm onSaved={() => {}} onCancel={() => {}} />));
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Layla");

    const unit = await screen.findByTestId("pkg-lesson-unit");
    await waitFor(() => expect(unit).toHaveValue("40"));
    expect(screen.queryByTestId("package-length-differs")).toBeNull();

    await userEvent.selectOptions(unit, "60");
    expect(screen.getByTestId("package-length-differs")).toBeInTheDocument();
  });

  it("sells a second subject with a teacher who already has one open, and says to set the timetable", async () => {
    const onSaved = vi.fn();
    listPackageStudents.mockResolvedValue({ students: [LAYLA] });
    listTeachers.mockResolvedValue({ rows: [{ id: "t-maths", full_name: "Ms Rahma" }], total: 1, page: 1, pageSize: 200 });
    render(withAuth(centreSession(), <OpenPackageForm onSaved={onSaved} onCancel={() => {}} />));
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Layla");

    await userEvent.selectOptions(screen.getByTestId("package-subject"), "__new__");
    const teacher = screen.getByTestId("package-new-teacher");
    await waitFor(() => expect(within(teacher).getByRole("option", { name: "Ms Rahma" })).toBeInTheDocument());
    await userEvent.selectOptions(teacher, "t-maths");

    // The same subject again is still refused…
    await userEvent.type(screen.getByTestId("package-new-course"), "maths");
    expect(screen.getByTestId("package-already-open")).toBeInTheDocument();

    // …another one with the same teacher is not.
    await userEvent.clear(screen.getByTestId("package-new-course"));
    await userEvent.type(screen.getByTestId("package-new-course"), "Science");
    expect(screen.queryByTestId("package-already-open")).toBeNull();

    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "8");
    await userEvent.type(screen.getByTestId("pkg-lesson-unit-price"), "100");
    await userEvent.click(screen.getByRole("button", { name: arMessages.packages.actions.open }));

    await waitFor(() => expect(openLessonPackage).toHaveBeenCalledWith(expect.objectContaining({ teacher_id: "t-maths", course: "Science", hours: 8 })));
    expect(openLessonPackage.mock.calls.at(-1)?.[0]).not.toHaveProperty("new_subject");
    await waitFor(() => expect(onSaved.mock.calls[0]?.[0]).toContain(arMessages.packages.alerts.secondSubjectHint));
  });

  it("shows no subject picker to an academy that is not a centre", async () => {
    listPackageStudents.mockResolvedValue({ students: [LAYLA] });
    renderForm();
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Layla");
    expect(screen.queryByTestId("package-subject")).toBeNull();
    expect(screen.getByTestId("package-already-open")).toBeInTheDocument();
  });

  it("for a student with no subjects yet and the 'any lesson' one open, starts on a new subject: name + teacher", async () => {
    const NOUR = { ...SARA, id: "s4", full_name: "Nour", active_package_id: "p-any", subjects: [], open_subjects: [] };
    listPackageStudents.mockResolvedValue({ students: [NOUR] });
    listTeachers.mockResolvedValue({ rows: [{ id: "t-maths", full_name: "Ms Rahma" }], total: 1, page: 1, pageSize: 200 });
    render(withAuth(centreSession(), <OpenPackageForm initialStudentId="s4" onSaved={() => {}} onCancel={() => {}} />));

    await waitFor(() => expect(screen.getByTestId("package-subject")).toHaveValue("__new__"));
    expect(screen.queryByTestId("package-already-open")).toBeNull();
    await userEvent.type(screen.getByTestId("package-new-course"), "Maths");
    const teacher = screen.getByTestId("package-new-teacher");
    await waitFor(() => expect(within(teacher).getAllByRole("option").length).toBe(2));
    await userEvent.selectOptions(teacher, "t-maths");

    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "8");
    await userEvent.type(screen.getByTestId("pkg-lesson-unit-price"), "100");
    await userEvent.click(screen.getByRole("button", { name: arMessages.packages.actions.open }));
    await waitFor(() =>
      expect(openLessonPackage).toHaveBeenCalledWith(expect.objectContaining({ teacher_id: "t-maths", new_subject: true, course: "Maths", hours: 8 })),
    );
  });
});

describe("OpenPackageForm — a Quran academy counting packages in lessons", () => {
  async function openTenOf40(capabilities: string[]) {
    render(
      withAuth(
        makeSession("ACADEMY_OWNER", { permissions: ["package.read", "package.manage"], capabilities }),
        <OpenPackageForm onSaved={() => {}} onCancel={() => {}} />,
      ),
    );
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Sara");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "10");
    await userEvent.selectOptions(screen.getByTestId("pkg-count-length"), "40");
    await userEvent.click(screen.getByRole("button", { name: arMessages.packages.actions.open }));
    await waitFor(() => expect(openLessonPackage).toHaveBeenCalled());
    return openLessonPackage.mock.lastCall?.[0] as { lesson_minutes?: number; price_minor: number };
  }

  beforeEach(() => openLessonPackage.mockClear());

  it("keeps its total price and sends the lesson length, so the block counts lessons", async () => {
    const sent = await openTenOf40(["invoicing", "packages", "packages_in_lessons"]);
    expect(sent.lesson_minutes).toBe(40);
  });

  it("sends no lesson length without the switch: the block counts minutes as before", async () => {
    const sent = await openTenOf40(["invoicing", "packages"]);
    expect(sent.lesson_minutes).toBeUndefined();
  });
});

describe("OpenPackageForm — the student already has a hand-made bill", () => {
  const words = arMessages.packages.handBill;
  const bill = {
    id: "h1",
    payer_name: "Sara",
    from_family: true,
    description: "اشتراك ديسمبر",
    total_minor: 20000,
    amount_paid_minor: 20000,
    currency: "USD",
    raised_on: "2026-12-20",
  };
  const openButton = () => screen.getByRole("button", { name: arMessages.packages.actions.open });

  async function fill() {
    const onSaved = vi.fn();
    renderForm({ onSaved });
    await waitFor(() => expect(listPackageStudents).toHaveBeenCalled());
    await pickStudent("Sara");
    await userEvent.type(screen.getByLabelText(arMessages.packages.form.lessons), "10");
    return onSaved;
  }

  beforeEach(() => openLessonPackage.mockClear());

  it("asks whether it is this package's money, and opens the package on it", async () => {
    // One in another currency cannot be this package's bill.
    listStudentHandBills.mockResolvedValue({ bills: [bill, { ...bill, id: "h2", currency: "EGP" }] });
    const onSaved = await fill();
    expect(await screen.findByTestId("hand-bill-h1")).toBeInTheDocument();
    expect(screen.queryByTestId("hand-bill-h2")).toBeNull();
    expect(openButton()).toBeDisabled();

    await userEvent.click(screen.getByTestId("hand-bill-h1"));
    expect(screen.getByTestId("hand-bill-outcome")).toHaveTextContent(words.outcomePaid);
    await userEvent.click(openButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(arMessages.packages.alerts.openedOnBill));
    expect(openLessonPackage).toHaveBeenCalledWith(expect.objectContaining({ link_invoice_id: "h1" }));
  });

  it("raises the package's own bill when the hand-made one is for something else", async () => {
    listStudentHandBills.mockResolvedValue({ bills: [bill] });
    await fill();
    await userEvent.click(await screen.findByTestId("hand-bill-other"));
    await userEvent.click(openButton());
    await waitFor(() => expect(openLessonPackage).toHaveBeenCalled());
    expect(openLessonPackage.mock.lastCall?.[0]).not.toHaveProperty("link_invoice_id");
  });

  it("says so when the bill's amount is not the package's price", async () => {
    listStudentHandBills.mockResolvedValue({ bills: [{ ...bill, total_minor: 15000 }] });
    await fill();
    await userEvent.click(await screen.findByTestId("hand-bill-h1"));
    expect(screen.getByTestId("hand-bill-outcome")).toHaveTextContent("١٥٠");
  });

  it("opens as always when the bills cannot be read", async () => {
    listStudentHandBills.mockRejectedValue(new Error("down"));
    await fill();
    expect(screen.queryByTestId("hand-bill-question")).toBeNull();
    await waitFor(() => expect(openButton()).toBeEnabled());
  });
});
