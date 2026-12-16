"use client";

import { useEffect, useRef, useTransition, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Sparkles,
  X,
} from "lucide-react";

// [menu key, Arabic title, Arabic tip, English title, English tip]. Only keys present in `links`
// are shown; "dashboard" is the one route known without them.
type Step = readonly [string, string, string, string, string];

const DASHBOARD: Step = [
  "dashboard",
  "لوحة التحكم",
  "ابدأ من ملخص اليوم، أو اختار من خطوات الجولة القسم اللي يهمّك.",
  "Dashboard",
  "Start with today’s overview or jump to a section below.",
];

const QURAN: Step[] = [
  DASHBOARD,
  [
    "students",
    "الطلاب",
    "افتح صف أي طالب وشوف اشتراكه، والمعلّم المسؤول عنه، وتفاصيل حصصه.",
    "Students",
    "Open a student row to inspect their subscription, teacher and lessons.",
  ],
  // Not "schedule": in the navy look that item is the groups' board, empty in a one-to-one academy.
  [
    "calendarCentre",
    "التقويم",
    "اختار معلّم وشوف مواعيد حصصه. غيّر التاريخ عشان تراجع أسبوع تاني.",
    "Calendar",
    "Choose a teacher to check lesson times. Change the date to review another week.",
  ],
  [
    "attendance",
    "الحضور",
    "اختار الحصص الفردية أو المجموعات، وافتح حصة عشان تسجّل الحضور.",
    "Attendance",
    "Choose private or group lessons and open a lesson to take attendance.",
  ],
  [
    "invoices",
    "الفواتير",
    "افتح فاتورة لسه عليها رصيد وقارن إجمالي الفاتورة بالمبلغ المدفوع.",
    "Invoices",
    "Open an outstanding invoice and compare its total with the amount paid.",
  ],
  [
    "payroll",
    "رواتب المعلّمين",
    "حدّد فترة الحساب وافتح تفاصيل معلّم عشان تراجع الحصص اللي اتحسبت له.",
    "Payroll",
    "Select a pay period and open a teacher’s details to review the lessons counted.",
  ],
  [
    "teacherQuality",
    "أداء المعلّمين",
    "اختار معلّم وراجع تقييمات حصصه وملاحظات المشرف.",
    "Teacher quality",
    "Choose a teacher and review lesson ratings and supervisor notes.",
  ],
];

const CENTRE: Step[] = [
  DASHBOARD,
  [
    "groupsAll",
    "المجموعات",
    "افتح مجموعة وشوف مين بيدرّسها والطلاب المسجّلين فيها.",
    "Groups",
    "Open a group and review its teacher and enrolled students.",
  ],
  [
    "schedule",
    "الجدول الأسبوعي",
    "اختار معلّم وشوف مواعيد حصصه. غيّر التاريخ عشان تراجع أسبوع تاني.",
    "Timetable",
    "Choose a teacher to check lesson times. Change the date to review another week.",
  ],
  [
    "groupsLessons",
    "حصص المجموعات",
    "اختار مجموعة وراجع حصصها حسب التاريخ.",
    "Group lessons",
    "Choose a group and check its lessons by date.",
  ],
  [
    "groupsPayments",
    "مدفوعات المجموعات",
    "افتح مجموعة وراجع اشتراكات الطلاب والمبالغ المتبقية عليهم.",
    "Group payments",
    "Open a group to review subscriptions and outstanding balances.",
  ],
  [
    "accountingArrears",
    "المتأخرات",
    "راجع المبالغ المستحقة وحدّد مين محتاج متابعة للتحصيل.",
    "Arrears",
    "Check outstanding amounts to decide which payments to follow up.",
  ],
  [
    "accountingTreasury",
    "الخزنة",
    "راجع حركة الخزنة وقارن المبالغ اللي دخلت بالمصروفات.",
    "Treasury",
    "Review treasury transactions and compare incoming payments with expenses.",
  ],
  [
    "teacherQuality",
    "أداء المعلّمين",
    "اختار معلّم وراجع تقييمات حصصه وملاحظات المشرف.",
    "Teacher quality",
    "Choose a teacher and review lesson ratings and supervisor notes.",
  ],
];

const UI = {
  ar: {
    label: "جولة تعريفية",
    welcome: "أهلاً بيك في النسخة التجريبية!",
    intro: (n: number) =>
      `استكشف النظام في ${n} خطوات. تقدر تتخطّى الجولة وترجع لها في أي وقت.`,
    start: "ابدأ الجولة",
    skip: "تخطّي الجولة",
    next: "التالي",
    back: "السابق",
    finish: "إنهاء الجولة",
    replay: "إعادة الجولة",
    tasks: "اختار خطوة",
    step: "خطوة",
  },
  en: {
    label: "Product tour",
    welcome: "Welcome to the demo!",
    intro: (n: number) =>
      `Take a quick ${n}-step tour of what you'll use every day — it never blocks your work.`,
    start: "Start tour",
    skip: "Skip tour",
    next: "Next",
    back: "Back",
    finish: "Done",
    replay: "Restart tour",
    tasks: "Choose a step",
    step: "Step",
  },
};

type Status = "welcome" | "active" | "compact";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const ghost = `inline-flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground hover:bg-muted-foreground/10 hover:text-primary disabled:opacity-40 disabled:pointer-events-none ${focus}`;
const solid = `inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1 font-medium text-primary-foreground hover:bg-primary/90 ${focus}`;

