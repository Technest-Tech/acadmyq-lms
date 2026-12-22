"use client";

import { notFound } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { isStudioAccount } from "@/components/studio/account";
import { StudioBookEditor } from "@/components/studio/books/book-editor-screen";

/** One book. Only the studio gives a book a page: a school edits it in a window over its list. */
export function BookEditorScreen({ bookId }: { bookId: string }) {
  const { session } = useAuth();
  if (!isStudioAccount(session)) notFound();

  return <StudioBookEditor bookId={bookId} />;
}
