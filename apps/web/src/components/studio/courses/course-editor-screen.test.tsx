import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NEW_QUIZ } from "@/components/courses/use-quiz-builder";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseDetail } from "@/lib/api";
import arMessages from "../../../../messages/ar.json";
import { StudioCourseEditor } from "./course-editor-screen";
import { detailFixture, lessonFixture, renderStudio } from "./testing";

const push = vi.fn();
const router = { push: (href: string) => push(href), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/lms/courses/c1" }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getCourse: vi.fn(),
  updateCourse: vi.fn(),
  setCourseStatus: vi.fn(),
  deleteCourse: vi.fn(),
  addSection: vi.fn(),
  updateSection: vi.fn(),
  deleteSection: vi.fn(),
  reorderSections: vi.fn(),
  reorderLessons: vi.fn(),
  addLesson: vi.fn(),
  deleteLesson: vi.fn(),
  ensureLessonQuestions: vi.fn(),
  getQuiz: vi.fn(),
  saveQuiz: vi.fn(),
}));

import * as api from "@/lib/api";

const C = arMessages.courses;
const S = arMessages.studio.courses;
const named = (text: string, title: string) => text.replace("{title}", title);

let server: CourseDetail;
/** What the server holds: read by every getCourse, changed by the calls that store something. */
function serve(detail: CourseDetail) {
  server = detail;
  vi.mocked(api.getCourse).mockImplementation(async () => structuredClone(server));
  vi.mocked(api.reorderLessons).mockImplementation(async (_course, sectionId, ids) => {
    const section = server.sections.find((s) => s.id === sectionId)!;
    section.lessons = ids.map((id) => section.lessons.find((l) => l.id === id)!);
    return { ok: true };
  });
}

const open = async (permissions?: string[]) => {
  const user = userEvent.setup();
  renderStudio(<StudioCourseEditor courseId="c1" />, permissions);
  await screen.findByTestId("studio-course-editor");
  return user;
};
const lessonNames = () => screen.getAllByTestId("lesson-row").map((row) => /Lesson \w+/.exec(row.textContent ?? "")?.[0]);
const bar = () => within(screen.getByTestId("save-bar"));

beforeEach(() => {
  vi.resetAllMocks();
  serve(detailFixture());
  vi.mocked(api.updateCourse).mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof api.updateCourse>>);
  vi.mocked(api.setCourseStatus).mockResolvedValue({ ok: true, status: "PUBLISHED" });
});

