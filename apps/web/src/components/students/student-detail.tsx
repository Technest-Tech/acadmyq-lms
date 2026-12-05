"use client";

import {
  Banknote,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  Check,
  GraduationCap,
  History,
  Layers,
  MapPin,
  Phone,
  MessageCircle,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
  UserCircle2,
  UserRoundCog,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { GuardianForm } from "@/components/guardians/guardian-form";
import { LevelCard } from "@/components/levels/level-card";
import { TeacherTimetables } from "@/components/scheduling/schedule-editor";
import { MonthlyTermsFields, useMonthlyTerms } from "@/components/students/monthly-terms";
import { PersonGroupCard } from "@/components/lesson-reminders/person-group-card";
import { RemovalDuesNote } from "@/components/guardians/removal-dues-note";
import { StudentMonthCard } from "@/components/students/student-month-card";
import { SubscriptionsCard } from "@/components/students/subscriptions-card";
import { DetailRow, ProfileCard } from "@/components/ui/profile-card";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { StudentPackagePanel } from "@/components/packages/student-package-panel";
import {
  formatNameList,
  TeacherLinksField,
  toTeacherInputs,
  type TeacherLinkDraft,
} from "@/components/students/teacher-links-field";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import {
  ApiError,
  deactivateStudent,
  deleteStudent,
  getStudentRemovalDues,
  getGuardian,
  getRepricePreview,
  getStudent,
  getStudentSchedule,
  getTeacherHistory,
  type GuardianChild,
  type GuardianRow,
  listGuardians,
  listTeachers,
  reactivateStudent,
  reassignTeacher,
  type RepricePreview,
  setStudentTeachers,
  setSubscription,
  type StudentDetail as StudentDetailData,
  type TeacherAssignmentHistoryItem,
  type TeacherRow,
  updateGuardian,
  updateStudent,
} from "@/lib/api";
import { COUNTRIES, CURRENCIES } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { useAcademyDefaults } from "@/lib/academy-defaults";
import { useCapability } from "@/lib/capabilities";
import { useLevelsOn } from "@/lib/levels";
import { fetchRoster } from "@/lib/roster";
import { cn } from "@/lib/utils";

// The manually-settable active states. Terminal states (GRADUATED/WITHDRAWN) are not editable
// here — they are recorded by deactivation; the soft-delete drives the active/inactive pill.
const STUDENT_STATUSES = ["REGULAR", "TRIAL", "TRIAL_BOOKED"] as const;

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({
  value: c.code,
  label: c.code,
  sublabel: c.name,
}));

function countryLabel(code: string | null): string | null {
  if (!code) return null;
  const found = COUNTRIES.find((c) => c.code === code);
  return found ? `${found.flag} ${found.name}` : code;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function nameHue(name: string) {
  return name.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
}

export function Avatar({
  name,
  size = "md",
}: {
  name: string;
  size?: "sm" | "md" | "lg";
}) {
  const initials = name
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();
  const sizeClass = {
    sm: "size-7 text-[10px]",
    md: "size-9 text-xs",
    lg: "size-14 text-base rounded-2xl",
  }[size];
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-bold text-white shadow-sm",
        sizeClass,
      )}
      style={{ backgroundColor: `hsl(${nameHue(name)} 52% 44%)` }}
      aria-hidden
    >
      {initials}
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

const inputBase =
  "border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 w-full rounded-xl border text-sm outline-none transition-colors focus:ring-3 disabled:cursor-not-allowed disabled:opacity-50";

function toMinor(major: string): number {
  return Math.round(parseFloat(major || "0") * 100);
}

// ── Component ─────────────────────────────────────────────────────────────────

export function StudentDetail({
  studentId,
  onBack,
  onSaved,
  onDeactivated,
}: {
  studentId: string;
  onBack: () => void;
  onSaved?: () => void;
  onDeactivated?: () => void;
}) {
  const t = useTranslations("students");
  const locale = useLocale();
  const { can } = useAuth();
  // A centre's level / grade: the badge up top and the promotion card (docs/centre-profile, Phase 2.1).
  const levelsOn = useLevelsOn();

  const [data, setData] = useState<StudentDetailData | null>(null);
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  const [history, setHistory] = useState<TeacherAssignmentHistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [detail, hist] = await Promise.all([
      getStudent(studentId),
      getTeacherHistory(studentId),
    ]);
    setData(detail);
    setHistory(hist.history);
  }, [studentId]);

  useEffect(() => {
    void refresh();
    void listTeachers({ pageSize: 50, filter: { status: "active" } })
      .then((r) => setTeachers(r.rows))
      .catch(() => setTeachers([]));
  }, [refresh]);

  if (data === null) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16">
        <div className="border-primary size-7 animate-spin rounded-full border-2 border-t-transparent" />
        <p className="text-muted-foreground text-xs">{t("detail.loading")}</p>
      </div>
    );
  }

  const canEdit = can("student.update");
  // Editing a student and pricing one are now separate rights: a supervisor manages the student
  // and never sees, let alone changes, what they pay.
  const canPrice = can("student.set_price");
  const isActive = (data.student.deleted_at as string | null) == null;

  return (
    <div className="space-y-6" data-testid="student-detail">
      {/* ── Profile hero ────────────────────────────────────────────── */}
      <div className="flex items-start gap-4 rounded-2xl border bg-gradient-to-br from-muted/60 to-muted/10 p-5">
        <Avatar name={data.student.full_name} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold leading-tight">
            {data.student.full_name}
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {isActive ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                {t("filter.active")}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">
                <span className="size-1.5 rounded-full bg-slate-400" />
                {t("filter.inactive")}
              </span>
            )}
            {data.student.is_self_guardian && (
              <span className="inline-flex items-center gap-1 rounded-md bg-background px-2 py-0.5 text-xs font-medium ring-1 ring-border">
                {t("form.selfGuardian")}
              </span>
            )}
            {data.subscription && (
              <span className="inline-flex items-center gap-1 rounded-md bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700 dark:bg-violet-950/40 dark:text-violet-300">
                <BookOpen className="size-3" />
                {data.subscription.plan_label}
              </span>
            )}
            {levelsOn && typeof data.student.level_name === "string" && data.student.level_name !== "" && (
              <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-700 dark:bg-sky-950/40 dark:text-sky-300" data-testid="student-level-badge">
                <Layers className="size-3" />
                {data.student.level_name}
              </span>
            )}
          </div>
          {data.guardian && (
            <div className="mt-2.5 flex items-center gap-1.5">
              <UserCircle2 className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">
                {data.guardian.full_name}
              </span>
            </div>
          )}
          {(data.teachers ?? []).length > 0 && (
            <div className="mt-1 flex items-center gap-1.5">
              <GraduationCap className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">
                {formatNameList(
                  (data.teachers ?? []).map((l) => l.teacher_name),
                  locale,
                )}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* ── Subscriptions: a centre's view of everything the student pays for ── */}
      <SubscriptionsCard studentId={studentId} studentName={data.student.full_name} onChanged={() => void refresh()} />

      {/* ── Level / grade: where the student stands, "ترقية", and the trail of promotions — once the academy keeps levels ── */}
      {levelsOn && <LevelCard studentId={studentId} studentName={data.student.full_name} onChanged={() => void refresh()} />}

      {/* ── Alerts ──────────────────────────────────────────────────── */}
      {error && (
        <AlertBanner
          variant="error"
          message={error}
          onDismiss={() => setError(null)}
        />
      )}
      {notice && (
        <AlertBanner
          variant="success"
          message={notice}
          onDismiss={() => setNotice(null)}
        />
      )}

      {/* ── Profile section ──────────────────────────────────────────── */}
      <ProfileSection
        data={data}
        canEdit={canEdit}
        onSaved={(message) => {
          setNotice(message ?? t("form.saved"));
          onSaved?.();
          void refresh();
        }}
        onError={setError}
      />

      {/* ── WhatsApp group: where this student's lesson reminders go (opt-in per client) ── */}
      {isActive && <PersonGroupCard kind="student" personId={studentId} />}

      {/* ── Subscription section ─────────────────────────────────────── */}
      <SubscriptionSection
        data={data}
        teachers={teachers}
        canEdit={canPrice}
        locale={locale}
        studentId={studentId}
        onChanged={(msg) => {
          setNotice(msg);
          void refresh();
        }}
        onError={setError}
      />

      {/* ── Teacher section ──────────────────────────────────────────── */}
      <TeacherSection
        data={data}
        history={history}
        teachers={teachers}
        canEdit={canEdit}
        studentId={studentId}
        onChanged={() => void refresh()}
        onError={setError}
      />

      {/* ── Schedule section ─────────────────────────────────────────── */}
      {can("schedule.read") && (
        <div className="space-y-4">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground/60">
            {t("detail.schedule")}
          </p>
          <TeacherTimetables
            studentId={studentId}
            teachers={data.teachers ?? []}
            canManage={can("schedule.manage")}
            onError={setError}
          />
        </div>
      )}

      {/* ── Danger zone ──────────────────────────────────────────────── */}
      {canEdit && isActive && (
        <DangerZone
          studentId={studentId}
          onDeactivated={() => {
            onDeactivated?.();
            onBack();
          }}
          onError={setError}
        />
      )}

      {/* ── Reactivate (deactivated students) ────────────────────────── */}
      {canEdit && !isActive && (
        <ReactivatePanel
          studentId={studentId}
          resumeOn={(data.student.resume_on as string | null | undefined) ?? null}
          onReactivated={() => {
            onSaved?.();
            void refresh();
          }}
          onError={setError}
        />
      )}
    </div>
  );
}

