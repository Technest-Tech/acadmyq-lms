"use client";
import { useState, useEffect } from "react";
import { apiBase } from "@/lib/api-base";
import { market } from "@/content/marketing/market";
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
export function DemoSlots({ ar, retry }: { ar: boolean; retry: number }) {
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
            ? "الموعد لم يعد متاحًا. اختر موعدًا آخر."
            : "Time unavailable. Choose again."}
        </p>
      )}
      {slots === null ? (
        <p>{ar ? "جارٍ تحميل المواعيد…" : "Loading times…"}</p>
      ) : slots.length ? (
        <label>
          {ar
            ? "موعد الشرح بتوقيت القاهرة · ٣٠ دقيقة"
            : "Demo in Cairo time · 30 minutes"}
          <select
            key={retry}
            name="slot"
            className="mt-2 w-full rounded-xl border bg-white p-3"
          >
            <option value="">
              {ar ? "تواصلوا معي لتحديد موعد" : "Contact me to arrange a time"}
            </option>
            {slots.map((s) => (
              <option key={s.at} value={s.at}>
                {slotLabel(s.at, ar)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>
          {ar
            ? "لا توجد مواعيد معروضة حاليًا. اترك بياناتك لترتيب موعد مع الفريق."
            : "No times listed. Leave your details to arrange a call."}
        </p>
      )}
    </div>
  );
}
