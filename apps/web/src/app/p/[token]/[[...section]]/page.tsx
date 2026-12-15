import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { apiBase } from "@/lib/api-base";
import type { PortalPayload } from "@/lib/portal-api";
import { isLang, type Lang, PARENT_LANG_COOKIE } from "../copy";
import { ParentApp } from "../parent-app";
import { isSection, type Section } from "../ui";

/**
 * The parent's page — what a family opens from the WhatsApp message: their children's progress, the
 * lessons, the homework and study material the teacher handed them, the reports and the family's
 * bills. No account and no password; the link is the credential, so the page is never cached and
 * never indexed. Built outside the staff app's shell: a parent should see their academy, not our
 * product.
 *
 * One route serves every page of it: `/p/{token}` is home, `/p/{token}/lessons` (and `homework`,
 * `reports`, `bills`) open the same app on that page. The family's data is fetched once, here, from
 * `GET /api/p/{token}` (GuardianPortal::build) — the allow-list — and the pages switch in the
 * browser without asking for it again.
 */

const API_URL = process.env.API_URL ?? apiBase();

const fetchPortal = cache(async (token: string): Promise<PortalPayload | null> => {
  const res = await fetch(`${API_URL}/api/p/${encodeURIComponent(token)}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Parent page fetch failed: ${res.status}`);
  return res.json() as Promise<PortalPayload>;
});

interface PageProps {
  params: Promise<{ token: string; section?: string[] }>;
  searchParams: Promise<{ lang?: string }>;
}

/** No segment is home; one known segment is that page; anything else is not a page. */
function sectionFrom(segments: string[] | undefined): Section | null {
  if (segments === undefined || segments.length === 0) return "home";
  const [name] = segments;
  return segments.length === 1 && isSection(name) && name !== "home" ? name : null;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  const data = await fetchPortal(token);

  return {
    title: data ? data.academy.name : "Acadmyq",
    robots: { index: false, follow: false, nosnippet: true },
    // The academy's own mark in the tab, as on its course site.
    ...(data?.academy.logo_url ? { icons: { icon: data.academy.logo_url } } : {}),
  };
}

export default async function ParentPortalPage({ params, searchParams }: PageProps) {
  const { token, section: segments } = await params;
  const { lang: asked } = await searchParams;
  const section = sectionFrom(segments);
  if (section === null) notFound();
  const data = await fetchPortal(token);
  if (!data) notFound();

  const remembered = (await cookies()).get(PARENT_LANG_COOKIE)?.value;
  const staffLocale = await getLocale();
  const lang: Lang = isLang(asked) ? asked : isLang(remembered) ? remembered : isLang(staffLocale) ? staffLocale : "ar";

  return <ParentApp data={data} token={token} initialSection={section} initialLang={lang} renderedAt={Date.now()} />;
}
