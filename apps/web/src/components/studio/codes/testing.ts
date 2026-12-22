import type { AccessCode, CourseRow } from "@/lib/api";

/** Codes and courses shaped as the server sends them. Test-only. */

export function codeFixture(patch: Partial<AccessCode> = {}): AccessCode {
  return {
    id: "k1",
    code: "K7F3-QD9M",
    label: null,
    max_redemptions: 1,
    redemptions_count: 0,
    expires_at: null,
    is_active: true,
    course_titles: ["Tajweed basics"],
    ...patch,
  };
}

export function codeCourseFixture(patch: Partial<CourseRow> = {}): CourseRow {
  return {
    id: "c1",
    title: "Tajweed basics",
    slug: "tajweed-basics",
    subtitle: null,
    status: "PUBLISHED",
    cover_image_path: null,
    published_at: "2026-12-01T10:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
    lesson_count: 4,
    price_minor: 45_000,
    currency: "EGP",
    is_free: false,
    checkout_enabled: true,
    code_enabled: true,
    sells_online: true,
    ...patch,
  };
}
