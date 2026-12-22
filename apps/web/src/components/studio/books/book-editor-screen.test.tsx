import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ProductDetail, type ProductFile } from "@/lib/api";
import enMessages from "../../../../messages/en.json";
import { filled, renderInStudio } from "../testing-ui";
import { StudioBookEditor } from "./book-editor-screen";
import { bookDetailFixture, fileFixture } from "./testing";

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
  getProduct: vi.fn(),
  updateProduct: vi.fn(),
  setProductStatus: vi.fn(),
  deleteProduct: vi.fn(),
  addProductFile: vi.fn(),
  updateProductFile: vi.fn(),
  deleteProductFile: vi.fn(),
  reorderProductFiles: vi.fn(),
  requestMediaUpload: vi.fn(),
  uploadFileToTarget: vi.fn(),
  confirmMediaUploaded: vi.fn(),
}));

import * as api from "@/lib/api";

const B = enMessages.studio.books;
const F = B.files;
const OLD = enMessages.books;
const CONTENT = enMessages.studio.courses.content;
const BAR = enMessages.studio.courses.bar;
const LEAVE = enMessages.studio.courses.leave;

let server: { product: ProductDetail; files: ProductFile[] };
function serve(
  product: Partial<ProductDetail> = {},
  files = [fileFixture("f1"), fileFixture("f2")],
) {
  server = { product: bookDetailFixture(product), files };
  vi.mocked(api.getProduct).mockImplementation(async () => structuredClone(server));
  vi.mocked(api.updateProduct).mockImplementation(async (_id, input) => {
    server.product = { ...server.product, ...(input as Partial<ProductDetail>) };
    return { ok: true, changed: [] };
  });
  vi.mocked(api.setProductStatus).mockImplementation(async (_id, status) => {
    server.product.status = status;
    return { ok: true, status };
  });
  vi.mocked(api.reorderProductFiles).mockImplementation(async (_id, ids) => {
    server.files = ids.map((id) => server.files.find((f) => f.id === id)!);
    return { ok: true, files: structuredClone(server.files) };
  });
  vi.mocked(api.deleteProductFile).mockImplementation(async (_id, id) => {
    server.files = server.files.filter((f) => f.id !== id);
    return { ok: true, files: structuredClone(server.files) };
  });
  vi.mocked(api.addProductFile).mockImplementation(async (_id, input) => {
    server.files = [
      ...server.files,
      fileFixture("new", { title: input.title, is_preview: input.is_preview }),
    ];
    return { fileId: "new", files: structuredClone(server.files) };
  });
}

async function open(permissions?: string[]) {
  const user = userEvent.setup();
  renderInStudio(<StudioBookEditor bookId="b1" />, permissions ? { permissions } : {});
  await screen.findByTestId("studio-book-editor");
  return user;
}
const bar = () => within(screen.getByTestId("save-bar"));
const fileNames = () =>
  within(screen.getByTestId("book-files"))
    .getAllByRole("link")
    .map((a) => a.textContent);

beforeEach(() => {
  vi.resetAllMocks();
  serve();
  vi.mocked(api.requestMediaUpload).mockResolvedValue({
    mediaAssetId: "a9",
    upload: { url: "https://s3.example", method: "PUT", headers: {} },
  } as never);
  vi.mocked(api.uploadFileToTarget).mockResolvedValue(undefined as never);
  vi.mocked(api.confirmMediaUploaded).mockResolvedValue({ status: "READY", size_bytes: 1 });
});

