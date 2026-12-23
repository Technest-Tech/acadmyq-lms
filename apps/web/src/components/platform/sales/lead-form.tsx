"use client";

import { useTranslations } from "next-intl";
import { markWork } from "@/lib/company-api";
import {
  addSalesLeadEvent,
  createSalesLead,
  SALES_KINDS,
  SALES_SOURCES,
  SALES_STAGES,
  updateSalesLead,
  type SalesKind,
  type SalesLead,
  type SalesSource,
  type SalesStage,
} from "@/lib/sales-api";
import { PfFormDialog, type PfField } from "../form-dialog";
import { deskToday, usePlatformData } from "../platform-data";
import { LEAD_SCOPE, type Scope } from "../scope";
import { useTeam } from "../use-team";
import { cleanPhone, leadName } from "./rules";

const kindOf = (scope: Scope): SalesKind => SALES_KINDS.find((kind) => LEAD_SCOPE[kind] === scope) ?? "UNKNOWN";

/** What a lead's own form asks for, whether it is being added or corrected. */
function useLeadFields() {
  const t = useTranslations("platform.sales");
  const kinds = SALES_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }));
  const sources = SALES_SOURCES.map((value) => ({ value, label: t(`source.${value}`) }));
  const text = (value: string | null | undefined) => value ?? "";

  const main = (lead: Partial<SalesLead>): PfField[] => [
    { name: "name", label: t("form.name"), value: text(lead.name), maxLength: 120 },
    { name: "academy_name", label: t("form.academy"), value: text(lead.academy_name), maxLength: 160, optional: true },
    { name: "phone", label: t("form.phone"), type: "tel", value: text(lead.phone), maxLength: 30, optional: true },
    { name: "kind", label: t("column.product"), type: "select", options: kinds, value: lead.kind },
    { name: "source", label: t("column.source"), type: "select", options: sources, value: lead.source ?? "FACEBOOK_AD" },
  ];
  const rest = (lead: Partial<SalesLead>): PfField[] => [
    { name: "handle", label: t("form.handle"), value: text(lead.handle), dir: "ltr", maxLength: 80, hint: t("form.handleHint"), optional: true },
    { name: "students", label: t("form.students"), type: "number", min: 0, value: lead.students_count == null ? "" : String(lead.students_count), dir: "ltr", optional: true },
    { name: "offer", label: t("form.offer"), value: text(lead.offer), maxLength: 300, hint: t("form.offerHint"), optional: true },
    { name: "note", label: t("form.note"), type: "area", value: text(lead.note), maxLength: 2000, optional: true },
  ];

  /** What was typed, as the server reads it: an empty box is null. */
  const read = (values: Record<string, string>) => {
    const or = (key: string) => (values[key] ? values[key] : null);
    const phone = cleanPhone(values.phone ?? "");
    if (phone === null) throw new Error(t("form.wrongPhone"));
    const students = or("students");
    if (students !== null && !/^\d{1,6}$/.test(students)) throw new Error(t("form.wrongStudents"));
    return {
      name: values.name ?? "",
      academy_name: or("academy_name"),
      phone: phone === "" ? null : phone,
      kind: (values.kind ?? "UNKNOWN") as SalesKind,
      source: (values.source ?? "OTHER") as SalesSource,
      handle: or("handle"),
      students_count: students === null ? null : Number(students),
      offer: or("offer"),
      note: or("note"),
    };
  };

  return { main, rest, read };
}

/** «فرصة بيع جديدة», empty or with what someone already wrote to us. */
export function NewLeadDialog({ known = {}, onClose, onAdded }: { known?: Partial<SalesLead>; onClose: () => void; onAdded: (lead: SalesLead) => void }) {
  const t = useTranslations("platform.sales");
  const { now, scope } = usePlatformData();
  const { main, rest, read } = useLeadFields();
  const start: Partial<SalesLead> = { kind: kindOf(scope), ...known };
  return (
    <PfFormDialog
      title={t("newLead")}
      fields={[...main(start), { name: "follow", label: t("form.follow"), type: "date", value: deskToday(now), optional: true }]}
      more={{ label: t("form.more"), fields: rest(start) }}
      submit={t("add")}
      onClose={onClose}
      onSubmit={async (values) => onAdded((await createSalesLead({ ...read(values), follow_up_on: values.follow || null })).lead)}
      data-testid="new-lead"
    />
  );
}

export function EditLeadDialog({ lead, onClose, onSaved }: { lead: SalesLead; onClose: () => void; onSaved: (lead: SalesLead) => void }) {
  const t = useTranslations("platform.sales");
  const { main, rest, read } = useLeadFields();
  const lost = lead.stage === "LOST";
  return (
    <PfFormDialog
      title={t("editLead")}
      fields={[
        ...main(lead),
        ...rest(lead),
        ...(lost ? [{ name: "lost", label: t("lostWhy"), type: "area", value: lead.lost_reason ?? "", maxLength: 300, optional: true } satisfies PfField] : []),
      ]}
      submit={t("save")}
      onClose={onClose}
      onSubmit={async (values) => onSaved((await updateSalesLead(lead.id, { ...read(values), ...(lost ? { lost_reason: values.lost || null } : {}) })).lead)}
      data-testid="edit-lead"
    />
  );
}

/** «تحديث فرصة البيع»: what is touched after every conversation, in one go. */
export function UpdateLeadDialog({ lead, onClose, onSaved }: { lead: SalesLead; onClose: () => void; onSaved: (lead: SalesLead) => void }) {
  const t = useTranslations("platform.sales");
  const { sources, keepCompany } = usePlatformData();
  const team = useTeam();
  const item = `lead:${lead.id}`;
  const holder = sources.company?.marks.find((mark) => mark.item === item)?.member_id ?? "";

  return (
    <PfFormDialog
      title={t("updateTitle")}
      explain={leadName(lead)}
      fields={[
        { name: "stage", label: t("column.stage"), type: "select", value: lead.stage, options: SALES_STAGES.map((value) => ({ value, label: t(`stage.${value}`) })) },
        { name: "follow", label: t("form.follow"), type: "date", value: lead.follow_up_on ?? "", optional: true },
        ...(team.on ? [{ name: "member", label: t("column.owner"), type: "select", value: holder, options: team.options, optional: true } satisfies PfField] : []),
        { name: "note", label: t("noteOrLoss"), type: "area", value: lead.stage === "LOST" ? (lead.lost_reason ?? "") : "", maxLength: 300, optional: true },
      ]}
      submit={t("saveChanges")}
      onClose={onClose}
      onSubmit={async ({ stage: chosen, follow, member = "", note = "" }) => {
        const stage = (chosen ?? lead.stage) as SalesStage;
        const lost = stage === "LOST";
        if (lost && note === "") throw new Error(t("lossNeeded"));
        let saved = (await updateSalesLead(lead.id, { stage, follow_up_on: follow || null, ...(lost ? { lost_reason: note } : {}) })).lead;
        if (team.on && member !== holder) keepCompany(await markWork({ item, member_id: member || null }));
        if (!lost && note !== "") saved = (await addSalesLeadEvent(lead.id, { kind: "NOTE", body: note })).lead;
        onSaved(saved);
      }}
      data-testid="update-lead"
    />
  );
}
