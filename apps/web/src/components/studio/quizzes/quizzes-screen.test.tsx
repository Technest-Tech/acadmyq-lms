import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import enMessages from "../../../../messages/en.json";
import { filled, renderInStudio } from "../testing-ui";
import { StudioQuizResults } from "./quiz-results-screen";
import { StudioQuizzesScreen } from "./quizzes-screen";
import {
  attemptFixture,
  bankPageFixture,
  pendingFixture,
  quizDetailFixture,
  quizFixture,
  resultsFixture,
  waitingFixture,
} from "./testing";

const push = vi.fn();
const router = { push: (href: string) => push(href) };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listQuizzes: vi.fn(),
  getQuizResults: vi.fn(),
  getQuiz: vi.fn(),
  saveQuiz: vi.fn(),
  deleteQuiz: vi.fn(),
  getQuizAttempt: vi.fn(),
  deleteQuizAttempt: vi.fn(),
  giveExtraAttempt: vi.fn(),
  listQuizAttempts: vi.fn(),
  listWaitingPapers: vi.fn(),
  markQuizAttempt: vi.fn(),
  quizFileUrl: vi.fn(),
  listCourses: vi.fn(),
  listBankQuestions: vi.fn(),
  copyQuizToCourse: vi.fn(),
  copyQuizToBank: vi.fn(),
}));
vi.mock("@/lib/export-excel", () => ({ exportRowsToExcel: vi.fn() }));

import * as api from "@/lib/api";
import * as excel from "@/lib/export-excel";

const S = enMessages.studio.quizzes;
const OLD = enMessages.courses.quizzes;
const Q = enMessages.courses.quiz;
const MENU = enMessages.studio.courses.menu;

const QUIZ = quizFixture();
const LESSON = quizFixture({
  id: "q2",
  lesson_title: "Reading",
  lesson_type: "TEXT",
  attempt_count: 0,
  passed_count: 0,
  avg_score: null,
});
const LOOSE = quizFixture({
  id: "q3",
  title: "Old quiz",
  lesson_id: null,
  lesson_title: null,
  lesson_type: null,
  question_count: 0,
  attempt_count: 0,
  passed_count: 0,
});

const table = async () => within(await screen.findByTestId("studio-quizzes-table"));
const row = async (name: string) =>
  within(
    (await table())
      .getAllByRole("row")
      .find((r) => within(r).queryByRole("link", { name }) !== null)!,
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.listQuizzes).mockResolvedValue({ quizzes: [QUIZ, LESSON, LOOSE] });
  vi.mocked(api.listWaitingPapers).mockResolvedValue({ count: 0, papers: [] });
  vi.mocked(api.getQuiz).mockResolvedValue(quizDetailFixture());
  vi.mocked(api.listBankQuestions).mockResolvedValue(bankPageFixture());
  vi.mocked(api.saveQuiz).mockResolvedValue({ ok: true });
  vi.mocked(api.deleteQuiz).mockResolvedValue({ ok: true });
  vi.mocked(api.getQuizResults).mockResolvedValue(resultsFixture());
  vi.mocked(api.getQuizAttempt).mockResolvedValue({ attempt: attemptFixture() });
  vi.mocked(api.deleteQuizAttempt).mockResolvedValue({ ok: true });
  vi.mocked(api.giveExtraAttempt).mockResolvedValue({
    attempts_used: 3,
    attempts_left: 1,
    max_attempts: 4,
  });
});

