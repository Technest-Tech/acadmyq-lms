"use client";
/* eslint-disable @next/next/no-img-element */

import { useState } from "react";
import type { SiteCopy } from "@/content/marketing/v3/types";
import { im } from "./kit";
import { GR, u } from "./u";

const STATES = ["came", "missed", "excused"] as const;

/**
 * One lesson, and what marking it changes: the package, the lesson's value, the teacher's pay and
 * the parent page. The visitor presses one of three outcomes and the four lines follow.
 */
export function LessonDemo({
  t,
  ar,
}: {
  t: SiteCopy["home"]["lesson"];
  ar: boolean;
}) {
  const [state, setState] = useState<(typeof STATES)[number]>("came");
  const now = t.states[state];
  // The portrait sits at the far end of the card and fades towards the words.
  const fade = `linear-gradient(${ar ? 90 : 270}deg, #000 78%, transparent)`;

  return (
    <>
      <div
        className="stack"
        style={u("flex ac r28 bb", {
          marginTop: "clamp(28px, 3.4vw, 48px)",
          background: "#191C24",
          border: "1px solid #2B2F3A",
          padding: "clamp(18px, 3vw, 40px)",
          gap: "clamp(24px, 4vw, 56px)",
        })}
      >
        <div className="grow" style={u("f1")} aria-live="polite">
          {t.rows.map((label, i) => (
            <div
              key={label}
              style={u("flex ac g16 py16", {
                borderTop: i ? "1px solid #2B2F3A" : undefined,
              })}
            >
              <span style={u("f1")}>
                <span style={u("block fs17 fw6")}>{label}</span>
                <span style={u("block fs15 lh1.6", { color: GR })}>
                  {now.notes[i]}
                </span>
              </span>
              <span
                style={u("fh fw7 nw", {
                  fontSize: "clamp(19px, 1.7vw, 24px)",
                })}
              >
                {now.values[i]}
              </span>
            </div>
          ))}
        </div>
        <div
          className="grow"
          style={u("rel hid r22", {
            flex: "1.25 1 0",
            minWidth: 0,
            height: "clamp(320px, 31vw, 400px)",
            background: "#0B4BEA",
          })}
        >
          <img
            src={im("av2.webp")}
            alt=""
            className="lei"
            style={u("abs", {
              height: "100%",
              insetInlineEnd: 0,
              bottom: 0,
              WebkitMaskImage: fade,
              maskImage: fade,
              ["--lei-side" as string]: ar ? "90deg" : "270deg",
            })}
          />
          <div
            style={u("rel hfull bb col jb", {
              padding: "clamp(20px, 2.4vw, 32px)",
            })}
          >
            <div>
              <div
                style={u("fh fw7 lh1.25", {
                  fontSize: "clamp(28px, 3vw, 42px)",
                })}
              >
                {t.student}
              </div>
              <div style={u("fs17 lh1.6", { color: "#DCE6FF" })}>{t.slot}</div>
            </div>
            <span
              style={u("as:flex-start pill fw6 fs18 px20 py10 c:white", {
                background: "rgba(9,14,28,.72)",
              })}
            >
              {now.now}
            </span>
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label={t.group}
        className="two dk"
        style={u("hid r22", {
          display: "grid",
          gridTemplateColumns: "repeat(3, 1fr)",
          marginTop: 18,
          background: "#191C24",
        })}
      >
        {STATES.map((key, i) => {
          const on = key === state;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              onClick={() => setState(key)}
              style={u("b0 ptr c:white", {
                textAlign: "start",
                padding: "24px 28px",
                background: on ? "#1958ED" : "transparent",
                borderInlineStart: i ? "1px solid #2B2F3A" : undefined,
              })}
            >
              <span style={u("block fh fw7 fs22 lh1.4")}>
                {t.states[key].title}
              </span>
              <span
                style={u("block fs16 lh1.6 mt4", {
                  color: on ? "#E4ECFF" : "#A7ADBB",
                })}
              >
                {t.states[key].body}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
