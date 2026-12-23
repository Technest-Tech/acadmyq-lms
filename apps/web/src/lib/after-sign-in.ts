import type { Session } from "@/lib/api";
import { isPlatformAccount } from "@/components/platform/account";

/** Where a sign-in lands when nothing else was asked for. It sends each kind of account to its own home. */
export const SIGNED_IN_HOME = "/dashboard";

const DOORS = ["/login", "/forgot-password", "/reset-password"];

/**
 * The page a `next` really names on this site, or null.
 *
 * `next` sits in a link anybody can write, so it is never followed as it stands: it is resolved the
 * way the browser would, and only a page of this very address comes back. That is what refuses
 * `https://…`, `//…`, `/\…` and `/.//…`, which all leave the site.
 */
function ownPage(next: string | null): string | null {
  if (next === null || !next.startsWith("/")) return null;
  let url: URL;
  try {
    url = new URL(next, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin || url.pathname.startsWith("//")) return null;
  if (url.pathname === "/" || url.pathname === SIGNED_IN_HOME || DOORS.includes(url.pathname)) return null;

  return url.pathname + url.search + url.hash;
}

/** The sign-in page, remembering the page the visitor was on so they come back to it. */
export function signInPath(): string {
  const { pathname, search, hash } = window.location;
  const page = ownPage(pathname + search + hash);

  return page === null ? "/login" : `/login?next=${encodeURIComponent(page)}`;
}

/**
 * Where to go once signed in: the page asked for, when it belongs to who signed in. The person at
 * the form may not be the one whose page it was, so the platform's pages open for the Super Admin
 * only, and an academy's pages never for a Super Admin standing outside any academy.
 */
export function afterSignIn(who: Pick<Session, "role" | "academyId">): string {
  const page = ownPage(new URLSearchParams(window.location.search).get("next"));
  if (page === null) return SIGNED_IN_HOME;

  return /^\/admin(?![^/?#])/.test(page) === isPlatformAccount(who) ? page : SIGNED_IN_HOME;
}
