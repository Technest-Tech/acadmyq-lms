import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LmsSetup } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { LmsSetupCard } from "./setup-card";

// The first-steps card of a new course-platform account (docs/lms/v1 V1-08): the steps tick
// themselves from the server's answer, the next one carries the only filled button and goes to the
// exact page it is done on, and the card leaves when everything is done or the trainer closes it.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const openHelp = vi.fn();
vi.mock("@/components/help/help-provider", () => ({
  useHelp: () => ({ openHelp, pageTopic: null, unseen: false }),
}));

const OWNER = ["course.read", "course.manage", "course_order.read", "payment_method.manage"];

const setup = (over: Partial<LmsSetup> = {}, done: Partial<LmsSetup["done"]> = {}): LmsSetup => ({
  show: true,
  done: { site: false, payment: false, lesson: false, publish: false, learner: false, ...done },
  payment_not_needed: false,
  course_id: null,
  share: null,
  ...over,
});

function renderCard(value: LmsSetup, permissions = OWNER, hasAddress = true) {
  const session = makeSession("ACADEMY_OWNER", { permissions });
  return render(withAuth(session, <LmsSetupCard setup={value} hasAddress={hasAddress} />));
}

const step = (name: string) => document.querySelector(`[data-step="${name}"]`) as HTMLElement;

beforeEach(() => {
  localStorage.clear();
  openHelp.mockReset();
});

describe("LmsSetupCard", () => {
  it("shows a new account its five steps, with the first one as the only filled button", async () => {
    renderCard(setup());

    const card = await screen.findByTestId("lms-setup");
    expect(within(card).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    expect(within(card).getAllByText("٠ من ٥").length).toBeGreaterThan(0);
    expect(card.querySelectorAll("[data-step]")).toHaveLength(5);

    const primary = card.querySelectorAll("[data-primary]");
    expect(primary).toHaveLength(1);
    expect(primary[0]).toHaveAttribute("href", "/lms/site");
    expect(step("site")).toHaveAttribute("data-current", "true");
    // The other steps can still be opened, so nobody is stuck behind one they do not need.
    expect(within(step("payment")).getByRole("link")).toHaveAttribute("href", "/lms/payments");
    expect(within(step("lesson")).getByRole("link")).toHaveAttribute("href", "/lms/courses");
  });

  it("ticks what is done and sends the trainer to the course they started", async () => {
    renderCard(setup({ course_id: "c-1" }, { site: true, payment: true }));

    const card = await screen.findByTestId("lms-setup");
    expect(step("site")).toHaveAttribute("data-done", "true");
    expect(step("payment")).toHaveAttribute("data-done", "true");
    expect(step("lesson")).toHaveAttribute("data-current", "true");
    expect(card.querySelector("[data-primary]")).toHaveAttribute("href", "/lms/courses/c-1");
    expect(within(step("publish")).getByRole("link")).toHaveAttribute("href", "/lms/courses/c-1");
    expect(within(card).getAllByText("٢ من ٥").length).toBeGreaterThan(0);
  });

  it("says a payment method is not needed when a course is on offer without one", async () => {
    renderCard(setup({ payment_not_needed: true }, { payment: true, lesson: true, publish: true }));

    await screen.findByTestId("lms-setup");
    expect(step("payment")).toHaveAttribute("data-done", "true");
    expect(within(step("payment")).getByText(/غير مطلوبة الآن/)).toBeInTheDocument();
  });

  it("copies the course link as the last step, as a full address", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderCard(
      setup(
        { share: { course_id: "c-1", title: "Drawing basics", url: "/learn/studio/c/drawing-basics" } },
        { site: true, payment: true, lesson: true, publish: true },
      ),
    );

    await screen.findByTestId("lms-setup");
    expect(step("learner")).toHaveAttribute("data-current", "true");
    const copy = within(step("learner")).getByRole("button", { name: "انسخ رابط الدورة" });
    expect(copy).toHaveAttribute("data-primary");
    await userEvent.click(copy);

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/learn/studio/c/drawing-basics`);
    expect(await within(step("learner")).findByText("تم نسخ الرابط")).toBeInTheDocument();
  });

  it("tells a trainer with no site address to ask for one", async () => {
    renderCard(setup(), OWNER, false);

    await screen.findByTestId("lms-setup");
    expect(within(step("site")).getByText(/لم يُضبط عنوان موقعك بعد/)).toBeInTheDocument();
  });

  it("opens the help for exactly the step asked about", async () => {
    renderCard(setup());

    await screen.findByTestId("lms-setup");
    await userEvent.click(within(step("site")).getByRole("button", { name: /شرح/ }));
    expect(openHelp).toHaveBeenCalledWith("lms-site", "identity");
    await userEvent.click(within(step("publish")).getByRole("button", { name: /شرح/ }));
    expect(openHelp).toHaveBeenCalledWith("lms-courses", "publish");
  });

  it("stays closed on this device once the trainer closes it", async () => {
    const view = renderCard(setup());

    await userEvent.click(within(await screen.findByTestId("lms-setup")).getByRole("button", { name: "إخفاء" }));
    expect(screen.queryByTestId("lms-setup")).not.toBeInTheDocument();
    expect(localStorage.getItem("academiq:lms-setup:dismissed:academy-1")).toBe("1");

    view.unmount();
    renderCard(setup());
    await waitFor(() => expect(screen.queryByTestId("lms-setup")).not.toBeInTheDocument());
  });

  it("leaves by itself when the server says so, or when every step is done", async () => {
    const view = renderCard(setup({ show: false }, { learner: true }));
    await waitFor(() => expect(screen.queryByTestId("lms-setup")).not.toBeInTheDocument());
    view.unmount();

    renderCard(setup({}, { site: true, payment: true, lesson: true, publish: true, learner: true }));
    await waitFor(() => expect(screen.queryByTestId("lms-setup")).not.toBeInTheDocument());
  });

  it("leaves out the steps a person may not do, and shows no card to someone who only reads", async () => {
    // A course builder who may not touch the receiving accounts: four steps, none about payment.
    const view = renderCard(setup(), ["course.read", "course.manage"]);
    const card = await screen.findByTestId("lms-setup");
    expect(card.querySelectorAll("[data-step]")).toHaveLength(4);
    expect(step("payment")).toBeNull();
    expect(within(card).getAllByText("٠ من ٤").length).toBeGreaterThan(0);
    view.unmount();

    renderCard(setup(), ["course.read", "course_order.read"]);
    await waitFor(() => expect(screen.queryByTestId("lms-setup")).not.toBeInTheDocument());
  });
});
