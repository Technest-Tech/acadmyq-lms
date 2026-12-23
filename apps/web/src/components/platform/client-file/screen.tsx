"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { CLIENT_TABS, clientPlace, clientTabHref, type ClientTab } from "@/components/clients/client-summary";
import { errorMessage } from "@/components/finance/finance-format";
import { getClient, getClientAccount, getLmsAcademy, type AccountPayload } from "@/lib/api";
import { getSupportInbox } from "@/lib/support-api";
import { endOf, troubleOf } from "../clients";
import { PageHead } from "../page-head";
import { PfEmpty, PfPanel, PfTabs } from "../parts";
import { everyPage, usePlatformData } from "../platform-data";
import { homeScope } from "../scope";
import { listBehind } from "../use-address";
import { sumMoney } from "../work";
import { ClientFileContext, type ClientFile } from "./context";
import { CoursesTab } from "./courses";
import { DeletedNotice, Identity, SuspendedNotice } from "./identity";
import { MoneyTab } from "./money";
import { OverviewTab } from "./overview";
import { ServicesTab } from "./services";
import { SettingsTab } from "./settings";
import { SupportTab } from "./support";

type Loaded = Pick<ClientFile, "data" | "account" | "tickets" | "courses">;

const orUndefined = <T,>(read: Promise<T>): Promise<T | undefined> => read.catch(() => undefined);

/**
 * «ملف العميل»: who the client is and what is done with it, over five tabs (six for a course platform). The
 * open tab, and what is open inside it, are on the address, so a task, a search result or a bookmark lands
 * exactly where the thing is dealt with.
 */
export function ClientFileScreen({ clientId }: { clientId: string }) {
  const t = useTranslations("platform.file");
  const tPanel = useTranslations("platform");
  const params = useSearchParams();
  const { can } = useAuth();
  const { sources, now, refresh } = usePlatformData();
  const manages = can("platform.manage");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [back, setBack] = useState("/admin/clients");
  const round = useRef(0);
  const readAt = useRef(0);

  useEffect(() => setBack(listBehind()), []);

  const load = useCallback(async () => {
    const mine = ++round.current;
    readAt.current = Date.now();
    try {
      const [data, money, tickets] = await Promise.all([
        getClient(clientId),
        manages ? orUndefined(getClientAccount(clientId)) : undefined,
        manages ? orUndefined(everyPage((page) => getSupportInbox({ status: "ALL", academyId: clientId, page }))) : undefined,
      ]);
      const holdsCourses = data.modules.some((m) => m.module === "LMS" && m.status !== "ENDED");
      const courses = !holdsCourses ? null : manages ? await orUndefined(getLmsAcademy(clientId)) : undefined;
      if (mine !== round.current) return;
      setLoaded({
        data,
        account: money === undefined ? undefined : money.account === null ? null : (money as AccountPayload),
        tickets,
        courses,
      });
      setError(null);
    } catch (e) {
      if (mine === round.current) setError(errorMessage(e, t("failed")));
    }
  }, [clientId, manages, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // The panel read everything again (its timer, or a ticket answered elsewhere): so does the open file.
  useEffect(() => {
    if (readAt.current < now.getTime()) void load();
  }, [now, load]);

  const reload = useCallback(() => {
    refresh();
    void load();
  }, [refresh, load]);

  const codes = sources.attention?.clients.find((c) => c.id === clientId)?.items;
  const file = useMemo<ClientFile | null>(() => {
    if (loaded === null) return null;
    const { client, modules, summary } = loaded.data;
    const held = modules.filter((m) => m.status !== "ENDED");
    const account = loaded.data.account ?? null;
    const facts = { client_type: client.client_type, status: client.status, modules: held, account };
    return {
      ...loaded,
      id: clientId,
      home: homeScope({ client_type: client.client_type, profile: loaded.data.profile }),
      status: client.deleted_at ? "DELETED" : client.status,
      trouble: troubleOf(client, (codes ?? []).map((item) => item.code)),
      end: endOf(facts),
      owed: sumMoney(Object.entries(account?.overdue ?? {}).map(([currency, minor]) => ({ currency, minor }))),
      subscriber: {
        id: clientId,
        name: client.name,
        client_type: client.client_type,
        modules: held,
        account,
        book: loaded.account?.account ?? null,
        renews: loaded.courses?.period?.module,
      },
      reload,
      data: { ...loaded.data, modules: held, summary },
    };
  }, [loaded, codes, clientId, reload]);

  if (file === null) {
    return (
      <>
        <PageHead title={t("title")} sub={tPanel("section.clients")} back={back} />
        <div className="pf-ui pf-pile" aria-busy={error === null} data-testid="client-loading">
          <PfPanel>
            <PfEmpty title={error ?? tPanel("loading")}>
              {error !== null && (
                <button type="button" className="pf-btn" onClick={() => void load()}>
                  {tPanel("today.retry")}
                </button>
              )}
            </PfEmpty>
          </PfPanel>
        </div>
      </>
    );
  }

  const tabs = CLIENT_TABS.filter((key) => (key === "courses" ? file.courses !== null : key === "subscription" || key === "support" ? manages : true));
  const asked = clientPlace(params.get("tab"), params.get("view"));
  const tab = tabs.includes(asked.tab) ? asked.tab : "overview";
  const view = tab === asked.tab ? asked.view : null;
  const body: Record<ClientTab, () => ReactNode> = {
    overview: () => <OverviewTab />,
    services: () => <ServicesTab view={view} />,
    subscription: () => <MoneyTab />,
    support: () => <SupportTab open={params.get("r")} />,
    settings: () => <SettingsTab view={view} />,
    courses: () => <CoursesTab />,
  };

  return (
    <ClientFileContext.Provider value={file}>
      <PageHead title={file.data.client.name} sub={t("title")} back={back} />
      <div className="pf-ui pf-pile" data-testid="client-file">
        {error !== null && (
          <div className="pf-note" role="alert">
            <span>{t("stale")}</span>
            <button type="button" onClick={reload}>
              {tPanel("today.retry")}
            </button>
          </div>
        )}
        <Identity />
        {file.status === "DELETED" && <DeletedNotice />}
        {file.status === "SUSPENDED" && <SuspendedNotice />}
        <PfTabs
          label={t("title")}
          current={tab}
          tabs={tabs.map((key) => ({ key, label: t(`tab.${key}`), href: clientTabHref(clientId, key) }))}
          data-testid="client-tabs"
        />
        {file.status === "DELETED" ? (
          // Everything can still be read; nothing is changed on a client before it is brought back.
          <fieldset disabled className="pf-locked">
            {body[tab]()}
          </fieldset>
        ) : (
          body[tab]()
        )}
      </div>
    </ClientFileContext.Provider>
  );
}
