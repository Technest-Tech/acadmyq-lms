"use client";

import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { OPERATIONS_TABS } from "../nav";
import { PageHead } from "../page-head";
import { PfTabs } from "../parts";
import { usePlatformData } from "../platform-data";
import { useAddress } from "../use-address";
import { HealthTab } from "./health-tab";
import { LogTab } from "./log-tab";
import { operationsHref } from "./rules";
import { SettingsTab } from "./settings-tab";
import { TeamTab } from "./team-tab";
import { UsersTab } from "./users-tab";

const KEYS = ["tab", "q", "client", "role", "state", "kind", "action", "from", "to", "page"] as const;
const CLEAR = { q: "", client: "", role: "", state: "", kind: "", action: "", from: "", to: "", page: "" };

/** «التشغيل والإعدادات»: the machine, the people who may use it, what they did, and what holds for everybody. */
export function OperationsScreen() {
  const t = useTranslations("platform.operations");
  const tPanel = useTranslations("platform");
  const { can } = useAuth();
  const { refresh } = usePlatformData();
  const [address, set] = useAddress(KEYS);
  const tabs = OPERATIONS_TABS.filter((tab) => can(tab.permission));
  const tab = tabs.find((one) => one.key === address.tab)?.key ?? tabs[0]?.key;
  if (tab === undefined) return null;

  return (
    <div data-testid="operations">
      <PageHead
        title={tPanel("section.operations")}
        sub={t("sub")}
        action={
          <button type="button" className="pf-btn" onClick={refresh} data-testid="operations-refresh">
            <RefreshCw size={17} aria-hidden />
            {tPanel("reload")}
          </button>
        }
      />
      <div className="pf-ui pf-pile">
        <PfTabs
          label={tPanel("section.operations")}
          tabs={tabs.map((one) => ({ key: one.key, label: t(`tab.${one.key}`), href: operationsHref(one.key) }))}
          current={tab}
          onPick={(key) => set({ ...CLEAR, tab: key === "health" ? "" : key })}
        />
        {tab === "health" && <HealthTab />}
        {tab === "team" && <TeamTab />}
        {tab === "users" && <UsersTab address={address} onAddress={set} />}
        {tab === "log" && <LogTab address={address} onAddress={set} />}
        {tab === "settings" && <SettingsTab />}
      </div>
    </div>
  );
}