describe("the list of quizzes", () => {
  it("names each quiz by its lesson, with who tried it and how many passed", async () => {
    renderInStudio(<StudioQuizzesScreen />);
    const quiz = await row("Unit test");
    expect(quiz.getByRole("link", { name: "Unit test" })).toHaveAttribute(
      "href",
      "/lms/quizzes/q1",
    );
    expect(quiz.getByText("75%")).toBeInTheDocument();
    expect(quiz.getByText("average score 71%")).toBeInTheDocument();
    // No attempts is not a 0% pass rate.
    const reading = await row("Reading");
    expect(reading.getByText("—")).toBeInTheDocument();
    expect(reading.queryByText(/0%/)).toBeNull();
    expect((await row("Old quiz")).getByText(OLD.unattached)).toBeInTheDocument();
    expect(screen.getByText("8 attempts so far, 75% passed")).toBeInTheDocument();
  });

  it("opens the questions in place, and reads the list again once they are saved", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizzesScreen />);
    await user.click(
      (await row("Reading")).getByRole("button", {
        name: filled(S.editNamed, { title: "Reading" }),
      }),
    );
    // A lesson with a few questions: the set can be removed, the lesson stays.
    const dialog = within(
      await screen.findByRole("dialog", { name: filled(Q.lessonTitle, { lesson: "Reading" }) }),
    );
    expect(await dialog.findByRole("button", { name: Q.removeAll })).toBeInTheDocument();
    await user.type((await dialog.findAllByLabelText(S.builder.prompt))[0]!, "?");
    await user.click(screen.getByTestId("save-quiz"));

    expect(await screen.findByTestId("studio-quizzes-alert")).toHaveTextContent(
      enMessages.courses.alerts.saved,
    );
    expect(api.saveQuiz).toHaveBeenCalledWith("c1", "q2", expect.anything());
    expect(api.listQuizzes).toHaveBeenCalledTimes(2);
  });

  it("deletes only a quiz no lesson holds, and only when sure", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizzesScreen />);
    await user.click(
      (await row("Unit test")).getByRole("button", { name: filled(MENU, { title: "Unit test" }) }),
    );
    expect(
      within(await screen.findByRole("menu")).queryByRole("menuitem", { name: S.delete }),
    ).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await user.click(
      (await row("Old quiz")).getByRole("button", { name: filled(MENU, { title: "Old quiz" }) }),
    );
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", { name: S.delete }),
    );
    expect(await screen.findByText(S.deleteBody)).toBeInTheDocument();
    expect(api.deleteQuiz).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("confirm-action"));
    await waitFor(() => expect(api.deleteQuiz).toHaveBeenCalledWith("c1", "q3"));
  });

  it("searches by quiz or course, and tells an empty list from a failed one", async () => {
    const user = userEvent.setup();
    const list = renderInStudio(<StudioQuizzesScreen />);
    await table();
    await user.type(screen.getByRole("searchbox"), "reading");
    expect((await table()).getAllByRole("row")).toHaveLength(2);
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText(enMessages.studio.tools.noMatch)).toBeInTheDocument();
    list.unmount();

    vi.mocked(api.listQuizzes).mockRejectedValueOnce(new Error("down"));
    renderInStudio(<StudioQuizzesScreen />);
    const failed = await screen.findByTestId("studio-quizzes-failed");
    expect(screen.queryByText(S.empty)).toBeNull();
    vi.mocked(api.listQuizzes).mockResolvedValueOnce({ quizzes: [] });
    await user.click(within(failed).getByRole("button"));
    expect(await screen.findByText(S.empty)).toBeInTheDocument();
  });

  it("lets a reader see results and change nothing, and asks nothing for someone without the permission", async () => {
    const reader = renderInStudio(<StudioQuizzesScreen />, { permissions: ["course.read"] });
    await table();
    expect(
      screen.queryByRole("button", { name: filled(S.editNamed, { title: "Unit test" }) }),
    ).toBeNull();
    reader.unmount();
    vi.clearAllMocks();
    renderInStudio(<StudioQuizzesScreen />, { permissions: ["learner.read"] });
    expect(screen.getByText(enMessages.courses.noAccess)).toBeInTheDocument();
    expect(api.listQuizzes).not.toHaveBeenCalled();
  });
});

