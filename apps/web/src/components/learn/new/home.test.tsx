import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { READY_HERO, readyCover } from "@/components/learn/new/art";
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

  it("stands every style on a ready photo until the trainer puts up their own", () => {
    for (const hero_style of ["gradient", "image", "plain"] as const) {
      home([], { site: { brand: { hero_style }, hero: { image_url: "" } } });
      expect(document.querySelector("#site-hero img")).toHaveAttribute("src", READY_HERO);
      expect(emptySources()).toHaveLength(0);
      cleanup();
    }
  });

  it("goes back to the ready photo when the trainer's own address is dead", () => {
    home([], { site: { hero: { image_url: "https://cdn.test/gone.jpg" } } });
    fireEvent.error(document.querySelector("#site-hero img") as HTMLImageElement);
    expect(document.querySelector("#site-hero img")).toHaveAttribute("src", READY_HERO);
  });

  it("puts light buttons on a real photo", () => {
    const hero = home(many(3), {
      ...twoDoors,
      site: { brand: { hero_style: "image" }, hero: { image_url: "https://cdn.test/hero.jpg" } },
    });
    expect(hero.getByRole("link", { name: L.hero.startFree }).className).toMatch(/text-white/);
  });

  it("counts what is really here when the trainer wrote no second line", () => {
    const stats = { courses: 5, lessons: 29, learners: 0, certificates: 0 };
    const hero = home(many(5), { value: { stats } });
    expect(hero.getByText(/29 lessons in 5 courses/)).toBeInTheDocument();
    cleanup();
    const written = home(many(5), {
      value: { stats },
      site: { hero: { subtitle: "Film at night" } },
    });
    expect(written.getByText("Film at night")).toBeInTheDocument();
    expect(written.queryByText(/29 lessons/)).toBeNull();
  });

  it("keeps the headline as the trainer typed it", () => {
    const title = "تعلّم التصوير خطوة بخطوة حتى تصبح محترفاً";
    home([], { site: { hero: { title } } });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
  });
});

describe("pictures the trainer has not uploaded", () => {
  it("are ready photos for a course, and never somebody else's face for the trainer", () => {
    home(many(3), {
      site: {
        about: { show: true, image_url: "", body: "I film weddings." },
        instructors: { show: true, items: [{ name: "Mona", role: "", bio: "", photo_url: "" }] },
      },
    });
    expect(emptySources()).toHaveLength(0);
    const covers = [...document.querySelectorAll("#courses img")].map((i) => i.getAttribute("src"));
    expect(covers).toEqual(many(3).map((c) => readyCover(c.slug)));
    expect(document.querySelector("#site-about img")).toBeNull();
    expect(document.querySelector("#site-instructors img")).toBeNull();
  });

  it("stand in for an address that turns out to be dead", () => {
    home([course(1, { cover_image_path: "https://cdn.test/gone.jpg" }), course(2)]);
    fireEvent.error(document.querySelector("#courses img") as HTMLImageElement);
    expect(document.querySelector("#courses img")).toHaveAttribute("src", readyCover("course-1"));
  });
});

describe("the blocks", () => {
  it("keep the order and the ids the site builder scrolls to", () => {
    home(many(2), {
      site: {
        stats: { show: true, items: [{ value: "15", label: "years" }] },
        features: { show: true, items: [{ icon: "clock", title: "Short", body: "Ten minutes." }] },
        steps: { show: true, items: [{ title: "Pick", body: "One course." }] },
        about: { show: true, body: "I film weddings." },
        instructors: { show: true, items: [{ name: "Mona", role: "", bio: "", photo_url: "" }] },
        testimonials: {
          show: true,
          items: [{ name: "Ali", role: "", quote: "Clear.", photo_url: "", rating: 5 }],
        },
        faq: { show: true },
        cta: { show: true, title: "Start tonight" },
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

  it("stay off the page until the trainer writes something in them", () => {
    home(many(2), {
      site: {
        features: { show: true, items: [] },
        steps: { show: true, items: [] },
        about: { show: true, body: "" },
        cta: { show: true, title: "" },
      },
    });
    for (const id of ["site-features", "site-steps", "site-about", "site-cta"]) {
      expect(document.getElementById(id)).toBeNull();
    }
  });

  it("disappear when the trainer switches them off", () => {
    home(many(2), {
      site: {
        features: { show: false, items: [{ icon: "clock", title: "Short", body: "Ten." }] },
        steps: { show: false, items: [{ title: "Pick", body: "One." }] },
        faq: { show: false },
        cta: { show: false, title: "Start tonight" },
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

  it("say what a course is before anyone opens it", () => {
    home([
      course(1, {
        subtitle: "From zero",
        category: "Languages",
        level: "BEGINNER",
        duration_seconds: 1800,
        preview_count: 2,
        learner_count: 12,
      }),
      course(2, { learner_count: 2 }),
    ]);
    const card = within(screen.getByRole("link", { name: /Course 1/ }));
    for (const text of ["From zero", "Languages", L.catalog.level.BEGINNER, "2 free previews"]) {
      expect(card.getByText(text)).toBeInTheDocument();
    }
    expect(card.getByText(/12 /)).toBeInTheDocument();
    expect(card.getByText(L.catalog.view)).toBeInTheDocument();
    // Two learners undersell a course, so the card keeps quiet about them.
    expect(screen.getByRole("link", { name: /Course 2/ })).not.toHaveTextContent(
      /2 (students|learners)/,
    );
  });

  it("sort by subject where the trainer teaches several", () => {
    home(many(4).map((c, i) => ({ ...c, category: i < 3 ? "Design" : "Music" })));
    const group = within(screen.getByRole("group", { name: L.catalog.categoryLabel }));
    fireEvent.click(group.getByRole("button", { name: "Music" }));
    const list = within(document.getElementById("courses") as HTMLElement);
    expect(list.getAllByRole("link")).toHaveLength(1);
    expect(list.getByRole("link", { name: /Course 4/ })).toBeInTheDocument();
    fireEvent.click(group.getByRole("button", { name: L.catalog.categoryAny }));
    expect(list.getAllByRole("link")).toHaveLength(4);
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
