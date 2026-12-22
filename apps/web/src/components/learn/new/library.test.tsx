import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LearnMyCourse } from "@/lib/learn-api";
import { renderInSite, type LearnFixture } from "@/test/learn-site";
import arMessages from "../../../../messages/ar.json";
import { LearnLibrary } from "./library";

/** The learner's library: everything they have here, and one thing to continue. */

const api = vi.hoisted(() => ({
  learnMyCourses: vi.fn(),
  learnLibrary: vi.fn(),
  learnOrders: vi.fn(),
  learnPlayer: vi.fn(),
  learnRedeem: vi.fn(),
}));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));

const T = arMessages.learn;
const L = T.new.library;
const LEARNER = { id: "l1", full_name: "منى أحمد", email: "mona@example.com", phone: null };

const course = (slug: string, patch: Partial<LearnMyCourse> = {}): LearnMyCourse => ({
  id: slug,
  title: `دورة ${slug}`,
  slug,
  subtitle: null,
  cover_image_path: null,
  lesson_count: 4,
  duration_seconds: 0,
  on_site: true,
  enrolled_at: "2026-12-01T10:00:00Z",
  last_studied_at: null,
  certificate_issued_at: null,
  ...patch,
});

/** A course of four lessons with the first `done` of them finished. */
const content = (slug: string, done: number) => ({
  course: { id: slug, title: slug, slug },
  sections: [
    {
      id: "s",
      title: "s",
      lessons: [1, 2, 3, 4].map((n) => ({ id: `${slug}-${n}`, title: `درس ${n}`, type: "TEXT" })),
    },
  ],
  progress: Object.fromEntries(
    [1, 2, 3, 4].slice(0, done).map((n) => [`${slug}-${n}`, { status: "COMPLETED" }]),
  ),
});

const show = (value: LearnFixture["value"] = {}, fixture: LearnFixture = {}) =>
  renderInSite(<LearnLibrary />, {
    locale: "ar",
    ...fixture,
    value: { look: "new", learner: LEARNER, ...value },
  });

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.learnMyCourses.mockResolvedValue({ courses: [], waiting_codes: [] });
  api.learnLibrary.mockResolvedValue({ products: [] });
  api.learnOrders.mockResolvedValue({ orders: [] });
});

