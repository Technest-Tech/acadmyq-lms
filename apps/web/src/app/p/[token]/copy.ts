/**
 * The parent page's words and number/date formatting. Deliberately NOT next-intl: the page's
 * language is the PARENT's choice (`?lang=`), not the staff locale cookie that drives the app — the
 * same reason the report card keeps its own copy.
 */
import type { PortalAttendanceMark, PortalHomeworkStatus, PortalInvoice, PortalLessonStatus } from "@/lib/portal-api";
import { formatMoney } from "@/lib/money";
import type { LevelLabel } from "@/lib/levels";

export type Lang = "ar" | "en";

/** The parent's language choice, remembered by the switch on the page — never the staff locale. */
export const PARENT_LANG_COOKIE = "parent_lang";

export function isLang(value: unknown): value is Lang {
  return value === "ar" || value === "en";
}

/** Arabic shows Arabic-Indic digits, like the invoice page the parent also receives. */
function locale(lang: Lang): string {
  return lang === "ar" ? "ar-EG-u-nu-arab" : "en-GB";
}

export function num(n: number, lang: Lang): string {
  return new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 1 }).format(n);
}

export function money(minor: number, currency: string, lang: Lang): string {
  return formatMoney({ amount: minor, currency }, lang, { trimZeroDecimals: true });
}

/** Arabic counts agree with the number (حصة / حصتان / ٣ حصص / ١١ حصة), so plurals are ruled. */
function counted(n: number, lang: Lang, ar: { one: string; two: string; few: string; many: string }, en: [string, string]): string {
  if (lang === "en") return `${num(n, lang)} ${n === 1 ? en[0] : en[1]}`;
  switch (new Intl.PluralRules("ar").select(n)) {
    case "one":
      return ar.one;
    case "two":
      return ar.two;
    case "few":
      return `${num(n, lang)} ${ar.few}`;
    default:
      return `${num(n, lang)} ${ar.many}`;
  }
}

export function lessons(n: number, lang: Lang): string {
  return counted(n, lang, { one: "حصة واحدة", two: "حصتان", few: "حصص", many: "حصة" }, ["lesson", "lessons"]);
}

export function hours(minutes: number, lang: Lang): string {
  const h = Math.round((minutes / 60) * 10) / 10;
  if (!Number.isInteger(h)) return lang === "ar" ? `${num(h, lang)} ساعة` : `${num(h, lang)} hrs`;
  return counted(h, lang, { one: "ساعة واحدة", two: "ساعتان", few: "ساعات", many: "ساعة" }, ["hour", "hours"]);
}

function homeworks(n: number, lang: Lang): string {
  return counted(n, lang, { one: "واجب واحد", two: "واجبان", few: "واجبات", many: "واجباً" }, ["homework", "homeworks"]);
}

