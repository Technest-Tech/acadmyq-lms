"use client";

import { academyTimeZone, academyToday } from "@/lib/academy-clock";
import {
  BadgeDollarSign,
  Banknote,
  CalendarDays,
  CheckCircle2,
  Clock,
  FlaskConical,
  GraduationCap,
  PieChart,
  Plus,
  Scale,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { FollowControl, type FollowInfo } from "@/components/attendance/follow-control";
import { useAuth } from "@/components/auth-provider";
import {
  centrePanelClass,
  DeltaChip,
  DistributionRing,
  KpiCard,
  ListCard,
  ListRow,
  monthFormatter,
  PanelTitle,
  PastelTile,
  TrendChart,
  type CentreTone,
  type RingSlice,
} from "@/components/dashboard/centre-kit";
import { CurrencyBreakdown } from "@/components/dashboard/currency-breakdown";
import { CurrencyCards } from "@/components/dashboard/currency-cards";
import { MyLessonsToday } from "@/components/dashboard/my-lessons-today";
import { SubscriptionBanner } from "@/components/dashboard/subscription-banner";
import { PlanUsageBanner } from "@/components/entitlements/plan-limit";
import { MyQualityPanel } from "@/components/quality/my-quality-panel";
import { MyNotesPanel } from "@/components/teacher-performance/my-notes-panel";
import { CoursesHeroArt } from "@/components/courses-art";
import { QuranHeroArt } from "@/components/quran-art";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  getCalendar,
  getInvoiceSummary,
  getPendingAttendance,
  getProfitSummary,
  listMyPayouts,
  listStudents,
  listTeachers,
  listTrials,
  type CalendarSession,
  type InvoiceSummary,
  type PendingSession,
  type ProfitSummary,
} from "@/lib/api";
import { useCapability } from "@/lib/capabilities";
import { groupLessonsAsSessions, attendedGroupLessons } from "@/lib/group-calendar";
import { getGroupLessonsSummary } from "@/lib/groups-api";
import {
  academyCurrency,
  commonCurrency,
  owedByStudents,
  owedOnTypedNames,
  sumAs,
  totalIn,
  useDashboardRates,
  type CurrencyAmount,
  type MoneyTotal,
} from "@/lib/dashboard-money";
import { formatMoney, formatNumber } from "@/lib/money";
import { loadMonthExpenses, loadTeamSalaries } from "@/lib/month-costs";
import { numeralLocale } from "@/lib/numerals";
import { formatRelativeTime } from "@/lib/time";
import { bookedTrialsAsLessons, mergeWeekTrials, type WeekTrial } from "@/lib/week-trials";

/** The viewer's own calendar day (academy-dashboard.tsx `isoDate`: never `toISOString`). */
function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function currentWeek(): { from: string; to: string } {
  const today = new Date();
  const dow = today.getDay();
  const mon = new Date(today);
  mon.setDate(today.getDate() + (dow === 0 ? -6 : 1 - dow));
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  return { from: isoDate(mon), to: isoDate(sun) };
}

function lastSixMonths(): { year: number; month: number }[] {
  const now = new Date();
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
}

const DONE = new Set(["ATTENDED", "ABSENT_EXCUSED", "ABSENT_UNEXCUSED"]);
const CANCELLED = new Set(["CANCELLED_BY_TEACHER", "CANCELLED_BY_STUDENT"]);

interface Kpi {
  key: string;
  Icon: LucideIcon;
  tone: CentreTone;
  label: string;
  value: number | null;
  display?: string;
  chip?: ReactNode;
  note?: string;
  breakdown?: ReactNode;
  loading: boolean;
  href?: string;
}

/**
 * The Quran academy's home screen in the modern look (`modern_look`, switched on per client): the
 * same design as the centre's dashboard, in the academy's own navy and gold, with only what someone
 * opens the panel for. A banner with the mushaf and the mosque (`QuranHeroArt`), up to four numbers
 * (people, today's lessons, what is owed), the week's lessons and the money as a ring and a chart,
 * then the two worklists: attendance still to record and this week's trials.
 *
 * What the classic dashboard also carried and this one leaves to the screen that owns it: the plan's
 * usage rings, the invoice breakdown and collection gauge, the average bill, salaries and net profit
 * (Payroll / Financial statistics), the hours of the month, the quick-action tiles that repeated the
 * sidebar, and the red overdue-lessons banner (Ahmed's call: the lessons stay on /attendance's own
 * tab and in the pending list below). A classic academy never sees this component: `DashboardHome` picks it on the switch.
 */
