"use client";

import { Film } from "./sales-controls";
import Image from "next/image";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  CalendarDays,
  ClipboardCheck,
  LayoutDashboard,
  Maximize2,
  ReceiptText,
  ShieldCheck,
  Users,
  Wallet,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import "./feature-gallery.css";

type Text = { ar: string; en: string };

type Feature = {
  key:
    | "dashboard"
    | "students"
    | "schedule"
    | "attendance"
    | "invoices"
    | "payroll"
    | "quality";
  icon: LucideIcon;
  label: Text;
  benefit: Text;
  check: Text;
};

const FEATURES: readonly Feature[] = [
  {
    key: "attendance",
    icon: ClipboardCheck,
    label: { ar: "الحضور", en: "Attendance" },
    benefit: {
      ar: "سجّل الحضور واكتب تقرير الحصة",
      en: "Record attendance and lesson notes",
    },
    check: {
      ar: "اختار نتيجة الحصة واكتب اللي اتشرح. التقرير بيتحفظ مع الحصة نفسها.",
      en: "Mark the lesson and save the report with it.",
    },
  },
  {
    key: "students",
    icon: Users,
    label: { ar: "الطلاب", en: "Students" },
    benefit: {
      ar: "طالب جديد؟ ابدأ بحصة تجريبية",
      en: "Register a trial student",
    },
    check: {
      ar: "سجّل بيانات الطالب واختار نوع الحساب. هتلاقيه ضمن الطلاب التجريبيين.",
      en: "Enter the student details and see the trial count update.",
    },
  },
  {
    key: "schedule",
    icon: CalendarDays,
    label: { ar: "الجدول", en: "Schedule" },
    benefit: {
      ar: "من جدول الأسبوع لتفاصيل حصة واحدة",
      en: "From a full week to one lesson",
    },
    check: {
      ar: "اختار عرض اليوم وافتح الحصة عشان تشوف المعلّم والوقت وحالة الحضور.",
      en: "Open the day view to check the teacher, time and attendance.",
    },
  },
  {
    key: "invoices",
    icon: ReceiptText,
    label: { ar: "الفواتير", en: "Invoices" },
    benefit: {
      ar: "من فاتورة جديدة لحدّ التحصيل",
      en: "From invoice to payment",
    },
    check: {
      ar: "حدّد المبلغ واعمل رابط للدفع. سجّل السداد وتابع إجمالي التحصيل.",
      en: "Create a payment link, record payment and check your total.",
    },
  },
  {
    key: "quality",
    icon: ShieldCheck,
    label: { ar: "أداء المعلّمين", en: "Performance" },
    benefit: { ar: "تابع التزام كل معلّم", en: "Review teacher performance" },
    check: {
      ar: "ابحث باسم المعلّم وافتح تفاصيل التقييم ومواعيد تسليم التقارير.",
      en: "Find a teacher and review their scores and report timing.",
    },
  },
  {
    key: "payroll",
    icon: Wallet,
    label: { ar: "الرواتب", en: "Payroll" },
    benefit: {
      ar: "راجع تفاصيل راتب كل معلّم",
      en: "Check a teacher’s payslip",
    },
    check: {
      ar: "حدّد الفترة وافتح كشف الراتب عشان تراجع الساعات والمستحقات.",
      en: "Choose the pay period, then check teaching hours and amounts due.",
    },
  },
  {
    key: "dashboard",
    icon: LayoutDashboard,
    label: { ar: "لوحة التحكم", en: "Overview" },
    benefit: {
      ar: "شوف إيراداتك ومصاريفك مع بعض",
      en: "Compare income and costs",
    },
    check: {
      ar: "من لوحة التحكم، افتح الإحصائيات المالية وقارن الإيرادات بالتكاليف.",
      en: "Open financial reports from your dashboard and compare income and costs.",
    },
  },
];
const COPY = {
  title: { ar: "يوم في أكاديميتك", en: "A day at your academy" },
  intro: {
    ar: "اختار الميزة وشوف خطواتها في النظام ببيانات تجريبية.",
    en: "Choose a feature to watch it in action with sample data.",
  },
  picker: { ar: "مميزات النظام", en: "Workspace areas" },
  sample: { ar: "بيانات تجريبية", en: "Sample records" },

  enlarge: { ar: "تفاصيل الشاشة", en: "Inspect screen" },
  fit: { ar: "على قد الشاشة", en: "Fit to screen" },
  actual: { ar: "المقاس الحقيقي", en: "Actual size" },
  close: { ar: "اقفل", en: "Close" },
  panHint: {
    ar: "مرّر داخل الصورة عشان تشوف باقي التفاصيل",
    en: "Scroll to explore the full image",
  },
} satisfies Record<string, Text>;