describe("one quiz's results", () => {
  it("shows how they did overall, per question and per attempt, in the academy's own time", async () => {
    renderInStudio(<StudioQuizResults quizId="q1" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Unit test" })).toBeInTheDocument();
    expect(screen.getByTestId("quiz-figures")).toHaveTextContent("75%");
    expect(screen.getByText(/2 of 3 learners passed/)).toBeInTheDocument();
    expect(within(screen.getByTestId("quiz-questions")).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "75",
    );
    expect(screen.queryByText(S.rewritten)).toBeNull();

    const attempts = within(screen.getByTestId("quiz-attempts-table")).getAllByRole("row");
    expect(attempts[1]).toHaveTextContent("Mona Adel");
    expect(attempts[1]).toHaveTextContent("Dec 21, 2026");
    expect(attempts[2]).toHaveTextContent(S.notPassed);
    expect(screen.getByText(/Showing the 2 most recent of 4 attempts/)).toBeInTheDocument();
  });

  it("says why a question has fewer answers than the quiz has attempts", async () => {
    vi.mocked(api.getQuizResults).mockResolvedValue(
      resultsFixture({
        questions: [
          {
            ...resultsFixture().questions[0]!,
            attempts: 0,
            asked: 0,
            correct_count: 0,
            correct_rate: null,
          },
        ],
      }),
    );
    renderInStudio(<StudioQuizResults quizId="q1" />);
    expect(await screen.findByText(S.rewritten)).toBeInTheDocument();
    expect(screen.getByText(S.noAnswers)).toBeInTheDocument();
  });

  it("tells a quiz that is gone from a lost connection", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getQuizResults).mockRejectedValueOnce(new Error("down"));
    const lost = renderInStudio(<StudioQuizResults quizId="q1" />);
    await user.click(within(await screen.findByTestId("quiz-results-failed")).getByRole("button"));
    await screen.findByTestId("studio-quiz-results");
    lost.unmount();

    vi.mocked(api.getQuizResults).mockRejectedValueOnce(new ApiError(404, "gone"));
    renderInStudio(<StudioQuizResults quizId="q1" />);
    expect(await screen.findByText(S.notFound)).toBeInTheDocument();
  });

  it("edits the questions from there and reads the results again", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizResults quizId="q1" />);
    await user.click(await screen.findByTestId("edit-quiz"));
    await user.type((await screen.findAllByLabelText(S.builder.prompt))[0]!, "?");
    await user.click(screen.getByTestId("save-quiz"));
    expect(await screen.findByTestId("quiz-results-alert")).toBeInTheDocument();
    expect(api.getQuizResults).toHaveBeenCalledTimes(2);
  });
});