export function ModernDashboard() {
  const t = useTranslations("dashboard.modern");
  const tDash = useTranslations("dashboard");
  const locale = useLocale();
  const router = useRouter();
  const { session, can } = useAuth();

  const isTeacher = session?.role === "TEACHER";
  const groupsOn = useCapability("groups") && can("group.read");
  const accountingOn = useCapability("accounting");
  const trialsOn = useCapability("trials") && can("trial.read");
  // The financial-statistics page, for the money row's "view all" (a client on the accounts has
  // the Accounting overview instead).
  // The academy's money totals are a permission of their own (finance.overview): an accountant can
  // work the bills without reading what the academy made.
  const seesTotals = can("finance.overview") && !isTeacher;
  const statsOn = useCapability("financial_statistics") && can("invoice.read") && seesTotals;
  // Running expenses live on that page, unless the client keeps them in the treasury (accounts).
  const expensesOn = statsOn && !accountingOn;
  // Opt-in, so strict: no capability list means the Quran picture.
  const coursesArt = session?.capabilities?.includes("courses_art") ?? false;
  const readsLessons = can("schedule.read") || can("session.read");
  const marksLessons = can("session.mark_attendance") || can("session.read");

  const [studentsTotal, setStudentsTotal] = useState<number | null>(null);
  const [teachersTotal, setTeachersTotal] = useState<number | null>(null);
  const [pending, setPending] = useState<PendingSession[] | null>(null);
  const [groupOwed, setGroupOwed] = useState(0);
  const [invoices, setInvoices] = useState<InvoiceSummary | null>(null);
  // This month's bills alone (the money row's "collected this month"), same source as the
  // financial-statistics page for the month.
  const [monthInvoices, setMonthInvoices] = useState<InvoiceSummary | null>(null);
  const [week, setWeek] = useState<CalendarSession[] | null>(null);
  const [trialIds, setTrialIds] = useState<Set<string>>(new Set());
  const [bookedTrials, setBookedTrials] = useState<WeekTrial[]>([]);
  const [revenue, setRevenue] = useState<(ProfitSummary | null)[] | null>(null);
  // What the month costs besides the teachers (lib/month-costs): the team's salaries and the
  // running expenses, so the net below is the financial-statistics page's net.
  const [teamSalaries, setTeamSalaries] = useState<CurrencyAmount[]>([]);
  const [monthExpenses, setMonthExpenses] = useState<CurrencyAmount[]>([]);
  const [earnings, setEarnings] = useState<{ amount: number; currency: string | null } | null>(null);
  const [followed, setFollowed] = useState<Record<string, FollowInfo>>({});
  const [followError, setFollowError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { from, to } = currentWeek();
    const months = lastSixMonths();
    const now = new Date();
    // Everything at once; a card whose call fails just stays empty.
    await Promise.allSettled([
      can("student.read") ? listStudents({ pageSize: 1 }).then((r) => setStudentsTotal(r.total)) : Promise.resolve(),
      can("teacher.read") && !isTeacher ? listTeachers({ pageSize: 1 }).then((r) => setTeachersTotal(r.total)) : Promise.resolve(),
      marksLessons
        ? getPendingAttendance()
            .then((r) => setPending(r.sessions))
            .catch(() => setPending([]))
        : Promise.resolve().then(() => setPending([])),
      groupsOn ? getGroupLessonsSummary().then((r) => setGroupOwed(r.owed ?? 0)) : Promise.resolve(),
      seesTotals && can("invoice.read") ? getInvoiceSummary().then(setInvoices) : Promise.resolve(),
      seesTotals && can("invoice.read")
        ? // The academy's month, not the device's: an owner abroad near midnight must not see last month.
          getInvoiceSummary({ period_year: academyToday().slice(0, 4), period_month: String(Number(academyToday().slice(5, 7))) }).then(setMonthInvoices)
        : Promise.resolve(),
      readsLessons
        ? getCalendar({ from, to })
            .then((r) => setWeek([...r.sessions, ...groupLessonsAsSessions(attendedGroupLessons(r.group_lessons ?? []))]))
            .catch(() => setWeek([]))
        : Promise.resolve(),
      // Both trial statuses: a learner is TRIAL_BOOKED the moment their trial is on the calendar.
      can("student.read") && readsLessons
        ? listStudents({ filter: { trial_any: "1" }, pageSize: 200 }).then((r) => setTrialIds(new Set(r.rows.map((s) => s.id))))
        : Promise.resolve(),
      // Trials booked on the Trials page are not lessons: the list needs them read on their own.
      trialsOn
        ? listTrials({ filter: { from, to }, pageSize: 100, sort: "scheduled" })
            .then((r) => setBookedTrials(bookedTrialsAsLessons(r.rows)))
            .catch(() => setBookedTrials([]))
        : Promise.resolve(),
      seesTotals && can("payout.read")
        ? Promise.all(months.map((m) => getProfitSummary(m.year, m.month).catch(() => null))).then(setRevenue)
        : Promise.resolve(),
      // The rest of what the month costs, for the net (only someone who sees the net needs it).
      seesTotals && can("invoice.read") && can("payout.read") && can("staff.read")
        ? loadTeamSalaries()
            .then((r) => setTeamSalaries(r.amounts))
            .catch(() => setTeamSalaries([]))
        : Promise.resolve(),
      seesTotals && can("invoice.read") && can("payout.read") && expensesOn
        ? loadMonthExpenses(Number(academyToday().slice(0, 4)), Number(academyToday().slice(5, 7)))
            .then(setMonthExpenses)
            .catch(() => setMonthExpenses([]))
        : Promise.resolve(),
      can("payout.read_own")
        ? listMyPayouts({ pageSize: 50, sort: "-period" })
            .then((r) => {
              const current = r.rows.find((p) => p.period_year === now.getFullYear() && p.period_month === now.getMonth() + 1);
              setEarnings({ amount: current?.total_minor ?? 0, currency: current?.currency ?? r.rows[0]?.currency ?? null });
            })
            .catch(() => setEarnings({ amount: 0, currency: null }))
        : Promise.resolve(),
    ]);
    setLoading(false);
  }, [can, isTeacher, groupsOn, marksLessons, readsLessons, trialsOn, expensesOn]);

  useEffect(() => {
    void load();
  }, [load]);

  // Money in ONE currency: the academy's, every other converted at today's rate (lib/dashboard-money).
  // It used to read the academy's currency row and, when there was none, print another currency's
  // figure under the academy's symbol: dollars shown as Egyptian pounds.
  const invMoney = useMemo(() => invoices?.money ?? [], [invoices]);
  const revenueAmounts = useMemo<CurrencyAmount[]>(
    () => (revenue ?? []).flatMap((r) => (r?.rows ?? []).map((row) => ({ currency: row.currency, minor: row.revenue_minor }))),
    [revenue],
  );
  const currency = academyCurrency(session?.academy?.defaultCurrency, [
    ...invMoney.map((m) => ({ currency: m.currency, minor: m.billed_minor })),
    ...revenueAmounts,
  ]);
  // This month: what came in on the month's bills, and what the teachers are owed for it.
  const monthCollected = useMemo<CurrencyAmount[]>(
    () => (monthInvoices?.money ?? []).map((m) => ({ currency: m.currency, minor: m.collected_minor })),
    [monthInvoices],
  );
  const monthPayouts = useMemo<CurrencyAmount[]>(
    () => (revenue?.[revenue.length - 1]?.rows ?? []).map((r) => ({ currency: r.currency, minor: r.payouts_minor })),
    [revenue],
  );
  const { fx, pending: fxPending } = useDashboardRates([
    ...invMoney.filter((m) => m.due_minor !== 0).map((m) => m.currency),
    ...revenueAmounts.filter((a) => a.minor !== 0).map((a) => a.currency),
    ...[...monthCollected, ...monthPayouts, ...teamSalaries, ...monthExpenses].filter((a) => a.minor !== 0).map((a) => a.currency),
  ]);
  const money = (minor: number, cur = currency) => formatMoney({ amount: minor, currency: cur }, locale, { trimZeroDecimals: true });
  const timeOf = (iso: string) =>
    new Intl.DateTimeFormat(numeralLocale(locale), { hour: "2-digit", minute: "2-digit", timeZone: academyTimeZone() }).format(new Date(iso));

  // ── Today, out of the week the calendar already sent ──
  const today = useMemo(() => {
    const day = isoDate(new Date());
    return (week ?? []).filter((s) => !CANCELLED.has(s.status) && s.status !== "RESCHEDULED" && isoDate(new Date(s.scheduled_at_utc)) === day);
  }, [week]);
  const todayDone = today.filter((s) => DONE.has(s.status)).length;
  const pendingCount = (pending?.length ?? 0) + groupOwed;

  // ── The week as a ring: what happened to each lesson ──
  const weekSlices: RingSlice[] = useMemo(() => {
    const rows = (week ?? []).filter((s) => s.status !== "RESCHEDULED");
    const count = (pred: (s: CalendarSession) => boolean) => rows.filter(pred).length;
    return [
      { key: "attended", label: t("week.attended"), value: count((s) => s.status === "ATTENDED"), color: "oklch(0.6 0.15 163)" },
      { key: "absent", label: t("week.absent"), value: count((s) => s.status === "ABSENT_EXCUSED" || s.status === "ABSENT_UNEXCUSED"), color: "oklch(0.64 0.19 15)" },
      { key: "scheduled", label: t("week.scheduled"), value: count((s) => s.status === "SCHEDULED"), color: "oklch(0.7 0.13 240)" },
      { key: "cancelled", label: t("week.cancelled"), value: count((s) => CANCELLED.has(s.status)), color: "oklch(0.8 0.11 85)" },
    ];
  }, [week, t]);
  const weekTotal = weekSlices.reduce((sum, s) => sum + s.value, 0);

  // ── Six months of revenue in one currency ──
  // Every currency of a month added up (converted when there are several); with no rates, only the
  // academy's own currency, so the line never mixes units.
  const chartCurrency = commonCurrency(revenueAmounts, currency, fx);
  const seriesCurrency = chartCurrency ?? currency;
  const chartConverted = chartCurrency !== null && new Set(revenueAmounts.filter((a) => a.minor !== 0).map((a) => a.currency)).size > 1;
  const series = useMemo(() => {
    if (revenue === null) return [];
    return lastSixMonths().map((m, i) => {
      const rows = (revenue[i]?.rows ?? []).filter((r) => chartCurrency !== null || r.currency === currency);
      return {
        month: `${m.year}-${String(m.month).padStart(2, "0")}`,
        value: sumAs(rows.map((r) => ({ currency: r.currency, minor: r.revenue_minor })), seriesCurrency, fx),
      };
    });
  }, [revenue, currency, chartCurrency, seriesCurrency, fx]);
  const latest = series[series.length - 1]?.value ?? 0;
  const previous = series[series.length - 2]?.value ?? 0;
  const monthChange = previous > 0 ? Math.round(((latest - previous) / previous) * 100) : null;
  const hasRevenue = series.some((p) => p.value > 0);

  // This week's trials: a trial learner's one-off lesson (their recurring lessons are lessons), and
  // every trial booked on the Trials page.
  const trialLessons = useMemo(
    () =>
      mergeWeekTrials(
        (week ?? []).filter((s) => trialIds.has(s.student_id) && s.schedule_id === null),
        bookedTrials,
      ),
    [week, trialIds, bookedTrials],
  );

  // ── Up to four numbers about people and lessons, each only for someone who may read it ──
  // Money has a row of its own below (Ahmed, 11-22: "a row of financial statistics only, kept apart").
  const due = invoices === null ? null : totalIn(owedByStudents(invMoney), currency, fx);
  // The currencies behind a money total, spelled out inside the card (nothing for one currency).
  const breakdownOf = (total: MoneyTotal | null) =>
    total !== null && total.parts.length > 1 ? <CurrencyBreakdown total={total} fx={fx} locale={locale} /> : undefined;
  const joinNotes = (...notes: (string | null | undefined)[]) => {
    const kept = notes.filter((n): n is string => !!n);
    return kept.length > 0 ? kept.join(" · ") : undefined;
  };
  const moneyFigure = (total: MoneyTotal | null) => ({
    value: total === null ? null : total.minor,
    display: total === null || total.minor === null ? undefined : money(total.minor, total.currency),
  });
  // The bills under a typed name, tied to no student: their own amount beside the students' figure.
  const typedBills = invoices?.counts.owing_unregistered ?? 0;
  const studentBills = (invoices?.counts.owing ?? 0) - typedBills;
  const typedDue = totalIn(owedOnTypedNames(invMoney), currency, fx);
  const typedAmount =
    typedDue.minor === null ? typedDue.parts.map((p) => money(p.minor, p.currency)).join(" + ") : money(typedDue.minor, typedDue.currency);
  const kpis: Kpi[] = [];
  if (can("student.read")) {
    kpis.push({ key: "students", Icon: GraduationCap, tone: "violet", label: t("kpi.students"), value: studentsTotal, loading, href: "/students" });
  }
  if (teachersTotal !== null || (can("teacher.read") && !isTeacher)) {
    kpis.push({ key: "teachers", Icon: Users, tone: "sky", label: t("kpi.teachers"), value: teachersTotal, loading, href: "/teachers" });
  }
  if (readsLessons) {
    kpis.push({
      key: "today",
      Icon: CalendarDays,
      tone: "amber",
      label: t("kpi.today"),
      value: week === null ? null : today.length,
      note: today.length > 0 ? t("kpi.todayDone", { done: formatNumber(todayDone, locale), total: formatNumber(today.length, locale) }) : undefined,
      chip:
        pendingCount > 0 ? (
          <span className="inline-flex shrink-0 items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
            {t("kpi.unmarked", { count: formatNumber(pendingCount, locale) })}
          </span>
        ) : undefined,
      loading,
      href: "/attendance",
    });
  }
  if (can("payout.read_own") && isTeacher) {
    kpis.push({
      key: "earnings",
      Icon: BadgeDollarSign,
      tone: "emerald",
      label: t("kpi.earnings"),
      value: earnings === null ? null : earnings.amount,
      display: earnings === null ? undefined : money(earnings.amount, earnings.currency ?? currency),
      loading,
      href: "/payroll",
    });
  }

  // ── The money row: financial statistics only, for the academy's money readers ──
  const readsBills = seesTotals && can("invoice.read");
  const readsPay = seesTotals && can("payout.read");
  const moneyLoading = loading || fxPending;
  // The academy's month, the one the month's bills above were read for.
  const statsYear = Number(academyToday().slice(0, 4));
  const statsMonth = Number(academyToday().slice(5, 7));
  const salariesMonth = revenue === null ? null : totalIn(monthPayouts, currency, fx);
  // Net = collected this month − everything the month costs (teacher salaries, team salaries,
  // running expenses): the financial-statistics page's own sum, so the two screens agree. In ONE
  // currency (never per currency: dollars in minus pounds out is not a dollar profit and a pound loss).
  const monthOut = [...monthPayouts, ...teamSalaries, ...monthExpenses];
  const netCurrency = commonCurrency([...monthCollected, ...monthOut], currency, fx);
  const netMonth: MoneyTotal | null =
    monthInvoices === null || revenue === null
      ? null
      : netCurrency === null
        ? { currency, minor: null, converted: true, parts: [], missing: [] }
        : {
            currency: netCurrency,
            minor: sumAs(monthCollected, netCurrency, fx) - sumAs(monthOut, netCurrency, fx),
            converted: new Set([...monthCollected, ...monthOut].filter((a) => a.minor !== 0).map((a) => a.currency)).size > 1,
            parts: [],
            missing: [],
          };
  const moneyKpis: Kpi[] = [];
  if (readsBills) {
    moneyKpis.push({
      key: "due",
      Icon: Wallet,
      tone: "rose",
      label: t("kpi.due"),
      ...moneyFigure(due),
      // The bills that owe this money, whatever their status (not `OPEN`: a sealed month still owed is CLOSED).
      note: joinNotes(
        studentBills > 0 ? t("kpi.unpaidBills", { count: studentBills }) : null,
        typedBills > 0 ? t("kpi.typedBills", { count: typedBills, amount: typedAmount }) : null,
      ),
      breakdown: breakdownOf(due),
      loading: moneyLoading,
      href: accountingOn ? "/accounting/arrears" : "/invoices",
    });
  }
  if (readsPay) {
    moneyKpis.push({
      key: "salaries",
      Icon: Banknote,
      tone: "amber",
      label: t("money.salaries"),
      ...moneyFigure(salariesMonth),
      breakdown: breakdownOf(salariesMonth),
      loading: moneyLoading,
      href: "/payroll",
    });
  }
  if (readsBills && readsPay) {
    moneyKpis.push({
      key: "net",
      Icon: Scale,
      tone: netMonth !== null && (netMonth.minor ?? 0) < 0 ? "rose" : "sky",
      label: t("money.net"),
      ...moneyFigure(netMonth),
      note: joinNotes(t("money.netNote"), netMonth?.converted ? tDash("finance.chartCurrency", { currency: netMonth.currency }) : null),
      loading: moneyLoading,
      href: statsOn ? "/financial-statistics" : "/payroll",
    });
  }

  const addOptions: { key: string; label: string; href: string; Icon: LucideIcon }[] = [];
  if (can("student.create")) addOptions.push({ key: "student", label: t("hero.addStudent"), href: "/students", Icon: GraduationCap });
  if (trialsOn && can("trial.manage")) addOptions.push({ key: "trial", label: t("hero.addTrial"), href: "/trials", Icon: FlaskConical });
  if (groupsOn && can("group.manage")) addOptions.push({ key: "group", label: t("hero.addGroup"), href: "/groups", Icon: UsersRound });
  if (can("invoice.mark_paid")) {
    addOptions.push({ key: "collect", label: t("hero.collect"), href: accountingOn ? "/accounting" : "/invoices", Icon: Wallet });
  }

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return tDash("greeting.morning");
    if (h < 17) return tDash("greeting.afternoon");
    return tDash("greeting.evening");
  })();
  const firstName = session?.user.fullName?.split(" ")[0] ?? "";

  const showWeek = readsLessons && !isTeacher;
  const showRevenue = revenue !== null || (seesTotals && can("payout.read"));
  const showTrials = can("student.read") && readsLessons;

  return (
    <div className="space-y-4 sm:space-y-5" data-testid="modern-dashboard">
      <SubscriptionBanner />
      <PlanUsageBanner />

      {/* ── The opening banner: the centre's layout, with the mushaf, the mosque and the lantern ── */}
      <section className="centre-hero relative overflow-hidden rounded-[1.25rem] px-5 py-5 sm:px-8 sm:py-7" data-testid="modern-hero">
        {/* An academy teaching courses and curricula, not the Quran, gets its own picture (`courses_art`). */}
        {coursesArt ? (
          <CoursesHeroArt className="pointer-events-none absolute end-4 bottom-0 hidden h-[92%] max-w-[46%] lg:block" />
        ) : (
          <QuranHeroArt className="pointer-events-none absolute end-4 bottom-0 hidden h-[92%] max-w-[46%] lg:block" />
        )}
        <div className="relative max-w-xl">
          <h1 className="text-2xl leading-tight font-extrabold tracking-tight break-words sm:text-[2rem]">
            {t("hero.greeting", { greeting, name: firstName })} <span aria-hidden>👋</span>
          </h1>
          <p className="centre-hero__sub mt-1.5 text-sm sm:text-base">{t("hero.subtitle")}</p>
          {(addOptions.length > 0 || can("schedule.read")) && (
            <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:mt-5">
              {addOptions.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger>
                    <Button size="lg" data-testid="hero-add" className="px-5">
                      <Plus className="size-5" aria-hidden />
                      {t("hero.addNew")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {addOptions.map(({ key, label, href, Icon }) => (
                      <DropdownMenuItem key={key} onClick={() => router.push(href)} closeOnClick>
                        <Icon aria-hidden />
                        {label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {can("schedule.read") && (
                <Link
                  href="/calendar"
                  className="bg-card text-foreground hover:bg-muted focus-visible:ring-ring/50 hidden h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold shadow-sm transition-colors outline-none focus-visible:ring-2 sm:inline-flex"
                >
                  <CalendarDays className="size-5" aria-hidden />
                  {t("hero.calendar")}
                </Link>
              )}
            </div>
          )}
        </div>
      </section>
      {/* The teacher's own day, with the Enter button their punctuality is measured by. */}
      {isTeacher && <MyLessonsToday groups={groupsOn} />}

      {kpis.length > 0 && (
        <section className={"grid grid-cols-2 gap-3 sm:gap-4 " + (kpis.length >= 4 ? "xl:grid-cols-4" : kpis.length === 3 ? "xl:grid-cols-3" : "")} data-testid="kpi-row">
          {kpis.map(({ key, ...kpi }) => (
            <KpiCard key={key} {...kpi} locale={locale} />
          ))}
        </section>
      )}

      {/* ── Financial statistics only, a row of their own under the people and the lessons ── */}
      {moneyKpis.length > 0 && (
        <section className="space-y-2.5 sm:space-y-3" data-testid="money-row">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-bold sm:text-lg">
              <span className="flex size-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                <Wallet className="size-4" aria-hidden />
              </span>
              {t("money.title")}
            </h2>
            {(statsOn || accountingOn) && (
              <Link
                href={statsOn ? "/financial-statistics" : "/accounting"}
                className="text-muted-foreground hover:text-foreground text-xs font-semibold transition-colors"
              >
                {t("money.viewAll")}
              </Link>
            )}
          </div>
          {/* What came in, per currency: the same cards and figures as the financial-statistics page. */}
          {readsBills &&
            (moneyLoading ? (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="bg-muted h-[5.25rem] animate-pulse rounded-xl" />
                ))}
              </div>
            ) : monthInvoices !== null ? (
              <CurrencyCards
                money={monthInvoices.money}
                year={statsYear}
                month={statsMonth}
                home={currency}
                fx={fx}
                locale={locale}
                out={[
                  { key: "teachers", amounts: monthPayouts },
                  { key: "team", amounts: teamSalaries },
                  { key: "expenses", amounts: monthExpenses },
                ]}
                billsHref={accountingOn ? "/accounting" : "/invoices"}
              />
            ) : null)}
          <div className={"grid grid-cols-2 gap-3 sm:gap-4 " + (moneyKpis.length >= 4 ? "xl:grid-cols-4" : moneyKpis.length === 3 ? "xl:grid-cols-3" : "")}>
            {moneyKpis.map(({ key, ...kpi }) => (
              <KpiCard key={key} {...kpi} locale={locale} />
            ))}
          </div>
        </section>
      )}

      {/* ── The week and the money. A phone reads the money first. ── */}
      {(showWeek || showRevenue) && (
        <section className={"grid grid-cols-1 gap-3 sm:gap-4" + (showWeek && showRevenue ? " lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" : "")}>
          {showWeek && (
            <div className={centrePanelClass + " order-2 flex flex-col p-4 sm:p-5 lg:order-1"} data-testid="week-ring">
              <PanelTitle
                Icon={PieChart}
                title={t("week.title")}
                end={
                  <Link href="/calendar" className="text-muted-foreground hover:text-foreground text-xs font-semibold transition-colors">
                    {tDash("week.viewCalendar")}
                  </Link>
                }
              />
              {week === null ? (
                <div className="bg-muted mt-4 h-44 animate-pulse rounded-xl" />
              ) : weekTotal === 0 ? (
                <p className="text-muted-foreground py-14 text-center text-sm">{t("week.empty")}</p>
              ) : (
                <DistributionRing slices={weekSlices} total={weekTotal} unit={t("week.unit")} locale={locale} />
              )}
            </div>
          )}

          {showRevenue && (
            <div className={centrePanelClass + " order-1 min-w-0 p-4 sm:p-5 lg:order-2"} data-testid="revenue-trend">
              <PanelTitle
                Icon={BadgeDollarSign}
                title={t("revenue.title")}
                end={<span className="text-muted-foreground text-xs font-semibold">{t("revenue.period")}</span>}
              />
              {revenue === null || fxPending ? (
                <div className="bg-muted mt-4 h-60 animate-pulse rounded-xl" />
              ) : !hasRevenue ? (
                <p className="text-muted-foreground py-20 text-center text-sm">{t("revenue.empty")}</p>
              ) : (
                <>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="text-2xl font-extrabold tracking-tight tabular-nums sm:text-[1.75rem]" data-testid="revenue-latest">
                      {money(latest, seriesCurrency)}
                    </p>
                    <DeltaChip value={monthChange} />
                    <span className="text-muted-foreground text-xs">{t("revenue.thisMonth")}</span>
                  </div>
                  <TrendChart
                    points={series}
                    format={(v) => money(v, seriesCurrency)}
                    unitsPerAxisStep={100}
                    monthLabel={monthFormatter(locale, true)}
                    shortMonthLabel={monthFormatter(locale, false)}
                    label={t("revenue.title")}
                  />
                  {chartConverted && (
                    <p className="text-muted-foreground mt-1 text-[11px]">{tDash("finance.chartCurrency", { currency: seriesCurrency })}</p>
                  )}
                </>
              )}
            </div>
          )}
        </section>
      )}

      {/* ── The two worklists ── */}
      {(marksLessons || showTrials) && (
        <section className={"grid grid-cols-1 gap-3 sm:gap-4" + (marksLessons && showTrials ? " lg:grid-cols-2" : "")}>
          {marksLessons && (
            <ListCard
              Icon={Clock}
              title={tDash("pending.title")}
              footerHref="/attendance"
              footerLabel={tDash("pending.viewAll")}
              testId="pending-list"
            >
              {followError && (
                <p className="text-destructive px-1.5 text-xs" role="alert">
                  {followError}
                </p>
              )}
              {pending === null ? (
                [1, 2, 3].map((k) => <div key={k} className="bg-muted h-14 animate-pulse rounded-xl" />)
              ) : pendingCount === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center">
                  <CheckCircle2 className="size-9 text-emerald-500" aria-hidden />
                  <p className="text-sm font-bold">{tDash("pending.allClear")}</p>
                  <p className="text-muted-foreground text-xs">{tDash("pending.noSessions")}</p>
                </div>
              ) : (
                <>
                  {groupOwed > 0 && (
                    <ListRow
                      href="/groups/lessons"
                      tile={<PastelTile Icon={UsersRound} tone="amber" />}
                      title={tDash("pending.groupSheets", { count: groupOwed })}
                    />
                  )}
                  {pending.slice(0, 5).map((s) => (
                    <ListRow
                      key={s.id}
                      href="/attendance"
                      tile={<PastelTile Icon={Clock} tone="amber" />}
                      title={s.student_name ?? "—"}
                      sub={[s.teacher_name, `${timeOf(s.scheduled_at_utc)} · ${formatRelativeTime(s.scheduled_at_utc, locale)}`]
                        .filter(Boolean)
                        .join(" · ")}
                      end={
                        // "Following" lives here too: a supervisor lands on the dashboard from the
                        // "lesson starting now" alert, so the click must not need another page.
                        <FollowControl
                          sessionId={s.id}
                          rooms={[s.meeting_url, s.meeting_url_2]}
                          followed={
                            followed[s.id] ??
                            (s.followed_at ? { followed_at: s.followed_at, followed_by_name: s.followed_by_name ?? null } : null)
                          }
                          canFollow={can("session.follow")}
                          onFollowed={(info) => setFollowed((m) => ({ ...m, [s.id]: info }))}
                          onError={setFollowError}
                        />
                      }
                    />
                  ))}
                </>
              )}
            </ListCard>
          )}

          {showTrials && (
            <ListCard
              Icon={FlaskConical}
              title={tDash("trials.title")}
              footerHref={trialsOn ? "/trials" : "/students?tab=trials"}
              footerLabel={tDash("trials.viewAll")}
              empty={week !== null && trialLessons.length === 0 ? tDash("trials.noTrials") : undefined}
              testId="trials-list"
            >
              {week === null
                ? [1, 2].map((k) => <div key={k} className="bg-muted h-14 animate-pulse rounded-xl" />)
                : trialLessons.slice(0, 6).map((s) => {
                    const at = new Date(s.scheduled_at_utc);
                    const day = at.toLocaleDateString(numeralLocale(locale), { weekday: "short", timeZone: academyTimeZone() });
                    const state =
                      s.status === "ATTENDED"
                        ? { text: t("trials.attended"), cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" }
                        : s.status === "SCHEDULED"
                          ? { text: t("trials.upcoming"), cls: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300" }
                          : { text: t("trials.missed"), cls: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300" };
                    return (
                      <ListRow
                        key={s.id}
                        tile={<PastelTile Icon={FlaskConical} tone="sky" />}
                        title={s.student_name ?? "—"}
                        sub={`${s.teacher_name ?? "—"} · ${day} ${timeOf(s.scheduled_at_utc)}`}
                        end={<span className={"shrink-0 rounded-full px-2 py-0.5 text-xs font-bold " + state.cls}>{state.text}</span>}
                      />
                    );
                  })}
            </ListCard>
          )}
        </section>
      )}

      {/* A quality report or a deduction changes what this teacher earns: explained where they look every day. */}
      {isTeacher && can("teacher_quality.read_own") && <MyNotesPanel />}
      {isTeacher && can("teacher_quality.read_own") && <MyQualityPanel />}
    </div>
  );
}
