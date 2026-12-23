import { beforeEach, describe, expect, it, vi } from "vitest";
import BookPage, { generateMetadata as bookCard } from "@/app/learn/[academy]/b/[slug]/page";
import CoursePage, { generateMetadata as courseCard } from "@/app/learn/[academy]/c/[slug]/page";
import { generateMetadata as verifyCard } from "@/app/learn/[academy]/verify/[serial]/page";
import { emptySiteContent } from "@/lib/learn-server";

/** What a chat app reads from a course or book link: only the first response, so only the server. */

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("../../messages/ar.json");
  return {
    getTranslations: async (namespace: "learn") =>
      createTranslator({ locale: "ar", messages, namespace }),
  };
});
vi.mock("@/app/learn/[academy]/c/[slug]/course-screen", () => ({ CourseScreen: () => null }));
vi.mock("@/app/learn/[academy]/b/[slug]/book-screen", () => ({ BookScreen: () => null }));
vi.mock("@/app/learn/[academy]/verify/[serial]/verify-screen", () => ({ VerifyScreen: () => null }));

const site = emptySiteContent("أكاديمية نور");
site.hero.image_url = "https://cdn.example.com/hero.jpg";

let answers: Record<string, unknown> = {};

beforeEach(() => {
  answers = {
    "/api/learn/site": { site, academy: { name: "Noor", subdomain: "noor", url: "https://courses.noor.edu" } },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const body = answers[new URL(input).pathname];
      return body === undefined
        ? new Response("{}", { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 });
    }),
  );
});

const props = (slug: string) => ({ params: Promise.resolve({ academy: "noor", slug }) });

describe("the card of a shared course", () => {
  it("carries the course's own name, summary, cover and address on the trainer's domain", async () => {
    answers["/api/learn/courses/photo"] = {
      course: {
        title: "أساسيات التصوير",
        subtitle: "من أول لقطة",
        description: "وصف طويل",
        cover_image_path: "https://api.example.com/x?expires=1&signature=abc",
        share_image_url: "https://api.example.com/api/learn-share/a/course/c.jpg?v=1",
      },
    };

    const card = await courseCard(props("photo"));

    expect(card.title).toBe("أساسيات التصوير — أكاديمية نور");
    expect(card.alternates?.canonical).toBe("https://courses.noor.edu/c/photo");
    expect(card.openGraph).toMatchObject({
      title: "أساسيات التصوير",
      description: "من أول لقطة",
      siteName: "أكاديمية نور",
      url: "https://courses.noor.edu/c/photo",
      images: ["https://api.example.com/api/learn-share/a/course/c.jpg?v=1"],
    });
    expect(JSON.stringify(card)).not.toContain("signature");
  });

  it("falls back to the description on one line, and to the site's picture without a cover", async () => {
    answers["/api/learn/courses/photo"] = {
      course: {
        title: "Photo",
        subtitle: null,
        description: `First line.\n\nSecond ${"word ".repeat(80)}`,
        share_image_url: null,
      },
    };

    const card = await courseCard(props("photo"));

    expect(card.description).toMatch(/^First line\. Second word/);
    expect(card.description!.length).toBeLessThanOrEqual(201);
    expect(card.openGraph).toMatchObject({ images: ["https://cdn.example.com/hero.jpg"] });
  });

  it("says nothing of its own for a draft or an unknown course, so the site's card stands", async () => {
    expect(await courseCard(props("secret-draft"))).toEqual({});
    expect(await bookCard(props("secret-draft"))).toEqual({});
  });
});

describe("the card of a shared book", () => {
  it("carries the book's own name, description, cover and address", async () => {
    answers["/api/learn/products/light"] = {
      product: {
        title: "كتاب الضوء",
        description: "كل ما تحتاجه عن الضوء",
        share_image_url: "https://api.example.com/api/learn-share/a/book/b.jpg?v=1",
      },
    };

    const card = await bookCard(props("light"));

    expect(card.title).toBe("كتاب الضوء — أكاديمية نور");
    expect(card.alternates?.canonical).toBe("https://courses.noor.edu/b/light");
    expect(card.openGraph).toMatchObject({
      title: "كتاب الضوء",
      description: "كل ما تحتاجه عن الضوء",
      images: ["https://api.example.com/api/learn-share/a/book/b.jpg?v=1"],
    });
  });
});

it("keeps drawing the screens", () => {
  expect(CoursePage()).toBeTruthy();
  expect(BookPage()).toBeTruthy();
});

describe("the card of a certificate's verification link", () => {
  const card = (serial: string) => verifyCard({ params: Promise.resolve({ academy: "noor", serial }) });
  const check = {
    status: "VALID",
    serial: "C-7KLM-3QPR-9TVX",
    learner_name: "منى أحمد",
    course_title: "أساسيات التصوير",
    issued_on: "2026-12-24",
  };

  it("names the learner and the course, and stays out of search engines", async () => {
    answers["/api/learn/certificates/C-7KLM-3QPR-9TVX"] = check;
    expect(await card(check.serial)).toMatchObject({
      robots: { index: false, follow: false },
      alternates: { canonical: "https://courses.noor.edu/verify/C-7KLM-3QPR-9TVX" },
      openGraph: { title: "شهادة منى أحمد: أساسيات التصوير", images: ["https://cdn.example.com/hero.jpg"] },
    });
  });

  it("claims nothing for one that was revoked or never issued", async () => {
    answers["/api/learn/certificates/C-7KLM-3QPR-9TVX"] = { ...check, status: "REVOKED" };
    expect(await card(check.serial)).toEqual({ robots: { index: false, follow: false } });
    expect(await card("C-AAAA-BBBB-CCCC")).toEqual({ robots: { index: false, follow: false } });
  });
});
