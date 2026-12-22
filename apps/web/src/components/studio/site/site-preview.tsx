"use client";

import { Check, Copy, ExternalLink, Globe, MonitorSmartphone } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { shareableUrl, useCopyLink } from "@/components/courses/course-link";
import { PreviewPane, PreviewToolbar, type PreviewDevice } from "@/components/courses/site-builder";
import { previewPages } from "@/components/courses/use-site-editor";
import { splitHeadline } from "@/components/learn/new/headline";
import { newLookVars } from "@/components/learn/new/theme";
import type { LearnSiteContent } from "@/lib/learn-api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioPanel } from "../panel";

const pictureUrl = (url: string | undefined) => (/^https?:\/\//i.test((url ?? "").trim()) ? (url ?? "").trim() : null);

/**
 * The top of the trainer's site in small, as they type it: their name, logo, colour, words and
 * picture, on the ground their banner style gives it (LearnHero in components/learn/new). What is
 * empty shows the ready text the site itself shows there. The colours are the site's, not the
 * studio's.
 */
export function SiteCard({ draft, fallbackName }: { draft: LearnSiteContent; fallbackName: string }) {
  const t = useTranslations("learn.hero");
  const tSite = useTranslations("lms.site.f");
  const { brand, hero } = draft;
  const [failedLogo, setFailedLogo] = useState<string | null>(null);

  const name = brand.name.trim() || fallbackName;
  // The site's own order: the compact mark when there is one (components/learn/site-chrome.tsx).
  const logo = pictureUrl(brand.logo_mark_url) ?? pictureUrl(brand.logo_url);
  const picture = pictureUrl(hero.image_url);
  // As on the site: the photo fills the banner only in the `image` style; otherwise it sits beside
  // the words, here under them. The `image` style without a photo is the tinted one.
  const onPhoto = brand.hero_style === "image" && picture !== null;
  const { lead, accent } = splitHeadline(hero.title.trim() || t("title", { name }));
  const button =
    hero.cta_label?.trim() ||
    { browse: tSite("ctaBrowse"), redeem: tSite("ctaRedeem"), contact: tSite("ctaContact"), booking: tSite("ctaBooking") }[hero.primary_cta];

  return (
    <div
      data-testid="site-card"
      data-color={brand.color}
      data-banner={onPhoto ? "photo" : brand.hero_style === "plain" ? "plain" : "tint"}
      style={newLookVars(brand.color)}
      className={cn(
        "border-studio-rule relative isolate grid min-h-[196px] grid-cols-1 content-center justify-items-start gap-2 overflow-hidden rounded-xl border px-[18px] py-6",
        onPhoto
          ? "bg-[#10132b] text-white"
          : cn("text-[#10132b]", brand.hero_style === "plain" ? "bg-white" : "bg-[var(--ln-tint)]"),
      )}
    >
      {onPhoto && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img key={picture} src={picture} alt="" className="absolute inset-0 -z-20 size-full object-cover" />
          <span aria-hidden className="absolute inset-0 -z-10 bg-black/75" />
        </>
      )}
      <span className="flex max-w-full items-center gap-2.5">
        {logo !== null && failedLogo !== logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} alt={tSite("logo")} onError={() => setFailedLogo(logo)} className="size-9 shrink-0 rounded-xl object-contain" />
        ) : (
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ln-brand)] font-bold text-[var(--ln-on-brand)]"
          >
            {(Array.from(name)[0] ?? "").toUpperCase()}
          </span>
        )}
        <strong className="min-w-0 text-[15px] leading-[1.5] [overflow-wrap:anywhere]">{name}</strong>
      </span>
      <p dir="auto" className="mt-1 line-clamp-3 font-studio text-xl leading-[1.45] font-extrabold [overflow-wrap:anywhere]">
        {lead}
        {accent && (
          <>
            {" "}
            <span className={onPhoto ? "text-[var(--ln-accent-on-photo)]" : "text-[var(--ln-accent)]"}>{accent}</span>
          </>
        )}
      </p>
      <p dir="auto" className={cn("line-clamp-3 text-[13px] leading-[1.7] [overflow-wrap:anywhere]", onPhoto ? "text-white/90" : "text-[#565c75]")}>
        {hero.subtitle.trim() || t("subtitle")}
      </p>
      <span className="mt-2 max-w-full rounded-lg bg-[var(--ln-brand)] px-4 py-2.5 text-sm font-bold text-[var(--ln-on-brand)]">{button}</span>
      {picture !== null && !onPhoto && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={picture} src={picture} alt="" className="mt-3 aspect-[16/9] w-full rounded-lg object-cover" />
      )}
    </div>
  );
}

