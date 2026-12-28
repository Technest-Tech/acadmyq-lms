"use client";

import { Target } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { setOwnerFeature, type Closure } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import { useDeskError, useSince } from "./shared";

/**
 * المتابعة لحد الإغلاق, for the owner alone: what is still open and how far up the steps it
 * went, the week's figures each with what it is out of, the requests to put a record right
 * that nobody has yet, the coaching given on the group, and a switch for every piece of it.
 * The server sends it for his academy only; everywhere else there is nothing to show.
 */
export function ClosureFollow({ closure, onChange }: { closure: Closure; onChange: (next: Closure) => void }) {
  const t = useTranslations("whatsappDesks.closure");
  const format = useFormatter();
  const since = useSince();
  const errorText = useDeskError();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const day = (iso: string) => format.dateTime(new Date(iso), { day: "numeric", month: "short" });
  const w = closure.week;

  const flip = async (name: string, on: boolean) => {
    setBusy(name);
    setError("");
    try {
      onChange((await setOwnerFeature(name, on)).closure);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const tile = (key: string, value: string, of?: string, warn = false) => (
    <div key={key} className="bg-background rounded-xl border p-3" data-testid={`closure-${key}`}>
      <p className="text-muted-foreground text-xs">{t(`tiles.${key}`)}</p>
      <p className={cn("mt-1 text-lg font-semibold tabular-nums", warn && "text-amber-700 dark:text-amber-400")}>
        {value}
        {of !== undefined && <span className="text-muted-foreground ms-1 text-xs font-normal">{of}</span>}
      </p>
    </div>
  );
  const outOf = (n: number) => t("outOf", { n });

  return (
    <div className="space-y-4" data-testid="closure-follow">
      <div>
        <h4 className="flex items-center gap-2 text-sm font-semibold">
          <Target className="size-4" aria-hidden />
          {t("title")}
        </h4>
        <p className="text-muted-foreground mt-0.5 text-xs">
          {closure.since === null
            ? t("lastWeek")
            : t(closure.week_done ? "weekDone" : "weekRunning", { from: day(closure.from), to: day(closure.to) })}
        </p>
      </div>

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {tile("closedSeen", String(w.closed_seen), outOf(w.raised))}
        {tile("closedWord", String(w.closed_word), outOf(w.raised))}
        {tile("letGo", String(w.let_go), outOf(w.raised), w.let_go > 0)}
        {tile("open", String(w.open), outOf(w.raised))}
        {tile("median", w.median_minutes === null ? "—" : t("minutes", { n: w.median_minutes }))}
        {tile("said", String(w.said_total), t("saidSplit", { first: w.said.FIRST, ask: w.said.ASK, still: w.said.STILL + w.said.REMINDER }))}
        {tile("repeats", String(w.repeats), outOf(w.said_total), w.repeats > 0)}
        {tile("wrongNotes", String(w.notes.wrong), outOf(w.notes.total), w.notes.wrong > 0)}
        {tile("late", w.late.shown_24h === null ? "—" : String(w.late.shown_24h), outOf(w.late.due))}
        {tile("coaching", String(w.coaching.total))}
        {tile("cost", `$${w.cost.usd.toFixed(2)}`, w.cost.per_closed_usd === null ? undefined : t("perClosed", { usd: w.cost.per_closed_usd.toFixed(2) }))}
        {tile("planCalls", String(w.cost.plan_calls), outOf(w.cost.calls))}
      </div>

      <div className="space-y-2">
        <h5 className="text-sm font-semibold">{t("openTitle", { n: closure.open.length })}</h5>
        {closure.open.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs">{t("openEmpty")}</p>
        ) : (
          <ul className="space-y-2">
            {closure.open.map((m) => (
              <li key={m.id} className="rounded-xl border p-3 text-sm" data-testid={`closure-open-${m.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{m.who || t("noName")}</span>
                  <span className="bg-muted rounded-full px-2 py-0.5 text-xs font-medium">{t(`kind.${m.kind}`)}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-medium",
                      m.step === "LISTED" || m.step === "OWNER" ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                    )}
                  >
                    {t(`step.${m.step}`, { n: m.reminders })}
                  </span>
                  {m.raised_at && <span className="text-muted-foreground ms-auto text-xs">{since(m.raised_at)}</span>}
                </div>
                <p className="text-muted-foreground mt-1 text-xs">
                  {t(`stuck.${m.stuck}`)}
                  {m.note && ` · ${m.note}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {closure.settle.length > 0 && (
        <div className="space-y-2">
          <h5 className="text-sm font-semibold">{t("settleTitle", { n: closure.settle.length })}</h5>
          <ul className="space-y-2">
            {closure.settle.map((s) => (
              <li key={s.id} className="rounded-xl border p-3 text-sm" data-testid={`closure-settle-${s.id}`}>
                <p className="font-semibold">{s.who || t("noName")}</p>
                <p className="mt-1 text-xs whitespace-pre-line" dir="auto">
                  {s.text}
                </p>
                {s.at && <p className="text-muted-foreground mt-1 text-xs">{since(s.at)}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {closure.coaching.length > 0 && (
        <details className="rounded-xl border p-3" data-testid="closure-coaching-log">
          <summary className="cursor-pointer text-sm font-semibold select-none">{t("coachingTitle", { n: closure.coaching.length })}</summary>
          <p className="text-muted-foreground mt-1 text-xs">{t("coachingHint")}</p>
          <ul className="mt-2 space-y-2">
            {closure.coaching.map((c) => (
              <li key={c.id} className="bg-muted/40 rounded-lg p-2 text-xs">
                <p className="font-medium">
                  {t(`skill.${c.skill}`)} · {c.to.length > 0 ? c.to.join("، ") : t("wholeTeam")}
                  {c.at && <span className="text-muted-foreground font-normal"> · {since(c.at)}</span>}
                </p>
                <p className="mt-1 whitespace-pre-line" dir="auto">
                  {c.text}
                </p>
                {c.evidence && (
                  <p className="text-muted-foreground mt-1" dir="auto">
                    {t("coachingEvidence", { text: c.evidence })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="space-y-2">
        <h5 className="text-sm font-semibold">{t("switchesTitle")}</h5>
        <p className="text-muted-foreground text-xs">{t("switchesHint")}</p>
        <ul className="divide-y rounded-xl border">
          {closure.features.map((f) => (
            <li key={f.name} className="flex items-start justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{t(`feature.${f.name}.title`)}</p>
                <p className="text-muted-foreground text-xs">{t(`feature.${f.name}.hint`)}</p>
                {f.locked && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t("locked")}</p>}
              </div>
              <Switch
                checked={f.on}
                disabled={busy !== "" || f.locked}
                onChange={(e) => void flip(f.name, e.target.checked)}
                aria-label={t(`feature.${f.name}.title`)}
                data-testid={`closure-switch-${f.name}`}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
