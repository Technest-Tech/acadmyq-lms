"use client";
import { useState } from "react";
import { apiFetch } from "@/lib/api";
import { slotLabel, type Slot } from "@/components/marketing/demo-slots";
import { Button } from "@/components/ui/button";
export function Slots({ ar }: { ar: boolean }) {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [pending, busy] = useState(false);
  const [error, setError] = useState(false);
  const [date, setDate] = useState("");
  async function load(at?: number, remove = false) {
    busy(true);
    setError(false);
    try {
      const res = await apiFetch<{ slots: Slot[] }>(
        "/api/admin/demo-slots",
        at === undefined
          ? {}
          : { method: "POST", body: JSON.stringify({ at, remove }) },
      );
      setSlots(res.slots);
    } catch {
      setError(true);
    } finally {
      busy(false);
    }
  }
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const at = new Date(date).getTime() / 1000;
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
      className="rounded-xl border p-4"
    >
      <summary className="cursor-pointer font-bold">
        {ar ? "إدارة مواعيد الشرح" : "Demo availability"}
      </summary>
      <p className="my-3 text-sm">
        {ar
          ? "أضف موعدًا لمدة نصف ساعة بتوقيت جهازك"
          : "Add a half hour in device time"}{" "}
        ({localZone}) ·{" "}
        {ar
          ? "المواعيد المعروضة للعميل بتوقيت القاهرة"
          : "Customers see Cairo time"}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(at);
        }}
        className="flex flex-wrap items-center gap-3"
      >
        <input
          aria-label={ar ? "التوقيت المحلي" : "Local time"}
          type="datetime-local"
          className="rounded-lg border p-2"
          step={1800}
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        {at > 0 && <span>{slotLabel(at, ar)}</span>}
        <Button
          type="submit"
          disabled={
            pending || !at || at * 1000 <= Date.now() || at % 1800 !== 0
          }
        >
          {ar ? "نشر الموعد" : "Publish time"}
        </Button>
      </form>
      {error && (
        <p role="alert">
          {ar
            ? "تعذّر تحديث المواعيد. تحقق من الوقت وأعد المحاولة."
            : "Could not update availability. Check the time and retry."}
        </p>
      )}
      <ul className="divide-y">
        {slots.map((s) => (
          <li className="flex items-center justify-between py-3" key={s.at}>
            {slotLabel(s.at, ar)}
            {s.booked ? (
              ar ? (
                "محجوز"
              ) : (
                "Booked"
              )
            ) : (
              <button disabled={pending} onClick={() => load(s.at, true)}>
                {ar ? "إلغاء الإتاحة" : "Withdraw"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
