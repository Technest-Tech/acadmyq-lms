import type { CourseLearnerRow, getCourseLearner } from "@/lib/api";

/** Learners shaped as the server sends them. Test-only. */

export function learnerRowFixture(patch: Partial<CourseLearnerRow> = {}): CourseLearnerRow {
  return {
    id: "l1",
    full_name: "Mona Adel",
    email: "mona@example.com",
    phone: "+20 100 000 0001",
    status: "ACTIVE",
    enrollment_count: 2,
    product_count: 0,
    lessons_done: 3,
    lessons_total: 12,
    last_login_at: "2026-12-20T10:00:00Z",
    ...patch,
  };
}

type LearnerDetail = Awaited<ReturnType<typeof getCourseLearner>>;

export function learnerDetailFixture(patch: Partial<LearnerDetail> = {}): LearnerDetail {
  return {
    learner: { id: "l1", full_name: "Mona Adel", email: "mona@example.com", phone: "+20 100 000 0001", status: "ACTIVE" },
    enrollments: [
      { course_id: "c1", title: "Tajweed basics", status: "ACTIVE", enrolled_at: "2026-12-01T10:00:00Z", lessons_done: 3, lessons_total: 8 },
      { course_id: "c2", title: "Fiqh", status: "REVOKED", enrolled_at: "2026-11-01T10:00:00Z", lessons_done: 0, lessons_total: 4 },
    ],
    products: [{ product_id: "p1", title: "Workbook", status: "ACTIVE", granted_at: "2026-12-05T10:00:00Z", download_count: 2 }],
    ...patch,
  };
}
