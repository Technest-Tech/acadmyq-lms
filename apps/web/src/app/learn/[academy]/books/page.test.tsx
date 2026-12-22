import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnApiError, type LearnProductCard, type LearnProductFile } from "@/lib/learn-api";
import { describeBothLooks, renderInSite, type LearnFixture } from "@/test/learn-site";
import arMessages from "../../../../../messages/ar.json";
import { BookScreen } from "../b/[slug]/book-screen";
import BooksPage from "./page";

/** The bookshop and a book's page: what is listed, and the one door this visitor has. */

const api = vi.hoisted(() => ({
  learnProducts: vi.fn(),
  learnProduct: vi.fn(),
  learnProductAccess: vi.fn(),
  learnClaimProduct: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ academy: "noor", slug: "rules" }),
  usePathname: () => "/learn/noor/b/rules",
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));

const T = arMessages.learn;
const B = T.books;
const LEARNER = { id: "l1", full_name: "منى أحمد", email: "mona@example.com", phone: null };

const book = (n: number, patch: Partial<LearnProductCard> = {}): LearnProductCard => ({
  id: `b-${n}`,
  title: `كتاب رقم ${n}`,
  slug: `book-${n}`,
  cover_image_path: null,
  file_count: 1,
  preview_count: 0,
  owner_count: 0,
  price_minor: 10000,
  currency: "EGP",
  is_free: false,
  checkout_enabled: true,
  sells_online: true,
  published_at: null,
  updated_at: null,
  ...patch,
});

const file = (n: number, patch: Partial<LearnProductFile> = {}): LearnProductFile => ({
  id: `f-${n}`,
  title: `ملف رقم ${n}`,
  format: "PDF",
  size_bytes: 3 * 1048576,
  is_preview: false,
  url: null,
  ...patch,
});

const detail = (patch: Partial<LearnProductCard> = {}, files = [file(1)]) => ({
  product: { ...book(1, { title: "أحكام التلاوة", ...patch }), description: "شرح", owner_count: 0 },
  files,
});

const open = (page: "books" | "book", fixture: LearnFixture = {}) =>
  renderInSite(page === "books" ? <BooksPage /> : <BookScreen />, {
    locale: "ar",
    ...fixture,
    value: { learner: LEARNER, ...fixture.value },
  });

const button = (name: string) => screen.findByRole("button", { name });

beforeEach(() => {
  push.mockReset();
  for (const fn of Object.values(api)) fn.mockReset();
  api.learnProductAccess.mockResolvedValue({ owned: false, files: [] });
});

describeBothLooks("the bookshop", () => {
  const shelf = [1, 2, 3, 4, 5].map((n) => book(n, { is_free: n === 1 }));

  it("lists every book, and narrows by name and by price", async () => {
    api.learnProducts.mockResolvedValue({ products: shelf });
    open("books");
    expect(await screen.findAllByRole("link", { name: /كتاب رقم/ })).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: B.filterPaid }));
    expect(screen.getAllByRole("link", { name: /كتاب رقم/ })).toHaveLength(4);
    fireEvent.change(screen.getByRole("textbox", { name: B.search }), { target: { value: "3" } });
    expect(screen.getByRole("link", { name: /كتاب رقم 3/ })).toHaveAttribute(
      "href",
      "/learn/noor/b/book-3",
    );
    expect(screen.getAllByRole("link", { name: /كتاب رقم/ })).toHaveLength(1);

    fireEvent.change(screen.getByRole("textbox", { name: B.search }), { target: { value: "zz" } });
    expect(screen.getByText(B.noResults)).toBeInTheDocument();
  });

  it("says the shelf is empty", async () => {
    api.learnProducts.mockResolvedValue({ products: [] });
    open("books");
    expect(await screen.findByText(B.empty)).toBeInTheDocument();
  });
});

