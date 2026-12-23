"use client";

import { type ReactNode, useEffect, useRef } from "react";

/** The design's distance between two phones, before the phone screen's own scale (`--s`, `--z`). */
const STEP = 322;
/** How fast the wheel turns by itself, in pixels on the screen per second, to the right. */
const DRIFT = 28;
/** A throw loses its speed in about a second; this is what is left of it after 1 ms. */
const FRICTION = 0.995;
/** The fastest throw, in pixels per ms. */
const MAX_THROW = 2.4;

/** The fewest phones on the wheel, so that one never appears or leaves inside the window. */
const LEAST = 10;

/** How many phones the wheel holds: whole rounds of the set, so its order never breaks. */
export const ringSize = (kinds: number) => Math.ceil(LEAST / kinds) * kinds;

/** A phone's place on the wheel, from -n/2 to n/2, where 0 is the middle of the page. */
export const slotOf = (index: number, turned: number, n: number) => {
  const k = (((index + turned) % n) + n) % n;
  return k >= n / 2 ? k - n : k;
};

/**
 * Where a phone stands `k` places from the middle. The curve passes through the approved
 * design's own heights and leans: 30px down and 7.5° at one place, 100px down and 15° at two.
 * The places are evenly apart, which a steady turn needs, so the second sits 20px further out
 * than in the still drawing.
 */
export function place(k: number, stretch = 1) {
  const y = 159.7 * (Math.sqrt(1 + 0.411 * k * k) - 1);
  return `translateX(calc(-50% + ${(k * STEP * stretch).toFixed(2)}px * var(--s, 1) * var(--fan-open, 1))) translateY(calc(${y.toFixed(2)}px + var(--fan-rise, 0px))) rotate(${(k * 7.5).toFixed(3)}deg)`;
}

/**
 * The phones under the hero, on a wide wheel that turns slowly and can be dragged or thrown.
 *
 * It is drawn at rest by the server, so it is there before any script. It stops while it is off
 * the screen, and for a visitor who asked their device for less motion it stays still until
 * they drag it.
 */
export function FanWheel({
  phones,
  label,
}: {
  /** The set, from the middle of the page towards the right, then round to the left. */
  phones: ReactNode[];
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const n = ringSize(phones.length);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const cards = [...el.children] as HTMLElement[];
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)");

    let moved = 0; // pixels on the screen since the start
    let speed = 0; // of the throw, pixels per ms
    let slot = STEP;
    let stretch = 1;
    let half = 0;
    let frame = 0;
    let last = 0;
    let seen = false;
    let held: { id: number; x: number; at: number } | null = null;

    const draw = () => {
      cards.forEach((card, i) => {
        const k = slotOf(i, moved / slot, n);
        card.style.transform = place(k, stretch);
        // A phone leans outwards, so it is out of sight a little after its foot is.
        card.style.visibility = (Math.abs(k) - 1) * slot > half ? "hidden" : "";
      });
    };

    const measure = () => {
      const css = getComputedStyle(el);
      const scale =
        (parseFloat(css.getPropertyValue("--s")) || 1) *
        (parseFloat(css.getPropertyValue("--z")) || 1);
      const turned = moved / slot;
      half = el.clientWidth / 2;
      // On a very wide window the phones stand further apart, or the wheel would run out.
      stretch = Math.max(1, half / ((n / 2 - 1) * STEP * scale));
      slot = STEP * scale * stretch;
      moved = turned * slot;
      draw();
    };

    const tick = (now: number) => {
      const dt = last ? Math.min(48, now - last) : 16;
      last = now;
      if (!held) {
        moved += (calm?.matches ? 0 : (DRIFT / 1000) * dt) + speed * dt;
        speed *= Math.pow(FRICTION, dt);
        if (Math.abs(speed) < 0.002) speed = 0;
      }
      draw();
      frame = seen && (held || speed || !calm?.matches) ? next() : 0;
    };
    const next = () => requestAnimationFrame(tick);
    const run = () => {
      if (frame || !seen) return;
      last = 0;
      frame = next();
    };

    const down = (e: PointerEvent) => {
      if (held || e.button !== 0) return;
      held = { id: e.pointerId, x: e.clientX, at: performance.now() };
      speed = 0;
      el.setPointerCapture(e.pointerId);
      el.classList.add("held");
      run();
    };
    const move = (e: PointerEvent) => {
      if (held?.id !== e.pointerId) return;
      const now = performance.now();
      const by = e.clientX - held.x;
      moved += by;
      speed = Math.max(
        -MAX_THROW,
        Math.min(MAX_THROW, by / Math.max(8, now - held.at)),
      );
      held = { id: e.pointerId, x: e.clientX, at: now };
    };
    const up = (e: PointerEvent) => {
      if (held?.id !== e.pointerId) return;
      // Held still before letting go: it was placed, not thrown.
      if (performance.now() - held.at > 90 || calm?.matches) speed = 0;
      held = null;
      el.classList.remove("held");
      run();
    };

    measure();
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    window.addEventListener("resize", measure);
    calm?.addEventListener?.("change", run);
    const watch =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            seen = entry?.isIntersecting ?? false;
            run();
          });
    watch?.observe(el);

    return () => {
      cancelAnimationFrame(frame);
      watch?.disconnect();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      window.removeEventListener("resize", measure);
      calm?.removeEventListener?.("change", run);
    };
  }, [n]);

  return (
    <div ref={box} className="fan" role="img" aria-label={label}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} style={{ transform: place(slotOf(i, 0, n)) }}>
          {phones[i % phones.length]}
        </div>
      ))}
    </div>
  );
}
