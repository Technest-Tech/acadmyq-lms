import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ProductRow, type ProductSummary } from "@/lib/api";
import enMessages from "../../../../messages/en.json";
import { TRAINER_PERMISSIONS } from "../testing";
import { filled, renderInStudio } from "../testing-ui";
import { StudioBooksScreen } from "./books-screen";
import { bookFixture } from "./testing";

const push = vi.fn();
const router = { push: (href: string) => push(href) };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listProducts: vi.fn(),
  getProductSummary: vi.fn(),
  createProduct: vi.fn(),
  deleteProduct: vi.fn(),
  setProductStatus: vi.fn(),
}));

import * as api from "@/lib/api";

const B = enMessages.studio.books;
const T = enMessages.studio.tools;
const OLD = enMessages.books;
const MENU = enMessages.studio.courses.menu;

function serve(rows: ProductRow[], summary: Partial<ProductSummary> = {}) {
  vi.mocked(api.listProducts).mockImplementation(async (query) => {
    const status = (query?.filter as { status?: string } | undefined)?.status;
    const found = rows.filter(
      (r) =>
        (status === undefined || r.status === status) &&
        r.title.toLowerCase().includes((query?.search ?? "").toLowerCase()),
    );
    return { rows: found, total: found.length } as Awaited<ReturnType<typeof api.listProducts>>;
  });
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  vi.mocked(api.getProductSummary).mockResolvedValue({
    total: rows.length,
    draft: count("DRAFT"),
    published: count("PUBLISHED"),
    archived: count("ARCHIVED"),
    owners: 0,
    currency: "EGP",
    accepts_payments: true,
    ...summary,
  });
}

const LIVE = bookFixture({
  id: "live",
  title: "Live book",
  slug: "live",
  status: "PUBLISHED",
  owner_count: 3,
});
const EMPTY = bookFixture({
  id: "bare",
  title: "Bare book",
  file_count: 0,
  preview_count: 0,
  price_minor: 0,
  is_free: true,
});

const table = async () => within(await screen.findByTestId("studio-books-table"));
async function menuOf(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click((await table()).getByRole("button", { name: filled(MENU, { title }) }));
  return within(await screen.findByRole("menu"));
}

beforeEach(() => {
  vi.clearAllMocks();
  serve([LIVE, EMPTY]);
  vi.mocked(api.setProductStatus).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  vi.mocked(api.deleteProduct).mockResolvedValue({ ok: true });
});