/** Where the site lives: readable, one press to copy, one to open. The server builds the address. */
function SiteAddress({ url }: { url: string | null }) {
  const t = useTranslations("studio.overview.site");
  const { copied, copy } = useCopyLink(url);

  if (url === null) return <p className="text-studio-muted text-sm leading-[1.8]">{t("none")}</p>;
  return (
    <div className="grid grid-cols-1 gap-2.5" data-testid="site-address">
      <p dir="ltr" className="bg-studio-sunken text-studio-ink rounded-studio-control flex min-h-11 items-center gap-2 px-3 text-sm font-bold">
        <Globe className="text-studio-muted size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{shareableUrl(url).replace(/^https?:\/\//, "")}</span>
      </p>
      <div className="flex flex-wrap gap-2 *:grow">
        <StudioButton kind="soft" icon={copied ? Check : Copy} onClick={copy}>
          <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
        </StudioButton>
        <StudioButton icon={ExternalLink} href={url} external>
          {t("open")}
        </StudioButton>
      </div>
    </div>
  );
}

export function SitePreviewPanel({
  draft,
  fallbackName,
  url,
  onOpenFull,
}: {
  draft: LearnSiteContent;
  fallbackName: string;
  url: string | null;
  /** Absent while the site has no address to be previewed at. */
  onOpenFull?: () => void;
}) {
  const t = useTranslations("studio.site.preview");
  return (
    <StudioPanel title={t("title")} data-testid="site-preview">
      <div className="grid grid-cols-1 gap-4">
        <SiteCard draft={draft} fallbackName={fallbackName} />
        {onOpenFull && (
          <StudioButton icon={MonitorSmartphone} block onClick={onOpenFull}>
            {t("full")}
          </StudioButton>
        )}
        <div className="border-studio-rule grid grid-cols-1 gap-2.5 border-t pt-4">
          <h3 className="text-studio-ink text-sm font-bold">{t("address")}</h3>
          <SiteAddress url={url} />
        </div>
      </div>
    </StudioPanel>
  );
}

/** The whole site, page by page and at any width, with the edits on it before they are saved. */
export function SitePreviewDialog({
  draft,
  path,
  liveUrl,
  onClose,
}: {
  draft: LearnSiteContent;
  path: string;
  liveUrl: string | null;
  onClose: () => void;
}) {
  const t = useTranslations("lms.site.builder");
  const tStudio = useTranslations("studio.site.preview");
  const [page, setPage] = useState("");
  const [device, setDevice] = useState<PreviewDevice>(() =>
    typeof window !== "undefined" && window.innerWidth < 768 ? "mobile" : "desktop",
  );

  return (
    <StudioDialog open onClose={onClose} title={tStudio("full")} description={tStudio("fullHint")} size="xl">
      <div className="border-studio-rule rounded-studio-control flex h-[calc(92dvh-9.5rem)] min-h-80 flex-col overflow-hidden border">
        <PreviewToolbar
          pages={previewPages(draft, (name) => t(`page.${name}`))}
          page={page}
          onPageChange={setPage}
          device={device}
          onDeviceChange={setDevice}
          deviceLabels={{ desktop: t("device.desktop"), tablet: t("device.tablet"), mobile: t("device.mobile") }}
          url={liveUrl === null ? null : `${liveUrl}${page}`}
          openLabel={t("openPage")}
          liveLabel={t("live")}
        />
        <PreviewPane
          src={`${path}${page}?preview=1`}
          content={draft}
          device={device}
          focus={null}
          label={t("preview")}
          loadingLabel={t("loadingPreview")}
          reloadLabel={t("reload")}
        />
      </div>
    </StudioDialog>
  );
}