export function ShowcaseTour({
  centre,
  academyId,
  links,
}: {
  centre: boolean;
  academyId: string;
  links: Record<string, string>;
}) {
  const locale = useLocale();
  const ar = locale.startsWith("ar");
  const t = ar ? UI.ar : UI.en;
  const router = useRouter();
  const pathname = usePathname();
  const storageKey = `showcase-tour:${academyId}`;
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, startTransition] = useTransition();
  const activeButton = useRef<HTMLButtonElement>(null);

  // Strip query, hash, trailing slash and a leading locale segment so links and pathname compare.
  const norm = (href: string) =>
    href
      .split(/[?#]/)[0]!
      .replace(new RegExp(`^/${locale}(?=/|$)`), "")
      .replace(/\/$/, "") || "/";

  const seen = new Set<string>();
  const steps = (centre ? CENTRE : QURAN).flatMap(
    ([key, arT, arTip, enT, enTip]) => {
      const href = key === "dashboard" ? "/dashboard" : links[key];
      if (!href || seen.has(norm(href))) return [];
      seen.add(norm(href));
      return [{ key, href, title: ar ? arT : enT, tip: ar ? arTip : enTip }];
    },
  );

  // The longest step path the current page sits under, or -1 when it is off the tour.
  const matchIndex = (path: string) => {
    const p = norm(path);
    let best = -1;
    let len = -1;
    steps.forEach((s, i) => {
      const h = norm(s.href);
      if (
        (p === h || (s.key !== "groupsAll" && p.startsWith(`${h}/`))) &&
        h.length > len
      )
        [best, len] = [i, h.length];
    });
    return best;
  };

  const remember = (off: boolean) => {
    try {
      if (off) sessionStorage.setItem(storageKey, "off");
      else sessionStorage.removeItem(storageKey);
    } catch {}
  };

  // Read the dismissal after mount only, so server and client render the same (nothing).
  useEffect(() => {
    let off = false;
    try {
      off = sessionStorage.getItem(storageKey) === "off";
    } catch {}
    setStatus(off ? "compact" : "welcome");
  }, [storageKey]);

  // Derive the tip from the committed URL, including browser back/forward.
  const current = matchIndex(pathname);
  useEffect(() => {
    if (status === "active" && current < 0 && !pending) {
      setStatus("compact");
      try {
        sessionStorage.setItem(storageKey, "off");
      } catch {}
    }
  }, [current, pending, status, storageKey]);
  useEffect(() => {
    if (status === "active")
      activeButton.current?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
  }, [status, current]);

  if (!status || steps.length === 0) return null;

  const go = (index: number) => {
    const target = steps[index];
    if (!target) return;
    setStatus("active");
    remember(false);
    if (norm(pathname) !== norm(target.href))
      startTransition(() => router.push(target.href));
  };
  const dismiss = () => {
    setStatus("compact");
    remember(true);
  };
  const resume = () => go(0);

  const i = Math.max(0, current);
  const step = steps[i]!;
  const last = i === steps.length - 1;

  return (
    <section
      aria-busy={pending}
      dir={ar ? "rtl" : "ltr"}
      aria-label={t.label}
      className="shrink-0 border-b border-border bg-background text-sm"
    >
      {status === "compact" ? (
        <div className="flex justify-end px-3 py-1">
          <button
            type="button"
            onClick={resume}
            className={`${ghost} rounded-full border border-border text-xs`}
          >
            <Compass className="size-3.5" aria-hidden />
            {t.replay}
          </button>
        </div>
      ) : status === "welcome" ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          <p className="min-w-0 flex-1 basis-56">
            <strong className="font-semibold">{t.welcome}</strong>{" "}
            <span className="text-muted-foreground">
              {t.intro(steps.length)}
            </span>
          </p>
          <div className="ms-auto flex shrink-0 gap-1">
            <button type="button" onClick={() => go(0)} className={solid}>
              {t.start}
            </button>
            <button type="button" onClick={dismiss} className={ghost}>
              {t.skip}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2 px-3 py-2 bg-primary/5">
          <div className="flex items-start gap-2">
            <span
              aria-label={`${t.step} ${i + 1} / ${steps.length}`}
              className="mt-0.5 shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium tabular-nums text-primary"
            >
              {i + 1}/{steps.length}
            </span>
            <p aria-live="polite" className="min-w-0 flex-1 leading-relaxed">
              <strong className="font-semibold">{step.title}</strong>{" "}
              <span className="text-muted-foreground">{step.tip}</span>
            </p>
            <button
              type="button"
              onClick={dismiss}
              aria-label={t.skip}
              title={t.skip}
              className={`${ghost} shrink-0 px-1`}
            >
              <span className="hidden sm:inline">{t.skip}</span>
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <nav
              aria-label={t.tasks}
              className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]"
            >
              {steps.map((s, n) => (
                <button
                  key={s.key}
                  ref={n === i ? activeButton : undefined}
                  type="button"
                  onClick={() => go(n)}
                  aria-current={n === i ? "step" : undefined}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs ${focus} ${n === i ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-primary"}`}
                >
                  {s.title}
                </button>
              ))}
            </nav>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                onClick={() => go(i - 1)}
                disabled={i === 0}
                aria-label={t.back}
                title={t.back}
                className={`${ghost} px-1`}
              >
                <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
              </button>
              {last ? (
                <button type="button" onClick={dismiss} className={solid}>
                  <Check className="size-4" aria-hidden />
                  {t.finish}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => go(i + 1)}
                  className={solid}
                >
                  {t.next}
                  <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
