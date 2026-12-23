import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/app-shell";
import { rememberedLook } from "@/lib/branding";
import { setLatinDigits } from "@/lib/numerals";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../messages/ar.json";
import { STUDIO_NAV } from "./nav";
import { StudioShell } from "./studio-shell";
import { dashboardFixture, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "./testing";

// The studio's frame: every place the old shell took a course-platform account is still one or two
// clicks away, behind the same checks, and the pages that were not redrawn still open inside it.

const replace = vi.fn();
const push = vi.fn();
let pathname = "/lms";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace, push }),
  usePathname: () => pathname,
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsDashboard: vi.fn(),
  getCourseSalesSummary: vi.fn(),
  getBookingSummary: vi.fn(),
  getNotificationsSummary: vi.fn(),
}));

import * as api from "@/lib/api";

const S = arMessages.studio;

// The studio writes 0-9 (AuthProvider sets it for a real session).
afterAll(() => setLatinDigits(false));

beforeEach(() => {
  setLatinDigits(true);
  pathname = "/lms";
  replace.mockClear();
  push.mockClear();
  localStorage.clear();
  delete document.documentElement.dataset.look;
  delete document.documentElement.dataset.palette;
  vi.mocked(api.getLmsDashboard).mockReset().mockResolvedValue(dashboardFixture());
  vi.mocked(api.getCourseSalesSummary)
    .mockReset()
    .mockResolvedValue({ currency: "EGP", stats: { under_review: 0 }, by_course: [] } as never);
  vi.mocked(api.getBookingSummary).mockReset().mockResolvedValue({ stats: { new: 0 } } as never);
  vi.mocked(api.getNotificationsSummary).mockReset().mockResolvedValue({ total: 0 } as never);
});

const trainer = (overrides = {}) =>
  makeSession("ACADEMY_OWNER", {
    user: { id: "u1", fullName: "Sara Hassan", email: "sara@example.com" },
    permissions: TRAINER_PERMISSIONS,
    capabilities: STUDIO_CAPABILITIES,
    ...overrides,
  });

function renderStudio(session = trainer(), overrides = {}) {
  return render(
    withAuth(
      session,
      <StudioShell>
        <p>page body</p>
      </StudioShell>,
      overrides,
    ),
  );
}

/** The course-platform rows of the old shell (LMS_ONLY_KEYS in app-shell.tsx that have a page). */
const OLD_COURSE_KEYS = [
  "lmsHome",
  "courses",
  "lmsBooks",
  "lmsBlog",
  "lmsBookings",
  "lmsQuizzes",
  "lmsLearners",
  "lmsCodes",
  "lmsSales",
  "lmsPayments",
  "lmsSite",
];

/** Pages made for the studio: the old shell never had them. */
const NEW_KEYS = ["lmsWhatsapp", "lmsWatch", "lmsCoupons", "lmsCertificates"];

const navKeys = () => Array.from(document.querySelectorAll("[data-nav]")).map((el) => el.getAttribute("data-nav"));
const navHrefs = () => Array.from(document.querySelectorAll("[data-nav]")).map((el) => el.getAttribute("href"));

