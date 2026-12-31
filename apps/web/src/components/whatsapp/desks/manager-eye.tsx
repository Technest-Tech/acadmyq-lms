"use client";

import { Check, Eye, Loader2, RotateCcw, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { decideFinding, getWatch, type FindingSeverity, type FindingStatus, type WatchFinding, type WatchPage } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import { AutoFollow } from "./auto-follow";
import { ClosureFollow } from "./closure-follow";
import { inputClass, useDeskError, useSince } from "./shared";

const SEVERITY_TONE: Record<FindingSeverity, string> = {
  HIGH: "bg-destructive/10 text-destructive",
  MEDIUM: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  LOW: "bg-muted text-muted-foreground",
};

/**
 * عين المدير: what the review of the desks' conversations noted for the owner, each note with the
 * conversation's own lines it rests on and his word on it (dealt with, or not correct), and one
 * day's exact numbers on every read-only number. `version` bumps when the page reloads, so a
 * review switched on or asked for shows here too.
 */
export function ManagerEye({ version = 0 }: { version?: number }) {
  const t = useTranslations("whatsappDesks");
  const toast = useToast();
  const errorText = useDeskError();
  const since = useSince();

  const [page, setPage] = useState<WatchPage | null>(null);
  const [day, setDay] = useState<string | undefined>(undefined);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [showClosed, setShowClosed] = useState(false);

  const load = useCallback(async () => {
    try {
      setPage(await getWatch(day));
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }, [day, errorText]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const decide = async (finding: WatchFinding, status: FindingStatus) => {
    setBusy(finding.id);
    setError("");
    try {
      await decideFinding(finding.id, status);
      await load();
      toast.success(t(status === "DONE" ? "eye.markedDone" : status === "WRONG" ? "eye.markedWrong" : "eye.reopened"));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  if (page === null) {
    return error ? <AlertBanner variant="error" message={error} /> : null;
  }

  const minutes = (n: number | null) => (n === null ? "—" : t("eye.numbers.minutes", { n }));

  const note = (f: WatchFinding) => (
    <li key={f.id} className="space-y-2 rounded-xl border p-3" data-testid={`eye-finding-${f.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", SEVERITY_TONE[f.severity])}>{t(`eye.severity.${f.severity}`)}</span>
        <span className="bg-muted rounded-full px-2 py-0.5 text-xs font-medium">{t(`eye.kind.${f.kind}`)}</span>
        <span className="text-muted-foreground text-xs">{t(`desk.${f.desk}.title`)}</span>
        {f.status !== "OPEN" && <span className="text-muted-foreground text-xs">· {t(`eye.decided.${f.status}`)}</span>}
        {f.at && <span className="text-muted-foreground ms-auto text-xs">{t("waiting.since", { time: since(f.at) })}</span>}
      </div>
      <p className="text-sm font-semibold">{f.title}</p>
      <p className="text-muted-foreground text-xs">
        {t(`eye.source.${f.source}`)}: {f.contact}
        {f.user_name && ` · ${t("eye.owner", { name: f.user_name })}`}
        {f.line_name && ` · ${t("eye.onNumber", { name: f.line_name })}`}
      </p>
      {f.detail && <p className="text-sm whitespace-pre-line">{f.detail}</p>}
      {f.advice && <p className="text-sm font-medium">{t("eye.advice", { text: f.advice })}</p>}
      <details className="text-xs">
        <summary className="text-muted-foreground cursor-pointer select-none">{t("eye.evidence")}</summary>
        <p className="bg-muted/50 mt-1.5 rounded-lg p-2 leading-6 whitespace-pre-line" dir="auto">
          {f.evidence}
        </p>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        {f.status === "OPEN" ? (
          <>
            <Button size="sm" disabled={busy !== ""} onClick={() => void decide(f, "DONE")} data-testid={`eye-done-${f.id}`}>
              {busy === f.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
              {t("eye.done")}
            </Button>
            <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => void decide(f, "WRONG")} data-testid={`eye-wrong-${f.id}`}>
              <X className="size-3.5" aria-hidden />
              {t("eye.wrong")}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => void decide(f, "OPEN")} data-testid={`eye-reopen-${f.id}`}>
            <RotateCcw className="size-3.5" aria-hidden />
            {t("eye.reopen")}
          </Button>
        )}
      </div>
    </li>
  );

  return (
    <section className="bg-card space-y-4 rounded-2xl border p-4" aria-label={t("eye.title")} data-testid="manager-eye">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <Eye className="size-4" aria-hidden />
          {t("eye.title")}
        </h3>
        <p className="text-muted-foreground mt-0.5 text-sm">{t("eye.hint")}</p>
      </div>

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
      {page.on.length === 0 && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="eye-off">
          {t("eye.off")}
        </p>
      )}

      {page.closure && <ClosureFollow closure={page.closure} onChange={(closure) => setPage((p) => (p === null ? p : { ...p, closure }))} />}

      <AutoFollow />

      <div className="space-y-2">
        <h4 className="text-sm font-semibold">{t("eye.openTitle", { n: page.open_total })}</h4>
        {page.open.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs">{t("eye.empty")}</p>
        ) : (
          <>
            <ul className="space-y-2">{page.open.map(note)}</ul>
            {page.open_total > page.open.length && (
              <p className="text-muted-foreground text-xs">{t("eye.more", { shown: page.open.length, total: page.open_total })}</p>
            )}
            <p className="text-muted-foreground text-xs">{t("eye.wrongHint")}</p>
          </>
        )}
        {page.closed.length > 0 && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setShowClosed((v) => !v)} data-testid="eye-toggle-closed">
              {showClosed ? t("eye.hideClosed") : t("eye.showClosed", { n: page.closed.length })}
            </Button>
            {showClosed && <ul className="space-y-2 opacity-80">{page.closed.map(note)}</ul>}
          </>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-sm font-semibold">{t("eye.numbers.title")}</h4>
            <p className="text-muted-foreground text-xs">{t("eye.numbers.hint")}</p>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium">
            {t("eye.numbers.day")}
            <input
              type="date"
              className={cn(inputClass, "w-auto")}
              dir="ltr"
              value={page.day}
              max={page.today}
              onChange={(e) => setDay(e.target.value || undefined)}
              data-testid="eye-day"
            />
          </label>
        </div>
        {page.numbers.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs">{t("eye.numbers.empty")}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[40rem] text-sm" data-testid="eye-numbers">
              <thead className="bg-muted/50 text-muted-foreground text-xs">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.number")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.asks")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.answered")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.avg")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.worst")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.waiting")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.groups")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("eye.numbers.notes")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {page.numbers.map((n) => (
                  <tr key={n.line_id} data-testid={`eye-number-${n.line_id}`}>
                    <td className="px-3 py-2">
                      <span className="block font-medium">{n.user_name ?? n.name}</span>
                      <span className="text-muted-foreground block text-xs">
                        {t(`desk.${n.desk}.title`)}
                        {n.user_name && ` · ${n.name}`}
                      </span>
                    </td>
                    <td className="px-3 py-2 tabular-nums">{n.asks}</td>
                    <td className="px-3 py-2 tabular-nums">{n.answered}</td>
                    <td className="px-3 py-2 tabular-nums">{minutes(n.avg_minutes)}</td>
                    <td className="px-3 py-2 tabular-nums">{minutes(n.worst_minutes)}</td>
                    <td className={cn("px-3 py-2 tabular-nums", n.waiting_now > 0 && "font-semibold text-amber-700 dark:text-amber-400")}>{n.waiting_now}</td>
                    <td className="px-3 py-2 tabular-nums">{n.groups_waiting}</td>
                    <td className="px-3 py-2 tabular-nums">{n.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
