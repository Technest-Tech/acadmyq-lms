import "@/components/marketing/v3/v3.css";
import type { Metadata } from "next";
import {
  plex,
  templateFaces,
  thmanyahFaces,
} from "@/components/marketing/v3/fonts";
import { siteOrigin } from "@/content/marketing";

/**
 * The live previews of the course-site templates. Outside `(marketing)` on purpose: each one is a
 * whole client site with its own header and footer, so Acadmyq's must not wrap it.
 */
export const metadata: Metadata = { metadataBase: new URL(siteOrigin()) };

export default function PreviewLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const thmanyah = thmanyahFaces();
  return (
    <div className={`marketing v3 ${plex.variable} ${templateFaces}`}>
      {thmanyah && <style>{thmanyah}</style>}
      <main id="main">{children}</main>
    </div>
  );
}
