"use client";

import { Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Field, fieldClass } from "@/components/admin/field";
import { StatusChip, type ChipTone } from "@/components/admin/status-chip";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import {
  formatUsdMicros,
  getClientAi,
  saveClientAi,
  type AiOnCap,
  type AssistantState,
  type ClientAi,
} from "@/lib/assistant-api";
import { cn } from "@/lib/utils";

const STATE_TONE: Record<AssistantState, ChipTone> = { ok: "good", saving: "warn", capped: "crit" };
const ON_CAP: readonly AiOnCap[] = ["downgrade", "stop"];
/** The API's ceiling on the ceiling: $1000 a month (ClientAiController). */
const MAX_CAP_DOLLARS = 1000;

/**
 * المساعد الذكي for one client, on its Features tab: which model answers it, the most it may cost
 * us in a month, and what the month has cost so far.
 *
 * Whether the client HAS the assistant is the `ai.assistant` switch on the Features card above;
 * this card is only how dear it is allowed to be. The money here is the platform's own cost at the
 * model's list price. The academy sees a percentage of its month and never an amount.
 */
export function ClientAiCard({ clientId, refreshKey = 0 }: { clientId: string; refreshKey?: number }) {
  const t = useTranslations("clients.detail.ai");
  const { can } = useAuth();
  const toast = useToast();

  const [state, setState] = useState<ClientAi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [model, setModel] = useState("");
  const [cap, setCap] = useState("");
  const [onCap, setOnCap] = useState<AiOnCap>("downgrade");
  const [saving, setSaving] = useState(false);

  const canManage = can("academy_billing.manage");

  const apply = useCallback((next: ClientAi) => {
    setState(next);
    setModel(next.settings.model);
    setCap(String(next.settings.cap_cents / 100));
    setOnCap(next.settings.on_cap);
  }, []);

  const load = useCallback(async () => {
    try {
      apply(await getClientAi(clientId));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }, [clientId, apply]);

  // `refreshKey` moves when the Features card flips a switch: the on/off chip here follows it.
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (error !== null || state === null) {
    return (
      <section className="bg-card rounded-xl p-5 shadow-sm ring-1 ring-foreground/[0.06]">
        <p className={cn("text-xs", error !== null ? "text-destructive" : "text-muted-foreground")}>
          {error ?? t("loading")}
        </p>
      </section>
    );
  }

  const dollars = Number(cap);
  const capValid = cap.trim() !== "" && Number.isFinite(dollars) && dollars >= 0 && dollars <= MAX_CAP_DOLLARS;
  const dirty =
    model !== state.settings.model ||
    onCap !== state.settings.on_cap ||
    (capValid && Math.round(dollars * 100) !== state.settings.cap_cents);

  const save = async () => {
    if (!capValid) return;
    setSaving(true);
    try {
      apply(await saveClientAi(clientId, { model, monthly_cap_cents: Math.round(dollars * 100), on_cap: onCap }));
      toast.success(t("saved"));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const { month } = state;
  const share = month.cap_micros > 0 ? Math.min(100, Math.round((month.spent_micros / month.cap_micros) * 100)) : 100;
  const labelOf = (id: string) => state.models.find((m) => m.id === id)?.label ?? id;

  return (
    <section
      className="bg-card space-y-5 rounded-xl p-5 shadow-sm ring-1 ring-foreground/[0.06]"
      data-testid="client-ai-card"
    >
      <div>
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold">
          <Sparkles className="text-muted-foreground size-4" aria-hidden />
          {t("title")}
          <StatusChip tone={state.enabled ? "good" : "neutral"} dot>
            {state.enabled ? t("statusOn") : t("statusOff")}
          </StatusChip>
        </h3>
        <p className="text-muted-foreground mt-1.5 text-xs">{t("subtitle")}</p>
        {!state.enabled && <p className="text-muted-foreground mt-1 text-xs">{t("offHint")}</p>}
      </div>

      {/* ── What this month has cost ──────────────────────────────────────── */}
      <div className="bg-muted/40 rounded-lg p-3.5" data-testid="client-ai-month">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-[0.7rem] font-semibold uppercase tracking-wide">
            {t("month", { label: month.label })}
          </p>
          <StatusChip tone={STATE_TONE[month.state]} dot>
            {t(`state.${month.state}`)}
          </StatusChip>
        </div>
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-muted-foreground text-xs">{t("spent")}</span>
          <bdi className="text-lg font-bold tabular-nums" data-testid="client-ai-spent">
            {formatUsdMicros(month.spent_micros)}
          </bdi>
          <span className="text-muted-foreground text-xs">
            {t("ofCap", { cap: formatUsdMicros(month.cap_micros) })}
          </span>
        </p>
        <div className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full">
          <div
            className={cn(
              "h-full rounded-full",
              month.state === "capped" ? "bg-destructive" : month.state === "saving" ? "bg-amber-500" : "bg-emerald-500",
            )}
            style={{ width: `${Math.max(share, 2)}%` }}
          />
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt className="text-muted-foreground">{t("questions")}</dt>
            <dd className="font-semibold tabular-nums">{month.questions}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("people")}</dt>
            <dd className="font-semibold tabular-nums">{month.people}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("answering")}</dt>
            <dd className="font-semibold">{labelOf(month.answering_model)}</dd>
          </div>
        </dl>
      </div>

      {/* ── How dear it may be ────────────────────────────────────────────── */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("model")} hint={t("modelHint")}>
          <select
            className={fieldClass}
            value={model}
            disabled={!canManage}
            onChange={(e) => setModel(e.target.value)}
            data-testid="client-ai-model"
          >
            {state.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} ({t("modelPrice", { input: `$${m.input}`, output: `$${m.output}` })})
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("cap")} hint={t("capHint")} error={capValid ? undefined : t("capInvalid")}>
          <input
            className={fieldClass}
            type="number"
            inputMode="decimal"
            min={0}
            max={MAX_CAP_DOLLARS}
            step="0.5"
            dir="ltr"
            value={cap}
            disabled={!canManage}
            onChange={(e) => setCap(e.target.value)}
            data-testid="client-ai-cap"
          />
        </Field>
      </div>

      <fieldset disabled={!canManage}>
        <legend className="mb-1.5 text-xs font-medium">{t("onCap")}</legend>
        <div className="space-y-1.5">
          {ON_CAP.map((choice) => (
            <label key={choice} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name={`ai-on-cap-${clientId}`}
                className="mt-1"
                checked={onCap === choice}
                onChange={() => setOnCap(choice)}
                data-testid={`client-ai-oncap-${choice}`}
              />
              <span>
                {choice === "downgrade"
                  ? t("onCapDowngrade", { percent: state.downgrade_at_percent })
                  : t("onCapStop")}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs">{t("costNote")}</p>
        {canManage && (
          <Button size="sm" disabled={saving || !dirty || !capValid} onClick={() => void save()} data-testid="client-ai-save">
            {t("save")}
          </Button>
        )}
      </div>
    </section>
  );
}
