"use client";

import { academyDay, academyDayStartIso, academyTimeZone, academyToday } from "@/lib/academy-clock";
import { SESSION_STATUS } from "@academiq/contracts";
import {
  AlarmClock,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  Hourglass,
  Loader2,
  MessageCircle,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  UserCheck,
  UserRoundCog,
  Users,
  UserX,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AttendanceReportModal } from "@/components/attendance/attendance-report-modal";
import { CreateClassModal } from "@/components/attendance/create-class-modal";
import {
  EnterLessonButton,
  TeacherEnteredChip,
  useNow,
} from "@/components/attendance/enter-lesson-button";
import { FollowControl, type FollowInfo } from "@/components/attendance/follow-control";
import {
  EMPTY_OVERDUE_FILTERS,
  OverdueLessonsBoard,
  type OverdueFilters,
  useOverdueLessons,
} from "@/components/attendance/overdue-lessons";
import { RescheduleModal } from "@/components/attendance/reschedule-modal";
import { SubstituteChip, SubstituteModal } from "@/components/attendance/substitute-modal";
import { AwaitingTimeBoard, useAwaitingTime } from "@/components/attendance/awaiting-time-lessons";
import { AdminNoteButton } from "@/components/attendance/admin-note-button";
import { RevertOutcomeDialog } from "@/components/attendance/revert-outcome-dialog";
import { StatusBadge } from "@/components/attendance/status-badge";
import { useAuth } from "@/components/auth-provider";
import { DeleteLessonDialog } from "@/components/teachers/teacher-lessons";
import { useCapability, useCentreLook, useOnlineLessons } from "@/lib/capabilities";
import { useLessonPolicy } from "@/lib/lesson-policy";
import { actorLabel, DoneByCell, useTeamActorsState } from "@/components/team/done-by";
import {
  addDays,
  addMonths,
  dayLongLabel,
  monthYearLabel,
  startOfMonth,
  startOfWeek,
  weekRangeLabel,
} from "@/components/scheduling/calendar/utils";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SegmentTile } from "@/components/ui/segment-tile";
import {
  getSessionsByDay,
  listTeachers,
  type DaySession,
  type TeacherRow,
  setSessionAdminNote,
} from "@/lib/api";
import { HOLIDAY_REASON } from "@/lib/holidays-api";
import { fetchRoster } from "@/lib/roster";
import { type ExcelColumn, exportRowsToExcel } from "@/lib/export-excel";
import { cn } from "@/lib/utils";

type Selected = { id: string; name: string | null } | null;

/** How much of the calendar the worklist covers at once. */
type RangeMode = "day" | "week" | "month";

const RANGE_MODES: RangeMode[] = ["day", "week", "month"];

function isRangeMode(v: string | null): v is RangeMode {
  return v === "day" || v === "week" || v === "month";
}

/** Which of the page's two worklists is open: the picked period, or the held-up backlog. */
type Section = "period" | "overdue" | "awaiting";

/** Today on the academy's clock, whatever the device is set to. */
function todayStr(): string {
  return academyToday();
}

/** The calendar date (Y-m-d) an instant falls on, on the academy's clock. */
function localDay(utcIso: string): string {
  return academyDay(utcIso);
}

/**
 * The half-open window the list covers, from the anchor day and the range mode. The instants are
 * built from midnight on the ACADEMY's clock, so "the 3rd" is the academy's 3rd on every device
 * (a PC left on summer time used to ask for a day that began an hour early).
 */
function periodBounds(
  anchor: string,
  mode: RangeMode,
): { firstDay: string; lastDay: string; from: string; to: string } {
  const firstDay =
    mode === "day"
      ? anchor
      : mode === "week"
        ? startOfWeek(anchor)
        : startOfMonth(anchor);
  const endExclusive =
    mode === "day"
      ? addDays(anchor, 1)
      : mode === "week"
        ? addDays(firstDay, 7)
        : addMonths(firstDay, 1);
  return {
    firstDay,
    // The last day INSIDE the window — what a label reads to, and what "does this period
    // contain today?" is measured against.
    lastDay: addDays(endExclusive, -1),
    from: academyDayStartIso(firstDay),
    to: academyDayStartIso(endExclusive),
  };
}

/** Move the anchor one whole period back (-1) or forward (+1). */
function shiftAnchor(anchor: string, mode: RangeMode, step: -1 | 1): string {
  if (mode === "day") return addDays(anchor, step);
  if (mode === "week") return addDays(anchor, step * 7);
  return addMonths(startOfMonth(anchor), step);
}

// ── Status → subtle row tint ────────────────────────────────────────────────
const STATUS_ROW: Record<string, string> = {
  ATTENDED: "bg-emerald-50/40 dark:bg-emerald-950/10",
  ABSENT_UNEXCUSED: "bg-amber-50/40 dark:bg-amber-950/10",
  RESCHEDULED: "bg-violet-50/40 dark:bg-violet-950/10",
  ABSENT_EXCUSED: "",
  CANCELLED_BY_TEACHER: "bg-rose-50/60 dark:bg-rose-950/15",
  CANCELLED_BY_STUDENT: "bg-rose-50/60 dark:bg-rose-950/15",
  SCHEDULED: "",
};

// ── Status → coloured dot in the Time cell ──────────────────────────────────
const STATUS_DOT: Record<string, string> = {
  SCHEDULED: "bg-blue-500",
  ATTENDED: "bg-emerald-500",
  ABSENT_UNEXCUSED: "bg-amber-500",
  ABSENT_EXCUSED: "bg-slate-400",
  CANCELLED_BY_TEACHER: "bg-rose-500",
  CANCELLED_BY_STUDENT: "bg-rose-500",
  RESCHEDULED: "bg-violet-500",
};

/** How far ahead a row shows its greyed-out Enter button — beyond this the row stays quiet. */
const ENTER_EARLY_HORIZON_MINUTES = 180;

/** The "Done by" filter value for lessons their own teacher marked (not a team login id). */
const DONE_BY_TEACHER = "teacher";

/** حصصي / كل الحصص — the lessons of the students this login added, or the whole academy's. */
type LessonScope = "mine" | "all";

const LESSON_SCOPES: { key: LessonScope; icon: typeof Users }[] = [
  { key: "mine", icon: UserCheck },
  { key: "all", icon: Users },
];

/** Where a login's last tab is remembered, per browser — one key per user, so a shared desk computer keeps each supervisor's own. */
function scopeKey(userId: string): string {
  return `attendance.scope.${userId}`;
}

/** The tab a login left the page on; "mine" until they pick otherwise. */
function readScope(userId: string | undefined): LessonScope {
  if (!userId) return "mine";
  try {
    return window.localStorage.getItem(scopeKey(userId)) === "all" ? "all" : "mine";
  } catch {
    return "mine";
  }
}

