"use client";

import { academyTimeZone } from "@/lib/academy-clock";
import { CalendarClock, Hourglass, Loader2, TriangleAlert, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { toLocalInput } from "@/components/scheduling/calendar/utils";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
  ApiError,
  type AwaitingTimeSession,
  listAwaitingTime,
  pickSessionTime,
  type SchedulingWarning,
  undoPostponeSession,
} from "@/lib/api";

const inputClass =
  "border-input bg-background focus:border-primary focus:ring-primary/15 w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:ring-3";

/** The lessons excused with no new time yet, and a reload. */
export function useAwaitingTime(enabled: boolean) {
  const [rows, setRows] = useState<AwaitingTimeSession[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(() => {
    if (!enabled) return;
    setLoading(true);
    listAwaitingTime()
      .then((r) => {
        setRows(r.sessions);
        setTotal(r.total);
      })
      .catch(() => {
        setRows([]);
        setTotal(0);
      })
      .finally(() => setLoading(false));
  }, [enabled]);

  useEffect(() => reload(), [reload]);

  return { rows, total, loading, reload };
}

/**
 * "Waiting for a time" (أنا مسلم, support request #4): lessons the student excused before the make-up
 * time was agreed. Each one already stopped — no reminder, not in "not marked" — and waits here until
 * the office picks its time, or puts it back where it was to mark or cancel it.
 */
export function AwaitingTimeBoard({
  state,
  onChanged,
  onError,
}: {
  state: ReturnType<typeof useAwaitingTime>;
  /** A time was picked or a lesson went back: the period list changed too. */
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const t = useTranslations("attendance.awaiting");
  const locale = useLocale();
  const tz = academyTimeZone();
  const [picking, setPicking] = useState<AwaitingTimeSession | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const when = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });

  async function putBack(row: AwaitingTimeSession) {
    setBusyId(row.id);
    try {
      await undoPostponeSession(row.id);
      state.reload();
      onChanged();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="bg-card rounded-2xl border shadow-sm" data-testid="awaiting-board">
      <div className="flex items-start gap-3 border-b p-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
          <Hourglass className="size-5" aria-hidden />
        </div>
        <div className="min-w-0">
          <p className="font-semibold">{t("title")}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">{t("hint")}</p>
        </div>
      </div>

      {state.loading && state.rows.length === 0 ? (
        <div className="text-muted-foreground flex items-center justify-center gap-2 p-8 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden />
        </div>
      ) : state.rows.length === 0 ? (
        <p className="text-muted-foreground p-8 text-center text-sm" data-testid="awaiting-empty">
          {t("empty")}
        </p>
      ) : (
        <ul className="divide-y">
          {state.rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="awaiting-row">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{row.student_name ?? "—"}</p>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {row.teacher_name ?? "—"} · {t("was", { when: when.format(new Date(row.scheduled_at_utc)) })} ·{" "}
                  {row.duration_minutes} {t("min")}
                </p>
                {row.status_reason && <p className="text-muted-foreground mt-0.5 text-xs">{row.status_reason}</p>}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="gap-1.5"
                  data-testid="awaiting-put-back"
                  disabled={busyId === row.id}
                  onClick={() => void putBack(row)}
                >
                  <Undo2 className="size-3.5" aria-hidden />
                  {t("putBack")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  className="gap-1.5"
                  data-testid="awaiting-pick"
                  disabled={busyId === row.id}
                  onClick={() => setPicking(row)}
                >
                  <CalendarClock className="size-3.5" aria-hidden />
                  {t("pick")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <PickTimeModal
        session={picking}
        open={picking !== null}
        onClose={() => setPicking(null)}
        onDone={() => {
          setPicking(null);
          state.reload();
          onChanged();
        }}
      />
    </div>
  );
}

function PickTimeModal({
  session,
  open,
  onClose,
  onDone,
}: {
  session: AwaitingTimeSession | null;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("attendance.awaiting");
  const tz = academyTimeZone();
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<SchedulingWarning[]>([]);

  useEffect(() => {
    if (!session) return;
    setWhen(toLocalInput(session.scheduled_at_utc, tz));
    setError(null);
    setWarnings([]);
  }, [session, tz]);

  if (!session) return null;

  async function submit() {
    if (!session || busy || !when) return;
    setBusy(true);
    setError(null);
    try {
      const res = await pickSessionTime(session.id, { local_datetime: when.replace("T", " "), timezone: tz });
      if (res.warnings?.length) {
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

  const saved = warnings.length > 0;

  return (
    <Modal
      open={open}
      onClose={saved ? onDone : onClose}
      title={t("pickTitle")}
      description={session.student_name ?? undefined}
      footer={
        saved ? (
          <Button type="button" onClick={onDone}>
            {t("ok")}
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button type="button" disabled={busy || !when} className="gap-1.5" data-testid="awaiting-pick-save" onClick={() => void submit()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <CalendarClock className="size-3.5" aria-hidden />}
              {t("pickSave")}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-muted-foreground text-xs font-medium">{t("newTime")}</span>
          <input
            type="datetime-local"
            aria-label={t("newTime")}
            data-testid="awaiting-when"
            className={inputClass}
            value={when}
            disabled={saved}
            onChange={(e) => setWhen(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-destructive border-destructive/20 bg-destructive/5 rounded-xl border px-3 py-2 text-xs font-medium">
            {error}
          </p>
        )}
        {saved && (
          <ul className="space-y-1.5">
            <li className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800/40 dark:bg-emerald-950/20 dark:text-emerald-300">
              {t("pickedWithWarnings")}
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
