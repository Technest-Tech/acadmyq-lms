import {
  BarChart3,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Link2,
  ListOrdered,
  Megaphone,
  MessageSquareQuote,
  Palette,
  Phone,
  Scale,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { LearnSiteContent } from "@/lib/learn-api";

/**
 * What the public site is made of (docs/lms/09): its sections, their limits and the choices a field
 * offers. The school's builder and the studio's page both read it, so neither can miss a section.
 * The limits repeat the server's (App\Support\LmsSiteProfile), which is what enforces them.
 */

export const BRAND_PRESETS = [
  "#12836a",
  "#0f766e",
  "#1d4ed8",
  // The colour a site opened from the public site starts with (LmsSiteProfile::SIGNUP_COLOR).
  "#2918bc",
  "#4f46e5",
  "#7c3aed",
  "#be123c",
  "#ea580c",
  "#ca8a04",
  "#15803d",
  "#0f172a",
];

export const ICONS = [
  "sparkles",
  "video",
  "award",
  "clock",
  "infinity",
  "smartphone",
  "users",
  "shield",
  "book",
  "headphones",
  "download",
  "check",
] as const;

export const SOCIALS = [
  "facebook",
  "instagram",
  "youtube",
  "tiktok",
  "telegram",
  "x",
  "linkedin",
  "website",
] as const;

export const CAPS = {
  badges: 6,
  stats: 4,
  points: 6,
  features: 8,
  steps: 6,
  instructors: 12,
  testimonials: 12,
  faq: 16,
  links: 8,
};

// ── the section registry ──────────────────────────────────────────────────────

export type BlockKey =
  | "brand"
  | "hero"
  | "stats"
  | "features"
  | "steps"
  | "about"
  | "instructors"
  | "testimonials"
  | "faq"
  | "cta"
  | "contact"
  | "footer"
  | "seo"
  | "legal";

type Group = "design" | "home" | "site" | "settings";

export interface SectionDef {
  key: BlockKey;
  group: Group;
  Icon: LucideIcon;
  color: string;
  /** The element id this section renders as on the site, for the preview's scroll-and-flash. */
  anchor: string | null;
  /** Which page of the site to preview while editing it. */
  page?: string;
  /** Sections the client can switch off entirely. The rest are structural. */
  toggle?: boolean;
  count?: (c: LearnSiteContent) => number;
  /** "The client put something of their own here" — drives the setup meter and the tick. */
  done: (c: LearnSiteContent) => boolean;
}

const filled = (...values: (string | undefined)[]) => values.some((value) => (value ?? "").trim() !== "");

/** Page order IS site order: the rail reads top-to-bottom the way the site does. */
export const SECTIONS: SectionDef[] = [
  {
    key: "brand",
    group: "design",
    Icon: Palette,
    color: "violet",
    anchor: "site-header",
    done: (c) => filled(c.brand.name, c.brand.logo_url, c.brand.tagline),
  },
  {
    key: "hero",
    group: "home",
    Icon: ImageIcon,
    color: "indigo",
    anchor: "site-hero",
    done: (c) => filled(c.hero.title, c.hero.subtitle, c.hero.image_url),
  },
  {
    key: "stats",
    group: "home",
    Icon: BarChart3,
    color: "blue",
    anchor: "site-stats",
    toggle: true,
    count: (c) => c.stats.items.length,
    done: (c) => c.stats.items.length > 0,
  },
  {
    key: "features",
    group: "home",
    Icon: Sparkles,
    color: "violet",
    anchor: "site-features",
    toggle: true,
    count: (c) => c.features.items.length,
    done: (c) => c.features.items.length > 0,
  },
  {
    key: "steps",
    group: "home",
    Icon: ListOrdered,
    color: "blue",
    anchor: "site-steps",
    toggle: true,
    count: (c) => c.steps.items.length,
    done: (c) => c.steps.items.length > 0,
  },
  {
    key: "about",
    group: "home",
    Icon: Layers,
    color: "indigo",
    anchor: "site-about",
    page: "/about",
    toggle: true,
    done: (c) => filled(c.about.body, c.about.mission, c.about.approach),
  },
  {
    key: "instructors",
    group: "home",
    Icon: Users,
    color: "emerald",
    anchor: "site-instructors",
    toggle: true,
    count: (c) => c.instructors.items.length,
    done: (c) => c.instructors.items.length > 0,
  },
  {
    key: "testimonials",
    group: "home",
    Icon: MessageSquareQuote,
    color: "amber",
    anchor: "site-testimonials",
    toggle: true,
    count: (c) => c.testimonials.items.length,
    done: (c) => c.testimonials.items.length > 0,
  },
  {
    key: "faq",
    group: "home",
    Icon: HelpCircle,
    color: "blue",
    anchor: "site-faq",
    toggle: true,
    count: (c) => c.faq.items.length,
    done: (c) => c.faq.items.length > 0,
  },
  {
    key: "cta",
    group: "home",
    Icon: Megaphone,
    color: "rose",
    anchor: "site-cta",
    toggle: true,
    done: (c) => filled(c.cta.title, c.cta.subtitle, c.cta.button_label),
  },
  {
    key: "contact",
    group: "site",
    Icon: Phone,
    color: "emerald",
    anchor: "site-footer",
    toggle: true,
    done: (c) => filled(c.contact.whatsapp, c.contact.phone, c.contact.email),
  },
  {
    key: "footer",
    group: "site",
    Icon: Link2,
    color: "slate",
    anchor: "site-footer",
    count: (c) => c.footer.links.length,
    done: (c) => filled(c.footer.note) || c.footer.links.length > 0,
  },
  {
    key: "seo",
    group: "settings",
    Icon: Search,
    color: "slate",
    anchor: null,
    done: (c) => filled(c.seo.title, c.seo.description, c.seo.og_image_url),
  },
  {
    key: "legal",
    group: "settings",
    Icon: Scale,
    color: "slate",
    anchor: null,
    page: "/legal/terms",
    done: (c) => filled(c.legal.business_name, c.legal.terms, c.legal.refund, c.legal.privacy),
  },
];

export const GROUPS: Group[] = ["design", "home", "site", "settings"];

/** The `show` flag of a toggleable section, read and written without a cast at every call site. */
export function visibility(content: LearnSiteContent, key: BlockKey): boolean {
  const block = content[key] as { show?: boolean };
  return block.show !== false;
}

/** A section, or the switches of the site menu's pages (part of "search and sharing" for the school). */
export type SiteBlock = BlockKey | "pages";

/** Patch one block of the document; every field editor goes through this, so nothing mutates it. */
export type SiteSetter = <K extends keyof LearnSiteContent>(
  block: K,
  patch: Partial<LearnSiteContent[K]>,
) => void;
