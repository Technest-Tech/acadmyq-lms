"use client";

import { AtSign, Check, Eye, EyeOff, KeyRound, User, Video, Wallet } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { LevelMultiSelect } from "@/components/levels/level-multi-select";
import { AvailabilityEditor } from "@/components/teachers/availability-editor";
import {
  EMPTY_PAY_DRAFT,
  type PayDraft,
  payDraftToInput,
  TeacherPayEditor,
} from "@/components/teachers/teacher-pay-editor";
import { PlanLimitReached } from "@/components/entitlements/plan-limit";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  type ComboboxOption,
  DialCodePicker,
} from "@/components/ui/combobox";
import {
  ApiError,
  asPlanLimit,
  type AvailabilityWindow,
  type PlanLimitPayload,
  createTeacher,
  listSpecializations,
  type Specialization,
  type TeacherInput,
} from "@/lib/api";
import { COUNTRIES } from "@/lib/countries";
import { useAcademyDefaults } from "@/lib/academy-defaults";
import { cn } from "@/lib/utils";
import { useLesson40Price, useOnlineLessons } from "@/lib/capabilities";
import { useLevelsOn, useLevelWord } from "@/lib/levels";

const inputBase =
  "border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 w-full rounded-xl border text-sm outline-none transition-colors focus:ring-3 disabled:opacity-50";

