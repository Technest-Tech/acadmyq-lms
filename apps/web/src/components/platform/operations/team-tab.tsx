"use client";

import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/ui/toast";
import { addMember, changeMember, COMPANY_ROLES, type CompanyRole } from "@/lib/company-api";
import { PfFormDialog } from "../form-dialog";
import { PfDialog, PfMore, PfPanel, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { isTaken } from "../team/rules";
import type { CompanyMember } from "../types";
import { Waiting } from "../waiting";
import { RolePowers } from "./role-powers";

/** The owner is not one of the people on the payroll: the row is drawn from who is signed in. */
const OWNER = "owner";
interface Row {
  id: string;
  name: string;
  /** Null = the owner. */
  member: CompanyMember | null;
}

/** «الفريق والصلاحيات»: who works here and at what, and what each built-in role may do inside the system. */
export function TeamTab() {
  const t = useTranslations("platform.operations.team");
  const tTeam = useTranslations("platform.team");
  const tPanel = useTranslations("platform");
  const toast = useToast();
  const { session } = useAuth();
  const { sources, known, keepCompany } = usePlatformData();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Row | null>(null);
  const rows: Row[] = [
    { id: OWNER, name: session?.user.fullName ?? "", member: null },
    ...(sources.company?.members ?? []).map((member) => ({ id: member.id, name: member.name, member })),
  ];
  const roles = COMPANY_ROLES.map((role) => ({ value: role, label: t(`role.${role}`) }));

  const columns: PfColumn<Row>[] = [
    { key: "name", label: t("column.name"), cell: (row) => <b>{row.name}</b> },
    { key: "role", label: t("column.role"), cell: ({ member }) => (member === null ? t("owner") : t(`role.${member.role}`)) },
    {
      key: "state",
      label: t("column.state"),
      cell: ({ member }) => {
        const active = member === null || member.active;
        return <PfTag tone={active ? "green" : "gray"}>{t(active ? "active" : "stopped")}</PfTag>;
      },
    },
    { key: "does", label: t("column.does"), cell: ({ member }) => t(`does.${member === null ? "OWNER" : member.role}`) },
  ];

  return (
    <div className="pf-pile" data-testid="team">
      <PfPanel
        title={t("title")}
        action={
          <button type="button" className="pf-btn" disabled={!known.has("company")} onClick={() => setAdding(true)} data-testid="member-add">
            <UserPlus size={17} aria-hidden />
            {t("add")}
          </button>
        }
      >
        {known.has("company") ? (
          <PfTable columns={columns} rows={rows} rowKey={(row) => row.id} onOpen={setOpen} data-testid="members" />
        ) : (
          <Waiting on="company" unread={tTeam("unread")} />
        )}
        <div className="pf-more-row">
          <PfMore href="/admin/team">{t("salaries")}</PfMore>
        </div>
      </PfPanel>

      <RolePowers />

      {adding && (
        <PfFormDialog
          title={t("add")}
          explain={t("explain")}
          fields={[
            { name: "name", label: t("column.name"), maxLength: 120 },
            { name: "role", label: t("column.role"), type: "select", options: roles, value: "SUPPORT" },
          ]}
          submit={t("save")}
          onClose={() => setAdding(false)}
          onSubmit={async ({ name = "", role }) => {
            if (isTaken(sources.company?.members ?? [], name)) throw new Error(tTeam("nameTaken"));
            keepCompany(await addMember({ name, role: role as CompanyRole, salary_minor: 0 }));
            toast.success(t("added", { name }));
          }}
        />
      )}
      {open?.member && (
        <PfFormDialog
          title={t("edit", { name: open.name })}
          explain={t("explain")}
          fields={[
            { name: "name", label: t("column.name"), maxLength: 120, value: open.name },
            { name: "role", label: t("column.role"), type: "select", options: roles, value: open.member.role },
            {
              name: "state",
              label: t("column.state"),
              type: "select",
              options: [
                { value: "on", label: t("active") },
                { value: "off", label: t("stopped") },
              ],
              value: open.member.active ? "on" : "off",
            },
          ]}
          submit={t("update")}
          onClose={() => setOpen(null)}
          onSubmit={async ({ name = "", role, state }) => {
            if (isTaken(sources.company?.members ?? [], name, open.id)) throw new Error(tTeam("nameTaken"));
            keepCompany(await changeMember(open.id, { name, role: role as CompanyRole, active: state === "on" }));
            toast.success(t("saved"));
          }}
        />
      )}
      {open !== null && open.member === null && (
        <PfDialog title={t("owner")} onClose={() => setOpen(null)}>
          <div className="pf-pad">{t("ownerNote")}</div>
          <div className="pf-foot">
            <button type="button" className="pf-btn pf-primary" onClick={() => setOpen(null)}>
              {tPanel("close")}
            </button>
          </div>
        </PfDialog>
      )}
    </div>
  );
}
