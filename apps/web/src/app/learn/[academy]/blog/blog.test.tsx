import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LearnPostCard } from "@/lib/learn-api";
import { describeBothLooks, learnValue, renderInSite } from "@/test/learn-site";
import arMessages from "../../../../../messages/ar.json";
import BlogPostPage from "./[slug]/page";
import BlogIndexPage from "./page";

/** The blog, drawn on the server in the look the site document names. */

const server = vi.hoisted(() => ({
  fetchLearnSite: vi.fn(),
  fetchLearnPosts: vi.fn(),
  fetchLearnPost: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));

vi.mock("@/lib/learn-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-server")>()),
  ...server,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("../../../../../messages/ar.json");
  return {
    getLocale: async () => "ar",
    getTranslations: async (namespace: "learn") =>
      createTranslator({ locale: "ar", messages, namespace }),
  };
});

const T = arMessages.learn;

const post = (n: number, patch: Partial<LearnPostCard> = {}): LearnPostCard => ({
  id: `p-${n}`,
  title: `مقال رقم ${n}`,
  slug: `post-${n}`,
  cover_image_path: null,
  summary: `ملخص ${n}`,
  author_name: "منى أحمد",
  reading_minutes: 3,
  published_at: "2026-03-12T10:00:00Z",
  updated_at: null,
  ...patch,
});

const show = async (page: Promise<ReactElement>) => renderInSite(await page, { locale: "ar" });
const index = (page?: string) =>
  show(
    BlogIndexPage({
      params: Promise.resolve({ academy: "noor" }),
      searchParams: Promise.resolve({ page }),
    }),
  );
const article = () =>
  show(BlogPostPage({ params: Promise.resolve({ academy: "noor", slug: "post-1" }) }));

beforeEach(() => {
  for (const fn of [...Object.values(server), ...Object.values(router)]) fn.mockReset();
  server.fetchLearnSite.mockImplementation(async () => ({
    // The same look the rest of the site is drawn in.
    look: learnValue().look,
    site: learnValue().site,
    academy: { name: "Noor", url: "https://noor.test" },
  }));
});

describeBothLooks("the blog", () => {
  it("lists the articles and turns the page", async () => {
    server.fetchLearnPosts.mockResolvedValue({
      posts: [post(1), post(2), post(3)],
      meta: { page: 1, per_page: 12, total: 20, last_page: 2 },
    });
    await index();
    for (const n of [1, 2, 3]) {
      expect(screen.getByRole("link", { name: new RegExp(`مقال رقم ${n}`) })).toHaveAttribute(
        "href",
        `/learn/noor/blog/post-${n}`,
      );
    }
    const pages = within(screen.getByRole("navigation", { name: T.blog.pagination }));
    expect(pages.getByRole("link", { name: T.blog.older })).toHaveAttribute(
      "href",
      "/learn/noor/blog?page=2",
    );
    expect(pages.queryByRole("link", { name: T.blog.newer })).not.toBeInTheDocument();
  });

  it("says there are no articles yet", async () => {
    server.fetchLearnPosts.mockResolvedValue({
      posts: [],
      meta: { page: 1, per_page: 12, total: 0, last_page: 1 },
    });
    await index();
    expect(screen.getByText(T.blog.empty)).toBeInTheDocument();
  });

  it("puts the whole article and its schema.org record in the page, and shares it", async () => {
    server.fetchLearnPost.mockResolvedValue({
      post: { ...post(1), content_html: "<h2>عنوان</h2><p>نص المقال</p>" },
      more: [post(2)],
    });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await article();
    expect(screen.getByRole("heading", { level: 1, name: "مقال رقم 1" })).toBeInTheDocument();
    expect(screen.getByText("نص المقال")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /مقال رقم 2/ })).toBeInTheDocument();
    const record = document.querySelector('script[type="application/ld+json"]')!.innerHTML;
    expect(JSON.parse(record)).toMatchObject({ "@type": "BlogPosting", headline: "مقال رقم 1" });

    fireEvent.click(screen.getByRole("button", { name: T.blog.shareOn.whatsapp }));
    expect(open).toHaveBeenCalledWith(
      expect.stringContaining("https://wa.me/?text="),
      "_blank",
      "noopener,noreferrer",
    );
    open.mockRestore();
  });
});

describe("the blog, when it does not load", () => {
  const fail = async (look: "classic" | "new") => {
    server.fetchLearnSite.mockResolvedValue({ look, site: learnValue().site, academy: {} });
    server.fetchLearnPosts.mockResolvedValue(null);
    await index();
  };

  it("offers another try on the new look", async () => {
    await fail("new");
    fireEvent.click(screen.getByRole("button", { name: T.new.retry }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it("keeps the classic line on every other site", async () => {
    await fail("classic");
    expect(screen.getByText(T.blog.unavailable)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: T.new.retry })).not.toBeInTheDocument();
  });
});
