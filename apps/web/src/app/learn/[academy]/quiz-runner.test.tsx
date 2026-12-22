import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LearnApiError,
  type LearnQuizAttempt,
  type LearnQuizPayload,
  type QuizAttemptLine,
  type QuizPaper,
} from "@/lib/learn-api";
import { describeBothLooks, lookUnderTest, renderInSite } from "@/test/learn-site";
import arMessages from "../../../../messages/ar.json";
import { QuizRunner } from "./quiz-runner";

const api = vi.hoisted(() => ({
  learnQuiz: vi.fn(),
  learnStartQuiz: vi.fn(),
  learnSaveQuizAnswers: vi.fn(),
  learnSubmitQuiz: vi.fn(),
  learnQuizPaper: vi.fn(),
  learnAddQuizFile: vi.fn(),
  learnRemoveQuizFile: vi.fn(),
  learnQuizFileUrl: vi.fn(),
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
  expires_at: null,
  seconds_left: null,
  questions: [
    {
      id: `id-${prompt}`,
      prompt,
      type,
      points: 1,
      media: null,
      options: [
        { id: "a", text: "الأول", media: null },
        { id: "b", text: "الثاني", media: null },
      ],
    },
  ],
  answers,
});

/** Where the learner stands before a paper is open, unless one is given. */
const standing = (
  patch: Partial<LearnQuizPayload["quiz"]> = {},
  attempt: LearnQuizAttempt | null = null,
  attempts: QuizAttemptLine[] = [],
): LearnQuizPayload => ({
  quiz: {
    id: "q",
    kind: "QUIZ",
    title: null,
    pass_mark: 60,
    question_count: 1,
    duration_minutes: null,
    opens_at: null,
    closes_at: null,
    one_by_one: false,
    blocked: null,
    retry_at: null,
    starts_in: null,
    max_attempts: null,
    attempts_used: 0,
    attempts_left: null,
    passed: false,
    best_score: null,
    can_start: true,
    can_review: false,
    ...patch,
  },
  attempt,
  attempts: attempts.map((a) => ({
    can_review: (patch.can_review ?? false) && a.has_paper,
    ...a,
  })),
});

const outcome = (patch: object = {}) => ({
  attempt_id: "try",
  score: 100,
  passed: true,
  grading: null,
  timed_out: false,
  retry_at: null,
  attempts_used: 1,
  attempts_left: null,
  max_attempts: null,
  can_start: true,
  can_review: false,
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
    if (lookUnderTest() === "classic") {
      expect(screen.getByRole("button", { name: Q.submit })).toBeDisabled();
    }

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

  it("says the answers wait for the trainer, not that they failed", async () => {
    api.learnQuiz.mockResolvedValue(standing({}, paper("سؤال")));
    api.learnSubmitQuiz.mockResolvedValue(
      outcome({ score: null, passed: false, grading: "PENDING", can_start: false }),
    );
    show();
    fireEvent.click(await screen.findByLabelText("الأول"));
    press(Q.submit);

    expect(await screen.findByText(Q.waiting.title)).toBeInTheDocument();
    expect(screen.queryByText(Q.failed.replace("{mark}", "60"))).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: Q.retry })).not.toBeInTheDocument();
  });

  it("says so when there is nothing to answer yet, and never starts it", async () => {
    api.learnQuiz.mockResolvedValue(standing({ question_count: 0, can_start: false }));
    show();
    expect(await screen.findByText(Q.empty)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(api.learnStartQuiz).not.toHaveBeenCalled();
  });
});

