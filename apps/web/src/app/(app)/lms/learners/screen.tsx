"use client";

import { useAuth } from "@/components/auth-provider";
import { LearnersManager } from "@/components/courses/learners-manager";
import { isStudioAccount } from "@/components/studio/account";
import { StudioLearnersScreen } from "@/components/studio/learners/learners-screen";

/** The studio's learners for a course platform; the page a school that also sells already has. */
export function LmsLearnersScreen() {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioLearnersScreen /> : <LearnersManager />;
}
