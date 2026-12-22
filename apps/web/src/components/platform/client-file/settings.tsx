"use client";

import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ClientDeletedTab } from "@/components/clients/client-deleted";
import { ClientSettingsForm } from "@/components/clients/client-settings";
import { clientTabHref, clientViewHref, displayHost, subdomainUrl, type ClientView } from "@/components/clients/client-summary";
import { ClientToolsTab } from "@/components/clients/client-tools";
import { useToast } from "@/components/ui/toast";
import { suspendAcademy, trashClient, updateAcademyOwner } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { PfFormDialog, type PfField } from "../form-dialog";
import { PfBack, PfDetail, PfPanel } from "../parts";
import { StatusTag } from "../person";
import { useClientFile } from "./context";
import { EditDialog, ReactivateDialog } from "./identity";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** «الإعدادات»: who owns the account and how they sign in, whether it runs, and taking it away. */
export function SettingsTab({ view }: { view: ClientView | null }) {
  const t = useTranslations("platform.file");
  const { id, data, reload } = useClientFile();

  if (view !== null) {
    return (
      <div className="pf-pile" data-testid={`view-${view}`}>
        <PfBack href={clientTabHref(id, "settings")}>{t("tab.settings")}</PfBack>
        {view === "brand" && <ClientSettingsForm client={data.client} onSaved={reload} />}
        {view === "tools" && <ClientToolsTab clientId={id} />}
        {view === "deleted" && <ClientDeletedTab clientId={id} />}
      </div>
    );
  }
  return (
    <div className="pf-pile" data-testid="client-settings">
      <ManagePanel />
      <FactsPanel />
    </div>
  );
}

type Dialog = "edit" | "login" | "suspend" | "reactivate" | "delete";

function ManagePanel() {
  const t = useTranslations("platform.file");
  const tClients = useTranslations("platform.clients");
  const { can } = useAuth();
  const { id, data, status } = useClientFile();
  const [open, setOpen] = useState<Dialog | null>(null);
  const close = () => setOpen(null);
  const { client, summary, modules } = data;
  const owner = summary.owner;
  const address = subdomainUrl(client.subdomain);
  const configures = can("academy.configure");
  const runsLessons = modules.some((m) => m.module === "MANAGEMENT");

  return (
    <PfPanel title={t("settings.title")} data-testid="client-manage">
      <div className="pf-pad">
        <PfDetail
          label={t("settings.owner")}
          hint={owner?.phone ? <span dir="ltr">{owner.phone}</span> : undefined}
          action={
            configures &&
            owner !== null && (
              <button type="button" className="pf-btn" onClick={() => setOpen("edit")} data-testid="edit-owner">
                {t("edit")}
              </button>
            )
          }
        >
          {owner?.full_name ?? tClients("noOwner")}
        </PfDetail>
        {owner !== null && (
          <PfDetail
            label={t("settings.login")}
            hint={t("settings.loginHint")}
            action={
              configures && (
                <button type="button" className="pf-btn" onClick={() => setOpen("login")} data-testid="edit-login">
                  {t("change")}
                </button>
              )
            }
          >
            <span dir="ltr">{owner.email}</span>
          </PfDetail>
        )}
        {configures && (
          <PfDetail
            label={t("settings.brand")}
            hint={client.brand_display_name ?? undefined}
            action={
              <Link href={clientViewHref(id, "brand")} className="pf-btn" data-testid="open-brand">
                {t("edit")}
              </Link>
            }
          >
            <span dir="ltr">{address === null ? "—" : displayHost(address)}</span>
          </PfDetail>
        )}
        <PfDetail
          label={t("settings.status")}
          action={
            can("academy.suspend") &&
            status !== "DELETED" && (
              <button
                type="button"
                className="pf-btn"
                onClick={() => setOpen(status === "SUSPENDED" ? "reactivate" : "suspend")}
                data-testid={status === "SUSPENDED" ? "settings-reactivate" : "client-suspend"}
              >
                {t(status === "SUSPENDED" ? "reactivate" : "suspend")}
              </button>
            )
          }
        >
          <StatusTag status={status} />
        </PfDetail>
        {can("platform.manage") && runsLessons && (
          <PfDetail
            label={t("settings.tools")}
            hint={t("settings.toolsHint")}
            action={
              <Link href={clientViewHref(id, "tools")} className="pf-btn" data-testid="open-tools">
                {t("settings.preview")}
              </Link>
            }
          />
        )}
        {can("platform.manage") && (
          <PfDetail
            label={t("settings.deleted")}
            hint={t("settings.deletedHint")}
            action={
              <Link href={clientViewHref(id, "deleted")} className="pf-btn" data-testid="open-deleted">
                {t("open")}
              </Link>
            }
          />
        )}
        {can("academy.delete") && status !== "DELETED" && (
          <PfDetail
            label={t("settings.trash")}
            hint={t("settings.trashHint")}
            action={
              <button type="button" className="pf-btn pf-danger" onClick={() => setOpen("delete")} data-testid="client-trash-open">
                <Trash2 size={17} aria-hidden />
                {t("settings.delete")}
              </button>
            }
          />
        )}
      </div>
      {open === "edit" && <EditDialog onClose={close} />}
      {open === "login" && <LoginDialog onClose={close} />}
      {open === "suspend" && <SuspendDialog onClose={close} />}
      {open === "reactivate" && <ReactivateDialog onClose={close} />}
      {open === "delete" && <TrashDialog onClose={close} />}
    </PfPanel>
  );
}

