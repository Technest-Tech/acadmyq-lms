"use client";
import { useState, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  CalendarDays,
  Play,
  X,
  Check,
  Maximize2,
  ChevronRight,
  ChevronLeft,
  MessageCircle,
} from "lucide-react";
import { market, money, priceFor } from "@/content/marketing/market";
import type { Shot } from "@/content/marketing/types";
import { WHATSAPP } from "@/content/marketing/site";

export function Film({ ar }: { ar: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  return (
    <>
      <button
        type="button"
        className="aq-btn light"
        onClick={() => {
          dialog.current?.showModal();
          void player.current?.play().catch(() => {});
        }}
      >
        <Play fill="currentColor" size={16} />
        {ar ? "شاهد الفيديو" : "Watch video"}
      </button>
      <dialog
        className="aq-film"
        ref={dialog}
        aria-label={ar ? "فيديو تعريفي بالعربية" : "Introduction in Arabic"}
        onClose={() => player.current?.pause()}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <button
          className="aq-close"
          aria-label={ar ? "إغلاق" : "Close"}
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
        <video
          controls
          playsInline
          ref={player}
          preload="none"
          src="/marketing/overview.mp4"
        />
      </dialog>
    </>
  );
}

export function PriceBook({ ar }: { ar: boolean }) {
  const [students, setStudents] = useState("80");
  const [annual, setAnnual] = useState(false);
  const [wa, setWa] = useState(false);
  const n = Number(students);
  const valid = Number.isSafeInteger(n) && n >= 1 && n <= 1000000;
  const quote = valid ? priceFor(n, annual, wa) : null;
  const display = (x: number) => money(x, ar ? "ar" : "en");
  const label = annual ? (ar ? "سنويًا" : "a year") : ar ? "شهريًا" : "a month";
  const detail = quote
    ? ar
      ? "أريد تجربة نظام إدارة الأكاديميات لعدد " +
        n +
        " طالب، " +
        display(quote.total) +
        " " +
        label +
        (wa ? " مع واتساب" : " بدون واتساب")
      : "I’d like to try academy management for " +
        n +
        " students, " +
        display(quote.total) +
        " " +
        label +
        (wa ? " with WhatsApp" : " without WhatsApp")
    : "";
  return (
    <section id="pricing" className="aq-pricing">
      <div className="aq-width aq-pair">
        <div>
          <h2>{ar ? "كم تكلّف إدارة أكاديميتك؟" : "How much will it cost?"}</h2>
          <p>
            {ar
              ? "اختر حسب عدد طلابك. كل الباقات تشمل عددًا مفتوحًا من المعلمين، والجداول والحضور والفواتير والرواتب وبوابة ولي الأمر والدعم الفني."
              : "Choose by student count. Every plan includes unlimited teachers, scheduling, attendance, invoices, payroll, the family portal and support."}
          </p>
          <div className="aq-rates">
            {market.plans.map((p) => (
              <button
                type="button"
                key={p.limit}
                onClick={() => setStudents(String(p.limit))}
                aria-pressed={quote?.limit === p.limit}
              >
                <span>
                  {ar
                    ? "حتى " + p.limit + " طالبًا"
                    : "Up to " + p.limit + " students"}
                </span>
                <b>
                  {display(p.monthly * (annual ? market.annualMonths : 1))}{" "}
                  <small>{label}</small>
                </b>
              </button>
            ))}
          </div>
          <p className="aq-fine">
            {ar
              ? "بعد " +
                market.plans.at(-1)!.limit +
                " طالب، تضاف " +
                display(market.extra.price) +
                " شهريًا لكل " +
                market.extra.students +
                " طالب إضافي أو جزء منهم. الأسعار الأساسية بدون واتساب."
              : "Above " +
                market.plans.at(-1)!.limit +
                " students add " +
                display(market.extra.price) +
                " monthly per started block of " +
                market.extra.students +
                ". Base rates exclude WhatsApp."}
          </p>
        </div>
        <div className="aq-calc">
          <div className="aq-toggle">
            {[false, true].map((y) => (
              <button
                key={String(y)}
                aria-pressed={annual === y}
                onClick={() => setAnnual(y)}
              >
                {y
                  ? ar
                    ? "سنوي · شهران مجانًا"
                    : "Annual · 2 months free"
                  : ar
                    ? "شهري"
                    : "Monthly"}
              </button>
            ))}
          </div>
          <label>
            {ar ? "عدد الطلاب" : "Students"}
            <input
              type="text"
              inputMode="numeric"
              maxLength={7}
              value={students}
              aria-invalid={!valid}
              onChange={(e) =>
                setStudents(
                  e.target.value
                    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))
                    .replace(/[^0-9]/g, ""),
                )
              }
            />
          </label>
          <label className="aq-switch">
            <input
              type="checkbox"
              checked={wa}
              onChange={(e) => setWa(e.target.checked)}
            />
            {ar ? "أضف تذكيرات واتساب" : "Add WhatsApp reminders"}
            {valid && (
              <small>
                + {display(priceFor(n, annual, true).addon)} {label}
              </small>
            )}
          </label>
          <div aria-live="polite" className="aq-total">
            {quote ? (
              <>
                <small>
                  {ar
                    ? "الإجمالي حتى " + quote.limit + " طالبًا"
                    : "Total for up to " + quote.limit + " students"}
                </small>
                <strong>
                  {display(quote.total)} <small>{label}</small>
                </strong>
              </>
            ) : (
              <p>
                {ar
                  ? "أدخل عددًا من 1 إلى 1,000,000."
                  : "Enter 1 to 1,000,000 students."}
              </p>
            )}
          </div>
          {quote && (
            <>
              <Link
                className="aq-btn primary"
                href={
                  "/contact?intent=trial&students=" +
                  n +
                  "&annual=" +
                  Number(annual) +
                  "&wa=" +
                  Number(wa)
                }
              >
                <Check size={18} />
                {ar ? "اطلب تجربة الباقة" : "Request a trial"}
              </Link>
              <a
                className="aq-text"
                target="_blank"
                rel="noopener noreferrer"
                href={WHATSAPP.url + "?text=" + encodeURIComponent(detail)}
              >
                <MessageCircle size={18} />
                {ar ? "اسأل عن الباقة على واتساب" : "Ask on WhatsApp"}
              </a>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function Gallery({ shots, ar }: { shots: Shot[]; ar: boolean }) {
  const [i, setI] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = shots[i]!;
  const Back = ar ? ChevronRight : ChevronLeft,
    Next = ar ? ChevronLeft : ChevronRight;
  const step = (n: number) =>
    setI((old) => (old + n + shots.length) % shots.length);
  const controls = (
    <div className="aq-gallery-controls">
      <button aria-label={ar ? "السابق" : "Previous"} onClick={() => step(-1)}>
        <Back />
      </button>
      <span dir="ltr">
        {i + 1} / {shots.length}
      </span>
      <button aria-label={ar ? "التالي" : "Next"} onClick={() => step(1)}>
        <Next />
      </button>
    </div>
  );
  const picture = (
    <Image
      src={current.src}
      alt={current.alt}
      width={current.width}
      height={current.height}
      unoptimized
    />
  );
  return (
    <div className="aq-gallery">
      <div className="aq-gallery-index">
        {shots.map((shot, n) => (
          <button key={shot.src} aria-pressed={i === n} onClick={() => setI(n)}>
            {shot.caption.split(" — ")[0]}
          </button>
        ))}
      </div>
      <figure>
        <button
          type="button"
          className="aq-open-shot"
          onClick={() => dialog.current?.showModal()}
          aria-label={ar ? "تكبير الشاشة" : "Enlarge screenshot"}
        >
          {picture}
          <Maximize2 />
        </button>
        <figcaption>
          <span aria-live="polite">{current.caption}</span>
          {controls}
        </figcaption>
      </figure>
      <dialog
        ref={dialog}
        aria-label={current.alt}
        className="aq-zoom"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") step(ar ? -1 : 1);
          if (e.key === "ArrowLeft") step(ar ? 1 : -1);
        }}
      >
        <button
          className="aq-close"
          onClick={() => dialog.current?.close()}
          aria-label={ar ? "إغلاق" : "Close"}
        >
          <X />
        </button>
        <div>{picture}</div>
        {controls}
      </dialog>
    </div>
  );
}

export function MeetingLink({
  ar,
  courses = false,
}: {
  ar: boolean;
  courses?: boolean;
}) {
  return (
    <Link
      href={courses ? "/contact?product=courses" : "/contact"}
      className="aq-btn primary"
    >
      <CalendarDays size={19} />
      {ar ? "اطلب موعد شرح" : "Request a demo"}
    </Link>
  );
}
