import type { Metadata } from "next";

/**
 * The tab, and the card WhatsApp draws under a payment link (`/i/`, `/f/`): the academy's name and
 * its logo, never the platform's. The picture is the API's share image (App\Support\BrandShareImage);
 * an academy with no logo gets a card of text only. No amount and no name of a person: the preview is
 * drawn for anyone the message is forwarded to.
 */
export function payLinkMetadata(academy: { name: string; logoUrl?: string | null; shareImageUrl?: string | null } | null): Metadata {
  const robots = { index: false, follow: false, nosnippet: true };
  if (academy === null) return { title: "Acadmyq", robots };

  // Both languages: the crawler that draws the card never says which one the parent reads.
  const description = "صفحة الدفع الخاصة بكم 🌷 Your payment page";
  const image = academy.shareImageUrl || academy.logoUrl;

  return {
    title: academy.name,
    description,
    robots,
    ...(academy.logoUrl ? { icons: { icon: academy.logoUrl } } : {}),
    openGraph: {
      type: "website",
      title: academy.name,
      siteName: academy.name,
      description,
      ...(image ? { images: [academy.shareImageUrl ? { url: image, width: 1200, height: 630, alt: academy.name } : { url: image, alt: academy.name }] } : {}),
    },
  };
}
