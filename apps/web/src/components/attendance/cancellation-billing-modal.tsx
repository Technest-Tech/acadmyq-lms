"use client";

import { GraduationCap, Loader2, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useStudentCancelCharged } from "@/lib/capabilities";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { LessonPolicyOutcome, TeacherPayPercent } from "@/lib/api";
import { policyRule, useLessonPolicy } from "@/lib/lesson-policy";
import { cn } from "@/lib/utils";

export interface CancellationBillingValues {
  charge_student: boolean;
  pay_teacher: boolean;
  /** How much of the lesson the teacher is paid; meaningful only when `pay_teacher`. */
  teacher_pay_percent: TeacherPayPercent;
  reason: string;
}

/** What the teacher is paid for the lesson: nothing, a quarter, a half or all of it. */
export type TeacherShare = 0 | TeacherPayPercent;
const TEACHER_SHARES: TeacherShare[] = [0, 25, 50, 100];

/** A four-way segmented control: nothing / a quarter / a half / the whole lesson. */
export function TeacherShareChoice({
  value,
  onChange,
  disabled,
}: {
  value: TeacherShare;
  onChange: (v: TeacherShare) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("attendance.cancelBilling");
  return (
    <div
      role="radiogroup"
      aria-label={t("payTeacher")}
      className="bg-muted/60 grid w-full grid-cols-4 rounded-lg p-0.5"
      data-testid="teacher-share"
    >
      {TEACHER_SHARES.map((opt) => (
        <button
          key={opt}
          type="button"
          role="radio"
          aria-checked={value === opt}
          disabled={disabled}
          onClick={() => onChange(opt)}
          data-testid={`teacher-share-${opt}`}
          className={cn(
            "rounded-md px-2 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50",
            value === opt
              ? opt > 0
                ? "bg-emerald-500 text-white shadow-sm"
                : "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(`share.${opt}`)}
        </button>
      ))}
    </div>
  );
}

/** A two-option Yes/No segmented control. `null` = not answered yet (neither side lit). */
export function YesNo({
  value,
  onChange,
  disabled,
}: {
  value: boolean | null;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("attendance.cancelBilling");
  return (
    <div className="bg-muted/60 inline-flex shrink-0 rounded-lg p-0.5">
      {[true, false].map((opt) => (
        <button
          key={String(opt)}
          type="button"
          disabled={disabled}
          onClick={() => onChange(opt)}
          className={cn(
            "rounded-md px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50",
            value === opt
              ? opt
                ? "bg-emerald-500 text-white shadow-sm"
                : "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {opt ? t("yes") : t("no")}
        </button>
      ))}
    </div>
  );
}

/**
 * Asked whenever an owner records an outcome that carries a per-academy billing decision — a
 * cancellation OR a free lesson (`variant`), directly or by approving a teacher's request: the
 * academy decides whether to still charge the student (at the full session price) and/or pay the
 * teacher, plus a reason the parent sees on the invoice. The two toggles are identical for both
 * variants; only the title/subtitle differ.
 *
 * Where the academy wrote a lesson policy (Settings → سياسة الحصص) and `outcome` names the outcome
 * being recorded, the questions open on the policy's answers — still the office's to change for
 * this one lesson — and the same popup records an absence.
 */
export function CancellationBillingModal({
  open,
  onClose,
  variant = "cancel",
  cancelType = "teacher",
  outcome,
  defaultReason = "",
  busy = false,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  /** "cancel" (default) → cancellation billing; "free" → free-lesson billing. */
  variant?: "cancel" | "free";
  /** Only used to phrase the cancellation subtitle; ignored for the free variant. */
  cancelType?: "teacher" | "student";
  /** The outcome being recorded, so the questions open on the academy's lesson policy for it. */
  outcome?: LessonPolicyOutcome;
  defaultReason?: string;
  busy?: boolean;
  onConfirm: (values: CancellationBillingValues) => void | Promise<void>;
}) {
  const t = useTranslations("attendance.cancelBilling");
  const isFree = variant === "free";
  // "Still charge the student? Still pay the teacher?" is a money decision (session.bill_override).
  // Without it the two questions are not asked — the API would ignore the answers anyway — and the
  // lesson is recorded with the standard verdict: neither charged nor paid.
  const canBill = useAuth().can("session.bill_override");
  // Where a student's cancellation counts as a lesson taken, the question starts at Yes for one.
  const switchCharges = useStudentCancelCharged() && !isFree && cancelType === "student";
  // The academy's own answer for this outcome, when it wrote one: both questions start on it.
  const rule = policyRule(useLessonPolicy(), isFree ? null : outcome);
  const isAbsence = outcome === "ABSENT_UNEXCUSED" || outcome === "ABSENT_EXCUSED";
  const chargeByDefault = rule !== null ? rule.student : switchCharges;
  const shareByDefault: TeacherShare = rule?.teacher ?? 0;
  const [chargeStudent, setChargeStudent] = useState(chargeByDefault);
  const [teacherShare, setTeacherShare] = useState<TeacherShare>(shareByDefault);
  const [reason, setReason] = useState(defaultReason);

  // Reset to defaults each time the modal is (re)opened so a prior cancellation never leaks in.
  useEffect(() => {
    if (open) {
      setChargeStudent(chargeByDefault);
      setTeacherShare(shareByDefault);
      setReason(defaultReason);
    }
  }, [open, defaultReason, chargeByDefault, shareByDefault]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isFree ? t("freeTitle") : isAbsence ? t("absenceTitle") : t("title")}
      description={isFree ? t("freeSubtitle") : isAbsence ? t(`absenceSubtitle.${outcome}`) : t(`subtitle.${cancelType}`)}
      size="md"
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() =>
              void onConfirm({
                // Under a policy, someone who may not decide money sends its answers back as they
                // are (the API applies the policy for them whatever is sent).
                charge_student: (canBill || rule !== null) && chargeStudent,
                pay_teacher: (canBill || rule !== null) && teacherShare > 0,
                teacher_pay_percent: teacherShare === 0 ? 100 : teacherShare,
                reason: reason.trim(),
              })
            }
            data-testid="cancel-billing-confirm"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {t("confirm")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!canBill && (
          <p className="bg-muted/50 text-muted-foreground rounded-xl px-3.5 py-2.5 text-xs" data-testid="cancel-billing-default">
            {rule !== null
              ? t("policyVerdict", { student: t(rule.student ? "policyCharged" : "policyNotCharged"), teacher: t(`share.${rule.teacher}`) })
              : t("defaultVerdict")}
          </p>
        )}
        {canBill && rule !== null && (
          <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200" data-testid="cancel-billing-policy">
            {t("policyNote")}
          </p>
        )}
        {canBill && (
          <>
            {/* Charge the student */}
            <div className="flex items-center justify-between gap-3 rounded-xl border p-3.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                  <UserRound className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{t("chargeStudent")}</p>
                  <p className="text-muted-foreground text-xs">{t("chargeStudentHint")}</p>
                </div>
              </div>
              <YesNo value={chargeStudent} onChange={setChargeStudent} disabled={busy} />
            </div>

            {/* Pay the teacher */}
            <div className="space-y-3 rounded-xl border p-3.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <GraduationCap className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{t("payTeacher")}</p>
                  <p className="text-muted-foreground text-xs">{t("payTeacherShareHint")}</p>
                </div>
              </div>
              <TeacherShareChoice value={teacherShare} onChange={setTeacherShare} disabled={busy} />
            </div>
          </>
        )}

        {/* Reason (shown to the parent when charged) */}
        <div className="space-y-1.5">
          <label htmlFor="cancel-reason" className="text-sm font-semibold">
            {t("reason")}
          </label>
          <textarea
            id="cancel-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
            rows={3}
            maxLength={500}
            placeholder={t("reasonPlaceholder")}
            className="border-input bg-background focus:border-primary focus:ring-primary/15 w-full resize-none rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:ring-3 disabled:opacity-50"
          />
          {chargeStudent && (
            <p className="text-muted-foreground text-xs">{t("reasonParentNote")}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
