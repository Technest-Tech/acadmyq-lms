import {
  Award,
  CalendarCheck2,
  Clapperboard,
  KeyRound,
  LayoutDashboard,
  Library,
  ListChecks,
  MessageCircle,
  MonitorSmartphone,
  Newspaper,
  ShoppingBag,
  Store,
  TicketPercent,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

/**
 * The studio's navigation. Every destination a course-platform account had in the old shell is
 * here, on the same URL, behind the same two checks the old shell made (payment methods also open to
 * `payment_method.manage` alone, as its endpoint does):
 *
 *  - `permission`: what the person's role allows (a staff login sees only its own rows);
 *  - `capability`: what the client's plan carries (a feature we switched off does not exist).
 *
 * The server enforces both; this only decides what is listed. `key` is the old shell's nav key and
 * is written to `data-nav`, so anything that already points at a nav row (help, tests) still finds
 * it. A new studio page gets ONE entry here, and nothing else in the shell changes.
 *
 * Three groups. `workspace` and `platform` are the approved design's sidebar. `tools` holds what
 * that design does not draw but the product has: it is a closed "more tools" list under them, so
 * the daily four stay the first thing seen.
 */
export type StudioNavGroup = "workspace" | "platform" | "tools";

export type StudioNavKey =
  | "lmsHome"
  | "courses"
  | "lmsLearners"
  | "lmsSales"
  | "lmsSite"
  | "lmsPayments"
  | "lmsWhatsapp"
  | "lmsWatch"
  | "lmsCodes"
  | "lmsCoupons"
  | "lmsBooks"
  | "lmsBlog"
  | "lmsBookings"
  | "lmsQuizzes"
  | "lmsCertificates";

export interface StudioNavItem {
  key: StudioNavKey;
  /** Its label is `studio.nav.<key>`. */
  href: string;
  icon: LucideIcon;
  group: StudioNavGroup;
  /** Any one of these opens the page, as on the server. */
  permission: string | readonly string[];
  capability?: string;
}

export const STUDIO_NAV: readonly StudioNavItem[] = [
  { key: "lmsHome", href: "/lms", icon: LayoutDashboard, group: "workspace", permission: "course.read" },
  { key: "courses", href: "/lms/courses", icon: Clapperboard, group: "workspace", permission: "course.read", capability: "lms" },
  { key: "lmsLearners", href: "/lms/learners", icon: Users, group: "workspace", permission: "learner.read" },
  { key: "lmsSales", href: "/lms/sales", icon: ShoppingBag, group: "workspace", permission: "course_order.read", capability: "lms" },

  { key: "lmsSite", href: "/lms/site", icon: Store, group: "platform", permission: "course.read" },
  { key: "lmsPayments", href: "/lms/payments", icon: Wallet, group: "platform", permission: ["course_order.read", "payment_method.manage"], capability: "lms" },
  { key: "lmsWhatsapp", href: "/lms/whatsapp", icon: MessageCircle, group: "platform", permission: "settings.manage", capability: "whatsapp.automation" },
  { key: "lmsWatch", href: "/lms/watch", icon: MonitorSmartphone, group: "platform", permission: "settings.manage", capability: "lms" },

  { key: "lmsCodes", href: "/lms/codes", icon: KeyRound, group: "tools", permission: "access_code.manage" },
  { key: "lmsCoupons", href: "/lms/coupons", icon: TicketPercent, group: "tools", permission: "course_coupon.manage", capability: "lms" },
  { key: "lmsBooks", href: "/lms/books", icon: Library, group: "tools", permission: "course.read", capability: "lms" },
  { key: "lmsQuizzes", href: "/lms/quizzes", icon: ListChecks, group: "tools", permission: "course.read" },
  { key: "lmsCertificates", href: "/lms/certificates", icon: Award, group: "tools", permission: "course.manage", capability: "lms" },
  { key: "lmsBlog", href: "/lms/blog", icon: Newspaper, group: "tools", permission: "course.read", capability: "lms" },
  { key: "lmsBookings", href: "/lms/bookings", icon: CalendarCheck2, group: "tools", permission: "booking.read", capability: "lms" },
];

export const STUDIO_NAV_GROUPS: readonly StudioNavGroup[] = ["workspace", "platform", "tools"];

/** The plan and usage page: reached from the storage meter and the account menu, not a nav row. */
export const STUDIO_PLAN_HREF = "/lms/plan";

/** What this person, on this plan, is shown. */
export function studioNavFor(
  can: (permission: string) => boolean,
  capabilities: readonly string[] | null,
): StudioNavItem[] {
  return STUDIO_NAV.filter(
    (item) =>
      [item.permission].flat().some(can) &&
      (item.capability === undefined || capabilities === null || capabilities.includes(item.capability)),
  );
}

/** The overview is itself only; every other row also owns the pages under it. */
export function studioNavMatches(item: Pick<StudioNavItem, "href">, pathname: string): boolean {
  return item.href === "/lms" ? pathname === "/lms" : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** The nav row the current page belongs to, if any. */
export function studioActiveItem(items: readonly StudioNavItem[], pathname: string): StudioNavItem | undefined {
  return items.find((item) => studioNavMatches(item, pathname));
}