describe("StudioShell: nothing the old shell reached is lost", () => {
  it("lists every place the old shell listed for the same account, on the same address", async () => {
    const session = trainer();

    const old = render(withAuth(session, <AppShell><p>page body</p></AppShell>));
    await old.findByTestId("sidebar");
    const oldHrefs = navHrefs();
    const oldKeys = navKeys();
    old.unmount();

    // The old shell really did show this account its course pages (the comparison is not empty).
    expect(oldKeys).toEqual(expect.arrayContaining(OLD_COURSE_KEYS));
    expect(STUDIO_NAV.map((item) => item.key).filter((key) => !NEW_KEYS.includes(key)).sort()).toEqual([...OLD_COURSE_KEYS].sort());

    renderStudio(session);
    await screen.findByTestId("studio-shell");
    const studioHrefs = navHrefs();

    for (const href of oldHrefs) expect(studioHrefs).toContain(href);
    for (const key of oldKeys) expect(navKeys()).toContain(key);
  });

  it("lists WhatsApp only for the owner of a plan that has it", async () => {
    const plan = [...STUDIO_CAPABILITIES, "whatsapp.automation"];
    const owner = renderStudio(trainer({ permissions: [...TRAINER_PERMISSIONS, "settings.manage"], capabilities: plan }));
    await screen.findByTestId("studio-shell");
    expect(navHrefs()).toContain("/lms/whatsapp");
    owner.unmount();

    const helper = renderStudio(trainer({ capabilities: plan }));
    await screen.findByTestId("studio-shell");
    expect(navHrefs()).not.toContain("/lms/whatsapp");
    helper.unmount();

    renderStudio(trainer({ permissions: [...TRAINER_PERMISSIONS, "settings.manage"] }));
    await screen.findByTestId("studio-shell");
    expect(navHrefs()).not.toContain("/lms/whatsapp");
  });

  it("keeps the daily four and the two platform settings in view, and the rest one click down", async () => {
    const user = userEvent.setup();
    renderStudio();
    await screen.findByTestId("studio-shell");

    const group = (name: string) =>
      Array.from(document.querySelectorAll(`[data-nav-group="${name}"] [data-nav]`)).map((el) => el.getAttribute("data-nav"));
    expect(group("workspace")).toEqual(["lmsHome", "courses", "lmsLearners", "lmsSales"]);
    expect(group("platform")).toEqual(["lmsSite", "lmsPayments"]);
    expect(group("tools")).toEqual(["lmsCodes", "lmsCoupons", "lmsBooks", "lmsQuizzes", "lmsCertificates", "lmsBlog", "lmsBookings"]);

    const more = screen.getByTestId("studio-more-tools");
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(S.nav.lmsCodes)).not.toBeVisible();

    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(S.nav.lmsCodes)).toBeVisible();
  });

  it("opens the tools list by itself on one of its pages, and names the page in the top bar", async () => {
    pathname = "/lms/codes";
    renderStudio();
    await screen.findByTestId("studio-shell");

    expect(screen.getByTestId("studio-more-tools")).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector('[data-nav="lmsCodes"]')).toHaveAttribute("aria-current", "page");
    expect(within(screen.getByTestId("breadcrumb")).getByText(S.nav.lmsCodes)).toBeInTheDocument();
  });

  it("keeps the bell, the help and the account's own actions", async () => {
    const user = userEvent.setup();
    const signOut = vi.fn(async () => {});
    renderStudio(trainer(), { signOut });
    await screen.findByTestId("studio-shell");

    expect(screen.getByTestId("studio-bell")).toBeInTheDocument();
    expect(screen.getByTestId("header-help")).toBeInTheDocument();

    await user.click(screen.getByTestId("studio-account"));
    expect(await screen.findByTestId("change-password")).toBeInTheDocument();
    expect(screen.getByTestId("studio-account-plan")).toBeInTheDocument();
    expect(screen.getByTestId("studio-account-locale")).toHaveTextContent("English");
    expect(screen.getByTestId("studio-theme-dark")).toBeInTheDocument();

    await user.click(screen.getByTestId("studio-account-help"));
    expect(push).toHaveBeenCalledWith("/help");

    await user.click(screen.getByTestId("studio-account"));
    await user.click(await screen.findByTestId("studio-account-signout"));
    expect(signOut).toHaveBeenCalled();
  });

  it("still opens a page that was not redrawn, inside the new frame", async () => {
    pathname = "/lms/blog";
    renderStudio();

    const shell = await screen.findByTestId("studio-shell");
    expect(within(shell).getByRole("main")).toHaveTextContent("page body");
  });

  it("sends the school's dashboard and settings addresses to the studio's home, as before", async () => {
    pathname = "/dashboard";
    const first = renderStudio();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/lms"));
    // The school's page is never drawn on the way.
    expect(screen.queryByText("page body")).toBeNull();
    first.unmount();

    replace.mockClear();
    pathname = "/settings";
    renderStudio();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/lms"));
  });

  it("wears the studio's look and remembers it for the next load", async () => {
    const view = renderStudio();
    await screen.findByTestId("studio-shell");

    expect(document.documentElement.dataset.look).toBe("modern");
    expect(document.documentElement.dataset.palette).toBe("studio");
    expect(rememberedLook()).toBe("studio");

    view.unmount();
    expect(document.documentElement.dataset.palette).toBeUndefined();
  });
});

