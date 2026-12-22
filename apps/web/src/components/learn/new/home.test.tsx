import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnHome } from "@/components/learn/new/home";
import * as learnApi from "@/lib/learn-api";
import type { LearnCourseCard } from "@/lib/learn-api";
import { renderInSite, type LearnFixture } from "@/test/learn-site";
import enMessages from "../../../../messages/en.json";

vi.mock("@/lib/learn-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/learn-api")>()),
  learnCatalog: vi.fn(),
}));

const L = enMessages.learn;

function course(n: number, patch: Partial<LearnCourseCard> = {}): LearnCourseCard {
  return {
    id: `c${n}`,
    title: `Course ${n}`,
    slug: `course-${n}`,
    subtitle: null,
    cover_image_path: null,
    lesson_count: 4,
    price_minor: 40000,
    currency: "EGP",
    is_free: false,
    sells_online: true,
    available: true,
    ...patch,
  };
}

function home(courses: LearnCourseCard[] | null, fixture: LearnFixture = {}) {
  renderInSite(<LearnHome initialCourses={courses} latestPosts={[]} />, {
    commerce: { checkout: true, paid: true },
    ...fixture,
    value: { look: "new", ...fixture.value },
  });
  return within(document.getElementById("site-hero") as HTMLElement);
}

const many = (n: number) => Array.from({ length: n }, (_, i) => course(i + 1));
const emptySources = () => document.querySelectorAll('img[src=""], img:not([src])');

beforeEach(() => vi.mocked(learnApi.learnCatalog).mockReset());

describe("the hero", () => {
  const twoDoors: LearnFixture = {
    commerce: {
      checkout: true,
      paid: true,
      free: true,
      free_course: { slug: "course-2", title: "Course 2" },
    },
  };

  it("shows the second button on the plain style, in ink rather than white on white", () => {
    const hero = home(many(3), { ...twoDoors, site: { brand: { hero_style: "plain" } } });
    const second = hero.getByRole("link", { name: L.hero.startFree });
    expect(second).toHaveAttribute("href", "/learn/noor/c/course-2");
    expect(second.className).not.toMatch(/text-white/);
    expect(second.className).toMatch(/text-learn-ink/);
  });

  it("falls back to the tinted band when the photo style has no photo", () => {
    home([], { site: { brand: { hero_style: "image" }, hero: { image_url: "" } } });
    const band = document.getElementById("site-hero") as HTMLElement;
    expect(band.className).toMatch(/bg-learn-tint/);
    expect(band.className).not.toMatch(/text-white/);
    expect(emptySources()).toHaveLength(0);
  });

  it("puts light buttons on a real photo", () => {
    const hero = home(many(3), {
      ...twoDoors,
      site: { brand: { hero_style: "image" }, hero: { image_url: "https://cdn.test/hero.jpg" } },
    });
    expect(hero.getByRole("link", { name: L.hero.startFree }).className).toMatch(/text-white/);
  });

  it("keeps the headline as the trainer typed it", () => {
    const title = "تعلّم التصوير خطوة بخطوة حتى تصبح محترفاً";
    home([], { site: { hero: { title } } });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
  });
});

describe("pictures the trainer has not uploaded", () => {
  it("are drawn, never a broken image", () => {
    home(many(3), {
      site: {
        about: { show: true, image_url: "" },
        instructors: { show: true, items: [{ name: "Mona", role: "", bio: "", photo_url: "" }] },
      },
    });
    expect(emptySources()).toHaveLength(0);
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(document.querySelectorAll("#courses svg text")).toHaveLength(3);
  });

  it("are drawn in place of an address that turns out to be dead", () => {
    home([course(1, { cover_image_path: "https://cdn.test/gone.jpg" }), course(2)]);
    const image = document.querySelector("#courses img") as HTMLImageElement;
    fireEvent.error(image);
    expect(document.querySelector("#courses img")).toBeNull();
  });
});

describe("the blocks", () => {
  it("keep the order and the ids the site builder scrolls to", () => {
    home(many(2), {
      site: {
        stats: { show: true, items: [{ value: "15", label: "years" }] },
        features: { show: true },
        steps: { show: true },
        about: { show: true },
        instructors: { show: true, items: [{ name: "Mona", role: "", bio: "", photo_url: "" }] },
        testimonials: {
          show: true,
          items: [{ name: "Ali", role: "", quote: "Clear.", photo_url: "", rating: 5 }],
        },
        faq: { show: true },
        cta: { show: true },
      },
    });
    const wanted = [
      "site-hero",
      "site-stats",
      "courses",
      "site-features",
      "site-steps",
      "site-about",
      "site-instructors",
      "site-testimonials",
      "site-faq",
      "site-cta",
    ];
    const found = [...document.querySelectorAll("[id]")]
      .map((node) => node.id)
      .filter((id) => wanted.includes(id));
    expect(found).toEqual(wanted);
  });

  it("disappear when the trainer switches them off", () => {
    home(many(2), {
      site: {
        features: { show: false },
        steps: { show: false },
        faq: { show: false },
        cta: { show: false },
      },
    });
    for (const id of ["site-features", "site-steps", "site-faq", "site-cta"]) {
      expect(document.getElementById(id)).toBeNull();
    }
  });
});

describe("the courses", () => {
  it("send a visitor to the full list only when some are not shown", () => {
    home(many(7));
    expect(screen.getByRole("link", { name: L.catalog.viewAll })).toHaveAttribute(
      "href",
      "/learn/noor/courses",
    );
  });

  it("say a course is not on sale instead of its price", () => {
    home([course(1, { available: false }), course(2)]);
    const list = within(document.getElementById("courses") as HTMLElement);
    expect(list.getByText(L.catalog.notOnSale)).toBeInTheDocument();
    expect(list.getAllByText(/400/)).toHaveLength(1);
  });

  it("offer to try again when they did not load, and load", async () => {
    vi.mocked(learnApi.learnCatalog)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ courses: many(2) });
    home(null);
    fireEvent.click(await screen.findByRole("button", { name: L.new.retry }));
    const list = () => within(document.getElementById("courses") as HTMLElement);
    await waitFor(() => expect(list().getByRole("link", { name: /Course 2/ })).toBeInTheDocument());
  });
});
