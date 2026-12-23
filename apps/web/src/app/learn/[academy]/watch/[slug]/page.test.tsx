import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnApiError, type LearnLesson } from "@/lib/learn-api";
import { describeBothLooks, renderInSite, type LearnFixture } from "@/test/learn-site";
import arMessages from "../../../../../../messages/ar.json";
import WatchPage from "./page";

/** The lesson player: where it opens, what it saves, and what someone without the course sees. */

const api = vi.hoisted(() => ({
  learnPlayer: vi.fn(),
  learnSaveProgress: vi.fn(),
  learnCourse: vi.fn(),
  learnEnrollFree: vi.fn(),
  learnPlayback: vi.fn(),
  learnPreviewPlayback: vi.fn(),
  learnQuiz: vi.fn(),
  learnSubmitQuiz: vi.fn(),
}));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ academy: "noor", slug: "tajweed" }),
  usePathname: () => "/learn/noor/watch/tajweed",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const T = arMessages.learn;
const P = T.player;
const N = T.new.player;
const LEARNER = { id: "l1", full_name: "منى أحمد", email: "mona@example.com", phone: null };

const lesson = (n: number, patch: Partial<LearnLesson> = {}): LearnLesson => ({
  id: `l-${n}`,
  title: `درس رقم ${n}`,
  type: "TEXT",
  is_preview: false,
  duration_seconds: null,
  body: `نص الدرس ${n}`,
  ...patch,
});

const content = (lessons: LearnLesson[], done: number[] = [], course = {}) => ({
  course: { id: "c1", title: "التجويد للمبتدئين", slug: "tajweed", description: null, ...course },
  sections: [{ id: "s1", title: "البداية", lessons }],
  progress: Object.fromEntries(
    done.map((n) => [`l-${n}`, { status: "COMPLETED", position_seconds: 0, completed_at: null }]),
  ),
});

/** The public outline: titles for everyone, content only for a preview. */
const outline = (
  patch = {},
  lessons = [lesson(1, { is_preview: true }), lesson(2, { body: undefined })],
) => ({
  course: {
    id: "c1",
    title: "التجويد للمبتدئين",
    slug: "tajweed",
    cover_image_path: null,
    is_free: false,
    price_minor: 1000,
    currency: "EGP",
    sells_online: true,
    checkout_enabled: true,
    code_enabled: false,
    ...patch,
  },
  sections: [{ id: "s1", title: "البداية", lessons }],
});

const show = (fixture: LearnFixture = {}) =>
  renderInSite(<WatchPage />, {
    locale: "ar",
    ...fixture,
    value: { learner: LEARNER, ...fixture.value },
  });

const title = (n: number) => screen.findByRole("heading", { level: 1, name: `درس رقم ${n}` });

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.learnSaveProgress.mockResolvedValue({ ok: true, certificate: null });
  window.history.replaceState(null, "", "/learn/noor/watch/tajweed");
  window.localStorage.clear();
});

