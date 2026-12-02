"use client";

import { useTranslations } from "next-intl";
import { Field, fieldClass } from "@/components/admin/field";
import {
  SALES_KINDS,
  SALES_SOURCES,
  type SalesKind,
  type SalesLead,
  type SalesLeadPatch,
  type SalesSource,
} from "@/lib/sales-api";
import { cn } from "@/lib/utils";

/** What the form holds while it is being typed: every box a string, so an empty one stays empty. */
export interface LeadDraft {
  name: string;
  academy_name: string;
  phone: string;
  handle: string;
  source: SalesSource;
  kind: SalesKind;
  students_count: string;
  offer: string;
  note: string;
  lost_reason: string;
}

export const EMPTY_DRAFT: LeadDraft = {
  name: "",
  academy_name: "",
  phone: "",
  handle: "",
  source: "FACEBOOK_AD",
  kind: "UNKNOWN",
  students_count: "",
  offer: "",
  note: "",
  lost_reason: "",
};

export function draftOf(lead: SalesLead): LeadDraft {
  return {
    name: lead.name,
    academy_name: lead.academy_name ?? "",
    phone: lead.phone ?? "",
    handle: lead.handle ?? "",
    source: lead.source,
    kind: lead.kind,
    students_count: lead.students_count === null ? "" : String(lead.students_count),
    offer: lead.offer ?? "",
    note: lead.note ?? "",
    lost_reason: lead.lost_reason ?? "",
  };
}

/** The draft as the API reads it: trimmed, an empty box sent as null. */
export function patchOf(draft: LeadDraft): SalesLeadPatch & { name: string } {
  const text = (value: string) => (value.trim() === "" ? null : value.trim());
  const students = draft.students_count.trim();

  return {
    name: draft.name.trim(),
    academy_name: text(draft.academy_name),
    phone: text(draft.phone),
    handle: text(draft.handle),
    source: draft.source,
    kind: draft.kind,
    students_count: students === "" || Number.isNaN(Number(students)) ? null : Math.max(0, Math.round(Number(students))),
    offer: text(draft.offer),
    note: text(draft.note),
    lost_reason: text(draft.lost_reason),
  };
}

const areaClass = cn(fieldClass, "h-auto py-2 leading-relaxed");

/** The lead's own boxes — shared by "new lead" and the lead's page so the two can never drift. */
export function LeadFields({
  draft,
  onChange,
  showLostReason = false,
  idPrefix,
}: {
  draft: LeadDraft;
  onChange: (next: LeadDraft) => void;
  /** Only a lost lead has a reason to write down. */
  showLostReason?: boolean;
  idPrefix: string;
}) {
  const t = useTranslations("adminSales");
  const set = <K extends keyof LeadDraft>(key: K, value: LeadDraft[K]) => onChange({ ...draft, [key]: value });

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label={t("form.name")}>
        <input
          data-testid={`${idPrefix}-name`}
          className={fieldClass}
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          maxLength={160}
        />
      </Field>
      <Field label={t("form.academyName")}>
        <input
          data-testid={`${idPrefix}-academy`}
          className={fieldClass}
          value={draft.academy_name}
          onChange={(e) => set("academy_name", e.target.value)}
          maxLength={160}
        />
      </Field>
      <Field label={t("form.phone")}>
        <input
          data-testid={`${idPrefix}-phone`}
          className={fieldClass}
          dir="ltr"
          inputMode="tel"
          value={draft.phone}
          onChange={(e) => set("phone", e.target.value)}
          placeholder="+20 10 0000 0000"
          maxLength={40}
        />
      </Field>
      <Field label={t("form.handle")} hint={t("form.handleHint")}>
        <input
          data-testid={`${idPrefix}-handle`}
          className={fieldClass}
          dir="ltr"
          value={draft.handle}
          onChange={(e) => set("handle", e.target.value)}
          maxLength={80}
        />
      </Field>
      <Field label={t("form.kind")}>
        <select
          data-testid={`${idPrefix}-kind`}
          className={fieldClass}
          value={draft.kind}
          onChange={(e) => set("kind", e.target.value as SalesKind)}
        >
          {SALES_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`kind.${kind}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("form.students")}>
        <input
          data-testid={`${idPrefix}-students`}
          className={fieldClass}
          dir="ltr"
          inputMode="numeric"
          value={draft.students_count}
          onChange={(e) => set("students_count", e.target.value.replace(/[^\d]/g, ""))}
          maxLength={6}
        />
      </Field>
      <Field label={t("form.source")}>
        <select
          data-testid={`${idPrefix}-source`}
          className={fieldClass}
          value={draft.source}
          onChange={(e) => set("source", e.target.value as SalesSource)}
        >
          {SALES_SOURCES.map((source) => (
            <option key={source} value={source}>
              {t(`source.${source}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("form.offer")} hint={t("form.offerHint")}>
        <input
          data-testid={`${idPrefix}-offer`}
          className={fieldClass}
          value={draft.offer}
          onChange={(e) => set("offer", e.target.value)}
          maxLength={300}
        />
      </Field>
      <Field label={t("form.note")} className="sm:col-span-2">
        <textarea
          data-testid={`${idPrefix}-note`}
          className={areaClass}
          rows={2}
          value={draft.note}
          onChange={(e) => set("note", e.target.value)}
          maxLength={2000}
        />
      </Field>
      {showLostReason ? (
        <Field label={t("form.lostReason")} className="sm:col-span-2">
          <input
            data-testid={`${idPrefix}-lost-reason`}
            className={fieldClass}
            value={draft.lost_reason}
            onChange={(e) => set("lost_reason", e.target.value)}
            maxLength={300}
          />
        </Field>
      ) : null}
    </div>
  );
}
