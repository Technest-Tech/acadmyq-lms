"use client";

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
    key: "dashboard",
    icon: LayoutDashboard,
    label: { ar: "لوحة التحكم", en: "Overview" },
    benefit: {
      ar: "حصص اليوم وحسابات الشهر في نظرة واحدة",
      en: "Today’s lessons and this month’s finances",
    },
    check: {
      ar: "شوف عدد الحصص اللي لسه محتاجة تسجيل حضور، وقارن التحصيل بالمستحقات.",
      en: "Check which lessons still need attendance and compare payments received with outstanding balances.",
    },
  },
  {
    key: "students",
    icon: Users,
    label: { ar: "الطلاب", en: "Students" },
    benefit: {
      ar: "كل طالب ومعلّمه واشتراكه في صف واحد",
      en: "See each student alongside their teacher and plan",
    },
    check: {
      ar: "ابحث بالاسم أو اختار معلّم عشان توصل لطلابك وتراجع تفاصيل اشتراكاتهم.",
      en: "Search by name or filter by teacher to check enrolment and subscription details.",
    },
  },
  {
    key: "schedule",
    icon: CalendarDays,
    label: { ar: "الجدول", en: "Schedule" },
    benefit: {
      ar: "أسبوع الأكاديمية قدّامك",
      en: "Your teaching week at a glance",
    },
    check: {
      ar: "شوف توزيع الحصص على أيام الأسبوع ومواعيد كل طالب، وحدّد أوقات الزحمة.",
      en: "See lesson times for each student and spot the busiest hours across the week.",
    },
  },
  {
    key: "attendance",
    icon: ClipboardCheck,
    label: { ar: "الحضور", en: "Attendance" },
    benefit: {
      ar: "مين حضر ومين لسه ما اتسجّلش؟",
      en: "Who attended and which lessons still need a mark?",
    },
    check: {
      ar: "راجع حصص اليوم، وافتح الحصص المعلّقة عشان تكمّل تسجيل الحضور.",
      en: "Review today’s lessons and open pending sessions to finish taking attendance.",
    },
  },
  {
    key: "invoices",
    icon: ReceiptText,
    label: { ar: "الفواتير", en: "Invoices" },
    benefit: {
      ar: "من الحصص اللي اتقدّمت لفاتورة وليّ الأمر",
      en: "From completed lessons to family invoices",
    },
    check: {
      ar: "اختار الشهر وشوف الفواتير التلقائية وحالة كل فاتورة والمبلغ المطلوب.",
      en: "Select a month to review automatic invoices, their status and the amount billed.",
    },
  },
  {
    key: "payroll",
    icon: Wallet,
    label: { ar: "الرواتب", en: "Payroll" },
    benefit: {
      ar: "كل معلّم له كام عن الفترة دي؟",
      en: "How much is each teacher owed?",
    },
    check: {
      ar: "حدّد فترة الحساب وراجع ساعات التدريس والخصومات وصافي المستحق لكل معلّم.",
      en: "Choose a pay period to review teaching hours, deductions and net pay for each teacher.",
    },
  },
  {
    key: "quality",
    icon: ShieldCheck,
    label: { ar: "أداء المعلّمين", en: "Teacher performance" },
    benefit: {
      ar: "اعرف مين محتاج متابعة من فريق التدريس",
      en: "See where teachers need support",
    },
    check: {
      ar: "راجع تقييم الشهر لكل معلّم وتابع انتظامه في الحصص وتسليم التقارير.",
      en: "Review each teacher’s monthly score, punctuality and reporting.",
    },
  },
];

const COPY = {
  title: { ar: "شوف نظام الإدارة من جوّه", en: "See inside the workspace" },
  intro: {
    ar: "اختار الميزة اللي تهمّك وكبّر الصورة عشان تشوف تفاصيلها ببيانات تجريبية.",
    en: "Select a feature and enlarge the screenshot to explore it with sample data.",
  },
  picker: { ar: "مميزات النظام", en: "Workspace areas" },
  sample: { ar: "بيانات تجريبية", en: "Sample records" },

  enlarge: { ar: "كبّر الصورة", en: "Enlarge" },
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
    if (event.key === forward) next = active === last ? 0 : active + 1;
    else if (event.key === backward) next = active === 0 ? last : active - 1;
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
      className="aq-width aq-fg"
      dir={ar ? "rtl" : "ltr"}
      lang={ar ? "ar-EG" : "en"}
      aria-labelledby={`${baseId}-title`}
    >
      <header className="aq-fg-head">
        <h2 id={`${baseId}-title`} className="aq-fg-title">
          {t(COPY.title)}
        </h2>
        <p className="aq-fg-intro">{t(COPY.intro)}</p>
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
        role="tabpanel"
        aria-labelledby={tabId(feature.key)}
      >
        <div className="aq-fg-copy" aria-live="polite">
          <h3 className="aq-fg-benefit">{t(feature.benefit)}</h3>
          <p className="aq-fg-check">{t(feature.check)}</p>
        </div>

        <figure className="aq-fg-figure">
          <button
            ref={triggerRef}
            type="button"
            className="aq-fg-shot"
            onClick={openZoom}
            aria-haspopup="dialog"
          >
            <Image
              key={feature.key}
              className="aq-fg-shot-img"
              src={src}
              alt={alt}
              width={WIDTH}
              height={HEIGHT}
              unoptimized
            />

            <span className="aq-fg-enlarge">
              <Maximize2 aria-hidden="true" size={16} strokeWidth={2} />
              {t(COPY.enlarge)}
            </span>
          </button>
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
