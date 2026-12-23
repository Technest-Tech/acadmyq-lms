"use client";

import Link from "next/link";
import { useState } from "react";
import { market, moneyParts, priceFor } from "@/content/marketing/market";
import type { SiteCopy } from "@/content/marketing/v3/types";
import { C, u } from "./u";

const MIN = 10;
const MAX = 800;
const STEP = 10;

/** «طالبًا» from 11 to 99, «طالب» from 100: the noun follows the number in Arabic. */
const arabicNoun = (n: number) =>
  n % 100 >= 11 && n % 100 <= 99 ? "طالبًا" : "طالب";

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));

/**
 * The academy system's price for a number of students, monthly or yearly.
 *
 * Every figure comes from the price book in `market.ts` (`priceFor`): the page types none. The
 * button carries the choice to the trial form, which shows the same plan and what it costs after
 * the trial.
 */
export function PriceSlider({
  t,
  ar,
  initial,
}: {
  t: SiteCopy["home"]["pricing"];
  ar: boolean;
  initial?: { students: number; annual: boolean };
}) {
  const [students, setStudents] = useState(() =>
    initial ? Math.max(MIN, initial.students) : 80,
  );
  // An academy larger than the scale (its count arrives in the address) stretches the scale.
  const max = Math.max(MAX, Math.ceil((initial?.students ?? 0) / STEP) * STEP);
  const [yearly, setYearly] = useState(initial?.annual ?? false);

  const locale = ar ? "ar" : "en";
  const quote = priceFor(students, yearly);
  const price = moneyParts(quote.total, locale);
  const top = market.plans[market.plans.length - 1]!;
  const tier =
    students <= top.limit
      ? fill(t.upTo, { limit: quote.limit, word: arabicNoun(quote.limit) })
      : fill(t.beyond, {
          price: (() => {
            const extra = moneyParts(market.extra.price, locale);
            return `${extra.amount} ${extra.currency}`;
          })(),
          block: market.extra.students,
          limit: top.limit,
        });
  const pill = (on: boolean) =>
    u("pill ptr b0 px20 py9 fw6 fs16", {
      background: on ? C.ink : "transparent",
      color: on ? "#fff" : C.ink,
    });

  return (
    <>
      <div style={u("flex wrap jb ac g16")}>
        <h3 style={u("m fh fw7 fs25")}>{t.academy}</h3>
        <div
          role="group"
          aria-label={t.period}
          style={u("flex pill bg:plate", { padding: 4 })}
        >
          <button
            type="button"
            aria-pressed={!yearly}
            onClick={() => setYearly(false)}
            style={pill(!yearly)}
          >
            {t.monthly}
          </button>
          <button
            type="button"
            aria-pressed={yearly}
            onClick={() => setYearly(true)}
            style={pill(yearly)}
          >
            {fill(t.yearly, { months: market.annualMonths })}
          </button>
        </div>
      </div>
      <div style={u("flex wrap jb ae g16 mt28")}>
        <div aria-live="polite">
          <div
            dir="ltr"
            style={u("fh fw7 lh1.4 num", {
              fontSize: "clamp(56px, 6.2vw, 84px)",
              textAlign: ar ? "right" : "left",
            })}
          >
            {price.amount}
          </div>
          <div style={u("fs18 c:mut")}>
            {price.currency} {yearly ? t.perYear : t.perMonth}
          </div>
        </div>
        <label htmlFor="v3-students" style={u("fh fw7 fs28 lh1.2")}>
          {students} {t.students}
        </label>
      </div>
      <input
        id="v3-students"
        type="range"
        min={MIN}
        max={max}
        step={STEP}
        value={students}
        onChange={(e) => setStudents(Number(e.target.value))}
        style={u("full mt20", { height: 32, marginInline: 0 })}
      />
      <p style={u("m mt8 fs17 lh1.8 c:mut")}>
        {tier} {t.includes}
      </p>
      <div style={u("mt24")}>
        <Link
          href={`/contact?intent=trial&students=${students}&annual=${Number(yearly)}&wa=0`}
          className="pd"
          style={u("iblock pill nd fw5 nw tc bg:ink c:white", {
            padding: "13px 26px",
            fontSize: 17,
            border: "1px solid " + C.ink,
          })}
        >
          {t.trial}
        </Link>
      </div>
    </>
  );
}
