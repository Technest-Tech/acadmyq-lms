import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ApiError, type LmsDashboard } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../../messages/en.json";
import { StudioDataContext, type StudioData } from "../studio-data";
import { dashboardFixture, newAccountSetup, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "../testing";
import { StudioLearnersScreen } from "./learners-screen";
import { learnerDetailFixture, learnerRowFixture } from "./testing";
import { attemptFixture } from "../quizzes/testing";

// The studio's learners: who signed up, how far they got, and access taken back, returned or
// blocked by the person who may, with the plan's seats counted the way the server counts them.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCourseLearners: vi.fn(),
  getCourseLearner: vi.fn(),
  setLearnerStatus: vi.fn(),
  setEnrollmentStatus: vi.fn(),
  setProductAccess: vi.fn(),
  resetLearnerDevices: vi.fn(),
  getQuizAttempt: vi.fn(),
  deleteQuizAttempt: vi.fn(),
}));

import * as api from "@/lib/api";

const L = enMessages.studio.learners;
const old = enMessages.courses.learners;
const refresh = vi.fn();

const withSeats = (limit: number | null) =>
  dashboardFixture({ plan: { ...dashboardFixture().plan!, usage: { courses: { used: 1, limit: 5 }, learners: { used: 0, limit } } } });

function wrap(permissions = TRAINER_PERMISSIONS, dashboard: LmsDashboard | null = dashboardFixture()) {
  const session = makeSession("ACADEMY_OWNER", { permissions, capabilities: STUDIO_CAPABILITIES });
  const data: StudioData = {
    dashboard,
    dashboardSettled: true,
    pendingReceipts: 0,
    newBookings: 0,
    papersWaiting: 0,
    seesOrders: true,
    seesBookings: true,
    refresh,
  };
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue(session)}>
        <StudioDataContext.Provider value={data}>
          <StudioLearnersScreen />
        </StudioDataContext.Provider>
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
}

const omar = learnerRowFixture({ id: "l2", full_name: "Omar Said", email: "omar@example.com", phone: null, status: "BLOCKED", enrollment_count: 0, product_count: 1, lessons_done: 0, lessons_total: 0, last_login_at: null });
const table = () => screen.getByTestId("studio-learners-table");

async function open(name = "Mona Adel") {
  const user = userEvent.setup();
  await user.click(within(await screen.findByTestId("studio-learners-table")).getByRole("button", { name: `Open ${name}` }));
  return { user, dialog: await screen.findByRole("dialog") };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCourseLearners).mockResolvedValue({ learners: [learnerRowFixture(), omar] });
  vi.mocked(api.getCourseLearner).mockResolvedValue(learnerDetailFixture());
  vi.mocked(api.setLearnerStatus).mockResolvedValue({ ok: true, status: "BLOCKED" });
  vi.mocked(api.setEnrollmentStatus).mockResolvedValue({ ok: true });
  vi.mocked(api.setProductAccess).mockResolvedValue({ ok: true });
});

