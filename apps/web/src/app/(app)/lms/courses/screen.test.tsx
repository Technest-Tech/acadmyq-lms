import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { detailFixture, courseFixture, renderSchool, renderStudio } from "@/components/studio/courses/testing";
import arMessages from "../../../../../messages/ar.json";
import { CourseEditorScreen } from "./[id]/screen";
import { CoursesScreen } from "./screen";

// The two course pages have two drawings each: the studio's for a course platform, and the ones a
// school that also sells courses already had.

const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/lms/courses" }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCourses: vi.fn(),
  getCourseSummary: vi.fn(),
  getCourse: vi.fn(),
}));

import * as api from "@/lib/api";

beforeEach(() => {
  vi.mocked(api.listCourses).mockResolvedValue({ rows: [courseFixture()], total: 1 } as Awaited<ReturnType<typeof api.listCourses>>);
  vi.mocked(api.getCourseSummary).mockResolvedValue({ total: 1, draft: 1, published: 0, archived: 0, currency: "EGP" } as Awaited<
    ReturnType<typeof api.getCourseSummary>
  >);
  vi.mocked(api.getCourse).mockResolvedValue(detailFixture());
});

describe("/lms/courses", () => {
  it("is the studio's library for a course platform", async () => {
    renderStudio(<CoursesScreen />);
    expect(await screen.findByTestId("course-card")).toBeInTheDocument();
    expect(screen.getByTestId("studio-courses")).toBeInTheDocument();
  });

  it("stays the page it was for a school that also sells courses", async () => {
    renderSchool(<CoursesScreen />);
    expect((await screen.findAllByText("Tajweed basics")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("studio-courses")).toBeNull();
    expect(screen.queryByTestId("course-card")).toBeNull();
  });
});

describe("/lms/courses/[id]", () => {
  it("is the studio's editor for a course platform", async () => {
    renderStudio(<CourseEditorScreen courseId="c1" />);
    expect(await screen.findByTestId("studio-course-editor")).toBeInTheDocument();
  });

  it("stays the editor it was for a school that also sells courses", async () => {
    renderSchool(<CourseEditorScreen courseId="c1" />);
    expect(await screen.findByText(arMessages.courses.editor.curriculum)).toBeInTheDocument();
    expect(screen.queryByTestId("studio-course-editor")).toBeNull();
    expect(screen.queryByTestId("save-bar")).toBeNull();
  });
});
