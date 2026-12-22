"use client";

import { useAuth } from "@/components/auth-provider";
import { QuizzesManager } from "@/components/courses/quizzes-manager";
import { isStudioAccount } from "@/components/studio/account";
import { StudioQuizzesScreen } from "@/components/studio/quizzes/quizzes-screen";

/** Every quiz across the courses: the studio's list for a course platform, the school's own for everyone else. */
export function LmsQuizzesScreen() {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioQuizzesScreen /> : <QuizzesManager />;
}
