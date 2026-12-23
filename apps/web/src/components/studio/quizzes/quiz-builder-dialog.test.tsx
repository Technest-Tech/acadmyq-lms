import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import arMessages from "../../../../messages/ar.json";
import enMessages from "../../../../messages/en.json";
import { filled, renderInStudio } from "../testing-ui";
import { StudioQuizBuilder } from "./quiz-builder-dialog";
import { bankPageFixture, questionImportFixture, quizDetailFixture } from "./testing";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getQuiz: vi.fn(),
  saveQuiz: vi.fn(),
  deleteQuiz: vi.fn(),
  requestMediaUpload: vi.fn(),
  uploadFileToTarget: vi.fn(),
  confirmMediaUploaded: vi.fn(),
  listBankQuestions: vi.fn(),
  previewQuestionImport: vi.fn(),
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
  vi.mocked(api.listBankQuestions).mockResolvedValue(bankPageFixture());
  vi.mocked(api.previewQuestionImport).mockResolvedValue(questionImportFixture());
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

describe("questions that are not a list of choices", () => {
  const S = B.spec;
  const choose = (user: Awaited<ReturnType<typeof open>>, type: string) =>
    user.selectOptions(question(0).getByLabelText(B.type), type);
  const sent = () => vi.mocked(api.saveQuiz).mock.lastCall![2].questions[0]!;

  it("writes the accepted answers one to a line, and keeps the choices in case it is changed back", async () => {
    const user = await open();
    await choose(user, "TEXT");
    expect(question(0).queryAllByRole("radio")).toHaveLength(0);
    await user.click(save());
    expect(question(0).getByRole("alert")).toHaveTextContent(B.missing.accepted);
    expect(api.saveQuiz).not.toHaveBeenCalled();

    await user.type(question(0).getByLabelText(S.accepted), "four{enter}{enter} 4 ");
    await user.click(save());
    expect(sent()).toMatchObject({ id: "x1", type: "TEXT", options: [], spec: { accepted: ["four", "4"] } });

    await choose(user, "SINGLE");
    await user.click(save());
    expect(sent().options.map((o) => o.id)).toEqual(["o1", "o2"]);
    expect(sent()).not.toHaveProperty("spec");
  });

  it("takes a number with the difference it allows", async () => {
    const user = await open();
    await choose(user, "NUMBER");
    await user.type(question(0).getByLabelText(S.value), "3.14");
    await user.click(save());
    expect(sent().spec).toEqual({ value: 3.14, tolerance: 0 });
    await user.type(question(0).getByLabelText(S.tolerance), "0.01");
    await user.click(save());
    expect(sent().spec).toEqual({ value: 3.14, tolerance: 0.01 });
  });

  it("asks for an answer for each ___ in the sentence", async () => {
    const user = await open();
    await choose(user, "BLANKS");
    await user.click(save());
    expect(question(0).getByRole("alert")).toHaveTextContent(B.missing.noBlank);
    await user.clear(question(0).getByLabelText(B.prompt));
    await user.type(question(0).getByLabelText(B.prompt), "Boils at ___, freezes at ____.");
    await user.type(question(0).getByLabelText(n(S.blank, 1)), "100");
    expect(question(0).getByRole("alert")).toHaveTextContent(B.missing.blanks);
    await user.type(question(0).getByLabelText(n(S.blank, 2)), "0{enter}zero");
    await user.click(save());
    expect(sent().spec).toEqual({ blanks: [{ accepted: ["100"] }, { accepted: ["0", "zero"] }] });
  });

  it("writes pairs, and things in their order", async () => {
    const user = await open();
    await choose(user, "MATCH");
    const pair = (i: number) => [
      question(0).getByLabelText(n(S.left_named, i)),
      question(0).getByLabelText(n(S.right_named, i)),
    ] as const;
    await user.type(pair(1)[0], "Egypt");
    await user.type(pair(1)[1], "Cairo");
    await user.type(pair(2)[0], "France");
    await user.click(save());
    expect(question(0).getByRole("alert")).toHaveTextContent(B.missing.pairs);
    await user.type(pair(2)[1], "Paris");
    await user.click(save());
    expect(sent().spec).toEqual({
      pairs: [{ left: "Egypt", right: "Cairo" }, { left: "France", right: "Paris" }],
    });

    await choose(user, "ORDER");
    await user.type(question(0).getByLabelText(n(S.item, 1)), "Venus");
    await user.type(question(0).getByLabelText(n(S.item, 2)), "Mercury");
    await user.click(question(0).getByRole("button", { name: n(S.itemUp, 2) }));
    await user.click(question(0).getByRole("button", { name: n(S.removeItem, 3) }));
    await user.click(save());
    expect(sent().spec).toEqual({ items: ["Mercury", "Venus"] });
  });

  it("opens each type on what is saved", async () => {
    const [first] = quizDetailFixture().questions;
    const saved = (type: api.QuestionType, spec: api.QuestionSpec) => ({ ...first!, id: type, type, spec, options: [] });
    vi.mocked(api.getQuiz).mockResolvedValue({
      ...quizDetailFixture(),
      questions: [
        saved("TEXT", { accepted: ["four", "4"] }),
        saved("NUMBER", { value: 0, tolerance: 0 }),
        saved("ORDER", { items: ["a", "b"] }),
      ],
    });
    const user = await open();
    expect(question(0).getByLabelText(S.accepted)).toHaveValue("four\n4");
    expect(question(1).getByLabelText(S.value)).toHaveValue(0);
    expect(question(2).getByLabelText(n(S.item, 2))).toHaveValue("b");
    await user.type(question(0).getByLabelText(B.prompt), "!");
    await user.click(save());
    expect(vi.mocked(api.saveQuiz).mock.lastCall![2].questions.map((q) => q.spec)).toEqual([
      { accepted: ["four", "4"] },
      { value: 0, tolerance: 0 },
      { items: ["a", "b"] },
    ]);
  });
});

