import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../../messages/en.json";
import { filled, renderInStudio } from "../testing-ui";
import { StudioQuestionBankScreen } from "./bank-screen";
import { bankPageFixture, questionImportFixture } from "./testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listBankQuestions: vi.fn(),
  addBankQuestions: vi.fn(),
  saveBankQuestion: vi.fn(),
  deleteBankQuestion: vi.fn(),
  renameBankCategory: vi.fn(),
  previewQuestionImport: vi.fn(),
}));
vi.mock("@/lib/export-excel", () => ({ exportRowsToExcel: vi.fn(() => Promise.resolve()) }));

import * as api from "@/lib/api";
import * as excel from "@/lib/export-excel";

const K = enMessages.studio.quizzes.bank;
const B = enMessages.studio.quizzes.builder;
const n = (text: string, value: number) => filled(text, { n: value });

const rows = async () => within(await screen.findByTestId("bank-rows"));
const alert = () => screen.findByTestId("bank-alert");

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.listBankQuestions).mockResolvedValue(bankPageFixture());
  vi.mocked(api.addBankQuestions).mockResolvedValue({ ids: ["n1"] });
  vi.mocked(api.saveBankQuestion).mockResolvedValue({ ok: true });
  vi.mocked(api.deleteBankQuestion).mockResolvedValue({ ok: true });
  vi.mocked(api.renameBankCategory).mockResolvedValue({ id: "k1" });
  vi.mocked(api.previewQuestionImport).mockResolvedValue(questionImportFixture());
  vi.mocked(excel.exportRowsToExcel).mockResolvedValue(undefined);
});

describe("the question bank", () => {
  it("lists each question with its kind, points, category and difficulty", async () => {
    renderInStudio(<StudioQuestionBankScreen />);
    const list = await rows();
    const verb = within(list.getByText("Which word is a verb?").closest("li")!);
    expect(verb.getByText(B.types.SINGLE)).toBeInTheDocument();
    expect(verb.getByText("2 points")).toBeInTheDocument();
    expect(verb.getByText("Grammar")).toBeInTheDocument();
    expect(verb.getByText(B.difficulty.EASY)).toBeInTheDocument();
    expect(list.getByText("The Sun is a star.")).toBeInTheDocument();
    expect(screen.getByText("2 questions")).toBeInTheDocument();
  });

  it("says what the bank is for while it is empty", async () => {
    vi.mocked(api.listBankQuestions).mockResolvedValue(
      bankPageFixture({ questions: [], total: 0, categories: [], pool: [] }),
    );
    renderInStudio(<StudioQuestionBankScreen />);
    expect(await screen.findByText(K.empty)).toBeInTheDocument();
    expect(screen.getByText(K.emptyHint)).toBeInTheDocument();
    expect(screen.queryByLabelText(K.search)).toBeNull();
  });

  it("asks the server again for one category, and for one difficulty", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await rows();
    await user.selectOptions(screen.getByLabelText(K.category), "k1");
    await waitFor(() =>
      expect(api.listBankQuestions).toHaveBeenLastCalledWith({ search: "", category: "k1", difficulty: undefined }),
    );
    await user.selectOptions(screen.getByLabelText(K.difficultyLabel), "HARD");
    await waitFor(() =>
      expect(api.listBankQuestions).toHaveBeenLastCalledWith({ search: "", category: "k1", difficulty: "HARD" }),
    );
  });

  it("writes a new question with a category and a difficulty", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await rows();
    await user.click(screen.getByTestId("bank-add"));
    const dialog = within(await screen.findByRole("dialog", { name: K.newTitle }));
    await user.type(dialog.getByLabelText(B.prompt), "Is it light?");
    await user.selectOptions(dialog.getByLabelText(B.type), "TRUE_FALSE");
    await user.type(dialog.getByLabelText(new RegExp(`^${K.category}`)), "Science");
    await user.selectOptions(dialog.getByLabelText(K.difficultyLabel), "MEDIUM");
    await user.click(screen.getByTestId("save-bank-question"));

    await waitFor(() =>
      expect(api.addBankQuestions).toHaveBeenCalledWith([
        {
          prompt: "Is it light?",
          type: "TRUE_FALSE",
          points: 1,
          options: [
            { text: B.true, is_correct: true },
            { text: B.false, is_correct: false },
          ],
          category: "Science",
          difficulty: "MEDIUM",
        },
      ]),
    );
    expect(await alert()).toHaveTextContent(K.added);
    expect(api.listBankQuestions).toHaveBeenCalledTimes(2);
  });

  it("does not save a question that is not finished, and says what is missing", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await rows();
    await user.click(screen.getByTestId("bank-add"));
    const dialog = within(await screen.findByRole("dialog", { name: K.newTitle }));
    await user.type(dialog.getByLabelText(B.prompt), "Pick one");
    await user.click(screen.getByTestId("save-bank-question"));
    expect(await dialog.findByRole("alert")).toHaveTextContent(B.missing.optionText);
    expect(api.addBankQuestions).not.toHaveBeenCalled();
  });

  it("edits a question in place, as itself", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await user.click(
      (await rows()).getByRole("button", { name: filled(K.editNamed, { title: "Which word is a verb?" }) }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: K.editTitle }));
    expect(dialog.getByLabelText(B.prompt)).toHaveValue("Which word is a verb?");
    expect(dialog.getByLabelText(new RegExp(`^${K.category}`))).toHaveValue("Grammar");
    expect(dialog.getByRole("radio", { name: n(B.markCorrect, 1) })).toBeChecked();
    await user.selectOptions(dialog.getByLabelText(K.difficultyLabel), "");
    await user.click(screen.getByTestId("save-bank-question"));

    await waitFor(() =>
      expect(api.saveBankQuestion).toHaveBeenCalledWith(
        "b1",
        expect.objectContaining({
          id: "b1",
          prompt: "Which word is a verb?",
          category: "Grammar",
          difficulty: null,
          options: [
            { id: "bo1", text: "run", is_correct: true },
            { id: "bo2", text: "blue", is_correct: false },
          ],
        }),
      ),
    );
    expect(await alert()).toHaveTextContent(K.saved);
  });

  it("deletes a question only when sure", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await user.click(
      (await rows()).getByRole("button", { name: filled(K.menu, { title: "The Sun is a star." }) }),
    );
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: K.delete }));
    expect(await screen.findByText(K.deleteBody)).toBeInTheDocument();
    expect(api.deleteBankQuestion).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("confirm-action"));
    await waitFor(() => expect(api.deleteBankQuestion).toHaveBeenCalledWith("b2"));
    expect(await alert()).toHaveTextContent(K.deleted);
  });

  it("renames the category that is shown", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await rows();
    expect(screen.queryByRole("button", { name: K.renameCategory })).toBeNull();
    await user.selectOptions(screen.getByLabelText(K.category), "k1");
    await user.click(await screen.findByRole("button", { name: K.renameCategory }));
    const dialog = within(await screen.findByRole("dialog", { name: K.renameCategory }));
    const name = dialog.getByLabelText(K.renameLabel);
    expect(name).toHaveValue("Grammar");
    await user.clear(name);
    await user.type(name, "Verbs");
    await user.click(screen.getByTestId("rename-category-save"));
    await waitFor(() => expect(api.renameBankCategory).toHaveBeenCalledWith("k1", "Verbs"));
    expect(await alert()).toHaveTextContent(K.renamed);
  });

  it("hides writing from someone who may only read", async () => {
    renderInStudio(<StudioQuestionBankScreen />, { permissions: ["course.read"] });
    const list = await rows();
    expect(screen.queryByTestId("bank-add")).toBeNull();
    expect(screen.queryByRole("button", { name: K.importAction })).toBeNull();
    expect(list.queryByRole("button", { name: filled(K.editNamed, { title: "Which word is a verb?" }) })).toBeNull();
  });
});

