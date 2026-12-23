import type { Metadata } from "next";
import { Templates } from "@/components/marketing/v3/templates-page";
import { marketing, ROUTES } from "@/content/marketing";
import { siteCopy } from "@/content/marketing/v3";
import { pageMetadata } from "../page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await marketing();
  const { title, description } = siteCopy(locale).templates;

  return pageMetadata({
    meta: { title, description },
    path: ROUTES.templates,
    ogImage: "/marketing/og-course-platform-v2.png",
    locale,
  });
}

export default async function Page() {
  const { locale } = await marketing();
  return <Templates t={siteCopy(locale)} />;
}
