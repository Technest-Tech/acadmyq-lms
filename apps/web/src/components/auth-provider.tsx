"use client";

import { setAcademyClock } from "@/lib/academy-clock";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  ApiError,
  exitAcademy as apiExitAcademy,
  getMe,
  logout as apiLogout,
  setLocale as apiSetLocale,
  SESSION_EXPIRED_EVENT,
  type Session,
} from "@/lib/api";
import { rememberWorkspace } from "@/lib/branding";
import { isPlatformAccount } from "@/components/platform/account";
import { isStudioAccount } from "@/components/studio/account";
import { setLatinDigits } from "@/lib/numerals";

interface AuthValue {
  session: Session | null;
  loading: boolean;
  /** True only when the resolved session grants the capability code. */
  can: (permission: string) => boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  /** They pressed "sign out" themselves: the next sign-in here starts at home, not on their page. */
  signedOut?: boolean;
  changeLocale: (locale: "ar" | "en") => Promise<void>;
  exitAcademy: () => Promise<void>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (value === null) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return value;
}

/**
 * Client-side session holder (Sprint 2 §6.1). Fetches /auth/me once on mount; the
 * resolved role + permission set drive every nav item and affordance. Identity is the
 * Sanctum cookie, but authority is whatever the server says *now* — so a refresh()
 * re-reads it (a revoked role disappears without a re-login, §3.7). A failed fetch means
 * no valid session → the consumer redirects to /login.
 */
/**
 * Read the session, giving a failure that is NOT a 401 one more chance.
 *
 * A 401 is a real answer: there is no session. Anything else — a dropped connection, a timeout, a
 * 5xx — is the line, not the session, and treating it as "signed out" bounced people who had just
 * signed in straight back to the sign-in form (the "I have to log in twice" report: on a jittery
 * line the panel's first /auth/me right after a sign-in is exactly the request that fails).
 */
async function readSession(): Promise<Session> {
  try {
    return await getMe();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) throw err;
    await new Promise((resolve) => setTimeout(resolve, 700));
    return getMe();
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const router = useRouter();

  const refresh = useCallback(async () => {
    try {
      const me = await readSession();
      // Before the session lands, so the first number the shell renders is already in its digits.
      // The course studio and the platform's own panel write 0-9 too, as their designs do.
      setLatinDigits(me.academy?.profile === "CENTRE" || isStudioAccount(me) || isPlatformAccount(me));
      // And the clock every lesson time is read on, before any screen formats one.
      setAcademyClock(me.academy?.timezone, me.serverTime);
      setSession(me);
    } catch {
      setLatinDigits(false);
      setAcademyClock(null);
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A session that idles out mid-use: any 401 clears it, and the shell sends the user to /login.
  useEffect(() => {
    const expire = () => setSession(null);
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expire);
  }, []);

  const can = useCallback(
    (permission: string) => session?.permissions.includes(permission) ?? false,
    [session],
  );

  const signOut = useCallback(async () => {
    try {
      await apiLogout();
    } catch {
      // logging out is best-effort; clear local state regardless
    }
    setSignedOut(true);
    setSession(null);
    router.replace("/login");
  }, [router]);

  const changeLocale = useCallback(async (locale: "ar" | "en") => {
    await apiSetLocale(locale);
    setSession((prev) => (prev ? { ...prev, locale } : prev));
  }, []);

  // Leaving an academy is a context switch, not a re-read: re-reading the session left the admin on
  // the academy page they were on (/students, /invoices…), now rendered for the platform — its
  // requests refused, its numbers stale, the academy's look still on the page. A full load onto the
  // client they came from starts the platform clean. The platform wears its own look, so it is
  // remembered first and the page does not flash the academy's palette on the way.
  const academyId = session?.academyId ?? null;
  const exitAcademy = useCallback(async () => {
    await apiExitAcademy();
    rememberWorkspace("platform");
    window.location.assign(academyId !== null ? `/admin/clients/${academyId}` : "/admin");
  }, [academyId]);

  return (
    <AuthContext.Provider
      value={{
        session,
        loading,
        can,
        refresh,
        signOut,
        signedOut,
        changeLocale,
        exitAcademy,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
