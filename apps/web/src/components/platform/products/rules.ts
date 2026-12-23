import type { AutomationOverviewRow, LmsUsageRow } from "@/lib/api";
import { hasProduct, matchesSearch, type ClientRow, type Product } from "../clients";
import { belongsTo, type Scope } from "../scope";

/** The page's tabs in the design's order, and the product each lists. */
export const PRODUCT_TABS = ["academies", "courses", "whatsapp"] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number];
const PRODUCT: Record<ProductTab, Product> = { academies: "management", courses: "courses", whatsapp: "whatsapp" };

/** A scope chosen at the top is already one product, so the tabs give way to it. */
export const TAB_OF_SCOPE: Record<Exclude<Scope, "all">, ProductTab> = { quran: "academies", centre: "academies", courses: "courses", whatsapp: "whatsapp" };

export const COURSE_VIEWS = ["platforms", "space", "videos", "content", "learners", "domains", "payments", "margin"] as const;
export type CourseView = (typeof COURSE_VIEWS)[number];
export const WHATSAPP_VIEWS = ["numbers", "messages", "gateway", "guide"] as const;
export type WhatsappView = (typeof WHATSAPP_VIEWS)[number];

/** Where a number stands. `down` was linked and dropped; `none` was never linked. */
export type LinkState = "connected" | "pairing" | "down" | "out" | "none";

export function linkOf(row: AutomationOverviewRow | undefined): LinkState {
  if (row === undefined) return "none";
  const state = (row.wasender_session_status ?? "").toUpperCase();
  if (state === "CONNECTED") return "connected";
  if (state === "LOGGED_OUT") return "out";
  if (state === "QR" || state === "CONNECTING") return "pairing";
  return row.has_token ? "down" : "none";
}
/** Needs its owner to do something: it was linked once and does not send now. */
export const needsLink = (state: LinkState) => state === "down" || state === "out";

/** Fewer messages than this say nothing about a number yet. */
const ARRIVED_MIN = 5;
export const ARRIVED_LOW = 70;

/** The share of the last seven days' messages that reached a phone; null while there are too few to judge. */
export const arrivedShare = (row: AutomationOverviewRow | undefined): number | null =>
  row !== undefined && (row.tracked_count ?? 0) >= ARRIVED_MIN ? Math.round(((row.delivered_count ?? 0) / row.tracked_count) * 100) : null;

/** It looks connected and its messages do not arrive. */
export const arrivesBadly = (row: AutomationOverviewRow | undefined) => {
  const share = arrivedShare(row);
  return share !== null && share < ARRIVED_LOW;
};

/** One client of a product, with what each product's own read says about it. */
export interface ProductRow extends ClientRow {
  usage: LmsUsageRow | undefined;
  number: AutomationOverviewRow | undefined;
  link: LinkState;
}

export function productRows(rows: readonly ClientRow[], tab: ProductTab, scope: Scope, usage: readonly LmsUsageRow[], numbers: readonly AutomationOverviewRow[]): ProductRow[] {
  const rooms = new Map(usage.map((row) => [row.academy_id, row]));
  const lines = new Map(numbers.map((row) => [row.academy_id, row]));
  return rows
    // A school with a course platform beside it is in the courses list whichever scope is chosen.
    .filter(({ client }) => hasProduct(client, PRODUCT[tab]) && (tab !== "academies" || belongsTo(client, scope)))
    .map((row) => {
      const number = lines.get(row.client.id);
      return { ...row, usage: rooms.get(row.client.id), number, link: linkOf(number) };
    });
}

const COMMON = ["ACTIVE", "TRIAL", "SUSPENDED"] as const;
export const STATES = {
  academies: [...COMMON, "quran", "centre"],
  courses: [...COMMON, "near", "ended"],
  whatsapp: [...COMMON, "connected", "relink", "unlinked", "arriving"],
} as const satisfies Record<ProductTab, readonly string[]>;
export type ProductState = (typeof STATES)[ProductTab][number];

function inState(row: ProductRow, state: ProductState): boolean {
  switch (state) {
    case "quran":
    case "centre":
      return row.home === state;
    case "near":
      return row.capacity;
    case "ended":
      return row.trouble === "ended";
    case "connected":
      return row.link === "connected";
    case "relink":
      return needsLink(row.link);
    case "unlinked":
      return row.link === "none" || row.link === "pairing";
    case "arriving":
      return arrivesBadly(row.number);
    default:
      return row.status === state;
  }
}

export const narrow = (rows: readonly ProductRow[], search: string, state: ProductState | null) =>
  rows.filter((row) => matchesSearch(row.client, search) && (state === null || inState(row, state)));

/** When the course platform's own period ends; a school's is dated by the school's. */
export const courseEnd = (row: ProductRow) => row.usage?.period_ends_at ?? row.usage?.period_ended_at ?? row.end;

const GB = 1024 ** 3;
/** Bytes as gigabytes: whole ones from ten up, two decimals under one, so a small store is not «0». */
export function gigabytes(bytes: number): number {
  const gb = bytes / GB;
  return gb >= 10 ? Math.round(gb) : gb >= 1 ? Math.round(gb * 10) / 10 : Math.round(gb * 100) / 100;
}
