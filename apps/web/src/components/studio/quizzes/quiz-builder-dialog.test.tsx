import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import arMessages from "../../../../messages/ar.json";
import enMessages from "../../../../messages/en.json";
import { filled, renderInStudio } from "../testing-ui";
import { StudioQuizBuilder } from "./quiz-builder-dialog";
import { quizDetailFixture } from "./testing";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getQuiz: vi.fn(),
  saveQuiz: vi.fn(),
  deleteQuiz: vi.fn(),
}));

import * as api from "@/lib/api";

const B = enMessages.studio.quizzes.builder;
const Q = enMessages.courses.quiz;
const n = (text: string, value: number) => filled(text, { n: value });

const onClose = vi.fn();
const onSaved = vi.fn();
async function open(props: Partial<React.ComponentProps<typeof StudioQuizBuilder>> = {}) {
  const user = userEvent.setup();
  renderInStudio(
    <StudioQuizBuilder
      courseId="c1"
      quizId="q1"
      name="Unit test"
      onClose={onClose}
      onSaved={onSaved}
      {...props}
    />,
  );
  await waitFor(() => expect(screen.queryByTestId("quiz-loading")).toBeNull());
  return user;
}
const question = (index: number) => within(screen.getAllByTestId("quiz-question")[index]!);
const save = () => screen.getByTestId("save-quiz");

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.getQuiz).mockResolvedValue(quizDetailFixture());
  vi.mocked(api.saveQuiz).mockResolvedValue({ ok: true });
  vi.mocked(api.deleteQuiz).mockResolvedValue({ ok: true });
});

describe("writing a quiz", () => {
  it("opens on what is saved, and has nothing to save yet", async () => {
    await open();
    expect(screen.getByRole("dialog", { name: "Unit test" })).toHaveTextContent(
      "2 questions · 3 points",
    );
    expect(screen.getByLabelText(Q.passMark)).toHaveValue(70);
    expect(screen.getByLabelText(B.attempts)).toHaveValue(3);
    expect(question(0).getByLabelText(B.prompt)).toHaveValue("2 + 2?");
    expect(question(0).getByRole("radio", { name: n(B.markCorrect, 2) })).toBeChecked();
    expect(question(1).getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    expect(save()).toBeDisabled();
  });

  it("starts a lesson's first questions from nothing and attaches a quiz only when saved", async () => {
    const ensureQuizId = vi.fn(async () => "made");
    const user = await open({
      quizId: null,
      lessonTitle: "Reading",
      name: undefined,
      ensureQuizId,
    });
    expect(api.getQuiz).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("add-question"));
    // The cursor is where the writing starts.
    expect(question(0).getByLabelText(B.prompt)).toHaveFocus();
    await user.keyboard("Is it light?");
    await user.selectOptions(question(0).getByLabelText(B.type), "TRUE_FALSE");
    expect(ensureQuizId).not.toHaveBeenCalled();
    await user.click(save());

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.saveQuiz).toHaveBeenCalledWith("c1", "made", {
      pass_mark: 60,
      max_attempts: null,
      questions: [
        {
          prompt: "Is it light?",
          type: "TRUE_FALSE",
          points: 1,
          options: [
            { text: B.true, is_correct: true },
            { text: B.false, is_correct: false },
          ],
        },
      ],
    });
  });

  it("sends each saved question and answer back as itself, and a new one without an id", async () => {
    const user = await open();
    await user.type(question(0).getByLabelText(B.prompt), " Really?");
    await user.click(question(1).getByRole("button", { name: n(B.removeOption, 3) }));
    await user.click(question(1).getByRole("button", { name: Q.addOption }));
    await user.type(question(1).getByRole("textbox", { name: n(B.option, 3) }), "7");
    await user.click(save());

    const sent = vi.mocked(api.saveQuiz).mock.calls[0]![2].questions;
    expect(sent.map((q) => q.id)).toEqual(["x1", "x2"]);
    expect(sent[0]!.options.map((o) => o.id)).toEqual(["o1", "o2"]);
    expect(sent[1]!.options.map((o) => [o.id, o.text])).toEqual([
      ["o3", "2"],
      ["o4", "5"],
      [undefined, "7"],
    ]);
  });

  it("starts true and false in Arabic for an Arabic trainer: the learner reads the words as saved", async () => {
    const user = userEvent.setup();
    renderInStudio(
      <StudioQuizBuilder
        courseId="c1"
        quizId={null}
        lessonTitle="درس"
        onClose={onClose}
        onSaved={onSaved}
      />,
      { locale: "ar" },
    );
    await user.click(screen.getByTestId("add-question"));
    await user.selectOptions(screen.getByLabelText(arMessages.studio.quizzes.builder.type), "TRUE_FALSE");
    expect(screen.getByDisplayValue("صح")).toBeInTheDocument();
    expect(screen.getByDisplayValue("خطأ")).toBeInTheDocument();
  });

  it("says what each question still needs, and saves nothing until it has it", async () => {
    const user = await open();
    await user.click(screen.getByTestId("add-question"));
    await user.clear(question(1).getByLabelText(B.pointsLabel));
    expect(screen.queryByText(B.missing.prompt)).toBeNull();
    await user.click(save());

    expect(api.saveQuiz).not.toHaveBeenCalled();
    expect(question(0).queryByRole("alert")).toBeNull();
    expect(question(1).getByRole("alert")).toHaveTextContent(B.missing.points);
    expect(question(2).getByRole("alert")).toHaveTextContent(B.missing.prompt);
    expect(question(2).getByRole("alert")).toHaveTextContent(B.missing.optionText);
    // The first one that needs something is where the cursor goes.
    expect(question(1).getByLabelText(B.prompt)).toHaveFocus();

    await user.type(question(1).getByLabelText(B.pointsLabel), "5");
    await user.click(question(2).getByRole("button", { name: n(B.remove, 3) }));
    await user.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(vi.mocked(api.saveQuiz).mock.calls[0]![2].questions.map((q) => q.points)).toEqual([
      1, 5,
    ]);
  });

  it("holds a pass mark or a number of attempts the server would refuse", async () => {
    const user = await open();
    await user.clear(screen.getByLabelText(Q.passMark));
    await user.type(screen.getByLabelText(Q.passMark), "120");
    expect(screen.getByText(B.settings.passMark)).toBeInTheDocument();
    await user.click(save());
    expect(api.saveQuiz).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(Q.passMark));
    await user.type(screen.getByLabelText(Q.passMark), "80");
    await user.clear(screen.getByLabelText(B.attempts));
    await user.click(save());
    await waitFor(() =>
      expect(api.saveQuiz).toHaveBeenCalledWith(
        "c1",
        "q1",
        expect.objectContaining({ pass_mark: 80, max_attempts: null }),
      ),
    );
  });

  it("changes the order of the questions with buttons and keeps the focus", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: n(B.moveDown, 1) }));
    expect(question(1).getByLabelText(B.prompt)).toHaveValue("2 + 2?");
    expect(screen.getByRole("button", { name: n(B.moveUp, 2) })).toHaveFocus();
    await user.click(save());
    await waitFor(() =>
      expect(vi.mocked(api.saveQuiz).mock.calls[0]?.[2].questions.map((q) => q.prompt)).toEqual([
        "Which are prime?",
        "2 + 2?",
      ]),
    );
  });
});

