import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { resolveSiteName } from "@/lib/learn-brand";
import type { LearnSite, LearnSiteContent } from "@/lib/learn-api";
import { fetchLearnSite } from "@/lib/learn-server";

/** The picture a link to the site itself shows, and what an item without a cover falls back to. */
export function siteShareImage(site: LearnSiteContent): string | undefined {
  return site.seo.og_image_url || site.hero.image_url || site.brand.logo_url || undefined;
}

/** One line for a card: a description is written in paragraphs and runs far past what a card shows. */
function oneLine(text: string | null | undefined, max = 200): string | undefined {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  if (line.length <= max) return line || undefined;
  const cut = line.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max)}…`;
}

/**
 * The card a chat app draws for one course or book (docs/lms/v1 V1-10).
 *
 * `item` is null for a draft, a missing item or an API that did not answer: the page then keeps the
 * site's own card from the layout, which says nothing about what was asked for.
 *
 * `openGraph` REPLACES the layout's whole block rather than merging into it, so the site's name and
 * picture are put back here.
 */
export async function itemMetadata(
  academy: string,
  path: string,
  item: { title: string; description?: string | null; image?: string | null } | null,
): Promise<Metadata> {
  if (item === null) return {};

  let data: LearnSite | null = null;
  try {
    data = await fetchLearnSite(academy);
  } catch {
    // The item's own name and picture are still a good card.
  }
  const t = await getTranslations("learn");
  const name = resolveSiteName(data?.site.brand.name, data?.academy.name) ?? t("brand.fallbackName");
  const origin = data?.academy.url;
  const url = origin?.startsWith("http") ? `${origin}${path}` : null;
  const description = oneLine(item.description) ?? t("meta.description", { name });
  const image = item.image || (data ? siteShareImage(data.site) : undefined);

  return {
    title: `${item.title} — ${name}`,
    description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      title: item.title,
      description,
      siteName: name,
      type: "website",
      ...(url ? { url } : {}),
      images: image ? [image] : undefined,
    },
    twitter: { card: image ? "summary_large_image" : "summary", title: item.title, description },
  };
}