describe("the book's own fields", () => {
  it("saves the name, description and price together, and reads back what the server holds", async () => {
    const user = await open();
    const name = screen.getByLabelText(B.name);
    expect(bar().getByTestId("save-book")).toBeDisabled();
    await user.clear(name);
    await user.type(name, "Second edition");
    expect(bar().getByText(BAR.unsaved)).toBeInTheDocument();
    await user.click(bar().getByTestId("save-book"));

    expect(await bar().findByText(OLD.alerts.saved)).toBeInTheDocument();
    expect(api.updateProduct).toHaveBeenCalledWith("b1", {
      title: "Second edition",
      description: "What it covers",
      price_minor: 25_000,
      compare_at_minor: null,
    });
    expect(bar().getByTestId("save-book")).toBeDisabled();
  });

  it("saves a price before the discount, and says when the site would not show it", async () => {
    const user = await open();
    const P = enMessages.studio.courses.price;
    const before = screen.getByLabelText(new RegExp(P.beforeLabel.split(" (")[0]!));
    expect(before).toHaveValue(null);

    await user.type(before, "200");
    expect(screen.getByText(P.beforeTooLow)).toBeInTheDocument();
    await user.clear(before);
    await user.type(before, "400");
    expect(screen.getByText(P.beforeHint)).toBeInTheDocument();
    await user.click(bar().getByTestId("save-book"));
    expect(api.updateProduct).toHaveBeenCalledWith("b1", expect.objectContaining({ price_minor: 25_000, compare_at_minor: 40_000 }));
  });

  it("keeps what is typed while a save is on its way as unsaved", async () => {
    const user = await open();
    let finish = () => {};
    vi.mocked(api.updateProduct).mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ ok: true, changed: [] }))),
    );
    await user.type(screen.getByLabelText(B.name), " A");
    await user.click(bar().getByTestId("save-book"));
    await user.type(screen.getByLabelText(B.name), "B");
    await act(async () => finish());

    expect(screen.getByLabelText(B.name)).toHaveValue("Grammar workbook AB");
    await waitFor(() => expect(bar().getByTestId("save-book")).toBeEnabled());
  });

  it("asks before any link takes the page away from unsaved edits", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(B.name), "!");
    await user.click(screen.getByRole("button", { name: B.back }));
    expect(push).not.toHaveBeenCalled();
    expect(await screen.findByText(LEAVE.title)).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-action"));
    expect(push).toHaveBeenCalledWith("/lms/books");
  });

  it("stops a link elsewhere on the page, such as the sidebar's, and leaves other tabs alone", async () => {
    const user = await open();
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/lms/courses";
    const followed = vi.fn((e: Event) => e.preventDefault());
    link.addEventListener("click", followed);
    fireEvent.click(link);
    expect(followed).toHaveBeenCalledTimes(1);

    await user.type(screen.getByLabelText(B.name), "!");
    fireEvent.click(link);
    expect(followed).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(LEAVE.title)).toBeInTheDocument();
    fireEvent.click(link, { metaKey: true });
    expect(followed).toHaveBeenCalledTimes(2);
    link.remove();
  });
});

describe("publishing", () => {
  it("saves what is on screen first, and publishes nothing when that save fails", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(B.name), " 2");
    vi.mocked(api.updateProduct).mockRejectedValueOnce(new ApiError(500, "raw server words"));
    await user.click(bar().getByTestId("publish-book"));
    expect(await bar().findByText(OLD.alerts.failed)).toBeInTheDocument();
    expect(api.setProductStatus).not.toHaveBeenCalled();

    await user.click(bar().getByTestId("publish-book"));
    await waitFor(() => expect(api.setProductStatus).toHaveBeenCalledWith("b1", "PUBLISHED"));
    expect(await bar().findByText(OLD.alerts.published)).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: enMessages.studio.tools.openOnSite }),
    ).toHaveAttribute("href", "https://bright.acadmyq.com/b/grammar");
  });

  it("needs a file first, and says so", async () => {
    serve({ file_count: 0 }, []);
    await open();
    expect(bar().getByTestId("publish-book")).toBeDisabled();
    expect(bar().getByText(B.needsFile)).toBeInTheDocument();
  });

  it("asks before taking a book from the learners who have it", async () => {
    serve({ status: "PUBLISHED", owner_count: 2 });
    const user = await open();
    await user.click(bar().getByRole("button", { name: OLD.card.unpublish }));
    expect(api.setProductStatus).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog")).toHaveTextContent("2 learners have this book");
    await user.click(screen.getByTestId("confirm-action"));
    expect(api.setProductStatus).toHaveBeenCalledWith("b1", "DRAFT");
  });
});

