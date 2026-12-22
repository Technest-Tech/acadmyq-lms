import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ApiError, type CourseRow, type LearnerImportPreview } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../../messages/en.json";
import { StudioDataContext, type StudioData } from "../studio-data";
import { dashboardFixture, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "../testing";
import { StudioLearnersScreen } from "./learners-screen";
import { learnerDetailFixture, learnerRowFixture } from "./testing";

// Learners the trainer brings in: one by hand, a list from a file, a link sent again, and the list
// taken away as an Excel file.

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCourseLearners: vi.fn(),
  getCourseLearner: vi.fn(),
  listCourses: vi.fn(),
  addCourseLearner: vi.fn(),
  inviteCourseLearner: vi.fn(),
  previewLearnerImport: vi.fn(),
  importCourseLearners: vi.fn(),
}));
vi.mock("@/lib/export-excel", () => ({ exportRowsToExcel: vi.fn(() => Promise.resolve()) }));

import * as api from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";

const L = enMessages.studio.learners;
const refresh = vi.fn();

function wrap(permissions = TRAINER_PERMISSIONS) {
  const data: StudioData = {
    dashboard: dashboardFixture(),
    dashboardSettled: true,
    pendingReceipts: 0,
    newBookings: 0,
    papersWaiting: 0,
    seesOrders: true,
    seesBookings: true,
    refresh,
  };
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue(makeSession("ACADEMY_OWNER", { permissions, capabilities: STUDIO_CAPABILITIES }))}>
        <StudioDataContext.Provider value={data}>
          <StudioLearnersScreen />
        </StudioDataContext.Provider>
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

const course = (patch: Partial<CourseRow>) => ({ id: "c1", title: "Tajweed", status: "PUBLISHED", ...patch }) as CourseRow;

const preview = (patch: Partial<LearnerImportPreview> = {}): LearnerImportPreview => ({
  rows: [
    { line: 2, full_name: "Ali", email: "ali@example.com", phone: "+201001234567", state: "new", reason: null, same_as: null },
    { line: 3, full_name: "Mona Adel", email: "mona@example.com", phone: null, state: "existing", reason: null, same_as: null },
    { line: 4, full_name: "Ali again", email: "ali@example.com", phone: null, state: "duplicate", reason: null, same_as: 2 },
    { line: 5, full_name: "Typo", email: "typo@example", phone: null, state: "error", reason: "email_invalid", same_as: null },
  ],
  counts: { new: 1, existing: 1, duplicate: 1, error: 1 },
  seats: { limit: 10, used: 4, left: 6 },
  fits: true,
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCourseLearners).mockResolvedValue({
    learners: [learnerRowFixture({ course_titles: ["Tajweed", "Fiqh"], created_at: "2026-12-01T10:00:00Z" })],
  });
  vi.mocked(api.getCourseLearner).mockResolvedValue(learnerDetailFixture());
  vi.mocked(api.listCourses).mockResolvedValue({
    rows: [course({}), course({ id: "c2", title: "Soon", status: "DRAFT" })],
    total: 2,
  } as Awaited<ReturnType<typeof api.listCourses>>);
  vi.mocked(api.addCourseLearner).mockResolvedValue({ status: "created", learner_id: "n1" });
  vi.mocked(api.inviteCourseLearner).mockResolvedValue({ ok: true });
  vi.mocked(api.previewLearnerImport).mockResolvedValue(preview());
  vi.mocked(api.importCourseLearners).mockResolvedValue({ created: 1, opened: 1, unchanged: 0, skipped: 0 });
});

