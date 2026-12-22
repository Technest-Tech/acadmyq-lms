import type { ProductDetail, ProductFile, ProductRow } from "@/lib/api";

/** Fixtures for the book screens' own tests. Test-only; nothing in the app imports this. */

export function bookFixture(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: "b1",
    title: "Grammar workbook",
    slug: "grammar",
    status: "DRAFT",
    cover_image_path: null,
    price_minor: 25_000,
    currency: "EGP",
    is_free: false,
    checkout_enabled: true,
    sells_online: true,
    file_count: 2,
    preview_count: 1,
    owner_count: 0,
    published_at: null,
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

export const bookDetailFixture = (overrides: Partial<ProductDetail> = {}): ProductDetail => ({
  ...bookFixture(),
  description: "What it covers",
  ...overrides,
});

export function fileFixture(id: string, overrides: Partial<ProductFile> = {}): ProductFile {
  return {
    id,
    title: `File ${id}`,
    format: "PDF",
    size_bytes: 2_097_152,
    is_preview: false,
    position: 0,
    media_asset_id: `m-${id}`,
    external_url: null,
    original_filename: `${id}.pdf`,
    asset_status: "READY",
    url: `https://cdn.example/${id}.pdf`,
    ...overrides,
  };
}
