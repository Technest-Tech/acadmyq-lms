"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useAuth } from "@/components/auth-provider";
import {
  getClientAttention,
  getDues,
  getLmsUsage,
  getSystemHealth,
  listClients,
  listDemoBookings,
  listFinancePayments,
  type ListResult,
} from "@/lib/api";
import { getCompany, type CompanyDesk } from "@/lib/company-api";
import { listSalesLeads } from "@/lib/sales-api";
import { getSupportInbox } from "@/lib/support-api";
import { followsScope, isPanelList } from "./nav";
import type { Scope } from "./scope";
import type { FinanceLedgerRow } from "./types";
import { allWork, type WorkFilter, type WorkItem, type WorkSources } from "./work";

/** The parts of the business a read covers, named so a failed one can be said by name. */
export const SOURCE_KEYS = ["clients", "attention", "health", "dues", "tickets", "leads", "bookings", "lms", "payments", "company"] as const;
export type SourceKey = (typeof SOURCE_KEYS)[number];

export interface PlatformSources extends WorkSources {
  payments: FinanceLedgerRow[];
}

const EMPTY_SOURCES: PlatformSources = {
  clients: [],
  attention: null,
  health: null,
  dues: null,
  tickets: [],
  leads: [],
  bookings: [],
  lms: [],
  payments: [],
  company: null,
};

export const NO_FILTER: WorkFilter = { urgentOnly: false, mineOnly: false, dept: null };

/**
 * What the panel's frame and its first page share: one read of every worklist, the scope they are looked
 * at in, and the filters of the list. It lives in the frame, so moving between pages neither loses the
 * chosen scope nor asks the server again.
 *
 * A read that failed is NAMED (`failed`) and its last good answer kept: a list that is silently shorter
 * would read as "nothing is waiting".
 */
export interface PlatformData {
  sources: PlatformSources;
  /** Which reads have answered at least once, so a number is not shown as 0 before it is known. */
  known: ReadonlySet<SourceKey>;
  failed: readonly SourceKey[];
  /** Every read of the first round has come back, well or not. */
  settled: boolean;
  now: Date;
  /** What the selector is set to… */
  scope: Scope;
  setScope: (scope: Scope) => void;
  /** …and whether the open page follows it. Pages that are not rebuilt yet show the whole company. */
  scoped: boolean;
  /** Everything waiting today in the scope in force, most harmful first… */
  work: WorkItem[];
  /** …and what was put off, the nearest day first. */
  later: WorkItem[];
  filter: WorkFilter;
  setFilter: Dispatch<SetStateAction<WorkFilter>>;
  /** The bell: work nobody has marked as read. */
  unseen: number;
  markSeen: () => void;
  refresh: () => void;
  /** Keep what a write to the company's desk answered with: the whole of it, as it now stands. */
  keepCompany: (desk: CompanyDesk) => void;
}

const PlatformDataContext = createContext<PlatformData | null>(null);

export function usePlatformData(): PlatformData {
  const value = useContext(PlatformDataContext);
  if (value === null) throw new Error("usePlatformData must be used within a PlatformDataProvider");
  return value;
}

/** Each round fans out over every client on the server, so it is slow on purpose. */
const POLL_MS = 300_000;
const SEEN_KEY = "platform.alertsSeen";
/** The most pages one list is followed through: a guard, far above what the business holds. */
const MAX_PAGES = 20;

/** Every row of a paged list: the first page says how many there are, the rest are read together. */
export async function everyPage<T>(read: (page: number) => Promise<{ rows: T[]; total: number; pageSize: number }>, most = MAX_PAGES): Promise<T[]> {
  const first = await read(1);
  const pages = Math.min(most, Math.ceil(first.total / Math.max(1, first.pageSize)));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => read(i + 2)));
  return [first, ...rest].flatMap((page) => page.rows);
}

const pageOf = <T,>(result: ListResult<T>) => ({ rows: result.rows, total: result.total, pageSize: result.pageSize });

/** The books' own day (Cairo), which the server also answers with the dues. */
export function deskToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(now);
}

