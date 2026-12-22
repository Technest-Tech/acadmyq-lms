import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LearnFooter, LearnHeader } from "@/components/learn/new/chrome";
import type { LearnContextValue } from "@/components/learn/context";
import { renderInSite, type LearnFixture } from "@/test/learn-site";
import enMessages from "../../../../messages/en.json";

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  learnNotifications: vi.fn(() => Promise.resolve({ notifications: [], unread: 0 })),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/learn/noor/c/one",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const L = enMessages.learn;
const LEARNER = { id: "l1", full_name: "Mona Ahmed", email: "mona@example.com", phone: null };

function header(fixture: LearnFixture = {}) {
  const spies: Partial<LearnContextValue> = {
    openAuth: vi.fn(),
    openRedeem: vi.fn(),
    logout: vi.fn(async () => {}),
  };
  renderInSite(<LearnHeader />, {
    ...fixture,
    value: { look: "new", ...spies, ...fixture.value },
  });
  return { spies, menu: screen.getByRole("button", { name: L.nav.menu }) };
}

describe("the header", () => {
  it("marks the page the visitor is on, and a course's page as Courses", () => {
    header();
    expect(screen.getByRole("link", { name: L.nav.courses })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: L.nav.home })).not.toHaveAttribute("aria-current");
  });

  it("opens the sign-in window", () => {
    const { spies } = header();
    fireEvent.click(screen.getByRole("button", { name: L.auth.signIn }));
    expect(spies.openAuth).toHaveBeenCalledWith("login");
  });

  it("puts the code in the bar only where a code is the one way in", () => {
    header({ commerce: { codes: true } });
    expect(screen.getByRole("button", { name: L.redeem.cta })).toBeInTheDocument();
  });

  it("leaves it to the menu where the site also sells", () => {
    const { spies, menu } = header({ commerce: { codes: true, checkout: true, paid: true } });
    expect(screen.queryByRole("button", { name: L.redeem.cta })).toBeNull();

    fireEvent.click(menu);
    fireEvent.click(screen.getByRole("button", { name: L.redeem.cta }));
    expect(spies.openRedeem).toHaveBeenCalled();
    expect(menu).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the phone menu on Escape and gives the focus back to its button", () => {
    const { menu } = header();
    fireEvent.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveFocus();
  });

  it("closes it on a press outside", () => {
    const { menu } = header();
    fireEvent.click(menu);
    fireEvent.pointerDown(document.body);
    expect(menu).toHaveAttribute("aria-expanded", "false");
  });

  it("offers no new account once the site takes none", () => {
    const { menu } = header({ value: { lapsed: true } });
    fireEvent.click(menu);
    expect(screen.queryByRole("button", { name: L.auth.register })).toBeNull();
    expect(screen.getAllByRole("button", { name: L.auth.signIn }).length).toBeGreaterThan(0);
  });

  it("gathers what does not fit under More", () => {
    const booking = (n: number) => ({
      slug: `form-${n}`,
      title: `Book a private session number ${n}`,
      description: null,
      ask_course: false,
      nav: true,
      home: false,
    });
    header({ commerce: { bookings: [booking(1), booking(2), booking(3)] } });

    expect(screen.queryByRole("link", { name: L.nav.contact })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: L.new.more }));
    expect(screen.getByRole("link", { name: L.nav.contact })).toHaveAttribute(
      "href",
      "/learn/noor/contact",
    );
  });

  it("gives a signed-in learner their courses, orders and the way out", async () => {
    const { spies } = header({ value: { learner: LEARNER } });
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /Mona/ }));

    expect(screen.getByRole("link", { name: L.nav.myLearning })).toHaveAttribute(
      "href",
      "/learn/noor/me",
    );
    expect(screen.getByRole("link", { name: L.nav.myOrders })).toHaveAttribute(
      "href",
      "/learn/noor/orders",
    );
    fireEvent.click(screen.getByRole("button", { name: L.auth.logout }));
    expect(spies.logout).toHaveBeenCalled();
  });
});

describe("the footer", () => {
  it("lists the policies, and the trainer's own links beside the pages", () => {
    renderInSite(<LearnFooter />, {
      site: { footer: { links: [{ label: "My book", href: "https://example.com/book" }] } },
      value: { look: "new" },
    });
    const footer = within(document.getElementById("site-footer") as HTMLElement);
    expect(footer.getByRole("link", { name: L.legal.refund.title })).toHaveAttribute(
      "href",
      "/learn/noor/legal/refund",
    );
    expect(footer.getByRole("link", { name: "My book" })).toHaveAttribute("target", "_blank");
  });
});
