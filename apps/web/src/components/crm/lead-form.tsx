"use client";

import styles from "./workspace.module.css";
import {
  CalendarClock,
  StickyNote,
  User,
  GraduationCap,
  ChevronDown,
  UserRoundPlus,
  Check,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialCodePicker, type ComboboxOption } from "@/components/ui/combobox";
import {
  ApiError,
  createLead,
  LEAD_SOURCES,
  listSpecializations,
  updateLead,
  type LeadRow,
  type LeadSource,
  type SalesWorkspace,
} from "@/lib/api";
import { COUNTRIES } from "@/lib/countries";
import { useAcademyDefaults } from "@/lib/academy-defaults";
import { academyInput, academyTimeZone } from "@/lib/academy-clock";
import { cn } from "@/lib/utils";

const inputBase =
  "border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 w-full rounded-xl border text-sm outline-none transition-colors focus:ring-3 disabled:opacity-50";

function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium">
        {label}
        {required && <span className="text-destructive ms-0.5">*</span>}
      </label>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

const dialOptions: ComboboxOption[] = COUNTRIES.map((c) => ({
  value: c.code,
  label: c.name,
  sublabel: c.dialCode,
  pre: c.flag,
}));

/**
 * A stored number split back into the picker's two halves. The longest matching dial code wins, so
 * "+971…" is the Emirates and not a "+97" that does not exist; no match keeps the academy default.
 */
function splitPhone(
  phone: string | null,
  fallback: string,
): { country: string; local: string } {
  if (!phone) return { country: fallback, local: "" };
  const match = COUNTRIES.filter((c) => phone.startsWith(c.dialCode)).sort(
    (a, b) => b.dialCode.length - a.dialCode.length,
  )[0];
  return match
    ? {
        country: match.code,
        local: phone.slice(match.dialCode.length).replace(/\D/g, ""),
      }
    : { country: fallback, local: phone.replace(/\D/g, "") };
}