describe("the answers, once the trainer shows them", () => {
  const R = Q.review;
  const line = (id: string, patch: Partial<QuizAttemptLine> = {}): QuizAttemptLine => ({
    id,
    score: 50,
    passed: false,
    grading: null,
    submitted_at: "2026-12-22T10:00:00Z",
    timed_out: false,
    has_paper: true,
    ...patch,
  });
  const handedIn = (): QuizPaper => ({
    ...line("t2"),
    answers_hidden: false,
    started_at: "2026-12-22T09:50:00Z",
    pass_mark: 60,
    questions: [
      {
        id: "one",
        prompt: "كم ساقًا للعنكبوت؟",
        type: "SINGLE",
        points: 2,
        points_earned: 0,
        is_correct: false,
        explanation: "للعنكبوت ثماني أرجل، وللحشرة ست.",
        media: null,
        parts: [],
        tolerance: null,
        text: null,
        files: [],
        comment: null,
        options: [
          { id: "a", text: "ست", media: null, correct: false, chosen: true },
          { id: "b", text: "ثمانٍ", media: null, correct: true, chosen: false },
        ],
      },
      {
        id: "two",
        prompt: "العنكبوت حشرة",
        type: "TRUE_FALSE",
        points: 1,
        points_earned: 0,
        is_correct: false,
        explanation: null,
        media: null,
        parts: [],
        tolerance: null,
        text: null,
        files: [],
        comment: null,
        options: [
          { id: "c", text: "صح", media: null, correct: false, chosen: false },
          { id: "d", text: "خطأ", media: null, correct: true, chosen: false },
        ],
      },
    ],
  });
  const at = (name: string) => within(screen.getByText(name).closest("li")!);
  const inNewLook = () =>
    renderInSite(<QuizRunner academy="noor" lessonId="l1" />, {
      locale: "ar",
      value: { look: "new" },
    });

  it("lists the attempts, opens one with its marks, and comes back", async () => {
    api.learnQuiz.mockResolvedValue(
      standing({ attempts_used: 2, attempts_left: 0, can_start: false, can_review: true }, null, [
        line("t2"),
        line("t1", { has_paper: false }),
      ]),
    );
    api.learnQuizPaper.mockResolvedValue({ attempt: handedIn() });
    inNewLook();

    // An attempt from before papers were kept has its score, and says why it does not open.
    expect((await screen.findByText("المحاولة ١")).closest("li")).toHaveTextContent(R.noPaper);
    fireEvent.click(at("المحاولة ٢").getByRole("button"));

    expect(await screen.findByRole("heading", { name: R.title })).toHaveFocus();
    expect(api.learnQuizPaper).toHaveBeenCalledWith("noor", "l1", "t2");
    expect(screen.getByText("ست").closest("li")).toHaveTextContent(R.chosenWrong);
    expect(screen.getByText("ثمانٍ").closest("li")).toHaveTextContent(R.correct);
    expect(screen.getByText("للعنكبوت ثماني أرجل، وللحشرة ست.")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(R.unanswered))).toBeInTheDocument();

    press(R.back);
    expect(await screen.findByText("المحاولة ٢")).toBeInTheDocument();
  });

  it("offers them on the result only when the server says so, and says why when it refuses", async () => {
    api.learnQuiz.mockResolvedValue(standing({}, paper("سؤال")));
    api.learnSubmitQuiz.mockResolvedValue(outcome({ attempt_id: "t9", can_review: true }));
    api.learnQuizPaper.mockRejectedValue(
      new LearnApiError(403, "Hidden.", { code: "quiz_answers_hidden" }),
    );
    inNewLook();
    fireEvent.click(await screen.findByLabelText("الأول"));
    press(Q.submit);
    fireEvent.click(await screen.findByRole("button", { name: R.open }));

    expect(await screen.findByText(ERR.quizAnswersHidden)).toBeInTheDocument();
    expect(api.learnQuizPaper).toHaveBeenCalledWith("noor", "l1", "t9");
  });

  it("shows the attempts with no way into them while the answers are closed", async () => {
    api.learnQuiz.mockResolvedValue(standing({ attempts_used: 1 }, null, [line("t1")]));
    inNewLook();
    expect(await screen.findByText("المحاولة ١")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: new RegExp(R.open) })).not.toBeInTheDocument();
  });
});

