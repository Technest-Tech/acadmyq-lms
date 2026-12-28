"use client";

import {
  AlarmClock,
  ArrowLeft,
  BadgeCheck,
  Banknote,
  CalendarDays,
  Clock,
  FileText,
  GraduationCap,
  ListChecks,
  MessageCircle,
  Pencil,
  User,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { KhatamLattice } from "@/components/ornaments";
import { TeacherCalendar } from "@/components/teachers/teacher-calendar";
import { TeacherDetail } from "@/components/teachers/teacher-detail";
import { TeacherGroups } from "@/components/teachers/teacher-groups";
import { TeacherLessons } from "@/components/teachers/teacher-lessons";
import { usePaySummary } from "@/components/teachers/teacher-pay-editor";
import { TeacherPunctuality } from "@/components/teachers/teacher-punctuality";
import { TeacherReports } from "@/components/teachers/teacher-reports";
import { TeacherSalary } from "@/components/teachers/teacher-salary";
import { HeroBadge, PageHero } from "@/components/ui/page-hero";
import { FactCard } from "@/components/ui/profile-card";
import { getTeacher, type TeacherRow, type TeacherStudent } from "@/lib/api";
import { useCapability, useOnlineLessons, useRosterArchive } from "@/lib/capabilities";
import { useLevelsOn } from "@/lib/levels";
import { cn } from "@/lib/utils";

type Tab = "profile" | "lessons" | "groups" | "calendar" | "punctuality" | "salary" | "reports";

/** Total teaching hours a week, from the availability windows. */
function weeklyHours(windows: { start_local: string; end_local: string }[]): number {
  const minutes = windows.reduce((sum, w) => {
    // A window missing either end counts for nothing rather than taking the page down with it.
    if (!w.start_local || !w.end_local) return sum;
    const [sh, sm] = w.start_local.split(":").map(Number);
    const [eh, em] = w.end_local.split(":").map(Number);
    const span = (eh ?? 0) * 60 + (em ?? 0) - ((sh ?? 0) * 60 + (sm ?? 0));
    return sum + Math.max(0, span);
  }, 0);
  return Math.round((minutes / 60) * 10) / 10;
}

/**
 * A teacher's workspace. Same construction as a student's file — hero, fact strip, tab rail, then
 * cards — because they are the two halves of the same question and used to look like two
 * different applications.
 *
 * The fact strip is the addition that matters: rate, specialization, student load and weekly
 * availability were each buried inside the profile FORM, so "what do we pay Kareem and how many
 * students does he carry?" meant reading input fields.
 */
export function TeacherWorkspace({ teacherId }: { teacherId: string }) {
  const t = useTranslations("teachers");
  const tArchive = useTranslations("rosterArchive");
  const archive = useRosterArchive();
  const router = useRouter();
  const { can } = useAuth();
  // The groups a teacher teaches (docs/groups) get a tab of their own at a centre; nothing changes elsewhere.
  const holdsGroups = useCapability("groups");
  const atCentre = useCapability("centre");
  const hasGroups = holdsGroups && atCentre;

  const [teacher, setTeacher] = useState<TeacherRow | null>(null);
  const [students, setStudents] = useState<TeacherStudent[]>([]);
  const [tab, setTab] = useState<Tab>("profile");
  // A link can open the Salary tab (`?tab=salary`, from the payroll lesson editor's 40-minute price).
  const seesSalary = can("payout.read") || can("teacher.set_pay");
  useEffect(() => {
    if (seesSalary && new URLSearchParams(window.location.search).get("tab") === "salary") setTab("salary");
  }, [seesSalary]);
  const paySummary = usePaySummary();
  const levelsOn = useLevelsOn();
  // A room-based centre has no Enter press to measure.
  const onlineLessons = useOnlineLessons();

  const loadHeader = useCallback(async () => {
    const res = await getTeacher(teacherId);
    setTeacher(res.teacher);
    setStudents(res.students);
  }, [teacherId]);

  useEffect(() => {
    void loadHeader();
  }, [loadHeader]);

  const tabs: { key: Tab; icon: ComponentType<{ className?: string }>; show: boolean }[] = [
    { key: "profile", icon: User, show: true },
    // Every lesson of this teacher, past and ahead, with the attendance page's own actions.
    { key: "lessons", icon: ListChecks, show: can("session.read") },
    // Their groups: level, seats, next lesson, the sheets owed this week.
    { key: "groups", icon: Users, show: hasGroups && can("group.read") },
    { key: "calendar", icon: CalendarDays, show: can("schedule.read") },
    // When the teacher pressed Enter on each lesson — the workspace itself is teacher.read.
    { key: "punctuality", icon: AlarmClock, show: can("teacher.read") && onlineLessons },
    // The pay card lives here too — whoever sets the hourly rate must reach it without payroll.
    { key: "salary", icon: Wallet, show: can("payout.read") || can("teacher.set_pay") },
    {
      key: "reports",
      icon: FileText,
      show: can("teacher_report.manage") || can("session.read"),
    },
  ];

  if (teacher === null) return <TeacherWorkspaceSkeleton />;

  const isActive = teacher.deleted_at == null;
  const hours = weeklyHours(teacher.availability ?? []);
  const pay = paySummary(teacher);

  return (
    <div className="space-y-5" data-testid="teacher-workspace">
      <Link
        href="/teachers"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t("backToList")}
      </Link>

      <PageHero
        latticeId="teacher-hero-lattice"
        avatarName={teacher.full_name}
        title={teacher.full_name}
        badges={
          <>
            <HeroBadge>
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  isActive ? "animate-pulse bg-emerald-300" : "bg-white/50",
                )}
              />
              {isActive ? t("stat.active") : archive ? tArchive("archived") : t("stat.inactive")}
            </HeroBadge>
            {teacher.specialization && (
              <HeroBadge tone="gold">
                <BadgeCheck className="size-3" aria-hidden />
                {teacher.specialization}
              </HeroBadge>
            )}
            {/* The levels this teacher takes, one badge each. */}
            {levelsOn &&
              (teacher.levels ?? []).map((l) => (
                <HeroBadge key={l.id} tone="gold">
                  {l.name}
                </HeroBadge>
              ))}
            {teacher.phone && (
              <HeroBadge>
                <MessageCircle className="size-3" aria-hidden />
                <span dir="ltr" className="tabular-nums">
                  {teacher.phone}
                </span>
              </HeroBadge>
            )}
          </>
        }
      />

      {/* ── Fact strip ───────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FactCard
          icon={Banknote}
          label={t("colRate")}
          tone="violet"
          value={<span className="break-words">{pay.value}</span>}
          sub={
            // The rate is edited on the Salary tab; this is the door to it from the first screen.
            can("teacher.set_pay") ? (
              <>
                {pay.sub && <span className="block">{pay.sub}</span>}
                <button
                  type="button"
                  onClick={() => setTab("salary")}
                  className="text-primary mt-1 inline-flex items-center gap-1 text-xs font-semibold hover:underline"
                  data-testid="teacher-edit-pay"
                >
                  <Pencil className="size-3" aria-hidden />
                  {t("pay.editRate")}
                </button>
              </>
            ) : (
              pay.sub
            )
          }
        />
        <FactCard
          icon={Users}
          label={t("detail.students")}
          tone="emerald"
          muted={students.length === 0}
          value={students.length === 0 ? t("detail.noStudents") : students.length}
          sub={students.length > 0 ? t("fact.currentLoad") : undefined}
        />
        <FactCard
          icon={Clock}
          label={t("detail.availability")}
          tone="gold"
          muted={hours === 0}
          value={hours === 0 ? t("fact.noAvailability") : t("fact.hoursWeek", { hours })}
          sub={
            hours > 0
              ? t("fact.windows", { count: teacher.availability?.length ?? 0 })
              : undefined
          }
        />
        <FactCard
          icon={GraduationCap}
          label={t("colSpecialization")}
          tone="slate"
          muted={!teacher.specialization}
          value={teacher.specialization ?? t("detail.noSpecialization")}
          sub={teacher.timezone ?? undefined}
        />
      </div>

      {/* ── Tab rail ─────────────────────────────────────────────────── */}
      <div className="bg-card scroll-ornate flex gap-1 overflow-x-auto rounded-2xl border p-1.5 shadow-sm">
        {tabs
          .filter((tb) => tb.show)
          .map(({ key, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                aria-current={active ? "page" : undefined}
                data-testid={`teacher-tab-${key}`}
                className={cn(
                  "relative flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-all",
                  active
                    ? "bg-primary/10 text-primary ring-primary/20 ring-1"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {/* The gold thread marks the open tab — the frame's own way of saying "here". */}
                {active && (
                  <span
                    className="via-gold absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent to-transparent"
                    aria-hidden
                  />
                )}
                <Icon className="size-4" aria-hidden />
                {t(`tabs.${key}`)}
              </button>
            );
          })}
      </div>

      {/* ── Tab content ──────────────────────────────────────────────── */}
      {tab === "profile" && (
        <TeacherDetail
          teacherId={teacherId}
          showHero={false}
          onBack={() => router.push("/teachers")}
          onSaved={() => void loadHeader()}
          onDeactivated={() => router.push("/teachers")}
        />
      )}

      {tab === "lessons" && <TeacherLessons teacherId={teacherId} />}

      {tab === "groups" && <TeacherGroups teacherId={teacherId} />}

      {tab === "calendar" && (
        <TeacherCalendar
          teacherId={teacherId}
          availability={teacher.availability ?? []}
          timeZone={teacher.timezone ?? undefined}
        />
      )}

      {tab === "punctuality" && (
        <div className="bg-card rounded-2xl border p-5 shadow-sm sm:p-6">
          <TeacherPunctuality teacherId={teacherId} />
        </div>
      )}

      {tab === "salary" && (
        <TeacherSalary teacherId={teacherId} onPayChanged={() => void loadHeader()} />
      )}

      {tab === "reports" && <TeacherReports teacherId={teacherId} />}
    </div>
  );
}

