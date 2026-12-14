"use client";

import { Loader2, TriangleAlert, Undo2, UserRoundCog } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
  ApiError,
  type DaySession,
  type SchedulingWarning,
  setSessionSubstitute,
  type SubstituteKind,
  type TeacherRow,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const inputClass =
  "border-input bg-background focus:border-primary focus:ring-primary/15 w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:ring-3";

const KINDS: SubstituteKind[] = ["BACKUP", "LEAVE"];

/**
 * Another teacher takes this one private lesson (أنا مسلم, support request #2). The lesson becomes
 * theirs — their day, their Enter, their mark and report — and payroll pays them at the kind's
 * hourly rate (Payroll → Substitutes). A lesson already covered can be handed back to its teacher.
 * Offered on a lesson still to be marked, or one already marked held.
 */
export function SubstituteModal({
  session,
  teachers,
  open,
  onClose,
  onDone,
}: {
  session: DaySession | null;
  /** The academy's active teachers (the attendance page already loads them). */
  teachers: TeacherRow[];
  open: boolean;
  onClose: () => void;
  /** The lesson changed hands — the caller reloads the list. */
  onDone: () => void;
}) {
  const t = useTranslations("attendance.substitute");
  // This one lesson's own hourly price is a payroll decision: asked only of whoever may adjust pay.
  const canPrice = useAuth().can("payout.adjust");
  const [teacherId, setTeacherId] = useState("");
  const [kind, setKind] = useState<SubstituteKind>("BACKUP");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<SchedulingWarning[]>([]);

  const originalId = session?.original_teacher_id ?? session?.teacher_id ?? null;
  const covered = !!session?.original_teacher_id;

  useEffect(() => {
    if (!session) return;
    setTeacherId(session.original_teacher_id ? session.teacher_id : "");
    setKind(session.substitute_kind ?? "BACKUP");
    setPrice("");
    setError(null);
    setWarnings([]);
  }, [session]);

  // Anyone but the lesson's own teacher can stand in.
  const options = useMemo(
    () => teachers.filter((te) => te.id !== originalId).sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [teachers, originalId],
  );

  if (!session) return null;

  async function save(handBack: boolean) {
    if (!session || busy) return;
    if (!handBack && !teacherId) {
      setError(t("pickTeacher"));
      return;
    }
    // An empty box says nothing: a new substitute is priced by the settings, a lesson already
    // covered keeps the price it has (it is changed from Payroll → Substitutes).
    const typed = price.trim().replace(",", ".");
    const rate = Number(typed);
    if (!handBack && canPrice && typed !== "" && (!Number.isFinite(rate) || rate < 0)) {
      setError(t("priceInvalid"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await setSessionSubstitute(
        session.id,
        handBack
          ? { teacher_id: null }
          : { teacher_id: teacherId, kind, ...(canPrice && typed !== "" ? { rate_minor: Math.round(rate * 100) } : {}) },
      );
      if (res.warnings?.length) {
        // Saved; the substitute has something else at that time — say so before closing.
        setWarnings(res.warnings);
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const originalName = session.original_teacher_name ?? session.teacher_name ?? "—";

  return (
    <Modal
      open={open}
      onClose={warnings.length ? onDone : onClose}
      title={t("title")}
      description={session.student_name ?? undefined}
      footer={
        warnings.length ? (
          <Button type="button" onClick={onDone} data-testid="substitute-acknowledge">
            {t("ok")}
          </Button>
        ) : (
          <>
            {covered && (
              <Button
                type="button"
                variant="outline"
                className="me-auto gap-1.5"
                disabled={busy}
                data-testid="substitute-hand-back"
                onClick={() => void save(true)}
              >
                <Undo2 className="size-3.5" aria-hidden />
                {t("handBack", { name: originalName })}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button type="button" disabled={busy} className="gap-1.5" data-testid="substitute-save" onClick={() => void save(false)}>
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <UserRoundCog className="size-3.5" aria-hidden />}
              {t("save")}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4" data-testid="substitute-modal">
        <p className="text-muted-foreground text-xs">{t("hint", { name: originalName })}</p>

        <label className="block space-y-1.5">
          <span className="text-muted-foreground text-xs font-medium">{t("teacher")}</span>
          <select
            aria-label={t("teacher")}
            data-testid="substitute-teacher"
            className={inputClass}
            value={teacherId}
            disabled={busy || warnings.length > 0}
            onChange={(e) => setTeacherId(e.target.value)}
          >
            <option value="">{t("pickTeacher")}</option>
            {options.map((te) => (
              <option key={te.id} value={te.id}>
                {te.full_name}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="space-y-1.5">
          <legend className="text-muted-foreground mb-1.5 text-xs font-medium">{t("kind")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                data-testid={`substitute-kind-${k}`}
                disabled={busy || warnings.length > 0}
                onClick={() => setKind(k)}
                className={cn(
                  "rounded-xl border px-3 py-2.5 text-start text-sm transition-colors",
                  kind === k ? "border-primary bg-primary/5 font-semibold" : "hover:bg-muted/50",
                )}
              >
                {t(`kinds.${k}`)}
                <span className="text-muted-foreground block text-[11px] font-normal">{t(`kindHints.${k}`)}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {canPrice && (
          <label className="block space-y-1.5">
            <span className="text-muted-foreground text-xs font-medium">{t("price")}</span>
            <input
              inputMode="decimal"
              dir="ltr"
              className={inputClass}
              value={price}
              disabled={busy || warnings.length > 0}
              placeholder={t("pricePlaceholder")}
              aria-label={t("price")}
              data-testid="substitute-price"
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
        )}

        <p className="text-muted-foreground text-[11px]">{t("payHint")}</p>

        {error && (
          <p
            role="alert"
            data-testid="substitute-error"
            className="text-destructive border-destructive/20 bg-destructive/5 rounded-xl border px-3 py-2 text-xs font-medium"
          >
            {error}
          </p>
        )}

        {warnings.length > 0 && (
          <ul className="space-y-1.5" data-testid="substitute-warnings">
            <li className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800/40 dark:bg-emerald-950/20 dark:text-emerald-300">
              {t("savedWithWarnings")}
            </li>
            {warnings.map((w, i) => (
              <li
                key={i}
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/40 dark:bg-amber-950/20 dark:text-amber-300"
              >
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {w.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/** "بديل عن أ. أحمد · احتياطي" — on a lesson a substitute covers. */
export function SubstituteChip({ session }: { session: Pick<DaySession, "original_teacher_name" | "substitute_kind"> }) {
  const t = useTranslations("attendance.substitute");
  if (!session.substitute_kind) return null;
  return (
    <span
      data-testid="substitute-chip"
      className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800 dark:bg-violet-950/40 dark:text-violet-300"
    >
      <UserRoundCog className="size-2.5" aria-hidden />
      {t("chip", { name: session.original_teacher_name ?? "—", kind: t(`kinds.${session.substitute_kind}`) })}
    </span>
  );
}