describe("a paper with a time, and one shown a question at a time", () => {
  const inNewLook = (onPassed = vi.fn()) =>
    renderInSite(<QuizRunner academy="noor" lessonId="l1" onPassed={onPassed} />, {
      locale: "ar",
      value: { look: "new" },
    });
  const three = (patch: Partial<LearnQuizAttempt> = {}): LearnQuizAttempt => ({
    ...paper("س"),
    id: "try-3",
    questions: ["أول", "ثانٍ", "ثالث"].map((prompt, i) => ({
      id: `q${i + 1}`,
      prompt,
      type: "SINGLE",
      points: 1,
      media: null,
      options: [
        { id: `${i}a`, text: `نعم ${i + 1}`, media: null },
        { id: `${i}b`, text: `لا ${i + 1}`, media: null },
      ],
    })),
    ...patch,
  });

  it("hands the paper in by itself when its time ends, with what was answered", async () => {
    api.learnQuiz.mockResolvedValue(standing({ duration_minutes: 1 }, three({ seconds_left: 90 })));
    api.learnSubmitQuiz.mockResolvedValue(outcome({ score: 33, passed: false, timed_out: true }));
    vi.useFakeTimers();
    inNewLook();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("timer")).toHaveTextContent("٠١:٣٠");
    fireEvent.click(screen.getByLabelText("نعم 1"));
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(screen.getByRole("timer")).toHaveTextContent("٠٠:٥");
    expect(api.learnSubmitQuiz).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(90_000));

    expect(api.learnSubmitQuiz).toHaveBeenCalledTimes(1);
    expect(api.learnSubmitQuiz.mock.calls[0]![3]).toEqual([
      { question_id: "q1", selected_option_ids: ["0a"] },
      { question_id: "q2", selected_option_ids: [] },
      { question_id: "q3", selected_option_ids: [] },
    ]);
    expect(screen.getByText(new RegExp(Q.timer.ended))).toBeInTheDocument();
  });

  it("holds the paper as it is when the time ends with no connection, and still gets the result", async () => {
    api.learnQuiz.mockResolvedValue(standing({}, three({ seconds_left: 1 })));
    api.learnSubmitQuiz.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.learnSubmitQuiz.mockResolvedValue(outcome({ score: 0, passed: false, timed_out: true }));
    inNewLook();
    fireEvent.click(await screen.findByRole("button", { name: Q.seeResult }, { timeout: 3000 }));
    expect(await screen.findByText(new RegExp(Q.timer.ended))).toBeInTheDocument();
    expect(api.learnSubmitQuiz).toHaveBeenCalledTimes(2);
  });

  it("asks before it hands in a paper with blanks, and leads back to the first", async () => {
    api.learnQuiz.mockResolvedValue(standing({}, three()));
    api.learnSubmitQuiz.mockResolvedValue(outcome({ score: 33, passed: false }));
    inNewLook();
    fireEvent.click(await screen.findByLabelText("نعم 2"));
    press(Q.submit);
    expect(screen.getByRole("alert")).toHaveTextContent("١ و٣");
    expect(api.learnSubmitQuiz).not.toHaveBeenCalled();

    press(Q.backToBlank);
    expect(screen.getByText("أول").closest("li")).toHaveFocus();
    press(Q.submit);
    press(Q.submitAnyway);
    await waitFor(() => expect(api.learnSubmitQuiz).toHaveBeenCalledTimes(1));
  });

  it("walks the questions one at a time, opens on the first empty one, and jumps from the map", async () => {
    api.learnQuiz.mockResolvedValue(
      standing({ one_by_one: true }, three({ answers: { q1: { selected_option_ids: ["0a"] } } })),
    );
    inNewLook();
    expect(await screen.findByText("ثانٍ")).toBeInTheDocument();
    expect(screen.queryByText("أول")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: Q.submit })).not.toBeInTheDocument();
    const map = within(screen.getByRole("navigation", { name: Q.map.label }));
    expect(map.getByRole("button", { name: "السؤال ١، أجبت عنه" })).toBeInTheDocument();
    expect(map.getByRole("button", { name: "السؤال ٢، لم تُجب عنه" })).toHaveAttribute(
      "aria-current",
      "step",
    );

    press(Q.next);
    expect(screen.getByText("ثالث").closest("li")).toHaveFocus();
    expect(screen.getByRole("button", { name: Q.submit })).toBeInTheDocument();
    fireEvent.click(map.getByRole("button", { name: "السؤال ١، أجبت عنه" }));
    expect(screen.getByLabelText("نعم 1")).toBeChecked();
    expect(screen.queryByRole("button", { name: Q.previous })).not.toBeInTheDocument();
  });

  it.each([
    ["NOT_OPEN", { opens_at: "2027-01-05T10:00:00Z", starts_in: 999_999 }, "يُفتح"],
    ["CLOSED", { closes_at: "2026-12-01T10:00:00Z" }, "أُغلق"],
    ["WAIT", { retry_at: "2027-01-05T10:00:00Z", starts_in: 999_999, best_score: 20 }, "يمكنك المحاولة"],
  ] as const)("says why it does not start now: %s", async (blocked, patch, words) => {
    api.learnQuiz.mockResolvedValue(standing({ blocked, can_start: false, ...patch }));
    inNewLook();
    expect(await screen.findByText(new RegExp(`${words}.*٢٠٢`))).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("opens by itself for whoever is waiting on the page", async () => {
    api.learnQuiz
      .mockResolvedValueOnce(
        standing({ blocked: "NOT_OPEN", can_start: false, opens_at: "2026-12-22T10:00:00Z", starts_in: 1 }),
      )
      .mockResolvedValue(standing());
    inNewLook();
    expect(await screen.findByRole("button", { name: Q.start }, { timeout: 3000 })).toBeInTheDocument();
  });
});

