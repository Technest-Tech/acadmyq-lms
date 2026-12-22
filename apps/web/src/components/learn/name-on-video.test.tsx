import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LessonContent } from "@/app/learn/[academy]/lesson-content";
import { NAME_MOVES_MS } from "@/components/learn/name-over-video";
import type { LearnLesson } from "@/lib/learn-api";
import { describeBothLooks, renderInSite } from "@/test/learn-site";
import enMessages from "../../../messages/en.json";

/**
 * The learner's name over the video (docs/lms/v1 V1-10).
 *
 * What these defend: the name is there whenever the picture is, full screen included, so the
 * browser's own controls (whose full screen leaves it behind) are gone while it shows; it never
 * takes a press; and a lesson without it plays exactly as before.
 */

const api = vi.hoisted(() => ({ learnPlayback: vi.fn() }));
vi.mock("@/lib/learn-api", async (original) => ({
  ...(await original<typeof import("@/lib/learn-api")>()),
  ...api,
}));

const P = enMessages.learn.player;
const mona = { name: "Mona Adel", contact: "+201001234567" };
const video: LearnLesson = {
  id: "lesson-1",
  title: "Light",
  type: "VIDEO_UPLOAD",
  is_preview: false,
  duration_seconds: 60,
  has_media: true,
  media_status: "READY",
};

async function play(watching: typeof mona | null, lesson = video, kind = "VIDEO") {
  api.learnPlayback.mockResolvedValue({ url: "https://media.test/a.mp4", kind, protocol: "progressive" });
  renderInSite(<LessonContent lesson={lesson} academy="noor" watching={watching} />);
  return waitFor(() => {
    const el = document.querySelector<HTMLMediaElement>("video, audio");
    expect(el).not.toBeNull();
    return el!;
  });
}

let paused = true;
beforeEach(() => {
  paused = true;
  const media = HTMLMediaElement.prototype;
  vi.spyOn(media, "paused", "get").mockImplementation(() => paused);
  vi.spyOn(media, "readyState", "get").mockReturnValue(4);
  vi.spyOn(media, "duration", "get").mockReturnValue(60);
  vi.spyOn(media, "play").mockImplementation(async function (this: HTMLMediaElement) {
    paused = false;
    this.dispatchEvent(new Event("play"));
  });
  vi.spyOn(media, "pause").mockImplementation(function (this: HTMLMediaElement) {
    paused = true;
    this.dispatchEvent(new Event("pause"));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describeBothLooks("the learner's name over the video", () => {
  it("leaves a lesson without it in the browser's own player", async () => {
    const el = await play(null);

    expect(el).toHaveAttribute("controls");
    expect(screen.queryByTestId("name-over-video")).toBeNull();
  });

  it("shows the name and number once the lesson starts, with our controls and not the browser's", async () => {
    const el = await play(mona);
    expect(el).not.toHaveAttribute("controls");

    fireEvent.click(screen.getByRole("button", { name: P.play }));

    const layer = await screen.findByTestId("name-over-video");
    expect(layer).toHaveTextContent("Mona Adel");
    expect(layer).toHaveTextContent("+201001234567");
    // It never takes a press: the player's own surface is what the finger reaches.
    expect(layer).toHaveClass("pointer-events-none");
    expect(screen.getByRole("button", { name: P.pause })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: P.seek })).toHaveAttribute("aria-valuemax", "60");
  });

  it("moves every few seconds", async () => {
    await play(mona);
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    fireEvent.click(screen.getByRole("button", { name: P.play }));
    const name = screen.getByTestId("name-over-video").firstElementChild as HTMLElement;
    expect(name.style.left).toBe("8%");

    act(() => void vi.advanceTimersByTime(NAME_MOVES_MS));

    expect(name.style.left).toBe("50%");
    expect(name.style.top).toBe("39%");
  });

  it("fills the page with the name still on it where full screen would leave it behind", async () => {
    // As on an iPhone: only a bare video can go full screen there.
    expect(typeof document.createElement("div").requestFullscreen).toBe("undefined");
    const el = await play(mona);
    fireEvent.click(screen.getByRole("button", { name: P.play }));

    fireEvent.click(await screen.findByRole("button", { name: P.fullscreen }));

    const frame = screen.getByTestId("name-over-video").parentElement!;
    expect(frame).toHaveClass("fixed", "inset-0");
    expect(frame).toContainElement(el as HTMLElement);
    expect(document.documentElement.style.overflow).toBe("hidden");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(frame).not.toHaveClass("fixed");
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("sends the whole frame, not the video, where the browser has full screen", async () => {
    const sent: Element[] = [];
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      value: async function (this: Element) {
        sent.push(this);
      },
    });
    await play(mona);
    fireEvent.click(screen.getByRole("button", { name: P.play }));
    fireEvent.click(await screen.findByRole("button", { name: P.fullscreen }));

    expect(sent).toEqual([screen.getByTestId("name-over-video").parentElement]);
    Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  });

  it("is not drawn on a lesson that is only sound", async () => {
    const el = await play(mona, { ...video, type: "AUDIO" }, "AUDIO");

    expect(el.tagName).toBe("AUDIO");
    expect(el).toHaveAttribute("controls");
    expect(screen.queryByTestId("name-over-video")).toBeNull();
  });
});