const WIDTH = 1512;
const HEIGHT = 767;

function FeatureMovie({
  name,
  label,
  blocked,
  next,
}: {
  name: string;
  label: string;
  blocked: boolean;
  next: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const paused = useRef(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video
      .closest<HTMLElement>(".aq-cinema")
      ?.style.setProperty("--watched", "0");
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const sync = () => {
      if (
        !visible ||
        document.hidden ||
        blocked ||
        document.querySelector(".aq dialog[open]") ||
        mq.matches
      )
        video.pause();
      else if (!paused.current && !video.ended)
        void video.play().catch(() => {});
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = (entry?.intersectionRatio ?? 0) >= 0.32;
        sync();
      },
      { threshold: [0, 0.32] },
    );
    observer.observe(video);
    const modals = new MutationObserver(sync);
    document
      .querySelectorAll(".aq dialog")
      .forEach((dialog) =>
        modals.observe(dialog, { attributes: true, attributeFilter: ["open"] }),
      );
    mq.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    const remember = () => {
      if (
        visible &&
        !document.hidden &&
        !blocked &&
        !video.ended &&
        !document.querySelector(".aq dialog[open]")
      )
        paused.current = true;
    };
    video.addEventListener("pause", remember);
    return () => {
      observer.disconnect();
      modals.disconnect();
      video.removeEventListener("pause", remember);
      document.removeEventListener("visibilitychange", sync);
      mq.removeEventListener("change", sync);
    };
  }, [blocked]);
  const poster = "/marketing/workspace/" + name + ".webp";
  if (failed)
    return (
      <Image width={1512} height={767} src={poster} alt={label} unoptimized />
    );
  return (
    <video
      className="aq-movie"
      onTimeUpdate={(event) => {
        const v = event.currentTarget;
        if (v.duration)
          v.closest<HTMLElement>(".aq-cinema")?.style.setProperty(
            "--watched",
            String(v.currentTime / v.duration),
          );
      }}
      ref={ref}
      controls
      muted
      playsInline
      preload="none"
      poster={poster}
      src={"/marketing/films/" + name + ".mp4"}
      aria-label={label}
      onPlay={() => {
        paused.current = false;
      }}
      onError={() => setFailed(true)}
      onEnded={() => {
        if (
          !document.fullscreenElement &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches &&
          !ref.current?.matches(":focus")
        )
          next();
      }}
    />
  );
}

