"use client";

import { Bot, Check, Loader2, Play, RotateCcw, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import {
  decideAgentProposal,
  runAgentNow,
  updateDesk,
  type AgentAction,
  type AgentMode,
  type AgentOptions,
  type DeskState,
  type DeskAgentState,
} from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import { inputClass, useDeskError, useSince } from "./shared";

const RECENT = 8;

type Draft = Omit<AgentOptions, "enabled" | "instructions"> & { instructions: string };

const draftOf = (a: DeskAgentState): Draft => ({
  mode: a.mode,
  acts: a.acts,
  every_minutes: a.every_minutes,
  group_id: a.group_id,
  per_day: a.per_day,
  per_person_daily: a.per_person_daily,
  instructions: a.instructions,
});

/** What the caller keys the block by: a save starts the form afresh, a new log line does not. */
export const agentKey = (a: DeskAgentState): string => JSON.stringify([a.enabled, draftOf(a)]);

const STATUS_TONE: Partial<Record<AgentAction["status"], string>> = {
  DRY: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  PENDING: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  APPROVED: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  FAILED: "bg-destructive/10 text-destructive",
  REFUSED: "bg-destructive/10 text-destructive",
};

/**
 * مساعد المبيعات, on the sales desk: Claude following the team up from the owner's instructions,
 * written in his own words. It talks to the team on their group and keeps the leads' follow-ups
 * in order; closing a lead, handing it over and booking a trial wait for a person's yes. Here:
 * the switch, trial run or live, its limits, the instructions, what waits for a yes, and
 * everything it did with its reason.
 */
export function SalesAgentBlock({ desk, onChanged }: { desk: DeskState; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("whatsappDesks");
  const toast = useToast();
  const errorText = useDeskError();
  const since = useSince();

  const saved = desk.agent as DeskAgentState;
  const [draft, setDraft] = useState<Draft>(() => draftOf(saved));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);

  const groups = desk.targets.filter((x) => x.type === "group");
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(saved));
  const numbersOk =
    Number.isInteger(draft.per_day) && draft.per_day >= 1 && draft.per_day <= 100 &&
    Number.isInteger(draft.per_person_daily) && draft.per_person_daily >= 1 && draft.per_person_daily <= 30;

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

  const put = (enabled: boolean, next: Draft) => {
    const { instructions, ...rest } = next;
    return updateDesk(desk.desk, {
      send_line_id: desk.send_line_id,
      // The instructions travel only when they were edited.
      agent: { enabled, ...rest, ...(instructions !== saved.instructions ? { instructions } : {}) },
    });
  };

  const toggle = (on: boolean) =>
    run("options", async () => {
      await put(on, draftOf(saved));
      await onChanged();
      toast.success(t(on ? "agent.switchedOn" : "agent.switchedOff"));
    });

  const save = () =>
    run("options", async () => {
      await put(saved.enabled, draft);
      await onChanged();
      toast.success(t("agent.saved"));
    });

  const lookNow = () =>
    run("run", async () => {
      await runAgentNow(desk.desk);
      await onChanged();
      toast.success(t("agent.runAsked"));
    });

  const decide = (action: AgentAction, approve: boolean) =>
    run(action.id, async () => {
      await decideAgentProposal(action.id, approve);
      await onChanged();
      toast.success(t(approve ? "agent.approved" : "agent.declined"));
    });

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const names = (a: AgentAction) => a.leads.map((l) => l.name ?? t("agent.unnamed")).join("، ");
  const when = (due: string) => due.replace("T", " ");

  const body = (a: AgentAction) => (
    <>
      <p className="text-sm">
        <span className="font-semibold">{a.kind === "PROPOSE" && a.proposal ? t(`agent.proposal.${a.proposal}`) : t(`agent.kind.${a.kind}`)}</span>
        {a.leads.length > 0 && <span className="text-muted-foreground"> · {names(a)}</span>}
        {a.result && <span className="text-muted-foreground"> · {t(`agent.result.${a.result}`)}</span>}
        {a.due && (
          <span className="text-muted-foreground">
            {" · "}
            {t("agent.due")} <bdi dir="ltr">{when(a.due)}</bdi>
          </span>
        )}
      </p>
      {a.text && <p className="text-sm whitespace-pre-line">{a.text}</p>}
      {a.reason && <p className="text-muted-foreground text-xs">{t("agent.why", { reason: a.reason })}</p>}
    </>
  );

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label={t("agent.title")} data-testid="desk-agent">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Bot className="size-4" aria-hidden />
            {t("agent.title")}
          </h4>
          <p className="text-muted-foreground mt-0.5 text-xs">{t("agent.hint")}</p>
        </div>
        <Switch
          checked={saved.enabled}
          disabled={busy !== ""}
          onChange={(e) => void toggle(e.target.checked)}
          aria-label={t("agent.title")}
          data-testid="desk-agent-enabled"
        />
      </div>

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

      {saved.enabled && (
        <>
          {saved.blocked && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="desk-agent-blocked">
              {t(`agent.blocked.${saved.blocked}`)}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">{t("agent.mode.label")}</span>
              <select
                className={inputClass}
                value={draft.mode}
                disabled={busy !== ""}
                onChange={(e) => set("mode", e.target.value as AgentMode)}
                data-testid="desk-agent-mode"
              >
                <option value="DRY">{t("agent.mode.DRY")}</option>
                <option value="LIVE">{t("agent.mode.LIVE")}</option>
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">{t("agent.group")}</span>
              <select
                className={inputClass}
                value={draft.group_id ?? ""}
                disabled={busy !== ""}
                onChange={(e) => set("group_id", e.target.value || null)}
                data-testid="desk-agent-group"
              >
                <option value="">{t("agent.noGroup")}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label ?? g.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">{t("agent.every")}</span>
              <select
                className={inputClass}
                value={draft.every_minutes}
                disabled={busy !== ""}
                onChange={(e) => set("every_minutes", Number(e.target.value))}
                data-testid="desk-agent-every"
              >
                {saved.every_choices.map((n) => (
                  <option key={n} value={n}>
                    {n >= 60 ? t("since.hours", { n: n / 60 }) : t("since.minutes", { n })}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium">{t("agent.perDay")}</span>
                <input
                  className={inputClass}
                  type="number"
                  min={1}
                  max={100}
                  dir="ltr"
                  value={Number.isNaN(draft.per_day) ? "" : draft.per_day}
                  disabled={busy !== ""}
                  onChange={(e) => set("per_day", e.target.valueAsNumber)}
                  data-testid="desk-agent-per-day"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium">{t("agent.perPerson")}</span>
                <input
                  className={inputClass}
                  type="number"
                  min={1}
                  max={30}
                  dir="ltr"
                  value={Number.isNaN(draft.per_person_daily) ? "" : draft.per_person_daily}
                  disabled={busy !== ""}
                  onChange={(e) => set("per_person_daily", e.target.valueAsNumber)}
                  data-testid="desk-agent-per-person"
                />
              </label>
            </div>
          </div>
          <p className="text-muted-foreground text-xs">{t(draft.mode === "DRY" ? "agent.mode.dryHint" : "agent.mode.liveHint")}</p>
          {groups.length === 0 && <p className="text-xs text-amber-700 dark:text-amber-400">{t("agent.addGroupFirst")}</p>}

          <label className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-sm font-medium">{t("agent.acts")}</span>
              <span className="text-muted-foreground block text-xs">{t("agent.actsHint")}</span>
            </span>
            <Switch
              checked={draft.acts}
              disabled={busy !== ""}
              onChange={(e) => set("acts", e.target.checked)}
              aria-label={t("agent.acts")}
              data-testid="desk-agent-acts"
            />
          </label>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="desk-agent-instructions" className="text-xs font-medium">
                {t("agent.instructions")}
              </label>
              {draft.instructions.trim() !== saved.default_instructions.trim() && (
                <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => set("instructions", saved.default_instructions)} data-testid="desk-agent-default">
                  <RotateCcw className="size-3.5" aria-hidden />
                  {t("agent.restoreDefault")}
                </Button>
              )}
            </div>
            <textarea
              id="desk-agent-instructions"
              className={cn(inputClass, "min-h-56 leading-7")}
              value={draft.instructions}
              maxLength={6000}
              disabled={busy !== ""}
              onChange={(e) => set("instructions", e.target.value)}
              data-testid="desk-agent-instructions"
            />
            <p className="text-muted-foreground text-xs">{t("agent.instructionsHint")}</p>
          </div>

          <p className="text-muted-foreground text-xs">{t("agent.never")}</p>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy !== "" || !dirty || !numbersOk} onClick={() => void save()} data-testid="desk-agent-save">
              {busy === "options" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
              {t("save")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== "" || dirty || saved.blocked !== null || saved.run_requested}
              onClick={() => void lookNow()}
              data-testid="desk-agent-run"
            >
              {busy === "run" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
              {t("agent.runNow")}
            </Button>
            {saved.run_requested && <span className="text-muted-foreground text-xs">{t("agent.runWaiting")}</span>}
          </div>

          <p className="text-muted-foreground text-xs" data-testid="desk-agent-last">
            {saved.last_run === null || saved.last_run.at === null
              ? t("agent.neverRan")
              : t(`agent.lastRun.${saved.last_run.status}`, { time: since(saved.last_run.at) })}
            {saved.last_run?.summary && ` — ${saved.last_run.summary}`}
          </p>
        </>
      )}

      {saved.proposals.length > 0 && (
        <div className="space-y-2">
          <h5 className="text-sm font-semibold">{t("agent.proposalsTitle", { n: saved.proposals.length })}</h5>
          <ul className="space-y-2">
            {saved.proposals.map((p) => (
              <li key={p.id} className="space-y-2 rounded-xl border p-3" data-testid={`desk-agent-proposal-${p.id}`}>
                {body(p)}
                {!(p.ready ?? p.proposal !== "TRIAL") && <p className="text-xs text-amber-700 dark:text-amber-400">{t("agent.trialFromPage")}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  {(p.ready ?? p.proposal !== "TRIAL") && (
                    <Button size="sm" disabled={busy !== ""} onClick={() => void decide(p, true)} data-testid={`desk-agent-approve-${p.id}`}>
                      {busy === p.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
                      {t("agent.approve")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => void decide(p, false)} data-testid={`desk-agent-decline-${p.id}`}>
                    <X className="size-3.5" aria-hidden />
                    {t("agent.decline")}
                  </Button>
                  {p.at && <span className="text-muted-foreground text-xs">{t("waiting.since", { time: since(p.at) })}</span>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(saved.enabled || saved.log.length > 0) && (
        <div className="space-y-2" data-testid="desk-agent-log">
          <h5 className="text-sm font-semibold">{t("agent.logTitle")}</h5>
          {saved.log.length === 0 ? (
            <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs">{t("agent.logEmpty")}</p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {(all ? saved.log : saved.log.slice(0, RECENT)).map((a) => (
                <li key={a.id} className="space-y-1 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {a.status !== "DONE" ? (
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_TONE[a.status] ?? "bg-muted text-muted-foreground")}>
                        {t(`agent.status.${a.status}`)}
                      </span>
                    ) : (
                      <span />
                    )}
                    <span className="text-muted-foreground text-xs">{a.at && t("waiting.since", { time: since(a.at) })}</span>
                  </div>
                  {body(a)}
                </li>
              ))}
            </ul>
          )}
          {!all && saved.log.length > RECENT && (
            <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
              {t("agent.showAll", { n: saved.log.length })}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
