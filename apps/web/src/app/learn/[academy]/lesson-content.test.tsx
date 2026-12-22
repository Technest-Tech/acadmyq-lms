import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnApiError, type LearnLesson } from "@/lib/learn-api";
import { renderInSite } from "@/test/learn-site";
import arMessages from "../../../../messages/ar.json";
import enMessages from "../../../../messages/en.json";
import { LessonContent, playbackErrorKey } from "./lesson-content";

/**
 * The free preview before signing in (docs/lms/14 R4).
 *
 * The public course page opens a preview lesson for a visitor who has no account. An uploaded video
 * must then ask the visitor's preview route, never the enrolled player (which answers 401 to a
 * visitor) — and whatever the API refuses with has to reach the page in the site's language, not as
 * the API's raw English sentence.
 */

const api = vi.hoisted(() => ({
  learnPlayback: vi.fn(),
  learnPreviewPlayback: vi.fn(),
  learnQuiz: vi.fn(),
  learnSubmitQuiz: vi.fn(),
}));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

const AR = arMessages.learn;
const EN = enMessages.learn;

function lesson(patch: Partial<LearnLesson> = {}): LearnLesson {
  return {
    id: "lesson-1",
    title: "Welcome",
    type: "VIDEO_UPLOAD",
    is_preview: true,
    duration_seconds: 8,
    has_media: true,
    media_status: "READY",
    ...patch,
  };
}

const progressive = {
  url: "https://media.test/signed.mp4",
  kind: "VIDEO" as const,
  protocol: "progressive" as const,
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
});

describe("a preview lesson on the public course page", () => {
  it("asks the visitor's preview route, not the enrolled player", async () => {
    api.learnPreviewPlayback.mockResolvedValue(progressive);

    const { container } = renderIn(
      <LessonContent lesson={lesson()} academy="noor" previewOf="tajweed" />,
    );

    await waitFor(() =>
      expect(container.querySelector("video")).toHaveAttribute(
        "src",
        progressive.url,
      ),
    );
    expect(api.learnPreviewPlayback).toHaveBeenCalledWith(
      "noor",
      "tajweed",
      "lesson-1",
    );
    expect(api.learnPlayback).not.toHaveBeenCalled();
  });

  it("explains a refusal in Arabic, never with the API's English sentence", async () => {
    api.learnPreviewPlayback.mockRejectedValue(
      new LearnApiError(403, "This lesson is not a free preview.", {
        code: "not_a_preview",
      }),
    );

    renderIn(
      <LessonContent lesson={lesson()} academy="noor" previewOf="tajweed" />,
      "ar",
    );

    expect(await screen.findByText(AR.player.previewEnded)).toBeInTheDocument();
    expect(
      screen.queryByText("This lesson is not a free preview."),
    ).not.toBeInTheDocument();
  });

  it("says the video is still processing when the API answers not ready", async () => {
    api.learnPreviewPlayback.mockRejectedValue(
      new LearnApiError(409, "This preview is still processing.", {
        code: "preview_not_ready",
      }),
    );

    renderIn(
      <LessonContent lesson={lesson()} academy="noor" previewOf="tajweed" />,
    );

    expect(await screen.findByText(EN.player.processing)).toBeInTheDocument();
  });

  it("does not open the quiz, which needs an enrolled learner", () => {
    renderIn(
      <LessonContent
        lesson={lesson({ type: "QUIZ", has_media: undefined })}
        academy="noor"
        previewOf="tajweed"
      />,
      "ar",
    );

    expect(screen.getByText(AR.player.previewQuiz)).toBeInTheDocument();
    expect(api.learnQuiz).not.toHaveBeenCalled();
  });
});

describe("the enrolled player", () => {
  it("still asks the enrolment-gated route", async () => {
    api.learnPlayback.mockResolvedValue(progressive);

    const { container } = renderIn(
      <LessonContent lesson={lesson()} academy="noor" />,
    );

    await waitFor(() =>
      expect(container.querySelector("video")).toHaveAttribute(
        "src",
        progressive.url,
      ),
    );
    expect(api.learnPlayback).toHaveBeenCalledWith("noor", "lesson-1");
    expect(api.learnPreviewPlayback).not.toHaveBeenCalled();
  });

  it("translates a sign-in refusal instead of printing it", async () => {
    api.learnPlayback.mockRejectedValue(
      new LearnApiError(401, "Sign in to continue."),
    );

    renderIn(<LessonContent lesson={lesson()} academy="noor" />, "ar");

    expect(await screen.findByText(AR.player.signInNeeded)).toBeInTheDocument();
    expect(screen.queryByText("Sign in to continue.")).not.toBeInTheDocument();
  });
});