describeBothLooks("a book's page", () => {
  it("sells it: the price, the button, and a locked file still named", async () => {
    api.learnProduct.mockResolvedValue(detail());
    open("book");
    fireEvent.click(await button(B.buy));
    expect(push).toHaveBeenCalledWith("/learn/noor/checkout/book/rules");
    expect(screen.getByText("ملف رقم 1")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /ملف رقم 1/ })).not.toBeInTheDocument();
  });

  it("asks a visitor for an account before the checkout", async () => {
    api.learnProduct.mockResolvedValue(detail());
    const openAuth = vi.fn();
    open("book", { value: { learner: null, openAuth } });
    fireEvent.click(await button(B.buy));
    expect(openAuth).toHaveBeenCalledWith("register");
    expect(push).not.toHaveBeenCalled();
  });

  it("gives a free book on the spot, and opens its files", async () => {
    api.learnProduct.mockResolvedValue(detail({ is_free: true, price_minor: 0 }));
    api.learnClaimProduct.mockResolvedValue({ ok: true });
    open("book");
    const get = await button(B.getFree);
    api.learnProductAccess.mockResolvedValue({
      owned: true,
      files: [file(1, { url: "https://files.test/1.pdf" })],
    });
    fireEvent.click(get);
    expect(await screen.findByText(B.youOwnIt)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ملف رقم 1/ })).toHaveAttribute(
      "href",
      "https://files.test/1.pdf",
    );
  });

  it("opens the free sample to anyone", async () => {
    api.learnProduct.mockResolvedValue(
      detail({}, [file(1, { is_preview: true, url: "https://files.test/s.pdf" }), file(2)]),
    );
    open("book", { value: { learner: null } });
    const links = await screen.findAllByRole("link", { name: new RegExp(B.readSample) });
    for (const link of links) expect(link).toHaveAttribute("href", "https://files.test/s.pdf");
  });

  it("sends to the contact page when the book cannot be paid for", async () => {
    api.learnProduct.mockResolvedValue(detail({ sells_online: false }));
    open("book", { site: { pages: { contact: true } } });
    expect(await screen.findByText(B.notSold)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: B.contactUs })).toHaveAttribute(
      "href",
      "/learn/noor/contact",
    );
    expect(screen.queryByRole("button", { name: B.buy })).not.toBeInTheDocument();
  });

  it("hands out nothing new on a lapsed site, free or not", async () => {
    api.learnProduct.mockResolvedValue(detail({ is_free: true }));
    open("book", { value: { lapsed: true } });
    expect(await screen.findByText(T.errors.siteLapsed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: B.getFree })).not.toBeInTheDocument();
  });

  it("says a book is not there", async () => {
    api.learnProduct.mockRejectedValue(new LearnApiError(404, "x"));
    open("book");
    expect(await screen.findByText(B.notFound)).toBeInTheDocument();
  });
});

describe("books, what the new look adds", () => {
  const NEW = { look: "new" as const };

  it("does not call a dropped connection an empty shelf, or a missing book", async () => {
    api.learnProducts.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.learnProducts.mockResolvedValue({ products: [book(1)] });
    open("books", { value: NEW });
    fireEvent.click(await button(T.new.retry));
    expect(await screen.findByRole("link", { name: /كتاب رقم 1/ })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    api.learnProduct.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.learnProduct.mockResolvedValue(detail());
    open("book", { value: NEW });
    fireEvent.click(await button(T.new.retry));
    expect(await button(B.buy)).toBeInTheDocument();
  });

  it("offers nothing to buy until it is known whether they have it", async () => {
    api.learnProduct.mockResolvedValue(detail());
    api.learnProductAccess.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    open("book", { value: NEW });
    expect(await screen.findByText(T.new.book.accessFailed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: B.buy })).not.toBeInTheDocument();
    fireEvent.click(await button(T.new.retry));
    expect(await button(B.buy)).toBeInTheDocument();
  });

  it("lets someone who already has it sign in, a lapsed site included", async () => {
    api.learnProduct.mockResolvedValue(detail());
    const openAuth = vi.fn();
    open("book", { value: { ...NEW, learner: null, lapsed: true, openAuth } });
    fireEvent.click(await button(T.new.book.haveIt));
    await waitFor(() => expect(openAuth).toHaveBeenCalledWith("login"));
  });
});