export function FeatureGallery({ ar }: { ar: boolean }) {
  const [active, setActive] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [fit, setFit] = useState(false);

  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const t = (text: Text) => (ar ? text.ar : text.en);

  useEffect(() => {
    // The rightmost 272px of each capture contain the workspace sidebar.
    // Start narrow screens on the content, leaving the whole image pannable.
    const viewport = viewportRef.current;
    if (zoomOpen && viewport)
      viewport.scrollTo({
        left: !fit && viewport.clientWidth < 900 ? -272 : 0,
        top: 0,
      });
  }, [zoomOpen, fit]);

  const feature = FEATURES[active];
  if (!feature) return null;

  const tabId = (key: Feature["key"]) => `${baseId}-tab-${key}`;
  const panelId = `${baseId}-panel`;
  const zoomTitleId = `${baseId}-zoom-title`;
  const src = `/marketing/workspace/${feature.key}.webp`;
  const alt = ar
    ? `شاشة ${feature.label.ar} ببيانات تجريبية`
    : `${feature.label.en} screen with sample data`;

  const select = (index: number) => {
    setActive(index);
    tabRefs.current[index]?.focus({ preventScroll: true });
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = FEATURES.length - 1;
    const forward = ar ? "ArrowLeft" : "ArrowRight";
    const backward = ar ? "ArrowRight" : "ArrowLeft";
    let next: number | null = null;
    if (event.key === forward || event.key === "ArrowDown")
      next = active === last ? 0 : active + 1;
    else if (event.key === backward || event.key === "ArrowUp")
      next = active === 0 ? last : active - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    if (next === null) return;
    event.preventDefault();
    select(next);
  };

  const openZoom = () => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    setFit(window.innerWidth >= 900);
    setZoomOpen(true);
    dialog.showModal();
  };

  const closeZoom = () => dialogRef.current?.close();

  const onDialogClose = () => {
    setZoomOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  // Clicks that land on the dialog element itself are on the backdrop.
  const onDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) closeZoom();
  };

  return (
    <section
      id="features"
      className="aq-width aq-fg aq-cinema"
      dir={ar ? "rtl" : "ltr"}
      lang={ar ? "ar-EG" : "en"}
      aria-labelledby={`${baseId}-title`}
    >
      <header className="aq-fg-head">
        <h2 id={`${baseId}-title`} className="aq-fg-title">
          {t(COPY.title)}
        </h2>
        <p className="aq-fg-intro">{t(COPY.intro)}</p>
        <Film ar={ar} spotlight />
      </header>

      <div
        className="aq-fg-tabs"
        role="tablist"
        aria-label={t(COPY.picker)}
        onKeyDown={onTabKeyDown}
      >
        {FEATURES.map((item, index) => {
          const Icon = item.icon;
          const selected = index === active;
          return (
            <button
              key={item.key}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              id={tabId(item.key)}
              type="button"
              role="tab"
              className="aq-fg-tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(index)}
            >
              <Icon aria-hidden="true" size={18} strokeWidth={2} />
              <span>{t(item.label)}</span>
            </button>
          );
        })}
      </div>

      <div
        id={panelId}
        className="aq-fg-panel"
        data-screen={feature.key}
        role="tabpanel"
        aria-labelledby={tabId(feature.key)}
      >
        <div className="aq-fg-copy" aria-live="polite">
          <h3 className="aq-fg-benefit">{t(feature.benefit)}</h3>
          <p className="aq-fg-check">{t(feature.check)}</p>
        </div>

        <figure className="aq-screen">
          <FeatureMovie
            key={feature.key}
            name={feature.key}
            label={t(feature.benefit)}
            blocked={zoomOpen}
            next={() => {
              if (
                !tabRefs.current.some((tab) => tab === document.activeElement)
              )
                setActive((active + 1) % FEATURES.length);
            }}
          />
          <figcaption>
            <span dir="ltr">
              {String(active + 1).padStart(2, "0")} /{" "}
              {String(FEATURES.length).padStart(2, "0")}
            </span>
            <button
              type="button"
              ref={triggerRef}
              onClick={openZoom}
              aria-haspopup="dialog"
            >
              <Maximize2 aria-hidden size={15} />
              {t(COPY.enlarge)}
            </button>
          </figcaption>
        </figure>
      </div>

      <dialog
        ref={dialogRef}
        className="aq-fg-zoom"
        aria-labelledby={zoomTitleId}
        onClose={onDialogClose}
        onClick={onDialogClick}
      >
        <div className="aq-fg-zoom-inner">
          <div className="aq-fg-zoom-bar">
            <p id={zoomTitleId} className="aq-fg-zoom-title">
              {t(feature.label)}{" "}
              <span className="aq-fg-zoom-sample">· {t(COPY.sample)}</span>
            </p>
            <div className="aq-fg-zoom-actions">
              <button
                type="button"
                className="aq-fg-zoom-btn"
                onClick={() => setFit((value) => !value)}
              >
                {fit ? (
                  <ZoomIn aria-hidden="true" size={18} />
                ) : (
                  <ZoomOut aria-hidden="true" size={18} />
                )}
                <span>{fit ? t(COPY.actual) : t(COPY.fit)}</span>
              </button>

              <button
                type="button"
                className="aq-fg-zoom-btn aq-fg-zoom-close"
                onClick={closeZoom}
                aria-label={t(COPY.close)}
              >
                <X aria-hidden="true" size={20} />
              </button>
            </div>
          </div>
          <div
            ref={viewportRef}
            className="aq-fg-zoom-view"
            data-fit={fit ? "" : undefined}
            tabIndex={0}
            role="group"
            aria-label={fit ? alt : `${alt}. ${t(COPY.panHint)}`}
          >
            {zoomOpen && (
              <Image
                key={feature.key}
                className="aq-fg-zoom-img"
                src={src}
                alt={alt}
                width={WIDTH}
                height={HEIGHT}
                unoptimized
              />
            )}
          </div>
          {!fit && <p className="aq-fg-zoom-hint">{t(COPY.panHint)}</p>}
        </div>
      </dialog>
    </section>
  );
}
