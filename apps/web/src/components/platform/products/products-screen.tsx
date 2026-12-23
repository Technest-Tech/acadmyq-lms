"use client";

import { BadgeCheck, BookOpen, Building2, GraduationCap, HardDrive, Link2, Plus, Radio, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { useAuth } from "@/components/auth-provider";
import { getAutomationOverview, type AutomationOverviewRow } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { clientRows, sortRows } from "../clients";
import { longDay } from "../format";
import { PageHead } from "../page-head";
import { PfEmpty, PfMetric, PfPanel, PfQuery, PfSelect, PfTabs } from "../parts";
import { HealthTag, PfPerson } from "../person";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { useAddress } from "../use-address";
import { CourseLens, PlatformsTable } from "./courses-views";
import { Gateway } from "./gateway";
import {
  COURSE_VIEWS,
  gigabytes,
  narrow,
  needsLink,
  PRODUCT_TABS,
  productRows,
  STATES,
  TAB_OF_SCOPE,
  WHATSAPP_VIEWS,
  type CourseView,
  type ProductRow,
  type ProductState,
  type ProductTab,
  type WhatsappView,
} from "./rules";
import { LinkGuide, Messages, NumbersTable } from "./whatsapp-views";

const tabHref = (tab: ProductTab) => (tab === "academies" ? "/admin/products" : `/admin/products?tab=${tab}`);

/** «المنتجات»: each thing the company sells, who holds it, and how it is running there. */
export function ProductsScreen() {
  const t = useTranslations("platform.products");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const router = useRouter();
  const { can } = useAuth();
  const { sources, known, failed, scope, setScope, now, refresh } = usePlatformData();
  const [address, set] = useAddress(["tab", "view", "q", "state", "page"]);
  const tab: ProductTab = scope !== "all" ? TAB_OF_SCOPE[scope] : (PRODUCT_TABS.find((key) => key === address.tab) ?? "academies");
  const [numbers, setNumbers] = useState<AutomationOverviewRow[] | null>(null);
  const [numbersFailed, setNumbersFailed] = useState(false);

  // The numbers' own read, for its tab only, and again whenever the panel reads everything again.
  useEffect(() => {
    if (tab !== "whatsapp") return;
    let alive = true;
    getAutomationOverview()
      .then((answer) => {
        if (!alive) return;
        setNumbers(answer.academies);
        setNumbersFailed(false);
      })
      .catch(() => alive && setNumbersFailed(true));
    return () => {
      alive = false;
    };
  }, [tab, now]);

  const all = useMemo(
    () => productRows(sortRows(clientRows(sources.clients, sources.attention, sources.lms), null), tab, scope, sources.lms, numbers ?? []),
    [sources, tab, scope, numbers],
  );
  const state = (STATES[tab] as readonly ProductState[]).find((key) => key === address.state) ?? null;
  const rows = useMemo(() => narrow(all, address.q, state), [all, address.q, state]);
  const course: CourseView = COURSE_VIEWS.find((key) => key === address.view) ?? "platforms";
  const whatsapp: WhatsappView = WHATSAPP_VIEWS.find((key) => key === address.view) ?? "numbers";
  const n = (value: number) => formatNumber(value, locale);
  const count = (test: (row: ProductRow) => boolean) => n(all.filter(test).length);

  const pickView = (view: string) => {
    if (view === "margin") {
      // What each platform brings in and costs is the performance section's page.
      setScope("courses");
      router.push("/admin/performance?tab=margin");
      return;
    }
    set({ view: view === COURSE_VIEWS[0] || view === WHATSAPP_VIEWS[0] ? "" : view, state: view === "space" ? "near" : "", page: "" });
  };

  const table = {
    rows,
    resetKey: `${scope}|${tab}|${address.view}|${address.q}|${state}`,
    page: Number(address.page) || 0,
    onPage: (page: number) => set({ page: page === 0 ? "" : String(page) }),
    empty: <PfEmpty title={known.has("clients") ? tPanel("none") : failed.includes("clients") ? tPanel("clients.failed") : tPanel("loading")} />,
  };
  const listed = tab === "academies" || (tab === "courses" ? course === "platforms" || course === "space" : whatsapp === "numbers");

  return (
    <>
      <PageHead
        title={tPanel("section.products")}
        sub={tPanel(`scope.${scope}`)}
        action={
          can("academy.create") && (
            <Link href={`/admin/clients/new?for=${scope !== "all" ? scope : tab === "academies" ? "quran" : tab}`} className="pf-btn pf-primary" data-testid="products-new">
              <Plus size={17} aria-hidden />
              {t("addClient")}
            </Link>
          )
        }
      />
      <div className="pf-ui pf-pile" data-testid="products">
        {scope === "all" && (
          <PfTabs
            label={tPanel("section.products")}
            current={tab}
            tabs={PRODUCT_TABS.map((key) => ({ key, label: t(`tab.${key}`), href: tabHref(key) }))}
            onPick={(key) => set({ tab: key === "academies" ? "" : key, view: "", state: "", page: "" })}
            data-testid="products-tabs"
          />
        )}
        {tab === "courses" && <Views label={t("tab.courses")} keys={COURSE_VIEWS} current={course} name={(key) => t(`view.${key}`)} onPick={pickView} />}
        {tab === "whatsapp" && (
          <>
            <Views label={t("tab.whatsapp")} keys={WHATSAPP_VIEWS} current={whatsapp} name={(key) => t(`view.${key}`)} onPick={pickView} />
            <div className="pf-notice" data-testid="whatsapp-kinds">
              {[
                t("kinds.alone", { n: count((row) => row.home === "whatsapp") }),
                t("kinds.school", { n: count((row) => row.home === "quran" || row.home === "centre") }),
                t("kinds.courses", { n: count((row) => row.home === "courses") }),
                t("kinds.all", { n: n(all.length) }),
              ].join(" · ")}
            </div>
          </>
        )}
        <div className="pf-metrics">
          <PfMetric label={t("metric.clients")} value={n(all.length)} icon={Users} data-testid="metric-clients" />
          <PfMetric label={t("metric.active")} value={count((row) => row.status === "ACTIVE")} icon={BadgeCheck} tone="green" data-testid="metric-active" />
          {tab === "academies" && (
            <>
              <PfMetric label={t("metric.students")} value={n(all.reduce((sum, row) => sum + row.client.student_count, 0))} icon={GraduationCap} tone="violet" data-testid="metric-students" />
              <PfMetric label={t("metric.centres")} value={count((row) => row.home === "centre")} icon={Building2} tone="orange" data-testid="metric-centres" />
            </>
          )}
          {tab === "courses" && (
            <>
              <PfMetric label={t("metric.courses")} value={n(all.reduce((sum, row) => sum + (row.usage?.courses_published ?? 0), 0))} icon={BookOpen} tone="violet" data-testid="metric-courses" />
              <PfMetric label={t("metric.storage")} value={`${n(gigabytes(all.reduce((sum, row) => sum + (row.usage?.storage_bytes ?? 0), 0)))} GB`} icon={HardDrive} tone="orange" data-testid="metric-storage" />
            </>
          )}
          {tab === "whatsapp" && (
            <>
              <PfMetric label={t("metric.connected")} value={numbers === null ? "—" : count((row) => row.link === "connected")} icon={Radio} tone="green" data-testid="metric-connected" />
              <PfMetric label={t("metric.relink")} value={numbers === null ? "—" : count((row) => needsLink(row.link))} icon={Link2} tone="orange" data-testid="metric-relink" />
            </>
          )}
        </div>
        {listed ? (
          <PfPanel>
            <div className="pf-tools">
              <PfQuery value={address.q} onChange={(q) => set({ q })} placeholder={tPanel("clients.search")} data-testid="products-search" />
              <PfSelect aria-label={t("allStates")} value={state ?? ""} onChange={(e) => set({ state: e.target.value, page: "" })} data-testid="products-state">
                <option value="">{t("allStates")}</option>
                {(STATES[tab] as readonly ProductState[]).map((key) => (
                  <option key={key} value={key}>
                    {t(`state.${key}`)}
                  </option>
                ))}
              </PfSelect>
              {tab === "whatsapp" && <NumbersTable.Export rows={rows} />}
            </div>
            {tab === "academies" ? (
              <AcademiesTable {...table} />
            ) : tab === "courses" ? (
              <PlatformsTable {...table} />
            ) : (
              <>
                {numbersFailed && (
                  <div className="pf-tools">
                    <div className="pf-note" role="alert" style={{ flex: 1 }}>
                      <span>{t("numbersFailed")}</span>
                      <button type="button" onClick={refresh}>
                        {tPanel("today.retry")}
                      </button>
                    </div>
                  </div>
                )}
                <NumbersTable {...table} read={numbers !== null} />
              </>
            )}
          </PfPanel>
        ) : tab === "courses" ? (
          <CourseLens view={course as Exclude<CourseView, "platforms" | "space" | "margin">} {...table} rows={all} />
        ) : whatsapp === "messages" ? (
          <Messages />
        ) : whatsapp === "gateway" ? (
          <Gateway />
        ) : (
          <LinkGuide />
        )}
      </div>
    </>
  );
}

/** A product's own views, under the tabs: the design's row of small buttons. */
function Views<K extends string>({ label, keys, current, name, onPick }: { label: string; keys: readonly K[]; current: K; name: (key: K) => string; onPick: (key: K) => void }) {
  return (
    <div className="pf-saved" role="group" aria-label={label} data-testid="product-views">
      {keys.map((key) => (
        <button key={key} type="button" aria-pressed={key === current} onClick={() => onPick(key)} data-testid={`view-${key}`}>
          {name(key)}
        </button>
      ))}
    </div>
  );
}

export interface ProductTable {
  rows: readonly ProductRow[];
  resetKey: string;
  page: number;
  onPage: (page: number) => void;
  empty: ReactNode;
}

export const useEnd = () => {
  const locale = useLocale();
  return (end: string | null) => (end === null ? "—" : longDay(end, locale));
};

/** The first two cells of every product's table. */
export function useFirstColumns(tab: "services" | "courses" = "services"): PfColumn<ProductRow>[] {
  const t = useTranslations("platform.products");
  return [
    {
      key: "client",
      label: t("column.client"),
      cell: ({ client, home }) => <PfPerson name={client.name} home={home} subdomain={client.subdomain} owner={client.owner_name} href={clientTabHref(client.id, tab)} />,
    },
    { key: "health", label: t("column.status"), cell: (row) => <HealthTag status={row.status} trouble={row.trouble} /> },
  ];
}

function AcademiesTable(table: ProductTable) {
  const t = useTranslations("platform.products");
  const tKind = useTranslations("platform.clients.kind");
  const locale = useLocale();
  const end = useEnd();
  const columns: PfColumn<ProductRow>[] = [
    ...useFirstColumns(),
    { key: "kind", label: t("column.kind"), cell: ({ home }) => tKind(home ?? "video") },
    { key: "students", label: t("column.students"), cell: ({ client }) => formatNumber(client.student_count, locale) },
    { key: "end", label: t("column.end"), cell: (row) => end(row.end) },
  ];
  return <PfTable columns={columns} {...table} rowKey={(row) => row.client.id} href={(row) => clientTabHref(row.client.id, "services")} data-testid="academies-table" />;
}