describe("the learners list", () => {
  it("shows how to reach each learner, what they hold, how far they got and where they stand, on both sizes of screen", async () => {
    wrap();
    for (const id of ["studio-learners-table", "studio-learners-cards"]) {
      const view = await screen.findByTestId(id);
      for (const text of ["Mona Adel", "mona@example.com", "+20 100 000 0001", "2 courses", "3 of 12", "Dec 20, 2026", "Active", "No courses · 1 book", "Blocked", L.neverIn]) {
        expect(view).toHaveTextContent(text);
      }
      // Only the learner with lessons to finish has a bar.
      expect(within(view).getAllByRole("progressbar")).toHaveLength(1);
      expect(within(view).getByRole("progressbar")).toHaveAccessibleName("Lessons completed: 3 of 12");
    }
  });

  it("finds a learner by name, address or phone however it is typed, and says when nobody matches", async () => {
    const user = userEvent.setup();
    wrap();
    await screen.findByTestId("studio-learners-table");
    const box = screen.getByRole("searchbox", { name: L.search });

    await user.type(box, "999");
    expect(screen.queryByTestId("studio-learners-table")).toBeNull();
    expect(screen.getByText(enMessages.courses.noResults)).toBeInTheDocument();

    await user.clear(box);
    // As it is written at home, without the country's code.
    await user.type(box, "0100 000-00");
    expect(within(table()).getByText("Mona Adel")).toBeInTheDocument();
    expect(within(table()).queryByText("Omar Said")).toBeNull();

    await user.clear(box);
    await user.type(box, "OMAR@");
    expect(within(table()).getByText("Omar Said")).toBeInTheDocument();
  });

  it("keeps to one status, and offers the way back from an empty one", async () => {
    vi.mocked(api.listCourseLearners).mockResolvedValue({ learners: [learnerRowFixture()] });
    const user = userEvent.setup();
    wrap();
    await screen.findByTestId("studio-learners-table");

    await user.click(screen.getByRole("button", { name: "Blocked 0" }));
    expect(screen.getByText(L.emptyTab)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: L.showAll }));
    expect(within(table()).getByText("Mona Adel")).toBeInTheDocument();
  });

  it("draws fifty at a time", async () => {
    vi.mocked(api.listCourseLearners).mockResolvedValue({
      learners: Array.from({ length: 60 }, (_, i) => learnerRowFixture({ id: `l${i}`, full_name: `Learner ${i}` })),
    });
    const user = userEvent.setup();
    wrap();
    await screen.findByTestId("studio-learners-table");
    expect(within(table()).getAllByRole("row")).toHaveLength(51);
    expect(screen.getByText("Showing 50 of 60")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: L.more }));
    expect(within(table()).getAllByRole("row")).toHaveLength(61);
    expect(screen.queryByRole("button", { name: L.more })).toBeNull();
  });

  it("counts seats as the server does, active learners only, and says nothing without a limit", async () => {
    const view = wrap(TRAINER_PERMISSIONS, withSeats(10));
    const seats = await screen.findByTestId("studio-learners-seats");
    expect(seats).toHaveTextContent("1 of 10");
    expect(seats).not.toHaveTextContent(L.seatsFull);
    view.unmount();

    wrap(TRAINER_PERMISSIONS, withSeats(null));
    await screen.findByTestId("studio-learners-table");
    expect(screen.queryByTestId("studio-learners-seats")).toBeNull();
  });

  it("says what a full plan means and leads to the plan", async () => {
    wrap(TRAINER_PERMISSIONS, withSeats(1));
    const seats = await screen.findByTestId("studio-learners-seats");
    expect(seats).toHaveTextContent(L.seatsFull);
    expect(within(seats).getByRole("link", { name: enMessages.studio.plan.open })).toHaveAttribute("href", "/lms/plan");
  });

  it("tells a new trainer what comes first, with no tabs of zeros", async () => {
    vi.mocked(api.listCourseLearners).mockResolvedValue({ learners: [] });
    const base = dashboardFixture();
    wrap(TRAINER_PERMISSIONS, dashboardFixture({ site: { ...base.site, published_courses: 0 }, setup: newAccountSetup() }));

    expect(await screen.findByText(old.empty)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: enMessages.studio.next.publishAction })).toHaveAttribute("href", "/lms/courses");
    expect(screen.queryByRole("group", { name: L.tabs })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("says the list could not be read, and tries again on request", async () => {
    vi.mocked(api.listCourseLearners).mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    wrap();
    const note = await screen.findByTestId("studio-learners-failed");
    expect(screen.queryByText(old.empty)).toBeNull();

    await user.click(within(note).getByRole("button"));
    expect(await screen.findByTestId("studio-learners-table")).toBeInTheDocument();
  });

  it("asks nothing for someone who may not read learners", () => {
    wrap(["course.read"]);
    expect(api.listCourseLearners).not.toHaveBeenCalled();
    expect(screen.getByText(enMessages.studio.overview.noAccess)).toBeInTheDocument();
  });
});

