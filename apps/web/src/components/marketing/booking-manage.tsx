"use client";
import { useEffect, useState, type FormEvent } from "react";
import { WHATSAPP } from "@/content/marketing/site";
import { apiBase } from "@/lib/api-base";
import { DemoSlots, slotLabel } from "./demo-slots";

type Booking = {
  status: "BOOKED" | "IN_PROGRESS" | "CANCELLED" | "PAST";
  at: number;
  way: "CALL" | "MEETING";
  meeting_url: string | null;
  /** Seconds until the status changes; sent on BOOKED and IN_PROGRESS. */
  refresh_after?: number | null;
};

const BUTTON =
  "inline-flex min-h-12 items-center justify-center rounded-xl border px-5 font-semibold disabled:opacity-60";
const PRIMARY = BUTTON + " border-primary bg-primary text-primary-foreground";
const DAY = 86_400_000;
const POLL = 20_000;

/** Server seconds to a timer delay: at least 1 s, at most 1 day. */
function delayFor(seconds: number | null | undefined) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return Infinity;
  return Math.min(Math.max(seconds, 1) * 1000, DAY);
}

/** See, move or cancel a booking. Both changes take a second, explicit press.
 *  Follows the slot into its live window and past it without a reload. */
export function BookingManage({ token, ar }: { token: string; ar: boolean }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [step, setStep] = useState<"view" | "move" | "cancel">("view");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<"missing" | "offline" | "failed" | "">(
    "",
  );
  const [moved, setMoved] = useState(false);
  const [taken, setTaken] = useState(0);
  const [attempt, setAttempt] = useState(0);
  // The live window ended by the server's own clock; hide the link until we know more.
  const [stale, setStale] = useState(false);
  const url = `${apiBase()}/api/public/demo-bookings/${encodeURIComponent(token)}`;

  useEffect(() => {
    const c = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    fetch(url, { signal: c.signal, cache: "no-store" })
      .then(async (res) => {
        if (res.status === 404) return setProblem("missing");
        if (!res.ok) throw Error();
        const data: Booking = await res.json();
        setBooking(data);
        setStale(false);
        setProblem("");
        // A form opened while BOOKED has nothing left to act on.
        if (data.status !== "BOOKED") setStep("view");
      })
      .catch(() => {
        if (c.signal.aborted) return;
        setProblem("offline");
        retry = setTimeout(() => setAttempt((n) => n + 1), POLL);
      });
    return () => {
      c.abort();
      clearTimeout(retry);
    };
  }, [url, attempt]);

  // Refetch when the server says the status changes; while live, poll for a missing link.
  useEffect(() => {
    if (!booking) return;
    const live = booking.status === "IN_PROGRESS";
    if (booking.status !== "BOOKED" && !live) return;
    const next = delayFor(booking.refresh_after);
    const poll =
      live && booking.way === "MEETING" && !booking.meeting_url
        ? POLL
        : Infinity;
    const delay = Math.min(next, poll);
    if (!Number.isFinite(delay)) return;
    const id = setTimeout(() => {
      if (delay === next) {
        // Transition: drop any open form, and the link once the live window is over.
        setStep("view");
        if (live) setStale(true);
      }
      setAttempt((n) => n + 1);
    }, delay);
    return () => clearTimeout(id);
  }, [booking]);

  async function change(action: "move" | "cancel", body: object) {
    if (pending) return;
    setPending(true);
    setProblem("");
    try {
      const res = await fetch(`${url}/${action}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setBooking(data);
        setMoved(action === "move");
        setStep("view");
      } else if (res.status === 422 && data?.errors?.slot) {
        setTaken((n) => n + 1);
      } else if (res.status === 422) {
        // Changed, started or passed since this page was opened: show it as it stands now.
        setStep("view");
        setAttempt((n) => n + 1);
      } else setProblem("failed");
    } catch {
      setProblem("failed");
    } finally {
      setPending(false);
    }
  }

  function move(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const at = Number(new FormData(e.currentTarget).get("slot"));
    if (at) void change("move", { at });
  }

  const help = (
    <a
      href={WHATSAPP.url}
      className="aq-text"
      target="_blank"
      rel="noopener noreferrer"
    >
      {t("كلّمنا على واتساب", "Chat on WhatsApp")}
    </a>
  );
  const card = "mk-card space-y-5 rounded-3xl p-6 sm:p-8";

  if (problem === "missing")
    return (
      <div className={card}>
        <h1 className="text-2xl font-bold">
          {t("اللينك ده مش شغال", "This link doesn’t work")}
        </h1>
        <p>
          {t(
            "اتأكد إنك فتحته كامل زي ما وصلك، أو كلّمنا.",
            "Check that you opened it in full, or message us.",
          )}
        </p>
        {help}
      </div>
    );
  if (!booking)
    return (
      <div className={card} role="status">
        {problem === "offline" ? (
          <>
            <p>
              {t(
                "مش قادرين نوصل للسيرفر. اتأكد من النت وجرّب تاني.",
                "We couldn’t reach the server. Check your connection and try again.",
              )}
            </p>
            <button
              type="button"
              className={BUTTON}
              onClick={() => setAttempt((n) => n + 1)}
            >
              {t("جرّب تاني", "Try again")}
            </button>
          </>
        ) : (
          <p>{t("بنفتح ميعادك…", "Opening your booking…")}</p>
        )}
      </div>
    );

  const live = booking.status === "IN_PROGRESS";
  const open = booking.status === "BOOKED" || live;
  const meeting = booking.way === "MEETING";
  const what = meeting
    ? t("ميتنج أونلاين", "Online meeting")
    : t("مكالمة تليفون", "Phone call");
  const join =
    open && meeting && booking.meeting_url && !stale ? (
      <a
        className={PRIMARY}
        href={booking.meeting_url}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t("ادخل الميتنج", "Join the meeting")}
      </a>
    ) : null;

  return (
    <div className={card}>
      <h1 className="text-2xl font-bold" role="status">
        {booking.status === "CANCELLED"
          ? t("الميعاد اتلغى", "Booking cancelled")
          : booking.status === "PAST"
            ? t("الميعاد ده فات", "This booking has passed")
            : live
              ? t("ميعادك شغّال دلوقتي", "Your booking is happening now")
              : moved
                ? t("ميعادك اتغيّر", "Your booking has moved")
                : t("ميعادك مع Acadmyq", "Your booking with Acadmyq")}
      </h1>
      <div className={open ? "" : "text-muted-foreground line-through"}>
        <div className="text-xl font-bold">{slotLabel(booking.at, ar)}</div>
        <p>
          {what} · {t("نص ساعة، بتوقيت القاهرة", "30 minutes, Cairo time")}
        </p>
      </div>

      {!open ? (
        <a className={PRIMARY} href="/contact">
          {t("احجز ميعاد تاني", "Book another time")}
        </a>
      ) : live ? (
        <>
          <p>
            {stale
              ? t("بنحدّث حالة الميعاد…", "Updating your booking…")
              : !meeting
                ? t(
                    "ده وقت المكالمة المحجوزة.",
                    "This is your scheduled call time.",
                  )
                : booking.meeting_url
                  ? t(
                      "الميتنج بدأ، ادخل من اللينك.",
                      "The meeting has started. Join from the link.",
                    )
                  : t(
                      "بنجهّز لينك الميتنج، الصفحة هتتحدّث لوحدها.",
                      "We’re getting the meeting link ready. This page will update on its own.",
                    )}
          </p>
          {join && <div className="flex flex-wrap gap-3">{join}</div>}
        </>
      ) : (
        <>
          {step === "view" && (
            <>
              {meeting && !booking.meeting_url && (
                <p>
                  {t(
                    "هنبعتلك لينك الميتنج قبل الميعاد.",
                    "We’ll send you the meeting link beforehand.",
                  )}
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                {join}
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => setStep("move")}
                >
                  {t("غيّر الميعاد", "Change the time")}
                </button>
                <button
                  type="button"
                  className={BUTTON + " text-destructive"}
                  onClick={() => setStep("cancel")}
                >
                  {t("إلغاء الميعاد", "Cancel")}
                </button>
              </div>
            </>
          )}
          {step === "move" && (
            <form className="space-y-4" onSubmit={move}>
              <DemoSlots ar={ar} retry={taken} moving />
              <div className="flex flex-wrap gap-3">
                <button type="submit" className={PRIMARY} disabled={pending}>
                  {pending
                    ? t("بنغيّر…", "Changing…")
                    : t("أكّد الميعاد الجديد", "Confirm the new time")}
                </button>
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => setStep("view")}
                >
                  {t("رجوع", "Back")}
                </button>
              </div>
            </form>
          )}
          {step === "cancel" && (
            <div className="space-y-4">
              <p className="font-semibold">
                {t("متأكد إنك عايز تلغي الميعاد؟", "Cancel this booking?")}
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  className={BUTTON + " text-destructive"}
                  disabled={pending}
                  onClick={() => void change("cancel", {})}
                >
                  {pending
                    ? t("بنلغي…", "Cancelling…")
                    : t("أيوه، ألغيه", "Yes, cancel it")}
                </button>
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => setStep("view")}
                >
                  {t("لا، خليه", "No, keep it")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {open && problem && (
        <p role="alert" className="text-destructive">
          {problem === "offline"
            ? t(
                "مش قادرين نوصل للسيرفر دلوقتي. هنجرّب تاني لوحدنا.",
                "We couldn’t reach the server. We’ll keep trying on our own.",
              )
            : t(
                "معرفناش نغيّر الميعاد. جرّب تاني أو كلّمنا على واتساب.",
                "We couldn’t change the booking. Try again or message us on WhatsApp.",
              )}
        </p>
      )}
      <div>{help}</div>
    </div>
  );
}
