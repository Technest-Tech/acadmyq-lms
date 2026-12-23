"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { addGuide, changeGuide, removeGuide } from "@/lib/company-api";
import { PfFormDialog } from "../form-dialog";
import { PfPanel } from "../parts";
import { usePlatformData } from "../platform-data";
import type { CompanyGuide } from "../types";

/** What the panel already explains by itself, under what the office wrote. */
const READY = ["activate", "video", "whatsapp"] as const;

/** «دليل المهام»: how a thing is done here, in the office's own words. Clients never see it. */
export function Guides() {
  const t = useTranslations("platform.support.guides");
  const { sources, keepCompany } = usePlatformData();
  const [writing, setWriting] = useState<CompanyGuide | "new" | null>(null);
  const [removing, setRemoving] = useState<CompanyGuide | null>(null);
  const guide = writing === "new" ? null : writing;

  return (
    <PfPanel
      title={t("title")}
      action={
        <button type="button" className="pf-btn" disabled={sources.company === null} onClick={() => setWriting("new")} data-testid="guide-add">
          <Plus size={17} aria-hidden />
          {t("add")}
        </button>
      }
      data-testid="guides"
    >
      <div className="pf-pad pf-guides">
        {(sources.company?.guides ?? []).map((row) => (
          <details key={row.id} data-testid="guide">
            <summary>{row.title}</summary>
            <p dir="auto">{row.body}</p>
            <div className="pf-acts" style={{ marginTop: 10 }}>
              <button type="button" className="pf-btn" onClick={() => setWriting(row)} data-testid="guide-edit">
                {t("edit")}
              </button>
              <button type="button" className="pf-btn pf-danger" onClick={() => setRemoving(row)} data-testid="guide-remove">
                {t("remove")}
              </button>
            </div>
          </details>
        ))}
        {READY.map((key) => (
          <details key={key}>
            <summary>{t(`ready.${key}.title`)}</summary>
            <p>{t(`ready.${key}.body`)}</p>
          </details>
        ))}
      </div>
      {writing !== null && (
        <PfFormDialog
          title={t(guide === null ? "add" : "edit")}
          fields={[
            { name: "title", label: t("name"), value: guide?.title ?? "", maxLength: 160 },
            { name: "body", label: t("body"), type: "area", value: guide?.body ?? "", maxLength: 4000 },
          ]}
          submit={t("save")}
          onClose={() => setWriting(null)}
          onSubmit={async ({ title = "", body = "" }) => keepCompany(guide === null ? await addGuide({ title, body }) : await changeGuide(guide.id, { title, body }))}
          data-testid="guide-form"
        />
      )}
      {removing !== null && (
        <PfFormDialog
          title={t("removeTitle")}
          explain={removing.title}
          submit={t("remove")}
          danger
          onClose={() => setRemoving(null)}
          onSubmit={async () => keepCompany(await removeGuide(removing.id))}
          data-testid="guide-remove-confirm"
        />
      )}
    </PfPanel>
  );
}
