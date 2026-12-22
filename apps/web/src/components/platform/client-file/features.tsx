"use client";

import { ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { decodeOverrides } from "@/components/clients/client-summary";
import { useFeatureLabels } from "@/components/clients/feature-labels";
import { useToast } from "@/components/ui/toast";
import { updateClientModuleFeatures, type ModuleSubscription } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { PfDetail, PfPanel, PfSwitch } from "../parts";
import { useClientFile } from "./context";

/**
 * «تخصيص المزايا»: what this one client has of each service it holds. A service gives everything it has, so a
 * switch that is off is a decision about this client; the extras are the other way round.
 */
export function FeaturesPanel() {
  const t = useTranslations("platform.file.features");
  const { data } = useClientFile();
  const live = data.modules.filter((m) => data.catalog.modules[m.module] !== undefined);
  return (
    <PfPanel title={t("title")} data-testid="client-features">
      <div className="pf-pad">
        {live.length === 0
          ? t("none")
          : // Seeded again only when the stored switches really changed: a refresh does not undo what is being edited.
            live.map((sub) => <ServiceFeatures key={`${sub.module}|${JSON.stringify(sub.overrides)}`} sub={sub} title={live.length > 1} />)}
      </div>
    </PfPanel>
  );
}

const texts = (limits: Record<string, number>) => Object.fromEntries(Object.entries(limits).map(([key, value]) => [key, String(value)]));

/** An empty limit is no limit. */
function numbers(limits: Record<string, string>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(limits)
      .filter(([, value]) => value.trim() !== "" && Number.isFinite(Number(value)))
      .map(([key, value]) => [key, Number(value)]),
  );
}

const same = (a: Record<string, number>, b: Record<string, number>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
};

function ServiceFeatures({ sub, title }: { sub: ModuleSubscription; title: boolean }) {
  const t = useTranslations("platform.file.features");
  const tGroup = useTranslations("clients.features");
  const tService = useTranslations("platform.clients.service");
  const labels = useFeatureLabels();
  const locale = useLocale();
  const toast = useToast();
  const { can } = useAuth();
  const { id, data, reload } = useClientFile();
  const catalog = data.catalog.modules[sub.module];
  const capabilities = catalog?.capabilities ?? {};
  // The course platform's limits have their own dialog, beside what is used of them.
  const caps = sub.module === "LMS" ? {} : (catalog?.limits ?? {});
  const optIn = useMemo(() => catalog?.opt_in ?? [], [catalog]);

  const stored = useMemo(() => {
    const { disabled, enabled, limits } = decodeOverrides(sub.overrides);
    return { off: new Set([...disabled, ...optIn.filter((key) => !enabled.includes(key))]), limits };
  }, [sub.overrides, optIn]);
  const [off, setOff] = useState<ReadonlySet<string>>(stored.off);
  const [limits, setLimits] = useState<Record<string, string>>(() => texts(stored.limits));
  const [busy, setBusy] = useState(false);

  const manages = can("academy_billing.manage");
  const dirty = off.size !== stored.off.size || [...off].some((key) => !stored.off.has(key)) || !same(numbers(limits), stored.limits);

  const save = async () => {
    setBusy(true);
    try {
      await updateClientModuleFeatures(id, sub.module, {
        disabled: [...off].filter((key) => !optIn.includes(key)),
        ...(optIn.length > 0 ? { enabled: optIn.filter((key) => !off.has(key)) } : {}),
        limits: numbers(limits),
      });
      toast.success(t("saved"));
      reload();
    } catch (e) {
      toast.error(e instanceof Error && e.message !== "" ? e.message : t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const row = (key: string) => {
    const name = labels.capability(key, capabilities[key] ?? key);
    // «الحسابات — إيصالات مرقّمة ودفعات جزئية»: the name, then what it does.
    const [short, ...rest] = name.split(" — ");
    return (
      <PfDetail
        key={key}
        label={short}
        hint={rest.join(" — ")}
        action={
          <PfSwitch
            on={!off.has(key)}
            label={name}
            disabled={!manages || busy}
            onChange={(next) =>
              setOff((prev) => {
                const out = new Set(prev);
                if (next) out.delete(key);
                else out.add(key);
                return out;
              })
            }
            data-testid={`feature-${key}`}
          />
        }
      />
    );
  };

  return (
    <section data-testid={`features-${sub.module}`}>
      {title && <h3 className="pf-service">{tService(sub.module)}</h3>}
      {groupFeatures(Object.keys(capabilities), optIn).map(({ group, keys }) => {
        // By what is stored, so a row does not move from under the finger that switches it.
        const unused = group === "optIn" ? keys.filter((key) => stored.off.has(key)) : [];
        const shown = keys.filter((key) => !unused.includes(key));
        return (
          <div key={group} data-testid={`feature-group-${group}`}>
            {shown.length > 0 && <p className="pf-group">{tGroup(`group.${group}`)}</p>}
            {shown.map(row)}
            {unused.length > 0 && (
              <details className="pf-fold">
                <summary>
                  <span>
                    {t("unused", { count: unused.length, n: formatNumber(unused.length, locale) })}
                    <small>{tGroup("group.optInHint")}</small>
                  </span>
                  <ChevronDown size={16} aria-hidden />
                </summary>
                {unused.map(row)}
              </details>
            )}
          </div>
        );
      })}
      {Object.keys(caps).length > 0 && (
        <div>
          <p className="pf-group">{tGroup("caps")}</p>
          {Object.entries(caps).map(([key, label]) => (
            <label key={key} className="pf-detail">
              <span>{labels.limit(key, label)}</span>
              <input
                type="number"
                min={0}
                className="pf-small-input"
                value={limits[key] ?? ""}
                disabled={!manages || busy}
                placeholder={tGroup("unlimited")}
                onChange={(e) => setLimits((prev) => ({ ...prev, [key]: e.target.value }))}
                data-testid={`cap-${key}`}
              />
            </label>
          ))}
        </div>
      )}
      {manages && dirty && (
        <div className="pf-savebar" data-testid={`dirty-${sub.module}`}>
          <span>{t("dirty")}</span>
          <button
            type="button"
            className="pf-btn"
            disabled={busy}
            onClick={() => {
              setOff(stored.off);
              setLimits(texts(stored.limits));
            }}
          >
            {t("undo")}
          </button>
          <button type="button" className="pf-btn pf-primary" disabled={busy} onClick={() => void save()} data-testid={`save-${sub.module}`}>
            {t("save")}
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Which shelf a feature sits on, so a long row of switches reads as a few short ones. The extras come last: most
 * clients have none of them, and those stay folded. A feature just added on the server lands under «أخرى».
 */
const SHELF: Record<string, "teaching" | "money" | "team"> = {
  trials: "teaching",
  supervision: "teaching",
  packages: "teaching",
  groups: "teaching",
  teacher_quality: "teaching",
  student_reports: "teaching",
  report_card: "teaching",
  "report_field.custom": "teaching",
  certificates: "teaching",
  invoicing: "money",
  payroll: "money",
  financial_statistics: "money",
  staff: "team",
  custom_roles: "team",
  crm: "team",
  "audit.full": "team",
};
const SHELVES = ["teaching", "money", "team", "other", "optIn"] as const;

export function groupFeatures(keys: readonly string[], optIn: readonly string[]): { group: (typeof SHELVES)[number]; keys: string[] }[] {
  const shelf = (key: string) => (optIn.includes(key) ? "optIn" : (SHELF[key] ?? "other"));
  return SHELVES.map((group) => ({ group, keys: keys.filter((key) => shelf(key) === group) })).filter((g) => g.keys.length > 0);
}