describeBothLooks("the player", () => {
  it("opens the first lesson not finished, and moves on with the address following", async () => {
    api.learnPlayer.mockResolvedValue(content([lesson(1), lesson(2), lesson(3)], [1]));
    show();
    await title(2);
    expect(screen.getByText("نص الدرس 2")).toBeInTheDocument();
    expect(screen.getByText(/الدرس 2 من 3/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${P.next}`) }));
    await title(3);
    expect(window.location.search).toBe("?lesson=l-3");
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${P.previous}`) }));
    await title(2);
  });

  it("opens the lesson the link names", async () => {
    window.history.replaceState(null, "", "/learn/noor/watch/tajweed?lesson=l-3");
    api.learnPlayer.mockResolvedValue(content([lesson(1), lesson(2), lesson(3)]));
    show();
    await title(3);
  });

  it("ticks a lesson off, saves it, and leads to the certificate when it was the last", async () => {
    api.learnPlayer.mockResolvedValue(content([lesson(1), lesson(2)], [1]));
    api.learnSaveProgress.mockResolvedValue({ ok: true, certificate: { serial: "C-1" } });
    show();
    await title(2);
    expect(screen.queryByRole("link", { name: /شهادتك/ })).not.toBeInTheDocument();

    // The lesson's own button, not the small ones in the list.
    const [mark] = screen
      .getAllByRole("button", { name: P.markComplete })
      .filter((button) => button.textContent === P.markComplete);
    fireEvent.click(mark!);

    expect(api.learnSaveProgress).toHaveBeenCalledWith("noor", "l-2", { completed: true });
    expect(await screen.findByRole("link", { name: /شهادتك/ })).toHaveAttribute(
      "href",
      "/learn/noor/certificate/tajweed",
    );
  });

  it("promises a finished learner only the certificate the course gives", async () => {
    const terms = { serial: null, offered: true, min_quiz_average: 80, quiz_average: 65 };
    const finished = (certificate: object) =>
      api.learnPlayer.mockResolvedValue({ ...content([lesson(1)], [1]), certificate });
    const note = P.certificateAverage.replace("{average}", "65").replace("{needed}", "80");

    finished(terms);
    show();
    await title(1);
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /شهادتك/ })).toBeNull();
    cleanup();

    finished({ ...terms, offered: false });
    show();
    await title(1);
    expect(screen.queryByText(note)).toBeNull();
    expect(screen.queryByRole("link", { name: /شهادتك/ })).toBeNull();
    cleanup();

    // Already issued: neither a higher average nor a switched-off course takes it back.
    finished({ ...terms, offered: false, serial: "C-1" });
    show();
    await title(1);
    expect(screen.getByRole("link", { name: /شهادتك/ })).toBeInTheDocument();
    cleanup();

    // Taken back by the trainer: not offered again.
    finished({ ...terms, quiz_average: 90, revoked: true });
    show();
    await title(1);
    expect(screen.queryByRole("link", { name: /شهادتك/ })).toBeNull();
    cleanup();

    // Given by hand, with lessons still left.
    api.learnPlayer.mockResolvedValue({ ...content([lesson(1), lesson(2)], [1]), certificate: { ...terms, serial: "C-1" } });
    show();
    expect(await screen.findByRole("link", { name: /شهادتك/ })).toBeInTheDocument();
  });

  it("never lets a quiz be ticked off by hand", async () => {
    api.learnPlayer.mockResolvedValue(content([lesson(1, { type: "QUIZ", body: undefined })]));
    api.learnQuiz.mockReturnValue(new Promise(() => {}));
    show();
    await title(1);
    for (const button of screen.queryAllByRole("button", { name: P.markComplete })) {
      expect(button).toBeDisabled();
    }
  });

  it("says a course has no lessons yet", async () => {
    api.learnPlayer.mockResolvedValue(content([]));
    show();
    expect(await screen.findByText(P.empty)).toBeInTheDocument();
  });

  it("tells a stopped account so, and offers no code", async () => {
    api.learnPlayer.mockRejectedValue(new LearnApiError(403, "x", { code: "account_blocked" }));
    show();
    expect(await screen.findByText(T.errors.accountBlocked)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: T.course.enroll })).not.toBeInTheDocument();
    expect(api.learnCourse).not.toHaveBeenCalled();
  });

  it("lets a signed-in learner join a free course from here", async () => {
    api.learnPlayer.mockRejectedValueOnce(new LearnApiError(403, "x", { code: "not_enrolled" }));
    api.learnPlayer.mockResolvedValue(content([lesson(1)]));
    api.learnCourse.mockResolvedValue(outline({ is_free: true, price_minor: 0 }));
    api.learnEnrollFree.mockResolvedValue({ ok: true });
    show();

    fireEvent.click(await screen.findByRole("button", { name: T.course.enrollFree }));
    await waitFor(() => expect(api.learnEnrollFree).toHaveBeenCalledWith("noor", "tajweed"));
    expect(await screen.findByText("نص الدرس 1")).toBeInTheDocument();
  });

  it("asks for a code only where a code is the way in", async () => {
    api.learnPlayer.mockRejectedValue(new LearnApiError(403, "x", { code: "not_enrolled" }));
    api.learnCourse.mockResolvedValue(
      outline({ sells_online: false, checkout_enabled: false, code_enabled: true }),
    );
    const openRedeem = vi.fn();
    show({ value: { openRedeem } });
    fireEvent.click(await screen.findByRole("button", { name: T.course.enroll }));
    expect(openRedeem).toHaveBeenCalled();
  });
});