describe("where the course stands", () => {
  it("names every reason it cannot be sold yet, not only the first", async () => {
    serve(detailFixture({ sale_blocker: "NO_LESSONS", available: false, sells_online: false, code_enabled: false }, []));
    const user = await open();

    const missing = within(screen.getByTestId("course-missing"));
    expect(missing.getByText(C.editor.publishHint)).toBeInTheDocument();
    expect(missing.getByText(C.editor.needsSaleRoute)).toBeInTheDocument();
    expect(screen.queryByTestId("course-ready")).toBeNull();
    expect(bar().getByTestId("publish-course")).toBeDisabled();

    await user.click(missing.getByRole("button", { name: C.editor.openPayments }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/lms/payments"));
  });

  it("says a video still in processing is what holds it back", async () => {
    serve(
      detailFixture({ sale_blocker: "NO_READY_LESSON", available: false }, [
        { id: "s1", title: "Basics", position: 0, lessons: [lessonFixture("l1", { type: "VIDEO_UPLOAD", media_status: "PROCESSING" })] },
      ]),
    );
    await open();
    expect(within(screen.getByTestId("course-missing")).getByText(C.editor.notReadyToPublish)).toBeInTheDocument();
    expect(within(screen.getByTestId("lesson-row")).getByText(C.editor.mediaProcessing)).toBeInTheDocument();
  });

  it("says when nothing is missing", async () => {
    await open();
    expect(screen.getByTestId("course-ready")).toHaveTextContent(S.standing.nothingMissing);
    expect(screen.queryByTestId("course-missing")).toBeNull();
    expect(bar().getByTestId("publish-course")).toBeEnabled();
  });

  it("gives a published course its link to copy", async () => {
    serve(detailFixture({ status: "PUBLISHED", public_url: "https://bright.acadmyq.com/c/tajweed" }));
    const user = await open();

    const link = within(screen.getByTestId("course-public-link"));
    expect(link.getByText("bright.acadmyq.com/c/tajweed")).toBeInTheDocument();
    await user.click(link.getByRole("button", { name: C.link.copy }));
    expect(await navigator.clipboard.readText()).toBe("https://bright.acadmyq.com/c/tajweed");
    expect(link.getByText(C.link.copied)).toBeInTheDocument();
    expect(link.getByRole("link", { name: C.link.open })).toHaveAttribute("href", "https://bright.acadmyq.com/c/tajweed");
  });

  it("does not call a published course nobody can buy 'live'", async () => {
    serve(
      detailFixture({ status: "PUBLISHED", public_url: "https://x.test/c/a", available: false, sale_blocker: "NO_PAYMENT_ROUTE", sells_online: false, code_enabled: false }),
    );
    await open();
    expect(screen.getByTestId("standing-line")).toHaveTextContent(S.standing.offSale);
    expect(screen.getByText(C.editor.offSaleNoRoute)).toBeInTheDocument();
    expect(within(screen.getByTestId("course-standing")).getByText(C.status.OFF_SALE)).toBeInTheDocument();
  });
});

describe("changing the order", () => {
  it("moves a lesson by its button, stores it, keeps the focus and what was typed", async () => {
    const user = await open();
    const name = screen.getByLabelText(S.name);
    await user.clear(name);
    await user.type(name, "Not saved yet");

    await user.click(screen.getByRole("button", { name: named(S.content.moveDown, "Lesson l1") }));
    expect(lessonNames()).toEqual(["Lesson l2", "Lesson l1", "Lesson l3"]);
    expect(screen.getByRole("button", { name: named(S.content.moveDown, "Lesson l1") })).toHaveFocus();
    expect(api.reorderLessons).toHaveBeenLastCalledWith("c1", "s1", ["l2", "l1", "l3"]);
    expect(screen.getByText("نُقل Lesson l1 إلى الموضع 2 من 3")).toBeInTheDocument();

    // At the end of the list its "down" is gone: the focus goes to the one that is left.
    await user.keyboard("{Enter}");
    expect(lessonNames()).toEqual(["Lesson l2", "Lesson l3", "Lesson l1"]);
    expect(screen.getByRole("button", { name: named(S.content.moveUp, "Lesson l1") })).toHaveFocus();
    await waitFor(() => expect(api.reorderLessons).toHaveBeenLastCalledWith("c1", "s1", ["l2", "l3", "l1"]));

    expect(name).toHaveValue("Not saved yet");
    expect(api.updateCourse).not.toHaveBeenCalled();
    expect(bar().getByRole("status")).toHaveTextContent(S.bar.unsaved);
  });

  it("puts the stored order back when a move was refused, and says so", async () => {
    vi.mocked(api.reorderLessons).mockRejectedValue(new Error("no"));
    const user = await open();
    const description = screen.getByLabelText(S.description);
    await user.type(description, " and more");

    await user.click(screen.getByRole("button", { name: named(S.content.moveUp, "Lesson l3") }));
    await waitFor(() => expect(lessonNames()).toEqual(["Lesson l1", "Lesson l2", "Lesson l3"]));
    expect(bar().getByRole("alert")).toHaveTextContent(C.alerts.failed);
    expect(description).toHaveValue("What it covers and more");
  });

  it("moves a lesson by dragging it, and only within its own section", async () => {
    serve(
      detailFixture({}, [
        { id: "s1", title: "Basics", position: 0, lessons: [lessonFixture("l1"), lessonFixture("l2")] },
        { id: "s2", title: "More", position: 1, lessons: [lessonFixture("l3"), lessonFixture("l4")] },
      ]),
    );
    await open();
    const row = (id: string) => screen.getAllByTestId("lesson-row").find((r) => r.textContent?.includes(`Lesson ${id}`))!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };

    fireEvent.dragStart(row("l1"), { dataTransfer });
    fireEvent.dragOver(row("l3"), { dataTransfer });
    fireEvent.drop(row("l3"), { dataTransfer });
    expect(api.reorderLessons).not.toHaveBeenCalled();

    fireEvent.dragOver(row("l2"), { dataTransfer });
    fireEvent.drop(row("l2"), { dataTransfer });
    await waitFor(() => expect(api.reorderLessons).toHaveBeenCalledWith("c1", "s1", ["l2", "l1"]));
  });

  it("moves a section by its button", async () => {
    serve(
      detailFixture({}, [
        { id: "s1", title: "Basics", position: 0, lessons: [lessonFixture("l1")] },
        { id: "s2", title: "More", position: 1, lessons: [] },
      ]),
    );
    vi.mocked(api.reorderSections).mockResolvedValue({ ok: true });
    const user = await open();
    await user.click(screen.getByRole("button", { name: named(S.content.moveUp, "More") }));
    expect(screen.getAllByTestId("course-section").map((s) => s.getAttribute("aria-label"))).toEqual(["More", "Basics"]);
    await waitFor(() => expect(api.reorderSections).toHaveBeenCalledWith("c1", ["s2", "s1"]));
  });
});

describe("the bar that stays", () => {
  it("saves what is on screen before it publishes it", async () => {
    const calls: string[] = [];
    vi.mocked(api.updateCourse).mockImplementation(async () => {
      calls.push("save");
      return { ok: true } as Awaited<ReturnType<typeof api.updateCourse>>;
    });
    vi.mocked(api.setCourseStatus).mockImplementation(async (_id, status) => {
      calls.push(status);
      server.course.status = status;
      return { ok: true, status };
    });
    const user = await open();
    await user.type(screen.getByLabelText(S.name), " 2");
    await user.click(bar().getByTestId("publish-course"));

    await waitFor(() => expect(calls).toEqual(["save", "PUBLISHED"]));
    expect(api.updateCourse).toHaveBeenCalledWith("c1", expect.objectContaining({ title: "Tajweed basics 2" }));
    expect(await bar().findByRole("button", { name: C.editor.unpublish })).toBeInTheDocument();
  });

  it("saves a price before the discount, from the field beside the price", async () => {
    const user = await open();
    const before = screen.getByLabelText(new RegExp(S.price.beforeLabel.split(" (")[0]!));
    await user.type(before, "900");
    await user.click(bar().getByTestId("save-course"));
    await waitFor(() => expect(api.updateCourse).toHaveBeenLastCalledWith("c1", expect.objectContaining({ compare_at_minor: 90_000 })));
  });

  it("does not publish what it could not save", async () => {
    vi.mocked(api.updateCourse).mockRejectedValue(new Error("no"));
    const user = await open();
    await user.type(screen.getByLabelText(S.name), " 2");
    await user.click(bar().getByTestId("publish-course"));

    expect(await bar().findByRole("alert")).toHaveTextContent(C.alerts.failed);
    expect(api.setCourseStatus).not.toHaveBeenCalled();
    expect(screen.getByLabelText(S.name)).toHaveValue("Tajweed basics 2");
  });

  it("gives the server's reason when the publish is refused", async () => {
    vi.mocked(api.setCourseStatus).mockRejectedValue(new api.ApiError(422, "no", { code: "course_not_purchasable" }));
    const user = await open();
    await user.click(bar().getByTestId("publish-course"));
    expect(await bar().findByRole("alert")).toHaveTextContent(C.alerts.notPurchasable);
  });

  it("asks before leaving with unsaved edits, and not otherwise", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(S.name), " 2");
    await user.click(screen.getByRole("button", { name: C.back }));
    expect(push).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole("dialog", { name: S.leave.title })).getByTestId("confirm-action"));
    expect(push).toHaveBeenCalledWith("/lms/courses");
  });
});

