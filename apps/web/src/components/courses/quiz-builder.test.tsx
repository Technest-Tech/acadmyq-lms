import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../messages/ar.json";
import { QuizBuilder } from "./quiz-builder";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getQuiz: vi.fn(),
  saveQuiz: vi.fn(),
  deleteQuiz: vi.fn(),
}));

import * as api from "@/lib/api";

const Q = arMessages.courses.quiz;
const show = (props: Partial<React.ComponentProps<typeof QuizBuilder>> = {}) =>
  render(
    withAuth(
      makeSession("ACADEMY_OWNER", { capabilities: ["lms"] }),
      <QuizBuilder courseId="c1" quizId="q1" onClose={vi.fn()} onSaved={vi.fn()} {...props} />,
    ),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.saveQuiz).mockResolvedValue({ ok: true });
});

describe("the school's quiz builder", () => {
  it("does not save over the questions it could not read", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getQuiz).mockRejectedValue(new Error("down"));
    show();
    expect(await screen.findByText(Q.loadFailed)).toBeInTheDocument();

    // A save replaces every question of the quiz with what is on screen.
    const add = screen.queryAllByRole("button", { name: Q.addQuestion })[0];
    if (add) {
      await user.click(add);
      await user.type(screen.getByPlaceholderText(Q.prompt), "New?");
      const options = screen.getAllByPlaceholderText(Q.option);
      await user.type(options[0]!, "a");
      await user.type(options[1]!, "b");
    }
    expect(screen.getByRole("button", { name: Q.save })).toBeDisabled();
  });

  it("saves a new question as it was written, English true and false included", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    show({ quizId: null, ensureQuizId: async () => "made", lessonTitle: "Reading", onSaved });
    await user.click(screen.getByRole("button", { name: Q.addQuestion }));
    await user.type(screen.getByPlaceholderText(Q.prompt), " The sky is blue ");
    await user.selectOptions(screen.getByRole("combobox"), "TRUE_FALSE");
    await user.click(screen.getByRole("button", { name: Q.save }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.saveQuiz).toHaveBeenCalledWith("c1", "made", {
      pass_mark: 60,
      max_attempts: null,
      questions: [
        {
          prompt: "The sky is blue",
          type: "TRUE_FALSE",
          points: 1,
          options: [
            { text: "True", is_correct: true },
            { text: "False", is_correct: false },
          ],
        },
      ],
    });
  });
});