describe("one learner", () => {
  it("shows contact, each course with its progress, and the books they own", async () => {
    wrap();
    const { dialog } = await open();
    expect(await within(dialog).findByText("Tajweed basics")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "mona@example.com" })).toHaveAttribute("href", "mailto:mona@example.com");
    expect(within(dialog).getByRole("link", { name: "+20 100 000 0001" })).toHaveAttribute("href", "tel:+201000000001");
    expect(within(dialog).getByRole("progressbar", { name: "Lessons completed: 3 of 8" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Received on Dec 5, 2026 · Downloaded 2 times");
    expect(within(dialog).getByRole("button", { name: L.giveAction })).toBeInTheDocument();
  });

  it("takes a course back and returns another, then reads the learner, the list and the frame again", async () => {
    wrap();
    const { user, dialog } = await open();
    await user.click(await within(dialog).findByRole("button", { name: "Revoke access to Tajweed basics" }));
    expect(api.setEnrollmentStatus).toHaveBeenLastCalledWith("l1", "c1", "REVOKED");
    await waitFor(() => expect(api.getCourseLearner).toHaveBeenCalledTimes(2));
    expect(api.listCourseLearners).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalled();

    await user.click(await within(dialog).findByRole("button", { name: "Restore access to Fiqh" }));
    expect(api.setEnrollmentStatus).toHaveBeenLastCalledWith("l1", "c2", "ACTIVE");
    await user.click(await within(dialog).findByRole("button", { name: "Revoke access to Workbook" }));
    expect(api.setProductAccess).toHaveBeenLastCalledWith("l1", "p1", "REVOKED");
  });

  it("says why a change did not go through", async () => {
    vi.mocked(api.setEnrollmentStatus).mockRejectedValue(new Error("No connection"));
    wrap();
    const { user, dialog } = await open();
    await user.click(await within(dialog).findByRole("button", { name: "Revoke access to Tajweed basics" }));
    expect(await within(dialog).findByText("No connection")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("asks before a block, and only then blocks", async () => {
    wrap();
    const { user, dialog } = await open();
    await user.click(within(dialog).getByTestId("studio-learner-block"));
    expect(within(dialog).getByText(L.blockWarning)).toBeInTheDocument();
    expect(api.setLearnerStatus).not.toHaveBeenCalled();

    await user.click(within(dialog).getByTestId("studio-learner-confirm-block"));
    expect(api.setLearnerStatus).toHaveBeenCalledWith("l1", "BLOCKED");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("explains that a full plan keeps a blocked learner out", async () => {
    vi.mocked(api.setLearnerStatus).mockRejectedValue(new ApiError(402, "Payment Required", { code: "learner_limit_reached" }));
    wrap();
    const { user, dialog } = await open("Omar Said");
    expect(within(dialog).getByText(L.blockedNote)).toBeInTheDocument();
    await user.click(within(dialog).getByTestId("studio-learner-unblock"));
    expect(api.setLearnerStatus).toHaveBeenCalledWith("l2", "ACTIVE");
    expect(await within(dialog).findByText(enMessages.courses.alerts.learnerLimit)).toBeInTheDocument();
  });

  it("offers nothing to change to someone who may only look", async () => {
    wrap(["course.read", "learner.read"]);
    const { dialog } = await open();
    expect(await within(dialog).findByText("Tajweed basics")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Revoke|Restore|Block/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: L.giveAction })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: L.inviteAction })).toBeNull();
  });
});

describe("a learner's devices", () => {
  const phone = { id: "2", name: "iPhone, Safari", signed_in_at: "2026-12-20T10:00:00Z", last_used_at: "2026-12-21T10:00:00Z" };
  const D = L.devices;

  beforeEach(() => {
    vi.mocked(api.listCourseLearners).mockResolvedValue({ learners: [learnerRowFixture()] });
    vi.mocked(api.resetLearnerDevices).mockResolvedValue({ ok: true, signed_out: 2 });
  });

  it("lists them with the number allowed, and signs all of them out", async () => {
    vi.mocked(api.getCourseLearner)
      .mockResolvedValueOnce(learnerDetailFixture({ devices: [phone, { ...phone, id: "1", name: null, last_used_at: null }], max_devices: 2 }))
      .mockResolvedValue(learnerDetailFixture({ devices: [], max_devices: 2 }));
    wrap();
    const { user, dialog } = await open();

    const devices = await within(dialog).findByTestId("studio-learner-devices");
    expect(devices).toHaveTextContent("iPhone, Safari");
    expect(devices).toHaveTextContent(D.unnamed);
    expect(devices).toHaveTextContent("Allowed: 2 devices");

    await user.click(within(devices).getByTestId("studio-learner-devices-reset"));

    expect(api.resetLearnerDevices).toHaveBeenCalledWith("l1");
    expect(await within(dialog).findByText(D.done)).toBeInTheDocument();
    expect(within(dialog).queryByTestId("studio-learner-devices-reset")).toBeNull();
  });

  it("shows them without the button to someone who may only look", async () => {
    vi.mocked(api.getCourseLearner).mockResolvedValue(learnerDetailFixture({ devices: [phone], max_devices: null }));
    wrap(["course.read", "learner.read"]);
    const { dialog } = await open();

    expect(await within(dialog).findByTestId("studio-learner-devices")).toHaveTextContent("Allowed: No limit");
    expect(within(dialog).queryByTestId("studio-learner-devices-reset")).toBeNull();
  });
});

describe("a learner's quizzes", () => {
  const quiz = {
    id: "q1",
    title: null,
    lesson_title: "Unit test",
    course_title: "Tajweed basics",
    passed: false,
    best_score: 33,
    attempts_used: 1,
    attempts_left: 2,
    max_attempts: 3,
    attempts: [{ id: "a1", score: 33, passed: false, grading: null, submitted_at: "2026-12-20T10:00:00Z", timed_out: false, has_paper: true }],
  };

  it("lists them, opens a paper in the window's place, and comes back to the learner", async () => {
    vi.mocked(api.getCourseLearner)
      .mockResolvedValueOnce(learnerDetailFixture({ quizzes: [quiz] }))
      .mockResolvedValue(learnerDetailFixture({ quizzes: [] }));
    vi.mocked(api.getQuizAttempt).mockResolvedValue({ attempt: attemptFixture() });
    vi.mocked(api.deleteQuizAttempt).mockResolvedValue({ ok: true });
    wrap();
    const { user, dialog } = await open();

    const quizzes = await within(dialog).findByTestId("studio-learner-quizzes");
    expect(quizzes).toHaveTextContent("Unit test");
    expect(quizzes).toHaveTextContent("Attempts: 1 of 3");
    await user.click(within(quizzes).getByRole("button"));
    await screen.findByTestId("quiz-paper");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    await user.click(screen.getByTestId("delete-attempt"));
    await user.click(screen.getByTestId("confirm-delete-attempt"));
    await screen.findByTestId("studio-learner");
    await waitFor(() => expect(screen.queryByTestId("studio-learner-quizzes")).toBeNull());
    expect(api.deleteQuizAttempt).toHaveBeenCalledWith("a1");
  });

  it("says nothing of quizzes to someone with none", async () => {
    wrap();
    const { dialog } = await open();
    await within(dialog).findByText("Workbook");
    expect(within(dialog).queryByTestId("studio-learner-quizzes")).toBeNull();
  });
});
