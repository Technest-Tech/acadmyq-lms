"use client";
import { useState, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  CalendarDays,
  Play,
  X,
  Maximize2,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import type { Shot } from "@/content/marketing/types";

export function Film({
  ar,
  spotlight = false,
}: {
  ar: boolean;
  spotlight?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  return (
    <>
      <button
        type="button"
        className={spotlight ? "aq-film-link" : "aq-btn light"}
        onClick={() => {
          dialog.current?.showModal();
          void player.current?.play().catch(() => {});
        }}
      >
        {spotlight ? (
          <>
            <span className="aq-play-still">
              <Image
                src="/marketing/workspace/schedule.webp"
                unoptimized
                alt=""
                width={160}
                height={90}
              />
              <Play fill="currentColor" size={18} />
            </span>
            <span>
              <strong>
                {ar ? "شوف النظام في ٤٤ ثانية" : "Watch the 44-second overview"}
              </strong>
              <small>
                {ar
                  ? "٧ عمليات من داخل الأكاديمية"
                  : "7 real workflows · Arabic"}
              </small>
            </span>
          </>
        ) : (
          <>
            <Play fill="currentColor" size={16} />
            {ar ? "شاهد الفيديو" : "Watch video"}
          </>
        )}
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
          src="/marketing/films/tour.mp4"
        />
      </dialog>
    </>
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
            {(ar
              ? [
                  "الموقع",
                  "الكورسات",
                  "المحتوى",
                  "الدروس",
                  "الاختبار",
                  "الشهادة",
                ]
              : [
                  "Website",
                  "Catalog",
                  "Content",
                  "Lessons",
                  "Quiz",
                  "Certificate",
                ])[n] ?? shot.caption}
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
      href={"/contact?product=" + (courses ? "courses" : "management")}
      className="aq-btn primary"
    >
      <CalendarDays size={19} />
      {ar ? "احجز مكالمة أو ميتنج" : "Book a call or meeting"}
    </Link>
  );
}