describe("the files", () => {
  it("adds an uploaded file under the name taken from it, as a free sample", async () => {
    const user = await open();
    await user.click(screen.getByTestId("add-book-file"));
    expect(screen.getByTestId("save-book-file")).toBeDisabled();
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept*=".pdf"]')!;
    await user.upload(
      input,
      new File(["x"], "chapter_one-sample.pdf", { type: "application/pdf" }),
    );

    await waitFor(() => expect(screen.getByLabelText(F.name)).toHaveValue("chapter one sample"));
    await user.click(screen.getByRole("switch", { name: OLD.files.markPreview }));
    await waitFor(() => expect(screen.getByTestId("save-book-file")).toBeEnabled());
    await user.click(screen.getByTestId("save-book-file"));

    expect(api.addProductFile).toHaveBeenCalledWith("b1", {
      title: "chapter one sample",
      is_preview: true,
      media_asset_id: "a9",
    });
    await waitFor(() => expect(fileNames()).toEqual(["File f1", "File f2", "chapter one sample"]));
  });

  it("moves a file with a button, stores the whole order and keeps the focus", async () => {
    const user = await open();
    await user.click(
      screen.getByRole("button", { name: filled(CONTENT.moveDown, { title: "File f1" }) }),
    );
    await waitFor(() => expect(fileNames()).toEqual(["File f2", "File f1"]));
    expect(api.reorderProductFiles).toHaveBeenCalledWith("b1", ["f2", "f1"]);
    // Its "down" is off at the end of the list: the focus goes to the button that is left.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: filled(CONTENT.moveUp, { title: "File f1" }) }),
      ).toHaveFocus(),
    );
  });

  it("asks before deleting a file, and says a refusal in this language", async () => {
    const user = await open();
    vi.mocked(api.deleteProductFile).mockRejectedValueOnce(
      new ApiError(422, "raw words", { code: "last_file_published" }),
    );
    await user.click(
      screen.getByRole("button", { name: filled(CONTENT.deleteNamed, { title: "File f1" }) }),
    );
    expect(api.deleteProductFile).not.toHaveBeenCalled();
    await user.click(await screen.findByTestId("confirm-action"));
    expect(await within(screen.getByRole("dialog")).findByText(B.lastFile)).toBeInTheDocument();

    await user.click(screen.getByTestId("confirm-action"));
    await waitFor(() => expect(fileNames()).toEqual(["File f2"]));
  });

  it("does not offer to delete the only file of a published book", async () => {
    serve({ status: "PUBLISHED" }, [fileFixture("f1")]);
    await open();
    expect(
      screen.getByRole("button", { name: filled(CONTENT.deleteNamed, { title: "File f1" }) }),
    ).toBeDisabled();
    expect(screen.getByTestId("book-last-file")).toHaveTextContent(F.removeLast);
  });
});

describe("reading and missing books", () => {
  it("shows a reader the book with nothing to press", async () => {
    await open(["course.read"]);
    expect(screen.getByLabelText(B.name)).toBeDisabled();
    expect(screen.queryByTestId("save-bar")).toBeNull();
    expect(screen.queryByTestId("add-book-file")).toBeNull();
  });

  it("tells a missing book from a lost connection", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getProduct).mockRejectedValueOnce(new Error("offline"));
    const lost = renderInStudio(<StudioBookEditor bookId="b1" />);
    await user.click(within(await screen.findByTestId("book-failed")).getByRole("button"));
    await screen.findByTestId("studio-book-editor");
    lost.unmount();

    vi.mocked(api.getProduct).mockRejectedValueOnce(new ApiError(404, "gone"));
    renderInStudio(<StudioBookEditor bookId="b1" />);
    expect(await screen.findByText(B.notFound)).toBeInTheDocument();
  });
});