describe("a picture or a sound in a quiz", () => {
  const file = (name: string, type: string) => new File(["x"], name, { type });
  let arrive: () => void;
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:here", revokeObjectURL: () => {} }));
    let made = 0;
    vi.mocked(api.requestMediaUpload).mockImplementation(async () => ({
      mediaAssetId: `asset-${++made}`,
      upload: { url: "https://storage.example/put", method: "PUT", headers: {} },
    }));
    vi.mocked(api.uploadFileToTarget).mockImplementation(() => new Promise((done) => (arrive = done)));
    vi.mocked(api.confirmMediaUploaded).mockResolvedValue({ status: "READY", size_bytes: 1 });
  });
  const pick = (name: string, chosen: File) =>
    fireEvent.change(screen.getAllByLabelText(name).find((e) => e.tagName === "INPUT")!, { target: { files: [chosen] } });

  it("goes on the question it was sent for, even when the list changed on the way, and holds the save", async () => {
    const user = await open();
    pick(n(B.media.AUDIO_named, 1), file("word.mp3", "audio/mpeg"));
    await waitFor(() => expect(api.uploadFileToTarget).toHaveBeenCalled());
    expect(vi.mocked(api.requestMediaUpload).mock.calls[0]![0]).toMatchObject({ kind: "AUDIO", filename: "word.mp3" });
    await user.click(question(0).getByRole("button", { name: n(B.moveDown, 1) }));
    expect(save()).toBeDisabled();
    arrive();
    await waitFor(() => expect(save()).toBeEnabled());
    expect(question(1).getByLabelText(B.media.question)).toHaveAttribute("src", "blob:here");
    await user.click(save());
    const sent = vi.mocked(api.saveQuiz).mock.lastCall![2].questions;
    expect(sent.map((q) => [q.id, q.media_asset_id])).toEqual([["x2", undefined], ["x1", "asset-1"]]);
  });

  it("makes a picture an answer without words, and takes it off again", async () => {
    const user = await open();
    await user.clear(question(0).getByRole("textbox", { name: n(B.option, 1) }));
    pick(n(B.media.option_named, 1), file("flag.png", "image/png"));
    await waitFor(() => expect(api.uploadFileToTarget).toHaveBeenCalled());
    arrive();
    await question(0).findByRole("img", { name: n(B.option, 1) });
    await user.click(save());
    expect(vi.mocked(api.saveQuiz).mock.lastCall![2].questions[0]!.options[0]).toEqual({
      id: "o1", text: "", is_correct: false, media_asset_id: "asset-1",
    });

    await user.click(question(0).getByRole("button", { name: n(B.media.removeOption, 1) }));
    vi.mocked(api.saveQuiz).mockClear();
    await user.click(save());
    expect(api.saveQuiz).not.toHaveBeenCalled();
    expect(question(0).getByRole("alert")).toHaveTextContent(B.missing.optionText);
  });
});

