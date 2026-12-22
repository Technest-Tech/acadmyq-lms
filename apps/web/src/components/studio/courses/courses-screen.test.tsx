import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseRow } from "@/lib/api";
import arMessages from "../../../../messages/ar.json";
import { StudioCoursesScreen } from "./courses-screen";
import { courseFixture, renderStudio } from "./testing";

const push = vi.fn();
const router = { push: (href: string) => push(href), replace: vi.fn() };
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
  createCourse: vi.fn(),
  deleteCourse: vi.fn(),
  setCourseStatus: vi.fn(),
}));

import * as api from "@/lib/api";

const C = arMessages.courses;
const S = arMessages.studio.courses;
const CREATE = arMessages.studio.overview.createCourse;

/** A server that filters and searches its rows the way the real one does. */
function serve(rows: CourseRow[]) {
  vi.mocked(api.listCourses).mockImplementation(async (query) => {
    const status = (query?.filter as { status?: string } | undefined)?.status;
    const found = rows.filter(
      (r) => (status === undefined || r.status === status) && r.title.toLowerCase().includes((query?.search ?? "").toLowerCase()),
    );
    return { rows: found, total: found.length } as Awaited<ReturnType<typeof api.listCourses>>;
  });
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  vi.mocked(api.getCourseSummary).mockImplementation(async () => ({
    total: rows.length,
    draft: count("DRAFT"),
    published: count("PUBLISHED"),
    archived: count("ARCHIVED"),
    currency: "EGP",
  }) as Awaited<ReturnType<typeof api.getCourseSummary>>);
}

const LIVE = courseFixture({ id: "live", title: "Live course", status: "PUBLISHED", public_url: "https://bright.acadmyq.com/c/live" });
const STUCK = courseFixture({
  id: "stuck",
  title: "Stuck course",
  status: "PUBLISHED",
  available: false,
  sale_blocker: "NO_PAYMENT_ROUTE",
  public_url: "https://bright.acadmyq.com/c/stuck",
});
const DRAFT = courseFixture({ id: "draft", title: "Draft course", lesson_count: 0, learner_count: 0, price_minor: 0, is_free: true });

const card = async (title: string) => {
  const cards = await screen.findAllByTestId("course-card");
  return cards.find((c) => within(c).queryByRole("heading", { name: title }) !== null)!;
};
const menuOf = async (user: ReturnType<typeof userEvent.setup>, title: string) => {
  await user.click(within(await card(title)).getByRole("button", { name: S.menu.replace("{title}", title) }));
  return screen.findByRole("menu");
};

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/lms/courses");
  serve([LIVE, STUCK, DRAFT]);
  vi.mocked(api.setCourseStatus).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  vi.mocked(api.deleteCourse).mockResolvedValue({ ok: true });
});

describe("the studio's course library", () => {
  it("shows each course with its status, price, lessons, learners and the reason it is not on sale", async () => {
    renderStudio(<StudioCoursesScreen />);

    const live = within(await card("Live course"));
    expect(live.getByText(C.status.PUBLISHED)).toBeInTheDocument();
    expect(live.getByTestId("course-price")).toHaveTextContent(/450|٤٥٠/);
    expect(live.getByText("3 دروس")).toBeInTheDocument();
    expect(live.queryByTestId("course-blocker")).toBeNull();

    const stuck = within(await card("Stuck course"));
    expect(stuck.getByText(C.status.OFF_SALE)).toBeInTheDocument();
    expect(stuck.getByTestId("course-blocker")).toHaveTextContent(S.blocked.NO_PAYMENT_ROUTE);

    // A draft is not "not on sale": nobody published it.
    const draft = within(await card("Draft course"));
    expect(draft.getByTestId("course-price")).toHaveTextContent(arMessages.courses.price.free);
    expect(draft.queryByTestId("course-blocker")).toBeNull();
    expect(draft.queryByRole("button", { name: C.link.copy })).toBeNull();
  });

  it("copies a published course's link and says so", async () => {
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);
    const live = within(await card("Live course"));

    await user.click(live.getByRole("button", { name: C.link.copy }));

    expect(await navigator.clipboard.readText()).toBe("https://bright.acadmyq.com/c/live");
    expect(live.getByRole("status")).toHaveTextContent(C.link.copied);
  });

  it("filters by status and by name, and offers the way back when nothing matches", async () => {
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);
    await card("Live course");

    await user.click(within(screen.getByRole("group", { name: S.status })).getByRole("button", { name: /مؤرشفة/ }));
    expect(await screen.findByText(S.empty.ARCHIVED)).toBeInTheDocument();
    expect(api.listCourses).toHaveBeenLastCalledWith(expect.objectContaining({ filter: { status: "ARCHIVED" } }));
    // Nothing in the archive is not "you have no courses".
    expect(screen.queryByText(S.empty.title)).toBeNull();

    await user.click(screen.getByRole("button", { name: S.empty.showAll }));
    await card("Live course");

    await user.type(screen.getByRole("searchbox", { name: C.search }), "stuck");
    await waitFor(() => expect(screen.getAllByTestId("course-card")).toHaveLength(1));
    expect(await card("Stuck course")).toBeInTheDocument();
  });

  it("invites a trainer with no courses to create the first one", async () => {
    serve([]);
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);

    expect(await screen.findByText(S.empty.title)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: CREATE }));
    expect(await screen.findByRole("dialog", { name: C.new })).toBeInTheDocument();
  });

  it("says a failed read failed, and reads again", async () => {
    vi.mocked(api.listCourses).mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);

    expect(await screen.findByTestId("courses-failed")).toHaveTextContent(S.loadFailed);
    expect(screen.queryByText(S.empty.title)).toBeNull();
    await user.click(screen.getByRole("button", { name: S.retry }));
    expect(await card("Live course")).toBeInTheDocument();
  });
});