describe("one learner's paper", () => {
  const P = S.paper;
  async function read(permissions?: string[]) {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizResults quizId="q1" />, permissions && { permissions });
    const attempts = within(await screen.findByTestId("quiz-attempts-table"));
    await user.click(
      attempts.getByRole("button", { name: filled(P.openNamed, { name: "Mona Adel" }) }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Mona Adel" });
    await within(dialog).findByTestId("quiz-paper");
    return { user, dialog: within(dialog) };
  }

  it("shows what they answered, what was right, and what it earned", async () => {
    const { dialog } = await read();
    expect(api.getQuizAttempt).toHaveBeenCalledWith("a1");
    expect(dialog.getByText("4").closest("li")).toHaveTextContent(P.chosenRight);
    expect(dialog.getByText("2").closest("li")).toHaveTextContent(P.correct);
    expect(dialog.getByText(new RegExp(P.unanswered))).toBeInTheDocument();
    expect(dialog.getByText("Two pairs make four.")).toBeInTheDocument();
    expect(dialog.getByText("0 of 2")).toBeInTheDocument();
    expect(dialog.getByText("Attempts: 3 of 3")).toBeInTheDocument();
  });

  it("gives them one more try and says what they have now", async () => {
    const { user, dialog } = await read();
    await user.click(dialog.getByTestId("give-extra-attempt"));
    expect(api.giveExtraAttempt).toHaveBeenCalledWith("q1", "p1");
    expect(await dialog.findByText(P.given)).toBeInTheDocument();
    expect(dialog.queryByText(P.givenClosed)).toBeNull();
    expect(dialog.getByText(/Attempts: 3 of 4/)).toBeInTheDocument();
  });

  it("says when the try they were given cannot start yet", async () => {
    vi.mocked(api.getQuizAttempt).mockResolvedValue({
      attempt: attemptFixture({ quiz_closed: true, timed_out: true }),
    });
    const { user, dialog } = await read();
    expect(dialog.getByText(P.timedOut)).toBeInTheDocument();
    expect(dialog.getByText(/took 150 minutes/)).toBeInTheDocument();
    await user.click(dialog.getByTestId("give-extra-attempt"));
    expect(await dialog.findByText(P.givenClosed)).toBeInTheDocument();
  });

  it("deletes the attempt only when sure, then reads the results again", async () => {
    const { user, dialog } = await read();
    await user.click(dialog.getByTestId("delete-attempt"));
    expect(dialog.getByText(P.deleteWarning)).toBeInTheDocument();
    expect(api.deleteQuizAttempt).not.toHaveBeenCalled();
    await user.click(dialog.getByTestId("confirm-delete-attempt"));

    expect(await screen.findByTestId("quiz-results-alert")).toHaveTextContent(P.deleted);
    expect(api.deleteQuizAttempt).toHaveBeenCalledWith("a1");
    expect(api.getQuizResults).toHaveBeenCalledTimes(2);
  });

  it("offers no extra try where there is no limit, and says when a paper was not kept", async () => {
    vi.mocked(api.getQuizAttempt).mockResolvedValue({
      attempt: attemptFixture({
        has_paper: false,
        questions: [],
        max_attempts: null,
        attempts_left: null,
      }),
    });
    const { dialog } = await read();
    expect(dialog.getByText(P.notKept)).toBeInTheDocument();
    expect(dialog.queryByTestId("give-extra-attempt")).toBeNull();
    expect(dialog.getByTestId("delete-attempt")).toBeInTheDocument();
  });

  it("lets a reader read it and change nothing", async () => {
    const { dialog } = await read(["course.read"]);
    expect(dialog.queryByTestId("delete-attempt")).toBeNull();
    expect(dialog.queryByTestId("give-extra-attempt")).toBeNull();
  });

  it("puts every attempt in the file, not only the ones on the page", async () => {
    const [mona] = resultsFixture().attempts;
    vi.mocked(api.listQuizAttempts).mockResolvedValue({
      attempts: Array.from({ length: 4 }, (_, i) => ({
        ...mona!,
        id: `a${i}`,
        learner_phone: "+20 100 000 0001",
      })),
      truncated: true,
    });
    const user = userEvent.setup();
    renderInStudio(<StudioQuizResults quizId="q1" />);
    await user.click(await screen.findByTestId("quiz-attempts-export"));

    expect(await screen.findByText(S.file.cut)).toBeInTheDocument();
    const sheet = vi.mocked(excel.exportRowsToExcel).mock.lastCall![0];
    expect(sheet.rows).toHaveLength(4);
    expect(sheet.columns.map((c) => c.value(sheet.rows[0]!))).toEqual([
      "Mona Adel",
      "mona@example.com",
      "+20 100 000 0001",
      100,
      S.passed,
      "Dec 20, 2026, 11:00 PM",
      "Dec 21, 2026, 1:30 AM",
    ]);
  });
});

describe("marking the papers that wait", () => {
  const M = S.paper.marks;
  const mona = waitingFixture();
  const omar = waitingFixture({ id: "a2", learner_id: "p2", learner_name: "Omar Samy" });
  const openName = (name: string) => filled(S.waiting.open, { name, title: "Unit test" });
  const marked = () => {
    const paper = pendingFixture({ score: 75, passed: true, grading: "DONE" });
    paper.questions = paper.questions.map((q) =>
      q.points_earned === null
        ? { ...q, points_earned: q.id === "x2" ? 3.5 : 2, is_correct: q.id !== "x2", comment: "Good" }
        : q,
    );
    return paper;
  };
  const points = (dialog: HTMLElement, i: number) =>
    within(dialog).getAllByLabelText(/^Mark out of/)[i]!;

  beforeEach(() => {
    vi.mocked(api.listWaitingPapers)
      .mockResolvedValueOnce({ count: 2, papers: [mona, omar] })
      .mockResolvedValue({ count: 1, papers: [omar] });
    vi.mocked(api.getQuizAttempt).mockResolvedValue({ attempt: pendingFixture() });
    vi.mocked(api.markQuizAttempt).mockResolvedValue({ attempt: marked() });
  });

  it("lists them first, wants a mark for each answer, and goes on to the next paper", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn();
    renderInStudio(<StudioQuizzesScreen />, { data: { refresh } });
    const waiting = await screen.findByTestId("studio-waiting-papers");
    expect(waiting).toHaveTextContent("2 answers to mark");
    await user.click(within(waiting).getByRole("button", { name: openName("Mona Adel") }));

    const dialog = await screen.findByRole("dialog", { name: "Mona Adel" });
    await within(dialog).findByText("Because it is.");
    expect(dialog).toHaveTextContent(S.waiting.chip);
    // One question marked itself: only the other two take a mark.
    expect(within(dialog).getAllByLabelText(/^Mark out of/)).toHaveLength(2);

    await user.type(points(dialog, 0), "6");
    await user.click(screen.getByTestId("save-marks"));
    expect(api.markQuizAttempt).not.toHaveBeenCalled();
    expect(within(dialog).getAllByRole("alert")).toHaveLength(2);
    expect(points(dialog, 0)).toHaveFocus();

    await user.clear(points(dialog, 0));
    await user.type(points(dialog, 0), "3.5");
    await user.type(within(dialog).getAllByLabelText(M.comment)[0]!, " Good ");
    await user.type(points(dialog, 1), "2");
    await user.click(screen.getByTestId("save-marks"));
    expect(await within(dialog).findByTestId("marks-saved")).toBeInTheDocument();
    expect(api.markQuizAttempt).toHaveBeenCalledWith("a1", [
      { question_id: "x2", points: 3.5, comment: "Good" },
      { question_id: "x3", points: 2, comment: null },
    ]);
    expect(dialog).toHaveTextContent("75%");
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: openName("Mona Adel") })).toBeNull();

    vi.mocked(api.getQuizAttempt).mockResolvedValue({
      attempt: pendingFixture({ id: "a2", learner: { id: "p2", name: "Omar Samy", email: "o@example.com" } }),
    });
    await user.click(screen.getByTestId("next-paper"));
    const next = await screen.findByRole("dialog", { name: "Omar Samy" });
    expect(await within(next).findByText("Because it is.")).toBeInTheDocument();
    expect(points(next, 0)).toHaveValue(null);
    expect(within(next).queryByTestId("marks-saved")).toBeNull();
  });

  it("asks before closing over marks that were not saved, and keeps them when the save fails", async () => {
    const user = userEvent.setup();
    vi.mocked(api.markQuizAttempt).mockRejectedValueOnce(new Error("down"));
    renderInStudio(<StudioQuizzesScreen />);
    await user.click(await screen.findByRole("button", { name: openName("Mona Adel") }));
    const dialog = await screen.findByRole("dialog", { name: "Mona Adel" });
    await within(dialog).findByText("Because it is.");
    await user.type(points(dialog, 0), "5");
    await user.type(points(dialog, 1), "1");
    await user.click(screen.getByTestId("save-marks"));
    expect(await within(dialog).findByText(M.failed)).toBeInTheDocument();
    expect(points(dialog, 0)).toHaveValue(5);

    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Mona Adel" })).toBeInTheDocument();
  });

  it("changes the marks of a paper that was marked", async () => {
    vi.mocked(api.getQuizAttempt).mockResolvedValue({ attempt: marked() });
    const user = userEvent.setup();
    renderInStudio(<StudioQuizResults quizId="q1" />);
    const attempts = within(await screen.findByTestId("quiz-attempts-table"));
    await user.click(
      attempts.getByRole("button", { name: filled(S.paper.openNamed, { name: "Mona Adel" }) }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Mona Adel" });
    await user.click(await within(dialog).findByTestId("change-marks"));
    expect(points(dialog, 0)).toHaveValue(3.5);
    await user.clear(points(dialog, 0));
    await user.type(points(dialog, 0), "5");
    await user.click(screen.getByTestId("save-marks"));
    await waitFor(() =>
      expect(api.markQuizAttempt).toHaveBeenCalledWith("a1", [
        { question_id: "x2", points: 5, comment: "Good" },
        { question_id: "x3", points: 2, comment: "Good" },
      ]),
    );
    expect(api.getQuizResults).toHaveBeenCalledTimes(2);
  });

  it("lets a reader read them without marking", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizzesScreen />, { permissions: ["course.read"] });
    await user.click(await screen.findByRole("button", { name: openName("Mona Adel") }));
    const dialog = await screen.findByRole("dialog", { name: "Mona Adel" });
    expect(await within(dialog).findByText("Because it is.")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/^Mark out of/)).toBeNull();
    expect(screen.queryByTestId("save-marks")).toBeNull();
  });

  it("keeps the ones that wait out of the pass rate, and says how much an essay earned", async () => {
    const base = resultsFixture();
    vi.mocked(api.getQuizResults).mockResolvedValue({
      ...base,
      summary: { ...base.summary, waiting: 1 },
      attempts: [{ ...base.attempts[0]!, score: null, passed: false, grading: "PENDING" }],
      questions: [
        { ...base.questions[0]!, type: "LONG", points: 5, correct_count: 0, attempts: 3, correct_rate: 60 },
      ],
    });
    renderInStudio(<StudioQuizResults quizId="q1" />);
    expect(await screen.findByTestId("quiz-figures")).toHaveTextContent("100%");
    expect(screen.getByText(/1 paper is waiting for your marks/)).toBeInTheDocument();
    expect(screen.getByTestId("quiz-questions")).toHaveTextContent("average mark, 3 answers");
    expect(screen.getByTestId("quiz-questions")).not.toHaveTextContent(S.rewritten);
    expect(screen.getByTestId("quiz-attempts-table")).toHaveTextContent(S.waiting.chip);
  });
});

