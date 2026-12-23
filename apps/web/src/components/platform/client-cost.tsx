"use client";

import { useTranslations } from "next-intl";
import { setClientCost } from "@/lib/company-api";
import { PfFormDialog } from "./form-dialog";
import { usePlatformData } from "./platform-data";

/** What one client costs to run, a month. Left empty it goes back to «not known», which is not the same as nothing. */
export function ClientCostDialog({ client, onClose }: { client: { id: string; name: string }; onClose: () => void }) {
  const t = useTranslations("platform.clientCost");
  const { sources, keepCompany } = usePlatformData();
  const known = sources.company?.client_costs.find((row) => row.client_id === client.id)?.monthly_minor ?? null;

  return (
    <PfFormDialog
      title={t("title", { name: client.name })}
      explain={t("explain")}
      fields={[{ name: "amount", label: t("amount"), type: "number", min: 0, dir: "ltr", optional: true, value: known === null ? "" : String(known / 100), hint: t("hint") }]}
      submit={t("save")}
      onClose={onClose}
      onSubmit={async ({ amount = "" }) => {
        const pounds = Number(amount);
        if (amount !== "" && !(Number.isFinite(pounds) && pounds >= 0)) throw new Error(t("wrong"));
        keepCompany(await setClientCost(client.id, amount === "" ? null : Math.round(pounds * 100)));
      }}
      data-testid="client-cost-form"
    />
  );
}
