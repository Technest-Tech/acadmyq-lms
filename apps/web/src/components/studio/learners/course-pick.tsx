"use client";

import { useTranslations } from "next-intl";
import type { useCoursePick } from "@/components/courses/use-learner-intake";
import { StudioNote, StudioSkeleton } from "../feedback";
import { StudioCheck } from "../toolbar";

/** Which courses to open. One that is not on the site yet can be picked, and says when it will show. */
export function CoursePick({ pick, label }: { pick: ReturnType<typeof useCoursePick>; label: string }) {
  const t = useTranslations("studio.learners.add");
  const tCodes = useTranslations("studio.codes");
  const { courses, failed, picked, toggle } = pick;

  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-2">
      <legend className="text-studio-ink mb-2 text-sm font-bold">{label}</legend>
      {failed ? (
        <StudioNote tone="bad">{tCodes("form.coursesFailed")}</StudioNote>
      ) : courses === null ? (
        <StudioSkeleton className="h-11 w-full" />
      ) : courses.length === 0 ? (
        <p className="text-studio-muted text-sm">{t("noCourses")}</p>
      ) : (
        <div className="-m-1 grid max-h-64 grid-cols-1 gap-2 overflow-y-auto p-1">
          {courses.map((course) => (
            <StudioCheck
              key={course.id}
              checked={picked.includes(course.id)}
              onChange={() => toggle(course.id)}
              label={<bdi>{course.title}</bdi>}
              hint={course.status === "DRAFT" ? t("draft") : undefined}
            />
          ))}
        </div>
      )}
    </fieldset>
  );
}
