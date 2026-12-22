"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCopyLink } from "@/components/courses/course-link";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "./button";

/** Copies the public address of `title`, and says so for a moment. An icon in a row, a button on a page. */
export function StudioCopyLink({
  url,
  title,
  block = false,
}: {
  url: string;
  title: string;
  block?: boolean;
}) {
  const t = useTranslations("studio.tools");
  const { copied, copy } = useCopyLink(url);
  const icon = copied ? Check : Copy;
  return (
    <>
      {block ? (
        <StudioButton icon={icon} block onClick={copy}>
          {copied ? t("copied") : t("copyLinkShort")}
        </StudioButton>
      ) : (
        <StudioIconButton
          icon={icon}
          label={copied ? t("copied") : t("copyLink", { title })}
          onClick={copy}
          className={cn(copied && "text-studio-ok hover:text-studio-ok")}
        />
      )}
      {/* A copied link is said, not only drawn. */}
      <span role="status" className="sr-only">
        {copied ? t("copied") : ""}
      </span>
    </>
  );
}