// ── Skeleton ──────────────────────────────────────────────────────────────────

/**
 * Shown while the workspace loads — and exported so the route's `loading.tsx` shows the SAME
 * shape the instant a teacher row is clicked, instead of the list sitting frozen with no signal.
 */
export function TeacherWorkspaceSkeleton() {
  return (
    <div className="space-y-5" data-testid="teacher-workspace-skeleton">
      <div className="bg-muted h-5 w-24 animate-pulse rounded" />
      <div
        className="relative h-[8.5rem] overflow-hidden rounded-2xl shadow-lg"
        style={{
          background:
            "var(--hero-gradient)",
        }}
      >
        <KhatamLattice
          id="teacher-skeleton-lattice"
          size={64}
          className="ornament pointer-events-none absolute inset-0 h-full w-full text-white opacity-[0.16]"
        />
        <div className="relative flex items-center gap-4 p-4 sm:p-6">
          <div className="size-16 shrink-0 animate-pulse rounded-2xl bg-white/20" />
          <div className="min-w-0 space-y-2">
            <div className="h-6 w-40 animate-pulse rounded bg-white/25 sm:w-52" />
            <div className="h-4 w-36 animate-pulse rounded bg-white/15" />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="bg-card flex items-start gap-3 rounded-xl border p-3.5 shadow-sm"
          >
            <div className="bg-muted size-9 shrink-0 animate-pulse rounded-xl" />
            <div className="flex-1 space-y-2 py-0.5">
              <div className="bg-muted h-2.5 w-16 animate-pulse rounded" />
              <div className="bg-muted h-3.5 w-24 animate-pulse rounded" />
            </div>
          </div>
        ))}
      </div>
      <div className="bg-card h-13 animate-pulse rounded-2xl border shadow-sm" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="bg-card rounded-2xl border shadow-sm">
            <div className="bg-muted/40 h-16 rounded-t-2xl border-b" />
            <div className="space-y-3 p-5">
              <div className="bg-muted h-9 animate-pulse rounded-xl" />
              <div className="bg-muted h-9 animate-pulse rounded-xl" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
