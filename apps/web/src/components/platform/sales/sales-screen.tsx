"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { SalesLead } from "@/lib/sales-api";
import { CostsPanel } from "../costs/costs-panel";
import { PageHead } from "../page-head";
import { PfTabs } from "../parts";
import { usePlatformData } from "../platform-data";
import { useAddress } from "../use-address";
import { BookingsTab } from "./bookings-tab";
import { LeadDrawer } from "./lead-drawer";
import { NewLeadDialog } from "./lead-form";
import { LeadsTab } from "./leads-tab";
import { SALES_TABS, type SalesTab } from "./rules";
import { useLeads } from "./use-leads";

const tabHref = (tab: SalesTab) => (tab === "leads" ? "/admin/sales" : `/admin/sales?tab=${tab}`);

/** «المبيعات والتسويق»: who asked, the demos booked, who is trying the system, and what the campaigns brought. */
export function SalesScreen() {
  const t = useTranslations("platform.sales");
  const tPanel = useTranslations("platform");
  const { scope, refresh } = usePlatformData();
  const data = useLeads();
  const [address, set] = useAddress(["tab", "q", "product", "stage", "source", "lead", "booking", "page"]);
  const tab: SalesTab = SALES_TABS.find((key) => key === address.tab) ?? "leads";
  const [adding, setAdding] = useState<Partial<SalesLead> | null>(null);
  const [booking, setBooking] = useState(false);
  // A tab's filters are its own: a product of the leads is not one of the bookings.
  const go = (next: SalesTab) => set({ tab: next === "leads" ? "" : next, product: "", stage: "", source: "", booking: "", page: "" });
  const books = tab === "bookings";

  return (
    <>
      <PageHead
        title={tPanel("section.sales")}
        sub={tPanel(`scope.${scope}`)}
        action={
          <button type="button" className="pf-btn pf-primary" onClick={() => (books ? setBooking(true) : setAdding({}))} data-testid="sales-new">
            <Plus size={17} aria-hidden />
            {t(books ? "bookDemo" : "addLead")}
          </button>
        }
      />
      <div className="pf-ui pf-pile" data-testid="sales">
        <PfTabs
          label={tPanel("section.sales")}
          current={tab}
          tabs={SALES_TABS.map((key) => ({ key, label: t(`tab.${key}`), href: tabHref(key) }))}
          onPick={(key) => go(key as SalesTab)}
          data-testid="sales-tabs"
        />
        {tab === "campaigns" ? (
          <CostsPanel ads />
        ) : books ? (
          <BookingsTab search={address.q} product={address.product} open={address.booking} booking={booking} onBooking={setBooking} set={set} onLead={setAdding} />
        ) : (
          <LeadsTab data={data} trials={tab === "trials"} address={address} set={set} />
        )}
      </div>

      {address.lead !== "" && (
        <LeadDrawer
          key={address.lead}
          id={address.lead}
          row={data.leads?.find((lead) => lead.id === address.lead)}
          onClose={() => set({ lead: "" })}
          onSaved={data.keep}
          onDeleted={(id) => {
            data.drop(id);
            set({ lead: "" });
          }}
        />
      )}
      {adding !== null && (
        <NewLeadDialog
          known={adding}
          onClose={() => setAdding(null)}
          onAdded={(lead) => {
            data.keep(lead);
            refresh();
            // What came from a booking or a site request opens as the lead it became.
            if (tab !== "leads") set({ tab: "", product: "", booking: "", lead: lead.id });
          }}
        />
      )}
    </>
  );
}
