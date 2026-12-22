import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeBothLooks, renderInSite, type LearnFixture } from "@/test/learn-site";
import arMessages from "../../../../../messages/ar.json";
import LegalPage from "../legal/[doc]/page";
import ContactPage from "./page";

/** The contact page and the policies: only what the trainer filled in, and never an empty setting. */

const api = vi.hoisted(() => ({ learnCatalog: vi.fn() }));
vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ academy: "noor", doc: "refund" }),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const T = arMessages.learn;
const show = (fixture: LearnFixture = {}) =>
  renderInSite(<ContactPage />, {
    locale: "ar",
    ...fixture,
    site: { pages: { contact: true }, ...fixture.site },
  });

beforeEach(() => {
  api.learnCatalog.mockReset();
  api.learnCatalog.mockResolvedValue({
    courses: [{ id: "c1", slug: "tajweed", title: "التجويد" }],
  });
});

describeBothLooks("the contact page", () => {
  it("shows the ways in that exist, each one a link that works", async () => {
    show({ site: { contact: { phone: "+20 100 123 4567", email: "hello@noor.test" } } });
    expect(screen.getByRole("link", { name: /\+20 100 123 4567/ })).toHaveAttribute(
      "href",
      "tel:+201001234567",
    );
    expect(screen.getByRole("link", { name: /hello@noor\.test/ })).toHaveAttribute(
      "href",
      "mailto:hello@noor.test",
    );
    expect(screen.queryByText(T.contact.address)).not.toBeInTheDocument();
    expect(await screen.findByText("التجويد")).toBeInTheDocument();
  });

  it("writes the message about the course that was picked", async () => {
    show({ site: { contact: { whatsapp: "+201001234567" } } });
    await screen.findByText("التجويد");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "tajweed" } });
    const link = screen.getByRole("link", { name: T.contact.askOnWhatsapp });
    expect(decodeURIComponent(link.getAttribute("href")!)).toContain("التجويد");
  });

  it("leads to the courses when there is nothing to show, and offers no code nobody has", async () => {
    show();
    expect(screen.getByText(T.contact.fallbackTitle)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: T.catalog.browse })).toHaveAttribute(
      "href",
      "/learn/noor/courses",
    );
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: T.redeem.cta })).not.toBeInTheDocument();
  });

  it("is not there when the trainer switched it off", () => {
    expect(() => show({ site: { pages: { contact: false } } })).toThrow("NOT_FOUND");
  });
});

describeBothLooks("a policy page", () => {
  it("shows the trainer's own words, and who answers for them", () => {
    renderInSite(<LegalPage />, {
      locale: "ar",
      site: { legal: { refund: "نعيد المبلغ خلال أسبوع.", business_name: "أكاديمية نور" } },
    });
    expect(screen.getByRole("heading", { level: 1, name: T.legal.refund.title })).toBeVisible();
    expect(screen.getByText("نعيد المبلغ خلال أسبوع.")).toBeInTheDocument();
    expect(screen.getByText(/^أكاديمية نور هو بائع/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: T.legal.terms.title })).toHaveAttribute(
      "href",
      "/learn/noor/legal/terms",
    );
  });

  it("has a standard policy when none was written", () => {
    renderInSite(<LegalPage />, { locale: "ar" });
    expect(screen.getByText(/14 يوماً من الشراء/)).toBeInTheDocument();
  });
});

describe("the contact page in the new look", () => {
  it("speaks of codes only where the trainer hands them out", async () => {
    show({ value: { look: "new" } });
    expect(screen.queryByText(/رمز الوصول/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument());
  });
});
