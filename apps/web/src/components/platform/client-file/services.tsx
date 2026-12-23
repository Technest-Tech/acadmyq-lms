"use client";

import { SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ManageModal } from "@/components/clients/whatsapp-manage-modal";
import { useAuth } from "@/components/auth-provider";
import { ClientAiCard } from "@/components/clients/client-ai-card";
import { ClientDomainsCard } from "@/components/clients/client-domains-card";
import {
  clientTabHref,
  clientViewHref,
  decodeOverrides,
  displayHost,
  moduleSlots,
  peopleLimits,
  subdomainUrl,
  type ClientView,
} from "@/components/clients/client-summary";
import { ClientWhatsappGroupsCard } from "@/components/clients/whatsapp-groups-card";
import { ClientXpayCard } from "@/components/clients/client-xpay-card";
import { useToast } from "@/components/ui/toast";
import {
  activateClientModule,
  CLIENT_TYPE_MODULES,
  enableClientModule,
  endClientModule,
  extendClientModuleTrial,
  getAutomationOverview,
  getClientDomains,
  getClientXpay,
  getPlatformSettings,
  pauseClientModule,
  setLmsLimits,
  setLmsSales,
  updateAcademyAutomation,
  type AutomationOverviewRow,
  type ClientDomains,
  type LmsLimits,
  type ModuleCode,
  type ModuleSubscription,
  type XpaySettings,
} from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { daysUntil } from "@/lib/time";
import { PfFormDialog, type PfField } from "../form-dialog";
import { PfBack, PfDetail, PfDialog, PfMeter, PfPanel, PfTag, type Tone } from "../parts";
import { usePlatformData } from "../platform-data";
import { useSubscriptionActions } from "../subscription-actions";
import { useClientFile } from "./context";
import { FeaturesPanel } from "./features";
import { ProfileDialog } from "./profile-dialog";

/** «الخدمات والربط»: what it holds and its limits, what it is connected to, and its features. */
export function ServicesTab({ view }: { view: ClientView | null }) {
  const t = useTranslations("platform.file");
  const { id, data, courses } = useClientFile();
  const type = data.client.client_type;

  if (view !== null) {
    return (
      <div className="pf-pile" data-testid={`view-${view}`}>
        <PfBack href={clientTabHref(id, "services")}>{t("tab.services")}</PfBack>
        {view === "groups" && <ClientWhatsappGroupsCard clientId={id} />}
        {view === "gateway" && <ClientXpayCard clientId={id} />}
        {view === "domains" && <ClientDomainsCard clientId={id} />}
      </div>
    );
  }

  return (
    <div className="pf-two" data-testid="client-services">
      <div className="pf-pile">
        <ServicesPanel />
        {type === "MANAGEMENT" && <ManagementPanel />}
        {/* How dear the assistant may be for this client; whether it has it is a switch in the features beside.
            Keyed by the stored switches, so it reads again once one of them is saved. */}
        {type === "MANAGEMENT" && (
          <ClientAiCard
            key={JSON.stringify(data.modules.find((m) => m.module === "MANAGEMENT")?.overrides ?? null)}
            clientId={id}
          />
        )}
        {courses !== null && <UsagePanel />}
        {data.modules.some((m) => m.module === "WHATSAPP") && <WhatsappPanel />}
        {type !== "WHATSAPP" && <AddressPanel />}
      </div>
      <FeaturesPanel />
    </div>
  );
}

type ServiceDialog = { module: ModuleCode; kind: "enable" | "extend" | "activate" | "more" };

/**
 * One line per service the client may hold, and the only place one is turned on, extended, paused or taken
 * away. What the client pays for it is its agreement, in the next tab.
 */
