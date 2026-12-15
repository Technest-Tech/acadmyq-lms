import type { Metadata } from "next";
import { marketing, ROUTES } from "@/content/marketing";
import { Showcase } from "@/components/marketing/showcase";
import { pageMetadata } from "../page-meta";
export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await marketing();

  return pageMetadata({
    meta: t.meta.academyManagement,
    path: ROUTES.academyManagement,
    ogImage: "/marketing/og-academy-management.png",
    locale,
  });
}

export default async function Page() {
  const { t, locale } = await marketing();
  return <Showcase t={t} locale={locale} view="management" />;
}
