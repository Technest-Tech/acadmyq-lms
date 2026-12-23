"use client";

import { useTranslations } from "next-intl";
import { useToast } from "@/components/ui/toast";
import { addMember, COMPANY_ROLES, type CompanyRole } from "@/lib/company-api";
import { PfFormDialog } from "../form-dialog";
import { usePlatformData } from "../platform-data";
import { isTaken } from "./rules";

/** «عضو جديد»: someone who works here. It is a name on the payroll and beside a task, not a login. */
export function NewMemberDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform.team");
  const tRole = useTranslations("platform.operations.team");
  const toast = useToast();
  const { sources, keepCompany } = usePlatformData();

  return (
    <PfFormDialog
      title={t("newMember")}
      explain={tRole("explain")}
      fields={[
        { name: "name", label: t("column.name"), maxLength: 120 },
        { name: "role", label: t("column.role"), type: "select", options: COMPANY_ROLES.map((role) => ({ value: role, label: tRole(`role.${role}`) })), value: "SUPPORT" },
        { name: "salary", label: t("monthlySalary"), type: "number", min: 0, dir: "ltr", value: "0" },
      ]}
      submit={t("save")}
      onClose={onClose}
      onSubmit={async ({ name = "", role, salary = "0" }) => {
        if (isTaken(sources.company?.members ?? [], name)) throw new Error(t("nameTaken"));
        const minor = salaryMinor(salary);
        if (minor === null) throw new Error(t("wrongSalary"));
        keepCompany(await addMember({ name, role: role as CompanyRole, salary_minor: minor }));
        toast.success(tRole("added", { name }));
      }}
      data-testid="member-form"
    />
  );
}

/** What was typed, in piastres; null when it is not an amount. Nothing is an amount: somebody may work without a salary. */
export function salaryMinor(typed: string): number | null {
  const pounds = Number(typed);
  return typed !== "" && Number.isFinite(pounds) && pounds >= 0 ? Math.round(pounds * 100) : null;
}
