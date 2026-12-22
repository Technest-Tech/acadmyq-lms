"use client";

import { Loader2, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useLearnLook } from "@/components/learn/context";
import { NameOverVideo } from "@/components/learn/name-over-video";
import { useFillScreen } from "@/components/learn/use-fill-screen";
import type { LearnWatching } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/**
 * Our own player around someone else's picture: the YouTube lesson (youtube-player.tsx), and the
 * uploaded video when the learner's name is drawn over it (named-video.tsx). What plays is the
 * child; everything the learner operates is here, and so is the name, so that full screen takes all
 * of it along.
 */

/** What the frame needs from whatever is playing. */
export interface Transport {
  ready: boolean;
  playing: boolean;
  current: number;
  duration: number;
  muted: boolean;
  rate: number;
  toggle: () => void;
  seekTo: (seconds: number) => void;
  toggleMute: () => void;
  changeRate: (rate: number) => void;
}

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** m:ss, or h:mm:ss once a lesson runs past an hour. */
function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number) => n.toString().padStart(2, "0");

  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// ── the two looks ────────────────────────────────────────────────────────────

/**
 * Classes only: what the player does is the same in both. The new look's controls are 40px targets
 * in white, because a trainer's colour can be anything and these sit on black.
 */
export const PAINT = {
  classic: {
    frame:
      "group relative aspect-video w-full overflow-hidden rounded-xl bg-black select-none",
    poster:
      "bg-primary flex size-16 items-center justify-center rounded-full shadow-xl transition-transform hover:scale-105",
    posterIcon: "size-7 translate-x-0.5 fill-white text-white",
    button: "shrink-0 transition-transform hover:scale-110",
    mute: "hidden shrink-0 transition-transform hover:scale-110 sm:block",
    bar: "group/bar relative h-1.5 flex-1 cursor-pointer rounded-full bg-white/30",
    played: "bg-primary absolute inset-y-0 left-0 rounded-full",
    thumb:
      "bg-primary absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0 transition-opacity group-hover/bar:opacity-100",
    rate: "rounded px-1.5 py-0.5 text-xs font-bold tabular-nums transition-colors hover:bg-white/20",
    rateOption:
      "block w-full px-3 py-1.5 text-right font-semibold tabular-nums transition-colors hover:bg-white/10",
    ratePicked: "text-primary",
  },
  new: {
    frame:
      "learn-focus learn-on-photo group relative aspect-video w-full overflow-hidden rounded-xl bg-black select-none",
    poster:
      "bg-learn-brand text-learn-on-brand flex size-18 items-center justify-center rounded-full transition-transform hover:scale-105",
    posterIcon: "size-8 translate-x-0.5 fill-current",
    button:
      "learn-focus learn-on-photo flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/20",
    mute: "learn-focus learn-on-photo hidden size-10 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/20 sm:flex",
    // The bar is thin to look at and 40px to press.
    bar: "group/bar relative h-1.5 flex-1 cursor-pointer rounded-full bg-white/35 before:absolute before:inset-x-0 before:-inset-y-4",
    played: "absolute inset-y-0 left-0 rounded-full bg-white",
    thumb:
      "absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white",
    rate: "learn-focus learn-on-photo flex h-10 min-w-10 items-center justify-center rounded-lg px-1.5 text-sm font-bold tabular-nums transition-colors hover:bg-white/20",
    rateOption:
      "block w-full px-3 py-2.5 text-right font-semibold tabular-nums transition-colors hover:bg-white/10",
    ratePicked: "bg-white/20 text-white",
  },
} as const;

// ── component ────────────────────────────────────────────────────────────────

