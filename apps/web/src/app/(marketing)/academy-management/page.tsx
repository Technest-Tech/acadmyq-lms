import type { PriceQuery } from "@/content/marketing/selection";
import type { Metadata } from "next";
import { marketing, ROUTES } from "@/content/marketing";
import { Showcase } from "@/components/marketing/showcase";
import { pageMetadata } from "../page-meta";
export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await marketing();

  return pageMetadata({
    meta: t.meta.academyManagement,
    path: ROUTES.academyManagement,
    ogImage: "/marketing/og-academy-management-v2.png",
    locale,
  });
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<PriceQuery>;
}) {
  const { t, locale } = await marketing();
  return (
    <Showcase
      query={await searchParams}
      t={t}
      locale={locale}
      view="management"
    />
  );
}