describe("the studio's bookshelf", () => {
  it("shows what is in each book, its price, its owners and whether it is on sale", async () => {
    renderInStudio(<StudioBooksScreen />);
    const rows = (await table()).getAllByRole("row").slice(1);

    expect(rows[0]).toHaveTextContent("Live book");
    expect(rows[0]).toHaveTextContent(B.hasSample);
    expect(rows[0]).toHaveTextContent("EGP 250");
    expect(rows[0]).toHaveTextContent(OLD.filter.PUBLISHED);
    expect(within(rows[0]!).getByRole("link", { name: "Live book" })).toHaveAttribute(
      "href",
      "/lms/books/live",
    );
    expect(rows[1]).toHaveTextContent(OLD.price.free);
    // The same rows as cards, for a phone.
    expect(within(screen.getByTestId("studio-books-cards")).getAllByRole("listitem")).toHaveLength(
      2,
    );
    expect(screen.queryByTestId("studio-books-unpayable")).toBeNull();
  });

  it("copies a published book's address on the trainer's own site", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioBooksScreen />);
    await user.click(
      (await table()).getByRole("button", { name: filled(T.copyLink, { title: "Live book" }) }),
    );

    expect(await navigator.clipboard.readText()).toBe("https://bright.acadmyq.com/b/live");
    expect(
      (await table()).queryByRole("button", { name: filled(T.copyLink, { title: "Bare book" }) }),
    ).toBeNull();
  });

  it("does not call a priced book nobody can pay for simply published", async () => {
    serve([{ ...LIVE, sells_online: false }], { accepts_payments: false });
    renderInStudio(<StudioBooksScreen />);

    expect((await table()).getByText(B.offSale)).toBeInTheDocument();
    const note = await screen.findByTestId("studio-books-unpayable");
    expect(within(note).getByRole("link")).toHaveAttribute("href", "/lms/payments");
  });

  it("does not offer to publish a book with nothing to download", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioBooksScreen />);
    const menu = await menuOf(user, "Bare book");

    expect(menu.getByRole("menuitem", { name: B.publishBlocked })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("asks before hiding a book its learners would no longer download", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn();
    renderInStudio(<StudioBooksScreen />, { data: { refresh } });
    await user.click(
      (await menuOf(user, "Live book")).getByRole("menuitem", { name: OLD.card.archive }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("3 learners have this book");
    expect(api.setProductStatus).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: B.hide }));
    expect(api.setProductStatus).toHaveBeenCalledWith("live", "ARCHIVED");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(await screen.findByTestId("studio-books-alert")).toHaveTextContent(OLD.alerts.archived);
  });

  it("opens a new book on its own page, and keeps what was typed when it is refused", async () => {
    const user = userEvent.setup();
    serve([]);
    vi.mocked(api.createProduct).mockRejectedValueOnce(new ApiError(500, "SQLSTATE raw words"));
    renderInStudio(<StudioBooksScreen />);
    await screen.findByText(B.empty);
    await user.click(screen.getByTestId("studio-create-book"));
    await user.type(await screen.findByLabelText(B.name), "Tafsir notes");
    await user.click(screen.getByTestId("create-book"));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(OLD.alerts.failed)).toBeInTheDocument();
    expect(screen.queryByText(/SQLSTATE/)).toBeNull();
    expect(screen.getByLabelText(B.name)).toHaveValue("Tafsir notes");

    vi.mocked(api.createProduct).mockResolvedValueOnce({ productId: "new" });
    await user.click(screen.getByTestId("create-book"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/lms/books/new"));
    expect(api.createProduct).toHaveBeenLastCalledWith({
      title: "Tafsir notes",
      price_minor: 0,
      cover_media_asset_id: null,
    });
  });

  it("does not close the new-book window over what was typed without asking", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioBooksScreen />);
    await table();
    await user.click(screen.getByTestId("studio-create-book"));
    await user.type(await screen.findByLabelText(B.name), "Draft name");
    await user.keyboard("{Escape}");

    expect(screen.getByTestId("unsaved-note")).toHaveTextContent(T.unsaved.note);
    await user.click(screen.getByTestId("unsaved-keep"));
    expect(screen.getByLabelText(B.name)).toHaveValue("Draft name");
    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("unsaved-discard"));
    await waitFor(() => expect(screen.queryByLabelText(B.name)).toBeNull());
  });

  it("says a failed load is a failure, not an empty shelf, and tries again", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listProducts).mockRejectedValueOnce(new Error("down"));
    renderInStudio(<StudioBooksScreen />);

    const failed = await screen.findByTestId("studio-books-failed");
    expect(screen.queryByText(B.empty)).toBeNull();
    await user.click(within(failed).getByRole("button"));
    expect((await table()).getByText("Live book")).toBeInTheDocument();
  });

  it("offers the whole shelf when a search finds nothing", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioBooksScreen />);
    await table();
    await user.type(screen.getByRole("searchbox"), "zzz");
    await screen.findByText(T.noMatch);
    await user.click(screen.getByRole("button", { name: T.showAll }));
    expect((await table()).getByText("Live book")).toBeInTheDocument();
  });

  it("lets a reader look without changing, and asks the server nothing for someone without the permission", async () => {
    const reader = renderInStudio(<StudioBooksScreen />, { permissions: ["course.read"] });
    await table();
    expect(screen.queryByTestId("studio-create-book")).toBeNull();
    expect(
      (await table()).queryByRole("button", { name: filled(MENU, { title: "Bare book" }) }),
    ).toBeNull();
    reader.unmount();

    vi.clearAllMocks();
    renderInStudio(<StudioBooksScreen />, {
      permissions: TRAINER_PERMISSIONS.filter((p) => p !== "course.read"),
    });
    expect(screen.getByText(OLD.noAccess)).toBeInTheDocument();
    expect(api.listProducts).not.toHaveBeenCalled();
  });
});