/** The owner's sign-in. The password is set here directly and told to the owner by us: no message is sent. */
function LoginDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.file.settings");
  const tFile = useTranslations("platform.file");
  const toast = useToast();
  const { id, data, reload } = useClientFile();
  const email = data.summary.owner?.email ?? "";
  const fields: PfField[] = [
    { name: "email", label: t("email"), type: "email", value: email },
    { name: "password", label: t("password"), hint: t("passwordHint"), type: "text", dir: "ltr", optional: true, autoComplete: "new-password" },
  ];
  return (
    <PfFormDialog
      title={t("login")}
      explain={t("loginExplain")}
      fields={fields}
      submit={tFile("saveChanges")}
      onClose={onClose}
      onSubmit={async ({ email: typed = "", password }) => {
        const next = typed.toLowerCase();
        if (!EMAIL.test(next)) throw new Error(t("emailWrong"));
        if (password && password.length < 8) throw new Error(t("passwordShort"));
        const patch = { ...(next !== email.toLowerCase() ? { email: next } : {}), ...(password ? { password } : {}) };
        if (Object.keys(patch).length === 0) return;
        await updateAcademyOwner(id, patch);
        toast.success(tFile("saved"));
        reload();
      }}
      data-testid="login-dialog"
    />
  );
}

function SuspendDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.file");
  const toast = useToast();
  const { id, data, reload } = useClientFile();
  return (
    <PfFormDialog
      title={t("statusTitle")}
      explain={t("suspendExplain", { name: data.client.name })}
      fields={[{ name: "reason", label: t("reason"), type: "area", maxLength: 500 }]}
      submit={t("suspend")}
      danger
      onClose={onClose}
      onSubmit={async ({ reason }) => {
        await suspendAcademy(id, reason);
        toast.success(t("suspendedDone", { name: data.client.name }));
        reload();
      }}
      data-testid="suspend-dialog"
    />
  );
}

/** The delete that can be undone: every row stays, and it comes back from «المحذوفون». */
function TrashDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.file");
  const toast = useToast();
  const router = useRouter();
  const { id, data } = useClientFile();
  return (
    <PfFormDialog
      title={t("settings.delete")}
      explain={t("settings.trashExplain", { name: data.client.name })}
      fields={[{ name: "reason", label: t("reason"), type: "area", maxLength: 500 }]}
      submit={t("settings.trashConfirm")}
      danger
      onClose={onClose}
      onSubmit={async ({ reason }) => {
        await trashClient(id, reason);
        toast.success(t("settings.trashed", { name: data.client.name }));
        router.replace("/admin/clients");
      }}
      data-testid="trash-dialog"
    />
  );
}

/** What the client itself decides, read here when someone asks on a call. */
function FactsPanel() {
  const t = useTranslations("platform.file.settings");
  const tGrouping = useTranslations("clients.detail.overview.grouping");
  const locale = useLocale();
  const { client } = useClientFile().data;
  const grouping = client.invoice_grouping === "PER_GUARDIAN" || client.invoice_grouping === "PER_STUDENT" ? tGrouping(client.invoice_grouping) : client.invoice_grouping;
  return (
    <PfPanel title={t("own")} data-testid="client-own-settings">
      <div className="pf-pad">
        <PfDetail label={t("currency")}>{client.default_currency}</PfDetail>
        <PfDetail label={t("timezone")}>
          <span dir="ltr">{client.timezone}</span>
        </PfDetail>
        {client.client_type === "MANAGEMENT" && (
          <>
            <PfDetail label={t("billingDay")}>{t("billingDayValue", { day: formatNumber(client.billing_day, locale) })}</PfDetail>
            <PfDetail label={t("grouping")}>{grouping}</PfDetail>
          </>
        )}
      </div>
    </PfPanel>
  );
}
