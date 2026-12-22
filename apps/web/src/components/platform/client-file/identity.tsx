"use client";

import { ArchiveRestore, CreditCard, LogIn, SquarePen, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/ui/toast";
import { deleteClient, enterAcademy, reactivateAcademy, restoreClient, updateAcademy, updateAcademyOwner } from "@/lib/api";
import { PfFormDialog, type PfField } from "../form-dialog";
import { longDay } from "../format";
import { PfPanel } from "../parts";
import { HealthTag, PfPerson, StatusTag } from "../person";
import { usePlatformData } from "../platform-data";
import { ProofReview } from "../proof-review";
import { useSubscriptionActions } from "../subscription-actions";
import { useClientFile } from "./context";

/** Who the client is, how it stands, and the three things done to it most: go in, correct its details, take its money. */
export function Identity() {
  const t = useTranslations("platform.file");
  const tKind = useTranslations("platform.clients.kind");
  const { can } = useAuth();
  const { data, home, status, trouble, account, subscriber, reload } = useClientFile();
  const { sources } = usePlatformData();
  const { start, dialogs } = useSubscriptionActions(reload);
  const [open, setOpen] = useState<"enter" | "edit" | "proof" | null>(null);
  const close = () => setOpen(null);
  const { client, summary } = data;
  const deleted = status === "DELETED";
  const proof = account?.submissions.find((p) => p.status === "PENDING") ?? null;
  const dues = sources.dues ? [...sources.dues.late, ...sources.dues.week, ...sources.dues.month] : [];

  return (
    <>
      <section className="pf-panel pf-identity" data-testid="client-identity">
        <PfPerson name={client.name} home={home} subdomain={client.subdomain} owner={summary.owner?.full_name ?? null} logo={client.brand_logo_url} />
        <StatusTag status={status} />
        {trouble !== null && trouble !== "deleted" && trouble !== "suspended" && <HealthTag status={status} trouble={trouble} />}
        <span>{tKind(home ?? "video")}</span>
        <div className="pf-grow" />
        {can("academy.enter") && (
          <button type="button" className="pf-btn" onClick={() => setOpen("enter")} data-testid="client-enter">
            <LogIn size={17} aria-hidden />
            {t("enter")}
          </button>
        )}
        {!deleted && can("academy.configure") && (
          <button type="button" className="pf-btn" onClick={() => setOpen("edit")} data-testid="client-edit">
            <SquarePen size={17} aria-hidden />
            {t("edit")}
          </button>
        )}
        {!deleted && account !== undefined && (
          <button
            type="button"
            className="pf-btn pf-primary"
            onClick={() => (proof !== null ? setOpen("proof") : start(subscriber, account === null ? "agree" : "pay"))}
            data-testid="client-money"
          >
            <CreditCard size={17} aria-hidden />
            {t(proof !== null ? "reviewProof" : account === null ? "agree" : "pay")}
          </button>
        )}
      </section>
      {open === "enter" && <EnterDialog onClose={close} />}
      {open === "edit" && <EditDialog onClose={close} />}
      {open === "proof" && proof !== null && (
        <ProofReview
          proof={proof}
          dues={dues.filter((due) => due.client_id === proof.client_id)}
          onClose={close}
          onDone={() => {
            close();
            reload();
          }}
        />
      )}
      {dialogs}
    </>
  );
}

/** Going in is a move into the client's own workspace, and everything done there is recorded under our name. */
function EnterDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.file");
  const router = useRouter();
  const { refresh } = useAuth();
  const { id, data } = useClientFile();
  return (
    <PfFormDialog
      title={t("enterTitle")}
      explain={t("enterExplain", { name: data.client.name })}
      submit={t("enter")}
      onClose={onClose}
      onSubmit={async () => {
        await enterAcademy(id);
        await refresh();
        // Straight to the client's own home: the school dashboard's reads are all refused on a course platform.
        const type = data.client.client_type;
        router.push(type === "LMS" ? "/lms" : type === "VIDEO" ? "/video-classroom" : "/dashboard");
      }}
      data-testid="enter-dialog"
    />
  );
}

