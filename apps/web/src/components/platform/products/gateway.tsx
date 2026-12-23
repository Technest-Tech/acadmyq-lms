"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { getGatewayHealth, getGatewaySettings, updateGatewaySettings, type GatewayHealth, type GatewaySettings } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { PfFormDialog, type PfField } from "../form-dialog";
import { PfDetail, PfEmpty, PfPanel, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";

/** Waits are kept in thousandths of a second and spoken of in seconds. */
const WAITS = ["minIntervalMs", "maxIntervalMs", "warmupMinIntervalMs", "warmupMaxIntervalMs"] as const;
const COUNTS = ["dailyCap", "warmupDays", "warmupDailyCap"] as const;
const ORDER = ["minIntervalMs", "maxIntervalMs", "dailyCap", "warmupDays", "warmupDailyCap", "warmupMinIntervalMs", "warmupMaxIntervalMs"] as const;
const isWait = (key: (typeof ORDER)[number]): key is (typeof WAITS)[number] => (WAITS as readonly string[]).includes(key);
const SESSIONS = ["connected", "connecting", "qr", "disconnected", "logged_out"] as const;

/** «البوابة وسرعة الإرسال»: whether the service every number sends through is up, and how fast it lets them send. */
export function Gateway() {
  const t = useTranslations("platform.products.gateway");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const toast = useToast();
  const { now } = usePlatformData();
  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [settings, setSettings] = useState<GatewaySettings | null>(null);
  const [asked, setAsked] = useState(false);
  const [editing, setEditing] = useState(false);
  const n = (value: number) => formatNumber(value, locale);

  const read = useCallback(async () => {
    const [up, pace] = await Promise.allSettled([getGatewayHealth(), getGatewaySettings()]);
    setHealth(up.status === "fulfilled" ? up.value : { ok: false, up: false });
    if (pace.status === "fulfilled" && pace.value.settings) setSettings(pace.value.settings);
    setAsked(true);
  }, []);
  useEffect(() => {
    void read();
  }, [read, now]);

  const range = (from: number, to: number) => t("between", { from: n(from / 1000), to: n(to / 1000) });

  return (
    <div className="pf-two" data-testid="gateway">
      <PfPanel title={t("title")}>
        <div className="pf-pad">
          <PfDetail label={t("state")} hint={health !== null && !health.up ? t("downHint") : undefined}>
            {health === null ? tPanel("loading") : <PfTag tone={health.up ? "green" : "red"}>{t(health.up ? "up" : "down")}</PfTag>}
          </PfDetail>
          <PfDetail label={t("uptime")}>{health?.up && health.uptime !== undefined ? <Uptime seconds={health.uptime} /> : "—"}</PfDetail>
          {SESSIONS.map((key) => (
            <PfDetail key={key} label={t(`sessions.${key}`)}>
              {health?.sessions ? n(health.sessions[key]) : "—"}
            </PfDetail>
          ))}
          <PfDetail label={t("sessions.total")}>{health?.sessions ? n(health.sessions.total) : "—"}</PfDetail>
        </div>
      </PfPanel>
      <PfPanel
        title={t("pace")}
        action={
          <button type="button" className="pf-btn" disabled={settings === null} onClick={() => setEditing(true)} data-testid="gateway-edit">
            {t("edit")}
          </button>
        }
      >
        {settings === null ? (
          <PfEmpty title={asked ? t("unread") : tPanel("loading")} />
        ) : (
          <div className="pf-pad">
            <PfDetail label={t("wait")} hint={t("waitHint")}>
              {range(settings.minIntervalMs, settings.maxIntervalMs)}
            </PfDetail>
            <PfDetail label={t("field.dailyCap")}>{n(settings.dailyCap)}</PfDetail>
            <div className="pf-group">{t("warmup")}</div>
            <PfDetail label={t("field.warmupDays")} hint={t("warmupHint")}>
              {n(settings.warmupDays)}
            </PfDetail>
            <PfDetail label={t("field.warmupDailyCap")}>{n(settings.warmupDailyCap)}</PfDetail>
            <PfDetail label={t("wait")}>{range(settings.warmupMinIntervalMs, settings.warmupMaxIntervalMs)}</PfDetail>
          </div>
        )}
      </PfPanel>
      {editing && settings !== null && (
        <PfFormDialog
          title={t("editTitle")}
          explain={t("editExplain")}
          fields={ORDER.map((key): PfField => ({ name: key, label: t(`field.${key}`), type: "number", min: 0, value: String(isWait(key) ? settings[key] / 1000 : settings[key]) }))}
          submit={t("save")}
          onClose={() => setEditing(false)}
          onSubmit={async (values) => {
            const next = Object.fromEntries(ORDER.map((key) => [key, Math.round(Number(values[key]) * (isWait(key) ? 1000 : 1))])) as unknown as GatewaySettings;
            if (ORDER.some((key) => !Number.isFinite(next[key]) || next[key] < 0) || COUNTS.some((key) => key !== "warmupDays" && next[key] < 1)) throw new Error(t("wrong"));
            if (next.maxIntervalMs < next.minIntervalMs || next.warmupMaxIntervalMs < next.warmupMinIntervalMs) throw new Error(t("wrongRange"));
            const answer = await updateGatewaySettings(next);
            if (!answer.ok) throw new Error(t("notSaved"));
            setSettings(answer.settings ?? next);
            toast.success(t("saved"));
          }}
          data-testid="gateway-form"
        />
      )}
    </div>
  );
}

function Uptime({ seconds }: { seconds: number }) {
  const t = useTranslations("platform.products.gateway");
  const locale = useLocale();
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const n = (value: number) => formatNumber(value, locale);
  return <>{days > 0 ? t("daysHours", { days: n(days), hours: n(hours) }) : t("hoursMinutes", { hours: n(hours), minutes: n(minutes) })}</>;
}
