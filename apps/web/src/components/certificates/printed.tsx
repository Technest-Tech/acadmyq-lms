import { type CSSProperties, useMemo } from "react";
import { legible } from "@/components/learn/new/theme";
import { normalizeColor } from "@/components/learn/theme";
import type { CertificatePrint } from "@/lib/learn-api";
import { CertificatePreview, designByNumber, type CertificateRenderProps, type CertLang } from "./certificate-designs";
import { qrOf } from "./qr";

/** The hardest ground of each kind to read on: the lightest of the dark ones, the darkest of the light. */
const NIGHT = "#25388a";
const PARCHMENT = "#f7efdd";

/**
 * The trainer's colour as this design can print it. It is the colour of their SITE, chosen for a white
 * page, so on a dark certificate it is lifted until small print reads (4.5:1); on a light one it is
 * left alone unless even a heading would be lost (3:1). No colour leaves the design its own.
 */
export function printedAccent(color: string, design: number): string {
  if (!color) return "";
  const chosen = normalizeColor(color);
  return designByNumber(design).ground === "dark"
    ? legible(chosen, NIGHT, "#ffffff")
    : legible(chosen, PARCHMENT, "#050507", 3);
}

const SERIAL: Record<CertLang, string> = { ar: "الرقم التسلسلي", en: "Serial" };

/** The number as it is printed, in the certificate's language: the page around it may be in the other. */
export const serialLine = (lang: CertLang, serial: string) => `${SERIAL[lang]}: ${serial}`;

/** The certificate keeps its own face on every page: see `--font-certificate` in globals.css. */
const OWN_FACE = { display: "contents", "--font-sans": "var(--font-certificate)" } as CSSProperties;

/** A course's certificate, wherever it is drawn: the learner's page, the PDF, the studio. */
export function PrintedCertificate({
  print,
  verifyUrl,
  ...props
}: Omit<CertificateRenderProps, "content" | "qr"> & {
  print: Pick<CertificatePrint, "design" | "content">;
  /** The page that checks it. Null on a site with no address yet: the design keeps its seal. */
  verifyUrl: string | null;
}) {
  const qr = useMemo(() => (verifyUrl === null ? null : qrOf(verifyUrl)), [verifyUrl]);
  return (
    <div style={OWN_FACE}>
      <CertificatePreview
        templateNumber={print.design}
        content={{ ...print.content, accentColor: printedAccent(print.content.accentColor, print.design) }}
        qr={qr}
        {...props}
      />
    </div>
  );
}
