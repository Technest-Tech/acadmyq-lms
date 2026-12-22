import type { Metadata } from "next";
import { fetchLearnProduct } from "@/lib/learn-server";
import { itemMetadata } from "@/lib/learn-share";
import { BookScreen } from "./book-screen";

/** A book's sales page (docs/lms/11). The server half gives the shared link its own card, as the
 *  course page does (`c/[slug]/page.tsx`). */

type Props = { params: Promise<{ academy: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { academy, slug } = await params;
  const book = await fetchLearnProduct(academy, slug);

  return itemMetadata(academy, `/b/${slug}`, book && {
    title: book.title,
    description: book.description,
    image: book.share_image_url,
  });
}

export default function BookPage() {
  return <BookScreen />;
}
