"use client";

import { ChevronLeft, ChevronRight, Loader2, Settings2, UserRoundCog } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
  ApiError,
  getSubstituteReport,
  getSubstituteSettings,
  markSubstituteLessonsPaid,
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
                <tr key={row.teacher_id} className="border-t" data-testid="substitutes-row">
                  <td className={CELL}>
                    <p className="font-medium">{row.teacher_name}</p>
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
                        </>
                      )}
                    </td>
                  ))}
                  <td className={cn(CELL, "font-semibold tabular-nums")}>{money(row.total_minor, row.currency)}</td>
                  <td className={CELL}>
                    <div className="flex items-center gap-2">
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
