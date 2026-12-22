"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import type { Explain } from "@/components/courses/use-books";
import { ApiError } from "@/lib/api";
import { useStudioData } from "../studio-data";

/** The address of a page on the trainer's site, or null while the site has no address. */
export function useSitePage(): (path: string) => string | null {
  const { dashboard } = useStudioData();
  const site = dashboard?.site.url ?? null;
  return useCallback(
    (path) => (site === null ? null : `${site.replace(/\/+$/, "")}${path}`),
    [site],
  );
}

/** Why a change to a book was refused, in this workspace's own language. */
export function useExplainBook(): Explain {
  const t = useTranslations("studio.books");
  const tBooks = useTranslations("books.alerts");
  return useCallback(
    (error) => {
      const body =
        error instanceof ApiError
          ? (error.body as { code?: string; errors?: Record<string, unknown> } | undefined)
          : undefined;
      if (body?.code === "last_file_published") return t("lastFile");
      // The only rule about a status: nothing to deliver, nothing to publish.
      if (body?.errors?.status !== undefined) return t("needsFile");
      return tBooks("failed");
    },
    [t, tBooks],
  );
}