describe("creating a course in the studio", () => {
  it("opens from the address, and lands in the new course's editor", async () => {
    window.history.replaceState(null, "", "/lms/courses?new=1");
    vi.mocked(api.createCourse).mockResolvedValue({ courseId: "fresh" });
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);

    const dialog = within(await screen.findByRole("dialog", { name: C.new }));
    expect(window.location.search).toBe("");
    await user.type(dialog.getByLabelText(S.name), "  A new course ");
    await user.click(dialog.getByTestId("create-course"));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/lms/courses/fresh"));
    expect(api.createCourse).toHaveBeenCalledTimes(1);
    expect(api.createCourse).toHaveBeenCalledWith(expect.objectContaining({ title: "A new course", price_minor: 0 }));
    // On its way to the editor: a second press creates no second course.
    expect(dialog.getByTestId("create-course")).toBeDisabled();
  });

  it("keeps what was typed when the server refuses, and says so in the form", async () => {
    window.history.replaceState(null, "", "/lms/courses?new=1");
    vi.mocked(api.createCourse).mockRejectedValue(new Error("no"));
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);

    const dialog = within(await screen.findByRole("dialog", { name: C.new }));
    await user.type(dialog.getByLabelText(S.name), "Kept");
    await user.click(dialog.getByTestId("create-course"));

    expect(await dialog.findByText(C.alerts.failed)).toBeInTheDocument();
    expect(dialog.getByLabelText(S.name)).toHaveValue("Kept");
    expect(dialog.getByTestId("create-course")).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("a card's menu", () => {
  it("archives a course, and refuses to offer publishing an empty one", async () => {
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);

    let menu = within(await menuOf(user, "Draft course"));
    expect(menu.getByRole("menuitem", { name: C.editor.publishBlocked })).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    menu = within(await menuOf(user, "Live course"));
    await user.click(menu.getByRole("menuitem", { name: C.editor.archive }));
    expect(api.setCourseStatus).toHaveBeenCalledWith("live", "ARCHIVED");
    expect(await screen.findByTestId("courses-alert")).toHaveTextContent(C.alerts.archived);
  });

  it("deletes only after the question is answered", async () => {
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />);

    await user.click(within(await menuOf(user, "Draft course")).getByRole("menuitem", { name: C.delete }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Draft course")).toBeInTheDocument();
    expect(api.deleteCourse).not.toHaveBeenCalled();

    await user.click(dialog.getByTestId("confirm-action"));
    expect(api.deleteCourse).toHaveBeenCalledWith("draft");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("someone who may not manage courses", () => {
  it("reads the library with nothing to change in it", async () => {
    window.history.replaceState(null, "", "/lms/courses?new=1");
    const user = userEvent.setup();
    renderStudio(<StudioCoursesScreen />, ["course.read"]);

    const draft = within(await card("Draft course"));
    expect(draft.getByRole("link", { name: S.openNamed.replace("{title}", "Draft course") })).toBeInTheDocument();
    expect(draft.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: CREATE })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    // The link is not an edit: it may be opened, and nothing else is offered.
    const items = within(await menuOf(user, "Live course")).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual([C.link.open]);
  });

  it("asks the server for nothing without permission to read them", async () => {
    renderStudio(<StudioCoursesScreen />, ["learner.read"]);
    expect(await screen.findByText(C.noAccess)).toBeInTheDocument();
    expect(api.listCourses).not.toHaveBeenCalled();
  });
});
