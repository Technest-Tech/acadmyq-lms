import { createHash } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CertificateContent } from "@/lib/api";
import { CERTIFICATE_DESIGNS, CertificatePreview, type CertLang } from "./certificate-designs";

const CONTENT: CertificateContent = {
  academyNameEn: "Noor Academy",
  academyNameAr: "أكاديمية النور",
  titleEn: "Certificate of Completion",
  titleAr: "شهادة إتمام",
  presentationEn: "This is presented to",
  presentationAr: "تُمنح هذه الشهادة إلى",
  bodyEn: "For finishing the course.",
  bodyAr: "تقديرًا لإتمام الدورة.",
  signatoryNameEn: "Karim",
  signatoryNameAr: "كريم",
  signatoryTitleEn: "Director",
  signatoryTitleAr: "المدير",
  accentColor: "#0e7c5a",
};
const SECOND: Partial<CertificateContent> = {
  signatory2NameEn: "Mona",
  signatory2NameAr: "منى",
  signatory2TitleEn: "Teacher",
  signatory2TitleAr: "المعلّمة",
};

const drawn = (design: number, lang: CertLang, second: boolean) =>
  renderToStaticMarkup(
    <CertificatePreview
      templateNumber={design}
      content={second ? { ...CONTENT, ...SECOND } : CONTENT}
      recipientName="سارة أحمد"
      dateLabel="12 March 2026"
      lang={lang}
      courseTitle="Physics"
      serialLabel="No. 2026-014"
      logoDataUrl="data:image/png;base64,AAAA"
    />,
  );

/**
 * The management system prints these nine, and certificates already handed out were printed with them:
 * what a course adds to a certificate must leave each exactly as it was.
 */
const AS_IT_WAS: Record<number, string> = {
  1: "0a9861a1286e0d97d9d491f5147d8282777df6a4",
  2: "1f3cb9d44f63a22f0e23006bc4a93d9ce7eaf374",
  3: "2c24b7fb101bb4ab075ffc538fbf4510e608d35b",
  4: "a9ba104be68570e6600c4a1997e4976d6997ee2f",
  5: "b91a812d73487430cb9d102b878a7b468ba2af8d",
  6: "0153373369e8d73b27539aa592975df812418a06",
  7: "f945da7b824fb857807d9305c3dc46c63199855c",
  8: "6952308082bc96b87dff6d5fb69c3be8ba836802",
  9: "b7847155155cf19720a5c1fbe410b4adac40b4f6",
};

describe("the management system's designs", () => {
  it.each(CERTIFICATE_DESIGNS.filter((d) => d.number <= 9).map((d) => [d.number, d.key] as const))(
    "draws design %i (%s) as it always was",
    (number) => {
      const pages = (["ar", "en"] as const).flatMap((lang) => [drawn(number, lang, false), drawn(number, lang, true)]);
      expect(createHash("sha1").update(pages.join("\n")).digest("hex")).toBe(AS_IT_WAS[number]);
    },
  );
});
