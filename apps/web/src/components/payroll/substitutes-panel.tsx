"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Loader2, Pencil, Settings2, UserRoundCog } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { PayoutHandle } from "@/components/ui/payout-handle";
import { academyTimeZone } from "@/lib/academy-clock";
import {
  ApiError,
  getSubstituteReport,
  getSubstituteSettings,
  markSubstituteLessonsPaid,
  setSubstituteLessonRate,
  type SubstituteReport,
  type SubstituteSettings,
  updateSubstituteSettings,
} from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { formatHours } from "@/lib/time";
import { cn } from "@/lib/utils";

/** The Saturday → Friday week holding `day` (YYYY-MM-DD), as local dates. Mirrors the API's weekOf. */
export function weekOf(day: string): { from: string; to: string } {
  const d = new Date(`${day}T12:00:00Z`);
  const back = (d.getUTCDay() + 1) % 7; // Saturday = 6 → 0 days back
  const from = new Date(d.getTime() - back * 86_400_000);
  const to = new Date(from.getTime() + 6 * 86_400_000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

const shift = (week: { from: string }, days: number) =>
  weekOf(new Date(new Date(`${week.from}T12:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10));

const HEAD = "px-3 py-2 text-start text-[11px] font-semibold whitespace-nowrap";
const CELL = "px-3 py-2 whitespace-nowrap";

/**
 * Payroll → Substitutes (أنا مسلم, support request #2): what each substitute earned in a Saturday →
 * Friday week, backup hours and leave-cover hours apart, each kind's total and the grand total —
 * the same figures payroll holds, and the statement each substitute gets on WhatsApp every Saturday
 * 10:00 when that is switched on. The gear opens the two hourly rates and that switch.
 *
 * Each row also carries where the substitute's money goes and a "copy" of the week's summary (each
 * kind's count, hourly price and total, with the transfer details) to send by hand; opening a row
 * lists its lessons, where one lesson may be given its own hourly price (2026-12-05 follow-up).
 */
export function SubstitutesPanel({ canEdit, today }: { canEdit: boolean; today: string }) {
  const t = useTranslations("payroll.substitutes");
  const locale = useLocale();
  const [week, setWeek] = useState(() => weekOf(today));
  const [report, setReport] = useState<SubstituteReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const seq = useRef(0);

  const load = useCallback(() => {
    const current = ++seq.current;
    setLoading(true);
    getSubstituteReport(week)
      .then((r) => {
        if (current === seq.current) {
          setReport(r);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (current === seq.current) setError(err instanceof ApiError ? err.message : String(err));
      })
      .finally(() => {
        if (current === seq.current) setLoading(false);
      });
  }, [week]);

  useEffect(() => load(), [load]);

  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const label = (d: string) => day.format(new Date(`${d}T12:00:00Z`));
  const money = (amount: number, currency: string) => formatMoney({ amount, currency }, locale, { trimZeroDecimals: true });
  const teachers = report?.teachers ?? [];
  const [settling, setSettling] = useState<string | null>(null);
  // The substitute whose lessons are listed under their row.
  const [openTeacher, setOpenTeacher] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  function copy(teacherId: string, text: string) {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(teacherId);
        window.setTimeout(() => setCopied((c) => (c === teacherId ? null : c)), 1500);
      })
      .catch(() => {});
  }

  /** The teacher's paying lessons of the week, already paid by hand or not. */
  const lessonsOf = (teacherId: string, paid: boolean) =>
    (report?.lessons ?? []).filter((l) => l.teacher_id === teacherId && l.pay_minor !== null && l.paid_outside === paid).map((l) => l.id);

  async function settle(teacherId: string, paid: boolean) {
    const ids = lessonsOf(teacherId, !paid);
    if (ids.length === 0) return;
    setSettling(teacherId);
    try {
      await markSubstituteLessonsPaid(ids, paid);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSettling(null);
    }
  }

  return (
    <section className="space-y-3" data-testid="substitutes-panel">
      <div className="flex flex-wrap items-center gap-2">
        <UserRoundCog className="text-primary size-4" aria-hidden />
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <span className="text-muted-foreground text-xs">{t("hint")}</span>
        <div className="ms-auto flex items-center gap-1.5">
          <Button type="button" size="icon-xs" variant="outline" aria-label={t("prevWeek")} onClick={() => setWeek((w) => shift(w, -7))}>
            <ChevronRight className="size-3.5 rtl:hidden" aria-hidden />
            <ChevronLeft className="hidden size-3.5 rtl:block" aria-hidden />
          </Button>
          <span className="min-w-36 text-center text-xs font-semibold tabular-nums" data-testid="substitutes-week">
            {t("week", { from: label(week.from), to: label(week.to) })}
          </span>
          <Button type="button" size="icon-xs" variant="outline" aria-label={t("nextWeek")} onClick={() => setWeek((w) => shift(w, 7))}>
            <ChevronLeft className="size-3.5 rtl:hidden" aria-hidden />
            <ChevronRight className="hidden size-3.5 rtl:block" aria-hidden />
          </Button>
          <Button type="button" size="xs" variant="outline" className="gap-1.5" data-testid="substitutes-settings" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="size-3.5" aria-hidden />
            {t("settings")}
          </Button>
        </div>
      </div>

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}

      <div className={cn("bg-card overflow-x-auto rounded-xl border shadow-sm transition-opacity", loading && report && "opacity-60")}>
        {loading && !report ? (
          <div className="text-muted-foreground flex items-center justify-center p-6">
            <Loader2 className="size-4 animate-spin" aria-hidden />
          </div>
        ) : teachers.length === 0 ? (
          <p className="text-muted-foreground p-6 text-center text-sm" data-testid="substitutes-empty">
            {t("empty")}
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className={HEAD}>{t("teacher")}</th>
                <th className={HEAD}>{t("backup")}</th>
                <th className={HEAD}>{t("leave")}</th>
                <th className={HEAD}>{t("total")}</th>
                <th className={HEAD} title={t("paidHint")}>
                  {t("settle")}
                </th>
              </tr>
            </thead>
            <tbody>
              {teachers.map((row) => (
                <Fragment key={row.teacher_id}>
                <tr className="border-t" data-testid="substitutes-row">
                  <td className={CELL}>
                    <button
                      type="button"
                      className="hover:text-primary flex items-center gap-1 font-medium"
                      aria-expanded={openTeacher === row.teacher_id}
                      title={t("showLessons")}
                      data-testid="substitutes-toggle"
                      onClick={() => setOpenTeacher((o) => (o === row.teacher_id ? null : row.teacher_id))}
                    >
                      <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", openTeacher === row.teacher_id && "rotate-180")} aria-hidden />
                      {row.teacher_name}
                    </button>
                    {row.payout_handle && <PayoutHandle method={row.payout_method} handle={row.payout_handle} className="mt-1" />}
                    {row.pending > 0 && <p className="text-[11px] text-amber-700 dark:text-amber-300">{t("pending", { count: row.pending })}</p>}
                  </td>
                  {(["backup", "leave"] as const).map((k) => (
                    <td key={k} className={CELL}>
                      {row[k].lessons === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <>
                          <p className="tabular-nums">{money(row[k].amount_minor, row.currency)}</p>
                          <p className="text-muted-foreground text-[11px]">
                            {t("lessonsHours", { count: row[k].lessons, hours: formatHours(row[k].minutes, locale) })}
                          </p>
                          {row.rates[k].length > 0 && (
                            <p className="text-muted-foreground text-[11px]" data-testid={`substitutes-rate-of-${k}`}>
                              {t("perHour", { rates: row.rates[k].map((r) => money(r, row.currency)).join(" / ") })}
                            </p>
                          )}
                        </>
                      )}
                    </td>
                  ))}
                  <td className={cn(CELL, "font-semibold tabular-nums")}>{money(row.total_minor, row.currency)}</td>
                  <td className={CELL}>
                    <div className="flex items-center gap-2">
                      {row.total_minor > 0 && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="gap-1"
                          title={t("copyHint")}
                          data-testid="substitutes-copy"
                          onClick={() => copy(row.teacher_id, row.message)}
                        >
                          {copied === row.teacher_id ? <Check className="size-3 text-emerald-600" aria-hidden /> : <Copy className="size-3" aria-hidden />}
                          {copied === row.teacher_id ? t("copied") : t("copy")}
                        </Button>
                      )}
                      {row.paid_minor > 0 && (
                        <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300" data-testid="substitutes-paid">
                          {row.paid_minor >= row.total_minor
                            ? t("paidAll")
                            : t("paidPart", {
                                amount: money(row.paid_minor, row.currency),
                                rest: money(row.total_minor - row.paid_minor, row.currency),
                              })}
                        </span>
                      )}
                      {canEdit && row.total_minor > row.paid_minor && (
                        <Button
                          type="button"
                          size="xs"
                          disabled={settling !== null}
                          title={t("paidHint")}
                          data-testid="substitutes-mark-paid"
                          onClick={() => void settle(row.teacher_id, true)}
                        >
                          {settling === row.teacher_id && <Loader2 className="size-3 animate-spin" aria-hidden />}
                          {t("markPaid")}
                        </Button>
                      )}
                      {canEdit && row.paid_minor > 0 && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={settling !== null}
                          data-testid="substitutes-undo-paid"
                          onClick={() => void settle(row.teacher_id, false)}
                        >
                          {t("undoPaid")}
                        </Button>
                      )}
                      {row.total_minor === 0 && <span className="text-muted-foreground">—</span>}
                    </div>
                  </td>
                </tr>
                {openTeacher === row.teacher_id && (
                  <tr className="bg-muted/20 border-t" data-testid="substitutes-lessons">
                    <td colSpan={5} className="px-3 py-2">
                      <ul className="divide-y">
                        {(report?.lessons ?? [])
                          .filter((l) => l.teacher_id === row.teacher_id)
                          .map((lesson) => (
                            <SubstituteLessonRow key={lesson.id} lesson={lesson} canEdit={canEdit} money={money} onChanged={load} />
                          ))}
                      </ul>
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <SubstituteSettingsModal
        open={settingsOpen}
        canEdit={canEdit}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => {
          setSettingsOpen(false);
          load();
        }}
      />
    </section>
  );
}

/**
 * One substitute lesson under its teacher's row: when, whose lesson, what it paid — and its own
 * hourly price, which whoever adjusts pay may type or take back. A lesson already paid by hand
 * keeps the price it was paid at until that is undone.
 */
function SubstituteLessonRow({
  lesson,
  canEdit,
  money,
  onChanged,
}: {
  lesson: SubstituteReport["lessons"][number];
  canEdit: boolean;
  money: (amount: number, currency: string) => string;
  onChanged: () => void;
}) {
  const t = useTranslations("payroll.substitutes");
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const when = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: academyTimeZone(),
  }).format(new Date(lesson.scheduled_at_utc));

  async function save(rate: number | null) {
    setBusy(true);
    setError(null);
    try {
      await setSubstituteLessonRate(lesson.id, rate);
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    const minor = toMinor(value);
    if (minor === "invalid" || minor === null) {
      setError(t("invalidPrice"));
      return;
    }
    void save(minor);
  }

  const shownRate = lesson.rate_minor ?? lesson.hourly_minor;

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 text-xs" data-testid="substitutes-lesson">
      <span className="font-medium tabular-nums">{when}</span>
      <span className="min-w-0 truncate">{lesson.student_name ?? "—"}</span>
      {lesson.original_teacher_name && <span className="text-muted-foreground">{t("insteadOf", { name: lesson.original_teacher_name })}</span>}
      <span className="bg-muted rounded-full px-2 py-0.5 text-[10px] font-semibold">
        {t(lesson.substitute_kind === "LEAVE" ? "leave" : "backup")}
      </span>
      <span className="text-muted-foreground">{t("minutes", { count: lesson.duration_minutes })}</span>
      <span className="ms-auto flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <input
              inputMode="decimal"
              dir="ltr"
              autoFocus
              className="border-input bg-background focus:border-primary h-7 w-24 rounded-lg border px-2 text-xs outline-none"
              value={value}
              disabled={busy}
              aria-label={t("lessonPrice")}
              data-testid="substitutes-price-input"
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
            <Button type="button" size="xs" disabled={busy} data-testid="substitutes-price-save" onClick={submit}>
              {busy && <Loader2 className="size-3 animate-spin" aria-hidden />}
              {t("save")}
            </Button>
            <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
          </>
        ) : (
          <>
            {shownRate !== null && (
              <span className="text-muted-foreground" data-testid="substitutes-lesson-rate">
                {t("perHour", { rates: money(shownRate, lesson.currency) })}
              </span>
            )}
            {lesson.rate_minor !== null && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                {t("ownPrice")}
              </span>
            )}
            <span className="font-semibold tabular-nums">
              {lesson.pay_minor !== null ? money(lesson.pay_minor, lesson.currency) : t("notPaying")}
            </span>
            {canEdit && !lesson.paid_outside && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="gap-1"
                disabled={busy}
                data-testid="substitutes-price-edit"
                onClick={() => {
                  setValue(fromMinor(shownRate));
                  setError(null);
                  setEditing(true);
                }}
              >
                <Pencil className="size-3" aria-hidden />
                {t("editPrice")}
              </Button>
            )}
            {canEdit && !lesson.paid_outside && lesson.rate_minor !== null && (
              <Button type="button" size="xs" variant="ghost" disabled={busy} data-testid="substitutes-price-reset" onClick={() => void save(null)}>
                {t("resetPrice")}
              </Button>
            )}
            {lesson.paid_outside && <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">{t("paidAll")}</span>}
          </>
        )}
      </span>
      {error && (
        <p role="alert" className="text-destructive w-full text-[11px] font-medium">
          {error}
        </p>
      )}
    </li>
  );
}

/** Major-unit text → minor units; "" → null (the substitute's own rate). */
function toMinor(text: string): number | null | "invalid" {
  const v = text.trim().replace(",", ".");
  if (v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return "invalid";
  return Math.round(n * 100);
}

const fromMinor = (minor: number | null) => (minor === null ? "" : String(minor / 100));

function SubstituteSettingsModal({
  open,
  canEdit,
  onClose,
  onSaved,
}: {
  open: boolean;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("payroll.substitutes");
  const [settings, setSettings] = useState<SubstituteSettings | null>(null);
  const [backup, setBackup] = useState("");
  const [leave, setLeave] = useState("");
  const [weekly, setWeekly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    getSubstituteSettings()
      .then((s) => {
        setSettings(s);
        setBackup(fromMinor(s.backup_rate_minor));
        setLeave(fromMinor(s.leave_rate_minor));
        setWeekly(s.weekly_whatsapp);
      })
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : String(err)));
  }, [open]);

  async function save() {
    const b = toMinor(backup);
    const l = toMinor(leave);
    if (b === "invalid" || l === "invalid") {
      setError(t("invalidRate"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updateSubstituteSettings({ backup_rate_minor: b, leave_rate_minor: l, weekly_whatsapp: weekly });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const input =
    "border-input bg-background focus:border-primary focus:ring-primary/15 w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:ring-3";
  const currency = settings?.currency ?? "";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("settingsTitle")}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </Button>
          {canEdit && (
            <Button type="button" disabled={busy || settings === null} data-testid="substitutes-settings-save" onClick={() => void save()}>
              {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {t("save")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-muted-foreground text-xs">{t("ratesHint")}</p>
        {(
          [
            ["backup", backup, setBackup],
            ["leave", leave, setLeave],
          ] as const
        ).map(([key, value, set]) => (
          <label key={key} className="block space-y-1.5">
            <span className="text-muted-foreground text-xs font-medium">{t(`rate.${key}`, { currency })}</span>
            <input
              inputMode="decimal"
              dir="ltr"
              className={input}
              value={value}
              disabled={!canEdit || busy}
              placeholder={t("ratePlaceholder")}
              aria-label={t(`rate.${key}`, { currency })}
              data-testid={`substitutes-rate-${key}`}
              onChange={(e) => set(e.target.value)}
            />
          </label>
        ))}
        <label className="flex items-start gap-3 rounded-xl border px-3 py-2.5">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={weekly}
            disabled={!canEdit || busy}
            data-testid="substitutes-weekly"
            onChange={(e) => setWeekly(e.target.checked)}
          />
          <span className="text-sm">
            {t("weekly")}
            <span className="text-muted-foreground block text-[11px]">{t("weeklyHint")}</span>
          </span>
        </label>
        {error && (
          <p role="alert" className="text-destructive border-destructive/20 bg-destructive/5 rounded-xl border px-3 py-2 text-xs font-medium">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
