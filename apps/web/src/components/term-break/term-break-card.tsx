"use client";

import { CalendarClock, Pencil, Play, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { apiErrorMessage } from "@/components/groups/group-form";
import { fieldClass } from "@/components/groups/group-format";
import { SectionCard } from "@/components/settings/section-card";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
  getTermBreak,
  previewTermBreak,
  removeTermBreak,
  setTermBreak,
  TERM_BREAK_CHANGED,
  type TermBreak,
  type TermBreakCounts,
  type TermBreakDates,
} from "@/lib/term-break-api";

type ModalState =
  | { kind: "closed" }
  | { kind: "edit" }
  | { kind: "confirm"; dates: TermBreakDates; counts: TermBreakCounts & { groups_ending: number } }
  | { kind: "remove" };

function dayText(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/** The day after a YYYY-MM-DD date, as YYYY-MM-DD. */
function dayAfter(date: string, days = 1): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Settings → الأجازات → نهاية الترم (`term_break`, Lingo 2026-12-12): the term's last day of work and
 * the day work resumes. Saving shows what the dates will cancel before they do; the card then says
 * where the academy stands, lets the dates be moved, and resumes work on the spot.
 */
export function TermBreakCard() {
  const t = useTranslations("termBreak");
  const locale = useLocale();
  const { can } = useAuth();
  const canManage = can("settings.manage");

  const [termBreak, setBreak] = useState<TermBreak | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>({ kind: "closed" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setBreak((await getTermBreak()).term_break);
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err, t("loadFailed")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      const message = await action();
      setModal({ kind: "closed" });
      setNotice(message);
      await load();
      window.dispatchEvent(new Event(TERM_BREAK_CHANGED));
    } catch (err) {
      setError(apiErrorMessage(err, t("actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard icon={CalendarClock} title={t("title")} description={t("description")} iconClassName="bg-gradient-to-br from-sky-500 to-indigo-600" testId="term-break-card">
      <div className="space-y-4">
        {notice && <AlertBanner variant="success" message={notice} onDismiss={() => setNotice(null)} />}
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}

        {loading ? (
          <p className="text-muted-foreground py-6 text-center text-sm">{t("loading")}</p>
        ) : termBreak === null ? (
          <div className="flex flex-col gap-3 rounded-xl border border-dashed p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-muted-foreground text-sm">{t("empty")}</p>
            {canManage && (
              <Button type="button" size="sm" className="shrink-0 gap-1.5" onClick={() => setModal({ kind: "edit" })} data-testid="term-break-set">
                <CalendarClock className="size-3.5" />
                {t("set")}
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border p-4" data-testid="term-break-current">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={
                  termBreak.state === "STOPPED"
                    ? "rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
                    : "rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-900 dark:bg-sky-900/40 dark:text-sky-200"
                }
                data-testid="term-break-state"
              >
                {t(`state.${termBreak.state}`)}
              </span>
              <span className="text-muted-foreground text-xs">
                {t("cancelled", { count: termBreak.cancelled.group_lessons + termBreak.cancelled.sessions })}
              </span>
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground text-xs">{t("termEndsOn")}</dt>
                <dd className="mt-0.5 font-semibold">{dayText(termBreak.term_ends_on, locale)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">{t("resumesOn")}</dt>
                <dd className="mt-0.5 font-semibold">{dayText(termBreak.resumes_on, locale)}</dd>
              </div>
            </dl>
            {termBreak.groups_ending > 0 && <GroupsEndingNote count={termBreak.groups_ending} />}
            {canManage && (
              <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setModal({ kind: "edit" })} data-testid="term-break-edit">
                  <Pencil className="size-3.5" />
                  {t("edit")}
                </Button>
                <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setModal({ kind: "remove" })} data-testid="term-break-remove">
                  <Play className="size-3.5" />
                  {t(termBreak.state === "STOPPED" ? "remove.actionStopped" : "remove.action")}
                </Button>
              </div>
            )}
          </div>
        )}

        <ul className="text-muted-foreground list-inside list-disc space-y-1 text-xs leading-relaxed">
          <li>{t("rules.lessons")}</li>
          <li>{t("rules.cut")}</li>
          <li>{t("rules.wait")}</li>
          <li>{t("rules.paid")}</li>
        </ul>
      </div>

      <Modal open={modal.kind === "edit"} onClose={() => setModal({ kind: "closed" })} title={t("title")} description={t("description")}>
        {modal.kind === "edit" && (
          <TermBreakForm
            initial={termBreak}
            busy={busy}
            onCancel={() => setModal({ kind: "closed" })}
            onSubmit={async (dates) => {
              setBusy(true);
              setError(null);
              try {
                const counts = await previewTermBreak(dates);
                setModal({ kind: "confirm", dates, counts });
              } catch (err) {
                setModal({ kind: "closed" });
                setError(apiErrorMessage(err, t("actionFailed")));
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
      </Modal>

      <Modal open={modal.kind === "confirm"} onClose={() => setModal({ kind: "closed" })} title={t("confirm.title")}>
        {modal.kind === "confirm" && (
          <div className="space-y-4" data-testid="term-break-confirm">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground text-xs">{t("termEndsOn")}</dt>
                <dd className="mt-0.5 font-semibold">{dayText(modal.dates.term_ends_on, locale)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">{t("resumesOn")}</dt>
                <dd className="mt-0.5 font-semibold">{dayText(modal.dates.resumes_on, locale)}</dd>
              </div>
            </dl>
            {modal.counts.group_lessons + modal.counts.sessions === 0 ? (
              <p className="text-muted-foreground text-sm">{t("confirm.none")}</p>
            ) : (
              <div className="space-y-1 text-sm">
                <p>{t("confirm.willCancel", { count: modal.counts.group_lessons + modal.counts.sessions })}</p>
                <ul className="text-muted-foreground list-inside list-disc">
                  <li>{t("confirm.groups", { count: modal.counts.group_lessons })}</li>
                  <li>{t("confirm.sessions", { count: modal.counts.sessions })}</li>
                </ul>
              </div>
            )}
            {modal.counts.groups_ending > 0 && <GroupsEndingNote count={modal.counts.groups_ending} />}
            <p className="text-muted-foreground text-xs">{t("confirm.moneyNote")}</p>
            <div className="flex justify-end gap-2 border-t pt-4">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setModal({ kind: "edit" })}>
                {t("back")}
              </Button>
              <Button
                type="button"
                disabled={busy}
                data-testid="term-break-confirm-submit"
                onClick={() =>
                  void run(async () => {
                    const res = await setTermBreak(modal.dates);
                    return t("saved", { count: res.cancelled.group_lessons + res.cancelled.sessions });
                  })
                }
              >
                {t("confirm.submit")}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={modal.kind === "remove"} onClose={() => setModal({ kind: "closed" })} title={t("remove.title")} description={t("remove.hint")}>
        {modal.kind === "remove" && (
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setModal({ kind: "closed" })}>
              {t("cancel")}
            </Button>
            <Button
              type="button"
              disabled={busy}
              data-testid="term-break-remove-submit"
              onClick={() =>
                void run(async () => {
                  const res = await removeTermBreak();
                  return t("remove.done", { count: res.restored.group_lessons + res.restored.sessions });
                })
              }
            >
              {t("remove.confirm")}
            </Button>
          </div>
        )}
      </Modal>
    </SectionCard>
  );
}

/** Groups that carry an end date of their own before the resume day stop there. */
function GroupsEndingNote({ count }: { count: number }) {
  const t = useTranslations("termBreak");
  return (
    <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="term-break-groups-ending">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{t("groupsEnding", { count })}</span>
    </p>
  );
}

function TermBreakForm({
  initial,
  busy,
  onCancel,
  onSubmit,
}: {
  initial: TermBreak | null;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (dates: TermBreakDates) => void;
}) {
  const t = useTranslations("termBreak");
  const [ends, setEnds] = useState(initial?.term_ends_on ?? "");
  const [resumes, setResumes] = useState(initial?.resumes_on ?? "");

  // At least one closed day between the two: work resumes two days after the term ends, or later.
  const earliestResume = ends !== "" ? dayAfter(ends, 2) : undefined;
  const valid = ends !== "" && resumes !== "" && earliestResume !== undefined && resumes >= earliestResume;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">{t("termEndsOn")}</span>
          <input className={fieldClass} type="date" value={ends} onChange={(e) => setEnds(e.target.value)} data-testid="term-break-ends" />
          <span className="text-muted-foreground block text-xs">{t("termEndsHint")}</span>
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">{t("resumesOn")}</span>
          <input className={fieldClass} type="date" value={resumes} min={earliestResume} onChange={(e) => setResumes(e.target.value)} data-testid="term-break-resumes" />
          <span className="text-muted-foreground block text-xs">{t("resumesHint")}</span>
        </label>
      </div>
      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
        <Button type="button" disabled={busy || !valid} onClick={() => onSubmit({ term_ends_on: ends, resumes_on: resumes })} data-testid="term-break-next">
          {t("next")}
        </Button>
      </div>
    </div>
  );
}
