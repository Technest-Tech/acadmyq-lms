"use client";
import { useState, useEffect } from "react";
import { apiBase } from "@/lib/api-base";
import { market } from "@/content/marketing/market";
import { cn } from "@/lib/utils";
/** The visitor looked at the times and none suits: said on purpose, never by leaving the list alone. */
export const NO_TIME = "none";
export type Slot = { at: number; booked: boolean };
export function slotLabel(at: number, ar: boolean) {
  return new Intl.DateTimeFormat(ar ? "ar-EG-u-nu-latn" : "en-GB", {
    timeZone: market.zone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at * 1000);
}
export function DemoSlots({
  ar,
  retry,
  moving = false,
  missing = false,
}: {
  ar: boolean;
  /** How many times the chosen time turned out to be taken. */
  retry: number;
  /** Changing a booking: a time has to be picked, there is no "call me" choice. */
  moving?: boolean;
  /** The form was sent with nothing picked here. */
  missing?: boolean;
}) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  useEffect(() => {
    const c = new AbortController();
    fetch(apiBase() + "/api/public/demo-slots", {
      signal: c.signal,
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        setSlots(data.slots ?? []);
      })
      .catch(() => {
        if (!c.signal.aborted) setSlots([]);
      });
    return () => c.abort();
  }, [retry]);
  return (
    <div>
      {retry > 0 && (
        <p role="alert">
          {ar
            ? "الميعاد ده اتحجز. اختار ميعاد تاني."
            : "Time unavailable. Choose again."}
        </p>
      )}
      {slots === null ? (
        <p>{ar ? "بنجيب المواعيد…" : "Loading times…"}</p>
      ) : slots.length ? (
        <label>
          {ar
            ? "الميعاد اللي يناسبك (نص ساعة، بتوقيت القاهرة)"
            : "Pick a time (30 minutes, Cairo time)"}
          <select
            key={retry}
            name="slot"
            aria-invalid={missing}
            className={cn(
              "mt-2 w-full rounded-xl border bg-white p-3",
              missing && "border-destructive",
            )}
          >
            <option value="">
              {ar ? "اختار ميعاد" : "Choose a time"}
            </option>
            {slots.map((s) => (
              <option key={s.at} value={s.at}>
                {slotLabel(s.at, ar)}
              </option>
            ))}
            {!moving && (
              <option value={NO_TIME}>
                {ar
                  ? "مفيش ميعاد مناسب، كلّموني"
                  : "None of these suit me, contact me"}
              </option>
            )}
          </select>
          {missing && (
            <span role="alert" className="text-destructive mt-2 block text-sm">
              {ar ? "اختار الميعاد اللي يناسبك." : "Pick a time that suits you."}
            </span>
          )}
        </label>
      ) : (
        <p>
          {moving
            ? ar
              ? "مفيش مواعيد تانية مفتوحة دلوقتي. كلّمنا على واتساب ونتفق على ميعاد."
              : "No other times are open right now. Message us on WhatsApp to arrange one."
            : ar
              ? "سيب رقمك وهنكلمك نتفق على ميعاد يناسبك."
              : "Leave your number and we’ll call to agree a time."}
        </p>
      )}
    </div>
  );
}
