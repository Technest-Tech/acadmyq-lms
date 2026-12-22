import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BlogPostDetail } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../messages/ar.json";
import { BlogPostEditor } from "./blog-post-editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./rich-text-editor", () => ({ RichTextEditor: () => <div /> }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getBlogPost: vi.fn(),
  updateBlogPost: vi.fn(),
}));

import * as api from "@/lib/api";

const B = arMessages.blog;
const post: BlogPostDetail = {
  id: "p1",
  title: "Habits",
  slug: "habits",
  status: "DRAFT",
  cover_image_path: null,
  summary: null,
  author_name: null,
  reading_minutes: 1,
  published_at: null,
  created_at: null,
  updated_at: null,
  content_html: "<p>Body</p>",
  excerpt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.getBlogPost).mockResolvedValue({ post, site_url: null });
});

describe("the school's post editor", () => {
  it("still calls it unsaved when something was typed while the save was on its way", async () => {
    const user = userEvent.setup();
    let land = () => {};
    vi.mocked(api.updateBlogPost).mockImplementation(
      () =>
        new Promise((resolve) => {
          land = () => resolve({ ok: true, changed: [], post });
        }),
    );
    render(
      withAuth(
        makeSession("ACADEMY_OWNER", { permissions: ["course.read", "course.manage"] }),
        <BlogPostEditor postId="p1" />,
      ),
    );
    const title = await screen.findByLabelText(B.form.title);
    await user.type(title, " one");
    await user.click(screen.getByRole("button", { name: B.editor.save }));
    await user.type(title, " two");
    const slug = screen.getByDisplayValue("habits");
    await user.type(slug, "-now");
    await act(async () => land());

    expect(title).toHaveValue("Habits one two");
    expect(slug).toHaveValue("habits-now");
    await waitFor(() => expect(screen.getByText(B.editor.unsaved)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: B.editor.save })).toBeEnabled();
  });
});
