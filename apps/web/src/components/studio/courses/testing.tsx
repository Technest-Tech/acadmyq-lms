import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { CourseDetail, CourseRow, Lesson } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "../testing";

/** Fixtures for the course screens' own tests. Test-only; nothing in the app imports this. */

export function courseFixture(overrides: Partial<CourseRow> = {}): CourseRow {
  return {
    id: "c1",
    title: "Tajweed basics",
    slug: "tajweed",
    subtitle: null,
    status: "DRAFT",
    cover_image_path: null,
    published_at: null,
    created_at: "2026-12-01T00:00:00Z",
    lesson_count: 3,
    learner_count: 4,
    has_ready_lesson: true,
    price_minor: 45_000,
    currency: "EGP",
    is_free: false,
    checkout_enabled: true,
    code_enabled: true,
    sells_online: true,
    available: true,
    sale_blocker: null,
    public_url: null,
    ...overrides,
  };
}

export function lessonFixture(id: string, overrides: Partial<Lesson> = {}): Lesson {
  return {
    id,
    title: `Lesson ${id}`,
    type: "YOUTUBE",
    position: 0,
    is_preview: false,
    duration_seconds: null,
    media_asset_id: null,
    media_status: null,
    youtube_video_id: "dQw4w9WgXcQ",
    attachment_path: null,
    body: null,
    quiz_id: null,
    question_count: 0,
    ...overrides,
  };
}

/** One section "Basics" with three lessons, unless the test says otherwise. */
export function detailFixture(
  course: Partial<CourseDetail["course"]> = {},
  sections: CourseDetail["sections"] = [
    { id: "s1", title: "Basics", position: 0, lessons: ["l1", "l2", "l3"].map((id) => lessonFixture(id)) },
  ],
): CourseDetail {
  const count = sections.reduce((n, s) => n + s.lessons.length, 0);
  return { course: { ...courseFixture({ lesson_count: count }), description: "What it covers", ...course }, sections };
}

/** Signed in to a course platform. Leave `permissions` out for its owner. */
export const renderStudio = (ui: ReactNode, permissions: string[] = TRAINER_PERMISSIONS) =>
  render(withAuth(makeSession("ACADEMY_OWNER", { permissions, capabilities: STUDIO_CAPABILITIES }), ui));

/** Signed in to a school that also sells courses. */
export const renderSchool = (ui: ReactNode) =>
  render(withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities: ["invoicing", "payroll", "lms"] }), ui));
