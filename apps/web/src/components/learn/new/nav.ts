import type { NavItem } from "@/components/learn/site-chrome";

/** How much of the bar the menu may take, in letters. Each item also costs its own side padding. */
const BUDGET = 72;
const PADDING = 4;

/**
 * Which menu items sit in the bar and which go under "More". A trainer can switch on eight pages and
 * add booking forms with names of any length, and the bar must never wrap or run into the sign-in
 * button. The order is always theirs: what does not fit is cut from the end.
 */
export function splitNav(items: NavItem[]): { bar: NavItem[]; more: NavItem[] } {
  let used = 0;
  let count = 0;
  for (const item of items) {
    used += Math.min(item.label.length, 22) + PADDING;
    if (used > BUDGET) break;
    count++;
  }
  return { bar: items.slice(0, count), more: items.slice(count) };
}

/** Is this the page the visitor is on? A course's own page belongs to "Courses". */
export function isCurrent(href: string, pathname: string | null, base: string): boolean {
  if (!pathname) return false;
  if (href === base) return pathname === base;
  if (href === `${base}/courses` && pathname.startsWith(`${base}/c/`)) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}
