import type { Metadata } from "next";
import { marketing, ROUTES } from "@/content/marketing";
import { CoursesPage } from "@/components/marketing/v3/product";
import { siteCopy } from "@/content/marketing/v3";
import { pageMetadata } from "../page-meta";
export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await marketing();

  return pageMetadata({
    meta: siteCopy(locale).coursesPage,
    path: ROUTES.coursePlatform,
    ogImage: "/marketing/og-course-platform-v2.png",
    locale,
  });
}

export default async function Page() {
  const { locale } = await marketing();
  return <CoursesPage t={siteCopy(locale)} ar={locale === "ar"} />;
}
