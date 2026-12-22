"use client";

import { Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LessonPlaybackProps } from "@/app/learn/[academy]/lesson-content";
import { useLearnLook } from "@/components/learn/context";
import { PAINT, PlayerFrame, type Transport } from "@/components/learn/player-frame";

/**
 * An unbranded player for a YouTube-hosted lesson (docs/lms/04).
 *
 * A plain `/embed/` iframe puts YouTube's chrome inside a paid course: the channel name and video
 * title over the top, a "Watch on YouTube" button on pause, the logo in the control bar, and
 * related-video end screens — all of them links out of a lesson the learner paid for, and all of
 * them draggable straight into a new tab. This renders the same video with none of that:
 *
 *  1. Playback goes through the IFrame API with YouTube's own UI off — `controls: 0`, `rel: 0`,
 *     `modestbranding: 1`, `iv_load_policy: 3`, `disablekb: 1`, `fs: 0`.
 *  2. The iframe gets `pointer-events: none` the moment it is ready, and a transparent shield sits
 *     over it. Between them the mouse never reaches YouTube's surface, so nothing inside the frame
 *     can be clicked, dragged or right-clicked — not even the parts the player vars don't remove.
 *  3. Everything the learner can actually operate — play/pause, seek, speed, mute, fullscreen — is
 *     ours, in player-frame.tsx.
 *
 * The API is loaded on first play, not on mount: a course page with twenty lessons should not pull
 * YouTube's script (or hand YouTube twenty impressions) before anyone presses play.
 *
 * It honours the same {@link LessonPlaybackProps} contract as the uploaded-media players, so a
 * YouTube lesson finally records a resume point and completes itself like every other lesson type.
 */

// ── the IFrame API, typed just enough ────────────────────────────────────────

interface YtPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  setPlaybackRate(rate: number): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getIframe(): HTMLIFrameElement;
  destroy(): void;
}

interface YtNamespace {
  Player: new (
    el: HTMLElement | string,
    options: {
      videoId: string;
      host?: string;
      playerVars?: Record<string, number | string>;
      events?: {
        onReady?: (e: { target: YtPlayer }) => void;
        onStateChange?: (e: { data: number; target: YtPlayer }) => void;
      };
    },
  ) => YtPlayer;
  PlayerState: { PLAYING: number; PAUSED: number; ENDED: number };
}

declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
    __ytApiPromise?: Promise<YtNamespace>;
  }
}

/**
 * Load `iframe_api` once per document. YouTube calls exactly one global callback, so concurrent
 * players must share a single promise rather than each installing their own hook — the second would
 * overwrite the first and that player would wait forever.
 */
function loadYouTubeApi(): Promise<YtNamespace> {
  if (window.__ytApiPromise) return window.__ytApiPromise;

  window.__ytApiPromise = new Promise<YtNamespace>((resolve) => {
    if (window.YT?.Player) {
      resolve(window.YT);
      return;
    }
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  });

  return window.__ytApiPromise;
}

// ── component ────────────────────────────────────────────────────────────────

