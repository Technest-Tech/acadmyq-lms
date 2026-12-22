"use client";

import { useEffect, useState } from "react";
import type { LearnWatching } from "@/lib/learn-api";

/** How long the name stays in one place. */
export const NAME_MOVES_MS = 12_000;

/** Anywhere but the strip along the bottom, where the controls are. In percent of the free space. */
const somewhere = () => ({ x: Math.round(Math.random() * 100), y: Math.round(Math.random() * 78) });

/**
 * The learner's name and number over the video, faint, in a new place every few seconds.
 *
 * It says whose copy a recording came from. It does not stop anyone recording, and no text of ours
 * says it does. It never takes a press: the player under it works as if it were not there.
 */
export function NameOverVideo({ watching }: { watching: LearnWatching }) {
  const [at, setAt] = useState({ x: 8, y: 12 });

  useEffect(() => {
    const timer = window.setInterval(() => setAt(somewhere()), NAME_MOVES_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div
      aria-hidden
      data-testid="name-over-video"
      className="@container pointer-events-none absolute inset-0 z-[15] overflow-hidden select-none"
    >
      <div
        // Moved back by the same share of its own size, it touches an edge and never crosses it.
        style={{ left: `${at.x}%`, top: `${at.y}%`, transform: `translate(-${at.x}%, -${at.y}%)` }}
        className="absolute max-w-[80%] text-center text-[clamp(0.6875rem,2.2cqw,1.375rem)] leading-[1.5] font-bold text-white/45 [text-shadow:0_0_3px_rgb(0_0_0/0.55)]"
      >
        <span dir="auto" className="block truncate">
          {watching.name}
        </span>
        <span dir="ltr" className="block truncate">
          {watching.contact}
        </span>
      </div>
    </div>
  );
}