/** The client's name, and who to call there. Only what was changed is sent. */
export function EditDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.file");
  const toast = useToast();
  const { id, data, reload } = useClientFile();
  const { client, summary } = data;
  const owner = summary.owner;
  const fields: PfField[] = [
    { name: "name", label: t("field.name"), value: client.name, maxLength: 120 },
    ...(owner === null
      ? []
      : [
          { name: "owner", label: t("field.owner"), value: owner.full_name, maxLength: 120 },
          { name: "phone", label: t("field.phone"), type: "tel" as const, value: owner.phone ?? "", optional: true, maxLength: 32 },
        ]),
  ];
  return (
    <PfFormDialog
      title={t("editTitle")}
      explain={owner === null ? t("noOwnerYet") : undefined}
      fields={fields}
      submit={t("saveChanges")}
      onClose={onClose}
      onSubmit={async ({ name, owner: ownerName, phone }) => {
        const person = {
          ...(owner !== null && ownerName !== owner.full_name ? { full_name: ownerName } : {}),
          ...(owner !== null && phone !== (owner.phone ?? "") ? { phone: phone || null } : {}),
        };
        const renamed = name !== client.name;
        if (renamed) await updateAcademy(id, { name });
        try {
          if (Object.keys(person).length > 0) await updateAcademyOwner(id, person);
        } finally {
          // The name may be in even when the owner's details were refused.
          if (renamed || Object.keys(person).length > 0) reload();
        }
        toast.success(t("saved"));
      }}
      data-testid="edit-dialog"
    />
  );
}

/** Suspended: since when and why, with the way back beside it. */
export function SuspendedNotice() {
  const t = useTranslations("platform.file");
  const locale = useLocale();
  const { can } = useAuth();
  const { data } = useClientFile();
  const [open, setOpen] = useState(false);
  const { suspended_at: since, suspended_reason: reason } = data.client;
  return (
    <>
      <div className="pf-note" role="status" data-testid="client-suspended">
        <span>
          {since === null ? t("suspended") : t("suspendedSince", { date: longDay(since, locale) })}
          {reason !== null && reason !== "" && ` · ${reason}`}
        </span>
        {can("academy.suspend") && (
          <button type="button" onClick={() => setOpen(true)} data-testid="client-reactivate">
            {t("reactivate")}
          </button>
        )}
      </div>
      {open && <ReactivateDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function ReactivateDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.file");
  const toast = useToast();
  const { id, data, reload } = useClientFile();
  return (
    <PfFormDialog
      title={t("statusTitle")}
      explain={t("reactivateExplain")}
      submit={t("reactivate")}
      onClose={onClose}
      onSubmit={async () => {
        await reactivateAcademy(id);
        toast.success(t("reactivated", { name: data.client.name }));
        reload();
      }}
      data-testid="reactivate-dialog"
    />
  );
}

/** «حساب محذوف»: it left the lists and nobody there signs in; it comes back as it was, or goes for good. */
export function DeletedNotice() {
  const t = useTranslations("platform.file");
  const locale = useLocale();
  const { can } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const { id, data, reload } = useClientFile();
  const { client } = data;
  const [open, setOpen] = useState<"restore" | "purge" | null>(null);
  const date = longDay(client.deleted_at, locale);

  return (
    <PfPanel title={t("deletedTitle")} data-testid="client-deleted">
      <div className="pf-pad">
        <p>{client.deleted_by_name ? t("deletedBy", { date, name: client.deleted_by_name }) : t("deletedOn", { date })}</p>
        {can("academy.delete") && (
          <div className="pf-tools pf-plain">
            <button type="button" className="pf-btn" onClick={() => setOpen("restore")} data-testid="client-restore">
              <ArchiveRestore size={17} aria-hidden />
              {t("restore")}
            </button>
            <button type="button" className="pf-btn pf-danger" onClick={() => setOpen("purge")} data-testid="client-delete-open">
              <Trash2 size={17} aria-hidden />
              {t("purge")}
            </button>
          </div>
        )}
      </div>
      {open === "restore" && (
        <PfFormDialog
          title={t("restore")}
          explain={t("restoreExplain", { name: client.name })}
          submit={t("restore")}
          onClose={() => setOpen(null)}
          onSubmit={async () => {
            await restoreClient(id);
            toast.success(t("restored", { name: client.name }));
            reload();
          }}
          data-testid="restore-dialog"
        />
      )}
      {open === "purge" && (
        <PfFormDialog
          title={t("purge")}
          explain={t("purgeExplain", { name: client.name })}
          fields={[{ name: "typed", label: t("purgeType", { name: client.name }), maxLength: 200 }]}
          submit={t("purge")}
          danger
          onClose={() => setOpen(null)}
          onSubmit={async ({ typed }) => {
            // The server asks for the name again: this only answers sooner.
            if (typed !== client.name.trim()) throw new Error(t("purgeMismatch"));
            await deleteClient(id, typed);
            toast.success(t("purged", { name: client.name }));
            router.replace("/admin/clients/deleted");
          }}
          data-testid="purge-dialog"
        />
      )}
    </PfPanel>
  );
}