describe("the player, what the new look adds", () => {
  const showNew = (value: LearnFixture["value"] = {}) => show({ value: { look: "new", ...value } });
  const list = () => screen.getByRole("complementary", { name: P.contents });

  it("plays the free lesson to a visitor, names the locked ones, and leads to the course page", async () => {
    api.learnPlayer.mockRejectedValue(new LearnApiError(401, "x"));
    api.learnCourse.mockResolvedValue(outline());
    const openAuth = vi.fn();
    showNew({ learner: null, openAuth });

    await title(1);
    expect(screen.getByText("نص الدرس 1")).toBeInTheDocument();
    expect(screen.getByText(N.previewOnly)).toBeInTheDocument();
    expect(within(list()).getByRole("button", { name: /درس رقم 1/ })).toBeInTheDocument();
    expect(within(list()).queryByRole("button", { name: /درس رقم 2/ })).not.toBeInTheDocument();
    expect(within(list()).getByText(N.lockedLesson)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: P.openCoursePage })).toHaveAttribute(
      "href",
      "/learn/noor/c/tajweed",
    );
    fireEvent.click(screen.getByRole("button", { name: N.haveCourse }));
    expect(openAuth).toHaveBeenCalledWith("login");
    // Nothing of a visitor is saved.
    expect(api.learnSaveProgress).not.toHaveBeenCalled();
  });

  it("says why nothing opens on a site that takes nothing new", async () => {
    api.learnPlayer.mockRejectedValue(new LearnApiError(401, "x"));
    api.learnCourse.mockResolvedValue(outline({ available: false, sells_online: false }));
    showNew({ learner: null, lapsed: true });
    expect(await screen.findByText(T.lapsed.banner)).toBeInTheDocument();
  });

  it("still answers when the course is no longer on the site", async () => {
    api.learnPlayer.mockRejectedValue(new LearnApiError(403, "x", { code: "not_enrolled" }));
    api.learnCourse.mockRejectedValue(new LearnApiError(404, "x"));
    showNew();
    expect(await screen.findByText(T.errors.notEnrolled)).toBeInTheDocument();
  });

  it("can be tried again after a dropped connection", async () => {
    api.learnPlayer.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.learnPlayer.mockResolvedValue(content([lesson(1)]));
    showNew();
    expect(await screen.findByText(T.errors.network)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: T.new.retry }));
    await title(1);
  });

  it("goes back to the library from a course taken off the site", async () => {
    api.learnPlayer.mockResolvedValue(content([lesson(1)], [], { on_site: false }));
    showNew();
    await title(1);
    expect(screen.getByRole("link", { name: "التجويد للمبتدئين" })).toHaveAttribute(
      "href",
      "/learn/noor/me",
    );
  });

  it("draws no list for one lesson, and every lesson of eighty", async () => {
    api.learnPlayer.mockResolvedValueOnce(content([lesson(1)]));
    showNew();
    await title(1);
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();

    const many = Array.from({ length: 80 }, (_, i) => lesson(i + 1));
    api.learnPlayer.mockResolvedValue(content(many));
    showNew();
    expect(within(await screen.findByRole("complementary")).getAllByRole("listitem")).toHaveLength(
      80,
    );
  });

  it("says a video failed without promising it will come back", async () => {
    api.learnPlayer.mockResolvedValue(
      content([
        lesson(1, {
          type: "VIDEO_UPLOAD",
          body: undefined,
          has_media: true,
          media_status: "FAILED",
        }),
      ]),
    );
    showNew();
    expect(await screen.findByText(P.failed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: T.new.retry })).not.toBeInTheDocument();
  });

  it("asks for the video again when the connection dropped", async () => {
    api.learnPlayer.mockResolvedValue(
      content([
        lesson(1, {
          type: "VIDEO_UPLOAD",
          body: undefined,
          has_media: true,
          media_status: "READY",
        }),
      ]),
    );
    api.learnPlayback.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.learnPlayback.mockResolvedValue({
      url: "https://media.test/v.mp4",
      kind: "VIDEO",
      protocol: "progressive",
    });
    showNew();
    fireEvent.click(await screen.findByRole("button", { name: T.new.retry }));
    await waitFor(() => expect(document.querySelector("video")).toHaveAttribute("src"));
  });

  it("keeps a passed quiz's result on the page", async () => {
    api.learnPlayer.mockResolvedValue(
      content([lesson(1, { type: "QUIZ", body: undefined }), lesson(2)]),
    );
    api.learnQuiz.mockResolvedValue({
      quiz: {
        id: "q",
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
      },
      attempts: [],
      attempt: {
        id: "try",
        started_at: "2026-12-22T10:00:00Z",
        expires_at: null,
        seconds_left: null,
        questions: [
          {
            id: "q1",
            prompt: "سؤال",
            type: "SINGLE",
            points: 1,
            options: [{ id: "a", text: "نعم" }],
          },
        ],
        answers: {},
      },
    });
    api.learnSubmitQuiz.mockResolvedValue({
      attempt_id: "try",
      score: 100,
      passed: true,
      attempts_used: 1,
      attempts_left: null,
      max_attempts: null,
      can_start: true,
      certificate: null,
    });
    showNew();
    fireEvent.click(await screen.findByLabelText("نعم"));
    fireEvent.click(screen.getByRole("button", { name: T.quiz.submit }));

    expect(await screen.findByText(T.new.quiz.passed)).toBeInTheDocument();
    expect(api.learnPlayer).toHaveBeenCalledTimes(1);
    expect(within(list()).getByText(P.completed)).toBeInTheDocument();
  });
});
