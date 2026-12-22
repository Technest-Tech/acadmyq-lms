"use client";

import { useAuth } from "@/components/auth-provider";
import { CourseEditor } from "@/components/courses/course-editor";
import { isStudioAccount } from "@/components/studio/account";
import { StudioCourseEditor } from "@/components/studio/courses/course-editor-screen";

/** One course: the studio's editor for a course platform, the school's own for everyone else. */
export function CourseEditorScreen({ courseId }: { courseId: string }) {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioCourseEditor courseId={courseId} /> : <CourseEditor courseId={courseId} />;
}
