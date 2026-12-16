"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Pause, Maximize } from "lucide-react";

import "./hero-reel.css";

type Chapter = { at: number; en: string; ar: string };

const CHAPTERS: Chapter[] = [
  { at: 0, en: "Dashboard", ar: "الرئيسية" },
  { at: 3, en: "Find student", ar: "بحث عن طالب" },
  { at: 7.52, en: "New invoice", ar: "إنشاء فاتورة" },
  { at: 17.04, en: "Payment", ar: "تسجيل الدفع" },
];

type IOSVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

export function HeroReel({ ar }: { ar: boolean }) {
  const wrapRef = useRef<HTMLElement>(null);
  const videoRef = useRef<IOSVideo>(null);
  const userPaused = useRef(false);
  const inView = useRef(true);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState(0);
  const [second, setSecond] = useState(0);

  const t = (en: string, arText: string) => (ar ? arText : en);

  useEffect(() => {
    const el = wrapRef.current,
      v = videoRef.current;
    if (!el || !v) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      if (
        !inView.current ||
        document.hidden ||
        mq.matches ||
        userPaused.current
      )
        v.pause();
      else v.play().catch(() => {});
    };
    const io = new IntersectionObserver(([e]) => {
      inView.current = !!e?.isIntersecting;
      sync();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    mq.addEventListener("change", sync);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
      mq.removeEventListener("change", sync);
    };
  }, []);

  const onTime = () => {
    const v = videoRef.current;
    if (!v || !v.duration) return;
    setSecond(Math.floor(v.currentTime));
    setProgress((v.currentTime / v.duration) * 100);
    let idx = 0;
    for (let i = 0; i < CHAPTERS.length; i++)
      if (v.currentTime >= CHAPTERS[i]!.at) idx = i;
    setActive(idx);
  };

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      userPaused.current = false;
      v.play().catch(() => {});
    } else {
      userPaused.current = true;
      v.pause();
    }
  };

  const seek = (at: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = at;
    userPaused.current = false;
    v.play().catch(() => {});
  };

  const fullscreen = () => {
    const v = videoRef.current;
    const el = wrapRef.current;
    if (!v || !el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el.requestFullscreen)
      el.requestFullscreen().catch(() => v.webkitEnterFullscreen?.());
    else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
  };

  return (
    <section
      ref={wrapRef}
      className="cin-root"
      data-playing={playing}
      dir={ar ? "rtl" : "ltr"}
      aria-label={t("Product tour", "جولة في المنتج")}
    >
      <nav className="cin-chapters" aria-label={t("Chapters", "الفصول")}>
        {CHAPTERS.map((c, i) => (
          <button
            key={c.at}
            type="button"
            className={`cin-chapter${i === active ? " cin-chapter--active" : ""}`}
            onClick={() => seek(c.at)}
            aria-current={i === active ? "true" : undefined}
          >
            <span className="cin-chapter-num">0{i + 1}</span>
            <span className="cin-chapter-label">{ar ? c.ar : c.en}</span>
          </button>
        ))}
      </nav>
      <div className="cin-stage">
        <video
          ref={videoRef}
          className="cin-video"
          src="/marketing/academy-day.mp4"
          poster="/marketing/academy-day.webp"
          muted
          playsInline
          loop
          preload="metadata"
          width={1440}
          height={820}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={onTime}
          onClick={toggle}
          aria-label={t("Academy day recording", "تسجيل يوم في الأكاديمية")}
        />
        <div className="cin-caption" key={active + ":" + String(second >= 22)}>
          {second >= 22
            ? t(
                "Collected total · EGP 1,050",
                "إجمالي التحصيل وصل لـ١٬٠٥٠ جنيه",
              )
            : second >= 20
              ? t("Paid in full", "اتسدّدت الفاتورة بالكامل")
              : active === 3
                ? t("Record a cash payment", "تسجيل السداد نقدًا")
                : second >= 16
                  ? t("Payment link ready", "رابط الدفع جاهز")
                  : active === 2
                    ? t("Issue an EGP 450 invoice", "فاتورة اشتراك بـ٤٥٠ جنيه")
                    : active === 1
                      ? t("Find Ali by name", "البحث عن علي بالاسم")
                      : t("Inside the academy", "من داخل الأكاديمية")}
        </div>
        <div className="cin-controls">
          <button
            type="button"
            className="cin-btn cin-toggle"
            onClick={toggle}
            aria-pressed={playing}
            aria-label={playing ? t("Pause", "إيقاف مؤقت") : t("Play", "تشغيل")}
          >
            {playing ? (
              <Pause size={18} aria-hidden />
            ) : (
              <Play size={18} aria-hidden />
            )}
          </button>
          <span className="cin-time" dir="ltr">
            0:{String(second).padStart(2, "0")} / 0:25
          </span>
          <div className="cin-progress" role="presentation">
            <div
              className="cin-progress-bar"
              style={{ width: `${progress}%` }}
            />
          </div>
          <button
            type="button"
            className="cin-btn cin-full"
            onClick={fullscreen}
            aria-label={t("Fullscreen", "ملء الشاشة")}
          >
            <Maximize size={18} aria-hidden />
          </button>
        </div>
      </div>
      <p className="cin-note">
        {t(
          "Recorded in a demo academy",
          "تسجيل من داخل النظام ببيانات تجريبية",
        )}
      </p>
    </section>
  );
}