function ServicesPanel() {
  const t = useTranslations("platform.file");
  const tService = useTranslations("platform.clients.service");
  const tHint = useTranslations("clients.detail.moduleHint");
  const { can } = useAuth();
  const toast = useToast();
  const { id, data, account, subscriber, reload } = useClientFile();
  const { start, dialogs } = useSubscriptionActions(reload);
  const state = useServiceState();
  const [dialog, setDialog] = useState<ServiceDialog | null>(null);
  const [busy, setBusy] = useState<ModuleCode | null>(null);
  const manages = can("academy_billing.manage");
  const held = new Map(data.modules.map((m) => [m.module, m]));
  const close = () => setDialog(null);

  const resume = async (module: ModuleCode) => {
    setBusy(module);
    try {
      await activateClientModule(id, module);
      toast.success(t("service.resumed", { service: tService(module) }));
      reload();
    } catch (e) {
      toast.error(e instanceof Error && e.message !== "" ? e.message : t("notDone"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <PfPanel title={t("services")} data-testid="client-modules">
      <div className="pf-pad">
        {moduleSlots(CLIENT_TYPE_MODULES[data.client.client_type], [...held.keys()]).map((code) => {
          const sub = held.get(code) ?? null;
          const { tone, text } = state(sub);
          return (
            <PfDetail
              key={code}
              label={tService(code)}
              hint={tHint(code)}
              action={
                manages && (
                  <div className="pf-acts">
                    {sub === null && (
                      <button type="button" className="pf-btn" onClick={() => setDialog({ module: code, kind: "enable" })} data-testid={`enable-${code}`}>
                        {t("service.enable")}
                      </button>
                    )}
                    {sub?.status === "PAUSED" && (
                      <button type="button" className="pf-btn" disabled={busy !== null} onClick={() => void resume(code)} data-testid={`resume-${code}`}>
                        {t("service.resume")}
                      </button>
                    )}
                    {sub?.status === "ACTIVE" && sub.is_trial && (
                      <button
                        type="button"
                        className="pf-btn"
                        // The client starts paying here: with no agreement yet, the agreement is what ends the trial.
                        onClick={() => (account === null ? start(subscriber, "agree") : setDialog({ module: code, kind: "activate" }))}
                        data-testid={`activate-${code}`}
                      >
                        {t("service.activate")}
                      </button>
                    )}
                    {sub !== null && (sub.is_trial || sub.status === "PAUSED") && (
                      <button type="button" className="pf-btn" onClick={() => setDialog({ module: code, kind: "extend" })} data-testid={`extend-${code}`}>
                        {t("service.extend")}
                      </button>
                    )}
                    {sub !== null && (
                      <button type="button" className="pf-btn" onClick={() => setDialog({ module: code, kind: "more" })} data-testid={`more-${code}`}>
                        {t("service.more")}
                      </button>
                    )}
                  </div>
                )
              }
              data-testid={`module-row-${code}`}
            >
              <PfTag tone={tone}>{text}</PfTag>
            </PfDetail>
          );
        })}
      </div>

      {dialog?.kind === "enable" && <EnableDialog module={dialog.module} onClose={close} />}
      {dialog?.kind === "extend" && <ExtendDialog modules={[dialog.module]} onClose={close} />}
      {dialog?.kind === "activate" && (
        <PfFormDialog
          title={t("service.activateTitle", { service: tService(dialog.module) })}
          explain={t("service.activateExplain")}
          submit={t("service.activate")}
          onClose={close}
          onSubmit={async () => {
            await activateClientModule(id, dialog.module);
            toast.success(t("service.activated", { service: tService(dialog.module) }));
            reload();
          }}
          data-testid="activate-service"
        />
      )}
      {dialog?.kind === "more" && <StopDialog module={dialog.module} running={held.get(dialog.module)?.status === "ACTIVE"} onClose={close} />}
      {dialogs}
    </PfPanel>
  );
}

/** A service's place in its life, in a word. */
function useServiceState() {
  const t = useTranslations("platform.file.service");
  const locale = useLocale();
  return (sub: ModuleSubscription | null): { tone: Tone; text: string } => {
    if (sub === null) return { tone: "gray", text: t("off") };
    if (sub.status === "PAUSED") return { tone: "orange", text: t("paused") };
    if (!sub.is_trial) return { tone: "green", text: t("active") };
    const days = daysUntil(sub.trial_end) ?? 0;
    return days < 0 ? { tone: "red", text: t("trialOver") } : { tone: "blue", text: t("trialLeft", { count: days, n: formatNumber(days, locale) }) };
  };
}

function EnableDialog({ module, onClose }: { module: ModuleCode; onClose: () => void }) {
  const t = useTranslations("platform.file.service");
  const tService = useTranslations("platform.clients.service");
  const toast = useToast();
  const { id, data, reload } = useClientFile();
  return (
    <PfFormDialog
      title={t("enableTitle", { service: tService(module) })}
      explain={t("enableExplain")}
      fields={[
        {
          name: "mode",
          label: t("mode"),
          type: "select",
          value: "trial",
          options: [
            { value: "trial", label: t("modeTrial") },
            { value: "active", label: t("modeActive") },
          ],
        },
        { name: "days", label: t("days"), hint: t("daysHint"), type: "number", value: "5", min: 1, max: 3650, optional: true },
      ]}
      submit={t("enable")}
      onClose={onClose}
      onSubmit={async ({ mode, days }) => {
        // What the client pays is its agreement: the service keeps the platform's own price only as where that starts.
        const prices = (await getPlatformSettings().catch(() => null))?.settings.module_pricing as
          | Partial<Record<ModuleCode, { price_minor: number; currency: string }>>
          | undefined;
        const price = prices?.[module];
        await enableClientModule(id, module, {
          mode: mode === "active" ? "active" : "trial",
          price_minor: price?.price_minor ?? 0,
          currency: price?.currency ?? data.client.default_currency,
          billing_interval: "MONTHLY",
          ...(mode === "active" ? {} : { trial_days: wholeDays(days, t("daysWrong")) }),
        });
        toast.success(t("enabled", { service: tService(module) }));
        reload();
      }}
      data-testid="enable-service"
    />
  );
}

function wholeDays(typed: string | undefined, wrong: string): number {
  const days = Number(typed);
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error(wrong);
  return days;
}

/** More days on a trial: counted from its end, or from today once it has ended. */
export function ExtendDialog({ modules, onClose }: { modules: readonly ModuleCode[]; onClose: () => void }) {
  const t = useTranslations("platform.file.service");
  const toast = useToast();
  const { id, reload } = useClientFile();
  return (
    <PfFormDialog
      title={t("extendTitle")}
      explain={t("extendExplain")}
      fields={[{ name: "days", label: t("extendDays"), type: "number", value: "7", min: 1, max: 3650 }]}
      submit={t("extend")}
      onClose={onClose}
      onSubmit={async ({ days }) => {
        const more = wholeDays(days, t("daysWrong"));
        for (const code of modules) await extendClientModuleTrial(id, code, more);
        toast.success(t("extended"));
        reload();
      }}
      data-testid="extend-service"
    />
  );
}

/** Pausing and taking away, each said before it is done. */
function StopDialog({ module, running, onClose }: { module: ModuleCode; running: boolean; onClose: () => void }) {
  const t = useTranslations("platform.file.service");
  const tService = useTranslations("platform.clients.service");
  const tFile = useTranslations("platform.file");
  const toast = useToast();
  const { id, reload } = useClientFile();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (change: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      toast.success(done);
      onClose();
      reload();
    } catch (e) {
      setError(e instanceof Error && e.message !== "" ? e.message : tFile("notDone"));
      setBusy(false);
    }
  };

  return (
    <PfDialog title={t("stopTitle", { service: tService(module) })} onClose={onClose} data-testid="stop-service">
      <div className="pf-pad">
        {running && (
          <PfDetail
            label={t("pause")}
            hint={t("pauseExplain")}
            action={
              <button
                type="button"
                className="pf-btn"
                disabled={busy}
                onClick={() => void run(() => pauseClientModule(id, module), t("pausedDone", { service: tService(module) }))}
                data-testid={`pause-${module}`}
              >
                {t("pause")}
              </button>
            }
          />
        )}
        <PfDetail
          label={t("remove")}
          hint={t("removeExplain")}
          action={
            <button
              type="button"
              className="pf-btn pf-danger"
              disabled={busy}
              onClick={() => void run(() => endClientModule(id, module), t("removedDone", { service: tService(module) }))}
              data-testid={`remove-${module}`}
            >
              {t("remove")}
            </button>
          }
        />
        {error !== null && (
          <p className="pf-warn" role="alert">
            {error}
          </p>
        )}
      </div>
    </PfDialog>
  );
}

const LIMITS = [
  { key: "maxStorageGb", field: "storage" },
  { key: "maxLearners", field: "learners" },
  { key: "maxCourses", field: "courses" },
] as const satisfies readonly { key: keyof LmsLimits; field: string }[];

/** «استخدام المنصة»: the three things the course platform limits, against what is used of each. */
function UsagePanel() {
  const t = useTranslations("platform.file");
  const tNote = useTranslations("adminLms.detail.limits");
  const { can } = useAuth();
  const { courses } = useClientFile();
  const [editing, setEditing] = useState(false);
  const [selling, setSelling] = useState(false);

  if (!courses) {
    return (
      <PfPanel title={t("usage.title")} data-testid="client-usage">
        <div className="pf-pad">{t("unread")}</div>
      </PfPanel>
    );
  }
  const { stats, storage, academy } = courses;
  const limits = academy.lms_limits;
  const paused = academy.sales_paused_at != null;
  // The limit is counted in binary gigabytes, so what is used is too: a full platform reads "5 / 5".
  const gb = (storage?.used_bytes ?? stats.storage_bytes) / 1024 ** 3;

  return (
    <PfPanel
      title={t("usage.title")}
      action={
        can("platform.manage") && (
          <button type="button" className="pf-btn" onClick={() => setEditing(true)} data-testid="lms-limits-open">
            <SlidersHorizontal size={17} aria-hidden />
            {t("usage.edit")}
          </button>
        )
      }
      data-testid="client-usage"
    >
      <div className="pf-pad">
        <PfDetail label={t("usage.storage")} data-testid="usage-storage">
          <PfMeter used={gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10} limit={limits.maxStorageGb ?? null} />
        </PfDetail>
        {/* What the limits count: learners who may sign in, and courses on sale. */}
        <PfDetail label={t("usage.learners")}>
          <PfMeter used={stats.active_learners} limit={limits.maxLearners ?? null} />
        </PfDetail>
        <PfDetail label={t("usage.courses")}>
          <PfMeter used={stats.courses_published} limit={limits.maxCourses ?? null} />
        </PfDetail>
        {storage?.state === "full" && <p className="pf-warn">{t("usage.full")}</p>}
        {academy.lms_trial_limits && <p className="pf-explain">{tNote("trialNote")}</p>}
        <PfDetail
          label={t("usage.sale")}
          action={
            can("platform.manage") && (
              <button type="button" className="pf-btn" onClick={() => setSelling(true)} data-testid="lms-sales-open">
                {t(paused ? "usage.resume" : "usage.stop")}
              </button>
            )
          }
          data-testid="usage-sale"
        >
          {t(paused ? "usage.stopped" : "usage.open")}
        </PfDetail>
      </div>
      {editing && <LimitsDialog onClose={() => setEditing(false)} />}
      {selling && <SalesDialog paused={paused} onClose={() => setSelling(false)} />}
    </PfPanel>
  );
}

/** Stops new sales on the client's site, or lets them start again. Whoever bought keeps what they bought. */
function SalesDialog({ paused, onClose }: { paused: boolean; onClose: () => void }) {
  const t = useTranslations("platform.file.usage");
  const toast = useToast();
  const { id, data, reload } = useClientFile();
  return (
    <PfFormDialog
      title={t("saleTitle")}
      explain={`${data.client.name} · ${t(paused ? "resumeExplain" : "stopExplain")}`}
      fields={[{ name: "reason", label: t("reason"), type: "area", maxLength: 500 }]}
      submit={t(paused ? "resume" : "stop")}
      onClose={onClose}
      onSubmit={async ({ reason = "" }) => {
        await setLmsSales(id, !paused, reason);
        toast.success(t(paused ? "resumedDone" : "stoppedDone"));
        reload();
      }}
      data-testid="sales-dialog"
    />
  );
}

/** A field left empty has no limit of its own: the plan's, or the running trial's, stands. */
function LimitsDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.file.usage");
  const locale = useLocale();
  const toast = useToast();
  const { id, data, courses, reload } = useClientFile();
  if (!courses) return null;
  const { lms_overrides: own, lms_limits: standing, lms_trial_limits: trial } = courses.academy;

  const fields: PfField[] = LIMITS.map(({ key, field }) => {
    const mine = own?.[key] ?? null;
    const inherited = trial?.[key] ?? (mine === null ? (standing[key] ?? null) : null);
    return {
      name: key,
      label: t(`limit.${field}`),
      type: "number",
      value: mine === null ? "" : String(mine),
      min: 0,
      optional: true,
      hint: inherited === null ? t("blank") : t(trial?.[key] != null ? "blankTrial" : "blankPlan", { n: formatNumber(inherited, locale) }),
    };
  });

  return (
    <PfFormDialog
      title={t("limitsTitle")}
      explain={`${data.client.name} · ${t("limitsExplain")}`}
      fields={[...fields, { name: "reason", label: t("reason"), type: "area", maxLength: 500 }]}
      submit={t("apply")}
      onClose={onClose}
      onSubmit={async ({ reason, ...typed }) => {
        const limits: LmsLimits = {};
        for (const { key } of LIMITS) {
          if (!typed[key]) continue;
          const value = Number(typed[key]);
          if (!Number.isInteger(value) || value < 0) throw new Error(t("wholeNumber"));
          limits[key] = value;
        }
        await setLmsLimits(id, limits, reason);
        toast.success(t("limitsSaved"));
        reload();
      }}
      data-testid="limits-dialog"
    />
  );
}

/** «نظام الإدارة»: what kind of school it is run as, and how big it is. */
function ManagementPanel() {
  const t = useTranslations("platform.file");
  const tKind = useTranslations("platform.clients.kind");
  const locale = useLocale();
  const { can } = useAuth();
  const { data } = useClientFile();
  const [switching, setSwitching] = useState(false);
  const { summary, modules } = data;
  const limits = peopleLimits(modules);
  const centre = data.profile === "CENTRE";
  const enabled = decodeOverrides(modules.find((m) => m.module === "MANAGEMENT")?.overrides ?? null).enabled;
  // A centre always wears the modern look; a Quran academy only once it was switched on for it.
  const modern = centre || enabled.includes("modern_look") || enabled.includes("courses_art");

  return (
    <PfPanel title={t("management.title")} data-testid="client-management">
      <div className="pf-pad">
        <PfDetail
          label={t("management.profile")}
          action={
            can("academy_billing.manage") && (
              <button type="button" className="pf-btn" onClick={() => setSwitching(true)} data-testid="client-profile-open">
                {t("change")}
              </button>
            )
          }
        >
          {tKind(centre ? "centre" : "quran")}
        </PfDetail>
        <PfDetail label={t("management.look")}>{t(modern ? "management.modern" : "management.classic")}</PfDetail>
        <PfDetail label={t("management.students")}>
          <PfMeter used={summary.student_count} limit={limits?.students ?? null} />
        </PfDetail>
        <PfDetail label={t("management.teachers")}>
          <PfMeter used={summary.teacher_count} limit={limits?.teachers ?? null} />
        </PfDetail>
        <PfDetail label={t("management.lessons")}>{formatNumber(summary.usage?.lessons_this_month ?? 0, locale)}</PfDetail>
      </div>
      {switching && <ProfileDialog target={centre ? "QURAN" : "CENTRE"} onClose={() => setSwitching(false)} />}
    </PfPanel>
  );
}

/** «واتساب»: is the number connected, does it remind before lessons, and how its messages went. */
function WhatsappPanel() {
  const t = useTranslations("platform.file");
  const locale = useLocale();
  const toast = useToast();
  const { now } = usePlatformData();
  const { id, data, reload } = useClientFile();
  const [row, setRow] = useState<AutomationOverviewRow | null>(null);
  const [failed, setFailed] = useState(false);
  const [managing, setManaging] = useState(false);
  const [asking, setAsking] = useState(false);
  const n = (value: number) => formatNumber(value, locale);

  const load = useCallback(async () => {
    try {
      const { academies } = await getAutomationOverview();
      setRow(academies.find((a) => a.academy_id === id) ?? null);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load, now]);

  // The webhook and the status check store it in capitals.
  const connected = row?.wasender_session_status?.toUpperCase() === "CONNECTED";
  const type = data.client.client_type;
  const reminds = row?.type2_lessons_enabled ?? false;

  return (
    <PfPanel title={t("whatsapp.title")} data-testid="client-whatsapp">
      <div className="pf-pad">
        {row === null ? (
          <PfDetail label={t("whatsapp.state")}>{t(failed ? "unread" : "loading")}</PfDetail>
        ) : (
          <>
            <PfDetail
              label={t("whatsapp.state")}
              action={
                <button type="button" className="pf-btn" onClick={() => setManaging(true)} data-testid="wa-manage">
                  {t(connected ? "whatsapp.manage" : "whatsapp.connect")}
                </button>
              }
            >
              <PfTag tone={connected ? "green" : "red"}>{t(connected ? "whatsapp.connected" : "whatsapp.disconnected")}</PfTag>
            </PfDetail>
            <PfDetail label={t("whatsapp.kind")}>{t(type === "WHATSAPP" ? "whatsapp.alone" : type === "LMS" ? "whatsapp.withCourses" : "whatsapp.withSchool")}</PfDetail>
            {type === "MANAGEMENT" && (
              <PfDetail
                label={t("whatsapp.reminder")}
                action={
                  <button type="button" className="pf-btn" onClick={() => setAsking(true)} data-testid="wa-reminder">
                    {t(reminds ? "whatsapp.turnOff" : "whatsapp.turnOn")}
                  </button>
                }
              >
                {t(reminds ? "whatsapp.on" : "whatsapp.off")}
              </PfDetail>
            )}
            <PfDetail
              label={t("whatsapp.groups")}
              action={
                <Link href={clientViewHref(id, "groups")} className="pf-btn">
                  {t("open")}
                </Link>
              }
            />
            <PfDetail label={t("whatsapp.messages")}>
              {t("whatsapp.sent", { n: n(row.sent_count) })}
              {row.failed_count > 0 && ` · ${t("whatsapp.failedCount", { n: n(row.failed_count) })}`}
            </PfDetail>
            <PfDetail label={t("whatsapp.keys")}>{n(row.api_key_count)}</PfDetail>
          </>
        )}
      </div>
      {managing && row !== null && (
        <ManageModal
          academy={row}
          onClose={() => {
            setManaging(false);
            reload();
          }}
          onChanged={() => void load()}
        />
      )}
      {asking && (
        <PfFormDialog
          title={t("whatsapp.reminder")}
          explain={t(reminds ? "whatsapp.offExplain" : "whatsapp.onExplain", { name: data.client.name })}
          submit={t(reminds ? "whatsapp.turnOff" : "whatsapp.turnOn")}
          onClose={() => setAsking(false)}
          onSubmit={async () => {
            await updateAcademyAutomation(id, { type2_lessons_enabled: !reminds });
            toast.success(t("saved"));
            await load();
          }}
          data-testid="reminder-dialog"
        />
      )}
    </PfPanel>
  );
}

/** «النطاق والدفع»: the address the client answers on, and whether its students can pay online. */
function AddressPanel() {
  const t = useTranslations("platform.file");
  const { can } = useAuth();
  const { id, data } = useClientFile();
  const [domains, setDomains] = useState<ClientDomains | null | undefined>(undefined);
  const [gateway, setGateway] = useState<XpaySettings | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    getClientDomains(id)
      .then((value) => alive && setDomains(value))
      .catch(() => alive && setDomains(null));
    getClientXpay(id)
      .then(({ xpay }) => alive && setGateway(xpay))
      .catch(() => alive && setGateway(null));
    return () => {
      alive = false;
    };
  }, [id]);

  const live = domains?.domains.filter((d) => d.status === "LIVE") ?? [];
  const own = live.find((d) => d.is_primary) ?? live[0];
  const waiting = domains?.domains.find((d) => d.status !== "LIVE");
  const address = subdomainUrl(data.client.subdomain);
  const on = gateway?.is_active === true && gateway.configured;

  return (
    <PfPanel title={t("address.title")} data-testid="client-address">
      <div className="pf-pad">
        <PfDetail
          label={t("address.domain")}
          hint={waiting === undefined ? undefined : t("address.waiting", { host: waiting.host })}
          action={
            <Link href={clientViewHref(id, "domains")} className="pf-btn" data-testid="open-domains">
              {t("edit")}
            </Link>
          }
        >
          <span dir="ltr">{own?.host ?? (address === null ? "—" : displayHost(address))}</span>
        </PfDetail>
        <PfDetail
          label={t("address.gateway")}
          action={
            can("academy_billing.manage") && (
              <Link href={clientViewHref(id, "gateway")} className="pf-btn" data-testid="open-gateway">
                {t(on ? "address.manage" : "address.connect")}
              </Link>
            )
          }
        >
          {gateway === undefined ? (
            t("loading")
          ) : gateway === null ? (
            t("unread")
          ) : (
            <PfTag tone={on ? (gateway.mode === "live" ? "green" : "orange") : "gray"}>
              {t(on ? (gateway.mode === "live" ? "address.on" : "address.testing") : "address.off")}
            </PfTag>
          )}
        </PfDetail>
      </div>
    </PfPanel>
  );
}

/** Which of a client's trials are running: what «تمديد التجربة» extends together. */
export const runningTrials = (modules: readonly ModuleSubscription[]): ModuleCode[] =>
  modules.filter((m) => m.status === "ACTIVE" && m.is_trial).map((m) => m.module);

