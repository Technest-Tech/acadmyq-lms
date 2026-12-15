import type { Metadata } from "next";
import { marketing, ROUTES } from "@/content/marketing";
import { Showcase } from "@/components/marketing/showcase";
import { pageMetadata } from "./page-meta";
export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await marketing();

  return pageMetadata({
    meta: t.meta.home,
    path: ROUTES.home,
    ogImage: "/marketing/og-home.png",
    locale,
  });
}

export default async function Page() {
  const { t, locale } = await marketing();
  return <Showcase t={t} locale={locale} view="home" />;
}