describe("questions that are not a list of choices", () => {
  const inNewLook = () =>
    renderInSite(<QuizRunner academy="noor" lessonId="l1" />, { locale: "ar", value: { look: "new" } });
  const A = Q.answer;
  const base = { points: 1, media: null, options: [] };
  const typed: LearnQuizAttempt = {
    ...paper("س"),
    id: "try-types",
    questions: [
      { ...base, id: "t", type: "TEXT", prompt: "عاصمة مصر؟" },
      { ...base, id: "b", type: "BLANKS", prompt: "عاصمة مصر ___ وفرنسا ___.", blanks: [{ id: "b1" }, { id: "b2" }] },
      {
        ...base,
        id: "m",
        type: "MATCH",
        prompt: "صِل",
        lefts: [{ id: "l1", text: "مصر" }, { id: "l2", text: "اليابان" }],
        rights: [{ id: "r2", text: "طوكيو" }, { id: "r1", text: "القاهرة" }],
      },
      {
        ...base,
        id: "o",
        type: "ORDER",
        prompt: "رتّب",
        items: [{ id: "i3", text: "ثالث" }, { id: "i1", text: "أول" }, { id: "i2", text: "ثانٍ" }],
      },
    ],
  };

  it("takes an answer to each type, and counts a half-filled one as not answered", async () => {
    api.learnQuiz.mockResolvedValue(standing({}, typed));
    api.learnSubmitQuiz.mockResolvedValue(outcome());
    inNewLook();
    fireEvent.change(await screen.findByLabelText(A.label), { target: { value: "القاهرة" } });
    const blank = (n: string) => screen.getByLabelText(A.blank.replace("{n}", n));
    fireEvent.change(blank("١"), { target: { value: "القاهرة" } });
    fireEvent.change(screen.getByLabelText("مصر"), { target: { value: "r1" } });
    press(Q.submit);
    // One blank and one pair are missing, and nothing was put in order.
    expect(screen.getByRole("alert")).toHaveTextContent("٢ و٣ و٤");

    fireEvent.change(blank("٢"), { target: { value: "باريس" } });
    fireEvent.change(screen.getByLabelText("اليابان"), { target: { value: "r2" } });
    press(A.down.replace("{item}", "ثالث"));
    press(A.down.replace("{item}", "ثالث"));
    // It is the last one now: the way back up has the focus.
    expect(screen.getByRole("button", { name: A.up.replace("{item}", "ثالث") })).toHaveFocus();
    press(Q.submit);
    await waitFor(() => expect(api.learnSubmitQuiz).toHaveBeenCalledTimes(1));
    expect(api.learnSubmitQuiz.mock.calls[0]![3]).toEqual([
      { question_id: "t", selected_option_ids: [], response: "القاهرة" },
      { question_id: "b", selected_option_ids: [], response: { b1: "القاهرة", b2: "باريس" } },
      { question_id: "m", selected_option_ids: [], response: { l1: "r1", l2: "r2" } },
      { question_id: "o", selected_option_ids: [], response: ["i1", "i2", "i3"] },
    ]);
  });

  it("opens again with what was kept, and shows the picture and plays the sound", async () => {
    const [text, , , order] = typed.questions;
    api.learnQuiz.mockResolvedValue(
      standing({}, {
        ...typed,
        questions: [
          { ...text!, media: { id: "f1", kind: "IMAGE", url: "https://files.example/map.png" } },
          order!,
          {
            ...paper("اختر العلم").questions[0]!,
            media: { id: "f2", kind: "AUDIO", url: "https://files.example/word.mp3" },
            options: [
              { id: "a", text: "", media: { id: "f3", kind: "IMAGE", url: "https://files.example/flag.png" } },
              { id: "b", text: "لا شيء مما سبق", media: null },
            ],
          },
        ],
        answers: {
          t: { selected_option_ids: [], response: "الجيزة" },
          o: { selected_option_ids: [], response: ["i1", "i3", "i2"] },
        },
      }),
    );
    inNewLook();
    expect(await screen.findByLabelText(A.label)).toHaveValue("الجيزة");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent).filter((x) => /^[١-٣](أول|ث)/.test(x ?? ""))).toEqual([
      "١أول",
      "٢ثالث",
      "٣ثانٍ",
    ]);
    expect(screen.getByRole("img", { name: Q.media.question })).toHaveAttribute("src", "https://files.example/map.png");
    expect(document.querySelector("audio")).toHaveAttribute("src", "https://files.example/word.mp3");
    expect(screen.getByRole("radio", { name: Q.media.option.replace("{n}", "١") })).toBeInTheDocument();
  });

  it("reads each part back with what was right where they missed", async () => {
    const R = Q.review;
    const read = {
      points: 2, points_earned: 0, is_correct: false, explanation: null, media: null, options: [], tolerance: null,
      text: null, files: [], comment: null,
    };
    api.learnQuiz.mockResolvedValue(
      standing({ attempts_used: 1, can_review: true }, null, [
        { id: "t1", score: 0, passed: false, grading: null, submitted_at: "2026-12-22T10:00:00Z", timed_out: false, has_paper: true },
      ]),
    );
    api.learnQuizPaper.mockResolvedValue({
      attempt: {
        id: "t1", score: 0, passed: false, grading: null, submitted_at: "2026-12-22T10:00:00Z", timed_out: false, has_paper: true,
        started_at: "2026-12-22T09:50:00Z", pass_mark: 60,
        questions: [
          { ...read, id: "t", type: "TEXT", prompt: "عاصمة مصر؟", parts: [{ label: null, given: "الجيزة", right: ["القاهرة", "Cairo"], correct: false }] },
          { ...read, id: "n", type: "NUMBER", prompt: "كم؟", tolerance: 0.5, parts: [{ label: null, given: null, right: ["3"], correct: false }] },
          { ...read, id: "m", type: "MATCH", prompt: "صِل", parts: [
            { label: "مصر", given: "القاهرة", right: ["القاهرة"], correct: true },
            { label: "اليابان", given: "القاهرة", right: ["طوكيو"], correct: false },
          ] },
        ],
      },
    });
    inNewLook();
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(R.open) }));
    const review = await screen.findByTestId("quiz-review");
    expect(review).toHaveTextContent(`${R.yours} الجيزة${R.rightIs} القاهرة أو Cairo`);
    expect(review).toHaveTextContent(`${R.leftEmpty}${R.rightIs} 3 (بفارق 0.5 على الأكثر)`);
    expect(review).toHaveTextContent(`مصر${R.yours} القاهرةاليابان${R.yours} القاهرة${R.rightIs} طوكيو`);
    // Only the one nobody touched says so.
    expect(within(review).getAllByText(new RegExp(R.unanswered))).toHaveLength(1);
  });
});

