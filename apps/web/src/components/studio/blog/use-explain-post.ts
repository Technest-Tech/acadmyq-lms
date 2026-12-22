"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { ApiError } from "@/lib/api";

/** Why a change to a post was refused, in this workspace's own language. */
export function useExplainPost(): (error: unknown) => string {
  const t = useTranslations("studio.blog");
  const tBlog = useTranslations("blog.alerts");
  return useCallback(
    (error) => {
      const errors =
        error instanceof ApiError
          ? (error.body as { errors?: Record<string, string[] | undefined> } | undefined)?.errors
          : undefined;
      // The only rule about a status: nothing written, nothing to publish.
      if (errors?.status !== undefined) return t("needsBody");
      if (errors?.content_html !== undefined) {
        return t(
          /needs some content/.test(errors.content_html[0] ?? "") ? "liveNeedsBody" : "tooLong",
        );
      }
      return tBlog("failed");
    },
    [t, tBlog],
  );
}
