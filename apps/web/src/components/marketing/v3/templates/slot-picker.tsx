"use client";

import { useState } from "react";
import { C, KUFI, u } from "../u";
import { TW } from "./shared-style";

const DAYS: readonly (readonly [day: string, times: readonly string[]])[] = [
  ["السبت", ["4:00", "5:00"]],
  ["الأحد", ["6:30"]],
  ["الاثنين", ["4:00", "7:15", "8:00"]],
  ["الثلاثاء", []],
  ["الأربعاء", ["5:30", "6:15"]],
];
const RULE = "1px solid rgba(201,162,84,.4)";

/** «سند»: pick a time, and the button above says which one is about to be booked. */
export function SlotPicker() {
  const [slot, setSlot] = useState("الاثنين 7:15");
  return (
    <div style={{ ...TW, paddingBlock: "clamp(56px, 7vw, 100px)" }}>
      <div className="stack" style={u("flex jb ae g24 mb28")}>
        <div>
          <h2
            style={u("m fw7", {
              fontFamily: KUFI,
              fontSize: "clamp(34px, 4vw, 54px)",
              lineHeight: 1.4,
            })}
          >
            اختر موعد حصتك الأولى
          </h2>
          <p style={u("m mt4 fs17", { color: "#A9C0B6" })}>
            المواعيد بتوقيت جهازك.
          </p>
        </div>
        <a
          href="#book"
          aria-live="polite"
          style={u("r8 px24 py14 fw7 fs17 nd tc", {
            background: C.gold,
            color: C.gr2,
          })}
        >
          احجز {slot} م
        </a>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          borderInlineEnd: RULE,
        }}
      >
        {DAYS.map(([day, times]) => (
          <div key={day} style={u("p16", { borderInlineStart: RULE })}>
            <div style={u("fw7 fs18 mb12")}>{day}</div>
            {times.map((time) => {
              const mine = `${day} ${time}`;
              const on = mine === slot;
              return (
                <button
                  key={time}
                  type="button"
                  dir="ltr"
                  aria-pressed={on}
                  aria-label={`${mine} م`}
                  onClick={() => setSlot(mine)}
                  style={u("block full ptr r8 py10 mb8 fw6 fs17", {
                    background: on ? C.gold : "transparent",
                    color: on ? C.gr2 : "#fff",
                    border: "1px solid " + C.gold,
                  })}
                >
                  {time}
                </button>
              );
            })}
            {times.length === 0 && (
              <div style={u("fs15", { color: "#A9C0B6" })}>لا مواعيد</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
