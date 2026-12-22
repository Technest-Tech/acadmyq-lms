import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LmsAttention } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { LmsNeedsYou } from "./needs-you";

// "Needs you now" on the trainer's dashboard (docs/lms/v1 V1-08): only what waits on the trainer,
// each line with a link to the page where it is dealt with. Nothing waiting = nothing on the page.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const OWNER = ["course.read", "course.manage", "course_order.read", "payment_method.manage"];

const attention = (over: Partial<LmsAttention> = {}): LmsAttention => ({
  receipts: 0,
  off_sale: { count: 0, courses: [] },
  failed_videos: { count: 0, lessons: [] },
  ...over,
});

function renderPanel(value: LmsAttention, permissions = OWNER) {
  return render(withAuth(makeSession("ACADEMY_OWNER", { permissions }), <LmsNeedsYou attention={value} />));
}

const row = (kind: string) => document.querySelector(`[data-need="${kind}"]`) as HTMLElement;

describe("LmsNeedsYou", () => {
  it("renders nothing when nothing waits", () => {
    renderPanel(attention());
    expect(screen.queryByTestId("lms-needs-you")).not.toBeInTheDocument();

    // Someone who may not see orders gets no count at all, and still no panel.
    renderPanel(attention({ receipts: null }));
    expect(screen.queryByTestId("lms-needs-you")).not.toBeInTheDocument();
  });

  it("counts the receipts to review and links to the sales desk", () => {
    renderPanel(attention({ receipts: 3 }));

    expect(screen.getByTestId("lms-needs-you")).toBeInTheDocument();
    expect(within(row("receipts")).getByText("٣ إيصالات تحويل تنتظر مراجعتك")).toBeInTheDocument();
    expect(within(row("receipts")).getByRole("link")).toHaveAttribute("href", "/lms/sales");
  });

  it("counts the papers to mark and links to the quizzes", () => {
    renderPanel(attention({ papers: 2 }));
    expect(within(row("papers")).getByText("ورقتان تنتظران تصحيحك")).toBeInTheDocument();
    expect(within(row("papers")).getByRole("link")).toHaveAttribute("href", "/lms/quizzes");
  });

  it("names a published course that is not on offer, why, and where it is fixed", () => {
    const value = attention({
      off_sale: {
        count: 2,
        courses: [
          { id: "c-1", title: "Paid only", sale_blocker: "NO_PAYMENT_ROUTE" },
          { id: "c-2", title: "Filmed", sale_blocker: "NO_READY_LESSON" },
        ],
      },
    });
    const view = renderPanel(value);

    const rows = document.querySelectorAll('[data-need="off-sale"]');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText(/Paid only/)).toHaveTextContent("لا طريقة لشرائها");
    // No way to pay is fixed on the payments page, by whoever may change the receiving accounts.
    expect(within(rows[0] as HTMLElement).getByRole("link")).toHaveAttribute("href", "/lms/payments");
    expect(within(rows[1] as HTMLElement).getByText(/Filmed/)).toHaveTextContent("لا درس يمكن فتحه الآن");
    expect(within(rows[1] as HTMLElement).getByRole("link")).toHaveAttribute("href", "/lms/courses/c-2");
    view.unmount();

    // Anyone else is sent to the course itself, where the same reason is spelled out.
    renderPanel(value, ["course.read", "course.manage"]);
    const again = document.querySelectorAll('[data-need="off-sale"]');
    expect(within(again[0] as HTMLElement).getByRole("link")).toHaveAttribute("href", "/lms/courses/c-1");
  });

  it("names a lesson whose video failed and links to its course", () => {
    renderPanel(
      attention({
        failed_videos: {
          count: 1,
          lessons: [{ lesson_id: "l-1", lesson_title: "Lesson two", course_id: "c-9", course_title: "Filmed course" }],
        },
      }),
    );

    expect(row("failed-video")).toHaveTextContent("Lesson two");
    expect(row("failed-video")).toHaveTextContent("Filmed course");
    expect(within(row("failed-video")).getByRole("link")).toHaveAttribute("href", "/lms/courses/c-9");
  });

  it("says how many more there are than it names", () => {
    renderPanel(
      attention({
        off_sale: { count: 7, courses: [{ id: "c-1", title: "One", sale_blocker: "NO_LESSONS" }] },
        failed_videos: {
          count: 4,
          lessons: [{ lesson_id: "l-1", lesson_title: "L", course_id: "c-1", course_title: "One" }],
        },
      }),
    );

    expect(row("off-sale-more")).toHaveTextContent("٦");
    expect(within(row("off-sale-more")).getByRole("link")).toHaveAttribute("href", "/lms/courses");
    expect(row("failed-video-more")).toHaveTextContent("٣");
  });
});
