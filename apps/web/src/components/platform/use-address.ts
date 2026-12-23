import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const BACK = "platform.back";
/** Typing in a search writes the address once the typing pauses: browsers refuse a write per letter. */
const SETTLE_MS = 250;

/**
 * A list's search, filters and page, kept in the address as well: a reload, the browser's Back and a link sent
 * to oneself all open the same list. The last list looked at is also what «رجوع» on a client's file goes to.
 */
export function useAddress<K extends string>(keys: readonly K[]): [Record<K, string>, (patch: Partial<Record<K, string>>) => void] {
  const params = useSearchParams();
  const pathname = usePathname();
  const read = () => Object.fromEntries(keys.map((key) => [key, params.get(key) ?? ""])) as Record<K, string>;
  const [state, setState] = useState(read);
  const last = useRef(params.toString());
  const written = useRef<string | null>(null);
  const set = useCallback((patch: Partial<Record<K, string>>) => setState((prev) => ({ ...prev, ...patch })), []);

  // A link to this same page (its place in the menu, a number that opens one of its tabs) opens what it says.
  useEffect(() => {
    const query = params.toString();
    if (query === last.current) return;
    last.current = query;
    const own = query === written.current;
    written.current = null;
    if (!own) setState(read());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new address counts, not a new `keys` array
  }, [params]);

  useEffect(() => {
    // «إضافة عميل» opens over the list: the list under it is not where one goes back to.
    if (pathname.endsWith("/new")) return;
    const query = new URLSearchParams(Object.entries<string>(state).filter(([, value]) => value !== "")).toString();
    const address = query === "" ? pathname : `${pathname}?${query}`;
    try {
      sessionStorage.setItem(BACK, address);
    } catch {
      // unavailable storage: «رجوع» goes to the whole list
    }
    if (address === `${window.location.pathname}${window.location.search}`) return;
    const id = setTimeout(() => {
      written.current = query;
      window.history.replaceState(null, "", address);
    }, SETTLE_MS);
    return () => clearTimeout(id);
  }, [state, pathname]);

  return [state, set];
}

/** Where «رجوع» goes from a client's file: the list it was opened from, as it was left. */
export function listBehind(): string {
  try {
    const kept = sessionStorage.getItem(BACK);
    return kept !== null && kept.startsWith("/admin/") ? kept : "/admin/clients";
  } catch {
    return "/admin/clients";
  }
}

/** Something this person chose for a list, kept on this device. */
export function readKept<T>(key: string, valid: (value: unknown) => value is T, otherwise: T): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return valid(value) ? value : otherwise;
  } catch {
    return otherwise;
  }
}

export function keep(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // unavailable storage: the choice holds until the page is reloaded
  }
}