describe("copying a quiz", () => {
  const COPY = S.copy;
  const menu = async (user: ReturnType<typeof userEvent.setup>, title: string) => {
    await user.click((await row(title)).getByRole("button", { name: filled(MENU, { title }) }));
    return within(await screen.findByRole("menu"));
  };

  beforeEach(() => {
    vi.mocked(api.listCourses).mockResolvedValue({
      rows: [
        { id: "c1", title: "Tajweed basics" },
        { id: "c2", title: "Grammar" },
      ],
      total: 2,
    } as Awaited<ReturnType<typeof api.listCourses>>);
    vi.mocked(api.copyQuizToCourse).mockResolvedValue({ quizId: "q9", lessonId: "l9" });
    vi.mocked(api.copyQuizToBank).mockResolvedValue({ added: 3, skipped: 1 });
  });

  it("copies a quiz to another course, never to its own", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizzesScreen />);
    await user.click((await menu(user, "Unit test")).getByRole("menuitem", { name: COPY.course.action }));
    const dialog = within(await screen.findByRole("dialog", { name: COPY.course.title }));
    const course = await dialog.findByLabelText(COPY.course.course);
    expect(within(course).queryByRole("option", { name: "Tajweed basics" })).toBeNull();
    expect(screen.getByTestId("copy-quiz-submit")).toBeDisabled();
    await user.selectOptions(course, "c2");
    await user.click(screen.getByTestId("copy-quiz-submit"));

    await waitFor(() => expect(api.copyQuizToCourse).toHaveBeenCalledWith("q1", "c2"));
    expect(await screen.findByTestId("studio-quizzes-alert")).toHaveTextContent(
      "The quiz was copied to Grammar.",
    );
    expect(api.listQuizzes).toHaveBeenCalledTimes(2);
  });

  it("copies a quiz's questions to the bank under a category, and says how many were there", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizzesScreen />);
    await user.click((await menu(user, "Unit test")).getByRole("menuitem", { name: COPY.bank.action }));
    const dialog = within(await screen.findByRole("dialog", { name: COPY.bank.title }));
    await user.type(dialog.getByLabelText(new RegExp(`^${COPY.bank.category}`)), "Tajweed");
    await user.click(screen.getByTestId("copy-quiz-submit"));

    await waitFor(() => expect(api.copyQuizToBank).toHaveBeenCalledWith("q1", "Tajweed"));
    expect(await screen.findByTestId("studio-quizzes-alert")).toHaveTextContent(
      "3 questions were added to the bank; 1 already there.",
    );
  });

  it("has nothing to copy to the bank from a quiz with no questions of its own", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuizzesScreen />);
    expect(
      (await menu(user, "Old quiz")).getByRole("menuitem", { name: COPY.bank.action }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("links to the question bank, and counts what a quiz draws from it", async () => {
    vi.mocked(api.listQuizzes).mockResolvedValue({
      quizzes: [quizFixture({ question_count: 6, drawn_count: 2 })],
    } as Awaited<ReturnType<typeof api.listQuizzes>>);
    renderInStudio(<StudioQuizzesScreen />);
    expect((await row("Unit test")).getByText("2 of them from the bank")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: S.bank.title })).toHaveAttribute("href", "/lms/quizzes/bank");
  });
});
