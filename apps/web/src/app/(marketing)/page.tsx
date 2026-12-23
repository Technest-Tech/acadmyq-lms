import type { Metadata } from "next";
import { Home } from "@/components/marketing/v3/home";
import { marketing, ROUTES } from "@/content/marketing";
import { selectionFrom, type PriceQuery } from "@/content/marketing/selection";
import { siteCopy } from "@/content/marketing/v3";
import { pageMetadata } from "./page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await marketing();

  return pageMetadata({
    meta: siteCopy(locale).site,
    path: ROUTES.home,
    ogImage: "/marketing/og-home-v2.png",
    locale,
  });
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<PriceQuery>;
}) {
  const { locale } = await marketing();
  // "Edit plan" on the trial form comes back here with the plan in the address.
  const choice = selectionFrom(await searchParams);

  return (
    <Home
      t={siteCopy(locale)}
      ar={locale === "ar"}
      price={choice && { students: choice.students, annual: choice.annual }}
    />
  );
}
