import { cleanup, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LearnCourseCard } from "@/lib/learn-api";
import { describeBothLooks, renderInSite, type LearnFixture } from "@/test/learn-site";
import arMessages from "../../../../messages/ar.json";
import enMessages from "../../../../messages/en.json";
import { SiteHome } from "./home-screen";

vi.mock("@/lib/learn-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/learn-api")>()),
  learnCatalog: vi.fn(),
}));

/**
 * A trainer's site on its first days (docs/lms/v1, V1-08): nothing published yet, then one course.
 * The home page is the same template a full catalogue uses; what is tested is that it does not
 * talk to a visitor as if there were a catalogue to browse when there is none, or only one course.
 */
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

function renderHome(courses: LearnCourseCard[], fixture: LearnFixture = {}) {
  renderInSite(<SiteHome initialCourses={courses} />, {
    commerce: { checkout: true, paid: true },
    ...fixture,
    value: { stats: { courses: courses.length, lessons: 0, learners: 0, certificates: 0 }, ...fixture.value },
  });
  return {
    hero: within(document.getElementById("site-hero") as HTMLElement),
    catalogue: within(document.getElementById("courses") as HTMLElement),
  };
}

describeBothLooks("a site with nothing published yet", () => {
  it("tells a visitor that plainly, and offers the contact page instead of a catalogue to browse", () => {
    const { catalogue } = renderHome([]);

    expect(catalogue.getByText(L.catalog.emptyTitle)).toBeInTheDocument();
    expect(catalogue.getByText(L.catalog.emptyHint)).toBeInTheDocument();
    expect(catalogue.queryByText(L.catalog.subtitle)).toBeNull();
    expect(catalogue.getByRole("link", { name: L.nav.contact })).toHaveAttribute("href", "/learn/noor/contact");
  });

  it("offers no contact link when the client switched that page off", () => {
    const { catalogue } = renderHome([], { site: { pages: { contact: false } } });

    expect(catalogue.getByText(L.catalog.emptyTitle)).toBeInTheDocument();
    expect(catalogue.queryByRole("link")).toBeNull();
  });

  it("speaks to the visitor, not to the trainer who has not published yet, in both languages", () => {
    for (const copy of [enMessages.learn.catalog, arMessages.learn.catalog]) {
      expect(`${copy.emptyTitle} ${copy.emptyHint}`).not.toMatch(/publish|نشر/i);
    }
  });
});

describeBothLooks("a site with one course", () => {
  it("sends the visitor straight to that course, and does not ask them to browse or choose", () => {
    const { hero, catalogue } = renderHome([course(1)]);

    const primary = hero.getByRole("link", { name: L.catalog.view });
    expect(primary).toHaveAttribute("href", "/learn/noor/c/course-1");
    expect(hero.queryByRole("link", { name: L.hero.browse })).toBeNull();
    expect(catalogue.queryByText(L.catalog.subtitle)).toBeNull();
    expect(catalogue.queryByRole("link", { name: L.catalog.viewAll })).toBeNull();
  });

  it("does not put two buttons to the same free course side by side", () => {
    const { hero } = renderHome([course(1, { is_free: true, price_minor: 0 })], {
      commerce: { free: true, free_course: { slug: "course-1", title: "Course 1" } },
    });

    expect(hero.getByRole("link", { name: L.catalog.view })).toHaveAttribute("href", "/learn/noor/c/course-1");
    expect(hero.queryByRole("link", { name: L.hero.startFree })).toBeNull();
  });

  it("keeps the client's own words on the button", () => {
    const { hero } = renderHome([course(1)], { site: { hero: { cta_label: "Start the course" } } });

    expect(hero.getByRole("link", { name: "Start the course" })).toHaveAttribute("href", "/learn/noor/c/course-1");
  });

  it("leaves a button the client pointed somewhere else where they pointed it", () => {
    const { hero } = renderHome([course(1)], { site: { hero: { primary_cta: "contact" } } });

    expect(hero.getByRole("link", { name: L.nav.contact })).toHaveAttribute("href", "/learn/noor/contact");
  });
});

describeBothLooks("a site with a catalogue", () => {
  it("keeps the browse button beside a first button that opens the code window", () => {
    const { hero } = renderHome([course(1), course(2)], {
      site: { hero: { primary_cta: "redeem" } },
      commerce: { codes: true, checkout: true, paid: true },
    });

    expect(hero.getByRole("button", { name: L.redeem.cta })).toBeInTheDocument();
    expect(hero.getByRole("link", { name: L.hero.browse })).toHaveAttribute("href", "/learn/noor/courses");
  });

  it("still opens on browsing the courses", () => {
    const { hero, catalogue } = renderHome([course(1), course(2), course(3)]);

    expect(hero.getByRole("link", { name: L.hero.browse })).toHaveAttribute("href", "/learn/noor/courses");
    expect(catalogue.queryByText(L.catalog.subtitleOne)).toBeNull();
  });
});

// The new look goes from the heading straight to the courses.
describe("the line under the courses' heading (classic look)", () => {
  it("asks a visitor to choose only when there is something to choose between", () => {
    const { catalogue } = renderHome([course(1)]);
    expect(catalogue.getByText(L.catalog.subtitleOne)).toBeInTheDocument();
    cleanup();
    expect(renderHome([course(1), course(2)]).catalogue.getByText(L.catalog.subtitle)).toBeInTheDocument();
  });
});

describeBothLooks("a site that gives no certificates", () => {
  it("promises none in its ready words", () => {
    renderHome([course(1)], { commerce: { certificates: false } });
    expect(document.body.textContent).not.toMatch(/certificate/i);
  });
});

describe("the ready blocks of the classic look", () => {
  it("speak of the certificate while there is one, and end on the learning when there is not", () => {
    const { features, steps, certificateBadge } = L.defaults;
    const award = features.items.find((item) => item.icon === "award")!.title;
    renderHome([course(1)]);
    for (const words of [certificateBadge, award, steps.items.at(-1)!.title]) {
      expect(document.body).toHaveTextContent(words);
    }
    cleanup();
    renderHome([course(1)], { commerce: { certificates: false } });
    expect(document.body).toHaveTextContent(steps.lastWithoutCertificate.title);
    expect(document.body).not.toHaveTextContent(award);
  });
});
