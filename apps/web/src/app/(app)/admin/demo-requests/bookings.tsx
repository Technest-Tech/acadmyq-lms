"use client";

import { CalendarClock } from "lucide-react";
import { useEffect, useState } from "react";
import { StatusChip, type ChipTone } from "@/components/admin/status-chip";
import { slotLabel, type Slot } from "@/components/marketing/demo-slots";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
  apiFetch,
  cancelDemoBooking,
  listDemoBookings,
  moveDemoBooking,
  setDemoBookingLink,
  type DemoBooking,
} from "@/lib/api";

type Action = { kind: "move" | "link" | "cancel"; booking: DemoBooking };

const KIND = {
  BOOKED: ["التأكيد", "Confirmation"],
  MOVED: ["الميعاد الجديد", "New time"],
  LINK: ["لينك الميتنج", "Meeting link"],
  DAY_BEFORE: ["التذكير", "Reminder"],
  HOUR_BEFORE: ["التذكير", "Reminder"],
} as const;

/** What became of the visitor's latest WhatsApp message, in words the office can act on. */
function messageLine(b: DemoBooking, ar: boolean) {
  if (!b.message_kind || !b.message_status) return null;
  const [text, tone] = {
    PENDING: [ar ? "مستني يتبعت" : "waiting to be sent", "warn"],
    SENDING: [ar ? "بيتبعت" : "being sent", "neutral"],
    SENT: b.message_delivered
      ? [ar ? "وصل" : "delivered", "good"]
      : [ar ? "اتبعت" : "sent", "info"],
    FAILED: [
      ar ? "موصلش، كلّمه بنفسك" : "failed, contact them yourself",
      "crit",
    ],
    EXPIRED: [ar ? "فات وقته ومتبعتش" : "was not sent in time", "crit"],
  }[b.message_status] as [string, ChipTone];

  return (
    <StatusChip tone={tone}>
      {KIND[b.message_kind][ar ? 0 : 1]}: {text}
    </StatusChip>
  );
}

