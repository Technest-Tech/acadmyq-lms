import type { ClientDirectoryEntry, FinanceService, SalesKind } from "./types";

/**
 * The scope selector (كل الشركة، أكاديميات القرآن، السناتر والتدريب، منصات الكورسات، واتساب): which part of
 * the business the panel is looking at. The first four split the clients by what they ARE; WhatsApp is a
 * service, so it also holds every academy, centre or course platform that has it switched on.
 */
export const SCOPES = ["all", "quran", "centre", "courses", "whatsapp"] as const;
export type Scope = (typeof SCOPES)[number];
export type ServiceScope = Exclude<Scope, "all">;
export const SERVICE_SCOPES: readonly ServiceScope[] = ["quran", "centre", "courses", "whatsapp"];

type ClientShape = Pick<ClientDirectoryEntry, "client_type" | "profile" | "modules">;

/** The one scope a client's own work and money belong to. Null for a kind the selector does not name. */
export function homeScope(client: Pick<ClientShape, "client_type" | "profile">): ServiceScope | null {
  switch (client.client_type) {
    case "MANAGEMENT":
      return client.profile === "CENTRE" ? "centre" : "quran";
    case "LMS":
      return "courses";
    case "WHATSAPP":
      return "whatsapp";
    default:
      return null;
  }
}

export function hasWhatsApp(client: ClientShape): boolean {
  return client.modules.some((m) => m.module === "WHATSAPP" && m.status === "ACTIVE");
}

export function belongsTo(client: ClientShape, scope: Scope): boolean {
  if (scope === "all") return true;
  return homeScope(client) === scope || (scope === "whatsapp" && hasWhatsApp(client));
}

/**
 * Where a line of money counts. Every line lands in at most ONE scope, so the scopes never add up to
 * more than the company's total: a WhatsApp line is WhatsApp's whoever pays it, anything else follows
 * its client, and a client that is not on the platform is placed by what it bought, if that says.
 */
export function moneyScope(
  line: { service: FinanceService },
  client: Pick<ClientShape, "client_type" | "profile"> | undefined,
): ServiceScope | null {
  if (line.service === "WHATSAPP_SERVICE") return "whatsapp";
  if (client !== undefined) return homeScope(client);
  return line.service === "COURSE_SITE" ? "courses" : null;
}

/** What a lead asked about, where that names a scope. */
export const LEAD_SCOPE: Record<SalesKind, ServiceScope | null> = {
  QURAN: "quran",
  COURSES: "courses",
  NURSERY: "centre",
  CUSTOM: null,
  UNKNOWN: null,
};
