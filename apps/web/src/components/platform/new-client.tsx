"use client";

import { Check, Copy, Eye, EyeOff, GraduationCap, KeyRound, MessageCircle, School, type LucideIcon } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { displayHost, subdomainUrl } from "@/components/clients/client-summary";
import { errorMessage, todayIso } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import {
  createAcademy,
  createWhatsappOnlyClient,
  getAcademyTypes,
  getPlatformSettings,
  setClientAgreement,
  type AcademyType,
  type ClientType,
  type ModuleCode,
} from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { moneyText } from "./format";
import { PfBadge, PfDialog, type Tone } from "./parts";
import { usePlatformData } from "./platform-data";
import { SCOPES, type Scope } from "./scope";
import { listBehind } from "./use-address";

type Kind = Extract<ClientType, "MANAGEMENT" | "LMS" | "WHATSAPP">;
type Interval = "MONTHLY" | "YEARLY";
type Step = "client" | "owner" | "plan";
type ModulePricing = Partial<Record<ModuleCode, { price_minor: number; currency: string }>>;

const KINDS: readonly { kind: Kind; product: "management" | "courses" | "whatsapp"; icon: LucideIcon; tone: Tone }[] = [
  { kind: "MANAGEMENT", product: "management", icon: School, tone: "blue" },
  { kind: "LMS", product: "courses", icon: GraduationCap, tone: "green" },
  { kind: "WHATSAPP", product: "whatsapp", icon: MessageCircle, tone: "violet" },
];
/** The kinds of school on offer, in this order; any other row (an internal one) is not a choice. */
const SCHOOLS = ["QURAN", "CENTRE"] as const;
type SchoolCode = (typeof SCHOOLS)[number];

/** The scope looked at is most likely what is being added. */
const KIND_OF_SCOPE: Record<Scope, Kind> = { all: "MANAGEMENT", quran: "MANAGEMENT", centre: "MANAGEMENT", courses: "LMS", whatsapp: "WHATSAPP" };

/** Until the owner's own choice has been read. */
const TRIAL_DAYS = 5;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{8,32}$/;

