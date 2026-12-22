"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";

/**
 * Full screen for a player whose own drawing has to come along: its controls, and the learner's name.
 *
 * A video element sent to full screen by itself leaves everything drawn over it behind. So it is the
 * whole frame that goes. An iPhone has no full screen for anything but a bare video, which opens in
 * the system's player; there the frame is spread over the page instead (`filled`), and the learner
 * turns the phone.
 */
export function useFillScreen(frame: RefObject<HTMLElement | null>) {
  const [native, setNative] = useState(false);
  const [filled, setFilled] = useState(false);

  useEffect(() => {
    const onChange = () =>
      setNative(document.fullscreenElement !== null && document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [frame]);

  // Spread over the page, the page itself must not scroll behind it, and Escape is the way out.
  useEffect(() => {
    if (!filled) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFilled(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = before;
      document.removeEventListener("keydown", onKey);
    };
  }, [filled]);

  const toggle = useCallback(() => {
    const el = frame.current;
    if (el === null) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (filled) setFilled(false);
    // Missing on an iPhone, whatever the types say; refused where a page is not allowed it.
    else if (typeof el.requestFullscreen !== "function") setFilled(true);
    else void Promise.resolve(el.requestFullscreen()).catch(() => setFilled(true));
  }, [frame, filled]);

  return { full: native || filled, filled, toggle };
}
