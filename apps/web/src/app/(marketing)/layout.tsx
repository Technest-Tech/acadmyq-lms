import "@/components/marketing/v3/v3.css";
import type { Metadata } from "next";
import { SiteFoot, SiteNav } from "@/components/marketing/v3/chrome";
import {
  plex,
  templateFaces,
  thmanyahFaces,
} from "@/components/marketing/v3/fonts";
import { marketing, siteOrigin } from "@/content/marketing";
import { siteCopy } from "@/content/marketing/v3";

/**
 * The public marketing site: `/`, the templates, the two product pages, contact, privacy and terms.
 *
 * A route GROUP — the parentheses add nothing to any URL — so the home page stays at `/` while
 * living next to the pages that share its chrome. Everything authenticated is under `(app)`, the
 * learner storefronts under `/learn/[academy]`, and none of them pass through here.
 *
 * `.marketing` pins this whole subtree to a light palette (globals.css), the same way `.learn-site`
 * and `.client-door` do for their surfaces: a stranger reading a sales page must not inherit a
 * staff member's dark-mode preference from a previous visit to the dashboard. `.v3` is the third
 * design's own palette and face on top of it (components/marketing/v3/v3.css).
 *
 * The three template previews (`/templates/dad` …) are NOT under this layout: they are pictures of
 * a client's site and carry that site's own header and footer. They live in `app/(preview)`.
 */

export const metadata: Metadata = {
  // Resolves every relative canonical/OG url the pages below declare.
  metadataBase: new URL(siteOrigin()),
};

export default async function MarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { locale, t } = await marketing();
  const copy = siteCopy(locale);
  const ar = locale === "ar";
  const thmanyah = thmanyahFaces();

  return (
    <div
      className={`marketing v3 ${plex.variable} ${templateFaces} flex min-h-screen flex-col`}
    >
      {thmanyah && <style>{thmanyah}</style>}
      <a
        href="#main"
        className="bg-primary text-primary-foreground focus:ring-ring sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-1/2 focus:z-[60] focus:-translate-x-1/2 focus:rounded-lg focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:ring-2"
      >
        {t.nav.skipToContent}
      </a>
      <SiteNav t={copy} ar={ar} />
      <main id="main" className="flex-1">
        {children}
      </main>
      <SiteFoot t={copy} ar={ar} />
    </div>
  );
}