export function PlayerFrame({
  transport,
  watching,
  poster,
  busy = false,
  children,
}: {
  transport: Transport;
  /** Whose name to draw over the picture; null draws none. */
  watching?: LearnWatching | null;
  /** Shown over everything, and instead of the controls, until the learner starts the lesson. */
  poster?: ReactNode;
  /** Started, and waiting for the picture. */
  busy?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations("learn.player");
  const paint = PAINT[useLearnLook()];
  const { ready, playing, current, duration, muted, rate, toggle, seekTo, toggleMute } = transport;

  const containerRef = useRef<HTMLDivElement>(null);
  const [ratesOpen, setRatesOpen] = useState(false);
  const { full: fullscreen, filled, toggle: toggleFullscreen } = useFillScreen(containerRef);

  const changeRate = (next: number) => {
    setRatesOpen(false);
    transport.changeRate(next);
  };

  const seekFromEvent = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!duration) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.min(
        Math.max((e.clientX - rect.left) / rect.width, 0),
        1,
      );
      seekTo(ratio * duration);
    },
    [duration, seekTo],
  );

  // Our own keyboard shortcuts: YouTube's are off, and a bare video has none. Scoped to the focused
  // player, so they never steal keys from the notes field beside it.
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!ready) return;
      if (e.key === " " || e.key === "k") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekTo(Math.min(current + 5, duration));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekTo(Math.max(current - 5, 0));
      } else if (e.key === "m") {
        e.preventDefault();
        toggleMute();
      } else if (e.key === "f") {
        e.preventDefault();
        toggleFullscreen();
      }
    },
    [ready, current, duration, toggle, seekTo, toggleMute, toggleFullscreen],
  );

  const progress = duration ? (current / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      className={cn(
        paint.frame,
        filled && "fixed inset-0 z-[90] aspect-auto h-dvh w-screen rounded-none",
      )}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
      tabIndex={0}
    >
      {children}
      {poster ?? (
        <>
          {/* The shield. Nothing below it is clickable, which is the whole point. */}
          <div
            className="absolute inset-0 z-10"
            onClick={toggle}
            onDoubleClick={toggleFullscreen}
            onDragStart={(e) => e.preventDefault()}
            onContextMenu={(e) => e.preventDefault()}
          />

          {busy && (
            <span className="absolute inset-0 z-20 flex items-center justify-center text-white">
              <Loader2
                className="size-8 animate-spin"
                aria-label={t("loading")}
              />
            </span>
          )}

          {watching && <NameOverVideo watching={watching} />}

          {/* Controls are LTR even in Arabic: a timeline runs with the video, not with the script. */}
          <div
            dir="ltr"
            className={cn(
              "absolute inset-x-0 bottom-0 z-20 flex items-center gap-2 bg-gradient-to-t from-black/85 to-transparent px-3 pt-10 pb-2.5 text-white transition-opacity sm:gap-3 sm:px-4",
              playing
                ? "opacity-0 group-hover:opacity-100 group-focus:opacity-100"
                : "opacity-100",
            )}
          >
            <button
              type="button"
              onClick={toggle}
              aria-label={playing ? t("pause") : t("play")}
              className={paint.button}
            >
              {playing ? (
                <Pause className="size-6 fill-white" aria-hidden />
              ) : (
                <Play className="size-6 fill-white" aria-hidden />
              )}
            </button>

            <div
              role="slider"
              tabIndex={-1}
              aria-label={t("seek")}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(current)}
              onClick={seekFromEvent}
              className={paint.bar}
            >
              <div
                className={paint.played}
                style={{ width: `${progress}%` }}
              />
              <span
                className={paint.thumb}
                style={{ left: `${progress}%` }}
                aria-hidden
              />
            </div>

            <span className="shrink-0 text-xs font-medium tabular-nums">
              {formatTime(current)} / {formatTime(duration)}
            </span>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? t("unmute") : t("mute")}
              className={paint.mute}
            >
              {muted ? (
                <VolumeX className="size-5" aria-hidden />
              ) : (
                <Volume2 className="size-5" aria-hidden />
              )}
            </button>

            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setRatesOpen((v) => !v)}
                aria-label={t("speed")}
                className={paint.rate}
              >
                {rate}×
              </button>
              {ratesOpen && (
                <>
                  <button
                    type="button"
                    className="fixed inset-0 z-10 cursor-default"
                    aria-hidden
                    tabIndex={-1}
                    onClick={() => setRatesOpen(false)}
                  />
                  <div className="absolute right-0 bottom-full z-20 mb-2 w-20 overflow-hidden rounded-lg bg-neutral-900/95 py-1 text-xs shadow-xl ring-1 ring-white/10">
                    {RATES.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => changeRate(r)}
                        className={cn(
                          paint.rateOption,
                          r === rate ? paint.ratePicked : "text-white",
                        )}
                      >
                        {r}×
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? t("exitFullscreen") : t("fullscreen")}
              className={paint.button}
            >
              {fullscreen ? (
                <Minimize className="size-5" aria-hidden />
              ) : (
                <Maximize className="size-5" aria-hidden />
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
