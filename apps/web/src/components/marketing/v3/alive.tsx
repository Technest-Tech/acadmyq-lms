"use client";
/* eslint-disable @next/next/no-img-element */

import { type CSSProperties, useEffect, useRef, useState } from "react";
import data from "./alive.json";

/**
 * The isometric drawings, moving.
 *
 * The approved picture is what the server sends and what stays for a visitor without scripts or
 * who asked their device for less motion. Near the window, its parts load (cut from that same
 * picture by scripts/marketing/cut-drawings.py), are laid over it exactly in place, and move by
 * the `mv-*` styles in v3.css. Everything stops while the drawing is off the screen.
 */

export type DrawingName = keyof typeof data;
type Box = [x: number, y: number, w: number, h: number];

type Piece = {
  /** The cut part, or "hands" for the clock's hands, which are drawn here. */
  part: string;
  /** How it moves: a `mv-*` style. */
  move?: string;
  /** How far, in the drawing's pixels. */
  far?: number;
  /** Seconds for one round, and before the first. */
  time?: number;
  wait?: number;
  /** Set away from where it was cut, in the drawing's pixels. */
  at?: [number, number];
  /** Comes in with the ground, not after it. */
  fixed?: boolean;
  /** A second movement on top of the first: the bell rings while its card floats. */
  also?: string;
};

/** The white days that get marked one after the other, from the blue one the mark was cut from. */
const DAYS: [number, number][] = [
  [-302, 98],
  [-168.5, 174],
  [-9.5, 86],
  [70, 40],
  [139, 81.5],
  [119.5, 167],
  [-108.5, 296],
  [-179.5, 257],
];

export const PIECES: Record<DrawingName, Piece[]> = {
  sched: [
    ...DAYS.map((at, i) => ({
      part: "mark",
      move: "mark",
      at,
      time: 9,
      wait: 0.9 + i * 0.55,
      fixed: true,
    })),
    { part: "block", move: "float", far: 14, time: 4.2 },
    { part: "flag", move: "float", far: 9, time: 3.4, wait: 0.6 },
    { part: "pen", move: "write", time: 3.2, wait: 0.3 },
  ],
  bills: [
    { part: "low", move: "float", far: 3, time: 4.6 },
    { part: "mid", move: "float", far: 8, time: 4.6, wait: 0.12 },
    { part: "top", move: "float", far: 11, time: 4.6, wait: 0.24 },
    { part: "slip", move: "float", far: 6, time: 3.6, wait: 0.8 },
    { part: "coin1", move: "hop", far: 30, time: 4.4, wait: 1.1 },
    { part: "coin2", move: "hop", far: 30, time: 4.4 },
  ],
  pay: [
    { part: "letter", move: "rise", far: 18, time: 4.8, at: [-202, -132] },
    {
      part: "letter",
      move: "rise",
      far: 18,
      time: 4.8,
      at: [-101, -66],
      wait: 0.35,
    },
    { part: "letter", move: "rise", far: 18, time: 4.8, wait: 0.7 },
    { part: "clock", fixed: true },
    { part: "hands", fixed: true },
    { part: "card", move: "slide", time: 5.2, fixed: true },
    { part: "wallet", fixed: true },
    { part: "coin", move: "hop", far: 34, time: 4.8, wait: 0.4 },
  ],
  parent: [
    { part: "cal", move: "float", far: 8, time: 4.4 },
    { part: "ok", move: "float", far: 8, time: 4.4, wait: 0.35 },
    { part: "bell", move: "float", far: 9, time: 4.4, wait: 0.7 },
    { part: "ring", move: "float", far: 9, time: 4.4, wait: 0.7, also: "ring" },
  ],
  course: [
    { part: "audio", move: "float", far: 4, time: 4.8 },
    { part: "file", move: "float", far: 8, time: 4.8, wait: 0.12 },
    { part: "video", move: "float", far: 11, time: 4.8, wait: 0.24 },
    {
      part: "tag",
      move: "float",
      far: 11,
      time: 4.8,
      wait: 0.24,
      also: "swing",
    },
  ],
  cert: [
    { part: "shade", move: "shade", time: 8, wait: 0.8, fixed: true },
    { part: "lens", move: "look", time: 8, wait: 0.8 },
  ],
  devices: [
    ...[0, 1, 2, 3, 4, 5, 6].map((i) => ({
      part: `bar${i}`,
      move: "grow",
      time: 5,
      wait: 0.6 + i * 0.12,
      fixed: true,
    })),
    { part: "mouse", move: "nudge", time: 5 },
    { part: "laptop", move: "float", far: 16, time: 4.6 },
    { part: "tablet", move: "float", far: 18, time: 4.2, wait: 0.5 },
    { part: "phone", move: "float", far: 20, time: 3.8, wait: 1 },
  ],
};

