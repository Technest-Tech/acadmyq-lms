import { act, cleanup, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLearnLook } from "@/components/learn/context";
import { LearnFooter, LearnHeader } from "@/components/learn/new/chrome";
import {
  SiteFooter,
  SiteHeader,
  SiteWhatsappButton,
  useRequestCodeHref,
  whatsappHref,
} from "@/components/learn/site-chrome";
import { LEARN_NOTIFICATIONS_READ_EVENT } from "@/lib/learn-api";
import { describeBothLooks, renderInSite } from "@/test/learn-site";
import enMessages from "../../../messages/en.json";

const notifications = vi.hoisted(() => ({ learnNotifications: vi.fn() }));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...notifications,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/learn/noor",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ academy: "noor" }),
  useSearchParams: () => new URLSearchParams(),
}));

/**
 * The chrome every LMS client shares (docs/lms/09). Two contracts are load-bearing here:
 *
 *  - the floating WhatsApp button is "the client's number or nothing" — a blank number must not
 *    leave a dead link on a page students visit;
 *  - the footer never advertises what the client HASN'T configured. A public page that says
 *    "contact details haven't been added yet" tells every visitor the shop is unfinished.
 */

/** The site's header and footer, in the look the test is running for. */
const Header = () => (useLearnLook() === "new" ? <LearnHeader /> : <SiteHeader />);
const Footer = () => (useLearnLook() === "new" ? <LearnFooter /> : <SiteFooter />);

function renderButton(whatsapp: string) {
  renderInSite(<SiteWhatsappButton />, { site: { contact: { whatsapp } } });
}

/** Surfaces the hook's result as text, so the assertions read as the href they produce. */
function RequestCodeProbe({ course }: { course?: string }) {
  return <span data-testid="href">{useRequestCodeHref(course)}</span>;
}

function requestCodeHref(whatsapp: string, course?: string): string {
  renderInSite(<RequestCodeProbe course={course} />, {
    site: { contact: { whatsapp } },
  });
  return screen.getByTestId("href").textContent ?? "";
}

describe("SiteWhatsappButton", () => {
  it("links to wa.me with the number's digits and a prefilled message", () => {
    renderButton("+20 100 123 4567");

    const link = screen.getByRole("link", {
      name: enMessages.learn.whatsapp.float,
    });
    expect(link).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/201001234567?text="),
    );
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toContain(
      "Noor",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders nothing when the client left the number blank", () => {
    renderButton("");

    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders nothing when the number carries no digits", () => {
    renderButton("call us");

    expect(screen.queryByRole("link")).toBeNull();
  });

  it("omits the text param when no message is passed", () => {
    expect(whatsappHref("+20 100 123 4567")).toBe("https://wa.me/201001234567");
  });
});

describe("useRequestCodeHref", () => {
  it("asks on WhatsApp, naming the course", () => {
    const href = decodeURIComponent(
      requestCodeHref("+20 100 123 4567", "Tajweed — Level 1"),
    );

    expect(href).toContain("https://wa.me/201001234567?text=");
    expect(href).toContain("Tajweed — Level 1");
    expect(href).toContain("Noor");
  });

  it("falls back to the contact page when no number is saved", () => {
    expect(requestCodeHref("", "Tajweed — Level 1")).toBe(
      "/learn/noor/contact",
    );
  });

  it("falls back to the contact page when the number carries no digits", () => {
    expect(requestCodeHref("call us", "Tajweed — Level 1")).toBe(
      "/learn/noor/contact",
    );
  });

  it("uses the generic message when no course is named", () => {
    const href = decodeURIComponent(requestCodeHref("+20 100 123 4567"));

    expect(href).toContain("https://wa.me/201001234567?text=");
    expect(href).toContain("I have a question about your courses");
  });
});

describeBothLooks("the footer", () => {
  it("lists only the contact channels the client filled in", () => {
    renderInSite(<Footer />, {
      site: { contact: { email: "hello@noor.test", phone: "", whatsapp: "" } },
    });

    expect(screen.getByText("hello@noor.test")).toBeInTheDocument();
    expect(screen.queryByText(/haven't been added/i)).toBeNull();
  });

  it("says nothing about missing contact details when none are configured", () => {
    renderInSite(<Footer />);

    // The whole column disappears rather than announcing the gap to every visitor.
    expect(screen.queryByText(/haven't been added/i)).toBeNull();
    expect(
      screen.queryByRole("heading", { name: enMessages.learn.footer.contact }),
    ).toBeNull();
  });

  it("credits the platform with a real link", () => {
    renderInSite(<Footer />);

    expect(screen.getByRole("link", { name: "Acadmyq" })).toHaveAttribute(
      "href",
      "https://acadmyq.com",
    );
  });

  it("only promises payment confirmation when checkout is actually open", () => {
    renderInSite(<Footer />, { commerce: { checkout: true, paid: true } });
    expect(screen.getByText(/Payments are confirmed by Noor/)).toBeInTheDocument();
  });

  it("omits the payment note on a site that sells nothing online", () => {
    renderInSite(<Footer />);
    expect(screen.queryByText(/Payments are confirmed/)).toBeNull();
  });

  it("promises a certificate only while the trainer gives them", () => {
    const words = (key: "description" | "descriptionWithoutCertificates") =>
      enMessages.learn.footer[key].replace("{name}", "Noor");
    renderInSite(<Footer />);
    expect(screen.getByText(words("description"))).toBeInTheDocument();
    cleanup();
    renderInSite(<Footer />, { commerce: { certificates: false } });
    expect(screen.getByText(words("descriptionWithoutCertificates"))).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/certificate/i);
  });

  // The Blog link (docs/lms/12) turns on the published-post count that rides the site document, so
  // a client who never wrote an article never shows a link to an empty page.
  it("links the blog only once a post is published", () => {
    renderInSite(<Footer />, {
      value: { stats: { courses: 0, lessons: 0, learners: 0, certificates: 0, posts: 2 } },
    });
    expect(screen.getByRole("link", { name: enMessages.learn.nav.blog })).toHaveAttribute(
      "href",
      "/learn/noor/blog",
    );
  });

  it("hides the blog link from a client with no published posts", () => {
    renderInSite(<Footer />);
    expect(screen.queryByRole("link", { name: enMessages.learn.nav.blog })).toBeNull();
  });
});

describeBothLooks("an order that moved", () => {
  const LEARNER = { id: "l1", full_name: "Mona Ahmed", email: "mona@example.com", phone: null };
  const NEW = enMessages.learn.orders.noticesTitle;

  it("is marked on the account button before the menu is opened, and clears once read", async () => {
    notifications.learnNotifications.mockResolvedValue({ notifications: [], unread: 2 });
    renderInSite(<Header />, { value: { learner: LEARNER } });

    expect(await screen.findByRole("button", { name: new RegExp(NEW) })).toBeInTheDocument();

    // "My orders" fires this once the notices were shown and marked read.
    act(() => void window.dispatchEvent(new Event(LEARN_NOTIFICATIONS_READ_EVENT)));
    expect(screen.queryByText(NEW)).not.toBeInTheDocument();
  });

  it("marks nothing when there is no news", async () => {
    notifications.learnNotifications.mockResolvedValue({ notifications: [], unread: 0 });
    renderInSite(<Header />, { value: { learner: LEARNER } });

    await vi.waitFor(() => expect(notifications.learnNotifications).toHaveBeenCalled());
    expect(screen.queryByText(NEW)).not.toBeInTheDocument();
  });
});
