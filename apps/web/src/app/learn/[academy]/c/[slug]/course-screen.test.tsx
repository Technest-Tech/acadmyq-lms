import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as learnApi from "@/lib/learn-api";
import { LearnApiError, type LearnCourseDetail, type LearnOrder } from "@/lib/learn-api";
import { describeBothLooks, renderInSite, type LearnFixture } from "@/test/learn-site";
import enMessages from "../../../../../../messages/en.json";
import { CourseScreen } from "./course-screen";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "one" }),
  useRouter: () => ({ push }),
  usePathname: () => "/learn/noor/c/one",
}));

vi.mock("@/lib/learn-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/learn-api")>()),
  learnCourse: vi.fn(),
  learnCatalog: vi.fn(),
  learnOrders: vi.fn(),
  learnEnrollFree: vi.fn(),
}));

vi.mock("../../lesson-content", () => ({
  LessonContent: ({ lesson }: { lesson: { title: string } }) => <p>playing {lesson.title}</p>,
}));

const L = enMessages.learn;
const LEARNER = { id: "l1", full_name: "Mona Ahmed", email: "mona@example.com", phone: null };

const lesson = (id: string, title: string, is_preview = false) => ({
  id,
  title,
  type: "YOUTUBE" as const,
  is_preview,
  duration_seconds: 300,
});

function detail(course: Partial<LearnCourseDetail["course"]> = {}): LearnCourseDetail {
  return {
    course: {
      id: "c1",
      title: "Photography",
      slug: "one",
      subtitle: null,
      description: null,
      cover_image_path: null,
      price_minor: 40000,
      currency: "EGP",
      is_free: false,
      sells_online: true,
      code_enabled: true,
      available: true,
      ...course,
    },
    sections: [
      { id: "s1", title: "Start", lessons: [lesson("a", "Welcome", true), lesson("b", "Light")] },
      { id: "s2", title: "Go on", lessons: [lesson("c", "Colour")] },
    ],
  };
}

async function open(
  course: Partial<LearnCourseDetail["course"]> = {},
  { order, ...fixture }: LearnFixture & { order?: string } = {},
) {
  vi.mocked(learnApi.learnCourse).mockResolvedValue(detail(course));
  vi.mocked(learnApi.learnOrders).mockResolvedValue({
    orders: order
      ? [{ order_number: "A-1", status: order, course_slug: "one" } as unknown as LearnOrder]
      : [],
  } as Awaited<ReturnType<typeof learnApi.learnOrders>>);
  renderInSite(<CourseScreen />, {
    commerce: { checkout: true, paid: true, codes: true },
    ...fixture,
  });
  await screen.findByRole("heading", { level: 1, name: "Photography" });
  await act(async () => {});
}

/** Every main action a course can offer: exactly one of them may be on the page. */
const doors = () =>
  [
    L.course.continue,
    L.course.enrollFree,
    L.course.buy,
    L.course.payNow,
    L.course.orderReview,
    L.course.fixOrder,
    L.course.enroll,
  ].filter(
    (name) => screen.queryByRole("link", { name }) ?? screen.queryByRole("button", { name }),
  );

beforeEach(() => {
  push.mockReset();
  vi.mocked(learnApi.learnCourse).mockReset();
  vi.mocked(learnApi.learnEnrollFree).mockReset();
  vi.mocked(learnApi.learnCatalog).mockResolvedValue({ courses: [] });
});