describe("StudioShell: the same checks as before decide what is listed", () => {
  it("shows a staff login only what its role allows, and asks the server for nothing else", async () => {
    renderStudio(trainer({ role: "CR_helper", roleName: "Helper", permissions: ["learner.read"] }));
    await screen.findByTestId("studio-shell");

    // Who sees the learners sees the certificates they hold.
    expect(navKeys()).toEqual(["lmsLearners", "lmsCertificates"]);
    expect(screen.queryByTestId("studio-bell")).toBeNull();
    expect(screen.queryByTestId("studio-storage")).toBeNull();
    expect(api.getLmsDashboard).not.toHaveBeenCalled();
    expect(api.getCourseSalesSummary).not.toHaveBeenCalled();
    expect(api.getBookingSummary).not.toHaveBeenCalled();
    expect(api.getNotificationsSummary).not.toHaveBeenCalled();
  });

  it("has no tools group for someone with none of the tools", async () => {
    renderStudio(trainer({ role: "CR_desk", roleName: "Desk", permissions: ["course_order.read"] }));
    await screen.findByTestId("studio-shell");

    expect(navKeys()).toEqual(["lmsSales", "lmsPayments"]);
    expect(screen.queryByTestId("studio-more-tools")).toBeNull();
  });

  it("hides what the plan does not carry, even from the owner", async () => {
    renderStudio(trainer({ capabilities: ["lms.only"] }));
    await screen.findByTestId("studio-shell");

    expect(navKeys()).toEqual(["lmsHome", "lmsLearners", "lmsSite", "lmsCodes", "lmsQuizzes"]);
    expect(api.getCourseSalesSummary).not.toHaveBeenCalled();
  });

  it("matches the old shell for every permission taken alone, but for whoever only looks after payment methods", async () => {
    const session = (permissions: string[]) => trainer({ role: "CR_one", roleName: "One", permissions });
    // Written out, not read from the studio's own list: a row dropped there must fail here.
    const lmsKeys = new Set<string>(OLD_COURSE_KEYS);

    for (const permission of TRAINER_PERMISSIONS) {
      const old = render(withAuth(session([permission]), <AppShell><p>x</p></AppShell>));
      await old.findByTestId("sidebar");
      const expected = navKeys().filter((key) => key !== null && lmsKeys.has(key));
      // The one difference, on purpose: the server opens payment methods to whoever may change them,
      // and the old shell never listed the page for that person.
      if (permission === "payment_method.manage") expected.push("lmsPayments");
      if (permission === "course_coupon.manage") expected.push("lmsCoupons");
      if (permission === "learner.read") expected.push("lmsCertificates");
      expected.sort();
      old.unmount();

      const studio = renderStudio(session([permission]));
      await screen.findByTestId("studio-shell");
      expect([permission, ...navKeys().sort()]).toEqual([permission, ...expected]);
      studio.unmount();
    }
  });
});