describe("a stream that stops answering", () => {
  const link = (n: number) => ({ ...progressive, url: `https://media.test/link-${n}.mp4` });

  function breakAt(video: HTMLVideoElement, at: number) {
    Object.defineProperty(video, "currentTime", { value: at, writable: true, configurable: true });
    fireEvent.error(video);
  }

  it("gets a new link and carries on from the same second", async () => {
    api.learnPlayback.mockResolvedValueOnce(link(1)).mockResolvedValueOnce(link(2));
    const { container } = renderIn(<LessonContent academy="mora" lesson={lesson()} startAt={20} />, "ar");
    const first = await waitFor(() => {
      const v = container.querySelector("video");
      expect(v).toHaveAttribute("src", link(1).url);
      return v!;
    });

    breakAt(first, 900);
    const second = await waitFor(() => {
      const v = container.querySelector("video");
      expect(v).toHaveAttribute("src", link(2).url);
      return v!;
    });
    Object.defineProperty(second, "duration", { value: 3900, configurable: true });
    fireEvent.loadedMetadata(second);
    expect(second.currentTime).toBe(900);
    expect(api.learnPlayback).toHaveBeenCalledTimes(2);
  });

  it("stops asking when the new link breaks at the same place, and leaves the next try to the learner", async () => {
    api.learnPlayback.mockResolvedValue(link(1));
    const { container } = renderIn(<LessonContent academy="mora" lesson={lesson()} />, "ar");
    breakAt(await waitFor(() => container.querySelector("video") ?? Promise.reject(new Error("no video"))), 900);
    await waitFor(() => expect(api.learnPlayback).toHaveBeenCalledTimes(2));
    breakAt(await waitFor(() => container.querySelector("video") ?? Promise.reject(new Error("no video"))), 900);

    expect(await screen.findByText(AR.errors.generic)).toBeInTheDocument();
    expect(api.learnPlayback).toHaveBeenCalledTimes(2);
  });
});

describe("an uploaded video that is not playable", () => {
  it("says a failed video is unavailable, not that it is still processing", () => {
    renderIn(
      <LessonContent
        lesson={lesson({ media_status: "FAILED" })}
        academy="noor"
      />,
      "ar",
    );

    expect(screen.getByText(AR.player.failed)).toBeInTheDocument();
    expect(screen.queryByText(AR.player.processing)).not.toBeInTheDocument();
    // Nothing to ask the API for: there is no file to play.
    expect(api.learnPlayback).not.toHaveBeenCalled();
  });

  it("still says processing while the video really is being processed", () => {
    renderIn(
      <LessonContent
        lesson={lesson({ media_status: "PROCESSING" })}
        academy="noor"
      />,
    );

    expect(screen.getByText(EN.player.processing)).toBeInTheDocument();
    expect(screen.queryByText(EN.player.failed)).not.toBeInTheDocument();
  });

  it("says the same when the video fails after the page was loaded", async () => {
    api.learnPlayback.mockRejectedValue(
      new LearnApiError(409, "This video is not available right now.", {
        code: "media_failed",
      }),
    );

    renderIn(<LessonContent lesson={lesson()} academy="noor" />, "ar");

    expect(await screen.findByText(AR.player.failed)).toBeInTheDocument();
    expect(
      screen.queryByText("This video is not available right now."),
    ).not.toBeInTheDocument();
  });

  it("does not promise the learner that anyone was told, or say why it failed", () => {
    for (const text of [AR.player.failed, EN.player.failed]) {
      expect(text).not.toMatch(/notified|been told|تم إبلاغ|أُبلغ|ffmpeg/i);
    }
  });
});

describe("playbackErrorKey", () => {
  const refusal = (status: number, code?: string) =>
    new LearnApiError(status, "raw english", code ? { code } : null);

  it("maps every refusal the two playback routes give to a message key", () => {
    expect(playbackErrorKey(refusal(401))).toBe("player.signInNeeded");
    expect(playbackErrorKey(refusal(403))).toBe("player.notEnrolled");
    expect(playbackErrorKey(refusal(403, "not_a_preview"))).toBe(
      "player.previewEnded",
    );
    expect(playbackErrorKey(refusal(409, "preview_not_ready"))).toBe(
      "player.processing",
    );
    expect(playbackErrorKey(refusal(409))).toBe("player.processing");
    expect(playbackErrorKey(refusal(409, "media_processing"))).toBe(
      "player.processing",
    );
    expect(playbackErrorKey(refusal(409, "media_failed"))).toBe("player.failed");
    expect(playbackErrorKey(refusal(409, "preview_failed"))).toBe(
      "player.failed",
    );
    expect(playbackErrorKey(refusal(404, "preview_not_found"))).toBe(
      "player.unavailable",
    );
    expect(playbackErrorKey(refusal(404, "preview_no_media"))).toBe(
      "player.unavailable",
    );
    expect(playbackErrorKey(refusal(429))).toBe("player.tooMany");
  });

  it("falls back to the generic message for anything else", () => {
    expect(playbackErrorKey(refusal(500))).toBe("errors.generic");
    expect(playbackErrorKey(new TypeError("Failed to fetch"))).toBe(
      "errors.generic",
    );
  });

  it("has every key it can return in both languages", () => {
    for (const messages of [AR, EN]) {
      expect(messages.player.signInNeeded).toBeTruthy();
      expect(messages.player.notEnrolled).toBeTruthy();
      expect(messages.player.previewEnded).toBeTruthy();
      expect(messages.player.processing).toBeTruthy();
      expect(messages.player.failed).toBeTruthy();
      expect(messages.player.unavailable).toBeTruthy();
      expect(messages.player.tooMany).toBeTruthy();
      expect(messages.player.previewQuiz).toBeTruthy();
      expect(messages.errors.generic).toBeTruthy();
    }
  });
});

/** `renderInSite`, but handing back the container for the `<video>` lookups. */
function renderIn(children: React.ReactNode, locale: "ar" | "en" = "en") {
  renderInSite(children, { locale });
  return { container: document.body };
}