describeBothLooks("the one action a course offers", () => {
  it("buy: it goes to the checkout", async () => {
    await open();
    expect(doors()).toEqual([L.course.buy]);
    fireEvent.click(screen.getByRole("button", { name: L.course.buy }));
    expect(push).toHaveBeenCalledWith("/learn/noor/checkout/one");
    expect(screen.getByRole("button", { name: L.course.haveCode })).toBeInTheDocument();
  });

  it("free: it joins on the spot, and says why when that is refused", async () => {
    vi.mocked(learnApi.learnEnrollFree).mockRejectedValue(new LearnApiError(500, "boom"));
    await open({ is_free: true, price_minor: 0 });
    expect(doors()).toEqual([L.course.enrollFree]);
    fireEvent.click(screen.getByRole("button", { name: L.course.enrollFree }));
    expect(await screen.findByRole("alert")).toHaveTextContent(L.course.enrollFailed);
  });

  it.each([
    ["AWAITING_PAYMENT", L.course.payNow, L.course.orderAwaitingHint],
    ["UNDER_REVIEW", L.course.orderReview, L.course.orderReviewHint],
    ["REJECTED", L.course.fixOrder, L.course.orderRejectedHint],
  ])(
    "an order that is %s: back to that order, never a second purchase",
    async (order, name, hint) => {
      await open({}, { order, value: { learner: LEARNER } });
      await waitFor(() => expect(doors()).toEqual([name]));
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", "/learn/noor/orders/A-1");
      expect(screen.getByText(hint)).toBeInTheDocument();
    },
  );

  it("owned: into the player, and lessons open there too", async () => {
    await open({}, { value: { learner: LEARNER, isEnrolled: () => true } });
    expect(doors()).toEqual([L.course.continue]);
    expect(screen.getByRole("link", { name: L.course.continue })).toHaveAttribute(
      "href",
      "/learn/noor/watch/one",
    );
    expect(screen.getByRole("link", { name: /Light/ })).toHaveAttribute(
      "href",
      "/learn/noor/watch/one?lesson=b",
    );
    expect(screen.queryByRole("button", { name: L.course.haveCode })).toBeNull();
  });

  it("code only: the code window, and where to ask for one", async () => {
    const openRedeem = vi.fn();
    await open(
      { sells_online: false },
      { commerce: { codes: true, checkout: false }, value: { openRedeem } },
    );
    expect(doors()).toEqual([L.course.enroll]);
    fireEvent.click(screen.getByRole("button", { name: L.course.enroll }));
    expect(openRedeem).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: L.course.requestCode })).toHaveAttribute(
      "href",
      "/learn/noor/contact",
    );
  });

  it("not on sale: no button, and the page says so", async () => {
    await open({ available: false });
    expect(doors()).toEqual([]);
    expect(screen.getByText(L.course.notForSale)).toBeInTheDocument();
  });

  it("not on sale, with a booking form: the form is the way in", async () => {
    await open(
      { available: false },
      {
        commerce: {
          bookings: [
            {
              slug: "talk",
              title: "Book a call",
              description: null,
              ask_course: true,
              nav: false,
              home: false,
            },
          ],
        },
      },
    );
    expect(screen.getByRole("link", { name: "Book a call" })).toHaveAttribute(
      "href",
      "/learn/noor/book/talk?course=one",
    );
    expect(screen.queryByText(L.course.notForSale)).toBeNull();
  });
});

describeBothLooks("the contents of a course", () => {
  it("opens a free lesson in place and only names the locked ones", async () => {
    await open();
    expect(screen.queryByRole("button", { name: /Light/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Light/ })).toBeNull();
    expect(screen.getByText("Light")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Welcome/ }));
    expect(within(screen.getByRole("dialog")).getByText("playing Welcome")).toBeInTheDocument();
  });

  it("counts a certificate among what comes with it only where the course gives one", async () => {
    await open({ certificate: true });
    expect(screen.getAllByText(L.course.certificateIncluded).length).toBeGreaterThan(0);
    cleanup();
    await open({ certificate: false });
    expect(screen.queryByText(L.course.certificateIncluded)).toBeNull();
  });

  it("says there is no such course, with the way back", async () => {
    vi.mocked(learnApi.learnCourse).mockRejectedValue(new LearnApiError(404, "gone"));
    renderInSite(<CourseScreen />);
    expect(await screen.findByText(L.course.notFound)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: L.course.back })).toHaveAttribute(
      "href",
      "/learn/noor/courses",
    );
  });
});

describe("the new course page", () => {
  const fresh = { value: { look: "new" as const } };

  it("shows no price beside a course that cannot be had", async () => {
    await open({ available: false }, fresh);
    expect(screen.getByText(L.course.notForSale)).toBeInTheDocument();
    expect(screen.queryByText(/400/)).toBeNull();
  });

  it("shows no price to someone who owns it", async () => {
    await open({}, { value: { look: "new", learner: LEARNER, isEnrolled: () => true } });
    expect(screen.queryByText(/400/)).toBeNull();
  });

  it("offers to try again when the course did not load, instead of saying it does not exist", async () => {
    vi.mocked(learnApi.learnCourse).mockRejectedValueOnce(new LearnApiError(500, "down"));
    vi.mocked(learnApi.learnCourse).mockResolvedValueOnce(detail());
    renderInSite(<CourseScreen />, fresh);
    fireEvent.click(await screen.findByRole("button", { name: L.new.retry }));
    expect(await screen.findByRole("heading", { level: 1, name: "Photography" })).toBeVisible();
    expect(screen.queryByText(L.course.notFound)).toBeNull();
  });

  it("introduces the trainer from their own story when they listed no team", async () => {
    await open(
      {},
      { ...fresh, site: { about: { show: true, body: "Ten years behind a camera." } } },
    );
    expect(screen.getByRole("heading", { name: L.new.teacher })).toBeInTheDocument();
    expect(screen.getByText("Ten years behind a camera.")).toBeInTheDocument();
  });

  it("introduces nobody when there is nobody to introduce", async () => {
    await open({}, fresh);
    expect(screen.queryByRole("heading", { name: L.new.teacher })).toBeNull();
  });

  it("holds an untitled cover, a course with no lessons and a very long title", async () => {
    const title = "دورة التصوير الفوتوغرافي الشاملة من الصفر حتى الاحتراف مع تطبيقات عملية "
      .repeat(3)
      .trim();
    vi.mocked(learnApi.learnCourse).mockResolvedValue({ ...detail({ title }), sections: [] });
    renderInSite(<CourseScreen />, { ...fresh, locale: "ar" });
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(title);
    expect(document.querySelectorAll('img[src=""]')).toHaveLength(0);
  });
});