/** Twelve characters with no look-alikes (0/O, 1/l/I), from the browser's crypto. */
function generatePassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** An empty price is free; null is not a price. */
const toMinor = (value: string): number | null => {
  if (value.trim() === "") return 0;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const toInput = (minor: number): string => (minor === 0 ? "" : String(minor / 100));

/**
 * «إضافة عميل», over the list it adds to: what it takes, who to call and their first login, what it pays and
 * whether it starts on a trial. A WhatsApp-only client has no login, so it has no second step.
 */
export function NewClientDialog() {
  const t = useTranslations("platform.addClient");
  const tProduct = useTranslations("platform.clients.product");
  const tInterval = useTranslations("finance.interval");
  const tForm = useTranslations("platform.form");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { sources, scope: looking, refresh } = usePlatformData();
  // A lead that became a client brings what it already told us.
  const known = useSearchParams();
  const scope = SCOPES.find((key) => key === known.get("for")) ?? looking;

  const [step, setStep] = useState<Step>("client");
  const [types, setTypes] = useState<AcademyType[]>([]);
  const [pricing, setPricing] = useState<ModulePricing>({});
  const [kind, setKind] = useState<Kind>(KIND_OF_SCOPE[scope]);
  const [school, setSchool] = useState<SchoolCode>(scope === "centre" ? "CENTRE" : "QURAN");
  const [form, setForm] = useState({
    name: known.get("name") ?? "",
    subdomain: "",
    logo: "",
    owner: known.get("owner") ?? "",
    phone: known.get("phone") ?? "",
    email: "",
    password: "",
  });
  const [withWhatsapp, setWithWhatsapp] = useState(false);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [trial, setTrial] = useState(true);
  // Null until someone types: the length the owner chose for every trial stands.
  const [typedDays, setDays] = useState<string | null>(null);
  const days = typedDays ?? String(sources.company?.trial_days ?? TRIAL_DAYS);
  const [cycle, setCycle] = useState<Interval>("MONTHLY");
  // Null until someone types: the platform's own price stands, also when it arrives late or the service changes.
  const [typedPrice, setTypedPrice] = useState<string | null>(null);
  const [typedWaPrice, setTypedWaPrice] = useState<string | null>(null);
  const [modern, setModern] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The dialog opens on its close button; what is typed first is the name.
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  useEffect(() => {
    void getAcademyTypes()
      .then((res) => setTypes(res.academyTypes))
      .catch(() => setTypes([]));
    void getPlatformSettings()
      .then((res) => setPricing((res.settings.module_pricing ?? {}) as ModulePricing))
      .catch(() => setPricing({}));
  }, []);

  const steps: Step[] = kind === "WHATSAPP" ? ["client", "plan"] : ["client", "owner", "plan"];
  const at = steps.indexOf(step);
  const offered = SCHOOLS.filter((code) => types.some((type) => type.code === code));
  const centre = kind === "MANAGEMENT" && school === "CENTRE";
  const typeId = types.find((type) => type.code === (kind === "MANAGEMENT" ? school : "QURAN"))?.id ?? types[0]?.id ?? "";
  const extra = kind === "MANAGEMENT" && withWhatsapp;

  // The platform's prices are for a month.
  const months = cycle === "YEARLY" ? 12 : 1;
  const price = typedPrice ?? toInput((pricing[kind]?.price_minor ?? 0) * months);
  const waPrice = typedWaPrice ?? toInput((pricing.WHATSAPP?.price_minor ?? 0) * months);
  const priceMinor = toMinor(price);
  const waMinor = toMinor(waPrice);
  const trialDays = Number(days);
  const total = (priceMinor ?? 0) + (extra ? (waMinor ?? 0) : 0);
  const address = subdomainUrl(form.subdomain);
  const name = form.name.trim();
  const egp = (minor: number) => moneyText([{ currency: "EGP", minor }], locale);

  /** What is missing or wrong in a step, in words, or null when it is complete. */
  const wrongIn = (which: Step): string | null => {
    if (which === "client") {
      if (name === "") return t("wrong.name");
      if (sources.clients.some((client) => client.name.trim() === name)) return t("wrong.taken");
      if (kind === "WHATSAPP") return null;
      if (form.subdomain !== "" && address === null) return t("wrong.subdomain");
      return typeId === "" ? t("wrong.types") : null;
    }
    if (which === "owner") {
      if (form.owner.trim() === "" || !PHONE_RE.test(form.phone.trim())) return t("wrong.owner");
      if (!EMAIL_RE.test(form.email.trim())) return t("wrong.email");
      return form.password.length < 8 ? t("wrong.password") : null;
    }
    if (trial && !(Number.isInteger(trialDays) && trialDays >= 1 && trialDays <= 365)) return t("wrong.days");
    return priceMinor === null || (extra && waMinor === null) ? t("wrong.price") : null;
  };

  const change = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setError(null);
  };

  /**
   * A client that pays from today has its agreement written at once, so its dues and reminders run from day one.
   * A trial's is made when the trial ends. The client is already there by then: a failure is said, not undone.
   */
  const agree = async (id: string) => {
    if (trial || total <= 0) return;
    try {
      await setClientAgreement(id, { plan: cycle, currency: "EGP", recurring: { amount_minor: total, first_due_on: todayIso() } });
    } catch (e) {
      toast.error(t("noAgreement", { reason: errorMessage(e, tForm("failed")) }));
    }
  };

  const create = async () => {
    let id: string;
    if (kind === "WHATSAPP") {
      id = (
        await createWhatsappOnlyClient({
          name,
          mode: trial ? "trial" : "active",
          price_minor: priceMinor ?? 0,
          billing_interval: cycle,
          ...(trial ? { trial_days: trialDays } : {}),
        })
      ).clientId;
    } else {
      id = (
        await createAcademy({
          name,
          academy_type_id: typeId,
          client_type: kind,
          modules: [
            { module: kind, price_minor: priceMinor ?? 0, billing_interval: cycle },
            ...(extra ? [{ module: "WHATSAPP" as const, price_minor: waMinor ?? 0, billing_interval: cycle }] : []),
          ],
          default_currency: "EGP",
          timezone: "Africa/Cairo",
          status: trial ? "TRIAL" : "ACTIVE",
          ...(trial ? { trial_days: trialDays } : {}),
          subdomain: form.subdomain || null,
          brand_logo_url: form.logo.trim() || null,
          email: form.email.trim(),
          password: form.password,
          owner_name: form.owner.trim(),
          owner_phone: form.phone.trim(),
          ...(kind === "MANAGEMENT" && modern && !centre ? { enable_features: ["modern_look"] } : {}),
        })
      ).academyId;
    }
    await agree(id);
    toast.success(t("added", { name }));
    refresh();
    router.push(`/admin/clients/${id}${trial ? "" : "?tab=subscription"}`);
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const wrong = wrongIn(step);
    if (wrong !== null) return setError(wrong);
    setError(null);
    const next = steps[at + 1];
    if (next !== undefined) return setStep(next);
    setBusy(true);
    try {
      await create();
    } catch (e) {
      setError(errorMessage(e, tForm("failed")));
      setBusy(false);
    }
  };

  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(form.password);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard here: shown, to be copied by hand.
      setShown(true);
    }
  };

  const close = () => router.push(listBehind());
  const product = tProduct(KINDS.find((k) => k.kind === kind)!.product);

  return (
    <PfDialog title={t("title")} onClose={close} keepOpen={Object.values(form).some((value) => value !== "")} data-testid="new-client-screen">
      <form onSubmit={send} noValidate>
        <div className="pf-steps" data-testid="create-steps">
          {steps.map((s, i) => (
            <span key={s} data-done={at >= i} aria-current={s === step ? "step" : undefined}>
              {formatNumber(i + 1, locale)} · {t(`step.${s}`)}
            </span>
          ))}
        </div>

        <div className="pf-fields" data-testid={`step-${step}`}>
          {step === "client" && (
            <>
              <Field label={t("name")}>
                {(id) => <input ref={first} id={id} value={form.name} maxLength={65} autoComplete="off" onChange={(e) => change({ name: e.target.value })} data-testid="create-name" />}
              </Field>
              {KINDS.map((option) => (
                <button
                  key={option.kind}
                  type="button"
                  className="pf-option"
                  aria-pressed={kind === option.kind}
                  onClick={() => {
                    setKind(option.kind);
                    setTypedPrice(null);
                    setError(null);
                  }}
                  data-testid={`kind-${option.kind}`}
                >
                  <PfBadge icon={option.icon} tone={option.tone} />
                  {tProduct(option.product)}
                  {kind === option.kind && <Check size={18} aria-hidden />}
                </button>
              ))}
              {kind === "WHATSAPP" && <small>{t("noLogin")}</small>}
              {kind === "MANAGEMENT" && (
                <>
                  {offered.length > 1 && (
                    <Field label={t("school")}>
                      {(id) => (
                        <select id={id} value={school} onChange={(e) => setSchool(e.target.value as SchoolCode)} data-testid="create-school">
                          {offered.map((code) => (
                            <option key={code} value={code}>
                              {t(`schools.${code}`)}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  )}
                  <Tick on={withWhatsapp} onChange={setWithWhatsapp} data-testid="create-whatsapp">
                    {(pricing.WHATSAPP?.price_minor ?? 0) > 0 ? t("whatsappFor", { price: egp(pricing.WHATSAPP!.price_minor) }) : t("whatsapp")}
                  </Tick>
                </>
              )}
              {kind !== "WHATSAPP" && (
                <>
                  <Field label={t("subdomain")} hint={address === null ? undefined : t("subdomainHint", { host: displayHost(address) })}>
                    {(id) => (
                      <input
                        id={id}
                        dir="ltr"
                        placeholder="alnoor"
                        value={form.subdomain}
                        maxLength={63}
                        autoComplete="off"
                        onChange={(e) => change({ subdomain: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })}
                        data-testid="create-subdomain"
                      />
                    )}
                  </Field>
                  <Field label={t("logo")}>
                    {(id) => <input id={id} dir="ltr" placeholder="https://…" value={form.logo} autoComplete="off" onChange={(e) => change({ logo: e.target.value })} data-testid="create-logo" />}
                  </Field>
                </>
              )}
            </>
          )}

          {step === "owner" && (
            <>
              <Field label={t("owner")}>
                {(id) => <input id={id} value={form.owner} maxLength={65} autoComplete="off" onChange={(e) => change({ owner: e.target.value })} data-testid="create-owner-name" />}
              </Field>
              <Field label={t("phone")} hint={t("phoneHint")}>
                {(id) => <input id={id} type="tel" value={form.phone} maxLength={32} autoComplete="off" onChange={(e) => change({ phone: e.target.value })} data-testid="create-owner-phone" />}
              </Field>
              <Field label={t("email")}>
                {(id) => <input id={id} type="email" value={form.email} autoComplete="off" onChange={(e) => change({ email: e.target.value })} data-testid="create-email" />}
              </Field>
              <Field label={t("password")} hint={t("passwordHint")}>
                {(id) => (
                  <input
                    id={id}
                    type={shown ? "text" : "password"}
                    dir="ltr"
                    value={form.password}
                    autoComplete="new-password"
                    onChange={(e) => change({ password: e.target.value })}
                    data-testid="create-password"
                  />
                )}
              </Field>
              <div className="pf-acts">
                <button
                  type="button"
                  className="pf-btn"
                  onClick={() => {
                    change({ password: generatePassword() });
                    setShown(true);
                  }}
                  data-testid="create-generate"
                >
                  <KeyRound size={16} aria-hidden />
                  {t("generate")}
                </button>
                <button type="button" className="pf-btn" disabled={form.password === ""} onClick={() => void copyPassword()}>
                  {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
                  {t(copied ? "copied" : "copy")}
                </button>
                <button type="button" className="pf-btn" aria-pressed={shown} onClick={() => setShown((v) => !v)}>
                  {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                  {t(shown ? "hide" : "show")}
                </button>
              </div>
            </>
          )}

          {step === "plan" && (
            <>
              <Field label={t("start")}>
                {(id) => (
                  <select id={id} value={trial ? "trial" : "paid"} onChange={(e) => setTrial(e.target.value === "trial")} data-testid="create-start">
                    <option value="trial">{t("starts.trial")}</option>
                    <option value="paid">{t("starts.paid")}</option>
                  </select>
                )}
              </Field>
              {trial && (
                <Field label={t("days")}>
                  {(id) => <input id={id} type="number" min={1} max={365} value={days} onChange={(e) => (setDays(e.target.value), setError(null))} data-testid="create-trial-days" />}
                </Field>
              )}
              <Field label={t("cycle")}>
                {(id) => (
                  <select id={id} value={cycle} onChange={(e) => setCycle(e.target.value as Interval)} data-testid="create-interval">
                    <option value="MONTHLY">{tInterval("MONTHLY")}</option>
                    <option value="YEARLY">{tInterval("YEARLY")}</option>
                  </select>
                )}
              </Field>
              <Field label={t(cycle === "MONTHLY" ? "priceMonth" : "priceYear")}>
                {(id) => (
                  <input id={id} type="number" min={0} step="any" value={price} onChange={(e) => (setTypedPrice(e.target.value), setError(null))} data-testid="create-price" />
                )}
              </Field>
              {extra && (
                <Field label={t(cycle === "MONTHLY" ? "waPriceMonth" : "waPriceYear")}>
                  {(id) => (
                    <input id={id} type="number" min={0} step="any" value={waPrice} onChange={(e) => (setTypedWaPrice(e.target.value), setError(null))} data-testid="create-wa-price" />
                  )}
                </Field>
              )}
              {kind === "MANAGEMENT" && !centre && (
                <Tick on={modern} onChange={setModern} data-testid="create-modern">
                  {t("modern")}
                </Tick>
              )}
              <div className="pf-explain" data-testid="create-summary">
                {name} · {extra ? `${product} + ${tProduct("whatsapp")}` : product}
                <br />
                {trial
                  ? t("summaryTrial", { count: Number.isInteger(trialDays) ? trialDays : 0, n: days === "" ? "—" : formatNumber(trialDays, locale) })
                  : t("summaryPaid", { amount: egp(total) })}
                <br />
                {total === 0 ? t("summaryFree") : t("summaryPrice", { amount: egp(total), cycle: tInterval(cycle) })}
              </div>
            </>
          )}

          {error !== null && (
            <p className="pf-warn" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="pf-foot">
          <button
            type="button"
            className="pf-btn"
            disabled={busy}
            onClick={() => {
              setError(null);
              const before = steps[at - 1];
              if (before === undefined) close();
              else setStep(before);
            }}
            data-testid="create-back"
          >
            {at > 0 ? t("back") : tForm("cancel")}
          </button>
          <button type="submit" className="pf-btn pf-primary" disabled={busy} data-testid={at < steps.length - 1 ? "create-next" : "create-submit"}>
            {at < steps.length - 1 ? t("next") : busy ? tForm("saving") : t("create")}
          </button>
        </div>
      </form>
    </PfDialog>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <label className="pf-field" htmlFor={id}>
      {label}
      {children(id)}
      {hint !== undefined && <small>{hint}</small>}
    </label>
  );
}

function Tick({ on, onChange, children, ...rest }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode; "data-testid"?: string }) {
  return (
    <label className="pf-tick">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} data-testid={rest["data-testid"]} /> {children}
    </label>
  );
}
