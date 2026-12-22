import type { BlogPostDetail, BlogPostRow } from "@/lib/api";

/** Fixtures for the blog screens' own tests. Test-only; nothing in the app imports this. */

export function postFixture(overrides: Partial<BlogPostRow> = {}): BlogPostRow {
  return {
    id: "p1",
    title: "Five habits",
    slug: "five-habits",
    status: "DRAFT",
    cover_image_path: null,
    summary: "Small things that add up",
    author_name: null,
    reading_minutes: 3,
    published_at: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-02T00:00:00Z",
    ...overrides,
  };
}

export const postDetailFixture = (overrides: Partial<BlogPostDetail> = {}): BlogPostDetail => ({
  ...postFixture(),
  content_html: "<p>Start small.</p>",
  excerpt: "Small things that add up",
  ...overrides,
});
