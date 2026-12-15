import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PortalChild, PortalHomework, PortalLesson, PortalPayload } from "@/lib/portal-api";
import { ParentApp } from "./parent-app";
import type { Section } from "./ui";

vi.mock("next/navigation", () => ({ usePathname: () => null }));

// Wednesday 17 June 2026, 12:00 in Cairo.
const NOW = Date.parse("2026-06-17T09:00:00Z");

function lesson(overrides: Partial<PortalLesson>): PortalLesson {
  return {
    id: "l1",
    child_id: "adam",
    kind: "PRIVATE",
    group_name: null,
    teacher: "Miss Mona",
    starts_at: "2026-06-18T14:00:00Z",
    duration_minutes: 45,
    status: "SCHEDULED",
    ...overrides,
  };
}

function child(overrides: Partial<PortalChild>): PortalChild {
  return {
    id: "adam",
    name: "Adam",
    teachers: [],
    groups: [],
    packages: [],
    month: { attended: 0, absent: 0, minutes: 0, remaining: 0 },
    attendance: { attended: 0, absent: 0, rate: null },
    next_lesson: null,
    ...overrides,
  };
}

function homework(overrides: Partial<PortalHomework>): PortalHomework {
  return {
    id: "h1",
    child_id: "adam",
    title: "Memorise Al-Mulk 1–10",
    body: "Recite twice a day.",
    due_on: "2026-06-18",
    status: "ASSIGNED",
    checked_at: null,
    given_at: "2026-06-15T10:00:00Z",
    teacher: "Miss Mona",
    group_name: null,
    link_url: null,
    file: null,
    ...overrides,
  };
}

const DATA: PortalPayload = {
  academy: { name: "Nour Academy", logo_url: null, timezone: "Africa/Cairo" },
  guardian: { name: "Umm Adam" },
  children: [
    child({
      teachers: [{ name: "Miss Mona", course: "Quran" }],
      packages: [{ label: "10 hours", course: null, total_minutes: 600, remaining_minutes: 420, expires_on: null }],
      month: { attended: 3, absent: 1, minutes: 135, remaining: 4 },
      attendance: { attended: 7, absent: 1, rate: 88 },
      next_lesson: lesson({ id: "next" }),
    }),
    child({
      id: "sara",
      name: "Sara",
      groups: [{ name: "Tajweed Juniors", teacher: "Miss Mona" }],
      month: { attended: 2, absent: 0, minutes: 120, remaining: 0 },
      attendance: { attended: 2, absent: 0, rate: 100 },
    }),
  ],
  upcoming: [lesson({ id: "next" }), lesson({ id: "sara-group", child_id: "sara", kind: "GROUP", group_name: "Tajweed Juniors", starts_at: "2026-06-19T15:00:00Z" })],
  recent: [
    lesson({
      id: "taken",
      starts_at: "2026-06-15T14:00:00Z",
      status: "ATTENDED",
      report: [
        { label_ar: "السورة", label_en: "Surah", type: "TEXT", value: "Al-Mulk" },
        { label_ar: "التقييم", label_en: "Rating", type: "RATING", value: "4" },
      ],
    }),
    lesson({ id: "missed", child_id: "sara", starts_at: "2026-06-14T14:00:00Z", status: "ABSENT", report: null }),
    lesson({ id: "class", child_id: "sara", kind: "GROUP", group_name: "Tajweed Juniors", starts_at: "2026-06-13T15:00:00Z", status: "LATE", topic: "Noon sakinah", homework: "Revise page 4" }),
  ],
  homework: [
    homework({}),
    homework({ id: "h2", title: "Write five sentences", body: null, due_on: "2026-06-10" }),
    homework({ id: "h3", child_id: "sara", title: "Group worksheet", due_on: null, group_name: "Tajweed Juniors", file: { name: "sheet.pdf", size: 245_760, mime: "application/pdf" } }),
    homework({ id: "h4", title: "Revise Juz Amma", status: "DONE", checked_at: "2026-06-12T10:00:00Z" }),
    homework({ id: "h5", title: "Tajweed quiz", status: "NOT_DONE", checked_at: "2026-06-11T10:00:00Z" }),
  ],
  materials: [
    { id: "m1", child_id: "adam", title: "Tajweed rules sheet", body: "Read before Sunday.", given_at: "2026-06-14T10:00:00Z", teacher: "Miss Mona", group_name: null, link_url: "https://example.org/tajweed", file: { name: "rules.pdf", size: 1_572_864, mime: "application/pdf" } },
  ],
  progress_reports: [{ id: "pr1", child_id: "adam", month: "2026-05", title: "May progress", body: "Memorised Juz Amma.", teacher: "Miss Mona" }],
  invoices: [
    { id: "inv1", period_year: 2026, period_month: 5, state: "PARTIAL", running: false, currency: "EGP", total_minor: 60000, paid_minor: 20000, due_minor: 40000, lesson_count: 8, title: null, child_name: null, url: "https://nour.acadmyq.com/i/tok1" },
    { id: "inv2", period_year: 2026, period_month: 4, state: "PAID", running: false, currency: "EGP", total_minor: 30000, paid_minor: 30000, due_minor: 0, lesson_count: 0, title: "Package — 8 hours", child_name: "Sara", url: "https://nour.acadmyq.com/i/tok2" },
  ],
  balance: [{ currency: "EGP", due_minor: 40000 }],
};

