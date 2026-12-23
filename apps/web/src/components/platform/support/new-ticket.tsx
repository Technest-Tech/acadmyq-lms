"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { useComposer } from "@/components/support/support-ui";
import { useToast } from "@/components/ui/toast";
import { logSupportRequest, type SupportKind, type SupportPriority, type SupportStatus } from "@/lib/support-api";
import { PfFormDialog, type PfField } from "../form-dialog";
import { usePlatformData } from "../platform-data";
import { belongsTo } from "../scope";
import { PickFiles } from "./files";

/**
 * «طلب دعم جديد»: something a client asked for by phone or chat, or work already done for it. It shows on the
 * client's own support page as written by the team.
 */
export function NewTicketDialog({ client, onClose, onAdded }: { client?: { id: string; name: string }; onClose: () => void; onAdded: (id: string) => void }) {
  const t = useTranslations("platform.support");
  const tKind = useTranslations("support.kind");
  const toast = useToast();
  const composer = useComposer();
  const { sources, scope } = usePlatformData();
  const clients = useMemo(
    () => sources.clients.filter((row) => belongsTo(row, scope)).sort((a, b) => a.name.localeCompare(b.name)),
    [sources.clients, scope],
  );

  const fields: PfField[] = [
    ...(client === undefined ? [{ name: "client", label: t("column.client"), type: "select", options: [{ value: "", label: t("new.pick") }, ...clients.map((row) => ({ value: row.id, label: row.name }))] } satisfies PfField] : []),
    { name: "title", label: t("new.subject"), maxLength: 200 },
    { name: "kind", label: t("kind"), type: "select", value: "PROBLEM", options: (["PROBLEM", "CHANGE"] as const).map((value) => ({ value, label: tKind(value) })) },
    { name: "priority", label: t("column.priority"), type: "select", value: "NORMAL", options: (["NORMAL", "URGENT"] as const).map((value) => ({ value, label: t(`priority.${value}`) })) },
    {
      name: "status",
      label: t("column.status"),
      type: "select",
      value: "NEW",
      options: (["NEW", "IN_PROGRESS", "DONE"] as const).map((value) => ({ value, label: t(`status.${value}`) })),
      hint: t("new.doneHint"),
    },
    { name: "body", label: t("new.details"), type: "area", maxLength: 5000, optional: true },
  ];

  return (
    <PfFormDialog
      title={t("new.title")}
      explain={client === undefined ? t("new.shows") : `${client.name} · ${t("new.shows")}`}
      fields={fields}
      submit={t("new.do")}
      onClose={onClose}
      onSubmit={async ({ client: chosen = "", title = "", kind, priority, status, body = "" }) => {
        const academyId = client?.id ?? chosen;
        const { request } = await logSupportRequest({
          academyId,
          kind: kind as SupportKind,
          title,
          body,
          status: status as SupportStatus,
          priority: priority as SupportPriority,
          files: composer.files,
        });
        toast.success(t("new.done", { name: client?.name ?? clients.find((row) => row.id === academyId)?.name ?? "" }));
        onAdded(request.id);
      }}
      data-testid="new-ticket"
    >
      <PickFiles composer={composer} />
      {composer.error !== null && (
        <p className="pf-warn" role="alert">
          {composer.error}
        </p>
      )}
    </PfFormDialog>
  );
}
