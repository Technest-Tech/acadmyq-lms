import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LearnApiError, type LearnQuizAttempt, type LearnQuizPayload } from "@/lib/learn-api";
import { describeBothLooks, lookUnderTest, renderInSite } from "@/test/learn-site";
import arMessages from "../../../../messages/ar.json";
import { QuizRunner } from "./quiz-runner";

const api = vi.hoisted(() => ({
  learnQuiz: vi.fn(),
  learnStartQuiz: vi.fn(),
  learnSaveQuizAnswers: vi.fn(),
  learnSubmitQuiz: vi.fn(),
}));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

const Q = arMessages.learn.quiz;
const ERR = arMessages.learn.errors;

const paper = (
  prompt: string,
  type: "SINGLE" | "MULTIPLE" = "SINGLE",
  answers: LearnQuizAttempt["answers"] = {},
): LearnQuizAttempt => ({
  id: `try-${prompt}`,
  started_at: "2026-12-22T10:00:00Z",
  questions: [
    {
      id: `id-${prompt}`,
      prompt,
      type,
      points: 1,
      options: [
        { id: "a", text: "الأول" },
        { id: "b", text: "الثاني" },
      ],
    },
  ],
  answers,
});

/** Where the learner stands before a paper is open, unless one is given. */
const standing = (
  patch: Partial<LearnQuizPayload["quiz"]> = {},
  attempt: LearnQuizAttempt | null = null,
): LearnQuizPayload => ({
  quiz: {
    id: "q",
    title: null,
    pass_mark: 60,
    question_count: 1,
    max_attempts: null,
    attempts_used: 0,
    attempts_left: null,
    passed: false,
    best_score: null,
    can_start: true,
    ...patch,
  },
  attempt,
});

const outcome = (patch: object = {}) => ({
  attempt_id: "try",
  score: 100,
  passed: true,
  attempts_used: 1,
  attempts_left: null,
  max_attempts: null,
  can_start: true,
  certificate: null,
  ...patch,
});

const show = (onPassed = vi.fn()) => {
  renderInSite(<QuizRunner academy="noor" lessonId="l1" onPassed={onPassed} />, { locale: "ar" });
  return onPassed;
};
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
/** The new look says what the quiz is first; the classic one opens it as the page opens. */
const begin = async () => {
  if (lookUnderTest() === "new") {
    fireEvent.click(await screen.findByRole("button", { name: Q.start }));
  }
};

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.learnSaveQuizAnswers.mockResolvedValue({ ok: true });
});
afterEach(() => vi.useRealTimers());

