import { screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import * as learnApi from "@/lib/learn-api";
import type { LearnCourseCard } from "@/lib/learn-api";
import {
  describeBothLooks,
  lookUnderTest,
  renderInSite,
  type LearnFixture,
} from "@/test/learn-site";
import enMessages from "../../../../../messages/en.json";
import CatalogPage from "./page";

vi.mock("@/lib/learn-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/learn-api")>()),
  learnCatalog: vi.fn(),
}));

/**
 * The catalogue page for a trainer with one or two courses (docs/lms/v1, V1-08). Search, filters,
 * sorting and the two layouts are how a visitor finds a course among many; around one course they
 * are most of the page. They come in once there is a catalogue to look through.
 */
const L = enMessages.learn.catalog;

function course(n: number, patch: Partial<LearnCourseCard> = {}): LearnCourseCard {
  return {
    id: `c${n}`,
    title: `Course ${n}`,
    slug: `course-${n}`,
    subtitle: null,
    cover_image_path: null,
    lesson_count: 4,
    duration_seconds: 5400,
    preview_count: 1,
    price_minor: 40000,
    currency: "EGP",
    is_free: false,
    sells_online: true,
    available: true,
    level: "BEGINNER",
    category: "Design",
    ...patch,
  };
}

/** `published` is what the site document already said before the catalogue itself arrives. */
function renderCatalogue(courses: LearnCourseCard[] | "pending", published: number, fixture: LearnFixture = {}) {
  vi.mocked(learnApi.learnCatalog).mockImplementation(() =>
    courses === "pending" ? new Promise(() => {}) : Promise.resolve({ courses }),
  );
  renderInSite(<CatalogPage />, {
    commerce: { checkout: true, paid: true },
    ...fixture,
    value: { stats: { courses: published, lessons: 0, learners: 0, certificates: 0 }, ...fixture.value },
  });
}

const tools = () => ({
  search: screen.queryByRole("textbox", { name: L.search }),
  sort: screen.queryByRole("combobox", { name: L.sort }),
  filters: screen.queryAllByText(L.filters),
  layout: screen.queryByRole("button", { name: L.listView }),
  counted: screen.queryByText(L.courseCountLabel),
});

beforeEach(() => {
  vi.mocked(learnApi.learnCatalog).mockReset();
});

describeBothLooks("the catalogue of a trainer with one course", () => {
  it("shows the course, and none of the tools for looking through many", async () => {
    renderCatalogue([course(1)], 1);

    expect(await screen.findByRole("link", { name: /Course 1/ })).toHaveAttribute("href", "/learn/noor/c/course-1");
    const shown = tools();
    expect(shown.search).toBeNull();
    expect(shown.sort).toBeNull();
    expect(shown.filters).toEqual([]);
    expect(shown.layout).toBeNull();
    expect(shown.counted).toBeNull();
    // The new look opens on the title alone; the classic one adds a line under it.
    if (lookUnderTest() === "classic") expect(screen.getByText(L.subtitleOne)).toBeInTheDocument();
    expect(screen.queryByText(L.subtitle)).toBeNull();
  });

  it("does not flash those tools while the course is still loading", () => {
    renderCatalogue("pending", 1);

    const shown = tools();
    expect(shown.search).toBeNull();
    expect(shown.sort).toBeNull();
    expect(shown.filters).toEqual([]);
  });

  it("keeps them away for three courses, which fit on one row", async () => {
    renderCatalogue([course(1), course(2), course(3)], 3);

    await screen.findByRole("link", { name: /Course 3/ });
    expect(tools().search).toBeNull();
    expect(tools().sort).toBeNull();
    if (lookUnderTest() === "classic") expect(screen.getByText(L.subtitle)).toBeInTheDocument();
  });
});

describeBothLooks("the catalogue of a site with nothing published", () => {
  it("says so to a visitor and points at the contact page, with nothing to search or filter", async () => {
    renderCatalogue([], 0);

    expect(await screen.findByText(L.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(L.emptyHint)).toBeInTheDocument();
    expect(screen.queryByText(L.subtitle)).toBeNull();
    expect(screen.getByRole("link", { name: enMessages.learn.nav.contact })).toHaveAttribute("href", "/learn/noor/contact");
    expect(tools().search).toBeNull();
    expect(tools().sort).toBeNull();
    expect(tools().filters).toEqual([]);
  });

  it("offers no contact link when the client switched that page off", async () => {
    renderCatalogue([], 0, { site: { pages: { contact: false } } });

    await screen.findByText(L.emptyTitle);
    expect(screen.queryByRole("link", { name: enMessages.learn.nav.contact })).toBeNull();
  });
});

describeBothLooks("a catalogue with courses to look through", () => {
  it("has search, filters, sorting and both layouts from the first frame, as before", async () => {
    renderCatalogue("pending", 4);
    expect(tools().search).not.toBeNull();
    expect(tools().sort).not.toBeNull();
  });

  it("keeps them once four courses are in", async () => {
    renderCatalogue([course(1), course(2), course(3), course(4)], 4);

    await screen.findByRole("link", { name: /Course 4/ });
    const shown = tools();
    expect(shown.search).not.toBeNull();
    expect(shown.sort).not.toBeNull();
    expect(shown.filters.length).toBeGreaterThan(0);
    expect(shown.layout).not.toBeNull();
    // The counts and the line under the title are the classic look's; the new one goes straight to the courses.
    if (lookUnderTest() === "classic") {
      expect(shown.counted).not.toBeNull();
      await waitFor(() => expect(screen.getByText(L.subtitle)).toBeInTheDocument());
    } else {
      expect(shown.counted).toBeNull();
      expect(screen.queryByText(L.subtitle)).toBeNull();
    }
  });

  it("goes by the courses that arrived when the count it was told is stale", async () => {
    renderCatalogue([course(1), course(2), course(3), course(4), course(5)], 1);

    await screen.findByRole("link", { name: /Course 5/ });
    expect(tools().search).not.toBeNull();
  });
});