function readSeen(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function PlatformDataProvider({ children }: { children: ReactNode }) {
  const { can } = useAuth();
  const pathname = usePathname();
  const [sources, setSources] = useState<PlatformSources>(EMPTY_SOURCES);
  const [known, setKnown] = useState<ReadonlySet<SourceKey>>(new Set());
  const [failed, setFailed] = useState<readonly SourceKey[]>([]);
  const [settled, setSettled] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [scope, setScopeState] = useState<Scope>("all");
  const [filter, setFilter] = useState<WorkFilter>(NO_FILTER);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const round = useRef(0);
  const readAt = useRef(0);

  const readsClients = can("academy.read");
  const manages = can("platform.manage");

  const refresh = useCallback(() => {
    const mine = ++round.current;
    const at = new Date();
    readAt.current = at.getTime();
    const month = deskToday(at).slice(0, 7);
    const reads: Partial<{ [K in SourceKey]: () => Promise<PlatformSources[K]> }> = {
      ...(readsClients ? { clients: () => listClients().then((r) => r.clients) } : {}),
      ...(manages
        ? {
            attention: getClientAttention,
            health: getSystemHealth,
            dues: getDues,
            tickets: () => everyPage((page) => getSupportInbox({ status: "OPEN", page })),
            leads: () => everyPage((page) => listSalesLeads({ filter: { due: "1" }, page, pageSize: 100 }).then(pageOf)),
            bookings: () => listDemoBookings().then((r) => r.bookings),
            lms: () => getLmsUsage().then((r) => r.academies),
            company: getCompany,
            payments: () => everyPage((page) => listFinancePayments({ filter: { month }, page, pageSize: 100 }).then(pageOf)),
          }
        : {}),
    };

    void Promise.all(
      (Object.keys(reads) as SourceKey[]).map(async (key) => {
        try {
          return { key, value: await reads[key]!(), ok: true as const };
        } catch {
          return { key, ok: false as const };
        }
      }),
    ).then((answers) => {
      // A newer round has started: its answers are the ones to show.
      if (mine !== round.current) return;
      const good = answers.filter((a) => a.ok);
      setSources((prev) => ({ ...prev, ...Object.fromEntries(good.map((a) => [a.key, a.value])) }));
      setKnown((prev) => new Set([...prev, ...good.map((a) => a.key)]));
      setFailed(answers.filter((a) => !a.ok).map((a) => a.key));
      setNow(at);
      setSettled(true);
    });
  }, [readsClients, manages]);

  // On a timer while the tab is on screen; a tab that was away longer than a round catches up when seen.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "hidden" && Date.now() - readAt.current >= POLL_MS) refresh();
    };
    refresh();
    const id = setInterval(tick, POLL_MS / 5);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("support:changed", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("support:changed", refresh);
    };
  }, [refresh]);

  // Coming back to a list from somewhere else re-reads it: what was just dealt with there is gone from it.
  const listed = isPanelList(pathname);
  const wasListed = useRef(listed);
  useEffect(() => {
    if (listed && !wasListed.current) refresh();
    wasListed.current = listed;
  }, [listed, refresh]);

  const setScope = useCallback((next: Scope) => {
    setScopeState(next);
    setFilter(NO_FILTER);
  }, []);

  const scoped = followsScope(pathname);
  const everything = useMemo(() => allWork(sources, "all", now), [sources, now]);
  const here = useMemo(
    () => (scoped && scope !== "all" ? allWork(sources, scope, now) : everything),
    [sources, scoped, scope, now, everything],
  );
  const work = useMemo(() => here.filter((item) => item.until === null), [here]);
  const later = useMemo(
    () => here.filter((item) => item.until !== null).sort((a, b) => (a.until ?? "").localeCompare(b.until ?? "")),
    [here],
  );
  const keepCompany = useCallback((company: CompanyDesk) => setSources((prev) => ({ ...prev, company })), []);

  useEffect(() => setSeen(new Set(readSeen())), []);
  const keepSeen = useCallback((ids: string[]) => {
    setSeen(new Set(ids));
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
    } catch {
      // unavailable storage: read stays read until the page is reloaded
    }
  }, []);
  // Something dealt with is forgotten, so the same trouble coming back rings again. Only on a full
  // answer: a failed read must not make old alerts look new.
  useEffect(() => {
    if (!settled || failed.length > 0) return;
    const here = new Set(everything.map((item) => item.id));
    const kept = readSeen();
    if (kept.some((id) => !here.has(id))) keepSeen(kept.filter((id) => here.has(id)));
  }, [settled, failed, everything, keepSeen]);
  const markSeen = useCallback(
    () => keepSeen([...new Set([...readSeen(), ...work.map((item) => item.id)])]),
    [keepSeen, work],
  );
  const unseen = sources.company?.task_alerts === false ? 0 : work.filter((item) => !seen.has(item.id)).length;

  const value = useMemo<PlatformData>(
    () => ({ sources, known, failed, settled, now, scope, setScope, scoped, work, later, filter, setFilter, unseen, markSeen, refresh, keepCompany }),
    [sources, known, failed, settled, now, scope, setScope, scoped, work, later, filter, unseen, markSeen, refresh, keepCompany],
  );

  return <PlatformDataContext.Provider value={value}>{children}</PlatformDataContext.Provider>;
}
