import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LearnApiError, type LearnQuizPayload } from "@/lib/learn-api";
import { describeBothLooks, renderInSite } from "@/test/learn-site";
import arMessages from "../../../../messages/ar.json";
import { QuizRunner } from "./quiz-runner";

const api = vi.hoisted(() => ({ learnQuiz: vi.fn(), learnSubmitQuiz: vi.fn() }));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

const Q = arMessages.learn.quiz;
const ERR = arMessages.learn.errors;

const quiz = (
  prompt: string,
  patch: Partial<LearnQuizPayload["quiz"]> = {},
  type: "SINGLE" | "MULTIPLE" = "SINGLE",
): LearnQuizPayload => ({
  quiz: {
    id: "q",
    title: null,
    pass_mark: 60,
    max_attempts: null,
    attempts_used: 0,
    passed: false,
    best_score: null,
    ...patch,
  },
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
});

const show = (onPassed = vi.fn()) => {
  renderInSite(<QuizRunner academy="noor" lessonId="l1" onPassed={onPassed} />, { locale: "ar" });
  return onPassed;
};
const submit = () => fireEvent.click(screen.getByRole("button", { name: Q.submit }));

beforeEach(() => {
  api.learnQuiz.mockReset();
  api.learnSubmitQuiz.mockReset();
});

describeBothLooks("the quiz a learner takes", () => {
  it("opens the new questions when the trainer changed them, and says the try did not count", async () => {
    api.learnQuiz.mockResolvedValueOnce(quiz("سؤال قديم"));
    api.learnQuiz.mockResolvedValue(quiz("سؤال جديد"));
    api.learnSubmitQuiz.mockRejectedValue(
      new LearnApiError(422, "This quiz was updated.", { code: "quiz_changed" }),
    );
    show();
    fireEvent.click(await screen.findByLabelText("الأول"));
    submit();

    expect(await screen.findByText(/سؤال جديد/)).toBeInTheDocument();
    expect(screen.queryByText(/سؤال قديم/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(ERR.quizChanged);
    // Nothing is picked for them on questions they have not read.
    expect(screen.getByLabelText("الأول")).not.toBeChecked();
    expect(api.learnQuiz).toHaveBeenCalledTimes(2);
  });

  it("sends every answer once all are picked, and hands a pass on", async () => {
    api.learnQuiz.mockResolvedValue(quiz("سؤال", {}, "MULTIPLE"));
    const answer = {
      score: 100,
      passed: true,
      attempts_used: 1,
      max_attempts: null,
      certificate: null,
    };
    api.learnSubmitQuiz.mockResolvedValue(answer);
    const onPassed = show();
    await screen.findByText(/سؤال/);
    expect(screen.getByRole("button", { name: Q.submit })).toBeDisabled();

    fireEvent.click(screen.getByLabelText("الأول"));
    fireEvent.click(screen.getByLabelText("الثاني"));
    submit();

    await waitFor(() => expect(onPassed).toHaveBeenCalledWith(answer));
    expect(api.learnSubmitQuiz).toHaveBeenCalledWith("noor", "l1", [
      { question_id: "id-سؤال", selected_option_ids: ["a", "b"] },
    ]);
    expect(screen.queryByRole("button", { name: Q.retry })).not.toBeInTheDocument();
  });

  it("offers another try after a fail only while one is left", async () => {
    api.learnQuiz.mockResolvedValue(quiz("سؤال", { max_attempts: 1 }));
    api.learnSubmitQuiz.mockResolvedValue({
      score: 0,
      passed: false,
      attempts_used: 1,
      max_attempts: 1,
      certificate: null,
    });
    show();
    fireEvent.click(await screen.findByLabelText("الأول"));
    submit();

    expect(await screen.findByText(Q.failed.replace("{mark}", "60"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: Q.retry })).not.toBeInTheDocument();
  });

  it("keeps the answers when the connection drops", async () => {
    api.learnQuiz.mockResolvedValue(quiz("سؤال"));
    api.learnSubmitQuiz.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    fireEvent.click(await screen.findByLabelText("الأول"));
    submit();

    expect(await screen.findByText(ERR.network)).toBeInTheDocument();
    expect(screen.getByLabelText("الأول")).toBeChecked();
  });
});