describe("a file of questions", () => {
  async function pick(user: ReturnType<typeof userEvent.setup>) {
    renderInStudio(<StudioQuestionBankScreen />);
    await rows();
    await user.click(screen.getByRole("button", { name: K.importAction }));
    const dialog = within(await screen.findByRole("dialog", { name: K.import.title }));
    await user.upload(
      dialog.getByLabelText(K.import.choose, { selector: "input" }),
      new File(["x"], "questions.xlsx"),
    );
    await dialog.findByTestId("questions-import-rows");
    return dialog;
  }

  it("shows every row with what is wrong with it before anything is added", async () => {
    const user = userEvent.setup();
    const dialog = await pick(user);
    const list = within(dialog.getByTestId("questions-import-rows"));
    // It opens on the rows that need a decision.
    expect(list.getByText(K.import.reason.correct_missing)).toBeInTheDocument();
    expect(list.queryByText("Capital of Egypt?")).toBeNull();
    await user.click(list.getByRole("button", { name: new RegExp(`^${K.import.state.all}`) }));
    expect(list.getAllByText("Capital of Egypt?")).toHaveLength(2);
    expect(list.getByText(filled(K.import.sameAs, { line: 2 }))).toBeInTheDocument();
    expect(list.getByText(K.import.existingHint)).toBeInTheDocument();
    expect(api.addBankQuestions).not.toHaveBeenCalled();
    expect(screen.getByTestId("questions-import-submit")).toHaveTextContent("Add 1 question");
  });

  it("adds only the rows that are ready", async () => {
    const user = userEvent.setup();
    await pick(user);
    await user.click(screen.getByTestId("questions-import-submit"));
    await waitFor(() =>
      expect(api.addBankQuestions).toHaveBeenCalledWith([
        expect.objectContaining({ prompt: "Capital of Egypt?", category: "Geography", difficulty: "HARD" }),
      ]),
    );
    expect(await alert()).toHaveTextContent("1 question was added to the bank.");
  });

  it("says why a file cannot be read", async () => {
    vi.mocked(api.previewQuestionImport).mockRejectedValue(
      new api.ApiError(422, "raw server words", { code: "import_unreadable" }),
    );
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await rows();
    await user.click(screen.getByRole("button", { name: K.importAction }));
    const dialog = within(await screen.findByRole("dialog", { name: K.import.title }));
    await user.upload(dialog.getByLabelText(K.import.choose, { selector: "input" }), new File(["x"], "a.xlsx"));
    expect(await dialog.findByText(K.import.error.unreadable)).toBeInTheDocument();
  });

  it("gives a sheet with the headings it reads and a row of each common kind", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioQuestionBankScreen />);
    await rows();
    await user.click(screen.getByRole("button", { name: K.importAction }));
    await user.click(await screen.findByRole("button", { name: K.import.template }));
    await waitFor(() => expect(excel.exportRowsToExcel).toHaveBeenCalled());
    const sheet = vi.mocked(excel.exportRowsToExcel).mock.calls[0]![0];
    expect(sheet.columns.map((column) => column.header)).toEqual(Object.values(K.import.column));
    expect(sheet.rows).toHaveLength(6);
  });
});
