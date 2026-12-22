import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../messages/ar.json";
import { CoursesManager } from "./courses-manager";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/lms/courses" }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCourses: vi.fn(async () => ({ rows: [], total: 0 })),
  getCourseSummary: vi.fn(async () => ({ stats: { total: 0, published: 0, draft: 0, archived: 0 } })),
}));

const open = (path: string, permissions = ["course.read", "course.manage"]) => {
  window.history.replaceState(null, "", path);
  return render(withAuth(makeSession("ACADEMY_OWNER", { permissions, capabilities: ["lms", "lms.only"] }), <CoursesManager />));
};

describe("the courses page opened by \"create course\"", () => {
  beforeEach(() => window.history.replaceState(null, "", "/"));

  it("opens the new-course form at once, and takes the mark off the address", async () => {
    open("/lms/courses?new=1");
    expect(await screen.findByRole("dialog", { name: arMessages.courses.new })).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("opens nothing on an ordinary visit, or for someone who may not create a course", async () => {
    const plain = open("/lms/courses");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    plain.unmount();

    open("/lms/courses?new=1", ["course.read"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
