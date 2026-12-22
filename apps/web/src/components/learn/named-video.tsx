"use client";

import { Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { useLearnLook } from "@/components/learn/context";
import { PAINT, PlayerFrame } from "@/components/learn/player-frame";
import type { LearnWatching } from "@/lib/learn-api";

/** Safari's own doors out of the page, which the types do not know. */
type SafariVideo = HTMLVideoElement & {
  webkitExitFullscreen?: () => void;
  webkitPresentationMode?: string;
  webkitSetPresentationMode?: (mode: "inline") => void;
};

/**
 * An uploaded video with the learner's name over it.
 *
 * The browser's own controls cannot be used here: their full-screen button sends the bare video, and
 * on an iPhone opens the system's player, and either way the name stays behind. So the controls are
 * ours, the same as a YouTube lesson's, and full screen takes the whole frame. A window that would
 * lift the video out of the page (picture in picture) is closed again where the browser lets us.
 *
 * Without the name, a lesson plays in the browser's own player, as it always did.
 */
export function NamedVideo({
  ref,
  watching,
  ...media
}: { ref?: RefObject<HTMLVideoElement | null>; watching: LearnWatching } & Omit<
  ComponentProps<"video">,
  "ref" | "controls"
>) {
  const t = useTranslations("learn.player");
  const paint = PAINT[useLearnLook()];
  const own = useRef<HTMLVideoElement>(null);
  const video = ref ?? own;

  const [now, setNow] = useState({
    started: false,
    playing: false,
    waiting: false,
    current: 0,
    duration: 0,
    muted: false,
    rate: 1,
  });

  useEffect(() => {
    const el = video.current as SafariVideo | null;
    if (el === null) return;

    // One reader for every event: what is shown is what the element says, never a guess of ours.
    const read = () =>
      setNow((was) => ({
        started: was.started || !el.paused,
        playing: !el.paused && !el.ended,
        waiting: !el.paused && !el.ended && el.readyState < HTMLMediaElement.HAVE_FUTURE_DATA,
        current: el.currentTime,
        duration: Number.isFinite(el.duration) ? el.duration : 0,
        muted: el.muted,
        rate: el.playbackRate,
      }));
    const events = [
      "play", "pause", "ended", "playing", "waiting", "canplay", "loadedmetadata",
      "durationchange", "timeupdate", "seeked", "volumechange", "ratechange",
    ];
    const comeBack = () => el.webkitExitFullscreen?.();
    const noWindow = () => void document.exitPictureInPicture?.().catch(() => undefined);
    const inline = () => {
      if (el.webkitPresentationMode === "picture-in-picture") el.webkitSetPresentationMode?.("inline");
    };

    events.forEach((name) => el.addEventListener(name, read));
    el.addEventListener("webkitbeginfullscreen", comeBack);
    el.addEventListener("enterpictureinpicture", noWindow);
    el.addEventListener("webkitpresentationmodechanged", inline);
    read();
    return () => {
      events.forEach((name) => el.removeEventListener(name, read));
      el.removeEventListener("webkitbeginfullscreen", comeBack);
      el.removeEventListener("enterpictureinpicture", noWindow);
      el.removeEventListener("webkitpresentationmodechanged", inline);
    };
  }, [video]);

  const toggle = () => {
    const el = video.current;
    if (el === null) return;
    // A browser may refuse to start it; it stays paused, and the button is still there.
    if (el.paused) void Promise.resolve(el.play()).catch(() => undefined);
    else el.pause();
  };

  return (
    <PlayerFrame
      watching={watching}
      busy={now.waiting}
      transport={{
        ready: true,
        playing: now.playing,
        current: now.current,
        duration: now.duration,
        muted: now.muted,
        rate: now.rate,
        toggle,
        seekTo: (seconds) => {
          if (video.current) video.current.currentTime = seconds;
        },
        toggleMute: () => {
          if (video.current) video.current.muted = !video.current.muted;
        },
        changeRate: (rate) => {
          if (video.current) video.current.playbackRate = rate;
        },
      }}
      poster={
        now.started ? undefined : (
          <button
            type="button"
            onClick={toggle}
            aria-label={t("play")}
            className="absolute inset-0 z-20 flex size-full cursor-pointer items-center justify-center"
          >
            <span className={paint.poster}>
              <Play className={paint.posterIcon} aria-hidden />
            </span>
          </button>
        )
      }
    >
      <video
        ref={video}
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        className="absolute inset-0 size-full"
        {...media}
      />
    </PlayerFrame>
  );
}
