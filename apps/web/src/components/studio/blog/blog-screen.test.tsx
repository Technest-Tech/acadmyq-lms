import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type BlogPostRow } from "@/lib/api";
import enMessages from "../../../../messages/en.json";
import { TRAINER_PERMISSIONS } from "../testing";
import { filled, renderInStudio } from "../testing-ui";
import { StudioBlogScreen } from "./blog-screen";
import { postFixture } from "./testing";

const push = vi.fn();
const router = { push: (href: string) => push(href) };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listBlogPosts: vi.fn(),
  getBlogSummary: vi.fn(),
  createBlogPost: vi.fn(),
  deleteBlogPost: vi.fn(),
  setBlogPostStatus: vi.fn(),
}));

import * as api from "@/lib/api";

const B = enMessages.studio.blog;
const T = enMessages.studio.tools;
const OLD = enMessages.blog;
const MENU = enMessages.studio.courses.menu;

const LIVE = postFixture({
  id: "live",
  title: "Live post",
  slug: "live",
  status: "PUBLISHED",
  published_at: "2026-12-05T00:00:00Z",
});
const DRAFT = postFixture({ id: "draft", title: "Draft post", slug: "draft" });

function serve(rows: BlogPostRow[]) {
  vi.mocked(api.listBlogPosts).mockImplementation(async (query) => {
    const status = (query?.filter as { status?: string } | undefined)?.status;
    const found = rows.filter(
      (r) =>
        (status === undefined || r.status === status) &&
        r.title.toLowerCase().includes((query?.search ?? "").toLowerCase()),
    );
    return { rows: found, total: found.length } as Awaited<ReturnType<typeof api.listBlogPosts>>;
  });
  const published = rows.filter((r) => r.status === "PUBLISHED").length;
  vi.mocked(api.getBlogSummary).mockResolvedValue({
    total: rows.length,
    published,
    draft: rows.length - published,
    site_url: "https://bright.example/",
  });
}

const table = async () => within(await screen.findByTestId("studio-blog-table"));
async function menuOf(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click((await table()).getByRole("button", { name: filled(MENU, { title }) }));
  return within(await screen.findByRole("menu"));
}

beforeEach(() => {
  vi.clearAllMocks();
  serve([LIVE, DRAFT]);
  vi.mocked(api.setBlogPostStatus).mockResolvedValue({ ok: true, status: "PUBLISHED", post: LIVE });
  vi.mocked(api.deleteBlogPost).mockResolvedValue({ ok: true });
});

describe("the studio's list of posts", () => {
  it("shows each post with its state, and the same rows for a phone", async () => {
    renderInStudio(<StudioBlogScreen />);
    const rows = (await table()).getAllByRole("row").slice(1);

    expect(rows[0]).toHaveTextContent("Live post");
    expect(rows[0]).toHaveTextContent(B.status.PUBLISHED);
    expect(rows[1]).toHaveTextContent(B.status.DRAFT);
    expect(within(rows[1]!).getByRole("link", { name: "Draft post" })).toHaveAttribute(
      "href",
      "/lms/blog/draft",
    );
    expect(within(screen.getByTestId("studio-blog-cards")).getAllByRole("listitem")).toHaveLength(
      2,
    );
    expect(screen.getByRole("link", { name: OLD.viewBlog })).toHaveAttribute(
      "href",
      "https://bright.example/blog",
    );
  });

  it("copies a published post's address, and offers none for a draft", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioBlogScreen />);
    await user.click(
      (await table()).getByRole("button", { name: filled(T.copyLink, { title: "Live post" }) }),
    );

    expect(await navigator.clipboard.readText()).toBe("https://bright.example/blog/live");
    expect(
      (await table()).queryByRole("button", { name: filled(T.copyLink, { title: "Draft post" }) }),
    ).toBeNull();
  });

  it("starts a post from its title and opens its page", async () => {
    const user = userEvent.setup();
    vi.mocked(api.createBlogPost).mockResolvedValue({ postId: "new" });
    renderInStudio(<StudioBlogScreen />);
    await user.click(await screen.findByTestId("studio-create-post"));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByTestId("create-post")).toBeDisabled();
    await user.type(dialog.getByLabelText(B.title), "  A new one ");
    await user.click(dialog.getByTestId("create-post"));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/lms/blog/new"));
    expect(api.createBlogPost).toHaveBeenCalledWith("A new one");
  });

  it("says a post with nothing in it cannot be published yet", async () => {
    const user = userEvent.setup();
    vi.mocked(api.setBlogPostStatus).mockRejectedValue(
      new ApiError(422, "Write something first.", {
        errors: { status: ["Write something first."] },
      }),
    );
    renderInStudio(<StudioBlogScreen />);
    await user.click((await menuOf(user, "Draft post")).getByRole("menuitem", { name: B.publish }));

    expect(await screen.findByTestId("studio-blog-alert")).toHaveTextContent(B.needsBody);
    expect(api.setBlogPostStatus).toHaveBeenCalledWith("draft", "PUBLISHED");
  });

  it("asks before deleting, and keeps the question open when it fails", async () => {
    const user = userEvent.setup();
    vi.mocked(api.deleteBlogPost).mockRejectedValueOnce(new Error("Failed to fetch"));
    renderInStudio(<StudioBlogScreen />);
    await user.click((await menuOf(user, "Live post")).getByRole("menuitem", { name: OLD.delete }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Live post")).toBeInTheDocument();
    expect(api.deleteBlogPost).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: OLD.editor.delete }));

    expect(await dialog.findByText(OLD.alerts.failed)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: OLD.editor.delete }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("invites to write the first post, and tells an empty search from an empty blog", async () => {
    const user = userEvent.setup();
    serve([]);
    const first = renderInStudio(<StudioBlogScreen />);
    expect(await screen.findByText(B.empty)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
    first.unmount();

    serve([DRAFT]);
    renderInStudio(<StudioBlogScreen />);
    await table();
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByText(T.noMatch)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: T.showAll }));
    expect(await screen.findByTestId("studio-blog-table")).toBeInTheDocument();
  });

  it("offers to try again when the posts do not load", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listBlogPosts).mockRejectedValueOnce(new Error("offline"));
    renderInStudio(<StudioBlogScreen />);
    const failed = within(await screen.findByTestId("studio-blog-failed"));
    expect(failed.getByText(B.failed)).toBeInTheDocument();
    await user.click(failed.getByRole("button"));
    expect(await screen.findByTestId("studio-blog-table")).toBeInTheDocument();
  });

  it("only reads for a viewer, and asks the server for nothing without the permission", async () => {
    const reader = renderInStudio(<StudioBlogScreen />, { permissions: ["course.read"] });
    await table();
    expect(screen.queryByTestId("studio-create-post")).toBeNull();
    reader.unmount();

    vi.clearAllMocks();
    renderInStudio(<StudioBlogScreen />, {
      permissions: TRAINER_PERMISSIONS.filter((p) => !p.startsWith("course.")),
    });
    expect(screen.getByText(OLD.noAccess)).toBeInTheDocument();
    expect(api.listBlogPosts).not.toHaveBeenCalled();
  });
});
