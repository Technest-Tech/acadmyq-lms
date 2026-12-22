"use client";

import { useAuth } from "@/components/auth-provider";
import { CodesManager } from "@/components/courses/codes-manager";
import { isStudioAccount } from "@/components/studio/account";
import { StudioCodesScreen } from "@/components/studio/codes/codes-screen";

/** The studio's access codes for a course platform; the page a school that also sells already has. */
export function LmsCodesScreen() {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioCodesScreen /> : <CodesManager />;
}