describe("what the trainer marks by hand", () => {
  it("makes it an assignment with a deadline, an essay and a file", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: B.kind.ASSIGNMENT }));
    expect(screen.getByLabelText(B.kind.attempts)).toHaveValue(3);
    fireEvent.change(screen.getByLabelText(B.kind.deadline), { target: { value: "2027-01-05T20:00" } });

    await user.selectOptions(question(0).getByLabelText(B.type), "LONG");
    expect(question(0).getByText(B.spec.byHand)).toBeInTheDocument();
    await user.selectOptions(question(1).getByLabelText(B.type), "FILE");
    await user.click(question(1).getByRole("checkbox", { name: B.spec.kind.IMAGE }));
    await user.click(question(1).getByRole("checkbox", { name: B.spec.kind.PDF }));
    await user.click(save());
    expect(question(1).getByText(B.missing.kinds)).toBeInTheDocument();
    expect(api.saveQuiz).not.toHaveBeenCalled();

    await user.click(question(1).getByRole("checkbox", { name: B.spec.kind.AUDIO }));
    await user.selectOptions(question(1).getByLabelText(B.spec.maxFiles), "3");
    await user.click(save());
    await waitFor(() => expect(api.saveQuiz).toHaveBeenCalled());
    const sent = vi.mocked(api.saveQuiz).mock.lastCall![2];
    expect(sent).toMatchObject({ kind: "ASSIGNMENT", closes_at: "2027-01-05T20:00" });
    expect(sent.questions[0]).toMatchObject({ id: "x1", type: "LONG", options: [] });
    expect(sent.questions[1]).toMatchObject({ type: "FILE", spec: { kinds: ["AUDIO"], max_files: 3 } });
  });
});