describe("what must not be lost", () => {
  it("asks before closing over unsaved questions", async () => {
    const user = await open();
    await user.type(question(0).getByLabelText(B.prompt), "!");
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("unsaved-keep"));
    expect(question(0).getByLabelText(B.prompt)).toHaveValue("2 + 2?!");
    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("unsaved-discard"));
    expect(onClose).toHaveBeenCalled();
  });

  it("offers no way to write over questions it could not read", async () => {
    vi.mocked(api.getQuiz).mockRejectedValueOnce(new Error("down"));
    const user = await open();
    expect(screen.getByText(Q.loadFailed)).toBeInTheDocument();
    expect(screen.queryByTestId("add-question")).toBeNull();
    expect(save()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: enMessages.studio.overview.sales.retry }));
    expect(await screen.findAllByTestId("quiz-question")).toHaveLength(2);
  });

  it("keeps the questions on screen when a save is refused, and says so in this language", async () => {
    vi.mocked(api.saveQuiz).mockRejectedValueOnce(new ApiError(422, "raw server words"));
    const user = await open();
    await user.type(question(0).getByLabelText(B.prompt), "!");
    await user.click(save());
    expect(await screen.findByText(Q.saveFailed)).toBeInTheDocument();
    expect(screen.queryByText(/raw server/)).toBeNull();
    expect(question(0).getByLabelText(B.prompt)).toHaveValue("2 + 2?!");
  });

  it("says what changing an answered quiz does to its analysis", async () => {
    const user = await open({ attemptCount: 3 });
    expect(screen.queryByTestId("quiz-answered")).toBeNull();
    await user.type(question(0).getByLabelText(B.prompt), "!");
    expect(screen.getByTestId("quiz-answered")).toHaveTextContent("submitted 3 times");
  });

  it("asks before removing a lesson's questions with everything learners answered", async () => {
    const user = await open({ lessonTitle: "Reading" });
    await user.click(screen.getByRole("button", { name: Q.removeAll }));
    expect(screen.getByText(B.removeWarning)).toBeInTheDocument();
    expect(api.deleteQuiz).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(screen.queryByText(B.removeWarning)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: Q.removeAll }));
    await user.click(screen.getByTestId("confirm-remove-questions"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.deleteQuiz).toHaveBeenCalledWith("c1", "q1");
  });

  it("says when learners see the right answers, and sends it only when it was changed", async () => {
    const user = await open();
    const when = screen.getByLabelText(B.showAnswers.label);
    expect(when).toHaveValue("NEVER");
    await user.type(question(0).getByLabelText(B.prompt), "?");
    await user.selectOptions(when, "AFTER_ATTEMPT");
    expect(when).toHaveAccessibleDescription(B.showAnswers.hint.AFTER_ATTEMPT);
    await user.click(save());
    expect(vi.mocked(api.saveQuiz).mock.calls[0]![2]).toMatchObject({
      show_answers: "AFTER_ATTEMPT",
    });
  });

  it("sets the time, the dates and the order, and sends only those that changed", async () => {
    vi.mocked(api.getQuiz).mockResolvedValue({
      ...quizDetailFixture(),
      quiz: { ...quizDetailFixture().quiz, retry_wait_minutes: 45, closes_at: "2026-12-30T20:00" },
    });
    const user = await open();
    // Something in it is set already, so it is open and says what; an unusual wait keeps its place.
    expect(screen.getByTestId("quiz-behaviour")).toHaveAttribute("open");
    expect(screen.getByText(/closes Dec 30, 2026, 8:00/)).toBeInTheDocument();
    expect(screen.getByLabelText(B.time.wait)).toHaveDisplayValue("45 minutes");
    await user.type(screen.getByLabelText(B.time.duration), "30");
    await user.click(screen.getByRole("switch", { name: B.time.shuffle_questions }));
    await user.click(save());

    const sent = vi.mocked(api.saveQuiz).mock.calls[0]![2];
    expect(sent).toMatchObject({ duration_minutes: 30, shuffle_questions: true });
    expect(sent).not.toHaveProperty("retry_wait_minutes");
    expect(sent).not.toHaveProperty("closes_at");
  });

  it("refuses a closing before the opening, and a time that is not whole minutes", async () => {
    const user = await open();
    const at = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    at(B.time.opens_at, "2026-12-30T20:00");
    at(B.time.closes_at, "2026-12-30T19:00");
    await user.click(save());
    expect(screen.getByText(B.settings.window)).toBeInTheDocument();
    expect(api.saveQuiz).not.toHaveBeenCalled();

    at(B.time.closes_at, "2026-12-31T19:00");
    at(B.time.duration, "0");
    expect(screen.getByText(B.settings.duration)).toBeInTheDocument();
    at(B.time.duration, "");
    await user.click(save());
    expect(vi.mocked(api.saveQuiz).mock.calls[0]![2]).toMatchObject({
      duration_minutes: null,
      opens_at: "2026-12-30T20:00",
      closes_at: "2026-12-31T19:00",
    });
  });

  it("explains an answer, and leaves out an explanation nobody touched", async () => {
    const user = await open();
    expect(question(1).getByLabelText(B.explanation)).toHaveValue("Nine is three threes.");
    await user.clear(question(1).getByLabelText(B.explanation));
    expect(question(0).queryByLabelText(B.explanation)).toBeNull();
    await user.click(question(0).getByRole("button", { name: n(B.explainNamed, 1) }));
    await user.click(save());
    let sent = vi.mocked(api.saveQuiz).mock.lastCall![2];
    expect(sent).not.toHaveProperty("show_answers");
    expect(sent.questions[0]).not.toHaveProperty("explanation");
    expect(sent.questions[1]!.explanation).toBeNull();

    await user.type(question(0).getByLabelText(B.explanation), "Two pairs.");
    await user.click(save());
    sent = vi.mocked(api.saveQuiz).mock.lastCall![2];
    expect(sent.questions[0]!.explanation).toBe("Two pairs.");
  });

  it("does not offer to remove the quiz of a quiz lesson: it goes with the lesson", async () => {
    await open();
    expect(screen.queryByRole("button", { name: Q.removeAll })).toBeNull();
  });
});