/** The calls and meetings people booked on the site, nearest first. */
export function Bookings({
  ar,
  onChanged,
}: {
  ar: boolean;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<DemoBooking[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [action, setAction] = useState<Action | null>(null);

  useEffect(() => {
    listDemoBookings()
      .then((res) => setRows(res.bookings))
      .catch(() => setFailed(true));
  }, []);

  return (
    <section className="bg-card rounded-2xl border p-4 shadow-sm sm:p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <CalendarClock className="text-primary size-5" aria-hidden />
        {ar ? "المواعيد الجاية" : "Upcoming bookings"}
      </h2>
      {failed ? (
        <p role="alert" className="text-destructive mt-3 text-sm">
          {ar
            ? "معرفناش نجيب المواعيد. حدّث الصفحة."
            : "Could not load the bookings. Refresh the page."}
        </p>
      ) : rows === null ? (
        <p className="text-muted-foreground mt-3 text-sm">
          {ar ? "بنجيب المواعيد…" : "Loading…"}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-sm">
          {ar
            ? "مفيش مواعيد محجوزة. أول ما حد يحجز من الموقع هيظهر هنا."
            : "Nothing booked. Bookings from the site appear here."}
        </p>
      ) : (
        <ul className="mt-2 divide-y">
          {rows.map((b) => (
            <li key={b.id} className="space-y-2 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-bold">{slotLabel(b.at, ar)}</span>
                <span>
                  {b.way === "MEETING"
                    ? ar
                      ? "ميتنج"
                      : "Meeting"
                    : ar
                      ? "مكالمة"
                      : "Call"}{" "}
                  {ar ? "مع" : "with"} {b.name}
                </span>
                <a
                  href={"https://wa.me/" + b.phone.replace("+", "")}
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {b.phone}
                </a>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {messageLine(b, ar)}
                {b.way === "MEETING" && !b.meeting_url && (
                  <StatusChip tone="warn">
                    {ar ? "من غير لينك ميتنج" : "No meeting link"}
                  </StatusChip>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {b.way === "MEETING" && (
                  <Button
                    size="sm"
                    variant={b.meeting_url ? "outline" : "default"}
                    onClick={() => setAction({ kind: "link", booking: b })}
                  >
                    {b.meeting_url
                      ? ar
                        ? "تعديل لينك الميتنج"
                        : "Edit meeting link"
                      : ar
                        ? "إضافة لينك الميتنج"
                        : "Add meeting link"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setAction({ kind: "move", booking: b })}
                >
                  {ar ? "تغيير الميعاد" : "Change time"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setAction({ kind: "cancel", booking: b })}
                >
                  {ar ? "إلغاء" : "Cancel"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {action && (
        <ActionModal
          action={action}
          ar={ar}
          onClose={() => setAction(null)}
          onDone={(next) => {
            setRows(next);
            setAction(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

function ActionModal({
  action: { kind, booking },
  ar,
  onClose,
  onDone,
}: {
  action: Action;
  ar: boolean;
  onClose: () => void;
  onDone: (rows: DemoBooking[]) => void;
}) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [at, setAt] = useState("");
  const [url, setUrl] = useState(booking.meeting_url ?? "");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (kind !== "move") return;
    apiFetch<{ slots: Slot[] }>("/api/admin/demo-slots")
      .then((res) => setSlots(res.slots.filter((s) => !s.booked)))
      .catch(() => setFailed(true));
  }, [kind]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const res =
        kind === "move"
          ? await moveDemoBooking(booking.id, Number(at))
          : kind === "link"
            ? await setDemoBookingLink(booking.id, url.trim() || null)
            : await cancelDemoBooking(booking.id);
      onDone(res.bookings);
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  const title = {
    move: ar ? "تغيير الميعاد" : "Change time",
    link: ar ? "لينك الميتنج" : "Meeting link",
    cancel: ar ? "إلغاء الميعاد" : "Cancel booking",
  }[kind];
  const tells = {
    move: ar
      ? "الميعاد الجديد هيتبعتله على واتساب."
      : "They will be sent the new time on WhatsApp.",
    link: ar
      ? "اللينك هيتبعتله على واتساب أول ما تحفظه."
      : "They will be sent the link on WhatsApp when you save it.",
    cancel: ar
      ? "هيتبعتله على واتساب إن الميعاد اتلغى."
      : "They will be told on WhatsApp that it is cancelled.",
  }[kind];

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={`${booking.name} · ${slotLabel(booking.at, ar)}`}
      closeLabel={ar ? "إغلاق" : "Close"}
    >
      <form onSubmit={submit} className="space-y-4 text-sm">
        {kind === "move" &&
          (slots?.length === 0 ? (
            <p>
              {ar
                ? "مفيش مواعيد فاضية. ضيف ميعاد من «إدارة مواعيد الشرح» الأول."
                : "No open times. Add one under Demo availability first."}
            </p>
          ) : (
            <label className="block font-medium">
              {ar ? "الميعاد الجديد (بتوقيت القاهرة)" : "New time (Cairo)"}
              <select
                required
                value={at}
                onChange={(e) => setAt(e.target.value)}
                className="border-input bg-background mt-1.5 h-10 w-full rounded-lg border px-2.5"
              >
                <option value="">{ar ? "اختار ميعاد" : "Choose"}</option>
                {slots?.map((s) => (
                  <option key={s.at} value={s.at}>
                    {slotLabel(s.at, ar)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        {kind === "link" && (
          <label className="block font-medium">
            {ar ? "اللينك" : "Link"}
            <input
              type="url"
              dir="ltr"
              required={!booking.meeting_url}
              pattern="https://.+"
              placeholder="https://meet.google.com/…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="border-input bg-background mt-1.5 h-10 w-full rounded-lg border px-2.5"
            />
          </label>
        )}
        <p className="text-muted-foreground">{tells}</p>
        {failed && (
          <p role="alert" className="text-destructive">
            {ar
              ? "متحفظش. الميعاد ممكن يكون اتغيّر أو اتحجز. حدّث الصفحة وجرّب تاني."
              : "Not saved. The time may have changed or been taken. Refresh and try again."}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            type="submit"
            variant={kind === "cancel" ? "destructive" : "default"}
            disabled={pending || (kind === "move" && !at)}
          >
            {kind === "cancel"
              ? ar
                ? "إلغاء الميعاد"
                : "Cancel booking"
              : ar
                ? "حفظ"
                : "Save"}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            {ar ? "رجوع" : "Back"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