// ── ReactivatePanel ─────────────────────────────────────────────────────────────

/**
 * The way back for a deactivated student. It existed before but was never rendered on the profile
 * page, so a student deactivated by mistake could only be restored from the database — now it is
 * what the Settings tab shows once the record is inactive.
 */
export function ReactivatePanel({
  studentId,
  resumeOn,
  onReactivated,
  onError,
}: {
  studentId: string;
  /** The day a timed stop ends by itself (YYYY-MM-DD), when one was set. */
  resumeOn?: string | null;
  onReactivated: () => void;
  onError: (msg: string) => void;
}) {
  const t = useTranslations("students");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);

  return (
    <ProfileCard
      icon={Undo2}
      title={t("detail.reactivate")}
      description={t("profile.settingsSubtitle")}
      tone="emerald"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          {resumeOn && (
            <p className="text-sm font-semibold" data-testid="student-resume-on">
              {t("detail.returnsOn", {
                date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
                  new Date(`${resumeOn}T00:00:00Z`),
                ),
              })}
            </p>
          )}
          <p className="text-muted-foreground text-xs">{t("detail.reactivateHint")}</p>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await reactivateStudent(studentId);
              onReactivated();
            } catch (err) {
              onError(err instanceof ApiError ? err.message : String(err));
            } finally {
              setBusy(false);
            }
          }}
          data-testid="reactivate-student"
          className="shrink-0 gap-1.5 border-transparent bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-500/40"
        >
          {busy ? (
            <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
          ) : (
            <Undo2 className="size-3.5" />
          )}
          {t("detail.reactivate")}
        </Button>
      </div>
    </ProfileCard>
  );
}

// ── ProfileSection ────────────────────────────────────────────────────────────

/**
 * The student's own record, and the adult behind it — two subjects, so two cards side by side on
 * a wide screen. Previously one column with the guardian hanging off the bottom of the form under
 * a divider, where it read like an afterthought rather than the billing anchor it is.
 */
export function ProfileSection({
  data,
  canEdit,
  onSaved,
  onError,
}: {
  data: StudentDetailData;
  canEdit: boolean;
  /** Refresh the profile and say so; the message defaults to a plain "Saved." */
  onSaved: (message?: string) => void;
  onError: (msg: string) => void;
}) {
  const t = useTranslations("students");
  const { session } = useAuth();
  // A teacher reads the record but not the family's numbers — the students list hides them too.
  const showPhones = session?.role !== "TEACHER";
  const savedPhone = (data.student.whatsapp_phone as string | null) ?? "";
  const savedOtherPhone = (data.student.secondary_phone as string | null) ?? "";
  const [name, setName] = useState(data.student.full_name);
  const [status, setStatus] = useState((data.student.status as string) ?? "");
  const [phone, setPhone] = useState(savedPhone);
  const [otherPhone, setOtherPhone] = useState(savedOtherPhone);
  const [saving, setSaving] = useState(false);

  const phonesDirty = phone !== savedPhone || otherPhone !== savedOtherPhone;
  const dirty =
    name !== data.student.full_name ||
    status !== ((data.student.status as string) ?? "") ||
    phonesDirty;

  async function save() {
    setSaving(true);
    try {
      // Only forward a status the API accepts as an editable active state; a deactivated
      // student carries a terminal status (GRADUATED/WITHDRAWN) that must not be re-sent.
      const patch: {
        full_name: string;
        status?: string;
        whatsapp_phone?: string | null;
        secondary_phone?: string | null;
      } = { full_name: name };
      if ((STUDENT_STATUSES as readonly string[]).includes(status)) {
        patch.status = status;
      }
      if (phonesDirty) {
        patch.whatsapp_phone = phone.trim() || null;
        patch.secondary_phone = otherPhone.trim() || null;
      }
      await updateStudent(data.student.id, patch);
      onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="grid grid-cols-1 gap-4 lg:grid-cols-2"
      data-testid="student-profile"
    >
      <ProfileCard
        icon={UserCircle2}
        title={t("profile.identityTitle")}
        description={t("profile.identityDesc")}
        tone="emerald"
      >
        <div className="space-y-4">
          <Field label={t("form.fullName")}>
            <input
              aria-label={t("form.fullName")}
              className={cn(inputBase, "px-3.5 py-2.5")}
              value={name}
              disabled={!canEdit}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>

          <Field label={t("form.status")}>
            <select
              aria-label={t("form.status")}
              className={cn(
                inputBase,
                "px-3.5 py-2.5",
                !canEdit && "appearance-none",
              )}
              value={STUDENT_STATUSES.includes(status as never) ? status : ""}
              disabled={!canEdit}
              onChange={(e) => setStatus(e.target.value)}
            >
              {!STUDENT_STATUSES.includes(status as never) && (
                <option value="">{status || t("none")}</option>
              )}
              {STUDENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`studentStatus.${s}`)}
                </option>
              ))}
            </select>
          </Field>

          {showPhones && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("form.phone")}>
                <div className="relative">
                  <MessageCircle className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-emerald-500" />
                  <input
                    aria-label={t("form.phone")}
                    dir="ltr"
                    className={cn(inputBase, "py-2.5 ps-10 pe-3.5 tabular-nums")}
                    placeholder="+20…"
                    value={phone}
                    disabled={!canEdit}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </Field>
              <Field label={t("form.secondaryPhone")}>
                <div className="relative">
                  <Phone className="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2" />
                  <input
                    aria-label={t("form.secondaryPhone")}
                    dir="ltr"
                    className={cn(inputBase, "py-2.5 ps-10 pe-3.5 tabular-nums")}
                    placeholder="+20…"
                    value={otherPhone}
                    disabled={!canEdit}
                    onChange={(e) => setOtherPhone(e.target.value)}
                    data-testid="student-secondary-phone"
                  />
                </div>
              </Field>
            </div>
          )}

          {canEdit && (
            <div className="flex items-center justify-end gap-3 border-t pt-4">
              {/* Saying "nothing to save" beats a button that looks live and does nothing. */}
              {!dirty && !saving && (
                <span className="text-muted-foreground/70 text-xs">
                  {t("profile.noChanges")}
                </span>
              )}
              <Button
                type="button"
                size="sm"
                disabled={saving || !dirty}
                onClick={() => void save()}
                data-testid="save-student"
                className="gap-1.5"
              >
                {saving ? (
                  <>
                    <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
                    {t("form.saving")}
                  </>
                ) : (
                  <>
                    <Check className="size-3.5" />
                    {t("form.save")}
                  </>
                )}
              </Button>
            </div>
          )}
        </div>
      </ProfileCard>

      <ParentCard
        data={data}
        canEdit={canEdit}
        onChanged={onSaved}
        onError={onError}
      />
    </div>
  );
}

