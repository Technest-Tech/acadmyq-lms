"use client";

import { Check, Eye, Loader2, Play, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { runWatchNow, updateDesk, type DesksHome, type DeskState, type DeskWatchState } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import { inputClass, useDeskError, useSince } from "./shared";

type Draft = { every_minutes: number; instructions: string };

const draftOf = (w: DeskWatchState): Draft => ({ every_minutes: w.every_minutes, instructions: w.instructions });

/** What the caller keys the block by: a save starts the form afresh, a new look does not. */
export const watchKey = (w: DeskWatchState): string => JSON.stringify([w.enabled, draftOf(w)]);

/**
 * مراجعة المحادثات, on every desk: Claude reading the conversations of the desk's read-only
 * numbers and noting for the owner what he would want to know. It only reads and notes. Here: the
 * switch, how often, and the owner's own list of what to note; the notes themselves are in
 * «عين المدير» at the top of the page.
 */
export function DeskWatchBlock({ desk, home, onChanged }: { desk: DeskState; home: DesksHome; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("whatsappDesks");
  const toast = useToast();
  const errorText = useDeskError();
  const since = useSince();

  const saved = desk.watch;
  const [draft, setDraft] = useState<Draft>(() => draftOf(saved));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(saved));
  const hasReaders = home.numbers.some((n) => n.kind === "READ" && n.desk === desk.desk);
  const nobodyHears = !desk.targets.some((x) => x.is_active && x.notices.includes("WATCH"));

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  }

  const put = (enabled: boolean, next: Draft) =>
    updateDesk(desk.desk, {
      send_line_id: desk.send_line_id,
      // The list travels only when it was edited.
      watch: { enabled, every_minutes: next.every_minutes, ...(next.instructions !== saved.instructions ? { instructions: next.instructions } : {}) },
    });

  const toggle = (on: boolean) =>
    run("options", async () => {
      await put(on, draftOf(saved));
      await onChanged();
      toast.success(t(on ? "watch.switchedOn" : "watch.switchedOff"));
    });

  const save = () =>
    run("options", async () => {
      await put(saved.enabled, draft);
      await onChanged();
      toast.success(t("watch.saved"));
    });

  const reviewNow = () =>
    run("run", async () => {
      await runWatchNow(desk.desk);
      await onChanged();
      toast.success(t("watch.runAsked"));
    });

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label={t("watch.title")} data-testid={`desk-watch-${desk.desk}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Eye className="size-4" aria-hidden />
            {t("watch.title")}
          </h4>
          <p className="text-muted-foreground mt-0.5 text-xs">{t("watch.hint")}</p>
        </div>
        <Switch
          checked={saved.enabled}
          disabled={busy !== ""}
          onChange={(e) => void toggle(e.target.checked)}
          aria-label={t("watch.title")}
          data-testid={`desk-watch-enabled-${desk.desk}`}
        />
      </div>

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

      {saved.enabled && (
        <>
          {!hasReaders && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid={`desk-watch-no-readers-${desk.desk}`}>
              {t("watch.noReaders")}
            </p>
          )}

          <label className="block space-y-1.5 sm:max-w-xs">
            <span className="text-xs font-medium">{t("watch.every")}</span>
            <select
              className={inputClass}
              value={draft.every_minutes}
              disabled={busy !== ""}
              onChange={(e) => setDraft((d) => ({ ...d, every_minutes: Number(e.target.value) }))}
              data-testid={`desk-watch-every-${desk.desk}`}
            >
              {saved.every_choices.map((n) => (
                <option key={n} value={n}>
                  {t("since.hours", { n: n / 60 })}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={`desk-watch-instructions-${desk.desk}`} className="text-xs font-medium">
                {t("watch.instructions")}
              </label>
              {draft.instructions.trim() !== saved.default_instructions.trim() && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== ""}
                  onClick={() => setDraft((d) => ({ ...d, instructions: saved.default_instructions }))}
                  data-testid={`desk-watch-default-${desk.desk}`}
                >
                  <RotateCcw className="size-3.5" aria-hidden />
                  {t("watch.restoreDefault")}
                </Button>
              )}
            </div>
            <textarea
              id={`desk-watch-instructions-${desk.desk}`}
              className={cn(inputClass, "min-h-48 leading-7")}
              value={draft.instructions}
              maxLength={6000}
              disabled={busy !== ""}
              onChange={(e) => setDraft((d) => ({ ...d, instructions: e.target.value }))}
              data-testid={`desk-watch-instructions-${desk.desk}`}
            />
            <p className="text-muted-foreground text-xs">{t("watch.instructionsHint")}</p>
          </div>

          {nobodyHears && <p className="text-muted-foreground text-xs">{t("watch.nobodyHears")}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy !== "" || !dirty} onClick={() => void save()} data-testid={`desk-watch-save-${desk.desk}`}>
              {busy === "options" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
              {t("save")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== "" || dirty || saved.run_requested}
              onClick={() => void reviewNow()}
              data-testid={`desk-watch-run-${desk.desk}`}
            >
              {busy === "run" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
              {t("watch.runNow")}
            </Button>
            {saved.run_requested && <span className="text-muted-foreground text-xs">{t("watch.runWaiting")}</span>}
          </div>

          <p className="text-muted-foreground text-xs" data-testid={`desk-watch-last-${desk.desk}`}>
            {saved.last_run === null || saved.last_run.at === null
              ? t("watch.neverRan")
              : t(`watch.lastRun.${saved.last_run.status}`, {
                  time: since(saved.last_run.at),
                  chats: saved.last_run.chats,
                  findings: saved.last_run.findings,
                })}
          </p>
        </>
      )}
    </section>
  );
}
