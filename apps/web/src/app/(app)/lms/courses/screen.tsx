"use client";

import { BookOpen } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { CoursesManager } from "@/components/courses/courses-manager";
import { EmptyState } from "@/components/courses/lms-ui";
import { isStudioAccount } from "@/components/studio/account";
import { StudioCoursesScreen } from "@/components/studio/courses/courses-screen";

/**
 * `/lms/courses` has two drawings of one list: the studio's library for a course platform, and the
 * page a school that also sells courses always had. Same question and answer as `/lms` itself.
 */
export function CoursesScreen() {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioCoursesScreen /> : <SchoolCoursesScreen />;
}

/** The school's page. RBAC gate only — the plan gate renders as the nav lock + a 402 server-side. */
function SchoolCoursesScreen() {
  const t = useTranslations("courses");
  const { can } = useAuth();

  if (!can("course.read")) {
    return (
      <div className="bg-card rounded-2xl shadow-sm ring-1 ring-foreground/[0.06]">
        <EmptyState Icon={BookOpen} color="slate" title={t("noAccess")} />
      </div>
    );
  }

  return <CoursesManager />;
}
