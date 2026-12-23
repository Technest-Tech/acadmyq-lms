import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import QRCode from "qrcode";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CertificateContent } from "@/lib/api";
import { ACADEMY_DESIGNS, CERTIFICATE_DESIGNS, CertificatePreview, type CertLang } from "./certificate-designs";
import { PrintedCertificate } from "./printed";
import { qrOf } from "./qr";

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

describe("the catalogue", () => {
  it("numbers each design once, for good, and keeps the course platforms' own from the academies", () => {
    expect(CERTIFICATE_DESIGNS.map((d) => d.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(ACADEMY_DESIGNS.map((d) => d.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it.each(["ar", "en"] as const)("names every design in %s", (lang) => {
    const { designs } = JSON.parse(readFileSync(`messages/${lang}.json`, "utf8")).certificates;
    const names = CERTIFICATE_DESIGNS.map((d) => designs[d.key]?.name);
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("a design drawn for courses", () => {
  const forCourses = CERTIFICATE_DESIGNS.filter((d) => d.audience === "courses").map((d) => [d.key, d.number] as const);

  it.each(forCourses)("%s prints everything the trainer wrote, with one signature and with two", (_, number) => {
    for (const lang of ["ar", "en"] as const) {
      const pick = (en: string, ar: string) => (lang === "ar" ? ar : en);
      const one = drawn(number, lang, false);
      const two = drawn(number, lang, true);
      for (const page of [one, two]) {
        for (const text of [
          pick(CONTENT.academyNameEn, CONTENT.academyNameAr),
          pick(CONTENT.titleEn, CONTENT.titleAr),
          pick(CONTENT.presentationEn, CONTENT.presentationAr),
          pick(CONTENT.bodyEn, CONTENT.bodyAr),
          pick("Karim", "كريم"),
          pick("Director", "المدير"),
          "سارة",
          "أحمد",
          "Physics",
          "12 March 2026",
          "No. 2026-014",
          "data:image/png;base64,AAAA",
        ]) {
          expect(page).toContain(text);
        }
      }
      expect(two).toContain(pick("Mona", "منى"));
      expect(one).not.toContain(pick("Mona", "منى"));
    }
  });

  it.each(forCourses)("%s takes the trainer's colour", (_, number) => {
    const page = drawn(number, "en", false);
    expect(page.toLowerCase()).toContain(CONTENT.accentColor.toLowerCase());
  });

  it.each(forCourses)("%s keeps the parts of a hyphenated name together", (_, number) => {
    const page = renderToStaticMarkup(
      <CertificatePreview templateNumber={number} content={CONTENT} recipientName="Omar El-Menshawy" dateLabel="" lang="en" />,
    );
    expect(page).toContain('<span style="white-space:nowrap">El-Menshawy</span>');
  });
});

describe("a course's certificate", () => {
  const printed = (design: number, verifyUrl: string | null) =>
    renderToStaticMarkup(
      <PrintedCertificate
        print={{ design, content: CONTENT }}
        verifyUrl={verifyUrl}
        recipientName="سارة أحمد"
        dateLabel="12 March 2026"
        lang="ar"
      />,
    );
  const url = "https://courses.karim-academy.com/verify/C-7KLM-3QPR-9TVX";
  const { path, size } = qrOf(url);

  it.each(CERTIFICATE_DESIGNS.map((d) => [d.key, d.number] as const))("%s carries the code that checks it", (_, number) => {
    expect(printed(number, url)).toContain(`viewBox="0 0 ${size} ${size}"`);
    expect(printed(number, url)).toContain(path);
    expect(printed(number, null)).not.toContain("crispEdges");
  });

  it("is set in the certificate's own face, whatever the page around it uses", () => {
    expect(printed(6, url)).toMatch(/^<div style="display:contents;--font-sans:var\(--font-certificate\)">/);
  });

  it("draws every dark module once, inside the light margin", () => {
    const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
    const drawn = new Set<string>();
    for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      for (let i = 0; i < Number(width); i++) drawn.add(`${Number(x) + i - 3},${Number(y) - 3}`);
    }
    const dark = new Set<string>();
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) dark.add(`${x},${y}`);
    }
    expect(size).toBe(modules.size + 6);
    expect(drawn).toEqual(dark);
  });
});