export function YoutubePlayer({
  videoId,
  title,
  startAt,
  autoPlay,
  onTime,
  onEnded,
  watching,
}: { videoId: string; title: string } & LessonPlaybackProps) {
  const t = useTranslations("learn.player");
  const paint = PAINT[useLearnLook()];

  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YtPlayer | null>(null);
  const tickRef = useRef<number | null>(null);
  const lastReport = useRef(0);
  // Callbacks come from a parent that re-renders on every tick; holding them in refs keeps the
  // polling effect from tearing the player down and rebuilding it mid-lesson.
  const onTimeRef = useRef(onTime);
  const onEndedRef = useRef(onEnded);
  const startAtRef = useRef(startAt);

  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    onTimeRef.current = onTime;
    onEndedRef.current = onEnded;
    startAtRef.current = startAt;
  }, [onTime, onEnded, startAt]);

  // A new lesson reuses this component: reset to the poster so the previous video can't keep
  // playing under the new lesson's title.
  useEffect(() => {
    setStarted(false);
    setReady(false);
    setPlaying(false);
    setCurrent(0);
    setDuration(0);
    lastReport.current = 0;
  }, [videoId]);

  const start = useCallback(() => setStarted(true), []);

  useEffect(() => {
    if (autoPlay) setStarted(true);
  }, [autoPlay, videoId]);

  // Build the player once the learner has asked for it.
  useEffect(() => {
    if (!started) return;

    let cancelled = false;

    void loadYouTubeApi().then((YT) => {
      if (cancelled || !mountRef.current) return;

      playerRef.current = new YT.Player(mountRef.current, {
        videoId,
        // The no-cookie host keeps YouTube from writing tracking cookies for a learner who never
        // chose to visit YouTube.
        host: "https://www.youtube-nocookie.com",
        playerVars: {
          autoplay: 1,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          disablekb: 1,
          fs: 0,
          playsinline: 1,
          iv_load_policy: 3,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            // Belt and braces with the shield: even if the overlay is removed in devtools, the
            // frame itself refuses the mouse, so no YouTube link is reachable.
            e.target.getIframe().style.pointerEvents = "none";

            const total = e.target.getDuration();
            setDuration(total);
            setMuted(e.target.isMuted());

            // Same resume rule as the uploaded players: landing in the last few seconds would just
            // replay the outro, so start over instead.
            const resume = startAtRef.current ?? 0;
            if (resume > 5 && resume < total - 10) {
              e.target.seekTo(resume, true);
            }
            e.target.playVideo();
            setReady(true);
          },
          onStateChange: (e) => {
            if (cancelled) return;
            setPlaying(e.data === YT.PlayerState.PLAYING);
            if (e.data === YT.PlayerState.ENDED) onEndedRef.current?.();
          },
        },
      });
    });

    return () => {
      cancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [started, videoId]);

  // Poll for position: the IFrame API has no timeupdate event. 250ms keeps the scrubber smooth;
  // the parent still only hears about it every ~10s, matching the uploaded-media cadence.
  useEffect(() => {
    if (!ready) return;

    tickRef.current = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;

      const at = player.getCurrentTime();
      const total = player.getDuration() || 0;
      setCurrent(at);
      if (total) setDuration(total);

      if (total && Math.abs(at - lastReport.current) >= 10) {
        lastReport.current = at;
        onTimeRef.current?.(at, total);
      }
    }, 250);

    return () => {
      if (tickRef.current !== null) window.clearInterval(tickRef.current);
      tickRef.current = null;
    };
  }, [ready]);

  const toggle = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    if (playing) player.pauseVideo();
    else player.playVideo();
  }, [playing]);

  const seekTo = useCallback((seconds: number) => {
    const player = playerRef.current;
    if (!player) return;
    player.seekTo(seconds, true);
    setCurrent(seconds);
  }, []);

  const toggleMute = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    if (player.isMuted()) {
      player.unMute();
      setMuted(false);
    } else {
      player.mute();
      setMuted(true);
    }
  }, []);

  const changeRate = useCallback((next: number) => {
    setRate(next);
    playerRef.current?.setPlaybackRate(next);
  }, []);

  const transport: Transport = {
    ready,
    playing,
    current,
    duration,
    muted,
    rate,
    toggle,
    seekTo,
    toggleMute,
    changeRate,
  };

  return (
    <PlayerFrame
      transport={transport}
      watching={watching}
      busy={!ready}
      poster={
        /* Also the reason nothing loads from YouTube until someone presses play. */
        started ? undefined : (
          <button
            type="button"
            onClick={start}
            aria-label={t("play")}
            className="absolute inset-0 size-full cursor-pointer"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
              alt={title}
              draggable={false}
              className="size-full object-cover"
            />
            <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition-colors hover:bg-black/15">
              <span className={paint.poster}>
                <Play
                  className={paint.posterIcon}
                  aria-hidden
                />
              </span>
            </span>
          </button>
        )
      }
    >
      {started && (
        <div className="absolute inset-0 size-full">
          <div ref={mountRef} className="size-full" />
        </div>
      )}
    </PlayerFrame>
  );
}