describe("the content", () => {
  it("makes the first section by itself when the first lesson is added", async () => {
    serve(detailFixture({ sale_blocker: "NO_LESSONS", available: false }, []));
    vi.mocked(api.addSection).mockImplementation(async (_id, title) => {
      server.sections = [{ id: "s9", title, position: 0, lessons: [] }];
      return { sectionId: "s9" };
    });
    vi.mocked(api.addLesson).mockResolvedValue({ lessonId: "l9" } as Awaited<ReturnType<typeof api.addLesson>>);
    const user = await open();

    await user.click(screen.getByTestId("add-first-lesson"));
    const dialog = within(await screen.findByRole("dialog", { name: C.lesson.add }));
    expect(api.addSection).toHaveBeenCalledWith("c1", S.content.firstSection);

    await user.type(dialog.getByLabelText(C.lesson.title), "Welcome");
    await user.click(dialog.getByRole("button", { name: C.lesson.types.TEXT }));
    await user.type(dialog.getByLabelText(C.lesson.body), "Hello");
    await user.click(dialog.getByTestId("save-lesson"));
    await waitFor(() =>
      expect(api.addLesson).toHaveBeenCalledWith("c1", { section_id: "s9", type: "TEXT", title: "Welcome", body: "Hello", is_preview: false }),
    );
    expect(await bar().findByText(C.alerts.lessonAdded)).toBeInTheDocument();
  });

  it("shows a failed video even in a long folded section, with the way to fix it", async () => {
    const many = (failed: boolean) =>
      Array.from({ length: 8 }, (_, i) => lessonFixture(`n${i}`, i === 7 && failed ? { type: "VIDEO_UPLOAD", media_status: "FAILED" } : {}));
    serve(detailFixture({}, [{ id: "s1", title: "Basics", position: 0, lessons: many(false) }]));
    const user = await open();
    expect(screen.getAllByTestId("lesson-row")).toHaveLength(6);
    await user.click(screen.getByRole("button", { name: S.content.showAll.replace("{count}", "8") }));
    expect(screen.getAllByTestId("lesson-row")).toHaveLength(8);

    cleanup();
    serve(detailFixture({}, [{ id: "s1", title: "Basics", position: 0, lessons: many(true) }]));
    await open();
    expect(screen.getAllByTestId("lesson-row")).toHaveLength(8);
    expect(screen.getByTestId("fix-video")).toBeInTheDocument();
  });

  it("keeps a processing video's row up to date without touching what is being typed", async () => {
    vi.useFakeTimers();
    try {
      const video = lessonFixture("l1", { type: "VIDEO_UPLOAD", media_status: "PROCESSING" });
      serve(detailFixture({}, [{ id: "s1", title: "Basics", position: 0, lessons: [video] }]));
      renderStudio(<StudioCourseEditor courseId="c1" />);
      await act(async () => vi.advanceTimersByTimeAsync(0));
      fireEvent.change(screen.getByLabelText(S.name), { target: { value: "Typing" } });

      server.sections[0]!.lessons[0]!.media_status = "READY";
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(screen.queryByText(C.editor.mediaProcessing)).toBeNull();
      expect(screen.getByLabelText(S.name)).toHaveValue("Typing");

      const reads = vi.mocked(api.getCourse).mock.calls.length;
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(api.getCourse).toHaveBeenCalledTimes(reads);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("reading the course", () => {
  it("offers another try when the read failed, and says 'not found' only when it was not found", async () => {
    vi.mocked(api.getCourse).mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    const view = renderStudio(<StudioCourseEditor courseId="c1" />);
    expect(await screen.findByTestId("course-failed")).toBeInTheDocument();
    expect(screen.queryByText(C.notFound)).toBeNull();
    await user.click(screen.getByRole("button", { name: S.retry }));
    expect(await screen.findByTestId("studio-course-editor")).toBeInTheDocument();
    view.unmount();

    vi.mocked(api.getCourse).mockRejectedValue(new api.ApiError(404, "gone", {}));
    renderStudio(<StudioCourseEditor courseId="c1" />);
    expect(await screen.findByText(C.notFound)).toBeInTheDocument();
  });

  it("is the same page with nothing to press for someone who may not manage courses", async () => {
    serve(detailFixture({ sale_blocker: "NO_PAYMENT_ROUTE", sells_online: false, code_enabled: false }));
    await open(["course.read"]);

    expect(screen.getByRole("heading", { level: 1, name: "Tajweed basics" })).toBeInTheDocument();
    expect(lessonNames()).toEqual(["Lesson l1", "Lesson l2", "Lesson l3"]);
    expect(screen.queryByTestId("save-bar")).toBeNull();
    expect(screen.queryByTestId("course-manage")).toBeNull();
    expect(screen.queryByTestId("course-missing")).toBeNull();
    expect(screen.queryByTestId("grip")).toBeNull();
    expect(screen.queryByTestId("pick-cover")).toBeNull();
    expect(screen.getByLabelText(S.name)).toBeDisabled();
    // Back is the only button on the page.
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([C.back]);
  });
});

describe("a lesson's questions", () => {
  const B = arMessages.studio.quizzes.builder;

  it("writes them in the studio's builder over the course, and reads the course again once saved", async () => {
    vi.mocked(api.ensureLessonQuestions).mockResolvedValue({ quizId: "made" });
    vi.mocked(api.saveQuiz).mockResolvedValue({ ok: true });
    const user = await open();
    await user.click(screen.getByRole("button", { name: named(S.content.options, "Lesson l1") }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: C.quiz.addQuestions }));
    await user.click(await screen.findByTestId("add-question"));
    await user.type(screen.getByLabelText(B.prompt), "سؤال؟");
    await user.selectOptions(screen.getByLabelText(B.type), "TRUE_FALSE");
    const reads = vi.mocked(api.getCourse).mock.calls.length;
    await user.click(screen.getByTestId("save-quiz"));

    await waitFor(() => expect(screen.queryByTestId("studio-quiz-builder")).toBeNull());
    expect(api.ensureLessonQuestions).toHaveBeenCalledWith("c1", "l1");
    expect(api.saveQuiz).toHaveBeenCalledWith("c1", "made", expect.objectContaining({ questions: [expect.objectContaining({ prompt: "سؤال؟" })] }));
    expect(vi.mocked(api.getCourse).mock.calls.length).toBeGreaterThan(reads);
  });

  it("opens an empty quiz lesson by its name, with no way to remove the quiz and leave the lesson bare", async () => {
    serve(
      detailFixture({}, [{ id: "s1", title: "Basics", position: 0, lessons: [lessonFixture("l1", { type: "QUIZ", quiz_id: "q1", title: "Final test" })] }]),
    );
    vi.mocked(api.getQuiz).mockResolvedValue({ quiz: { id: "q1", course_id: "c1", title: null, pass_mark: 60, max_attempts: null, ...NEW_QUIZ }, questions: [], draws: [] });
    const user = await open();
    await user.click(screen.getByRole("button", { name: C.quiz.build }));
    expect(await screen.findByRole("dialog", { name: "Final test" })).toBeInTheDocument();
    expect(await screen.findByTestId("add-question")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: C.quiz.removeAll })).toBeNull();
  });
});