export function AttendanceManager({ header }: { header?: React.ReactNode } = {}) {
  const t = useTranslations("attendance");
  const tSched = useTranslations("scheduling");
  const tDt = useTranslations("datatable");
  const tDone = useTranslations("doneBy");
  const tHolidays = useTranslations("holidays");
  const tBilling = useTranslations("attendance.cancelBilling");
  const locale = useLocale();
  const { session: auth, can } = useAuth();
  const isTeacher = auth?.role === "TEACHER";
  // A session can only be moved while it is still SCHEDULED (the server marks the origin
  // RESCHEDULED and mints the successor), so the action only appears on those rows.
  const canReschedule = can("session.reschedule");
  // Undo a recorded outcome, putting the lesson back to pending — which is also what makes it
  // reschedulable again, so the two actions sit side by side on the row.
  const canRevert = can("session.revert_attendance");
  // Hand one lesson to another teacher (backup / leave cover): the office only, on a lesson still
  // to be marked or already held — the API refuses a cancelled one.
  const canSubstitute = can("session.cancel") && !isTeacher;
  // Owners and teachers alike may log a one-off class the timetable never produced; the API
  // confines a teacher to their own roster.
  const canCreateClass = can("session.create");
  // Delete a lesson outright (a hidden no-money tombstone server-side). Quran academies only, as on
  // the student timetable: a centre's lessons belong to its subscriptions. Never a trial's lesson.
  const isCentreProfile = useCentreLook();
  const canDelete = can("session.delete") && !isCentreProfile;
  // "Following": a supervisor saying they are on this lesson. The click is measured on the
  // Supervision page and silences the WhatsApp not-marked reminder for the lesson.
  // The control belongs to the Supervision feature: an academy with it switched off (a learning
  // centre's preset) has no Supervision page to measure the click on, so the button is not offered.
  const hasSupervision = useCapability("supervision");
  // Settings → سياسة الحصص: then absence is an outcome, and a status to filter by.
  const hasLessonPolicy = useLessonPolicy() !== null;
  // A centre whose lessons are all in rooms has no Enter button (Settings → Academy).
  const onlineLessons = useOnlineLessons();
  // Only a centre loses it: every other academy's button stays as it was, whatever its switches.
  const isCentreDesk = useCapability("centre");
  const followOffered = hasSupervision || !isCentreDesk;
  const canFollow = can("session.follow") && followOffered;
  // The Enter button's clock: re-read every half minute so a lesson's button lights up on time.
  const now = useNow();

  // `date` is the ANCHOR day; `range` says how much of the calendar around it the list covers.
  const [date, setDate] = useState<string>(() => todayStr());
  const [range, setRange] = useState<RangeMode>("day");
  const [teacherId, setTeacherId] = useState("");
  const [status, setStatus] = useState("");
  // "Done by": one team login's id, or DONE_BY_TEACHER for lessons their own teacher marked.
  const [doneBy, setDoneBy] = useState("");
  const [trialOnly, setTrialOnly] = useState(false);
  const [search, setSearch] = useState("");

  const [sessions, setSessions] = useState<DaySession[] | null>(null);
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  const { actors, loaded: actorsLoaded } = useTeamActorsState();
  /**
   * حصصي / كل الحصص. An academy that runs several supervisors splits its students between them —
   * each one enrols their own and follows their lessons — so a supervisor's page opens on the
   * lessons of the students THEY added, with the whole academy one tab away. Offered to a team
   * login (never the owner, who runs everything, nor a teacher, who only has their own) once the
   * academy has more than one such login; with a single supervisor "mine" and "all" are the same
   * job. `mine` is null until the team is known, and nothing loads until then.
   */
  const isTeamLogin =
    !!auth && !isTeacher && auth.role !== "ACADEMY_OWNER" && auth.role !== "SUPER_ADMIN";
  const scopeOffered =
    isTeamLogin && actors.filter((a) => a.is_active && a.role !== "ACADEMY_OWNER").length > 1;
  const [scope, setScope] = useState<LessonScope>(() => readScope(auth?.user.id));
  const mine: boolean | null = !isTeamLogin
    ? false
    : !actorsLoaded
      ? null
      : scopeOffered && scope === "mine";
  function chooseScope(next: LessonScope) {
    setScope(next);
    if (!auth) return;
    try {
      window.localStorage.setItem(scopeKey(auth.user.id), next);
    } catch {
      // Private window / blocked storage: the tab still switches, it just is not remembered.
    }
  }
  // Who marked a lesson only needs telling apart once more than one person runs the academy.
  const showDoneByFilter = !isTeacher && actors.length > 1;
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selected>(null);
  const [rescheduling, setRescheduling] = useState<DaySession | null>(null);
  const [substituting, setSubstituting] = useState<DaySession | null>(null);
  const [reverting, setReverting] = useState<DaySession | null>(null);
  // The office's notes saved on this page, over what the list loaded (null = cleared).
  const [noteOverrides, setNoteOverrides] = useState<Record<string, string | null>>({});
  async function saveAdminNote(sessionId: string, note: string | null) {
    const res = await setSessionAdminNote(sessionId, note);
    setNoteOverrides((m) => ({ ...m, [sessionId]: res.admin_note }));
  }
  const [deleting, setDeleting] = useState<DaySession | null>(null);
  const [creating, setCreating] = useState(false);
  // Optimistic status overrides: updated immediately when attendance is recorded so
  // the row reflects the new status before the next full reload.
  const [statusOverrides, setStatusOverrides] = useState<Record<string, string>>({});
  // Same idea for a fresh "Following" click: the row shows who is on it before the next reload.
  const [followOverrides, setFollowOverrides] = useState<Record<string, FollowInfo>>({});
  const followInfo = (s: DaySession): FollowInfo | null =>
    followOverrides[s.id] ??
    (s.followed_at ? { followed_at: s.followed_at, followed_by_name: s.followed_by_name ?? null } : null);
  /**
   * Who recorded the lesson's outcome. A mark made on this page shows the caller straight away
   * (the server stamps them too); a lesson back at SCHEDULED has nobody on it.
   */
  const doneByOf = (s: DaySession): { name: string | null; teacher: boolean } => {
    const override = statusOverrides[s.id];
    if ((override ?? s.status) === "SCHEDULED") return { name: null, teacher: false };
    if (override) return { name: auth?.user.fullName ?? null, teacher: false };
    return { name: s.done_by_name ?? null, teacher: !!s.done_by_teacher };
  };
  /**
   * Why the lesson ended as it did: the reason typed when the cancellation or absence was
   * recorded, or while a teacher's cancel waits for approval, the reason on the request. A mark
   * made on this page shows its reason after the popup closes and the list reloads; until then a
   * row put back to pending shows none.
   */
  /**
   * What a cancelled or free lesson still earns the teacher, as the office decided when recording
   * it ("half a lesson"). Null for every lesson that pays by its status alone, and for a row just
   * re-marked on this page, until the reload brings the new decision.
   */
  const teacherShareOf = (s: DaySession): string | null => {
    if (statusOverrides[s.id] || !s.teacher_override) return null;
    if (!["CANCELLED_BY_STUDENT", "CANCELLED_BY_TEACHER", "FREE"].includes(s.status)) return null;
    const percent = s.teacher_pay_share_bp == null ? 100 : Math.round(s.teacher_pay_share_bp / 100);
    return t("teacherPaid", { share: tBilling(`share.${percent}`) });
  };
  const reasonOf = (s: DaySession): string | null => {
    const shown = statusOverrides[s.id] ?? s.status;
    const raw =
      shown === "SCHEDULED"
        ? s.pending_cancel_type
          ? s.pending_cancel_reason
          : null
        : s.status_reason;
    const text = raw?.trim();
    if (!text) return null;
    return text === HOLIDAY_REASON ? tHolidays("badge") : text;
  };
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  // The server returns at most one capped page per window; a busy month can reach it.
  const [truncated, setTruncated] = useState(false);

  // الحصص المعلقة — lessons already past their grace window with no outcome. Deliberately NOT tied
  // to the period on screen: the whole point is that they were left behind by it. Read on both
  // tabs, because the hero and the tab badge carry its count wherever the user is.
  const overdue = useOverdueLessons(0, mine);
  // Lessons excused before their make-up time was agreed: stopped, waiting for a time.
  const awaiting = useAwaitingTime(true);
  const [section, setSection] = useState<Section>("period");
  // Kept here rather than in the board, so a trip to the period tab and back keeps the chase.
  const [overdueFilters, setOverdueFilters] = useState<OverdueFilters>(EMPTY_OVERDUE_FILTERS);

  const timeFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: academyTimeZone() }),
    [locale],
  );

  // Honour a deep link from the calendar — /attendance?session=<id>&date=<d>&range=<r>&name=<n>
  // — by jumping to that day and opening the session's attendance report straight away.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const linkedDate = params.get("date");
    const linkedRange = params.get("range");
    const sid = params.get("session");
    // ?view=overdue opens straight on the held-up tab (the dashboard's urgent card links there).
    // A session link always lands on the period, where that lesson's row is.
    if (!sid && params.get("view") === "overdue") setSection("overdue");
    if (!sid && params.get("view") === "awaiting") setSection("awaiting");
    if (linkedDate) setDate(linkedDate);
    // A link to one session always lands on that session's own day: opening a whole month
    // around it would bury the row the link is about.
    if (!sid && isRangeMode(linkedRange)) setRange(linkedRange);
    if (sid) setSelected({ id: sid, name: params.get("name") });
  }, []);

  // The period on screen IS the URL. Keeping ?date/?range there means a refresh (or a shared
  // link) lands back on the same window instead of silently snapping to today and appearing to
  // lose rows. `session`/`name` are deliberately NOT carried over: they mean "open this report
  // once", so a refresh must not reopen it.
  useEffect(() => {
    const qs = new URLSearchParams();
    if (date !== todayStr()) qs.set("date", date);
    if (range !== "day") qs.set("range", range);
    if (section === "overdue" || section === "awaiting") qs.set("view", section);
    const query = qs.toString();
    window.history.replaceState(null, "", query ? `/attendance?${query}` : "/attendance");
  }, [date, range, section]);

  useEffect(() => {
    if (isTeacher) return;
    void fetchRoster(listTeachers, { filter: { status: "active" } })
      .then((r) => setTeachers(r.rows))
      .catch(() => setTeachers([]));
  }, [isTeacher]);

  // A deep link fires two loads back to back (today on mount, then the linked day), and the
  // filters can outrun each other too. Stamp each request and let only the newest one land, so
  // a slow response for the day you just left can never overwrite the day you are looking at.
  const reqSeq = useRef(0);

  const load = useCallback(async () => {
    if (mine === null) return; // the tab is not known yet
    const seq = ++reqSeq.current;
    setSessions(null);
    setStatusOverrides({});
    setFollowOverrides({});
    setError(null);
    setTruncated(false);
    try {
      const { from, to } = periodBounds(date, range);
      // Status and trial-only are applied on the CLIENT (below), not sent here. The endpoint
      // returns the whole window either way, and asking the server to pre-filter it made the
      // four counts above the list describe the filtered set rather than the period — so
      // pressing "Attended" left every other tile reading zero. Now the counts always describe
      // the period, the tiles can honestly act as filters, and changing one costs no round trip.
      const res = await getSessionsByDay({
        from,
        to,
        teacher_id: teacherId || undefined,
        mine,
      });
      if (seq !== reqSeq.current) return; // superseded
      setSessions(res.sessions);
      setTruncated(res.truncated ?? false);
    } catch (err) {
      if (seq !== reqSeq.current) return; // superseded
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [date, range, teacherId, mine]);

  useEffect(() => {
    void load();
  }, [load]);

  const today = todayStr();
  const bounds = useMemo(() => periodBounds(date, range), [date, range]);
  const multiDay = range !== "day";
  // Offering "today" is only useful when the window on screen does not already contain it.
  const showsToday = today >= bounds.firstDay && today <= bounds.lastDay;

  /** The period, narrowed by the status tile / select, the trial toggle and the text search. */
  const filteredSessions = useMemo(() => {
    if (!sessions) return null;
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (status && s.status !== status) return false;
      if (doneBy === DONE_BY_TEACHER ? !s.done_by_teacher : doneBy && s.done_by_user_id !== doneBy) {
        return false;
      }
      if (
        trialOnly &&
        s.student_status !== "TRIAL" &&
        s.student_status !== "TRIAL_BOOKED"
      ) {
        return false;
      }
      if (
        q &&
        !s.student_name?.toLowerCase().includes(q) &&
        !s.teacher_name?.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [sessions, search, status, trialOnly, doneBy]);

  const total = sessions?.length ?? 0;
  const attendedCount = sessions?.filter((s) => s.status === "ATTENDED").length ?? 0;
  const pendingCount = sessions?.filter((s) => s.status === "SCHEDULED").length ?? 0;
  const trialCount =
    sessions?.filter(
      (s) => s.student_status === "TRIAL" || s.student_status === "TRIAL_BOOKED",
    ).length ?? 0;

  /** Each cut's share of the whole period — the context a bare count never carries. */
  const dayShare = (value: number) =>
    total > 0 ? Math.round((value / total) * 100) : null;

  // Per-teacher free (trial) lesson breakdown — owner sees all teachers; teacher sees their own row only
  const teacherTrials = useMemo(() => {
    if (!sessions) return null;
    const map = new Map<string, { name: string; count: number }>();
    for (const s of sessions) {
      if (s.student_status === "TRIAL" || s.student_status === "TRIAL_BOOKED") {
        const existing = map.get(s.teacher_id);
        if (existing) {
          existing.count++;
        } else {
          map.set(s.teacher_id, { name: s.teacher_name ?? "—", count: 1 });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [sessions]);

  const periodLabel =
    range === "day"
      ? dayLongLabel(date, locale)
      : range === "week"
        ? weekRangeLabel(bounds.firstDay, locale)
        : monthYearLabel(bounds.firstDay, locale);

  /** A short "Sat 3 Aug" stamp, for rows that no longer all belong to the same day. */
  const dayStampFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: academyTimeZone(),
      }),
    [locale],
  );

  /**
   * Once the window spans more than a day a flat list stops being readable — "9:00" means
   * nothing without its date. Bucket the rows by their local day (the feed is already
   * time-sorted, so each bucket keeps its order) and let the list print a header per day.
   */
  const dayGroups = useMemo(() => {
    if (filteredSessions === null) return null;
    const groups: { day: string; rows: DaySession[] }[] = [];
    for (const s of filteredSessions) {
      const day = localDay(s.scheduled_at_utc);
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.rows.push(s);
      else groups.push({ day, rows: [s] });
    }
    return groups;
  }, [filteredSessions]);

  /** Columns in the desktop table — the Teacher and Done-by columns are owner-only. */
  const colCount = 6 + (isTeacher ? 0 : 2);

  const hasActiveFilters = !!(teacherId || status || trialOnly || search || doneBy);

  function clearFilters() {
    setTeacherId("");
    setStatus("");
    setDoneBy("");
    setTrialOnly(false);
    setSearch("");
  }

  function openSession(s: DaySession) {
    setSelected({ id: s.id, name: s.student_name });
  }

  // Export the day's sessions as currently filtered. This view loads a whole day at
  // once (no server pagination), so the visible rows ARE the full matching set.
  async function handleExport() {
    const rows = filteredSessions ?? [];
    if (exporting || rows.length === 0) return;
    setExporting(true);
    setExportError(null);
    try {
      const columns: ExcelColumn<DaySession>[] = [
        {
          header: t("date"),
          value: (s) => dayStampFmt.format(new Date(s.scheduled_at_utc)),
          width: 22,
        },
        {
          header: t("colTime"),
          value: (s) => timeFmt.format(new Date(s.scheduled_at_utc)),
        },
        { header: t("colStudent"), value: (s) => s.student_name, width: 24 },
        ...(!isTeacher
          ? [
              {
                header: t("teacher"),
                value: (s: DaySession) => s.teacher_name,
                width: 24,
              } satisfies ExcelColumn<DaySession>,
            ]
          : []),
        {
          header: t("colDuration"),
          value: (s) => `${s.duration_minutes} ${t("min")}`,
        },
        { header: t("status"), value: (s) => tSched(`status.${s.status}`) },
        { header: t("colReason"), value: (s) => reasonOf(s) ?? "", width: 30 },
        ...(!isTeacher
          ? [
              {
                header: tDone("col"),
                value: (s: DaySession) => s.done_by_name ?? "",
                width: 22,
              } satisfies ExcelColumn<DaySession>,
            ]
          : []),
        {
          header: t("trial"),
          value: (s) =>
            s.student_status === "TRIAL" || s.student_status === "TRIAL_BOOKED"
              ? t("trial")
              : "",
        },
      ];
      await exportRowsToExcel({
        fileName: multiDay
          ? `attendance-${bounds.firstDay}_${bounds.lastDay}`
          : `attendance-${date}`,
        sheetName: t("managerTitle"),
        columns,
        rows,
        rightToLeft: locale === "ar",
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : tDt("exportError"));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* No hero banner (Ahmed 2026-11-22). Its badges were already on the page — the held-up
          count on its tab, "today" in the period bar, the unmarked count in the tiles — and
          "create a lesson" moved beside the tabs. */}
      <h1 className="sr-only">{t("managerTitle")}</h1>

      {header}

      {/* ── حصصي / كل الحصص ─────────────────────────────────────────────
          Above everything it narrows: both tabs, their counts and their lists all follow it. */}
      {scopeOffered && (
        <div className="space-y-1.5">
          <div
            role="tablist"
            aria-label={t("scope.label")}
            data-testid="lesson-scope"
            className="bg-muted/60 inline-flex items-center gap-0.5 rounded-xl p-1"
          >
            {LESSON_SCOPES.map(({ key, icon: Icon }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={scope === key}
                data-testid={`scope-${key}`}
                onClick={() => chooseScope(key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition-colors",
                  scope === key
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {t(`scope.${key}`)}
              </button>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            {t(scope === "mine" ? "scope.mineHint" : "scope.allHint")}
          </p>
        </div>
      )}

      {/* ── حضور الفترة / الحصص المعلقة ─────────────────────────────────
          Two jobs, two tabs. The period worklist is about the window you picked; the held-up list
          is about everything that window left behind. Stacked on one page, the backlog was a
          five-row strip fighting the day's list for attention — as its own tab it gets the full
          set of filters and the counts it needs to be worked, and its badge keeps it loud. */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="tablist"
          aria-label={t("section.label")}
          data-testid="attendance-section"
          className="no-scrollbar bg-muted/60 flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-2xl p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={section === "period"}
            data-testid="section-period"
            onClick={() => setSection("period")}
            className={cn(
              "inline-flex flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors sm:px-4",
              section === "period"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ClipboardCheck className="size-4" aria-hidden />
            {t("section.period")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === "overdue"}
            data-testid="section-overdue"
            onClick={() => setSection("overdue")}
            className={cn(
              "inline-flex flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors sm:px-4",
              section === "overdue"
                ? "bg-background text-rose-700 shadow-sm ring-1 ring-rose-300 dark:text-rose-300 dark:ring-rose-900/60"
                : overdue.count > 0
                  ? "text-rose-700 hover:text-rose-800 dark:text-rose-300"
                  : "text-muted-foreground hover:text-foreground",
            )}
          >
            <AlarmClock className="size-4" aria-hidden />
            {t("section.overdue")}
            {overdue.count > 0 && (
              <span
                data-testid="section-overdue-count"
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold tabular-nums text-white"
              >
                {overdue.count.toLocaleString()}
              </span>
            )}
          </button>
          {/* Only once something waits: most days nothing does, and the page stays two tabs. */}
          {(awaiting.total > 0 || section === "awaiting") && (
            <button
              type="button"
              role="tab"
              aria-selected={section === "awaiting"}
              data-testid="section-awaiting"
              onClick={() => setSection("awaiting")}
              className={cn(
                "inline-flex flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors sm:px-4",
                section === "awaiting"
                  ? "bg-background text-amber-700 shadow-sm ring-1 ring-amber-300 dark:text-amber-300 dark:ring-amber-900/60"
                  : "text-amber-700 hover:text-amber-800 dark:text-amber-300",
              )}
            >
              <Hourglass className="size-4" aria-hidden />
              {t("section.awaiting")}
              {awaiting.total > 0 && (
                <span
                  data-testid="section-awaiting-count"
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-bold tabular-nums text-white"
                >
                  {awaiting.total.toLocaleString()}
                </span>
              )}
            </button>
          )}
        </div>
        {canCreateClass && (
          <Button
            type="button"
            size="lg"
            data-testid="create-class"
            className="gap-2 shadow-sm"
            onClick={() => setCreating(true)}
          >
            <CalendarPlus className="size-4" aria-hidden />
            {t("createClass")}
          </Button>
        )}
      </div>

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}

      {section === "awaiting" ? (
        <AwaitingTimeBoard
          state={awaiting}
          onChanged={() => {
            void load();
            overdue.reload();
          }}
          onError={setError}
        />
      ) : section === "overdue" ? (
        <OverdueLessonsBoard
          state={overdue}
          filters={overdueFilters}
          onFiltersChange={setOverdueFilters}
          onOpen={openSession}
          onReschedule={canReschedule ? setRescheduling : undefined}
          isTeacher={isTeacher}
          // Under "My lessons" every row is already the caller's own students.
          showSupervisorFilter={showDoneByFilter && !mine}
          canFollow={canFollow}
          onError={setError}
          onSeeAll={mine ? () => chooseScope("all") : undefined}
          // The same rule as a row's delete on the period table (Quran academies, session.delete).
          onBulkDeleted={
            canDelete
              ? () => {
                  overdue.reload();
                  void load();
                }
              : undefined
          }
        />
      ) : (
        <>
          {/* ── Period navigator ──────────────────────────────────────────────
              The page used to be nailed to today, which left a past or future lesson reachable only
              through a calendar deep link. Pick any day here, or widen the window to a whole week or
              month; the counts, filters, list and export below all follow it. */}
          <div
            className="bg-card flex flex-wrap items-center gap-3 rounded-2xl border p-3 shadow-sm"
            data-testid="period-nav"
          >
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t("prevPeriod")}
                title={t("prevPeriod")}
                data-testid="period-prev"
                onClick={() => setDate((d) => shiftAnchor(d, range, -1))}
              >
                <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
              </Button>

              {/* A month window is picked as a month; a day or week is picked by its day. */}
              {range === "month" ? (
                <input
                  type="month"
                  aria-label={t("pickMonth")}
                  data-testid="period-month-input"
                  value={date.slice(0, 7)}
                  onChange={(e) => {
                    // An empty value means the field is mid-edit — keep the month we are on.
                    if (e.target.value) setDate(`${e.target.value}-01`);
                  }}
                  className="border-input bg-background focus:border-primary focus:ring-primary/15 h-9 rounded-xl border px-3 text-sm outline-none focus:ring-3"
                />
              ) : (
                <input
                  type="date"
                  aria-label={t("pickDate")}
                  data-testid="period-date-input"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) setDate(e.target.value);
                  }}
                  className="border-input bg-background focus:border-primary focus:ring-primary/15 h-9 rounded-xl border px-3 text-sm outline-none focus:ring-3"
                />
              )}

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t("nextPeriod")}
                title={t("nextPeriod")}
                data-testid="period-next"
                onClick={() => setDate((d) => shiftAnchor(d, range, 1))}
              >
                <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ms-1 h-9"
                data-testid="period-today"
                onClick={() => setDate(today)}
              >
                {t("today")}
              </Button>
            </div>

            {/* Day / week / month */}
            <div
              role="group"
              aria-label={t("rangeLabel")}
              className="bg-muted/60 ms-auto inline-flex items-center gap-0.5 rounded-xl p-0.5"
            >
              {RANGE_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  data-testid={`range-${mode}`}
                  aria-pressed={range === mode}
                  onClick={() => setRange(mode)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                    range === mode
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(`range_${mode}`)}
                </button>
              ))}
            </div>

            <p className="text-muted-foreground w-full text-xs" data-testid="period-label">
              {periodLabel}
            </p>
          </div>

          {/* ── The period, cut four ways ────────────────────────────────────
              These were a read-only scoreboard. Each one is now the filter that produces it, so the
              number and the worklist below it always agree. */}
          <div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <SegmentTile
                testKey="all"
                icon={CalendarClock}
                label={t("totalCount")}
                value={sessions === null ? null : total}
                share={null}
                tone="emerald"
                selected={!status && !trialOnly}
                onSelect={() => {
                  setStatus("");
                  setTrialOnly(false);
                }}
              />
              <SegmentTile
                testKey="attended"
                icon={CheckCircle2}
                label={t("attendedCount")}
                value={sessions === null ? null : attendedCount}
                share={dayShare(attendedCount)}
                tone="teal"
                selected={status === "ATTENDED"}
                onSelect={() => {
                  setTrialOnly(false);
                  setStatus((prev) => (prev === "ATTENDED" ? "" : "ATTENDED"));
                }}
              />
              <SegmentTile
                testKey="pending"
                icon={UserX}
                label={t("pendingCount")}
                value={sessions === null ? null : pendingCount}
                share={dayShare(pendingCount)}
                tone="gold"
                selected={status === "SCHEDULED"}
                onSelect={() => {
                  setTrialOnly(false);
                  setStatus((prev) => (prev === "SCHEDULED" ? "" : "SCHEDULED"));
                }}
              />
              <SegmentTile
                testKey="trials"
                icon={Sparkles}
                label={t("trialsCount")}
                value={sessions === null ? null : trialCount}
                share={dayShare(trialCount)}
                tone="violet"
                selected={trialOnly}
                onSelect={() => {
                  setStatus("");
                  setTrialOnly((prev) => !prev);
                }}
              />
            </div>
            <p className="text-muted-foreground/80 mt-2 text-[11px]">
              {t("tilesHint")}
            </p>
          </div>

          {/* ── Free (trial) lessons breakdown ──────────────────────────────── */}
          {teacherTrials !== null && teacherTrials.length > 0 && (
            <div className="overflow-hidden rounded-2xl border border-amber-200 bg-amber-50/60 shadow-sm dark:border-amber-900/40 dark:bg-amber-950/10">
              <div className="flex items-center gap-2 border-b border-amber-200 px-5 py-3 dark:border-amber-900/40">
                <Sparkles className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <h2 className="text-sm font-semibold text-amber-800 dark:text-amber-200">
                  {t("freeTrialsTitle")}
                </h2>
                <span className="ms-auto text-xs font-medium text-amber-600 dark:text-amber-400">
                  {trialCount} {trialCount === 1 ? t("trialSession") : t("trialSessions")}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2 px-5 py-3">
                {teacherTrials.map((row) => (
                  <div key={row.name} className="flex items-center gap-2">
                    <span className="text-sm font-medium text-amber-900 dark:text-amber-100">
                      {row.name}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                      <Sparkles className="size-2.5" />
                      {row.count}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── Filter toolbar ────────────────────────────────────────────────── */}
          <div className="bg-card flex flex-wrap items-end gap-3 rounded-2xl border p-3 shadow-sm sm:p-4">
            {/* Search — its own row on a phone; with a zero flex basis it would otherwise stay beside
                the selects and be squeezed to nothing. */}
            <div className="relative min-w-full flex-1 sm:min-w-0">
              <Search className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" />
              <input
                type="search"
                aria-label={t("searchPlaceholder")}
                placeholder={t("searchPlaceholder")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 h-9 w-full rounded-xl border py-2 pe-3 ps-9 text-sm outline-none focus:ring-3"
              />
            </div>

            {/* Teacher filter (Owner only) */}
            {!isTeacher && (
              <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-none">
                <label className="text-muted-foreground text-xs font-medium">{t("teacher")}</label>
                <select
                  aria-label={t("teacher")}
                  value={teacherId}
                  onChange={(e) => setTeacherId(e.target.value)}
                  className="border-input bg-background h-9 w-full rounded-xl border px-3 text-sm outline-none focus:border-primary focus:ring-3 focus:ring-primary/15 sm:w-auto"
                >
                  <option value="">{t("allTeachers")}</option>
                  {teachers.map((tch) => (
                    <option key={tch.id} value={tch.id}>
                      {tch.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Status filter */}
            <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-none">
              <label className="text-muted-foreground text-xs font-medium">{t("status")}</label>
              <select
                aria-label={t("status")}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="border-input bg-background h-9 w-full rounded-xl border px-3 text-sm outline-none focus:border-primary focus:ring-3 focus:ring-primary/15 sm:w-auto"
              >
                <option value="">{t("allStatuses")}</option>
                {SESSION_STATUS.filter(
                  // Absence is an outcome only where the academy wrote a lesson policy.
                  (s) => hasLessonPolicy || (s !== "ABSENT_UNEXCUSED" && s !== "ABSENT_EXCUSED"),
                ).map((s) => (
                  <option key={s} value={s}>
                    {tSched(`status.${s}`)}
                  </option>
                ))}
              </select>
            </div>

            {/* Done-by filter — only once more than one person runs the academy */}
            {showDoneByFilter && (
              <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-none">
                <label className="text-muted-foreground text-xs font-medium">{tDone("filter")}</label>
                <select
                  aria-label={tDone("filter")}
                  data-testid="done-by-filter"
                  value={doneBy}
                  onChange={(e) => setDoneBy(e.target.value)}
                  className="border-input bg-background h-9 w-full rounded-xl border px-3 text-sm outline-none focus:border-primary focus:ring-3 focus:ring-primary/15 sm:w-auto"
                >
                  <option value="">{tDone("everyone")}</option>
                  <option value={DONE_BY_TEACHER}>{tDone("theTeacher")}</option>
                  {actors.map((a) => (
                    <option key={a.id} value={a.id}>
                      {actorLabel(a, tDone("off"))}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Trials-only toggle */}
            <Button
              type="button"
              variant={trialOnly ? "default" : "outline"}
              size="sm"
              onClick={() => setTrialOnly((v) => !v)}
              className={cn(
                "h-9 gap-1.5",
                trialOnly && "border-transparent bg-amber-500 text-white hover:bg-amber-600",
              )}
            >
              <Sparkles className="size-3.5" />
              {t("trialsOnly")}
            </Button>

            {/* Clear all */}
            {hasActiveFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground h-9 gap-1"
                onClick={clearFilters}
              >
                <X className="size-3.5" />
                {t("clearFilters")}
              </Button>
            )}
          </div>

          {truncated && <AlertBanner variant="info" message={t("periodTruncated")} />}

          {/* ── Sessions table ────────────────────────────────────────────────── */}
          <div className="bg-card overflow-hidden rounded-2xl border shadow-sm" data-testid="day-sessions">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold">{periodLabel}</h2>
                <p className="text-muted-foreground text-xs">
                  {multiDay ? t("periodSubtitle") : t("daySubtitle")}
                </p>
              </div>
              {filteredSessions !== null && filteredSessions.length > 0 && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleExport()}
                    disabled={exporting}
                    className="gap-1.5"
                    data-testid="attendance-export"
                  >
                    {exporting ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <FileSpreadsheet className="size-3.5" aria-hidden />
                    )}
                    {tDt("export")}
                  </Button>
                  <span className="text-muted-foreground bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums">
                    {filteredSessions.length}
                  </span>
                </div>
              )}
            </div>
            {exportError && (
              <p
                className="text-destructive border-b px-5 py-2 text-xs font-medium"
                role="alert"
              >
                {exportError}
              </p>
            )}

            {filteredSessions === null ? (
              // Loading state
              <div className="divide-y" data-testid="day-loading">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-4 px-5 py-4" aria-hidden>
                    <div className="bg-muted h-4 w-14 animate-pulse rounded" />
                    <div className="bg-muted h-4 flex-1 animate-pulse rounded" />
                    <div className="bg-muted h-4 w-28 animate-pulse rounded" />
                    <div className="bg-muted h-4 w-16 animate-pulse rounded" />
                    <div className="bg-muted h-6 w-20 animate-pulse rounded-full" />
                    <div className="bg-muted h-7 w-16 animate-pulse rounded-lg" />
                  </div>
                ))}
              </div>
            ) : filteredSessions.length === 0 ? (
              <div
                className="flex flex-col items-center px-5 py-14 text-center"
                data-testid="day-empty"
              >
                <div className="bg-muted mb-3 flex size-12 items-center justify-center rounded-full">
                  <CalendarClock className="text-muted-foreground size-5" />
                </div>
                <p className="text-sm font-medium">
                  {multiDay ? t("periodNone") : t("dayNone")}
                </p>
                {mine && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-3 gap-1"
                    data-testid="scope-empty-all"
                    onClick={() => chooseScope("all")}
                  >
                    <Users className="size-3.5" />
                    {t("scope.seeAll")}
                  </Button>
                )}
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-3 gap-1"
                    onClick={clearFilters}
                  >
                    <X className="size-3.5" />
                    {t("clearFilters")}
                  </Button>
                )}
              </div>
            ) : (
              <>
                {/* ── Desktop table ─────────────────────────────────────── */}
                <div className="hidden overflow-x-auto sm:block" data-testid="day-list">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/30 border-b">
                        <th className="text-muted-foreground px-5 py-3 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("colTime")}
                        </th>
                        <th className="text-muted-foreground px-5 py-3 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("colStudent")}
                        </th>
                        {!isTeacher && (
                          <th className="text-muted-foreground px-5 py-3 text-start text-xs font-semibold uppercase tracking-wide">
                            {t("teacher")}
                          </th>
                        )}
                        <th className="text-muted-foreground px-5 py-3 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("colDuration")}
                        </th>
                        <th className="text-muted-foreground px-5 py-3 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("status")}
                        </th>
                        <th className="text-muted-foreground px-5 py-3 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("colReason")}
                        </th>
                        {!isTeacher && (
                          <th className="text-muted-foreground px-5 py-3 text-start text-xs font-semibold uppercase tracking-wide">
                            {tDone("col")}
                          </th>
                        )}
                        <th className="px-5 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(dayGroups ?? []).map((group) => (
                        <Fragment key={group.day}>
                          {/* A day header, only once the window is wider than a single day. */}
                          {multiDay && (
                            <tr
                              className="bg-muted/40"
                              data-testid="day-group"
                              data-day={group.day}
                            >
                              <th
                                scope="colgroup"
                                colSpan={colCount}
                                className="text-muted-foreground px-5 py-2 text-start text-xs font-semibold"
                              >
                                {dayStampFmt.format(new Date(`${group.day}T12:00:00`))}
                                <span className="ms-2 font-normal tabular-nums opacity-70">
                                  {group.rows.length}
                                </span>
                              </th>
                            </tr>
                          )}
                          {group.rows.map((s) => {
                            const isTrial =
                              s.student_status === "TRIAL" || s.student_status === "TRIAL_BOOKED";
                            const displayStatus = (statusOverrides[s.id] ?? s.status) as typeof s.status;
                            const isRecorded = displayStatus !== "SCHEDULED";
                            return (
                              <tr
                                key={s.id}
                                data-row={s.id}
                                onClick={() => openSession(s)}
                                className={cn(
                                  "cursor-pointer transition-colors hover:bg-muted/30",
                                  STATUS_ROW[displayStatus] ?? "",
                                )}
                              >
                                {/* Time + status dot */}
                                <td className="px-5 py-3.5">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={cn(
                                        "size-2 shrink-0 rounded-full transition-colors",
                                        STATUS_DOT[displayStatus] ?? "bg-slate-400",
                                      )}
                                    />
                                    <span className="font-medium tabular-nums">
                                      {timeFmt.format(new Date(s.scheduled_at_utc))}
                                    </span>
                                    {/* Checkmark overlay once any outcome is recorded */}
                                    {isRecorded && statusOverrides[s.id] && (
                                      <span className="inline-flex size-4 items-center justify-center rounded-full bg-emerald-500 text-white">
                                        <svg className="size-2.5" viewBox="0 0 12 12" fill="none" aria-hidden>
                                          <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                        </svg>
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {/* Student + trial badge */}
                                <td className="px-5 py-3.5">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium">{s.student_name ?? "—"}</span>
                                    {isTrial && (
                                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                                        <Sparkles className="size-2.5" />
                                        {t("trial")}
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {/* Teacher (owner only) */}
                                {!isTeacher && (
                                  <td className="text-muted-foreground px-5 py-3.5">
                                    <div className="flex flex-col items-start gap-1">
                                      <span>{s.teacher_name ?? "—"}</span>
                                      <SubstituteChip session={s} />
                                    </div>
                                  </td>
                                )}

                                {/* Duration */}
                                <td className="text-muted-foreground px-5 py-3.5">
                                  <div className="flex items-center gap-1">
                                    <Clock className="size-3.5 shrink-0 opacity-60" />
                                    <span className="tabular-nums">
                                      {s.duration_minutes} {t("min")}
                                    </span>
                                  </div>
                                </td>

                                {/* Status badge */}
                                <td className="px-5 py-3.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <StatusBadge status={displayStatus} />
                                    {teacherShareOf(s) && (
                                      <span
                                        data-testid="teacher-share-chip"
                                        className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                                      >
                                        {teacherShareOf(s)}
                                      </span>
                                    )}
                                    {s.teacher_joined_at && (
                                      <TeacherEnteredChip at={s.teacher_joined_at} timeFmt={timeFmt} />
                                    )}
                                    {s.pending_cancel_type && displayStatus === "SCHEDULED" && (
                                      <span
                                        data-testid="awaiting-approval"
                                        title={t("awaitingApprovalHint")}
                                        className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                                      >
                                        <Clock className="size-2.5" />
                                        {t("awaitingApproval")}
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {/* Reason the cancellation / absence was recorded with */}
                                <td
                                  className="text-muted-foreground max-w-56 px-5 py-3.5 text-xs leading-relaxed"
                                  data-testid="row-reason"
                                >
                                  {reasonOf(s) ?? "—"}
                                </td>

                                {/* Done by (owner only) */}
                                {!isTeacher && (
                                  <td className="px-5 py-3.5">
                                    <DoneByCell {...doneByOf(s)} />
                                  </td>
                                )}

                                {/* Action */}
                                <td className="px-5 py-3.5 text-end">
                                  <div className="flex items-center justify-end gap-2">
                                    {/* WhatsApp send — placeholder, disabled until the feature ships. */}
                                    {isRecorded && (
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                        disabled
                                        title={t("whatsappSoon")}
                                        data-testid="row-whatsapp"
                                        className="gap-1.5"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <MessageCircle className="size-3.5" />
                                        {t("sendWhatsapp")}
                                      </Button>
                                    )}
                                    {/* Enter: only the lesson's own teacher opens the room — an
                                        owner's press would read as the teacher arriving. */}
                                    {isTeacher && onlineLessons && (
                                      <EnterLessonButton
                                        lesson={{ ...s, status: displayStatus }}
                                        meetingUrl={s.meeting_url}
                                        meetingUrl2={s.meeting_url_2}
                                        now={now}
                                        earlyHorizonMinutes={ENTER_EARLY_HORIZON_MINUTES}
                                      />
                                    )}
                                    {followOffered && displayStatus === "SCHEDULED" && (
                                      <FollowControl
                                        sessionId={s.id}
                                        rooms={[s.meeting_url, s.meeting_url_2]}
                                        followed={followInfo(s)}
                                        canFollow={canFollow}
                                        onFollowed={(info) => setFollowOverrides((m) => ({ ...m, [s.id]: info }))}
                                        onError={setError}
                                      />
                                    )}
                                    {canReschedule && displayStatus === "SCHEDULED" && (
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                        data-testid="row-reschedule"
                                        className="gap-1.5"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setRescheduling(s);
                                        }}
                                      >
                                        <RotateCcw className="size-3.5" />
                                        {tSched("actions.reschedule")}
                                      </Button>
                                    )}
                                    {canSubstitute && (displayStatus === "SCHEDULED" || displayStatus === "ATTENDED") && !isTrial && (
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                        data-testid="row-substitute"
                                        className="gap-1.5"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setSubstituting(s);
                                        }}
                                      >
                                        <UserRoundCog className="size-3.5" />
                                        {t("substitute.action")}
                                      </Button>
                                    )}
                                    {/* The lesson didn't happen after all: put it back to pending,
                                        which is where the Reschedule action above becomes available.
                                        A RESCHEDULED row is excluded — it was replaced, not marked. */}
                                    {canRevert &&
                                      isRecorded &&
                                      displayStatus !== "RESCHEDULED" && (
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="outline"
                                          data-testid="row-revert"
                                          className="gap-1.5"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setReverting(s);
                                          }}
                                        >
                                          <Undo2 className="size-3.5" />
                                          {t("revert.action")}
                                        </Button>
                                      )}
                                    {s.admin_note !== undefined && isRecorded && displayStatus !== "RESCHEDULED" && (
                                      <AdminNoteButton
                                        note={noteOverrides[s.id] !== undefined ? noteOverrides[s.id]! : (s.admin_note ?? null)}
                                        onSave={(note) => saveAdminNote(s.id, note)}
                                        testId={`row-admin-note-${s.id}`}
                                      />
                                    )}
                                    {canDelete && !isTrial && (
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                        data-testid="row-delete"
                                        aria-label={t("deleteLesson")}
                                        title={t("deleteLesson")}
                                        className="text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive gap-1.5"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setDeleting(s);
                                        }}
                                      >
                                        <Trash2 className="size-3.5" />
                                      </Button>
                                    )}
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant={displayStatus === "SCHEDULED" ? "default" : "outline"}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openSession(s);
                                      }}
                                    >
                                      {displayStatus === "SCHEDULED" ? t("record") : t("open")}
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* ── Mobile cards ──────────────────────────────────────── */}
                <ul className="divide-y sm:hidden">
                  {(dayGroups ?? []).map((group) => (
                    <Fragment key={group.day}>
                      {multiDay && (
                        <li
                          data-testid="day-group"
                          data-day={group.day}
                          className="bg-muted/40 text-muted-foreground px-5 py-2 text-xs font-semibold"
                        >
                          {dayStampFmt.format(new Date(`${group.day}T12:00:00`))}
                          <span className="ms-2 font-normal tabular-nums opacity-70">
                            {group.rows.length}
                          </span>
                        </li>
                      )}
                      {group.rows.map((s) => {
                        const isTrial =
                          s.student_status === "TRIAL" || s.student_status === "TRIAL_BOOKED";
                        const displayStatus = (statusOverrides[s.id] ?? s.status) as typeof s.status;
                        return (
                          <li
                            key={s.id}
                            className={cn(
                              "cursor-pointer px-4 py-4 transition-colors hover:bg-muted/30",
                              STATUS_ROW[displayStatus] ?? "",
                            )}
                            onClick={() => openSession(s)}
                          >
                            <div className="mb-2 flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={cn(
                                      "size-2 shrink-0 rounded-full transition-colors",
                                      STATUS_DOT[displayStatus] ?? "bg-slate-400",
                                    )}
                                  />
                                  <p className="truncate font-semibold">{s.student_name ?? "—"}</p>
                                  {isTrial && (
                                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                                      <Sparkles className="size-2.5" />
                                      {t("trial")}
                                    </span>
                                  )}
                                </div>
                                <p className="text-muted-foreground mt-0.5 text-xs">
                                  {s.teacher_name}
                                  {" · "}
                                  {timeFmt.format(new Date(s.scheduled_at_utc))}
                                  {" · "}
                                  {s.duration_minutes} {t("min")}
                                </p>
                                {s.substitute_kind && (
                                  <div className="mt-1">
                                    <SubstituteChip session={s} />
                                  </div>
                                )}
                                {reasonOf(s) && (
                                  <p
                                    className="text-muted-foreground mt-1 text-xs leading-relaxed"
                                    data-testid="row-reason"
                                  >
                                    <span className="font-medium">{t("colReason")}:</span> {reasonOf(s)}
                                  </p>
                                )}
                                {!isTeacher && doneByOf(s).name && (
                                  <div className="text-muted-foreground mt-1 flex min-w-0 items-center gap-1 text-xs">
                                    <span className="shrink-0">{tDone("col")}:</span>
                                    <DoneByCell {...doneByOf(s)} />
                                  </div>
                                )}
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <StatusBadge status={displayStatus} className="shrink-0" />
                                {teacherShareOf(s) && (
                                  <span
                                    data-testid="teacher-share-chip"
                                    className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                                  >
                                    {teacherShareOf(s)}
                                  </span>
                                )}
                                {s.teacher_joined_at && (
                                  <TeacherEnteredChip at={s.teacher_joined_at} timeFmt={timeFmt} />
                                )}
                                {s.pending_cancel_type && displayStatus === "SCHEDULED" && (
                                  <span
                                    data-testid="awaiting-approval"
                                    className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                                  >
                                    <Clock className="size-2.5" />
                                    {t("awaitingApproval")}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              {/* WhatsApp send — placeholder, disabled until the feature ships. */}
                              {displayStatus !== "SCHEDULED" && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled
                                  title={t("whatsappSoon")}
                                  data-testid="row-whatsapp"
                                  className="gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <MessageCircle className="size-3.5" />
                                  {t("sendWhatsapp")}
                                </Button>
                              )}
                              {isTeacher && onlineLessons && (
                                <EnterLessonButton
                                  lesson={{ ...s, status: displayStatus }}
                                  meetingUrl={s.meeting_url}
                                  meetingUrl2={s.meeting_url_2}
                                  now={now}
                                  earlyHorizonMinutes={ENTER_EARLY_HORIZON_MINUTES}
                                />
                              )}
                              {followOffered && displayStatus === "SCHEDULED" && (
                                <FollowControl
                                  sessionId={s.id}
                                  rooms={[s.meeting_url, s.meeting_url_2]}
                                  followed={followInfo(s)}
                                  canFollow={canFollow}
                                  onFollowed={(info) => setFollowOverrides((m) => ({ ...m, [s.id]: info }))}
                                  onError={setError}
                                />
                              )}
                              {canReschedule && displayStatus === "SCHEDULED" && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  data-testid="row-reschedule"
                                  className="gap-1.5"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRescheduling(s);
                                  }}
                                >
                                  <RotateCcw className="size-3.5" />
                                  {tSched("actions.reschedule")}
                                </Button>
                              )}
                              {canSubstitute && (displayStatus === "SCHEDULED" || displayStatus === "ATTENDED") && !isTrial && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  data-testid="row-substitute"
                                  className="gap-1.5"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSubstituting(s);
                                  }}
                                >
                                  <UserRoundCog className="size-3.5" />
                                  {t("substitute.action")}
                                </Button>
                              )}
                              {canRevert &&
                                displayStatus !== "SCHEDULED" &&
                                displayStatus !== "RESCHEDULED" && (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    data-testid="row-revert"
                                    className="gap-1.5"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setReverting(s);
                                    }}
                                  >
                                    <Undo2 className="size-3.5" />
                                    {t("revert.action")}
                                  </Button>
                                )}
                              {s.admin_note !== undefined && displayStatus !== "SCHEDULED" && displayStatus !== "RESCHEDULED" && (
                                <AdminNoteButton
                                  note={noteOverrides[s.id] !== undefined ? noteOverrides[s.id]! : (s.admin_note ?? null)}
                                  onSave={(note) => saveAdminNote(s.id, note)}
                                  testId={`card-admin-note-${s.id}`}
                                />
                              )}
                              {canDelete && !isTrial && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  data-testid="row-delete"
                                  aria-label={t("deleteLesson")}
                                  title={t("deleteLesson")}
                                  className="text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive gap-1.5"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDeleting(s);
                                  }}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="xs"
                                variant={displayStatus === "SCHEDULED" ? "default" : "outline"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openSession(s);
                                }}
                              >
                                {displayStatus === "SCHEDULED" ? t("record") : t("open")}
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </Fragment>
                  ))}
                </ul>
              </>
            )}

            {/* Table footer: session count */}
            {filteredSessions !== null && filteredSessions.length > 0 && (
              <div className="border-t px-5 py-3">
                <p className="text-muted-foreground text-xs">
                  {filteredSessions.length}{" "}
                  {filteredSessions.length === 1 ? t("sessionsShownOne") : t("sessionsShown")}
                  {sessions && filteredSessions.length !== sessions.length && (
                    <>
                      {" · "}
                      {sessions.length} {t("sessionsTotal")}
                    </>
                  )}
                </p>
              </div>
            )}
          </div>
        </>
      )}

      {/* Attendance/report popup */}
      <AttendanceReportModal
        sessionId={selected?.id ?? ""}
        studentName={selected?.name}
        open={selected !== null}
        onChange={(sid, newStatus) =>
          setStatusOverrides((prev) => ({ ...prev, [sid]: newStatus }))
        }
        onClose={() => {
          setSelected(null);
          void load();
          // Marking the outcome is exactly what takes a lesson OFF the overdue list.
          overdue.reload();
        }}
      />

      {/* Move a single scheduled class to a new time */}
      <RescheduleModal
        session={rescheduling}
        open={rescheduling !== null}
        onClose={() => setRescheduling(null)}
        onDone={() => {
          setRescheduling(null);
          void load();
          // A reschedule retires the overdue occurrence and mints a future one.
          overdue.reload();
          // …or, with no time yet, puts it on "Waiting for a time".
          awaiting.reload();
        }}
      />

      <SubstituteModal
        session={substituting}
        teachers={teachers}
        open={substituting !== null}
        onClose={() => setSubstituting(null)}
        onDone={() => {
          setSubstituting(null);
          void load();
        }}
      />

      {/* Take back a recorded outcome: the lesson returns to pending and can be moved again. */}
      {reverting !== null && (
        <RevertOutcomeDialog
          sessionId={reverting.id}
          studentName={reverting.student_name}
          currentStatus={statusOverrides[reverting.id] ?? reverting.status}
          open
          onClose={() => setReverting(null)}
          onReverted={() => {
            setReverting(null);
            // A plain refetch, not an optimistic flip: the reverted row is only half the change.
            // The lesson also leaves the "attended" tally, and its Reschedule action appears —
            // both of which read from the reloaded rows.
            void load();
            // A lesson back on the pending pile may well be an overdue one again.
            overdue.reload();
          }}
        />
      )}

      {/* Delete a lesson outright: its bill line and salary line come off, and it leaves every list. */}
      {deleting !== null && (
        <DeleteLessonDialog
          session={{ ...deleting, status: (statusOverrides[deleting.id] ?? deleting.status) as typeof deleting.status }}
          when={`${dayStampFmt.format(new Date(deleting.scheduled_at_utc))} · ${timeFmt.format(new Date(deleting.scheduled_at_utc))}`}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            void load();
            overdue.reload();
          }}
        />
      )}

      {/* Log a one-off class the timetable never produced — on ANY date, not just today. It
          opens on the day in view (today whenever the window contains it), and its date/time
          field is free to move anywhere from there. */}
      <CreateClassModal
        day={showsToday ? today : bounds.firstDay}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={() => {
          setCreating(false);
          void load();
        }}
      />
    </div>
  );
}

// ── Stat card ────────────────────────────────────────────────────────────────