const dialOptions: ComboboxOption[] = COUNTRIES.map((c) => ({
  value: c.code,
  label: c.name,
  sublabel: c.dialCode,
  pre: c.flag,
}));

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium">
        {label}
        {required && <span className="text-destructive ms-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

/** Create a teacher: name, how they are paid (drives payroll), availability and an optional login. */
export function TeacherForm({
  onCreated,
  onCancel,
}: {
  onCreated: (teacherId: string, name: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("teachers");
  const tLevels = useTranslations("levels");
  const { can } = useAuth();
  const onlineLessons = useOnlineLessons();
  // The levels this teacher takes — once the academy keeps levels (Settings).
  const levelsOn = useLevelsOn();
  const levelWord = useLevelWord();
  const [levelIds, setLevelIds] = useState<string[]>([]);
  // Setting pay is teacher.set_pay's. Without it the teacher is added at the "nothing chosen" pay
  // (hourly, zero) and the owner or accountant sets it on the Salary tab.
  const canPay = can("teacher.set_pay");
  // A new teacher's first sign-in (teacher.create_login). Without it the teacher is added with no
  // login and whoever holds it gives them one from the teacher's file.
  const canCreateLogin = can("teacher.create_login");
  const [error, setError] = useState<string | null>(null);
  const [planLimit, setPlanLimit] = useState<PlanLimitPayload | null>(null);
  const [busy, setBusy] = useState(false);

  const [fullName, setFullName] = useState("");
  // The academy's own defaults (Settings → Academy) open the pickers; the form can still change them.
  const defaults = useAcademyDefaults();
  const [dialCountry, setDialCountry] = useState(defaults.dialCountry);
  const [localNumber, setLocalNumber] = useState("");
  const [specialization, setSpecialization] = useState("");
  const [pay, setPay] = useState<PayDraft>(EMPTY_PAY_DRAFT);
  const lesson40 = useLesson40Price();
  const [meetingUrl, setMeetingUrl] = useState("");
  const [meetingUrl2, setMeetingUrl2] = useState("");
  const [createLogin, setCreateLogin] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [availability, setAvailability] = useState<AvailabilityWindow[]>([]);
  const [specs, setSpecs] = useState<Specialization[]>([]);

  function buildPhone(): string | null {
    if (!localNumber) return null;
    const dialEntry = COUNTRIES.find((c) => c.code === dialCountry);
    return dialEntry ? dialEntry.dialCode + localNumber : localNumber;
  }

  useEffect(() => {
    void listSpecializations()
      .then((r) => setSpecs(r.specializations.filter((s) => s.is_active)))
      .catch(() => setSpecs([]));
  }, []);

  const specOptions = useMemo<ComboboxOption[]>(
    () => [
      { value: "", label: t("form.noSpecialization") },
      ...specs.map((s) => ({ value: s.name, label: s.name })),
    ],
    [specs, t],
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setPlanLimit(null);
    setBusy(true);
    try {
      const input: TeacherInput = {
        full_name: fullName,
        phone: buildPhone(),
        specialization: specialization || null,
        ...(canPay ? payDraftToInput(pay, { lesson40 }) : { pay_type: "HOURLY", session_rate_minor: 0 }),
        meeting_url: meetingUrl.trim() || null,
        meeting_url_2: meetingUrl2.trim() || null,
        availability,
        ...(levelsOn && levelIds.length > 0 ? { level_ids: levelIds } : {}),
        create_login: canCreateLogin && createLogin,
        email: canCreateLogin && createLogin ? email : null,
        password: canCreateLogin && createLogin ? password : null,
      };
      const res = await createTeacher(input);
      onCreated(res.teacherId, fullName);
    } catch (err) {
      // The subscription's teacher cap: its own notice, not a raw validation line.
      const limit = asPlanLimit(err);
      if (limit) setPlanLimit(limit);
      else setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={submit} data-testid="teacher-form">
      {planLimit && <PlanLimitReached payload={planLimit} />}
      {error && <AlertBanner variant="error" message={error} />}

      <Field label={t("form.fullName")} required>
        <div className="relative">
          <User className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            aria-label={t("form.fullName")}
            className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
        </div>
      </Field>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t("form.specialization")}>
          <Combobox
            options={specOptions}
            value={specialization}
            onChange={setSpecialization}
            placeholder={t("form.noSpecialization")}
            searchPlaceholder={t("form.searchSpecialization")}
            data-testid="specialization-select"
          />
        </Field>

        <Field label={t("form.whatsapp")}>
          <div
            dir="ltr"
            className={cn(
              "border-input flex h-10 overflow-hidden rounded-xl border transition-all",
              "focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20",
            )}
          >
            <DialCodePicker
              options={dialOptions}
              value={dialCountry}
              onChange={setDialCountry}
              searchPlaceholder={t("form.dialSearch")}
            />
            <input
              dir="ltr"
              type="tel"
              inputMode="numeric"
              aria-label={t("form.whatsapp")}
              placeholder="1001234567"
              value={localNumber}
              onChange={(e) =>
                setLocalNumber(e.target.value.replace(/[^\d]/g, ""))
              }
              className="flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground tabular-nums"
            />
          </div>
        </Field>

      </div>

      {levelsOn && (
        <Field label={tLevels("teacher.label", { word: levelWord })}>
          <LevelMultiSelect value={levelIds} onChange={setLevelIds} />
          <p className="text-muted-foreground text-[11px]">{tLevels("teacher.hint", { word: levelWord })}</p>
        </Field>
      )}

      {/* How this teacher is paid — the whole pay decision in one bordered block, because the
          pay type decides which amounts the rest of it even asks for. */}
      {canPay && (
        <div className="rounded-xl border p-3 sm:p-4" data-testid="teacher-form-pay">
          <div className="mb-3 flex items-center gap-2">
            <Wallet className="text-primary size-4" aria-hidden />
            <span className="text-sm font-semibold">{t("pay.title")}</span>
          </div>
          <TeacherPayEditor value={pay} onChange={setPay} required />
        </div>
      )}

      {onlineLessons && (
        <Field label={t("form.meetingUrl")}>
          <div className="relative">
            <Video className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              dir="ltr"
              type="url"
              inputMode="url"
              aria-label={t("form.meetingUrl")}
              className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
              placeholder={t("form.meetingUrlPlaceholder")}
              value={meetingUrl}
              onChange={(e) => setMeetingUrl(e.target.value)}
              data-testid="meeting-url"
            />
          </div>
          <div className="relative">
            <Video className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              dir="ltr"
              type="url"
              inputMode="url"
              aria-label={t("form.meetingUrl2")}
              className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
              placeholder={t("form.meetingUrl2Placeholder")}
              value={meetingUrl2}
              onChange={(e) => setMeetingUrl2(e.target.value)}
              data-testid="meeting-url-2"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">{t("form.meetingUrlHint")}</p>
        </Field>
      )}

      <Field label={t("detail.availability")}>
        <AvailabilityEditor value={availability} onChange={setAvailability} />
      </Field>

      {canCreateLogin && (
        <div className="rounded-xl border bg-muted/20 p-3">
          <label className="flex items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={createLogin}
              onChange={(e) => setCreateLogin(e.target.checked)}
              data-testid="create-login"
              className="size-4 rounded border-input accent-primary"
            />
            <span className="font-medium">{t("form.createLogin")}</span>
          </label>
          {createLogin && (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("form.email")} required>
                <div className="relative">
                  <AtSign className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="email"
                    aria-label={t("form.email")}
                    className={cn(inputBase, "py-2.5 ps-10 pe-3.5")}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required={createLogin}
                  />
                </div>
              </Field>
              <Field label={t("form.password")} required>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type={showPassword ? "text" : "password"}
                    aria-label={t("form.password")}
                    className={cn(inputBase, "py-2.5 ps-10 pe-10")}
                    placeholder={t("form.passwordHint")}
                    value={password}
                    minLength={8}
                    onChange={(e) => setPassword(e.target.value)}
                    required={createLogin}
                    data-testid="teacher-password"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? t("form.hidePassword") : t("form.showPassword")}
                    className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
              </Field>
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {t("back")}
        </Button>
        <Button type="submit" size="sm" disabled={busy} className="gap-1.5">
          {busy ? (
            <>
              <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
              {t("form.creating")}
            </>
          ) : (
            <>
              <Check className="size-3.5" />
              {t("form.create")}
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