/** "240 KB" / "1.4 MB" — a file's size beside its name. */
export function fileSize(bytes: number, lang: Lang): string {
  const mb = bytes / 1_048_576;
  if (mb >= 1) return lang === "ar" ? `${num(Math.round(mb * 10) / 10, lang)} م.ب` : `${num(Math.round(mb * 10) / 10, lang)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return lang === "ar" ? `${num(kb, lang)} ك.ب` : `${num(kb, lang)} KB`;
}

export function minutesText(n: number, lang: Lang): string {
  return lang === "ar" ? `${num(n, lang)} دقيقة` : `${num(n, lang)} min`;
}

// ── Dates & times, in the viewer's own time zone ────────────────────────────

/** "2026-06-18" for an instant in `tz` — the key lessons are grouped by. */
export function dayKey(iso: string | number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso),
  );
}

export function timeText(iso: string, tz: string, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function dateText(iso: string, tz: string, lang: Lang, withWeekday = true): string {
  return new Intl.DateTimeFormat(locale(lang), {
    timeZone: tz,
    weekday: withWeekday ? "long" : undefined,
    day: "numeric",
    month: "long",
  }).format(new Date(iso));
}

/** "15 Sept" — for the narrow date column of the lesson history. */
export function shortDate(iso: string, tz: string, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { timeZone: tz, day: "numeric", month: "short" }).format(new Date(iso));
}

/** "Today" / "Tomorrow" / "Thursday 19 June" — how a parent thinks about the week ahead. */
export function dayLabel(iso: string, tz: string, now: number, lang: Lang): string {
  const key = dayKey(iso, tz);
  if (key === dayKey(now, tz)) return COPY[lang].today;
  if (key === dayKey(now + 86_400_000, tz)) return COPY[lang].tomorrow;
  return dateText(iso, tz, lang);
}

export function monthText(year: number, month: number, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

/** "2026-05" → "May 2026". */
export function yearMonthText(ym: string, lang: Lang): string {
  const [y, m] = ym.split("-").map(Number);
  return monthText(y ?? 1970, m ?? 1, lang);
}

// ── A group's weekly timetable: a weekday and a wall-clock time, no zone to convert ──────────────

/** Sunday 7 June 2026 — any week will do; `weekday` 0–6 counts from it. */
const A_SUNDAY = Date.UTC(2026, 5, 7);

/** "الاثنين" / "Monday" for a slot's weekday (0 = Sunday). */
export function weekdayName(weekday: number, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { weekday: "long", timeZone: "UTC" }).format(
    new Date(A_SUNDAY + weekday * 86_400_000),
  );
}

/** "17:00" on the academy's clock → "٥:٠٠ م" / "5:00 pm". It is the centre's wall time, so no zone shift. */
export function wallTime(hm: string, lang: Lang): string {
  const [h, m] = hm.split(":").map(Number);
  return new Intl.DateTimeFormat(locale(lang), { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(
    new Date(Date.UTC(2026, 5, 7, h ?? 0, m ?? 0)),
  );
}

/** "2026-06-05" (a date with no time) → "5 June". */
export function plainDate(ymd: string, lang: Lang, withYear = false): string {
  return new Intl.DateTimeFormat(locale(lang), {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: withYear ? "numeric" : undefined,
  }).format(new Date(`${ymd}T00:00:00Z`));
}

// ── The words ────────────────────────────────────────────────────────────────

type Copy = {
  hello: (name: string) => string;
  otherLang: string;
  /** The five pages, as the navigation names them. */
  nav: { home: string; lessons: string; homework: string; reports: string; bills: string };
  home: {
    now: string;
    homeworkOpen: (n: number) => string;
    soonest: (date: string) => string;
    homeworkClear: string;
    homeworkDone: (done: number, total: number) => string;
  };
  /** The month as its lessons: taken, missed, still to come. */
  track: { title: string; attended: string; absent: string; remaining: string; done: (n: number, total: number) => string; none: string };
  attendanceRate: string;
  /** A package's bar: how much was used of what was bought, and what is left. */
  usedOf: (used: string, total: string) => string;
  leftNote: (left: string) => string;
  leftLow: (left: string) => string;
  study: {
    title: string;
    note: string;
    materials: string;
    progress: string;
    open: string;
    checked: string;
    fromLessons: string;
    noHomework: string;
    noOpen: string;
    noMaterials: string;
    dueToday: string;
    dueTomorrow: string;
    due: (date: string) => string;
    late: (date: string) => string;
    result: Record<PortalHomeworkStatus, string>;
    openLink: string;
  };
  bills: { toPay: string; paid: string; paidSoFar: string; left: string };
  nextLesson: string;
  noNextLesson: string;
  outstanding: string;
  nothingDue: string;
  attended: string;
  absent: string;
  /** Between names in a list. */
  comma: string;
  /** After a label, before its value. */
  colon: string;
  all: string;
  comingUp: string;
  recent: string;
  noUpcoming: string;
  noRecent: string;
  today: string;
  tomorrow: string;
  group: string;
  subscriptionFinished: string;
  expires: (date: string) => string;
  status: Record<PortalLessonStatus, string>;
  report: string;
  topic: string;
  homework: string;
  monthlyReports: string;
  lessonReports: string;
  noReports: string;
  invoiceState: Record<PortalInvoice["state"], string>;
  running: string;
  paidOf: (paid: string, total: string) => string;
  pay: string;
  view: string;
  monthBill: string;
  noInvoices: string;
  settled: string;
  noChildren: string;
  timesNote: string;
  privateNote: string;
  /** A centre's blocks — rendered only when the payload carries them. */
  groups: {
    title: string;
    childGroups: (name: string) => string;
    /** "Level: A1" — in the centre's own word for it (lib/levels.ts). */
    level: (level: string, word: LevelLabel) => string;
    teacher: (name: string) => string;
    since: (date: string) => string;
    weekly: string;
    noSlots: string;
    attendance: string;
    attendanceWindow: string;
    noAttendance: string;
    rate: string;
    marks: Record<PortalAttendanceMark, string>;
    noMark: string;
    upcoming: string;
    noUpcoming: string;
    recent: string;
    noRecent: string;
    account: string;
    due: string;
    overdue: string;
    credit: string;
    receipts: string;
    noReceipts: string;
    receiptNo: (n: string) => string;
    methods: Record<string, string>;
    payFamily: string;
    allClear: string;
  };
  /** A published term report (Phase 2 §5) — rendered only when the payload carries one. */
  termReports: {
    title: string;
    childReports: (name: string) => string;
    period: (from: string, to: string) => string;
    attendance: string;
    lessonsHeld: (n: string) => string;
    noAttendance: string;
    grades: string;
    noGrades: string;
    assessment: string;
    score: string;
    percent: string;
    absent: string;
    notGraded: string;
    total: string;
    overallGrade: string;
    comment: string;
    publishedOn: (date: string) => string;
    kinds: Record<string, string>;
  };
};

export const COPY: Record<Lang, Copy> = {
  ar: {
    hello: (name) => `أهلاً، ${name}`,
    otherLang: "English",
    nav: { home: "الرئيسية", lessons: "الحصص", homework: "الواجبات", reports: "التقارير", bills: "الحساب" },
    home: {
      now: "المطلوب الآن",
      homeworkOpen: (n) => `${homeworks(n, "ar")} بانتظار الحل`,
      soonest: (date) => `أقرب موعد تسليم ${date}`,
      homeworkClear: "لا توجد واجبات بانتظار الحل",
      homeworkDone: (done, total) => `أُنجز ${num(done, "ar")} من ${num(total, "ar")}`,
    },
    track: {
      title: "حصص هذا الشهر",
      attended: "حضر",
      absent: "غاب",
      remaining: "قادمة",
      done: (n, total) => `${num(n, "ar")} من ${lessons(total, "ar")}`,
      none: "لا توجد حصص هذا الشهر",
    },
    attendanceRate: "نسبة الحضور",
    usedOf: (used, total) => `${used} من ${total}`,
    leftNote: (left) => `متبقٍ ${left}`,
    leftLow: (left) => `متبقٍ ${left} فقط، قاربت الباقة على الانتهاء`,
    study: {
      title: "الواجبات والمواد",
      note: "ما يطلبه المعلّم من واجبات، وما يرسله من ملفات وروابط للمذاكرة.",
      materials: "مواد المذاكرة",
      progress: "ما صحّحه المعلّم",
      open: "بانتظار الحل",
      checked: "تمّ تصحيحها",
      fromLessons: "واجبات ذُكرت في الحصص",
      noHomework: "لا توجد واجبات بعد. ستظهر هنا أول ما يضيفها المعلّم.",
      noOpen: "لا يوجد واجب بانتظار الحل الآن.",
      noMaterials: "لا توجد مواد بعد. ستظهر هنا الملفات والروابط التي يرسلها المعلّم.",
      dueToday: "التسليم اليوم",
      dueTomorrow: "التسليم غداً",
      due: (date) => `التسليم ${date}`,
      late: (date) => `متأخر، كان موعده ${date}`,
      result: { ASSIGNED: "بانتظار الحل", DONE: "أُنجز", PARTIAL: "أُنجز جزئياً", NOT_DONE: "لم يُنجز" },
      openLink: "افتح الرابط",
    },
    bills: { toPay: "بانتظار الدفع", paid: "مدفوعة", paidSoFar: "المدفوع حتى الآن", left: "المتبقي" },
    nextLesson: "الحصة القادمة",
    noNextLesson: "لا توجد حصص قريبة",
    outstanding: "المبلغ المستحق",
    nothingDue: "لا توجد مستحقات",
    attended: "حضور",
    absent: "غياب",
    comma: "، ",
    colon: ": ",
    all: "كل الأبناء",
    comingUp: "القادمة",
    recent: "السابقة",
    noUpcoming: "لا توجد حصص في الأسبوعين القادمين.",
    noRecent: "لا توجد حصص مسجّلة في آخر شهرين.",
    today: "اليوم",
    tomorrow: "غداً",
    group: "مجموعة",
    subscriptionFinished: "انتهى الاشتراك، بانتظار التجديد",
    expires: (date) => `تنتهي ${date}`,
    status: {
      SCHEDULED: "قادمة",
      ATTENDED: "حضر",
      LATE: "حضر متأخراً",
      ABSENT: "غاب",
      EXCUSED: "غياب بعذر",
      CANCELLED: "أُلغيت",
      CANCELLED_BY_TEACHER: "ألغاها المعلّم",
      CANCELLED_BY_STUDENT: "أُلغيت بطلبكم",
      HELD: "تمّت",
    },
    report: "تقرير الحصة",
    topic: "ما تمّ شرحه",
    homework: "الواجب",
    monthlyReports: "التقارير الشهرية",
    lessonReports: "تقارير الحصص",
    noReports: "لا توجد تقارير بعد — ستظهر هنا أول ما يكتبها المعلّم.",
    invoiceState: { PAID: "مدفوعة", PARTIAL: "مدفوعة جزئياً", UNPAID: "غير مدفوعة" },
    running: "الشهر الجاري",
    paidOf: (paid, total) => `دُفع ${paid} من ${total}`,
    pay: "ادفع الآن",
    view: "عرض",
    monthBill: "فاتورة شهر",
    noInvoices: "لا توجد فواتير بعد.",
    settled: "كل الفواتير مدفوعة — شكراً لكم",
    noChildren: "لا يوجد أبناء مسجّلون حالياً.",
    timesNote: "المواعيد معروضة بتوقيتك المحلي.",
    privateNote: "هذه الصفحة خاصة بعائلتك — من فضلك لا تشارك الرابط.",
    groups: {
      title: "المجموعات",
      childGroups: (name) => `مجموعات ${name}`,
      level: (level, word) => `${word === "GRADE" ? "الصف" : word === "YEAR" ? "السنة" : "المستوى"}: ${level}`,
      teacher: (name) => `مع ${name}`,
      since: (date) => `منذ ${date}`,
      weekly: "المواعيد الأسبوعية",
      noSlots: "لم تُحدَّد مواعيد أسبوعية بعد.",
      attendance: "الحضور",
      attendanceWindow: "آخر ٣٠ يوماً",
      noAttendance: "لم تُسجَّل حصص بعد.",
      rate: "نسبة الحضور",
      marks: { PRESENT: "حضر", LATE: "حضر متأخراً", ABSENT: "غاب", EXCUSED: "غياب بعذر" },
      noMark: "لم يُسجَّل",
      upcoming: "الحصص القادمة",
      noUpcoming: "لا توجد حصص في الأسبوع القادم.",
      recent: "آخر الحصص",
      noRecent: "لا توجد حصص مسجّلة بعد.",
      account: "الحساب",
      due: "المستحق",
      overdue: "متأخرات من أشهر سابقة",
      credit: "رصيد لكم",
      receipts: "آخر الإيصالات",
      noReceipts: "لا توجد إيصالات بعد.",
      receiptNo: (n) => `إيصال ${n}`,
      methods: { CASH: "نقداً", INSTAPAY: "إنستاباي", WALLET: "محفظة", BANK_TRANSFER: "تحويل بنكي", CARD: "بطاقة", OTHER: "أخرى" },
      payFamily: "ادفع المستحق",
      allClear: "لا توجد مستحقات — شكراً لكم",
    },
    termReports: {
      title: "تقارير الترم",
      childReports: (name) => `تقرير ${name}`,
      period: (from, to) => `من ${from} إلى ${to}`,
      attendance: "الحضور",
      lessonsHeld: (n) => `${n} حصة`,
      noAttendance: "لا توجد حصص مسجّلة في هذه الفترة.",
      grades: "الدرجات",
      noGrades: "لا توجد اختبارات مسجّلة بعد.",
      assessment: "الاختبار",
      score: "الدرجة",
      percent: "النسبة",
      absent: "غائب",
      notGraded: "—",
      total: "المجموع",
      overallGrade: "التقدير العام",
      comment: "تعليق المعلّم",
      publishedOn: (date) => `نُشر ${date}`,
      kinds: { QUIZ: "كويز", HOMEWORK: "واجب", MIDTERM: "نصف الترم", FINAL: "نهائي", ORAL: "شفوي", PROJECT: "مشروع", OTHER: "أخرى" },
    },
  },
  en: {
    hello: (name) => `Hello, ${name}`,
    otherLang: "العربية",
    nav: { home: "Home", lessons: "Lessons", homework: "Homework", reports: "Reports", bills: "Account" },
    home: {
      now: "Needs you now",
      homeworkOpen: (n) => `${homeworks(n, "en")} to do`,
      soonest: (date) => `Next one is due ${date}`,
      homeworkClear: "No homework waiting",
      homeworkDone: (done, total) => `${num(done, "en")} of ${num(total, "en")} done`,
    },
    track: {
      title: "This month's lessons",
      attended: "Attended",
      absent: "Missed",
      remaining: "To come",
      done: (n, total) => `${num(n, "en")} of ${lessons(total, "en")}`,
      none: "No lessons this month",
    },
    attendanceRate: "Attendance",
    usedOf: (used, total) => `${used} of ${total}`,
    leftNote: (left) => `${left} left`,
    leftLow: (left) => `Only ${left} left, the package is nearly used up`,
    study: {
      title: "Homework and material",
      note: "The homework the teacher sets, and the files and links they send to study from.",
      materials: "Study material",
      progress: "Checked by the teacher",
      open: "To do",
      checked: "Checked",
      fromLessons: "Homework set in lessons",
      noHomework: "No homework yet. It shows here as soon as the teacher adds it.",
      noOpen: "No homework waiting right now.",
      noMaterials: "No material yet. Files and links the teacher sends show here.",
      dueToday: "Due today",
      dueTomorrow: "Due tomorrow",
      due: (date) => `Due ${date}`,
      late: (date) => `Late, was due ${date}`,
      result: { ASSIGNED: "To do", DONE: "Done", PARTIAL: "Partly done", NOT_DONE: "Not done" },
      openLink: "Open the link",
    },
    bills: { toPay: "To pay", paid: "Paid", paidSoFar: "Paid so far", left: "Left to pay" },
    nextLesson: "Next lesson",
    noNextLesson: "No lessons coming up",
    outstanding: "Amount due",
    nothingDue: "Nothing due",
    attended: "Attended",
    absent: "Absent",
    comma: ", ",
    colon: ": ",
    all: "All children",
    comingUp: "Coming up",
    recent: "Past",
    noUpcoming: "No lessons in the next two weeks.",
    noRecent: "No lessons recorded in the last two months.",
    today: "Today",
    tomorrow: "Tomorrow",
    group: "Group",
    subscriptionFinished: "Subscription finished, awaiting renewal",
    expires: (date) => `Expires ${date}`,
    status: {
      SCHEDULED: "Upcoming",
      ATTENDED: "Attended",
      LATE: "Attended late",
      ABSENT: "Absent",
      EXCUSED: "Excused",
      CANCELLED: "Cancelled",
      CANCELLED_BY_TEACHER: "Cancelled by teacher",
      CANCELLED_BY_STUDENT: "Cancelled at your request",
      HELD: "Held",
    },
    report: "Lesson report",
    topic: "What was taught",
    homework: "Homework",
    monthlyReports: "Monthly reports",
    lessonReports: "Lesson reports",
    noReports: "No reports yet — they appear here as soon as the teacher writes them.",
    invoiceState: { PAID: "Paid", PARTIAL: "Partly paid", UNPAID: "Unpaid" },
    running: "This month",
    paidOf: (paid, total) => `${paid} paid of ${total}`,
    pay: "Pay now",
    view: "View",
    monthBill: "Bill for",
    noInvoices: "No invoices yet.",
    settled: "All invoices are paid — thank you",
    noChildren: "No children are enrolled at the moment.",
    timesNote: "Times are shown in your local time.",
    privateNote: "This page is private to your family — please don’t share the link.",
    groups: {
      title: "Groups",
      childGroups: (name) => `${name}’s groups`,
      level: (level, word) => `${word === "GRADE" ? "Grade" : word === "YEAR" ? "Year" : "Level"}: ${level}`,
      teacher: (name) => `with ${name}`,
      since: (date) => `since ${date}`,
      weekly: "Weekly timetable",
      noSlots: "No weekly times set yet.",
      attendance: "Attendance",
      attendanceWindow: "Last 30 days",
      noAttendance: "No lessons recorded yet.",
      rate: "Attendance rate",
      marks: { PRESENT: "Present", LATE: "Late", ABSENT: "Absent", EXCUSED: "Excused" },
      noMark: "Not recorded",
      upcoming: "Coming up",
      noUpcoming: "No lessons in the coming week.",
      recent: "Latest lessons",
      noRecent: "No lessons recorded yet.",
      account: "Account",
      due: "Amount due",
      overdue: "Overdue from earlier months",
      credit: "Your credit",
      receipts: "Latest receipts",
      noReceipts: "No receipts yet.",
      receiptNo: (n) => `Receipt ${n}`,
      methods: { CASH: "Cash", INSTAPAY: "InstaPay", WALLET: "Wallet", BANK_TRANSFER: "Bank transfer", CARD: "Card", OTHER: "Other" },
      payFamily: "Pay what is due",
      allClear: "Nothing due — thank you",
    },
    termReports: {
      title: "Term reports",
      childReports: (name) => `${name}'s report`,
      period: (from, to) => `${from} to ${to}`,
      attendance: "Attendance",
      lessonsHeld: (n) => `${n} lessons`,
      noAttendance: "No lessons recorded in this period.",
      grades: "Grades",
      noGrades: "No assessments recorded yet.",
      assessment: "Assessment",
      score: "Score",
      percent: "Percent",
      absent: "Absent",
      notGraded: "—",
      total: "Total",
      overallGrade: "Overall grade",
      comment: "Teacher's comment",
      publishedOn: (date) => `Published ${date}`,
      kinds: { QUIZ: "Quiz", HOMEWORK: "Homework", MIDTERM: "Mid-term", FINAL: "Final", ORAL: "Oral", PROJECT: "Project", OTHER: "Other" },
    },
  },
};
