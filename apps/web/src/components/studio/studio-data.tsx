"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  getBookingSummary,
  getCourseSalesSummary,
  getLmsDashboard,
  type LmsDashboard,
} from "@/lib/api";
import { STUDIO_PLAN_HREF } from "./nav";

/**
 * What the studio's frame knows about the account, read once and shared: the storage meter, the
 * site's address behind "preview my site", and the counts the sidebar and the bell share. A studio
 * page that needs the same facts (the overview's plan notice, the plan page) reads them from here
 * with `useStudioData()` instead of asking the server again.
 *
 * Every read is best-effort and gated the way the old shell gated its badges: someone who may not
 * see the sales is never asked for the sales count. A failed read leaves its value as it was.
 *
 * After a change that moves one of these numbers (an upload finished, a receipt decided), call
 * `refresh()` from the hook, or from outside React fire `window.dispatchEvent(new Event(STUDIO_REFRESH_EVENT))`.
 */
export interface StudioData {
  /** GET /api/courses/dashboard: storage, plan, site, counts. `null` until it lands or when not allowed. */
  dashboard: LmsDashboard | null;
  /** True once the dashboard read has answered (or was never allowed), so a screen can stop its skeleton. */
  dashboardSettled: boolean;
  /**
   * Orders whose transfer waits for a decision (`under_review`): the Orders row's badge and the
   * bell.
   */
  pendingReceipts: number;
  /** Booking requests nobody has picked up. */
  newBookings: number;
  /** Papers the trainer has still to mark: the Quizzes row's badge and the bell. */
  papersWaiting: number;
  /** May this person see orders / bookings at all? (Permission and plan, as the server checks.) */
  seesOrders: boolean;
  seesBookings: boolean;
  refresh: () => void;
}

const EMPTY: StudioData = {
  dashboard: null,
  dashboardSettled: false,
  pendingReceipts: 0,
  newBookings: 0,
  papersWaiting: 0,
  seesOrders: false,
  seesBookings: false,
  refresh: () => {},
};

export const StudioDataContext = createContext<StudioData | null>(null);

/** Safe outside the provider (a screen rendered alone in a test): everything reads as "not yet". */
export function useStudioData(): StudioData {
  return useContext(StudioDataContext) ?? EMPTY;
}

export const STUDIO_REFRESH_EVENT = "studio:refresh";

/** Run now and every `ms` while the tab is on screen; a hidden tab asks nothing and catches up when seen. */
function pollWhileVisible(run: () => void, ms: number): () => void {
  const visible = () => document.visibilityState !== "hidden";
  run();
  const id = setInterval(() => {
    if (visible()) run();
  }, ms);
  const onVisibility = () => {
    if (visible()) run();
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(id);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

export function StudioDataProvider({ children }: { children: ReactNode }) {
  const { session, can } = useAuth();
  const pathname = usePathname();
  const [dashboard, setDashboard] = useState<LmsDashboard | null>(null);
  const [dashboardSettled, setDashboardSettled] = useState(false);
  const [pendingReceipts, setPendingReceipts] = useState(0);
  const [newBookings, setNewBookings] = useState(0);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    window.addEventListener(STUDIO_REFRESH_EVENT, refresh);
    return () => window.removeEventListener(STUDIO_REFRESH_EVENT, refresh);
  }, [refresh]);

  const hasLms = session?.capabilities?.includes("lms") ?? true;
  const signedIn = session !== null;
  const seesCourses = signedIn && can("course.read");
  const seesOrders = signedIn && can("course_order.read") && hasLms;
  const seesBookings = signedIn && can("booking.read") && hasLms;

  // Storage, plan and site move slowly: every five minutes, and when a page says so. The two pages
  // that are ABOUT them read again on every visit: a trainer who just published a course and comes
  // back to the overview must find that step ticked.
  const shows = pathname === "/lms" || pathname === STUDIO_PLAN_HREF ? pathname : null;
  useEffect(() => {
    if (!seesCourses) {
      setDashboard(null);
      setDashboardSettled(true);
      return;
    }
    let alive = true;
    const stop = pollWhileVisible(
      () =>
        void getLmsDashboard()
          .then((d) => alive && setDashboard(d))
          .catch(() => {})
          .finally(() => alive && setDashboardSettled(true)),
      300_000,
    );
    return () => {
      alive = false;
      stop();
    };
  }, [seesCourses, shows, tick]);

  // The counts are derived state (they clear when someone decides, not when someone looks), so they
  // are re-read on every navigation and once a minute.
  useEffect(() => {
    if (!seesOrders) {
      setPendingReceipts(0);
      return;
    }
    let alive = true;
    const stop = pollWhileVisible(
      () =>
        void getCourseSalesSummary()
          .then((s) => alive && setPendingReceipts(s.stats.under_review))
          .catch(() => {}),
      60_000,
    );
    return () => {
      alive = false;
      stop();
    };
  }, [seesOrders, pathname, tick]);

  useEffect(() => {
    if (!seesBookings) {
      setNewBookings(0);
      return;
    }
    let alive = true;
    const stop = pollWhileVisible(
      () =>
        void getBookingSummary()
          .then((s) => alive && setNewBookings(s.stats.new))
          .catch(() => {}),
      60_000,
    );
    return () => {
      alive = false;
      stop();
    };
  }, [seesBookings, pathname, tick]);

  const papersWaiting = dashboard?.stats.papers_waiting ?? 0;
  const value = useMemo<StudioData>(
    () => ({ dashboard, dashboardSettled, pendingReceipts, newBookings, papersWaiting, seesOrders, seesBookings, refresh }),
    [dashboard, dashboardSettled, pendingReceipts, newBookings, papersWaiting, seesOrders, seesBookings, refresh],
  );

  return <StudioDataContext.Provider value={value}>{children}</StudioDataContext.Provider>;
}
