import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Adasa } from "@/components/marketing/v3/templates/adasa";
import { Dad } from "@/components/marketing/v3/templates/dad";
import { Sanad } from "@/components/marketing/v3/templates/sanad";
import { Preview } from "@/components/marketing/v3/templates/shared";
import { C } from "@/components/marketing/v3/u";
import { marketing } from "@/content/marketing";
import { siteCopy } from "@/content/marketing/v3";
import type { TemplateSlug } from "@/content/marketing/v3/types";
import { pageMetadata } from "../../../(marketing)/page-meta";

const SITES: Record<
  TemplateSlug,
  { Site: () => React.ReactNode; color: string; background?: string }
> = {
  dad: { Site: Dad, color: C.plum },
  sanad: { Site: Sanad, color: "#22261F" },
  adasa: { Site: Adasa, color: C.blk, background: C.blk },
};

type Params = { params: Promise<{ slug: string }> };

const known = (slug: string): TemplateSlug => {
  if (!Object.hasOwn(SITES, slug)) notFound();
  return slug as TemplateSlug;
};

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const slug = known((await params).slug);
  const { locale } = await marketing();
  const copy = siteCopy(locale).templates;
  const item = copy.list.find((one) => one.slug === slug)!;

  return pageMetadata({
    meta: { title: `${item.name}: ${item.forWhom}`, description: item.body },
    path: `/templates/${slug}`,
    ogImage: "/marketing/og-course-platform-v2.png",
    locale,
    // The academy, the teacher and the trainer in these pages are made up: not for a search result.
    robots: { index: false, follow: true },
  });
}

export default async function Page({ params }: Params) {
  const slug = known((await params).slug);
  const { locale } = await marketing();
  const { Site, color, background } = SITES[slug];

  return (
    <Preview
      slug={slug}
      t={siteCopy(locale)}
      ar={locale === "ar"}
      color={color}
      background={background}
    >
      <Site />
    </Preview>
  );
}