export function LeadForm({
  lead,
  workspace,
  onCreated,
  onCancel,
}: {
  lead?: LeadRow;
  /** The desk's sections; without it the form does not ask for one. */
  workspace?: SalesWorkspace | null;
  onCreated: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("crm");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [fullName, setFullName] = useState(lead?.full_name ?? "");
  // The academy's own defaults (Settings → Academy) open the pickers; the form can still change them.
  const defaults = useAcademyDefaults();
  const [initialPhone] = useState(() =>
    splitPhone(lead?.whatsapp_phone ?? null, defaults.dialCountry),
  );
  const [dialCountry, setDialCountry] = useState(initialPhone.country);
  const [localNumber, setLocalNumber] = useState(initialPhone.local);
  const [source, setSource] = useState<LeadSource>(lead?.source ?? "WHATSAPP");
  const [interestedIn, setInterestedIn] = useState(lead?.interested_in ?? "");
  const [age, setAge] = useState(lead?.prospect_age?.toString() ?? "");
  // A manager files a lead anywhere, or nowhere. A rep adds to her own sections, and may pass a
  // lead she is editing to any section.
  const mine = workspace?.my_departments ?? null;
  const sections = (workspace?.departments ?? []).filter(
    (d) => !!lead || mine === null || mine.includes(d.code),
  );
  const [department, setDepartment] = useState(
    lead?.department ?? (mine === null ? "" : (sections[0]?.code ?? "")),
  );
  const askSection =
    sections.length > 0 && (mine === null || !!lead || sections.length > 1);
  const [prospect, setProspect] = useState(lead?.prospect_name ?? "");
  const [followUpAt, setFollowUpAt] = useState(
    lead?.follow_up_at
      ? lead.follow_up_at + "T" + (lead.follow_up_time || "09:00")
      : "",
  );
  const [note, setNote] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);

  // Offer the academy's specializations as "interested in" suggestions (free text stays allowed).
  useEffect(() => {
    void listSpecializations()
      .then((r) =>
        setSuggestions(
          r.specializations.filter((s) => s.is_active).map((s) => s.name),
        ),
      )
      .catch(() => {});
  }, []);

  function buildPhone(): string | null {
    if (!localNumber) return null;
    const dialEntry = COUNTRIES.find((c) => c.code === dialCountry);
    return dialEntry ? dialEntry.dialCode + localNumber : localNumber;
  }

  async function save() {
    if (!fullName.trim()) {
      setError(t("form.nameRequired"));
      return;
    }
    if (
      followUpAt &&
      followUpAt < academyInput() &&
      followUpAt !==
        lead?.follow_up_at + "T" + (lead?.follow_up_time || "09:00")
    ) {
      setError(t("work.future"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // An untouched number goes back exactly as stored — a split that guessed wrong can't rewrite it.
      const phoneUntouched =
        lead !== undefined &&
        dialCountry === initialPhone.country &&
        localNumber === initialPhone.local;
      const sameSchedule =
        lead?.follow_up_at &&
        followUpAt ===
          lead.follow_up_at + "T" + (lead.follow_up_time || "09:00");
      const details = {
        full_name: fullName.trim(),
        whatsapp_phone: phoneUntouched ? lead.whatsapp_phone : buildPhone(),
        source,
        interested_in: interestedIn.trim() || null,
        ...(askSection && department !== (lead?.department ?? "")
          ? { department: department || null }
          : {}),
        ...(age || lead?.prospect_age
          ? { prospect_age: age ? Number(age) : null }
          : {}),
        ...(prospect.trim() || lead?.prospect_name
          ? { prospect_name: prospect.trim() || null }
          : {}),
        ...(sameSchedule
          ? {}
          : {
              follow_up_at: followUpAt.slice(0, 10) || null,
              ...(followUpAt
                ? { follow_up_time: followUpAt.slice(11, 16) }
                : {}),
            }),
        ...(lead?.work_version !== undefined
          ? { version: lead.work_version }
          : {}),
      };
      if (lead) {
        await updateLead(lead.id, details);
      } else {
        await createLead({ ...details, note: note.trim() || null });
      }
      onCreated();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.status === 409
            ? t("work.conflict")
            : err.message.includes("CRM_DUPLICATE_PHONE")
              ? t("work.duplicate")
              : err.message
          : String(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={styles.capture}
      data-testid="crm-lead-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void save();
      }}
    >
      <h3>
        <User size={18} />
        {t("work.fields.person")}
      </h3>
      <Field label={t("work.contact")} required>
        <div className="relative">
          <User className="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2" />
          <input
            aria-label={t("work.contact")}
            className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
            placeholder={t("form.namePlaceholder")}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
            data-testid="crm-form-name"
          />
        </div>
      </Field>

      <Field label={t("form.phone")}>
        <div
          data-phone=""
          dir="ltr"
          className={cn(
            "border-input flex h-12 overflow-hidden rounded-xl border transition-all",
            "focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20",
          )}
        >
          <DialCodePicker
            options={dialOptions}
            value={dialCountry}
            onChange={setDialCountry}
            searchPlaceholder={t("work.fields.country")}
          />
          <input
            dir="ltr"
            type="tel"
            inputMode="numeric"
            aria-label={t("form.phone")}
            placeholder="1012345678"
            value={localNumber}
            onPaste={(e) => {
              const value = e.clipboardData
                .getData("text")
                .trim()
                .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
                .replace(/[\s()–-]/g, "");
              if (!/^\+\d{7,15}$/.test(value)) return;
              const parsed = splitPhone(value, dialCountry);
              if (parsed.local === value.slice(1)) return;
              e.preventDefault();
              setDialCountry(parsed.country);
              setLocalNumber(parsed.local);
            }}
            onChange={(e) =>
              setLocalNumber(
                e.target.value
                  .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
                  .replace(/[^\d]/g, ""),
              )
            }
            className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent px-3 text-sm outline-none"
            data-testid="crm-form-phone"
          />
        </div>
      </Field>

      <Field label={t("form.source")}>
        <div className="relative">
          <select
            className={cn(inputBase, "px-3 appearance-none")}
            aria-label={t("form.source")}
            data-testid="crm-source"
            value={source}
            onChange={(e) => setSource(e.target.value as LeadSource)}
          >
            {LEAD_SOURCES.map((k) => (
              <option key={k} value={k}>
                {t(`source.${k}`)}
              </option>
            ))}
          </select>
          <ChevronDown
            size={17}
            className="absolute end-3 top-1/2 -translate-y-1/2 pointer-events-none"
          />
        </div>
      </Field>
      {askSection && (
        <Field label={t("work.sections.label")}>
          <div className="relative">
            <select
              className={cn(inputBase, "px-3 appearance-none")}
              aria-label={t("work.sections.label")}
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
            >
              {(mine === null ||
                !sections.some((d) => d.code === department)) && (
                <option value="">{t("work.sections.none")}</option>
              )}
              {sections.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
            <ChevronDown
              size={17}
              className="absolute end-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
          </div>
        </Field>
      )}
      <h3>
        <GraduationCap size={20} />
        {t("work.fields.learner")}
      </h3>
      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3">
        <Field label={t("work.student")}>
          <input
            placeholder={t("work.student")}
            maxLength={255}
            value={prospect}
            onChange={(e) => setProspect(e.target.value)}
            aria-label={t("work.student")}
            className={cn(inputBase, "px-3.5 py-2.5")}
          />
        </Field>
        <Field label={t("work.profile.age")}>
          <input
            type="number"
            aria-label={t("work.profile.age")}
            min={1}
            max={120}
            inputMode="numeric"
            value={age}
            onChange={(e) => setAge(e.target.value)}
            className={cn(inputBase, "px-3 py-2.5")}
          />
        </Field>
      </div>
      <Field label={t("form.interestedIn")}>
        <input
          aria-label={t("form.interestedIn")}
          className={cn(inputBase, "px-3.5 py-2.5")}
          placeholder={t("form.interestedInPlaceholder")}
          value={interestedIn}
          onChange={(e) => setInterestedIn(e.target.value)}
          list="crm-interest-suggestions"
          data-testid="crm-form-interest"
        />
        <datalist id="crm-interest-suggestions">
          {suggestions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </Field>

      <details className={styles.extra} open={!!lead}>
        <summary>
          <CalendarClock size={18} />
          {t(lead ? "work.fields.schedule" : "work.fields.extra")}
          <ChevronDown size={18} />
        </summary>
        <div>
          <Field
            label={t("form.followUp")}
            hint={
              lead
                ? t("work.clock", { zone: academyTimeZone() })
                : t("form.followUpHint")
            }
          >
            <div className="relative">
              <input
                type="datetime-local"
                dir="ltr"
                aria-label={t("form.followUp")}
                className={cn(inputBase, "p-3")}
                value={followUpAt}
                onChange={(e) => setFollowUpAt(e.target.value)}
                data-testid="crm-form-followup"
              />
            </div>
          </Field>
        </div>

        {!lead && (
          <Field label={t("form.note")}>
            <div className="relative">
              <StickyNote className="text-muted-foreground pointer-events-none absolute start-3.5 top-3 size-4" />
              <textarea
                aria-label={t("form.note")}
                rows={2}
                maxLength={2000}
                className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
                placeholder={t("form.notePlaceholder")}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                data-testid="crm-form-note"
              />
            </div>
          </Field>
        )}
      </details>
      <div className={styles.dock}>
        {" "}
        {error && (
          <AlertBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}
        <div className={styles.saveRow}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onCancel}
            disabled={busy}
          >
            {t("form.cancel")}
          </Button>
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            disabled={busy}
            className="gap-1.5"
            data-testid="crm-form-save"
          >
            {busy && (
              <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
            )}
            {!busy &&
              (lead ? <Check size={17} /> : <UserRoundPlus size={17} />)}
            {lead ? t("form.saveChanges") : t("form.save")}
          </Button>
        </div>
      </div>
    </form>
  );
}
