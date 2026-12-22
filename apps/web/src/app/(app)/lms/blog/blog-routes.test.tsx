import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "@/components/studio/testing";
import { postDetailFixture, postFixture } from "@/components/studio/blog/testing";
import { makeSession, withAuth } from "@/test/auth";
import { BlogScreen } from "./screen";
import { BlogPostScreen } from "./[id]/screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listBlogPosts: vi.fn(),
  getBlogSummary: vi.fn(),
  getBlogPost: vi.fn(),
}));

import * as api from "@/lib/api";

const show = (ui: React.ReactNode, capabilities: string[]) =>
  render(
    withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities }), ui),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listBlogPosts).mockResolvedValue({
    rows: [postFixture()],
    total: 1,
  } as Awaited<ReturnType<typeof api.listBlogPosts>>);
  vi.mocked(api.getBlogSummary).mockRejectedValue(new Error("none"));
  vi.mocked(api.getBlogPost).mockResolvedValue({ post: postDetailFixture(), site_url: null });
});

describe("who gets which blog", () => {
  it("gives a course platform the studio's list and editor", async () => {
    const list = show(<BlogScreen />, STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-blog-table")).toBeInTheDocument();
    list.unmount();
    show(<BlogPostScreen postId="p1" />, STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-post-editor")).toBeInTheDocument();
  });

  it("leaves a school its own list and editor", async () => {
    const list = show(<BlogScreen />, ["lms"]);
    expect(await screen.findByText("Five habits")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-blog")).toBeNull();
    list.unmount();
    show(<BlogPostScreen postId="p1" />, ["lms"]);
    expect(await screen.findByDisplayValue("Five habits")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-post-editor")).toBeNull();
  });
});