// ── ParentCard ────────────────────────────────────────────────────────────────

/**
 * The adult behind the student — and, from here, an editable one. It used to be four read-only
 * lines, so the three things a front desk actually does with a parent all meant leaving the
 * student: correcting a mistyped number, moving a child onto a sibling's billing contact, and
 * attaching a parent to a student created without one. All three happen here now.
 *
 * The siblings are shown because a parent is rarely a single relationship: seeing "also here:
 * Maryam, Bilal" is what tells you this is the Hassan family and not a name collision.
 */
function ParentCard({
  data,
  canEdit,
  onChanged,
  onError,
}: {
  data: StudentDetailData;
  /** `student.update` — the right to move this student onto another parent. */
  canEdit: boolean;
  onChanged: (message: string) => void;
  onError: (msg: string) => void;
}) {
  const t = useTranslations("students");
  const tg = useTranslations("guardians");
  const { can } = useAuth();

  const guardian = data.guardian;
  const isSelf = data.student.is_self_guardian;
  const country = countryLabel(guardian?.country ?? null);
  const studentId = data.student.id;

  const [action, setAction] = useState<"none" | "move" | "edit" | "new">(
    "none",
  );
  const [siblings, setSiblings] = useState<GuardianChild[] | null>(null);
  const [options, setOptions] = useState<ComboboxOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);

  // The family this student sits in, for the sibling strip. One small request, and it is also
  // what keeps the strip honest after a move — it is re-read whenever the parent changes.
  const guardianId = guardian?.id ?? null;
  useEffect(() => {
    if (!guardianId) {
      setSiblings(null);
      return;
    }
    let live = true;
    void getGuardian(guardianId)
      .then((res) => {
        if (live) setSiblings(res.children.filter((c) => c.id !== studentId));
      })
      .catch(() => {
        if (live) setSiblings(null);
      });
    return () => {
      live = false;
    };
  }, [guardianId, studentId]);

  // The parents to move to — loaded when the picker opens, never before.
  useEffect(() => {
    if (action !== "move") return;
    setPicked("");
    setLoadingOptions(true);
    void fetchRoster(listGuardians, { filter: { status: "active" } })
      .then(({ rows }) =>
        setOptions(
          rows
            .filter((g) => g.id !== guardianId)
            .map((g) => ({
              value: g.id,
              label: g.full_name,
              sublabel: g.whatsapp_phone,
            })),
        ),
      )
      .catch((err) =>
        onError(err instanceof ApiError ? err.message : String(err)),
      )
      .finally(() => setLoadingOptions(false));
  }, [action, guardianId, onError]);

  async function moveTo(id: string, name: string) {
    setBusy(true);
    try {
      await updateStudent(studentId, { guardian_id: id });
      setAction("none");
      onChanged(t("profile.parentMoved", { name }));
    } catch (err) {
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const activeSiblings = (siblings ?? []).filter((c) => c.deleted_at == null);

  return (
    <ProfileCard
      icon={ShieldCheck}
      title={t("profile.parentTitle")}
      description={t("profile.parentDesc")}
      tone="violet"
      action={
        isSelf ? (
          <span className="bg-primary/10 text-primary ring-primary/15 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1">
            <ShieldCheck className="size-3" aria-hidden />
            {t("form.selfGuardian")}
          </span>
        ) : undefined
      }
    >
      {guardian ? (
        <div className="space-y-4">
          {isSelf && (
            <p className="text-muted-foreground bg-muted/40 rounded-xl px-3 py-2 text-xs">
              {t("form.selfGuardianBadge")}
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DetailRow
              icon={UserCircle2}
              label={t("form.guardian")}
              value={guardian.full_name}
            />
            {guardian.whatsapp_phone && (
              <DetailRow
                icon={Phone}
                label={t("form.phone")}
                value={guardian.whatsapp_phone}
                dir="ltr"
              />
            )}
            {guardian.secondary_phone && (
              <DetailRow
                icon={Phone}
                label={t("form.secondaryPhone")}
                value={guardian.secondary_phone}
                dir="ltr"
              />
            )}
            {country && (
              <DetailRow
                icon={MapPin}
                label={t("form.country")}
                value={country}
              />
            )}
          </div>

          {/* ── Siblings ─────────────────────────────────────────────── */}
          {siblings !== null && (
            <div className="space-y-2 border-t pt-3">
              <p className="text-muted-foreground/80 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                <Users className="size-3.5" aria-hidden />
                {t("profile.parentSiblings", { count: activeSiblings.length })}
              </p>
              {activeSiblings.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {activeSiblings.map((s) => (
                    <Link
                      key={s.id}
                      href={`/students/${s.id}`}
                      className="bg-primary/8 text-primary ring-primary/15 hover:bg-primary/15 inline-flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium ring-1 ring-inset transition-colors"
                    >
                      <span className="truncate">{s.full_name}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Actions ──────────────────────────────────────────────── */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
            <Link
              href={`/guardians/${guardian.id}`}
              className="text-primary inline-flex items-center gap-1 text-xs font-semibold underline-offset-4 hover:underline"
            >
              <Users className="size-3" aria-hidden />
              {t("profile.parentOpen")}
            </Link>
            {can("guardian.update") && (
              <button
                type="button"
                onClick={() => setAction("edit")}
                data-testid="edit-parent"
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs font-semibold underline-offset-4 hover:underline"
              >
                <Pencil className="size-3" aria-hidden />
                {t("profile.parentEdit")}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => setAction("move")}
                data-testid="change-parent"
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs font-semibold underline-offset-4 hover:underline"
              >
                <UserRoundCog className="size-3" aria-hidden />
                {t("profile.parentChange")}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center">
          <p className="text-muted-foreground text-sm">
            {t("profile.parentNone")}
          </p>
          <p className="text-muted-foreground/70 text-xs">
            {t("profile.parentNoneHint")}
          </p>
          {canEdit && (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAction("move")}
                data-testid="change-parent"
              >
                {t("profile.parentChange")}
              </Button>
              {can("guardian.create") && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setAction("new")}
                  className="gap-1.5"
                >
                  <Plus className="size-3.5" aria-hidden />
                  {t("profile.parentNew")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Move to another parent ───────────────────────────────────── */}
      <Modal
        open={action === "move"}
        onClose={() => setAction("none")}
        title={t("profile.parentChangeTitle")}
        description={t("profile.parentChangeHint")}
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setAction("none")}
            >
              {t("profile.parentCancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!picked || busy}
              data-testid="confirm-change-parent"
              onClick={() =>
                void moveTo(
                  picked,
                  options.find((o) => o.value === picked)?.label ?? "",
                )
              }
              className="gap-1"
            >
              {busy && (
                <span className="size-3 animate-spin rounded-full border border-current border-t-transparent" />
              )}
              {t("profile.parentChangeConfirm")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Combobox
            options={options}
            value={picked}
            onChange={setPicked}
            placeholder={t("profile.parentSearch")}
            searchPlaceholder={t("profile.parentSearch")}
            disabled={loadingOptions}
          />
          {can("guardian.create") && (
            <button
              type="button"
              onClick={() => setAction("new")}
              className="text-primary inline-flex items-center gap-1 text-xs font-semibold underline-offset-4 hover:underline"
            >
              <Plus className="size-3" aria-hidden />
              {t("profile.parentNew")}
            </button>
          )}
        </div>
      </Modal>

      {/* ── Edit this parent ─────────────────────────────────────────── */}
      <Modal
        open={action === "edit"}
        onClose={() => setAction("none")}
        title={t("profile.parentEdit")}
        description={t("profile.parentEditHint")}
        size="md"
      >
        {action === "edit" && guardian && (
          <ParentEditForm
            guardian={guardian}
            onCancel={() => setAction("none")}
            onSaved={() => {
              setAction("none");
              onChanged(t("profile.parentSaved"));
            }}
            onError={onError}
          />
        )}
      </Modal>

      {/* ── A brand-new parent, attached in one step ─────────────────── */}
      <Modal
        open={action === "new"}
        onClose={() => setAction("none")}
        title={t("profile.parentNew")}
        description={t("profile.parentNewHint")}
        size="md"
      >
        {action === "new" && (
          <GuardianForm
            onCancel={() => setAction("none")}
            onCreated={(newId) => void moveTo(newId, tg("title"))}
          />
        )}
      </Modal>
    </ProfileCard>
  );
}

/**
 * Editing the parent from the student's page. The fields live in their own component so a
 * keystroke re-renders this form and not the whole profile around it — a `useState` beside the
 * modal's `onClose` is what makes an input lose focus on every character.
 */
function ParentEditForm({
  guardian,
  onCancel,
  onSaved,
  onError,
}: {
  guardian: GuardianRow;
  onCancel: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const t = useTranslations("guardians");
  const [fullName, setFullName] = useState(guardian.full_name);
  const [phone, setPhone] = useState(guardian.whatsapp_phone);
  const [otherPhone, setOtherPhone] = useState(guardian.secondary_phone ?? "");
  const [country, setCountry] = useState(guardian.country ?? "");
  const [currency, setCurrency] = useState(guardian.currency);
  const [notes, setNotes] = useState(guardian.notes ?? "");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await updateGuardian(guardian.id, {
        full_name: fullName,
        whatsapp_phone: phone,
        secondary_phone: otherPhone.trim() || null,
        country: country || null,
        currency: currency || null,
        notes: notes || null,
      });
      onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <Field label={t("form.fullName")}>
        <input
          aria-label={t("form.fullName")}
          className={cn(inputBase, "px-3.5 py-2.5")}
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
      </Field>

      <Field label={t("form.phone")}>
        <div className="relative">
          <MessageCircle className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-emerald-500" />
          <input
            aria-label={t("form.phone")}
            dir="ltr"
            className={cn(inputBase, "py-2.5 ps-10 pe-3.5 tabular-nums")}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
      </Field>

      <Field label={t("form.secondaryPhone")}>
        <div className="relative">
          <Phone className="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2" />
          <input
            aria-label={t("form.secondaryPhone")}
            dir="ltr"
            className={cn(inputBase, "py-2.5 ps-10 pe-3.5 tabular-nums")}
            placeholder="+20…"
            value={otherPhone}
            onChange={(e) => setOtherPhone(e.target.value)}
          />
        </div>
      </Field>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t("form.country")}>
          <input
            aria-label={t("form.country")}
            className={cn(inputBase, "px-3.5 py-2.5")}
            maxLength={2}
            value={country}
            onChange={(e) => setCountry(e.target.value.toUpperCase())}
          />
        </Field>
        <Field label={t("form.currency")}>
          <input
            aria-label={t("form.currency")}
            className={cn(inputBase, "px-3.5 py-2.5")}
            maxLength={3}
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
          />
        </Field>
      </div>

      <Field label={t("form.notes")}>
        <textarea
          aria-label={t("form.notes")}
          className={cn(inputBase, "resize-none px-3.5 py-2.5")}
          rows={2}
          placeholder={t("form.notesPlaceholder")}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>

      <div className="flex justify-end gap-2 border-t pt-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          {t("detail.deactivateCancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={saving || !fullName.trim()}
          onClick={() => void save()}
          data-testid="save-parent"
          className="gap-1.5"
        >
          {saving ? (
            <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
          ) : (
            <Check className="size-3.5" aria-hidden />
          )}
          {saving ? t("form.saving") : t("form.save")}
        </Button>
      </div>
    </div>
  );
}

// ── SubscriptionSection ───────────────────────────────────────────────────────

/**
 * What the academy bills this student. The package's figures now live in a card with the edit
 * form behind a modal, rather than an inline panel that pushed the whole page down the moment
 * anyone touched "Edit" — the numbers you are changing FROM stay on screen while you change them.
 */
export function SubscriptionSection({
  data,
  canEdit,
  locale,
  studentId,
  onChanged,
  onError,
  onGoToSchedule,
}: {
  data: StudentDetailData;
  teachers: TeacherRow[];
  canEdit: boolean;
  locale: string;
  studentId: string;
  onChanged: (msg: string) => void;
  onError: (msg: string) => void;
  onGoToSchedule?: () => void;
}) {
  const t = useTranslations("students");
  const sub = data.subscription;
  // A package student's rate is still quoted per hour — it is what pre-fills their next block —
  // so both modes render the hourly figures. Only the CLOCK differs.
  const isHourly =
    sub?.price_basis === "PER_HOUR" || sub?.price_basis === "PER_PACKAGE";
  const isPackaged = sub?.price_basis === "PER_PACKAGE";
  const isFree = sub?.price_basis === "FREE";
  const centre = useCapability("centre");

  const [showSet, setShowSet] = useState(false);
  const [saving, setSaving] = useState(false);
  /**
   * WHICH billing clock this student is on — carried through this form, never changed by it.
   * The mode now follows from the packages themselves: opening one on /packages puts the student
   * on the hour clock and closing the last one takes them off it, so there is a single place the
   * switch can happen and no toggle here that could disagree with a live balance. Editing the
   * rate of a package student must not knock them back onto the monthly clock, which is exactly
   * what this value being preserved prevents.
   */
  const [basis, setBasis] = useState<"PER_HOUR" | "PER_PACKAGE">("PER_HOUR");

  const [price, setPrice] = useState("");
  // The academy's own defaults (Settings → Academy) open the pickers; the form can still change them.
  const defaults = useAcademyDefaults();
  const [currency, setCurrency] = useState(defaults.currency);
  const [startDate, setStartDate] = useState("");
  // Everyone not on packages edits the monthly terms — lessons of a length, a price, or free.
  const monthly = useMonthlyTerms({ defaultCurrency: defaults.currency });

  // Correcting a mistyped rate must also fix the bills it already produced; a real rate change
  // must not. Only the person editing knows which this is, so they choose — and the preview tells
  // them exactly what is at stake before they do.
  const [repriceOpen, setRepriceOpen] = useState(false);
  const [preview, setPreview] = useState<RepricePreview | null>(null);
  // A package student's new rate: the old unpaid packages too, or new packages only? Asked, never assumed.
  const [repricePackages, setRepricePackages] = useState<boolean | null>(null);

  // Whether the student has a weekly timetable (drives the no-timetable indicator).
  const [hasSchedule, setHasSchedule] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getStudentSchedule(studentId)
      .then((r) => {
        if (!cancelled) setHasSchedule(r.slots.length > 0);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [studentId]);

  function openForm() {
    if (sub) {
      setPrice((sub.price_minor / 100).toString());
      setCurrency(sub.currency);
      setStartDate(sub.start_date);
      setBasis(sub.price_basis === "PER_PACKAGE" ? "PER_PACKAGE" : "PER_HOUR");
      monthly.load(sub);
    }
    setRepriceOpen(false);
    setRepricePackages(null);
    setPreview(null);
    void getRepricePreview(studentId)
      .then(setPreview)
      .catch(() => {});
    setShowSet(true);
  }

  // Only when the rate actually moves on a package student who still owes on a block.
  const duePackages = preview?.packages ?? [];
  // A new currency is not a question (Ahmed 2026-11-17): the unpaid packages and their bills move
  // to it, and a paid running block renews in it — the form says so instead of asking.
  const currencyMoved = basis === "PER_PACKAGE" && sub !== null && currency !== "" && currency !== sub.currency.trim();
  const askPackages =
    basis === "PER_PACKAGE" && !currencyMoved && duePackages.length > 0 && sub !== null && toMinor(price) !== sub.price_minor;

  async function save() {
    setSaving(true);
    try {
      const packaged = basis === "PER_PACKAGE";
      const res = await setSubscription(
        studentId,
        packaged
          ? {
              plan_label: t("subscription.modePackage"),
              // A monthly quota means nothing once the boundary is "N hours bought" rather than a month.
              sessions_per_month: null,
              price_minor: toMinor(price),
              currency: currency || undefined,
              price_basis: basis,
              start_date: startDate,
              // Repricing walks the OPEN monthly invoices, of which a package student has none.
              reprice_open: false,
              reprice_packages: askPackages && repricePackages === true,
            }
          : { ...monthly.toPayload(), reprice_open: repriceOpen },
      );
      setShowSet(false);
      const moved = res.repriced_packages ?? [];
      onChanged(
        currencyMoved
          ? t("subscription.currencyMoved.saved", { count: moved.length, currency })
          : moved.length > 0
          ? t("subscription.repricedPackages", { count: moved.length })
          : res.repriced.sessions > 0
          ? t("subscription.savedRepriced", {
              sessions: res.repriced.sessions,
              invoices: res.repriced.invoices,
            })
          : t("subscription.saved"),
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="student-subscription">
      {/* A package with no timetable bills nothing — the one blocking condition, stated first. */}
      {hasSchedule === false && (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-300/60 bg-gradient-to-br from-amber-500/[0.08] to-transparent p-4 sm:flex-row sm:items-center dark:border-amber-700/40">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <CalendarPlus className="size-4" aria-hidden />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                {t("subscription.noScheduleTitle")}
              </p>
              <p className="mt-0.5 text-xs text-amber-700/80 dark:text-amber-400/70">
                {t("subscription.noScheduleHint")}
              </p>
            </div>
          </div>
          {onGoToSchedule && (
            <Button
              type="button"
              size="sm"
              onClick={onGoToSchedule}
              className="shrink-0 gap-1.5 border-transparent bg-amber-500 text-white hover:bg-amber-600 focus-visible:ring-amber-500/40"
            >
              <CalendarPlus className="size-3.5" />
              {t("subscription.addTimetable")}
            </Button>
          )}
        </div>
      )}

      {/* The live hour balance, for a student on package billing. It sits above the terms card
          because when a parent rings up, "how many hours are left" is the question — the agreed
          rate is what you check second. */}
      {/* A centre lists its private subscriptions on its own card above, with the same details. */}
      {isPackaged && !centre && <StudentPackagePanel studentId={studentId} onChanged={() => onChanged("")} />}

      {sub ? (
        <>
        {/* A centre's terms are each subscription's own lessons and price, on the card above: no hour rate. */}
        {!(isPackaged && centre) && (
        <ProfileCard
          icon={BookOpen}
          // A package student's terms live on the package card above; what is left here is the
          // hourly rate that seeds their next block, so it is named for what it is.
          title={isPackaged ? t("subscription.rateTitle") : sub.plan_label}
          description={isPackaged ? t("subscription.rateHint") : t(`basis.${sub.price_basis}`)}
          tone="violet"
          testId="subscription-card"
          bodyClassName="p-0"
          action={
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
                {t("subscription.active")}
              </span>
              {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={openForm}
                  data-testid="toggle-set-subscription"
                  className="gap-1.5"
                >
                  <BookOpen className="size-3.5" />
                  {isPackaged ? t("subscription.editRate") : t("subscription.edit")}
                </Button>
              )}
            </div>
          }
        >
          {/* The three numbers that decide the invoice, given equal weight and one baseline. */}
          <div className={cn("grid grid-cols-1 divide-y sm:divide-x sm:divide-y-0 rtl:sm:divide-x-reverse", isPackaged ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
            <Figure
              label={
                isHourly
                  ? t("subscription.priceHourly")
                  : t("subscription.price")
              }
            >
              <span data-testid="subscription-price">
                {/* Blanked by the API for a role that may not see rates — the card still shows
                    the plan, the quota and the start date, which are not money. */}
                {isFree
                  ? t("basis.FREE")
                  : sub.price_minor != null && sub.currency
                  ? formatMoney(
                      { amount: sub.price_minor, currency: sub.currency },
                      locale,
                    )
                  : "—"}
              </span>
              {isHourly && (
                <span className="text-muted-foreground ms-0.5 text-xs font-medium">
                  {t("subscription.perHourShort")}
                </span>
              )}
            </Figure>
            {/* With a lesson length on file the count is lessons ("8 × 40 min"); before lengths were
                recorded an hourly plan's count was hours. A package has no monthly count. */}
            {!isPackaged && (
            <Figure
              label={
                isHourly && sub.lesson_minutes == null
                  ? t("subscription.hoursPerMonth")
                  : t("subscription.sessionsPerMonth")
              }
            >
              {sub.sessions_per_month == null ? (
                <span className="text-muted-foreground/40">—</span>
              ) : sub.lesson_minutes != null ? (
                t("monthly.figure", { lessons: sub.sessions_per_month, minutes: sub.lesson_minutes })
              ) : (
                sub.sessions_per_month
              )}
            </Figure>
            )}
            <Figure label={t("subscription.startDate")}>
              {sub.start_date}
            </Figure>
          </div>
        </ProfileCard>
        )}
        {/* Where the agreed terms stand this month: taught vs the quota, the bill, the family's debt.
            The quota is lessons only when it counts lessons — an old hourly plan's count was hours. */}
        <StudentMonthCard
          studentId={studentId}
          quota={isPackaged || (isHourly && sub.lesson_minutes == null) ? null : sub.sessions_per_month}
          refreshKey={sub}
          lessonsOnly={centre}
        />
        </>
      ) : (
        <ProfileCard
          icon={BookOpen}
          title={t("subscription.title")}
          description={t("profile.subscriptionDesc")}
          tone="violet"
        >
          <div className="rounded-xl border border-dashed bg-muted/10 p-8 text-center">
            <p className="text-sm font-medium">{t("subscription.none")}</p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {t("subscription.noneHint")}
            </p>
            {canEdit && (
              <Button
                type="button"
                size="sm"
                onClick={openForm}
                data-testid="toggle-set-subscription"
                className="mt-4 gap-1.5"
              >
                <BookOpen className="size-3.5" />
                {t("subscription.set")}
              </Button>
            )}
          </div>
        </ProfileCard>
      )}

      {/* ── Edit package ─────────────────────────────────────────────────
          A modal, not an inline panel: the figures being replaced stay readable behind it. */}
      <Modal
        open={showSet && canEdit}
        onClose={() => !saving && setShowSet(false)}
        title={
          sub ? t("subscription.replaceTitle") : t("subscription.setTitle")
        }
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => setShowSet(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving || (askPackages && repricePackages === null)}
              onClick={() => void save()}
              data-testid="save-subscription"
              className="gap-1.5"
            >
              {saving ? (
                <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
              ) : (
                <Check className="size-3.5" />
              )}
              {t("subscription.set")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {/* Which clock this student is on is NOT edited here any more. Opening a package on the
              packages screen puts them on the hour clock and closing the last one takes them off
              it, so the mode follows from the packages themselves rather than from a toggle that
              could disagree with them. This is the read-out, and the link to where it changes. */}
          {isPackaged && (
            <p
              className="flex items-start gap-2 rounded-xl border border-sky-300/60 bg-sky-500/[0.07] px-3 py-2.5 text-xs text-sky-800 dark:border-sky-800/50 dark:text-sky-300"
              data-testid="package-billing-note"
            >
              <Layers className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="block font-semibold">
                  {t("subscription.onPackages")}
                </span>
                <span className="block opacity-90">
                  {t("subscription.onPackagesHint")}
                </span>
              </span>
            </p>
          )}

          {basis === "PER_PACKAGE" ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("subscription.priceHourly")}>
              <div className="relative">
                <Banknote className="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2" />
                <input
                  type="number"
                  step="0.01"
                  aria-label={t("subscription.priceHourly")}
                  className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
            </Field>

            {/* No monthly quota: it is meaningless once the boundary is "N hours bought". */}
            <Field label={t("subscription.currency")}>
              <Combobox
                options={CURRENCY_OPTIONS}
                value={currency}
                onChange={setCurrency}
                placeholder={t("form.currencyPlaceholder")}
                searchPlaceholder={t("form.searchCurrency")}
              />
            </Field>

            <Field label={t("subscription.startDate")}>
              <div className="relative">
                <CalendarDays className="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2" />
                <input
                  type="date"
                  aria-label={t("subscription.startDate")}
                  className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
            </Field>
          </div>
          ) : (
            <MonthlyTermsFields terms={monthly} idPrefix="sub-edit" />
          )}

          {/* Another currency: what moves with it, stated — not asked. */}
          {currencyMoved && (
            <div
              className="space-y-2 rounded-xl border border-sky-300/60 bg-sky-500/[0.06] px-3 py-2.5 text-xs dark:border-sky-800/50"
              data-testid="currency-move-note"
            >
              <p className="text-sm font-semibold">{t("subscription.currencyMoved.title", { from: sub!.currency.trim(), to: currency })}</p>
              {duePackages.length > 0 ? (
                <>
                  <ul className="bg-background/70 space-y-1 rounded-lg px-3 py-2">
                    {duePackages.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-2" data-testid="currency-move-line">
                        <span className="min-w-0 truncate">
                          {t("subscription.repricePackages.packageNo", { n: p.sequence_no })} · {p.label}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {formatMoney({ amount: p.price_minor, currency: p.currency }, locale)} →{" "}
                          {formatMoney({ amount: Math.round((toMinor(price) * p.minutes_total) / 60), currency }, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-muted-foreground">{t("subscription.currencyMoved.bills")}</p>
                </>
              ) : (
                <p className="text-muted-foreground">{t("subscription.currencyMoved.nothingDue")}</p>
              )}
              <p className="text-muted-foreground">{t("subscription.currencyMoved.renewal")}</p>
              {(preview?.packages_blocked ?? []).length > 0 && (
                <p className="text-amber-700 dark:text-amber-300">
                  {t("subscription.repricePackages.blocked", {
                    packages: (preview?.packages_blocked ?? []).map((p) => `#${p.sequence_no}`).join("، "),
                  })}
                </p>
              )}
            </div>
          )}

          {/* A package student's new rate and the blocks still owed at the old one: those too, or
              only the packages opened from now on? Each answer shows exactly what it does. */}
          {askPackages && (
            <fieldset className="space-y-2" data-testid="reprice-packages-question">
              <legend className="mb-1 text-sm font-medium">{t("subscription.repricePackages.question")}</legend>
              <ul className="bg-muted/40 space-y-1 rounded-xl px-3 py-2 text-xs">
                {duePackages.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2" data-testid="reprice-package-line">
                    <span className="min-w-0 truncate">
                      {t("subscription.repricePackages.packageNo", { n: p.sequence_no })} · {p.label}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {formatMoney({ amount: p.price_minor, currency: p.currency }, locale)} →{" "}
                      {formatMoney(
                        { amount: Math.round((toMinor(price) * p.minutes_total) / 60), currency: p.currency },
                        locale,
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {[true, false].map((option) => (
                <label
                  key={String(option)}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-colors",
                    repricePackages === option ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                  )}
                >
                  <input
                    type="radio"
                    name="reprice-packages"
                    checked={repricePackages === option}
                    onChange={() => setRepricePackages(option)}
                    className="accent-primary mt-0.5"
                    data-testid={option ? "reprice-packages-yes" : "reprice-packages-no"}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">
                      {t(option ? "subscription.repricePackages.yesTitle" : "subscription.repricePackages.noTitle")}
                    </span>
                    <span className="text-muted-foreground block text-xs">
                      {t(option ? "subscription.repricePackages.yesBody" : "subscription.repricePackages.noBody")}
                    </span>
                  </span>
                </label>
              ))}
              {(preview?.packages_blocked ?? []).length > 0 && (
                <p className="text-muted-foreground text-[11px]">
                  {t("subscription.repricePackages.blocked", {
                    packages: (preview?.packages_blocked ?? []).map((p) => `#${p.sequence_no}`).join("، "),
                  })}
                </p>
              )}
            </fieldset>
          )}

          {/* Only offered when there is something to correct: sessions already billed onto an
              invoice that is still open. Nothing billed yet → the new rate applies anyway. */}
          {basis === "PER_HOUR" && preview && preview.sessions > 0 && (
            <label
              className="flex cursor-pointer items-start gap-3 rounded-xl border border-amber-300/60 bg-gradient-to-br from-amber-500/[0.08] to-transparent p-3.5 dark:border-amber-700/40"
              data-testid="reprice-open-toggle"
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-amber-500"
                checked={repriceOpen}
                onChange={(e) => setRepriceOpen(e.target.checked)}
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                  {t("subscription.repriceOpenLabel")}
                </p>
                <p className="mt-0.5 text-xs text-amber-700/80 dark:text-amber-400/70">
                  {t("subscription.repriceOpenHint", {
                    sessions: preview.sessions,
                    invoices: preview.invoices,
                  })}
                </p>
              </div>
            </label>
          )}
        </div>
      </Modal>
    </div>
  );
}

/** One number in a card's figure strip. */
function Figure({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-5 py-4">
      <p className="text-muted-foreground/80 text-[10px] font-bold uppercase tracking-wider">
        {label}
      </p>
      <p className="mt-1 text-lg font-bold leading-none tabular-nums">
        {children}
      </p>
    </div>
  );
}

// ── TeacherSection ────────────────────────────────────────────────────────────

/**
 * Who teaches this student — a list, because a student may study Qur'an with one teacher and
 * Arabic with another — then how to hand one teacher's course to someone else, then everyone who
 * has taught them before.
 *
 * Editing the list (add, remove, rename a course) is one save. Removing a teacher also ends their
 * timetable with this student, so a save that removes anyone asks first. Replacing is its own
 * card because it is a different act: the newcomer inherits the course and the timetable from a
 * date, where removing ends them.
 */
export function TeacherSection({
  data,
  history,
  teachers,
  canEdit,
  studentId,
  onChanged,
  onError,
}: {
  data: StudentDetailData;
  history: TeacherAssignmentHistoryItem[];
  teachers: TeacherRow[];
  canEdit: boolean;
  studentId: string;
  onChanged: (message?: string) => void;
  onError: (msg: string) => void;
}) {
  const t = useTranslations("students");
  const locale = useLocale();
  const links = data.teachers ?? [];

  // ── Edit the list ──
  const fromLinks = (): TeacherLinkDraft[] =>
    links.map((l) => ({ teacher_id: l.teacher_id, course: l.course ?? "" }));
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<TeacherLinkDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string[] | null>(null);

  function startEditing(addRow = false) {
    const rows = fromLinks();
    setDrafts(addRow ? [...rows, { teacher_id: "", course: "" }] : rows);
    setEditing(true);
  }

  const desired = toTeacherInputs(drafts);
  const removedIds = links
    .map((l) => l.teacher_id)
    .filter((id) => !desired.some((d) => d.teacher_id === id));
  const dirty =
    JSON.stringify(desired) !==
    JSON.stringify(toTeacherInputs(fromLinks()));

  async function save(confirmed = false) {
    if (removedIds.length > 0 && !confirmed) {
      setConfirmRemove(removedIds);
      return;
    }
    setConfirmRemove(null);
    setSaving(true);
    try {
      const res = await setStudentTeachers(studentId, { teachers: desired });
      setEditing(false);
      onChanged(
        res.lessons_removed > 0
          ? t("teacher.savedRemoved", { lessons: res.lessons_removed })
          : t("teacher.saved"),
      );
    } catch (err) {
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  // ── Replace one teacher ──
  const [leavingId, setLeavingId] = useState("");
  const [newId, setNewId] = useState("");
  const [effective, setEffective] = useState("");
  const [replacing, setReplacing] = useState(false);
  // With one teacher there is nobody to choose between.
  const leaving = links.length === 1 ? (links[0]?.teacher_id ?? "") : leavingId;

  async function replace() {
    if (!newId || !leaving) return;
    setReplacing(true);
    try {
      await reassignTeacher(studentId, {
        teacher_id: newId,
        replaces_teacher_id: leaving,
        effective_date: effective || undefined,
      });
      setLeavingId("");
      setNewId("");
      setEffective("");
      onChanged(t("teacher.saved"));
    } catch (err) {
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setReplacing(false);
    }
  }

  const nameOf = (id: string) =>
    links.find((l) => l.teacher_id === id)?.teacher_name ??
    teachers.find((tch) => tch.id === id)?.full_name ??
    "—";

  return (
    <div className="space-y-4" data-testid="student-teacher">
      <ProfileCard
        icon={GraduationCap}
        title={t("teacher.teachers")}
        description={t("teacher.teachersDesc")}
        tone="emerald"
        action={
          canEdit && !editing && links.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => startEditing()}
              data-testid="edit-teachers"
              className="gap-1.5"
            >
              <Pencil className="size-3.5" />
              {t("teacher.edit")}
            </Button>
          ) : undefined
        }
      >
        {editing ? (
          <div className="space-y-4">
            <TeacherLinksField
              value={drafts}
              onChange={setDrafts}
              teachers={teachers}
              disabled={saving}
            />
            <div className="flex items-center justify-end gap-2 border-t pt-4">
              {dirty && (
                <span className="text-muted-foreground me-auto text-xs">
                  {t("teacher.unsaved")}
                </span>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => setEditing(false)}
              >
                {t("teacher.keep")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving || !dirty}
                onClick={() => void save()}
                data-testid="save-teachers"
                className="gap-1.5"
              >
                {saving ? (
                  <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
                ) : (
                  <Check className="size-3.5" />
                )}
                {t("teacher.saveTeachers")}
              </Button>
            </div>
          </div>
        ) : links.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <p
              className="text-muted-foreground text-sm italic"
              data-testid="current-teacher"
            >
              {t("teacher.none")}
            </p>
            {canEdit && (
              <Button
                type="button"
                size="sm"
                onClick={() => startEditing(true)}
                data-testid="add-first-teacher"
                className="gap-1.5"
              >
                <Plus className="size-3.5" />
                {t("teacher.addTeacher")}
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y" data-testid="current-teachers">
            {links.map((l) => (
              <li
                key={l.teacher_id}
                className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
                data-teacher={l.teacher_id}
              >
                <Avatar name={l.teacher_name ?? "?"} />
                <div className="min-w-0 flex-1">
                  <p
                    className="truncate text-sm font-semibold"
                    data-testid="current-teacher"
                  >
                    {l.teacher_name}
                  </p>
                  <p className="text-muted-foreground mt-0.5 inline-flex items-center gap-1.5 text-xs">
                    <CalendarDays className="size-3" aria-hidden />
                    {t("teacher.since", { date: l.started_at.slice(0, 10) })}
                  </p>
                </div>
                {l.course && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <BookOpen className="size-3" aria-hidden />
                    {l.course}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </ProfileCard>

      {canEdit && links.length > 0 && !editing && (
        <ProfileCard
          icon={UserRoundCog}
          title={t("teacher.replace")}
          description={t("teacher.replaceHint")}
          tone="gold"
        >
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {links.length > 1 && (
                <Field label={t("teacher.replaceWho")}>
                  <Combobox
                    options={links.map((l) => ({
                      value: l.teacher_id,
                      label: l.teacher_name ?? "—",
                      sublabel: l.course ?? undefined,
                    }))}
                    value={leavingId}
                    onChange={setLeavingId}
                    placeholder={t("teacher.pickTeacher")}
                    searchPlaceholder={t("teacher.searchTeacher")}
                    data-testid="replace-leaving-select"
                  />
                </Field>
              )}
              <Field label={t("teacher.replaceWith")}>
                <Combobox
                  options={teachers
                    .filter((tch) => !links.some((l) => l.teacher_id === tch.id))
                    .map((tch) => ({ value: tch.id, label: tch.full_name }))}
                  value={newId}
                  onChange={setNewId}
                  placeholder={t("teacher.pickTeacher")}
                  searchPlaceholder={t("teacher.searchTeacher")}
                  data-testid="change-teacher-select"
                />
              </Field>
              <Field label={t("teacher.effectiveDate")}>
                <div className="relative">
                  <CalendarDays className="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2" />
                  <input
                    type="date"
                    aria-label={t("teacher.effectiveDate")}
                    className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
                    value={effective}
                    onChange={(e) => setEffective(e.target.value)}
                  />
                </div>
              </Field>
            </div>
            <div className="flex justify-end border-t pt-4">
              <Button
                type="button"
                size="sm"
                disabled={replacing || !newId || !leaving}
                onClick={() => void replace()}
                data-testid="assign-teacher"
                className="gap-1.5"
              >
                {replacing ? (
                  <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
                ) : (
                  <Check className="size-3.5" />
                )}
                {t("teacher.replaceAction")}
              </Button>
            </div>
          </div>
        </ProfileCard>
      )}

      {/* Assignment history — the close+open trail, kept because a reassignment is never a
          silent overwrite: payroll and session history both hang off these dates. */}
      {history.length > 0 && (
        <ProfileCard
          icon={History}
          title={t("teacher.history")}
          description={t("profile.historyDesc")}
          tone="slate"
        >
          <ol className="relative space-y-4" data-testid="teacher-history">
            {/* The rail the dots sit on — one continuous line reads as a timeline; separate
                dots read as a list. */}
            <span
              className="via-border absolute inset-y-1 start-[5px] w-px bg-gradient-to-b from-transparent to-transparent"
              aria-hidden
            />
            {history.map((h) => {
              const ongoing = h.ended_at == null;
              return (
                <li
                  key={h.id}
                  className="relative flex items-start gap-3 ps-6"
                  data-history={h.teacher_id}
                >
                  <span
                    className={cn(
                      "ring-card absolute start-0 top-1.5 size-2.5 rounded-full ring-4",
                      ongoing ? "bg-emerald-500" : "bg-muted-foreground/40",
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold">
                        {h.teacher_name}
                      </span>
                      {h.course && (
                        <span className="text-muted-foreground text-xs">
                          · {h.course}
                        </span>
                      )}
                      {ongoing && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                          {t("teacher.current_badge")}
                        </span>
                      )}
                    </div>
                    <p className="text-muted-foreground mt-0.5 text-xs tabular-nums">
                      {h.started_at.slice(0, 10)} →{" "}
                      {h.ended_at
                        ? h.ended_at.slice(0, 10)
                        : t("teacher.ongoing")}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </ProfileCard>
      )}

      {/* Removing a teacher ends their timetable with this student — said before it happens. */}
      <Modal
        open={confirmRemove !== null}
        onClose={() => setConfirmRemove(null)}
        title={t("teacher.removeConfirmTitle", {
          names: formatNameList((confirmRemove ?? []).map(nameOf), locale),
        })}
        size="sm"
        footer={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setConfirmRemove(null)}
            >
              {t("teacher.keep")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void save(true)}
              data-testid="confirm-remove-teachers"
              className="border-transparent bg-destructive text-white hover:bg-destructive/90"
            >
              {t("teacher.removeConfirm")}
            </Button>
          </>
        }
      >
        <p className="text-muted-foreground text-sm leading-relaxed">
          {t("teacher.removeConfirmBody")}
        </p>
      </Modal>
    </div>
  );
}

// ── DangerZone ────────────────────────────────────────────────────────────────

/**
 * The two irreversible-looking actions, in a card that says so. Both are recoverable soft-deletes
 * underneath, which is exactly why they need to LOOK final — an admin who thinks "deactivate" is
 * harmless clicks it on the wrong student.
 */
export function DangerZone({
  studentId,
  onDeactivated,
  onError,
}: {
  studentId: string;
  onDeactivated: () => void;
  onError: (msg: string) => void;
}) {
  const t = useTranslations("students");
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [resumeOn, setResumeOn] = useState("");
  const [deleting, setDeleting] = useState(false);

  return (
    <ProfileCard
      icon={ShieldAlert}
      title={t("profile.settingsTitle")}
      description={t("profile.settingsSubtitle")}
      tone="danger"
      className="border-destructive/25"
    >
      <div className="divide-destructive/15 divide-y">
        <DangerRow
          icon={ShieldAlert}
          title={t("detail.deactivate")}
          hint={t("detail.deactivateHint")}
          action={
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setConfirmDeactivate(true)}
              data-testid="deactivate-student"
            >
              {t("detail.deactivate")}
            </Button>
          }
        />
        <DangerRow
          icon={Trash2}
          title={t("detail.delete")}
          hint={t("detail.deleteHint")}
          action={
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setConfirmDelete(true)}
              data-testid="delete-student"
            >
              {t("detail.delete")}
            </Button>
          }
        />
      </div>

      {/* ── Deactivate confirmation ───────────────────────────────────── */}
      <Modal
        open={confirmDeactivate}
        onClose={() => !deactivating && setConfirmDeactivate(false)}
        title={t("detail.confirmTitle")}
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deactivating}
              onClick={() => setConfirmDeactivate(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deactivating}
              data-testid="deactivate-student-confirm"
              onClick={async () => {
                setDeactivating(true);
                try {
                  await deactivateStudent(studentId, undefined, resumeOn || null);
                  onDeactivated();
                } catch (err) {
                  onError(err instanceof ApiError ? err.message : String(err));
                  setConfirmDeactivate(false);
                } finally {
                  setDeactivating(false);
                }
              }}
            >
              {t("detail.confirmYes")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm">{t("detail.confirmBody")}</p>
          <label className="block space-y-1">
            <span className="text-xs font-semibold">{t("detail.resumeOn")}</span>
            <input
              type="date"
              className="bg-background w-full rounded-lg border px-3 py-2 text-sm"
              value={resumeOn}
              onChange={(e) => setResumeOn(e.target.value)}
              data-testid="deactivate-resume-on"
            />
            <span className="text-muted-foreground block text-[11px]">{t("detail.resumeOnHint")}</span>
          </label>
        </div>
      </Modal>

      {/* ── Delete confirmation ───────────────────────────────────────── */}
      <Modal
        open={confirmDelete}
        onClose={() => !deleting && setConfirmDelete(false)}
        title={t("detail.deleteConfirmTitle")}
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleting}
              onClick={() => setConfirmDelete(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              data-testid="delete-student-confirm"
              onClick={async () => {
                setDeleting(true);
                try {
                  await deleteStudent(studentId);
                  onDeactivated();
                } catch (err) {
                  onError(err instanceof ApiError ? err.message : String(err));
                  setConfirmDelete(false);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {deleting ? t("detail.deleting") : t("detail.deleteConfirmYes")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm">{t("detail.deleteConfirmBody")}</p>
          {confirmDelete && <RemovalDuesNote load={() => getStudentRemovalDues(studentId)} />}
          <p className="text-muted-foreground text-xs">
            {t("detail.deleteRecoverableNote")}
          </p>
        </div>
      </Modal>
    </ProfileCard>
  );
}

function DangerRow({
  icon: Icon,
  title,
  hint,
  action,
}: {
  icon: typeof Trash2;
  title: string;
  hint: string;
  action: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <Icon
          className="text-destructive/60 mt-0.5 size-4 shrink-0"
          aria-hidden
        />
        <div className="min-w-0">
          <p className="text-destructive text-sm font-semibold">{title}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p>
        </div>
      </div>
      <div className="shrink-0 sm:ms-4">{action}</div>
    </div>
  );
}
