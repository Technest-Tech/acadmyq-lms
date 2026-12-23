import {
  Boxes,
  CalendarCheck,
  ChartNoAxesCombined,
  ChartPie,
  ContactRound,
  Headset,
  LayoutGrid,
  Settings,
  Sparkles,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

/**
 * The platform's menu: eleven sections in three groups, in the approved design's order (V2). A section is a
 * job with one page of its own, which holds everything that job takes as its tabs.
 */
export const SECTION_KEYS = [
  "today",
  "performance",
  "clients",
  "products",
  "subscriptions",
  "sales",
  "accounts",
  "support",
  "team",
  "operations",
  "assistant",
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export interface Section {
  key: SectionKey;
  icon: LucideIcon;
  group: "workspace" | "business" | "company";
  href: string;
  /** What opening it takes; of several, any one is enough and the page shows what that one is for. */
  permission: string | readonly string[];
  /** Older addresses that lead here, and what is reached from here, besides `href` and what is under it. */
  also?: readonly string[];
}

const MANAGE = "platform.manage";
/** «التشغيل والإعدادات», in the design's order. Each tab is open to whoever may do what is in it. */
export const OPERATIONS_TABS = [
  { key: "health", permission: MANAGE },
  { key: "team", permission: MANAGE },
  { key: "users", permission: "user.read_platform" },
  { key: "log", permission: "audit.read" },
  { key: "settings", permission: MANAGE },
] as const;

export const SECTIONS: readonly Section[] = [
  {
    key: "today",
    icon: LayoutGrid,
    group: "workspace",
    href: "/admin",
    permission: "academy.read",
  },
  {
    key: "performance",
    icon: ChartPie,
    group: "workspace",
    href: "/admin/performance",
    permission: "academy.read",
  },
  {
    key: "clients",
    icon: Users,
    group: "business",
    href: "/admin/clients",
    permission: "academy.read",
  },
  {
    key: "products",
    icon: Boxes,
    group: "business",
    href: "/admin/products",
    permission: MANAGE,
    also: ["/admin/automation"],
  },
  {
    key: "subscriptions",
    icon: CalendarCheck,
    group: "business",
    href: "/admin/subscriptions",
    permission: MANAGE,
  },
  {
    key: "sales",
    icon: ChartNoAxesCombined,
    group: "business",
    href: "/admin/sales",
    permission: MANAGE,
    also: ["/admin/demo-requests"],
  },
  {
    key: "accounts",
    icon: Wallet,
    group: "business",
    href: "/admin/accounts",
    permission: MANAGE,
  },
  {
    key: "support",
    icon: Headset,
    group: "business",
    href: "/admin/support",
    permission: MANAGE,
    also: ["/admin/help-videos"],
  },
  {
    key: "team",
    icon: ContactRound,
    group: "company",
    href: "/admin/team",
    permission: MANAGE,
  },
  {
    key: "operations",
    icon: Settings,
    group: "company",
    href: "/admin/operations",
    permission: OPERATIONS_TABS.map((tab) => tab.permission),
    also: ["/admin/health", "/admin/users", "/admin/settings", "/admin/video", "/audit"],
  },
  {
    key: "assistant",
    icon: Sparkles,
    group: "company",
    href: "/admin/assistant",
    permission: MANAGE,
  },
];

export const SECTION_GROUPS = ["workspace", "business", "company"] as const;

/** The pages that follow the chosen scope. Everywhere else still shows the whole company. */
const SCOPED_PATHS: ReadonlySet<string> = new Set([
  "/admin",
  "/admin/performance",
  "/admin/clients",
  "/admin/clients/deleted",
  "/admin/clients/new",
  "/admin/subscriptions",
  "/admin/accounts",
  "/admin/sales",
  "/admin/support",
  "/admin/products",
  "/admin/assistant",
]);
/** A client's own file: it belongs to one client, so the scope is kept while reading it and picks a list, not a file. */
const CLIENT_FILE = /^\/admin\/clients\/[^/]+$/;

export const isClientFile = (pathname: string) => CLIENT_FILE.test(pathname) && !SCOPED_PATHS.has(pathname);
export const followsScope = (pathname: string) => SCOPED_PATHS.has(pathname) || isClientFile(pathname);
/** The pages drawn from the panel's shared reads: coming to one from elsewhere reads them again. */
export const isPanelList = (pathname: string) => SCOPED_PATHS.has(pathname);

/** The menu this person gets: a section they may not open is not in it. */
export const sectionsFor = (can: (permission: string) => boolean): readonly Section[] => SECTIONS.filter((section) => [section.permission].flat().some(can));

/** How exactly a section claims a path: the longest claim wins, so /admin/demo-requests is never /admin's. */
function claim(section: Section, pathname: string): number {
  let best = 0;
  for (const base of [section.href, ...(section.also ?? [])]) {
    // /admin is only itself: every page of the panel sits under it.
    if (pathname === base || (base !== "/admin" && pathname.startsWith(`${base}/`))) best = Math.max(best, base.length);
  }
  return best;
}

/** The section a path is in, or null on a page the menu does not know (help, a notice). */
export function locate(sections: readonly Section[], pathname: string): Section | null {
  const [best] = sections.map((section) => ({ section, length: claim(section, pathname) })).sort((a, b) => b.length - a.length);
  return best === undefined || best.length === 0 ? null : best.section;
}