describe("the library in the new look", () => {
  it("continues the unfinished course studied last, at the lesson they stopped at", async () => {
    api.learnMyCourses.mockResolvedValue({
      courses: [
        course("done", {
          last_studied_at: "2026-12-20T10:00:00Z",
          certificate_issued_at: "2026-12-20T10:00:00Z",
        }),
        course("half", { last_studied_at: "2026-12-19T10:00:00Z" }),
        course("new"),
      ],
      waiting_codes: [],
    });
    api.learnPlayer.mockImplementation((_: string, slug: string) =>
      Promise.resolve(content(slug, { done: 4, half: 2, new: 0 }[slug] ?? 0)),
    );
    show();

    const go = await screen.findByRole("link", { name: T.course.continue });
    expect(go).toHaveAttribute("href", "/learn/noor/watch/half?lesson=half-3");
    expect(screen.getByText(L.next.replace("{title}", "درس 3"))).toBeInTheDocument();
    expect(screen.getByText(T.me.percentComplete.replace("{pct}", "50"))).toBeInTheDocument();
    // The rest are one press away, and only the finished one says so.
    expect(screen.getByRole("link", { name: /^دورة done/ })).toHaveTextContent(T.me.finished);
    expect(screen.getByRole("link", { name: /دورة new/ })).not.toHaveTextContent(T.me.finished);
    const certificates = screen.getByRole("link", {
      name: L.certificateOf.replace("{title}", "دورة done"),
    });
    expect(certificates).toHaveAttribute("href", "/learn/noor/certificate/done");
    expect(screen.getAllByRole("link", { name: /^شهادة/ })).toHaveLength(1);
  });

  it("opens a course whose progress could not be read, without making up a figure", async () => {
    api.learnMyCourses.mockResolvedValue({ courses: [course("a")], waiting_codes: [] });
    api.learnPlayer.mockRejectedValue(new TypeError("Failed to fetch"));
    show();

    expect(await screen.findByRole("link", { name: T.me.start })).toHaveAttribute(
      "href",
      "/learn/noor/watch/a",
    );
    expect(screen.queryByText(/٪/)).not.toBeInTheDocument();
  });

  it("leads someone who has nothing yet to the catalogue", async () => {
    show();
    expect(await screen.findByText(L.empty)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: L.browse })).toHaveAttribute(
      "href",
      "/learn/noor/courses",
    );
  });

  it("shows the shelf of someone who has only books, not 'you have nothing'", async () => {
    api.learnLibrary.mockResolvedValue({
      products: [
        { id: "b", title: "كتاب التجويد", slug: "book", cover_image_path: null, file_count: 1 },
      ],
    });
    show();
    expect(await screen.findByRole("link", { name: /كتاب التجويد/ })).toHaveAttribute(
      "href",
      "/learn/noor/b/book",
    );
    expect(screen.queryByText(L.empty)).not.toBeInTheDocument();
  });

  it("does not call a dropped connection an empty library", async () => {
    api.learnMyCourses.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: T.new.retry }));
    expect(await screen.findByText(L.empty)).toBeInTheDocument();
  });

  it("offers to add what opened on their own code, and only says it when it has not", async () => {
    api.learnMyCourses.mockResolvedValue({
      courses: [],
      waiting_codes: [
        { code: "AAAA-1111", pending_count: 0, ready_count: 1 },
        { code: "BBBB-2222", pending_count: 2, ready_count: 0 },
      ],
    });
    api.learnRedeem.mockResolvedValue({ ok: true, already_redeemed: true, courses: [] });
    const refresh = vi.fn().mockResolvedValue(undefined);
    show({ refresh });

    expect(await screen.findByText(/BBBB-2222/)).toBeInTheDocument();
    const add = screen.getAllByRole("button", { name: L.codeAdd });
    expect(add).toHaveLength(1);
    fireEvent.click(add[0]!);

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(api.learnRedeem).toHaveBeenCalledWith("noor", "AAAA-1111");
  });

  it("offers no code on a site that takes nothing new", async () => {
    api.learnMyCourses.mockResolvedValue({
      courses: [],
      waiting_codes: [{ code: "AAAA-1111", pending_count: 0, ready_count: 1 }],
    });
    show({ lapsed: true });
    await screen.findByText(/AAAA-1111/);
    expect(screen.queryByRole("button", { name: L.codeAdd })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: T.redeem.cta })).not.toBeInTheDocument();
  });

  it("shows where the last orders stand, and the way out of the account", async () => {
    const logout = vi.fn();
    api.learnOrders.mockResolvedValue({
      orders: [1, 2, 3, 4].map((n) => ({
        id: `o${n}`,
        order_number: `ORD-${n}`,
        status: "UNDER_REVIEW",
        price_minor: 1000,
        currency: "EGP",
        course_title: `طلب ${n}`,
      })),
    });
    show({ logout });

    const heading = await screen.findByRole("heading", { name: L.lastOrders });
    expect(within(heading.parentElement!).getAllByText(T.orders.status.UNDER_REVIEW)).toHaveLength(
      3,
    );
    fireEvent.click(screen.getByRole("button", { name: T.auth.logout }));
    expect(logout).toHaveBeenCalled();
  });

  it("asks a visitor to sign in", () => {
    const openAuth = vi.fn();
    show({ learner: null, openAuth });
    fireEvent.click(screen.getByRole("button", { name: T.auth.signIn }));
    expect(openAuth).toHaveBeenCalledWith("login");
    expect(api.learnMyCourses).not.toHaveBeenCalled();
  });
});