/** The clock lies on the table: its hands turn on a circle seen from the side. */
const HANDS: Box = [757, 375, 160, 120];

const url = (file: string) => `/marketing/v3/alive/${file}.webp`;

export function Alive({
  name,
  alt = "",
  style,
}: {
  name: DrawingName;
  alt?: string;
  style?: CSSProperties;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  const [seen, setSeen] = useState(false);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (
      !el ||
      typeof IntersectionObserver === "undefined" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const load = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setNear(true);
        load.disconnect();
      },
      { rootMargin: "700px 0px" },
    );
    const show = new IntersectionObserver(
      ([entry]) => setSeen(entry?.isIntersecting ?? false),
      { threshold: 0.15 },
    );
    load.observe(el);
    show.observe(el);
    return () => {
      load.disconnect();
      show.disconnect();
    };
  }, []);

  // The parts take over only once every one of them is here.
  useEffect(() => {
    if (!near) return;
    let gone = false;
    const parts = [...box.current!.querySelectorAll<HTMLImageElement>(".pt")];
    Promise.all(parts.map((img) => img.decode())).then(
      () => !gone && setReady(true),
      () => {}, // One did not load: the whole picture stays.
    );
    return () => {
      gone = true;
    };
  }, [near]);

  useEffect(() => {
    if (ready && seen) setStarted(true);
  }, [ready, seen]);

  const { size, parts } = data[name] as {
    size: number[];
    parts: Record<string, number[]>;
  };
  const [w, h] = size as [number, number];

  return (
    <div
      ref={box}
      className={`alive${ready ? " ready" : ""}${started ? " go" : ""}${seen ? " seen" : ""}`}
      style={style}
    >
      <img src={`/marketing/v3/${name}.webp`} alt={alt} loading="lazy" />
      {near && (
        <div
          className="parts"
          aria-hidden
          style={{ "--w": w } as CSSProperties}
        >
          <img className="pt gr" src={url(name)} alt="" />
          {PIECES[name].map((p, i) => {
            const [x, y, pw, ph] =
              p.part === "hands" ? HANDS : (parts[p.part] as Box);
            const [dx, dy] = p.at ?? [0, 0];
            return (
              <span
                key={i}
                className={p.fixed ? "pc" : "pc in"}
                style={
                  {
                    left: `${((x + dx) / w) * 100}%`,
                    top: `${((y + dy) / h) * 100}%`,
                    width: `${(pw / w) * 100}%`,
                    height: `${(ph / h) * 100}%`,
                    // Its turn among the parts that drop in.
                    "--i": PIECES[name].slice(0, i).filter((q) => !q.fixed)
                      .length,
                    "--far": p.far ?? 0,
                    "--time": `${p.time ?? 4}s`,
                    "--wait": `${p.wait ?? 0}s`,
                  } as CSSProperties
                }
              >
                <span className={p.move ? `mv mv-${p.move}` : "mv"}>
                  {p.part === "hands" ? (
                    <Hands />
                  ) : (
                    <img
                      className={p.also ? `pt mv-${p.also}` : "pt"}
                      src={url(`${name}-${p.part}`)}
                      alt=""
                      draggable={false}
                    />
                  )}
                </span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Hands() {
  return (
    <svg viewBox="0 0 160 120" fill="#0B2A78">
      <g transform="translate(80 60) rotate(-6) scale(1 .75)">
        <path
          className="hand"
          d="M-3.4 6 L0 -40 L3.400 6Z"
          style={{ "--time": "96s", "--from": "-52deg" } as CSSProperties}
        />
        <path
          className="hand"
          d="M-2.800 7 L0 -58 L2.800 7Z"
          style={{ "--time": "8s", "--from": "72deg" } as CSSProperties}
        />
        <circle r="6" fill="#fff" stroke="#0B2A78" strokeWidth="2.4" />
      </g>
    </svg>
  );
}
