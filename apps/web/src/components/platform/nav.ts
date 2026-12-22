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
 * The platform's menu: eleven sections in three groups, in the approved design's order (V2). A section
 * is a job, not a page: until it is rebuilt it opens the page that does that job today, and where one job
 * has several pages they are the tabs across its top, so no page is lost.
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

export interface SectionPage {
  /** `platform.tabs.<key>`. */
  key: string;
  href: string;
  permission: string;
  /** Paths that belong to this page besides `href` and what is under it. */
  also?: readonly string[];
}

export interface Section {
  key: SectionKey;
  icon: LucideIcon;
  group: "workspace" | "business" | "company";
  /** The first page this person may open is where the section goes. */
  pages: readonly SectionPage[];
  /** Nothing behind it yet: it stays in the menu, marked «قريبًا». */
  soon?: true;
}

const MANAGE = "platform.manage";

export const SECTIONS: readonly Section[] = [
  {
    key: "today",
    icon: LayoutGrid,
    group: "workspace",
    pages: [{ key: "today", href: "/admin", permission: "academy.read" }],
  },
  {
    key: "performance",
    icon: ChartPie,
    group: "workspace",
    pages: [{ key: "performance", href: "/admin/performance", permission: "academy.read" }],
  },
  {
    key: "clients",
    icon: Users,
    group: "business",
    pages: [{ key: "clients", href: "/admin/clients", permission: "academy.read" }],
  },
  {
    key: "products",
    icon: Boxes,
    group: "business",
    pages: [{ key: "whatsapp", href: "/admin/automation", permission: "automation.manage", also: ["/admin/video"] }],
  },
  {
    key: "subscriptions",
    icon: CalendarCheck,
    group: "business",
    pages: [{ key: "subscriptions", href: "/admin/subscriptions", permission: MANAGE }],
  },
  {
    key: "sales",
    icon: ChartNoAxesCombined,
    group: "business",
    pages: [
      { key: "leads", href: "/admin/sales", permission: MANAGE },
      { key: "demos", href: "/admin/demo-requests", permission: MANAGE },
    ],
  },
  {
    key: "accounts",
    icon: Wallet,
    group: "business",
    // Dues, contracts, payments and settings carry their own tabs inside, until this section is rebuilt.
    pages: [{ key: "accounts", href: "/admin/accounts", permission: MANAGE }],
  },
  {
    key: "support",
    icon: Headset,
    group: "business",
    pages: [
      { key: "tickets", href: "/admin/support", permission: MANAGE },
      { key: "helpCentre", href: "/admin/help-videos", permission: MANAGE },
    ],
  },
  {
    key: "team",
    icon: ContactRound,
    group: "company",
    soon: true,
    pages: [{ key: "team", href: "/admin/team", permission: "academy.read" }],
  },
  {
    key: "operations",
    icon: Settings,
    group: "company",
    pages: [
      { key: "health", href: "/admin/health", permission: MANAGE },
      { key: "users", href: "/admin/users", permission: "user.read_platform" },
      { key: "audit", href: "/audit", permission: "audit.read" },
      { key: "settings", href: "/admin/settings", permission: MANAGE },
    ],
  },
  {
    key: "assistant",
    icon: Sparkles,
    group: "company",
    soon: true,
    pages: [{ key: "assistant", href: "/admin/assistant", permission: "academy.read" }],
  },
];

export const SECTION_GROUPS = ["workspace", "business", "company"] as const;

/** The pages that follow the chosen scope. Everywhere else still shows the whole company. */
const SCOPED_PATHS: ReadonlySet<string> = new Set(["/admin", "/admin/clients", "/admin/clients/deleted", "/admin/clients/new", "/admin/subscriptions"]);
/** A client's own file: it belongs to one client, so the scope is kept while reading it and picks a list, not a file. */
const CLIENT_FILE = /^\/admin\/clients\/[^/]+$/;

export const isClientFile = (pathname: string) => CLIENT_FILE.test(pathname) && !SCOPED_PATHS.has(pathname);
export const followsScope = (pathname: string) => SCOPED_PATHS.has(pathname) || isClientFile(pathname);
/** The pages drawn from the panel's shared reads: coming to one from elsewhere reads them again. */
export const isPanelList = (pathname: string) => SCOPED_PATHS.has(pathname);

export interface VisibleSection extends Section {
  href: string;
}

/** The menu this person gets: a section with no page they may open is not in it. */
export function sectionsFor(can: (permission: string) => boolean): VisibleSection[] {
  return SECTIONS.flatMap((section) => {
    const pages = section.pages.filter((page) => can(page.permission));
    const first = pages[0];
    return first === undefined ? [] : [{ ...section, pages, href: first.href }];
  });
}

/** How exactly a page claims a path: the longest claim wins, so /admin/demo-requests is never /admin's. */
function claim(page: SectionPage, pathname: string): number {
  let best = 0;
  for (const base of [page.href, ...(page.also ?? [])]) {
    const under = base.endsWith("/") ? pathname.startsWith(base) : pathname.startsWith(`${base}/`);
    // /admin is only itself: every page of the panel sits under it.
    if (pathname === base || (under && base !== "/admin")) best = Math.max(best, base.length);
  }
  return best;
}

/** The section and page a path is in, or null on a page the menu does not know (help, a notice). */
export function locate(sections: readonly VisibleSection[], pathname: string): { section: VisibleSection; page: SectionPage } | null {
  let best: { section: VisibleSection; page: SectionPage; length: number } | null = null;
  for (const section of sections) {
    for (const page of section.pages) {
      const length = claim(page, pathname);
      if (length > (best?.length ?? 0)) best = { section, page, length };
    }
  }
  return best;
}
