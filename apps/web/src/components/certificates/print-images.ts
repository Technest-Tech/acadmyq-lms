import type { CertificatePrint } from "@/lib/learn-api";
import { inlineImage } from "@/lib/inline-image";
import type { CertificateRenderProps } from "./kit";

export type PrintImages = Pick<CertificateRenderProps, "logoDataUrl" | "signatureImages">;

/** A picture that never answers must not hold the certificate back. */
const PATIENCE_MS = 8000;

function inlined(url: string | null): Promise<string | null> {
  if (url === null) return Promise.resolve(null);
  const tired = new Promise<null>((resolve) => setTimeout(() => resolve(null), PATIENCE_MS));
  return Promise.race([inlineImage(url), tired]);
}

/** The pictures of a certificate as data URIs; one that cannot be read is left out of it. */
export async function printImages(print: Pick<CertificatePrint, "logo_url" | "signature_urls">): Promise<PrintImages> {
  const [logoDataUrl, first, second] = await Promise.all([
    inlined(print.logo_url),
    inlined(print.signature_urls[0]),
    inlined(print.signature_urls[1]),
  ]);
  return { logoDataUrl, signatureImages: [first ?? null, second ?? null] };
}