describe("one learner by hand", () => {
  it("sends what was typed with the courses picked, and says where the link went", async () => {
    const user = wrap();
    await user.click(await screen.findByTestId("studio-learners-add"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(L.add.note);
    expect(within(dialog).getByTestId("studio-learner-add-submit")).toBeDisabled();

    await user.type(within(dialog).getByLabelText("Name"), " Ali Said ");
    await user.type(within(dialog).getByLabelText(/^Email/), "ali@example.com");
    await user.type(within(dialog).getByLabelText(L.add.phone), "0100");
    await user.click(await within(dialog).findByRole("checkbox", { name: /Tajweed/ }));
    expect(within(dialog).getByRole("checkbox", { name: /Soon/ }).closest("label")).toHaveTextContent(L.add.draft);
    await user.click(within(dialog).getByTestId("studio-learner-add-submit"));

    expect(api.addCourseLearner).toHaveBeenCalledWith({ full_name: "Ali Said", email: "ali@example.com", phone: "0100", course_ids: ["c1"] });
    expect(await screen.findByTestId("studio-learner-added")).toHaveTextContent("on its way to ali@example.com.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.listCourseLearners).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    [422, { code: "learner_email_invalid" }, enMessages.courses.intake.reason.email_invalid],
    [402, { code: "learner_limit_reached", needed: 1, left: 0 }, "1 new learners do not fit the 0 seats left"],
    [422, { code: "site_lapsed" }, enMessages.courses.intake.error.lapsed],
  ])("says why it could not be done (%i %o)", async (status, body, words) => {
    vi.mocked(api.addCourseLearner).mockRejectedValue(new ApiError(status, "raw words", body));
    const user = wrap();
    await user.click(await screen.findByTestId("studio-learners-add"));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Ali");
    await user.type(within(dialog).getByLabelText(/^Email/), "ali@");
    await user.click(within(dialog).getByTestId("studio-learner-add-submit"));
    await waitFor(() => expect(dialog).toHaveTextContent(words));
    expect(dialog).not.toHaveTextContent("raw words");
    // What was typed is still there to correct.
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Ali");
  });

  it("opens more courses for a learner from their own window, and sends the link again", async () => {
    vi.mocked(api.addCourseLearner).mockResolvedValue({ status: "opened", learner_id: "l1" });
    const user = wrap();
    await user.click(within(await screen.findByTestId("studio-learners-table")).getByRole("button", { name: "Open Mona Adel" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByTestId("studio-learner-invite"));
    expect(api.inviteCourseLearner).toHaveBeenCalledWith("l1");
    expect(await within(dialog).findByText(/The link was sent to/)).toHaveTextContent("mona@example.com");

    await user.click(await within(dialog).findByTestId("studio-learner-give"));
    dialog = await screen.findByRole("dialog", { name: "Open courses for Mona Adel" });
    expect(within(dialog).queryByLabelText("Name")).toBeNull();
    expect(within(dialog).getByTestId("studio-learner-add-submit")).toBeDisabled();
    await user.click(await within(dialog).findByRole("checkbox", { name: /Soon/ }));
    await user.click(within(dialog).getByTestId("studio-learner-add-submit"));
    expect(api.addCourseLearner).toHaveBeenCalledWith({ full_name: "Mona Adel", email: "mona@example.com", phone: null, course_ids: ["c2"] });
    expect(await screen.findByTestId("studio-learner-added")).toHaveTextContent("The courses were opened for mona@example.com.");
  });
});

describe("a list from a file", () => {
  async function pickFile(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByTestId("studio-learners-import"));
    const dialog = await screen.findByRole("dialog");
    await user.upload(within(dialog).getByLabelText(L.import.choose, { selector: "input" }), new File(["x"], "december.xlsx"));
    return dialog;
  }

  it("shows the errors with their reasons first, and saves only the rows that can go in", async () => {
    const user = wrap();
    const dialog = await pickFile(user);
    const rows = await within(dialog).findByTestId("studio-import-rows");
    expect(dialog).toHaveTextContent("december.xlsx");
    expect(within(rows).getByRole("button", { name: "Error 1" })).toHaveAttribute("aria-pressed", "true");
    expect(rows).toHaveTextContent(enMessages.courses.intake.reason.email_invalid);
    expect(within(rows).queryByText("Ali")).toBeNull();
    await user.click(within(rows).getByRole("button", { name: "Repeated 1" }));
    expect(rows).toHaveTextContent("Same email as row 2");
    expect(api.importCourseLearners).not.toHaveBeenCalled();

    await user.click(await within(dialog).findByRole("checkbox", { name: /Tajweed/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add 1 learner" }));
    expect(api.importCourseLearners).toHaveBeenCalledWith({
      rows: [
        { line: 2, full_name: "Ali", email: "ali@example.com", phone: "+201001234567" },
        { line: 3, full_name: "Mona Adel", email: "mona@example.com", phone: null },
      ],
      course_ids: ["c1"],
    });
    const done = await screen.findByTestId("studio-import-done");
    expect(done).toHaveTextContent("1 learner was added.");
    expect(done).toHaveTextContent("opened for 1 learner who already had an account");
    expect(api.listCourseLearners).toHaveBeenCalledTimes(2);
  });

  it("does not offer to save a list the plan has no room for", async () => {
    vi.mocked(api.previewLearnerImport).mockResolvedValue(
      preview({ fits: false, counts: { new: 9, existing: 0, duplicate: 0, error: 0 }, seats: { limit: 10, used: 4, left: 6 } }),
    );
    const user = wrap();
    const dialog = await pickFile(user);
    expect(await within(dialog).findByTestId("studio-import-full")).toHaveTextContent("9 new learners do not fit the 6 seats left");
    expect(within(dialog).getByTestId("studio-import-submit")).toBeDisabled();
  });

  it("asks for a course when everybody in the file has an account already", async () => {
    vi.mocked(api.previewLearnerImport).mockResolvedValue(
      preview({ rows: [preview().rows[1]!], counts: { new: 0, existing: 1, duplicate: 0, error: 0 } }),
    );
    const user = wrap();
    const dialog = await pickFile(user);
    const save = await within(dialog).findByRole("button", { name: L.import.submitCourses });
    expect(save).toBeDisabled();
    await user.click(await within(dialog).findByRole("checkbox", { name: /Tajweed/ }));
    expect(save).toBeEnabled();
  });

  it("says what is wrong with a file it cannot read, and takes another", async () => {
    vi.mocked(api.previewLearnerImport).mockRejectedValueOnce(new ApiError(422, "raw words", { code: "import_no_email" }));
    const user = wrap();
    const dialog = await pickFile(user);
    expect(await within(dialog).findByText(enMessages.courses.intake.error.noEmail)).toBeInTheDocument();
    await user.upload(within(dialog).getByLabelText(L.import.choose, { selector: "input" }), new File(["x"], "b.csv"));
    expect(await within(dialog).findByTestId("studio-import-rows")).toBeInTheDocument();
    expect(within(dialog).queryByText(enMessages.courses.intake.error.noEmail)).toBeNull();
  });

  it("hands out an empty sheet with the headings it looks for", async () => {
    const user = wrap();
    await user.click(await screen.findByTestId("studio-learners-import"));
    await user.click(screen.getByRole("button", { name: L.import.template }));
    const [file] = vi.mocked(exportRowsToExcel).mock.calls[0]!;
    expect([file.rows, file.columns.map((c) => c.header)]).toEqual([[], ["Name", "Email", "Phone"]]);
  });
});

it("exports the rows on screen, with the courses each one holds", async () => {
  vi.mocked(api.listCourseLearners).mockResolvedValue({
    learners: [
      learnerRowFixture({ course_titles: ["Tajweed", "Fiqh"], created_at: "2026-12-01T10:00:00Z" }),
      learnerRowFixture({ id: "l2", full_name: "Omar", status: "BLOCKED" }),
    ],
  });
  const user = wrap();
  await user.click(await screen.findByRole("button", { name: "Active 1" }));
  await user.click(screen.getByTestId("studio-learners-export"));
  const [file] = vi.mocked(exportRowsToExcel).mock.calls[0]!;
  expect(file.rows).toHaveLength(1);
  const cells = Object.fromEntries(file.columns.map((c) => [c.header, c.value(file.rows[0]!)]));
  expect(cells).toMatchObject({ Name: "Mona Adel", Courses: "Tajweed | Fiqh", "Lessons completed": 3, Phone: "+20 100 000 0001" });
});

it("offers someone who may only look the export and nothing else", async () => {
  wrap(["course.read", "learner.read"]);
  expect(await screen.findByTestId("studio-learners-export")).toBeInTheDocument();
  expect(screen.queryByTestId("studio-learners-add")).toBeNull();
  expect(screen.queryByTestId("studio-learners-import")).toBeNull();
});
