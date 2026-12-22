"use client";

import Link from "next/link";
import { cyclesOf, displayHost, subdomainUrl, type RecurringAccount } from "@/components/clients/client-summary";
import { useLocale, useTranslations } from "next-intl";
import type { ModuleCode } from "@/lib/api";
import type { ClientRow, HealthKey } from "./clients";
import { dayOf, longDay, moneyText } from "./format";
import { PfTag, type Tone } from "./parts";
import type { ClientDirectoryEntry } from "./types";
import type { ServiceScope } from "./scope";

const HOME_TONE: Record<ServiceScope, Tone> = { quran: "blue", centre: "blue", courses: "green", whatsapp: "violet" };

/** Two letters apart, as the design writes them: side by side two Arabic letters join into a word. */
export function clientLetters(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word.replace(/^ال(?=..)/, ""))[0] ?? "")
    .join(" ")
    .toUpperCase();
}

/** A client, wherever one is named: its letters or logo, its name, and its address (or its owner). */
export function PfPerson({
  name,
  home,
  subdomain,
  owner,
  logo,
  href,
}: {
  name: string;
  home: ServiceScope | null;
  subdomain: string | null;
  owner: string | null;
  logo?: string | null;
  href?: string;
}) {
  const address = subdomainUrl(subdomain);
  return (
    <span className="pf-person">
      <span className={`pf-avatar pf-${home === null ? "gray" : HOME_TONE[home]}`} aria-hidden>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} alt="" />
        ) : (
          clientLetters(name)
        )}
      </span>
      <span>
        <b>{href === undefined ? name : <Link href={href}>{name}</Link>}</b>
        {address !== null && /^https?:/.test(address) ? <small>{displayHost(address)}</small> : owner !== null && owner !== "" && <small dir="auto">{owner}</small>}
      </span>
    </span>
  );
}

const STATUS_TONE = { ACTIVE: "green", TRIAL: "blue", SUSPENDED: "red", DELETED: "gray" } as const;

export function StatusTag({ status }: { status: ClientRow["status"] }) {
  const t = useTranslations("platform.clients");
  return <PfTag tone={STATUS_TONE[status]}>{t(`status.${status}`)}</PfTag>;
}

/** «حالة الخدمة»: what is wrong in one word, or the client's status when nothing is. */
export function HealthTag({ status, trouble }: { status: ClientRow["status"]; trouble: HealthKey | null }) {
  const t = useTranslations("platform.clients");
  if (trouble === null) return <StatusTag status={status} />;
  return <PfTag tone={trouble === "deleted" ? "gray" : "red"}>{t(`health.${trouble}`)}</PfTag>;
}

/** What a client pays each cycle and how often, both null when nothing recurs. Two cycles are written side by side, never added. */
export function useCycleText() {
  const tInterval = useTranslations("finance.interval");
  const tShort = useTranslations("finance.intervalShort");
  const locale = useLocale();
  return (account: RecurringAccount | null | undefined): { price: string | null; cycle: string | null } => {
    const lines = cyclesOf(account);
    const intervals = [...new Set(lines.map((line) => line.interval))];
    if (intervals.length === 0) return { price: null, cycle: null };
    const price = (interval: (typeof intervals)[number]) =>
      moneyText(lines.filter((line) => line.interval === interval).map((line) => ({ currency: line.currency, minor: line.amount_minor })), locale);
    return {
      price: intervals.length === 1 ? price(intervals[0]!) : intervals.map((interval) => `${price(interval)} / ${tShort(interval)}`).join(" + "),
      cycle: intervals.map((interval) => tInterval(interval)).join(" + "),
    };
  };
}

/** What the client is and what it holds: «أكاديمية قرآن + واتساب». */
export function useServicesText() {
  const t = useTranslations("platform.clients");
  return (
    client: Pick<ClientDirectoryEntry, "client_type"> & { modules: ReadonlyArray<{ module: ModuleCode; status: string }> },
    home: ServiceScope | null,
  ): string => {
    // A client's kind is the service it was opened for; the rest are what it added.
    const own = client.client_type;
    const paused = (code: string) => client.modules.some((m) => m.module === code && m.status === "PAUSED");
    const word = (text: string, code: string) => (paused(code) ? t("paused", { service: text }) : text);
    return [
      word(t(`kind.${home ?? "video"}`), own),
      ...client.modules.filter((m) => m.module !== own).map((m) => word(t(`service.${m.module}`), m.module)),
    ].join(" + ");
  };
}

/** The last time anyone there signed in, in words. */
export function useLastLogin() {
  const t = useTranslations("platform.clients");
  const locale = useLocale();
  return (client: Pick<ClientDirectoryEntry, "client_type" | "last_login_at">, now: Date): string => {
    // Nobody signs in at a client that only bought the WhatsApp service.
    if (client.client_type === "WHATSAPP" && client.last_login_at === null) return "—";
    if (client.last_login_at === null) return t("neverIn");
    const day = dayOf(client.last_login_at);
    const today = dayOf(now.toISOString());
    const yesterday = dayOf(new Date(now.getTime() - 86_400_000).toISOString());
    return day === today ? t("today") : day === yesterday ? t("yesterday") : longDay(day, locale);
  };
}
