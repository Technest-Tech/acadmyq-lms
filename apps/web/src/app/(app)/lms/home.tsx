"use client";

import { useAuth } from "@/components/auth-provider";
import { isStudioAccount } from "@/components/studio/account";
import { StudioOverviewScreen } from "@/components/studio/overview/overview-screen";
import { LmsDashboardScreen } from "./screen";

/**
 * `/lms` has two homes. A course-platform account (the studio, see components/studio/account.ts)
 * gets the studio's overview; a school that also sells courses keeps the dashboard it has, inside
 * the shell it has. The same question the layout's gate asks, with the same answer.
 */
export function LmsHome() {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioOverviewScreen /> : <LmsDashboardScreen />;
}