describeBothLooks("the quiz a learner takes", () => {
  it("opens the paper the server has when this one is not good any more, and says why", async () => {
    api.learnQuiz.mockResolvedValueOnce(standing({}, paper("سؤال قديم")));
    api.learnQuiz.mockResolvedValue(standing({}, paper("سؤال جديد")));
    api.learnSubmitQuiz.mockRejectedValue(
      new LearnApiError(422, "This quiz was updated.", { code: "quiz_changed" }),
    );
    show();
    fireEvent.click(await screen.findByLabelText("الأول"));
    press(Q.submit);

    expect(await screen.findByText(/سؤال جديد/)).toBeInTheDocument();
    expect(screen.queryByText(/سؤال قديم/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(ERR.quizChanged));
    // Nothing is picked for them on questions they have not read.
    expect(screen.getByLabelText("الأول")).not.toBeChecked();
    expect(api.learnQuiz).toHaveBeenCalledTimes(2);
  });

  it("opens a paper on the server, sends every answer with it, and hands a pass on", async () => {
    api.learnQuiz.mockResolvedValue(standing());
    api.learnStartQuiz.mockResolvedValue({ attempt: paper("سؤال", "MULTIPLE") });
    const answer = outcome();
    api.learnSubmitQuiz.mockResolvedValue(answer);
    const onPassed = show();
    await begin();
    await screen.findByText(/سؤال$/);
    expect(api.learnStartQuiz).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: Q.submit })).toBeDisabled();

    fireEvent.click(screen.getByLabelText("الأول"));
    fireEvent.click(screen.getByLabelText("الثاني"));
    press(Q.submit);

    await waitFor(() => expect(onPassed).toHaveBeenCalledWith(answer));
    expect(api.learnSubmitQuiz).toHaveBeenCalledWith("noor", "l1", "try-سؤال", [
      { question_id: "id-سؤال", selected_option_ids: ["a", "b"] },
    ]);
    expect(screen.queryByRole("button", { name: Q.retry })).not.toBeInTheDocument();
  });

  it("offers another try after a fail only while the server gives one", async () => {
    api.learnQuiz.mockResolvedValue(standing({ max_attempts: 1, attempts_left: 1 }, paper("سؤال")));
    api.learnSubmitQuiz.mockResolvedValue(
      outcome({ score: 0, passed: false, attempts_left: 0, max_attempts: 1, can_start: false }),
    );
    show();
    fireEvent.click(await screen.findByLabelText("الأول"));
    press(Q.submit);

    expect(await screen.findByText(Q.failed.replace("{mark}", "60"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: Q.retry })).not.toBeInTheDocument();
  });

  it("opens a new paper from the button after a pass, and has no button once the tries are over", async () => {
    api.learnQuiz.mockResolvedValue(standing({ passed: true, best_score: 80 }));
    api.learnStartQuiz.mockResolvedValue({ attempt: paper("سؤال آخر") });
    show();
    fireEvent.click(await screen.findByRole("button", { name: Q.retake }));

    expect(await screen.findByText(/سؤال آخر/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: Q.retake })).not.toBeInTheDocument();
  });

  it("shows a pass with no button when every try is used", async () => {
    api.learnQuiz.mockResolvedValue(
      standing({ passed: true, best_score: 80, attempts_left: 0, can_start: false }),
    );
    show();
    expect(await screen.findByText(Q.alreadyPassed.replace("{score}", "80"))).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("goes on with a paper that was left half written, with its answers", async () => {
    api.learnQuiz.mockResolvedValue(
      standing({}, paper("سؤال", "SINGLE", { "id-سؤال": { selected_option_ids: ["b"] } })),
    );
    show();
    expect(await screen.findByLabelText("الثاني")).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent(Q.resumed);
    expect(screen.getByRole("button", { name: Q.submit })).toBeEnabled();
    expect(api.learnStartQuiz).not.toHaveBeenCalled();
  });

  it("keeps each answer a moment after it is given, once for a run of changes", async () => {
    api.learnQuiz.mockResolvedValue(standing({}, paper("سؤال")));
    show();
    await screen.findByLabelText("الأول");
    vi.useFakeTimers();
    fireEvent.click(screen.getByLabelText("الأول"));
    fireEvent.click(screen.getByLabelText("الثاني"));
    expect(api.learnSaveQuizAnswers).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(api.learnSaveQuizAnswers).toHaveBeenCalledTimes(1);
    expect(api.learnSaveQuizAnswers).toHaveBeenCalledWith("noor", "l1", "try-سؤال", [
      { question_id: "id-سؤال", selected_option_ids: ["b"] },
    ]);
  });

  it("keeps the answers when the connection drops", async () => {
    api.learnQuiz.mockResolvedValue(standing({}, paper("سؤال")));
    api.learnSubmitQuiz.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    fireEvent.click(await screen.findByLabelText("الأول"));
    press(Q.submit);

    expect(await screen.findByText(ERR.network)).toBeInTheDocument();
    expect(screen.getByLabelText("الأول")).toBeChecked();
  });

  it("says so when there is nothing to answer yet, and never starts it", async () => {
    api.learnQuiz.mockResolvedValue(standing({ question_count: 0, can_start: false }));
    show();
    expect(await screen.findByText(Q.empty)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(api.learnStartQuiz).not.toHaveBeenCalled();
  });
});
