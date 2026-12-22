import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductRow } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "@/components/studio/testing";
import { bookFixture } from "@/components/studio/books/testing";
import { BooksScreen } from "./screen";
import { BookEditorScreen } from "./[id]/screen";

const notFound = vi.fn(() => {
  throw new Error("NOT_FOUND");
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  notFound: () => notFound(),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listProducts: vi.fn(),
  getProductSummary: vi.fn(),
  getProduct: vi.fn(),
}));

import * as api from "@/lib/api";

const show = (ui: React.ReactNode, capabilities: string[]) =>
  render(
    withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities }), ui),
  );

beforeEach(() => {
  vi.clearAllMocks();
  const rows: ProductRow[] = [bookFixture()];
  vi.mocked(api.listProducts).mockResolvedValue({ rows, total: 1 } as Awaited<
    ReturnType<typeof api.listProducts>
  >);
  vi.mocked(api.getProductSummary).mockRejectedValue(new Error("none"));
  vi.mocked(api.getProduct).mockReturnValue(new Promise(() => {}));
});

describe("who gets which bookshelf", () => {
  it("gives a course platform the studio's", async () => {
    show(<BooksScreen />, STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-books-table")).toBeInTheDocument();
  });

  it("leaves a school its own page, and has no book page for it", async () => {
    show(<BooksScreen />, ["lms"]);
    expect(await screen.findByRole("article")).toHaveTextContent("Grammar workbook");
    expect(screen.queryByTestId("studio-books")).toBeNull();

    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => show(<BookEditorScreen bookId="b1" />, ["lms"])).toThrow("NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
    quiet.mockRestore();
  });
});
