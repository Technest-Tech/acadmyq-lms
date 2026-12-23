"use client";

import { useEffect, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { isPlatformAccount } from "@/components/platform/account";
import { PlatformShell } from "@/components/platform/platform-shell";
import { useTheme } from "@/components/theme-provider";
import { isStudioAccount } from "./account";
import { StudioShell } from "./studio-shell";

/**
 * Which frame the signed-in area wears. ONE question, asked in ONE place:
 *
 *  - a course-platform account (`lms.only`, see ./account.ts) gets the studio;
 *  - the Super Admin outside any academy gets the platform's own panel (components/platform);
 *  - everyone else gets `school`: the school app's shell, handed in already built by the layout,
 *    rendered exactly as it was before the studio existed.
 *
 * While the session is still loading, and when nobody is signed in, the answer is `school` too:
 * that shell owns the loading screen and the bounce to the login page, and neither should exist
 * more than once.
 *
 * It sits in the (app) layout, so whichever shell it picks mounts once and stays mounted across
 * navigations.
 */
export function StudioGate({ school, children }: { school: ReactNode; children: ReactNode }) {
  const { session, loading } = useAuth();
  const { setDefaultTheme } = useTheme();
  const studio = isStudioAccount(session);
  const platform = isPlatformAccount(session);

  // The studio's and the panel's approved designs are light, so they do not follow a device set to
  // dark. A theme the person picked themselves still wins, there and in the school app.
  useEffect(() => {
    if (!loading && session !== null) setDefaultTheme(studio || platform ? "light" : "system");
  }, [loading, session, studio, platform, setDefaultTheme]);

  if (loading) return <>{school}</>;
  if (studio) return <StudioShell>{children}</StudioShell>;
  if (platform) return <PlatformShell>{children}</PlatformShell>;

  return <>{school}</>;
}