describe("StudioShell: what the frame shows about the account", () => {
  it("counts the receipts waiting on the Orders row", async () => {
    // The raw receipt count never drops for a cancelled order, so it is not what the badge shows.
    vi.mocked(api.getCourseSalesSummary).mockResolvedValue({
      currency: "EGP",
      stats: { under_review: 3, pending_receipts: 5 },
      by_course: [],
    } as never);
    renderStudio();
    await screen.findByTestId("studio-shell");

    const orders = document.querySelector('[data-nav="lmsSales"]') as HTMLElement;
    await waitFor(() => expect(within(orders).getByText("3")).toBeInTheDocument());
    expect(orders).toHaveAttribute("href", "/lms/sales");
  });

  it("rings the bell for what is waiting, each line leading to where it is dealt with", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getCourseSalesSummary).mockResolvedValue({ currency: "EGP", stats: { under_review: 3 }, by_course: [] } as never);
    vi.mocked(api.getBookingSummary).mockResolvedValue({ stats: { new: 2 } } as never);
    renderStudio();

    await screen.findByTestId("studio-bell-dot");
    await user.click(screen.getByTestId("studio-bell"));
    await user.click(await screen.findByTestId("studio-bell-bookings"));
    expect(push).toHaveBeenLastCalledWith("/lms/bookings");
    await user.click(screen.getByTestId("studio-bell"));
    await user.click(await screen.findByTestId("studio-bell-receipts"));
    expect(push).toHaveBeenLastCalledWith("/lms/sales");
    // The school's notifications hold nothing for a course platform.
    expect(api.getNotificationsSummary).not.toHaveBeenCalled();
  });

  it("says nothing is waiting when nothing is", async () => {
    const user = userEvent.setup();
    renderStudio();
    await user.click(await screen.findByTestId("studio-bell"));

    expect(await screen.findByText(S.shell.nothingWaiting)).toBeInTheDocument();
    expect(screen.queryByTestId("studio-bell-dot")).toBeNull();
  });

  it("reads the account again when the trainer comes back to the home, so a finished step is ticked", async () => {
    const session = trainer();
    const at = (path: string) => {
      pathname = path;
      return withAuth(session, <StudioShell><p>page body</p></StudioShell>);
    };
    const view = render(at("/lms"));
    await waitFor(() => expect(api.getLmsDashboard).toHaveBeenCalledTimes(1));
    view.rerender(at("/lms/courses/c1"));
    view.rerender(at("/lms"));
    await waitFor(() => expect(vi.mocked(api.getLmsDashboard).mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("names the pages that have no row in the sidebar, once", async () => {
    pathname = "/help";
    const help = renderStudio();
    expect(await screen.findByTestId("breadcrumb")).toHaveTextContent(new RegExp(`^${S.shell.name}${arMessages.header.help}$`));
    help.unmount();

    pathname = "/lms/plan";
    renderStudio();
    expect(await screen.findByTestId("breadcrumb")).toHaveTextContent(new RegExp(`^${S.shell.name}${S.plan.title}$`));
  });

  it("takes the keyboard into the phone drawer and hands it back when it closes", async () => {
    const user = userEvent.setup();
    renderStudio();
    const menu = await screen.findByTestId("studio-menu");
    await user.click(menu);
    expect(document.activeElement).toHaveAttribute("data-drawer-close");
    await user.keyboard("{Escape}");
    expect(menu).toHaveFocus();
  });

  it("shows the real storage used against the plan's limit, and leads to the plan page", async () => {
    renderStudio();

    const meter = await screen.findByTestId("studio-storage");
    expect(meter).toHaveAttribute("href", "/lms/plan");
    expect(meter).toHaveTextContent("2 جيجابايت من 10 جيجابايت");
    expect(within(meter).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
  });

  it("draws no bar when the plan sets no storage limit", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(dashboardFixture({ storage: { used_bytes: 1024 ** 3, limit_bytes: null } }));
    renderStudio();

    const meter = await screen.findByTestId("studio-storage");
    expect(within(meter).queryByRole("progressbar")).toBeNull();
  });

  it("opens the trainer's real site from the top bar, in a new tab", async () => {
    renderStudio();

    const preview = await screen.findByTestId("studio-preview");
    expect(preview).toHaveAttribute("href", "https://bright.acadmyq.com");
    expect(preview).toHaveAttribute("target", "_blank");
  });

  it("offers no preview while the site has no address", async () => {
    vi.mocked(api.getLmsDashboard).mockResolvedValue(
      dashboardFixture({ site: { subdomain: null, url: null, root_domain: null, configured: false, published_courses: 0 } }),
    );
    renderStudio();
    await screen.findByTestId("studio-storage");

    expect(screen.queryByTestId("studio-preview")).toBeNull();
  });

  it("names the owner as the trainer, and a staff login by its role", async () => {
    const owner = renderStudio();
    expect(within(await screen.findByTestId("studio-account")).getByText(S.account.owner)).toBeInTheDocument();
    owner.unmount();

    renderStudio(trainer({ role: "CR_helper", roleName: "Helper" }));
    expect(within(await screen.findByTestId("studio-account")).getByText("Helper")).toBeInTheDocument();
  });

  it("gives a Super Admin inside the platform the way out", async () => {
    const user = userEvent.setup();
    const exitAcademy = vi.fn(async () => {});
    renderStudio(trainer({ role: "SUPER_ADMIN", academyId: "academy-9" }), { exitAcademy });

    const entered = await screen.findByTestId("entered-academy");
    await user.click(within(entered).getByRole("button"));
    expect(exitAcademy).toHaveBeenCalled();
  });
});
