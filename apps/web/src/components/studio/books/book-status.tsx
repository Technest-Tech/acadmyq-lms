"use client";

import { useTranslations } from "next-intl";
import type { ProductRow } from "@/lib/api";
import { StudioChip } from "../feedback";

/** On the site with a price and no way to pay it: nobody can get this book right now. */
export function isOffSale(book: Pick<ProductRow, "status" | "is_free" | "sells_online">): boolean {
  return book.status === "PUBLISHED" && !book.is_free && !book.sells_online;
}

export function BookStatusChip({
  book,
}: {
  book: Pick<ProductRow, "status" | "is_free" | "sells_online">;
}) {
  const t = useTranslations("books.filter");
  const tStudio = useTranslations("studio.books");
  const offSale = isOffSale(book);
  return (
    <StudioChip tone={offSale ? "wait" : book.status === "PUBLISHED" ? "ok" : "neutral"}>
      {offSale ? tStudio("offSale") : t(book.status)}
    </StudioChip>
  );
}