describe("questions from the bank", () => {
  const K = enMessages.studio.quizzes.bank;

  it("adds a copy of each picked question, saved as a new question of this quiz", async () => {
    const user = await open();
    await user.click(screen.getAllByTestId("add-from-bank")[0]!);
    const dialog = within(await screen.findByRole("dialog", { name: K.pick.title }));
    expect(screen.getByTestId("bank-pick-submit")).toBeDisabled();
    await user.click(await dialog.findByRole("checkbox", { name: /Which word is a verb\?/ }));
    expect(screen.getByTestId("bank-pick-submit")).toHaveTextContent("Add 1 question");
    await user.click(screen.getByTestId("bank-pick-submit"));

    await waitFor(() => expect(screen.getAllByTestId("quiz-question")).toHaveLength(3));
    expect(question(2).getByLabelText(B.prompt)).toHaveValue("Which word is a verb?");
    await user.click(save());
    await waitFor(() => expect(api.saveQuiz).toHaveBeenCalled());
    const sent = vi.mocked(api.saveQuiz).mock.calls[0]![2].questions!;
    // The bank keeps its own: nothing of the copy carries the bank question's id.
    expect(sent[2]).toEqual({
      prompt: "Which word is a verb?",
      type: "SINGLE",
      points: 2,
      options: [
        { text: "run", is_correct: true },
        { text: "blue", is_correct: false },
      ],
    });
  });

  it("takes the ready rows of a file into this quiz, the ones the bank has too", async () => {
    const user = await open();
    await user.click(screen.getAllByTestId("add-from-file")[0]!);
    const dialog = within(await screen.findByRole("dialog", { name: K.import.title }));
    await user.upload(dialog.getByLabelText(K.import.choose, { selector: "input" }), new File(["x"], "q.xlsx"));
    await dialog.findByTestId("questions-import-rows");
    expect(dialog.getByText(K.import.noteQuiz)).toBeInTheDocument();
    await user.click(screen.getByTestId("questions-import-submit"));

    await waitFor(() => expect(screen.getAllByTestId("quiz-question")).toHaveLength(4));
    expect(question(2).getByLabelText(B.prompt)).toHaveValue("Capital of Egypt?");
    expect(question(3).getByLabelText(B.prompt)).toHaveValue("Which word is a verb?");
  });

  it("draws a number of bank questions by category and difficulty, and saves the rule", async () => {
    const user = await open();
    const draws = within(screen.getByTestId("quiz-draws"));
    await user.click(draws.getByText(B.draws.title));
    await user.click(await draws.findByTestId("add-draw"));
    const rule = within(draws.getByTestId("quiz-draw"));
    await user.selectOptions(rule.getByLabelText(B.draws.category), "k1");
    await user.selectOptions(rule.getByLabelText(B.draws.difficulty), "EASY");
    const take = rule.getByLabelText(new RegExp(`^${B.draws.take}`));
    await user.clear(take);
    await user.type(take, "1");
    expect(rule.getByText("1 available")).toBeInTheDocument();
    await user.clear(take);
    await user.type(take, "3");
    // More than the bank has: said, not refused. A paper takes what exists.
    expect(rule.getByText("Only 1 available; what exists is drawn.")).toBeInTheDocument();
    await user.click(save());

    await waitFor(() => expect(api.saveQuiz).toHaveBeenCalled());
    expect(vi.mocked(api.saveQuiz).mock.calls[0]![2].draws).toEqual([
      { category_id: "k1", difficulty: "EASY", take: 3 },
    ]);
  });

  it("opens on the rules that are saved and does not send them back untouched", async () => {
    vi.mocked(api.getQuiz).mockResolvedValue({
      ...quizDetailFixture(),
      draws: [{ id: "d1", category_id: null, category: null, difficulty: null, take: 2, available: 1 }],
    });
    const user = await open();
    expect(screen.getByRole("dialog", { name: "Unit test" })).toHaveTextContent(
      "2 questions drawn from the bank",
    );
    const rule = within(screen.getByTestId("quiz-draw"));
    expect(rule.getByLabelText(new RegExp(`^${B.draws.take}`))).toHaveValue(2);
    await user.type(question(0).getByLabelText(B.prompt), "?");
    await user.click(save());
    await waitFor(() => expect(api.saveQuiz).toHaveBeenCalled());
    expect(vi.mocked(api.saveQuiz).mock.calls[0]![2]).not.toHaveProperty("draws");
  });

  it("refuses two rules that draw from the same place", async () => {
    const user = await open();
    const draws = within(screen.getByTestId("quiz-draws"));
    await user.click(draws.getByText(B.draws.title));
    await user.click(await draws.findByTestId("add-draw"));
    await user.click(draws.getByTestId("add-draw"));
    await user.click(save());
    expect(await draws.findByRole("alert")).toHaveTextContent(B.draws.problem.same);
    expect(api.saveQuiz).not.toHaveBeenCalled();
  });
});
