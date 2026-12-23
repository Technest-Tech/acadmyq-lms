import { selectionFrom, type PriceQuery } from "@/content/marketing/selection";
import type { Metadata } from "next";
import { marketing, ROUTES } from "@/content/marketing";
import { AcademyPage } from "@/components/marketing/v3/product";
import { siteCopy } from "@/content/marketing/v3";
import { pageMetadata } from "../page-meta";
export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await marketing();

  return pageMetadata({
    meta: siteCopy(locale).academyPage,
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
  const { locale } = await marketing();
  const choice = selectionFrom(await searchParams);
  return (
    <AcademyPage
      t={siteCopy(locale)}
      ar={locale === "ar"}
      price={choice && { students: choice.students, annual: choice.annual }}
    />
  );
}