function open(section: Section = "home", data: PortalPayload = DATA) {
  return render(<ParentApp data={data} token="k7m2x9qd4tpa" initialSection={section} initialLang="en" renderedAt={NOW} />);
}

/** The phone's bottom bar — the side rail on wide screens carries the same links. */
function nav(section: Section) {
  return screen.getByTestId(`parent-nav-bar-${section}`);
}

// The page reads the viewer's own clock once it is in the browser: hold it at the test's "now".
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => vi.useRealTimers());

beforeEach(() => {
  window.history.replaceState(null, "", "/p/k7m2x9qd4tpa");
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

describe("the parent's page — home", () => {
  it("greets the parent and lists what needs them now: the next lesson, homework waiting, money due", () => {
    open();

    expect(screen.getByTestId("parent-hello")).toHaveTextContent("Hello, Umm Adam");
    expect(screen.getByTestId("parent-now-lesson")).toHaveTextContent("Tomorrow");
    expect(screen.getByTestId("parent-now-lesson")).toHaveTextContent("Adam");
    // Three homeworks are still open (two of Adam's, one of Sara's group); the soonest due leads.
    expect(screen.getByTestId("parent-now-homework")).toHaveTextContent("3 homeworks to do");
    expect(screen.getByTestId("parent-balance")).toHaveTextContent("400");
  });

  it("shows each child as progress: the month's lessons, the package, the homework and the attendance rate", () => {
    open();

    const [adam, sara] = screen.getAllByTestId("parent-child");
    expect(adam).toHaveTextContent("Adam");
    expect(adam).toHaveTextContent("Miss Mona (Quran)");

    // The month: 3 taken + 1 missed of 8, with 4 still to come.
    const track = within(adam!).getByTestId("parent-month-track");
    expect(within(track).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "4");
    expect(within(track).getByRole("progressbar")).toHaveAttribute("aria-valuemax", "8");
    expect(within(track).getByTestId("parent-track-attended")).toHaveTextContent("3");
    expect(within(track).getByTestId("parent-track-absent")).toHaveTextContent("1");
    expect(within(track).getByTestId("parent-track-remaining")).toHaveTextContent("4");

    // The package: 3 of 10 hours used, 7 left.
    const pkg = within(adam!).getByTestId("parent-package");
    expect(within(pkg).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "30");
    expect(pkg).toHaveTextContent("3 of 10 hours");
    expect(pkg).toHaveTextContent("7 hours left");

    // Homework: one of Adam's four was done.
    expect(within(adam!).getByTestId("parent-homework-meter")).toHaveTextContent("1 of 4 done");
    expect(within(adam!).getByTestId("parent-attendance-rate")).toHaveTextContent("88%");

    // Sara's only homework is her group's: it has no result of her own, so no bar is drawn for it.
    expect(within(sara!).queryByTestId("parent-homework-meter")).toBeNull();
    expect(sara).toHaveTextContent("Tajweed Juniors");
  });

  it("says so when nothing is waiting", () => {
    open("home", { ...DATA, upcoming: [], homework: [], invoices: [], balance: [] });

    expect(screen.getByTestId("parent-now-lesson")).toHaveTextContent("No lessons coming up");
    expect(screen.getByTestId("parent-now-homework")).toHaveTextContent("No homework waiting");
    expect(screen.getByTestId("parent-now-bills")).toHaveTextContent("Nothing due");
    expect(screen.queryByTestId("parent-nav-badge-homework")).toBeNull();
  });
});

describe("the parent's page — moving between pages", () => {
  it("opens each page under its own address and comes back with the back button", async () => {
    const user = userEvent.setup();
    open();

    await user.click(nav("lessons"));
    expect(screen.getByTestId("parent-page-lessons")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/p/k7m2x9qd4tpa/lessons");
    expect(nav("lessons")).toHaveAttribute("aria-current", "page");

    await user.click(nav("bills"));
    expect(window.location.pathname).toBe("/p/k7m2x9qd4tpa/bills");

    // A row on home is a door to its page.
    await user.click(nav("home"));
    expect(window.location.pathname).toBe("/p/k7m2x9qd4tpa");
    await user.click(screen.getByTestId("parent-now-homework"));
    expect(screen.getByTestId("parent-page-homework")).toBeInTheDocument();
  });

  it("opens straight on the page the link names, and every link is a real address", () => {
    open("reports");

    expect(screen.getByTestId("parent-page-reports")).toBeInTheDocument();
    expect(nav("homework")).toHaveAttribute("href", "/p/k7m2x9qd4tpa/homework");
    expect(nav("home")).toHaveAttribute("href", "/p/k7m2x9qd4tpa");
  });

  it("counts open homework and unpaid bills on the navigation", () => {
    open();

    expect(within(nav("homework")).getByTestId("parent-nav-badge-homework")).toHaveTextContent("3");
    expect(within(nav("bills")).getByTestId("parent-nav-badge-bills")).toHaveTextContent("1");
  });

  it("narrows every page to the child picked, and offers no picker to a one-child family", async () => {
    const user = userEvent.setup();
    const view = open();

    const filter = screen.getByTestId("parent-child-filter");
    await user.click(within(filter).getByRole("button", { name: "Sara" }));
    expect(screen.getAllByTestId("parent-child")).toHaveLength(1);
    expect(screen.getByTestId("parent-now-homework")).toHaveTextContent("1 homework to do");

    await user.click(nav("lessons"));
    expect(screen.getAllByTestId("parent-upcoming")).toHaveLength(1);
    expect(screen.getByTestId("parent-upcoming")).toHaveTextContent("Tajweed Juniors");

    // The account is the family's: the picker steps aside there.
    await user.click(nav("bills"));
    expect(screen.queryByTestId("parent-child-filter")).toBeNull();

    view.unmount();
    open("home", { ...DATA, children: [DATA.children[0]!] });
    expect(screen.queryByTestId("parent-child-filter")).toBeNull();
  });

  it("switches language in place and remembers it", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByTestId("parent-lang"));
    expect(screen.getByTestId("parent-hello")).toHaveTextContent("أهلاً، Umm Adam");
    expect(nav("lessons")).toHaveTextContent("الحصص");
    expect(document.cookie).toContain("parent_lang=ar");
    expect(window.location.search).toContain("lang=ar");
  });
});

describe("the parent's page — lessons", () => {
  it("lists what is coming by day and what was taken with its report", async () => {
    const user = userEvent.setup();
    open("lessons");

    const upcoming = screen.getAllByTestId("parent-upcoming");
    expect(upcoming).toHaveLength(2);
    expect(upcoming[0]).toHaveTextContent("Adam");
    expect(upcoming[1]).toHaveTextContent("Group Tajweed Juniors");

    await user.click(screen.getByTestId("parent-seg-past"));
    const past = screen.getAllByTestId("parent-recent");
    expect(past).toHaveLength(3);
    expect(past[0]).toHaveTextContent("Attended");
    expect(past[0]).toHaveTextContent("Al-Mulk");
    expect(within(past[0]!).getByLabelText("4 / 5")).toBeInTheDocument();
    expect(past[1]).toHaveTextContent("Absent");
    expect(past[2]).toHaveTextContent("Noon sakinah");
  });

  it("shows a centre's weekly timetable under the lessons to come", () => {
    open("lessons", {
      ...DATA,
      level_label: "LEVEL",
      children: [
        child({
          groups: [
            {
              id: "g1",
              name: "English A2",
              teacher: "Mr Ali",
              teacher_name: "Mr Ali",
              level: "A2",
              joined_on: "2026-05-01",
              slots: [{ weekday: 1, start_time_local: "17:00", duration_minutes: 90 }],
            },
          ],
        }),
      ],
    });

    const group = screen.getByTestId("parent-group");
    expect(group).toHaveTextContent("English A2");
    expect(group).toHaveTextContent("Level: A2");
    expect(group).toHaveTextContent("Monday");
    expect(group).toHaveTextContent("17:00");
  });
});

describe("the parent's page — homework and material", () => {
  it("puts open homework first with when it is due, then what the teacher checked", () => {
    open("homework");

    const cards = screen.getAllByTestId("parent-homework");
    expect(cards).toHaveLength(5);
    expect(cards[0]).toHaveTextContent("Memorise Al-Mulk 1–10");
    expect(within(cards[0]!).getByTestId("parent-homework-due")).toHaveTextContent("Due tomorrow");
    expect(within(cards[1]!).getByTestId("parent-homework-due")).toHaveTextContent("Late, was due 10 June");
    // A group's homework names the group, and its file opens through the family's own link.
    expect(cards[2]).toHaveTextContent("Group Tajweed Juniors");
    expect(within(cards[2]!).getByTestId("parent-file")).toHaveAttribute("href", "/p/k7m2x9qd4tpa/file/h3");
    expect(within(cards[2]!).getByTestId("parent-file")).toHaveTextContent("240 KB");

    expect(cards[3]).toHaveTextContent("Done");
    expect(cards[4]).toHaveTextContent("Not done");
    // Of the two the teacher checked, one was done.
    expect(screen.getByTestId("parent-homework-progress")).toHaveTextContent("1 of 2 done");
    // What the teacher said in a group lesson is homework too.
    expect(screen.getByTestId("parent-lesson-homework")).toHaveTextContent("Revise page 4");
  });

  it("lists the study material with its file and its link", async () => {
    const user = userEvent.setup();
    open("homework");

    await user.click(screen.getByTestId("parent-seg-materials"));
    const material = screen.getByTestId("parent-material");
    expect(material).toHaveTextContent("Tajweed rules sheet");
    expect(material).toHaveTextContent("Read before Sunday.");
    expect(within(material).getByTestId("parent-file")).toHaveAttribute("href", "/p/k7m2x9qd4tpa/file/m1");
    expect(within(material).getByTestId("parent-file")).toHaveTextContent("1.5 MB");
    expect(within(material).getByTestId("parent-link")).toHaveAttribute("href", "https://example.org/tajweed");
  });

  it("invites instead of showing a blank page when the teacher has given nothing yet", async () => {
    const user = userEvent.setup();
    open("homework", { ...DATA, homework: [], materials: [], recent: [] });

    expect(screen.getByText(/No homework yet/)).toBeInTheDocument();
    await user.click(screen.getByTestId("parent-seg-materials"));
    expect(screen.getByText(/No material yet/)).toBeInTheDocument();
  });
});

describe("the parent's page — reports", () => {
  it("shows attendance per child, the approved monthly report and the lesson reports", () => {
    open("reports");

    const attendance = screen.getByTestId("parent-attendance");
    expect(attendance).toHaveTextContent("Adam");
    expect(within(attendance).getAllByTestId("parent-attendance-rate")[0]).toHaveTextContent("88%");

    expect(screen.getByTestId("parent-progress-report")).toHaveTextContent("May progress");
    expect(screen.getByTestId("parent-progress-report")).toHaveTextContent("Memorised Juz Amma.");
    expect(screen.getAllByTestId("parent-lesson-report")).toHaveLength(2);
  });

  it("shows a centre's published term report with its grades and total", () => {
    open("reports", {
      ...DATA,
      level_label: "GRADE",
      children: [
        child({
          term_reports: [
            {
              group_id: "g1",
              group_name: "English A2",
              level: "A2",
              teacher_name: "Mr Ali",
              period: { from: "2026-03-01", to: "2026-06-01", left: false },
              attendance: { present: 10, late: 1, absent: 1, excused: 0, rate: 92, lessons_held: 12 },
              grades: [{ title: "Mid-term", kind: "MIDTERM", held_on: "2026-04-10", max_score: 50, weight: 1, score: 43, absent: false, percent: 86 }],
              total: { weighted_percent: 86 },
              comment: "Steady progress.",
              overall_grade: "A",
              published_at: "2026-06-05T10:00:00Z",
            },
          ],
        }),
      ],
      progress_reports: [],
      recent: [],
    });

    const report = screen.getByTestId("parent-term-report");
    expect(report).toHaveTextContent("English A2");
    expect(report).toHaveTextContent("Grade: A2");
    expect(within(report).getByTestId("parent-overall-grade")).toHaveTextContent("A");
    expect(within(report).getByTestId("parent-report-total")).toHaveTextContent("86%");
    expect(within(report).getByTestId("parent-report-comment")).toHaveTextContent("Steady progress.");
  });

  it("says reports will come when there is nothing to read yet", () => {
    open("reports", { ...DATA, children: [child({})], progress_reports: [], recent: [] });

    expect(screen.getByText(/No reports yet/)).toBeInTheDocument();
  });
});

describe("the parent's page — the account", () => {
  it("leads with what is owed, shows how much of a bill is paid, and pays through the bill's own link", () => {
    open("bills");

    const [partial, paid] = screen.getAllByTestId("parent-invoice");
    expect(partial).toHaveTextContent("Partly paid");
    expect(within(partial!).getByTestId("parent-invoice-paid")).toHaveTextContent("200");
    expect(within(within(partial!).getByTestId("parent-invoice-paid")).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "33");
    expect(within(partial!).getByRole("link", { name: /Pay now/ })).toHaveAttribute("href", "https://nour.acadmyq.com/i/tok1");

    expect(paid).toHaveTextContent("Package — 8 hours");
    expect(paid).toHaveTextContent("Sara");
    expect(within(paid!).getByRole("link", { name: /View/ })).toHaveAttribute("href", "https://nour.acadmyq.com/i/tok2");
  });

  it("reads the receipts ledger where the academy keeps one: due, overdue, credit, receipts and the pay button", () => {
    open("bills", {
      ...DATA,
      family_account: {
        currency: "EGP",
        due_minor: 90000,
        overdue_minor: 30000,
        credit_minor: 5000,
        recent_receipts: [{ number: "R-0012", received_on: "2026-06-02", amount_minor: 50000, currency: "EGP", method: "INSTAPAY" }],
        pay_url: "https://nour.acadmyq.com/f/famtok",
      },
    });

    expect(screen.getByTestId("parent-account-due")).toHaveTextContent("900");
    expect(screen.getByTestId("parent-account-overdue")).toHaveTextContent("300");
    expect(screen.getByTestId("parent-account-credit")).toHaveTextContent("50");
    expect(screen.getByTestId("parent-receipt")).toHaveTextContent("Receipt R-0012");
    expect(screen.getByTestId("parent-receipt")).toHaveTextContent("InstaPay");
    expect(screen.getByTestId("parent-account-pay")).toHaveAttribute("href", "https://nour.acadmyq.com/f/famtok");
  });

  it("thanks a family that owes nothing", () => {
    open("bills", { ...DATA, invoices: [DATA.invoices[1]!], balance: [] });

    expect(screen.getByText(/All invoices are paid/)).toBeInTheDocument();
  });
});