describe("answers a person marks", () => {
  const inNewLook = () =>
    renderInSite(<QuizRunner academy="noor" lessonId="l1" />, { locale: "ar", value: { look: "new" } });
  const F = Q.files;
  const R = Q.review;
  const base = { points: 5, media: null, options: [] };
  const homework = (answers: LearnQuizAttempt["answers"] = {}): LearnQuizAttempt => ({
    ...paper("س"),
    id: "try-home",
    questions: [
      { ...base, id: "e", type: "LONG", prompt: "لماذا؟" },
      { ...base, id: "f", type: "FILE", prompt: "ارفع الحل", kinds: ["PDF"], max_files: 2, max_mb: 1 },
    ],
    answers,
  });
  const stored = (id: string, name: string) => ({
    file: { id, name, kind: "PDF" as const, size_bytes: 900 },
  });
  const pick = (...files: File[]) =>
    fireEvent.change(document.querySelector("input[type=file]")!, { target: { files } });
  const pdf = (name: string, bytes = 10) =>
    new File([new Uint8Array(bytes)], name, { type: "application/pdf" });

  it("writes a long answer, sends each file as it is chosen, and takes no more than asked", async () => {
    api.learnQuiz.mockResolvedValue(standing({ kind: "ASSIGNMENT" }, homework()));
    api.learnAddQuizFile
      .mockResolvedValueOnce(stored("1", "one.pdf"))
      .mockResolvedValueOnce(stored("2", "two.pdf"));
    api.learnRemoveQuizFile.mockResolvedValue({ ok: true });
    api.learnSubmitQuiz.mockResolvedValue(
      outcome({ score: null, passed: false, grading: "PENDING", can_start: false }),
    );
    inNewLook();
    fireEvent.change(await screen.findByLabelText(Q.answer.label), { target: { value: "لأن" } });
    pick(pdf("one.pdf"), pdf("two.pdf"), pdf("three.pdf"));

    expect(await screen.findByText("two.pdf")).toBeInTheDocument();
    expect(api.learnAddQuizFile).toHaveBeenCalledTimes(2);
    expect(api.learnAddQuizFile.mock.calls[0]!.slice(0, 4)).toEqual(["noor", "l1", "try-home", "f"]);
    expect(screen.getByText(ERR.quizFilesFull)).toBeInTheDocument();
    expect(document.querySelector("input[type=file]")).toBeNull();

    press(F.remove.replace("{name}", "one.pdf"));
    await waitFor(() => expect(screen.queryByText("one.pdf")).not.toBeInTheDocument());
    expect(api.learnRemoveQuizFile).toHaveBeenCalledWith("noor", "l1", "1");

    press(Q.assignment.submit);
    expect(await screen.findByText(Q.waiting.title)).toBeInTheDocument();
    expect(api.learnSubmitQuiz.mock.calls[0]![3]).toEqual([
      { question_id: "e", selected_option_ids: [], response: "لأن" },
      { question_id: "f", selected_option_ids: [] },
    ]);
  });

  it("refuses a file that is too big before sending it, and puts back one that would not go", async () => {
    api.learnQuiz.mockResolvedValue(
      standing({}, homework({ f: { selected_option_ids: [], files: [stored("1", "one.pdf").file] } })),
    );
    api.learnRemoveQuizFile.mockRejectedValue(new TypeError("Failed to fetch"));
    inNewLook();
    await screen.findByText("one.pdf");
    pick(pdf("big.pdf", 1024 * 1024 + 1));
    expect(await screen.findByText(ERR.quizFileTooLarge.replace("{max}", "1"))).toBeInTheDocument();
    expect(api.learnAddQuizFile).not.toHaveBeenCalled();

    press(F.remove.replace("{name}", "one.pdf"));
    expect(await screen.findByText(ERR.network)).toBeInTheDocument();
    expect(screen.getByText("one.pdf")).toBeInTheDocument();
  });

  it("holds the next try while a paper waits, then shows what the trainer said about it", async () => {
    const waits = {
      id: "t1",
      score: null,
      passed: false,
      grading: "PENDING" as const,
      submitted_at: "2026-12-22T10:00:00Z",
      timed_out: false,
      has_paper: true,
    };
    api.learnQuiz.mockResolvedValue(
      standing({ blocked: "GRADING", can_start: false, attempts_used: 1 }, null, [waits]),
    );
    inNewLook();
    expect(await screen.findByText(Q.waiting.title)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    cleanup();

    const marked = { ...waits, score: 60, passed: true, grading: "DONE" as const };
    api.learnQuiz.mockResolvedValue(
      standing({ passed: true, best_score: 60, attempts_used: 1 }, null, [
        { ...marked, can_review: true } as QuizAttemptLine,
      ]),
    );
    api.learnQuizPaper.mockResolvedValue({
      attempt: {
        ...marked,
        answers_hidden: true,
        started_at: "2026-12-22T09:50:00Z",
        pass_mark: 60,
        questions: [
          {
            ...base,
            id: "e",
            type: "LONG",
            prompt: "لماذا؟",
            points_earned: 3,
            is_correct: false,
            explanation: null,
            parts: [],
            tolerance: null,
            text: "لأن",
            files: [],
            comment: "أحسنت، ينقصها مثال.",
          },
        ],
      },
    });
    inNewLook();
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(R.open) }));
    const review = await screen.findByTestId("quiz-review");
    expect(review).toHaveTextContent("أحسنت، ينقصها مثال.");
    expect(review).toHaveTextContent(R.handMarkedOnly);
    // Three points of five are a mark, not a mistake.
    expect(within(review).getByLabelText(R.partly)).toBeInTheDocument();
    expect(within(review).queryByLabelText(R.wrong)).not.toBeInTheDocument();
  });
});
