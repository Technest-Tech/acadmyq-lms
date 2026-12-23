"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useFeatureLabels } from "@/components/clients/feature-labels";
import { errorMessage } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import {
  createStaffDepartment,
  deleteStaffDepartment,
  getFeatureFlags,
  listStaffDepartments,
  updateFeatureFlag,
  updatePlatformSettings,
  updateStaffDepartment,
  type FeatureFlag,
  type StaffDepartment,
} from "@/lib/api";
import { getCompany } from "@/lib/company-api";
import { formatNumber } from "@/lib/money";
import { momentText } from "../format";
import { PfFormDialog, type PfField } from "../form-dialog";
import { PfDetail, PfEmpty, PfPanel, PfSwitch, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";

/** «إعدادات عامة»: what holds for the whole platform rather than for one client. */
export function SettingsTab() {
  return (
    <div className="pf-pile" data-testid="settings">
      <Preferences />
      <Switches />
      <Departments />
    </div>
  );
}

function Preferences() {
  const t = useTranslations("platform.operations.settings");
  const tPanel = useTranslations("platform");
  const tForm = useTranslations("platform.form");
  const locale = useLocale();
  const toast = useToast();
  const { sources, keepCompany } = usePlatformData();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const company = sources.company;
  const running = sources.health?.app;

  const save = async (settings: Record<string, unknown>) => {
    await updatePlatformSettings(settings);
    keepCompany(await getCompany());
    toast.success(t("saved"));
  };
  const alerts = async (on: boolean) => {
    setBusy(true);
    try {
      await save({ task_alerts: on });
    } catch (e) {
      toast.error(errorMessage(e, tForm("failed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PfPanel title={t("title")}>
      {company === null ? (
        <PfEmpty title={tPanel("loading")} />
      ) : (
        <div className="pf-pad">
          <PfDetail
            label={t("trial")}
            hint={t("trialHint")}
            data-testid="setting-trial"
            action={
              <button type="button" className="pf-btn" onClick={() => setEditing(true)} data-testid="trial-edit">
                {t("edit")}
              </button>
            }
          >
            {t("days", { count: company.trial_days, n: formatNumber(company.trial_days, locale) })}
          </PfDetail>
          <PfDetail label={t("alerts")} hint={t("alertsHint")} action={<PfSwitch label={t("alerts")} on={company.task_alerts} disabled={busy} onChange={(on) => void alerts(on)} data-testid="setting-alerts" />} />
          <PfDetail label={t("clock")}>{t("cairo")}</PfDetail>
          <PfDetail label={t("version")} hint={running?.deployed_at ? momentText(running.deployed_at, locale) : undefined}>
            {running?.commit ? <span dir="ltr">{running.commit}</span> : "—"}
          </PfDetail>
        </div>
      )}
      {editing && company !== null && (
        <PfFormDialog
          title={t("trialEdit")}
          explain={t("trialExplain")}
          fields={[{ name: "days", label: t("trialDays"), type: "number", min: 1, max: 365, value: String(company.trial_days) }]}
          submit={t("save")}
          onClose={() => setEditing(false)}
          onSubmit={async ({ days = "" }) => {
            const count = Number(days);
            if (!Number.isInteger(count) || count < 1 || count > 365) throw new Error(t("wrongDays"));
            await save({ trial_days: count });
          }}
        />
      )}
    </PfPanel>
  );
}

/** The switches that take a feature away from every client at once, whatever each one's subscription holds. */
function Switches() {
  const t = useTranslations("platform.operations.settings");
  const tPanel = useTranslations("platform");
  const tForm = useTranslations("platform.form");
  const labels = useFeatureLabels();
  const toast = useToast();
  const { now } = usePlatformData();
  const [flags, setFlags] = useState<FeatureFlag[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [stopping, setStopping] = useState<FeatureFlag | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getFeatureFlags()
      .then((answer) => {
        if (!alive) return;
        setFlags(answer.flags);
        setFailed(false);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [now]);

  const nameOf = (flag: FeatureFlag) => labels.capability(flag.key, flag.description ?? flag.key);
  const turn = async (flag: FeatureFlag, enabled: boolean) => {
    await updateFeatureFlag(flag.key, { enabled });
    setFlags((prev) => prev?.map((one) => (one.key === flag.key ? { ...one, enabled } : one)) ?? null);
    toast.success(t("saved"));
  };
  const allow = async (flag: FeatureFlag) => {
    setBusy(true);
    try {
      await turn(flag, true);
    } catch (e) {
      toast.error(errorMessage(e, tForm("failed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PfPanel title={t("flags")} data-testid="flags">
      {flags === null || flags.length === 0 ? (
        <PfEmpty title={flags !== null ? t("noFlags") : failed ? t("unread") : tPanel("loading")} />
      ) : (
        <div className="pf-pad">
          <p className="pf-note">{t("flagsHint")}</p>
          {flags.map((flag) => (
            <PfDetail
              key={flag.key}
              label={nameOf(flag)}
              data-testid={`flag-${flag.key}`}
              action={<PfSwitch label={nameOf(flag)} on={flag.enabled} disabled={busy} onChange={(on) => (on ? void allow(flag) : setStopping(flag))} />}
            />
          ))}
        </div>
      )}
      {stopping !== null && (
        <PfFormDialog
          title={t("stopTitle")}
          explain={t("stopExplain", { feature: nameOf(stopping) })}
          submit={t("stop")}
          danger
          onClose={() => setStopping(null)}
          onSubmit={() => turn(stopping, false)}
        />
      )}
    </PfPanel>
  );
}

/** The departments an academy picks from when it adds somebody to its own staff. */
function Departments() {
  const t = useTranslations("platform.operations.departments");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const toast = useToast();
  const { now } = usePlatformData();
  const [rows, setRows] = useState<StaffDepartment[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<{ act: "add" } | { act: "edit" | "remove"; row: StaffDepartment } | null>(null);

  const read = useCallback(async () => {
    try {
      setRows((await listStaffDepartments()).departments);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read, now]);

  const row = asking !== null && asking.act !== "add" ? asking.row : null;
  const nextPlace = Math.max(-1, ...(rows ?? []).map((one) => one.sort_order)) + 1;
  const fields: PfField[] = [
    { name: "name", label: t("name"), value: row?.name ?? "", maxLength: 100 },
    { name: "place", label: t("place"), type: "number", min: 0, value: String(row?.sort_order ?? nextPlace), hint: t("placeHint") },
    ...(row === null
      ? []
      : [
          {
            name: "state",
            label: t("state"),
            type: "select",
            options: [
              { value: "on", label: t("active") },
              { value: "off", label: t("hidden") },
            ],
            value: row.is_active ? "on" : "off",
          } satisfies PfField,
        ]),
  ];

  const act = async ({ name = "", place = "", state }: Record<string, string>) => {
    if (asking?.act === "remove") {
      await deleteStaffDepartment(asking.row.id);
      toast.success(t("removed", { name: asking.row.name }));
    } else {
      const order = Number(place);
      if (!Number.isInteger(order) || order < 0) throw new Error(t("wrongPlace"));
      if (row === null) await createStaffDepartment({ name, sort_order: order });
      else await updateStaffDepartment(row.id, { name, sort_order: order, is_active: state === "on" });
      toast.success(t("saved"));
    }
    await read();
  };

  return (
    <PfPanel
      title={t("title")}
      data-testid="departments"
      action={
        <button type="button" className="pf-btn" disabled={rows === null} onClick={() => setAsking({ act: "add" })} data-testid="department-add">
          <Plus size={17} aria-hidden />
          {t("add")}
        </button>
      }
    >
      {rows === null || rows.length === 0 ? (
        <PfEmpty title={rows !== null ? t("none") : failed ? t("unread") : tPanel("loading")} />
      ) : (
        <div className="pf-pad">
          <p className="pf-explain">{t("hint")}</p>
          {rows.map((one) => (
            <PfDetail
              key={one.id}
              label={one.name}
              hint={t("placeIs", { n: formatNumber(one.sort_order, locale) })}
              data-testid={`department-${one.id}`}
              action={
                <span className="pf-acts">
                  <button type="button" className="pf-ico" aria-label={t("editNamed", { name: one.name })} title={t("edit")} onClick={() => setAsking({ act: "edit", row: one })}>
                    <Pencil size={17} aria-hidden />
                  </button>
                  <button type="button" className="pf-ico" aria-label={t("removeNamed", { name: one.name })} title={t("remove")} onClick={() => setAsking({ act: "remove", row: one })}>
                    <Trash2 size={17} aria-hidden />
                  </button>
                </span>
              }
            >
              <PfTag tone={one.is_active ? "green" : "gray"}>{t(one.is_active ? "active" : "hidden")}</PfTag>
            </PfDetail>
          ))}
        </div>
      )}
      {asking !== null && (
        <PfFormDialog
          key={asking.act}
          title={t(asking.act === "add" ? "add" : asking.act === "edit" ? "editTitle" : "removeTitle")}
          explain={asking.act === "remove" ? t("removeExplain", { name: asking.row.name }) : undefined}
          fields={asking.act === "remove" ? [] : fields}
          submit={t(asking.act === "remove" ? "remove" : "save")}
          danger={asking.act === "remove"}
          onClose={() => setAsking(null)}
          onSubmit={act}
        />
      )}
    </PfPanel>
  );
}
